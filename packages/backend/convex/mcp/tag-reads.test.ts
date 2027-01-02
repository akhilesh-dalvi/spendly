import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import schema from "../schema";
import { modules } from "../test.setup";
import { tagReadsEnabled } from "./config";
import {
	type TagPage,
	type TagUsageInput,
	tagDetailSchema,
	tagGetInputSchema,
	tagListInputSchema,
	tagPageSchema,
	tagUsageInputSchema,
	tagUsagePageSchema,
} from "./tagReadContracts";
import { readRankedTagUsage, readTagUsage } from "./tagReadHelpers";
import { tagReadRefs } from "./tagReads";

const RESOURCE = "https://tag-read.convex.site/mcp";
const PRIVATE_FIELDS = /tokenHash|userId|email|PRIVATE/u;
const LAST_MAC_DIGIT = /[a-f0-9](?="\}$)/u;
const fixture = async () => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	for (const flag of ["CYCLE", "EXPENSE", "CATEGORY", "ACCOUNT", "TAG"]) {
		vi.stubEnv(`SPENDLY_MCP_${flag}_READS_ENABLED`, "true");
	}
	const t = convexTest(schema, modules);
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "owner",
			createdAt: 1,
			email: "owner@test.invalid",
		});
		const foreignUserId = await ctx.db.insert("users", {
			clerkId: "foreign",
			createdAt: 1,
			email: "private@test.invalid",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "tag-client",
			createdAt: 1,
			name: "Fixture",
			redirectUris: ["https://client.test/callback"],
		});
		const connectionId = await ctx.db.insert("mcp_connections", {
			clientId,
			createdAt: 1,
			expiresAt: Date.now() + 86_400_000,
			rateCount: 0,
			rateWindowStart: Date.now(),
			resource: RESOURCE,
			scopes: ["spendly:read"],
			userId,
		});
		const tokenId = await ctx.db.insert("mcp_oauth_tokens", {
			connectionId,
			expiresAt: Date.now() + 600_000,
			kind: "access",
			scopes: ["spendly:read"],
			tokenHash: "a".repeat(64),
		});
		const tagId = await ctx.db.insert("tags", {
			createdAt: 1,
			name: "  Travel  ",
			userId,
		});
		const foreignTagId = await ctx.db.insert("tags", {
			createdAt: 1,
			name: "PRIVATE TAG",
			userId: foreignUserId,
		});
		return {
			connectionId,
			foreignTagId,
			foreignUserId,
			tagId,
			tokenId,
			userId,
		};
	});
	return {
		t,
		...ids,
		credential: { resource: RESOURCE, tokenHash: "a".repeat(64) },
	};
};
type Fixture = Awaited<ReturnType<typeof fixture>>;
type ExpenseFields = Partial<Omit<Doc<"expenses">, "_id" | "_creationTime">>;
const addTag = async (f: Fixture, name = "Other", createdAt = 2) =>
	await f.t.run(
		async (ctx) =>
			await ctx.db.insert("tags", { createdAt, name, userId: f.userId })
	);
const addExpenses = async (
	f: Fixture,
	count: number,
	values: ExpenseFields = {}
) =>
	await f.t.run(async (ctx) => {
		for (let index = 0; index < count; index += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
			await ctx.db.insert("expenses", {
				amount: 1,
				createdAt: index,
				date: "2026-03-01",
				tagIds: [f.tagId],
				userId: f.userId,
				...values,
			});
		}
	});
const tagUsage = async (f: Fixture, input: TagUsageInput = {}) =>
	await f.t.query(tagReadRefs.usage, { ...f.credential, ...input });
const reads = (f: Fixture) => [
	() => f.t.query(tagReadRefs.list, f.credential),
	() => f.t.query(tagReadRefs.get, { ...f.credential, tagId: f.tagId }),
	() => tagUsage(f),
];
afterEach(() => vi.unstubAllEnvs());

describe("tag read authorization", () => {
	it("accepts read-only opaque credentials without web identity and never provisions or writes", async () => {
		const f = await fixture();
		const snapshot = async () =>
			await f.t.run(async (ctx) => ({
				connections: await ctx.db.query("mcp_connections").collect(),
				expenses: await ctx.db.query("expenses").collect(),
				tags: await ctx.db.query("tags").collect(),
				users: await ctx.db.query("users").collect(),
			}));
		const before = await snapshot();
		for (const read of reads(f)) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			expect(JSON.stringify(await read())).not.toMatch(PRIVATE_FIELDS);
		}
		expect(await snapshot()).toEqual(before);
	});
	it.each(["CYCLE", "EXPENSE", "CATEGORY", "ACCOUNT", "TAG"])(
		"gates all tag queries on %s reads",
		async (flag) => {
			const f = await fixture();
			vi.stubEnv(`SPENDLY_MCP_${flag}_READS_ENABLED`, "false");
			for (const read of reads(f)) {
				// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
				await expect(read()).rejects.toThrow("FEATURE_NOT_ENABLED");
			}
		}
	);
	it.each([undefined, "", "TRUE", "1", " true", "true "])(
		"rejects approximate tag flag %j",
		async (flag) => {
			const f = await fixture();
			vi.stubEnv("SPENDLY_MCP_TAG_READS_ENABLED", flag);
			expect(tagReadsEnabled()).toBe(false);
			for (const read of reads(f)) {
				// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
				await expect(read()).rejects.toThrow("FEATURE_NOT_ENABLED");
			}
		}
	);
	it.each([
		"revoked",
		"expired_token",
		"expired_connection",
		"consumed",
		"refresh",
		"missing_read",
		"downgraded",
		"missing_user",
		"missing_token",
		"bad_resource",
	])("revalidates %s at each private boundary", async (condition) => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			if (condition === "revoked") {
				await ctx.db.patch(f.connectionId, { revokedAt: 1 });
			}
			if (condition === "expired_token") {
				await ctx.db.patch(f.tokenId, { expiresAt: 0 });
			}
			if (condition === "expired_connection") {
				await ctx.db.patch(f.connectionId, { expiresAt: 0 });
			}
			if (condition === "consumed") {
				await ctx.db.patch(f.tokenId, { consumedAt: 1 });
			}
			if (condition === "refresh") {
				await ctx.db.patch(f.tokenId, { kind: "refresh" });
			}
			if (condition === "missing_read") {
				await ctx.db.patch(f.tokenId, { scopes: [] });
			}
			if (condition === "downgraded") {
				await ctx.db.patch(f.connectionId, { scopes: [] });
			}
			if (condition === "missing_user") {
				await ctx.db.delete(f.userId);
			}
			if (condition === "missing_token") {
				await ctx.db.delete(f.tokenId);
			}
		});
		if (condition === "bad_resource") {
			f.credential.resource = "https://other.test/mcp";
		}
		for (const read of reads(f)) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(read()).rejects.toThrow("AUTHENTICATION_REQUIRED");
		}
	});
	it("gives identical not-found errors for foreign, missing, malformed and wrong-table IDs", async () => {
		const f = await fixture();
		const deleted = await addTag(f);
		await f.t.run(async (ctx) => await ctx.db.delete(deleted));
		for (const tagId of [f.foreignTagId, deleted, "not-an-id", f.userId]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(
				f.t.query(tagReadRefs.get, { ...f.credential, tagId })
			).rejects.toThrow("RESOURCE_NOT_FOUND");
		}
	});
});

describe("tag metadata and discovery", () => {
	it("preserves raw duplicate names and legacy revision/provenance without asserting uniqueness", async () => {
		const f = await fixture();
		const second = await addTag(f, "  Travel  ");
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(second, {
					createdSource: "cli",
					lastModifiedSource: "mcp",
					revision: 3,
					updatedAt: 9,
				})
		);
		const page = tagPageSchema.parse(
			await f.t.query(tagReadRefs.list, { ...f.credential, query: " TRAVEL " })
		);
		expect(page).toMatchObject({
			complete: true,
			globalFilteredCount: 2,
			matchingMode: "exact",
			normalizedQuery: "travel",
		});
		expect(page.tags.map((tag) => tag.id)).toEqual([f.tagId, second]);
		expect(page.tags[0]).toMatchObject({
			createdAt: 1,
			createdSource: null,
			lastModifiedSource: null,
			name: "  Travel  ",
			revision: 1,
			updatedAt: null,
		});
		expect(page.tags[1]).toMatchObject({
			createdSource: "cli",
			lastModifiedSource: "mcp",
			name: "  Travel  ",
			revision: 3,
			updatedAt: 9,
		});
		expect(
			tagDetailSchema.parse(
				await f.t.query(tagReadRefs.get, { ...f.credential, tagId: second })
			).tag
		).toEqual(page.tags[1]);
	});
	it("normalizes only search input/candidates and supports bounded partial matching", async () => {
		const f = await fixture();
		await addTag(f, "TRAVEL food");
		await addTag(f, "Food");
		const exact = await f.t.query(tagReadRefs.list, {
			...f.credential,
			query: " travel ",
		});
		expect(exact.tags).toHaveLength(1);
		const partial = await f.t.query(tagReadRefs.list, {
			...f.credential,
			mode: "partial",
			query: " TRav ",
		});
		expect(partial.tags.map((tag) => tag.name)).toEqual([
			"  Travel  ",
			"TRAVEL food",
		]);
	});
	it("bounds Unicode names/queries without rewriting raw names or truncating", async () => {
		const f = await fixture();
		const raw = "İ".repeat(200);
		const tagId = await addTag(f, raw);
		const page = await f.t.query(tagReadRefs.list, {
			...f.credential,
			query: raw,
		});
		expect(page.normalizedQuery).toHaveLength(400);
		expect(page.tags.map((tag) => tag.name)).toEqual([raw]);
		expect(
			(await f.t.query(tagReadRefs.get, { ...f.credential, tagId })).tag.name
		).toBe(raw);
		// Zod bounds Unicode code points, not UTF-16 code units.
		expect(
			await f.t.query(tagReadRefs.list, {
				...f.credential,
				query: "😀".repeat(200),
			})
		).toMatchObject({ normalizedQuery: "😀".repeat(200), tags: [] });
		await expect(
			f.t.query(tagReadRefs.list, { ...f.credential, query: "😀".repeat(201) })
		).rejects.toThrow("INVALID_INPUT");
	});
	it.each(["", " \n\t ", "x".repeat(201)])(
		"fails closed on incompatible stored name %j even before filtering",
		async (name) => {
			const f = await fixture();
			await f.t.run(async (ctx) => await ctx.db.patch(f.tagId, { name }));
			for (const read of reads(f)) {
				// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
				await expect(read()).rejects.toThrow(
					name.length > 200 ? "RESOURCE_LIMIT_EXCEEDED" : "DATA_INTEGRITY_ERROR"
				);
			}
			await expect(
				f.t.query(tagReadRefs.list, { ...f.credential, query: "unmatched" })
			).rejects.toThrow(
				name.length > 200 ? "RESOURCE_LIMIT_EXCEEDED" : "DATA_INTEGRITY_ERROR"
			);
		}
	);
	it("strictly validates input bounds/defaults and rejects extra selectors", async () => {
		expect(tagListInputSchema.parse({})).toEqual({
			limit: 20,
			mode: "exact",
			sort: "created_asc",
		});
		for (const input of [
			{ limit: 0 },
			{ limit: 51 },
			{ limit: 1.5 },
			{ query: "  " },
			{ query: "x".repeat(201) },
			{ mode: "fuzzy" },
			{ sort: "name_asc" },
			{ cursor: "" },
			{ cursor: "x".repeat(8193) },
			{ userId: "other" },
		]) {
			expect(tagListInputSchema.safeParse(input).success).toBe(false);
		}
		expect(tagGetInputSchema.safeParse({ tagId: "" }).success).toBe(false);
		const f = await fixture();
		await expect(
			f.t.query(tagReadRefs.list, { ...f.credential, limit: 51 })
		).rejects.toThrow("INVALID_INPUT");
	});
	it("rejects a >32KiB UTF-8 page rather than silently dropping or truncating rows", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			for (let index = 0; index < 49; index += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("tags", {
					createdAt: index + 2,
					name: "界".repeat(200),
					userId: f.userId,
				});
			}
		});
		await expect(
			f.t.query(tagReadRefs.list, { ...f.credential, limit: 50 })
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		const smaller = await f.t.query(tagReadRefs.list, {
			...f.credential,
			limit: 10,
		});
		expect(smaller.tags).toHaveLength(10);
		expect(smaller.complete).toBe(false);
		expect(
			new TextEncoder().encode(JSON.stringify(smaller)).byteLength
		).toBeLessThanOrEqual(32_768);
	});
});

describe("indexed tag pagination", () => {
	it("continues beyond 500 tags and finds a late filtered page, scanning at most 50 before filtering", async () => {
		const f = await fixture();
		const lastId = await f.t.run(async (ctx) => {
			let last: Id<"tags"> = f.tagId;
			for (let index = 0; index < 525; index += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				last = await ctx.db.insert("tags", {
					createdAt: index + 2,
					name: index === 524 ? "Late TARGET" : "Ordinary",
					userId: f.userId,
				});
			}
			return last;
		});
		let cursor: string | null = null;
		let scanned = 0;
		const matches: string[] = [];
		for (let index = 0; index < 11; index += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: Read each page in sequence using the preceding cursor or fixture state.
			const page: TagPage = await f.t.query(tagReadRefs.list, {
				...f.credential,
				cursor,
				limit: 50,
				mode: "partial",
				query: "target",
			});
			expect(page.scanned).toBeLessThanOrEqual(50);
			expect(page.globalFilteredCount).toBeNull();
			expect(page.pageMatchedCount).toBe(page.tags.length);
			scanned += page.scanned;
			matches.push(...page.tags.map((tag) => tag.id));
			cursor = page.nextCursor;
			if (index < 10) {
				expect(page).toMatchObject({
					complete: false,
					isDone: false,
					scanIncomplete: true,
					tags: [],
				});
			} else {
				expect(page).toMatchObject({
					complete: true,
					isDone: true,
					scanIncomplete: false,
				});
			}
		}
		expect(cursor).toBeNull();
		expect(scanned).toBe(526);
		expect(matches).toEqual([lastId]);
	});
	it("has deterministic createdAt ordering, including ties, in both directions", async () => {
		const f = await fixture();
		await addTag(f, "Same time", 1);
		await addTag(f, "Oldest", 0);
		await addTag(f, "Newest", 9);
		const asc = await f.t.query(tagReadRefs.list, f.credential);
		const desc = await f.t.query(tagReadRefs.list, {
			...f.credential,
			sort: "created_desc",
		});
		expect(asc.tags.map((tag) => tag.createdAt)).toEqual([0, 1, 1, 9]);
		expect(desc.tags.map((tag) => tag.id)).toEqual(
			asc.tags.map((tag) => tag.id).reverse()
		);
		const seen: string[] = [];
		let cursor: string | null = null;
		for (let index = 0; index < 4; index += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: Read each page in sequence using the preceding cursor or fixture state.
			const page: TagPage = await f.t.query(tagReadRefs.list, {
				...f.credential,
				cursor,
				limit: 1,
			});
			seen.push(...page.tags.map((tag) => tag.id));
			cursor = page.nextCursor;
		}
		expect(seen).toEqual(asc.tags.map((tag) => tag.id));
		expect(cursor).toBeNull();
	});
	it("binds continuations to normalized filter/mode/sort and rejects tampering", async () => {
		const f = await fixture();
		await addTag(f, "Travel");
		const first = await f.t.query(tagReadRefs.list, {
			...f.credential,
			limit: 1,
			query: "TRAVEL",
		});
		const cursor = first.nextCursor;
		expect(cursor).not.toBeNull();
		const continuation = await f.t.query(tagReadRefs.list, {
			...f.credential,
			cursor,
			query: " travel ",
		});
		expect(continuation.tags).toHaveLength(1);
		for (const selectors of [
			{ query: "different" },
			{ mode: "partial" as const, query: "travel" },
			{ query: "travel", sort: "created_desc" as const },
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(
				f.t.query(tagReadRefs.list, { ...f.credential, cursor, ...selectors })
			).rejects.toThrow("INVALID_INPUT");
		}
		for (const invalid of [
			"invalid",
			`${cursor}x`,
			JSON.stringify({ payload: "{}", signature: "a".repeat(64) }),
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(
				f.t.query(tagReadRefs.list, { ...f.credential, cursor: invalid })
			).rejects.toThrow("INVALID_INPUT");
		}
	});
	it("binds cursors to token and user and rechecks revocation on continuation", async () => {
		const f = await fixture();
		await addTag(f);
		const { nextCursor: cursor } = await f.t.query(tagReadRefs.list, {
			...f.credential,
			limit: 1,
		});
		await f.t.run(
			async (ctx) =>
				await ctx.db.insert("mcp_oauth_tokens", {
					connectionId: f.connectionId,
					expiresAt: Date.now() + 600_000,
					kind: "access",
					scopes: ["spendly:read"],
					tokenHash: "b".repeat(64),
				})
		);
		await expect(
			f.t.query(tagReadRefs.list, {
				...f.credential,
				cursor,
				tokenHash: "b".repeat(64),
			})
		).rejects.toThrow("INVALID_INPUT");
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.connectionId, { userId: f.foreignUserId })
		);
		await expect(
			f.t.query(tagReadRefs.list, { ...f.credential, cursor })
		).rejects.toThrow("INVALID_INPUT");
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.connectionId, { revokedAt: 1, userId: f.userId })
		);
		await expect(
			f.t.query(tagReadRefs.list, { ...f.credential, cursor })
		).rejects.toThrow("AUTHENTICATION_REQUIRED");
	});
});

describe("complete ranked tag usage", () => {
	const unavailable = {
		expenseLimit: 10_000,
		expensesCounted: null,
		inUseCount: null,
		isDone: false,
		matchedCount: null,
		nextCursor: null,
		status: "expense_limit_reached",
		tags: null,
		unusedCount: null,
	};

	it("defaults to all, most used first, and permits only strict bounded selectors", () => {
		expect(tagUsageInputSchema.parse({})).toEqual({
			limit: 20,
			sort: "most_used",
			usage: "all",
		});
		for (const input of [
			{ cursor: "" },
			{ cursor: "x".repeat(8193) },
			{ limit: 0 },
			{ limit: 51 },
			{ limit: 1.5 },
			{ sort: "ascending" },
			{ tagId: "x" },
			{ usage: "unknown" },
		]) {
			expect(tagUsageInputSchema.safeParse(input).success).toBe(false);
		}
	});

	it("finds a tag used only after the oldest 1,000 expenses", async () => {
		const f = await fixture();
		const unused = await addTag(f);
		await addExpenses(f, 1000, { tagIds: [] });
		await addExpenses(f, 1, { date: "2026-03-02" });
		expect(
			(await f.t.query(tagReadRefs.get, { ...f.credential, tagId: f.tagId }))
				.tag.usage
		).toMatchObject({ countKind: "verified_lower_bound", expenseCount: 0 });
		expect(await tagUsage(f, { usage: "unused" })).toMatchObject({
			expensesCounted: 1001,
			inUseCount: 1,
			matchedCount: 1,
			status: "complete",
			tags: [{ expenseCount: 0, id: unused }],
			unusedCount: 1,
		});
		expect((await tagUsage(f, { usage: "in_use" })).tags).toMatchObject([
			{ expenseCount: 1, id: f.tagId },
		]);
	});

	it("keeps complete counts unchanged when another user adds tags and expenses", async () => {
		const f = await fixture();
		await addExpenses(f, 1);
		const before = await tagUsage(f);
		const otherTag = await f.t.run(async ({ db }) =>
			db.insert("tags", {
				createdAt: 2,
				name: "Other",
				userId: f.foreignUserId,
			})
		);
		await addExpenses(f, 2, { tagIds: [otherTag], userId: f.foreignUserId });
		expect(await tagUsage(f)).toEqual(before);
	});

	it("counts exactly 10,000 expenses and withholds all usage above that", async () => {
		const f = await fixture();
		await addExpenses(f, 10_000);
		expect(await tagUsage(f)).toMatchObject({
			expensesCounted: 10_000,
			status: "complete",
			tags: [{ expenseCount: 10_000, id: f.tagId }],
		});
		await addExpenses(f, 1);
		const result = await tagUsage(f, { usage: "unused" });
		expect(result).toMatchObject({
			...unavailable,
			tagCount: 1,
			usage: "unused",
		});
		expect(tagUsagePageSchema.safeParse({ ...result, tags: [] }).success).toBe(
			false
		);
	}, 15_000);

	it("forces an honest unknown when the byte budget interrupts even without tags", async () => {
		const f = await fixture();
		await f.t.run(async ({ db }) => db.delete(f.tagId));
		await addExpenses(f, 4, {
			spentOn: "x".repeat(900_000),
			tagIds: undefined,
		});
		expect(await tagUsage(f)).toMatchObject({
			expensesCounted: 4,
			status: "complete",
			tagCount: 0,
			tags: [],
		});
		await addExpenses(f, 1, {
			spentOn: "x".repeat(900_000),
			tagIds: undefined,
		});
		expect(await tagUsage(f)).toMatchObject({ ...unavailable, tagCount: 0 });
	});

	it.each(["most_used", "least_used"] as const)(
		"ranks by %s then by name and ID across pages without gaps",
		async (sort) => {
			const f = await fixture();
			const zed = await addTag(f, "Zed");
			const alpha = await addTag(f, "Alpha");
			const alphaTie = await addTag(f, "Alpha");
			await addExpenses(f, 2, { tagIds: [zed, alpha, alphaTie] });
			await addExpenses(f, 1, { tagIds: [zed] });
			const first = await tagUsage(f, { limit: 2, sort });
			expect(first).toMatchObject({
				inUseCount: 3,
				isDone: false,
				matchedCount: 4,
				unusedCount: 1,
			});
			const second = await tagUsage(f, {
				cursor: first.nextCursor,
				limit: 1,
				sort,
			});
			const third = await tagUsage(f, {
				cursor: second.nextCursor,
				limit: 2,
				sort,
			});
			expect(third).toMatchObject({ isDone: true, nextCursor: null });
			expect(
				[
					...(first.tags ?? []),
					...(second.tags ?? []),
					...(third.tags ?? []),
				].map((tag) => [tag.id, tag.expenseCount])
			).toEqual(
				sort === "most_used"
					? [
							[zed, 3],
							[alpha, 2],
							[alphaTie, 2],
							[f.tagId, 0],
						]
					: [
							[f.tagId, 0],
							[alpha, 2],
							[alphaTie, 2],
							[zed, 3],
						]
			);
		}
	);

	it.each(["name", "count"] as const)(
		"rejects continuation when a %s changes",
		async (change) => {
			const f = await fixture();
			await addExpenses(f, 1);
			await addTag(f);
			const hidden = await addTag(f);
			const first = await tagUsage(f, { limit: 1, usage: "unused" });
			expect(first.nextCursor).not.toBeNull();
			if (change === "name") {
				// Even a rename outside this filter changes the full ranking.
				await f.t.run(async ({ db }) => db.patch(f.tagId, { name: "Renamed" }));
			} else {
				await addExpenses(f, 1, { tagIds: [hidden] });
			}
			await expect(
				tagUsage(f, { cursor: first.nextCursor, usage: "unused" })
			).rejects.toThrow("REVISION_CONFLICT");
		}
	);

	it("rejects tampering and cursors from other filters, orders, credentials or users", async () => {
		const f = await fixture();
		await addTag(f);
		const { nextCursor } = await tagUsage(f, { limit: 1 });
		if (!nextCursor) {
			throw new Error("Expected a continuation");
		}
		const altered = nextCursor.replace(LAST_MAC_DIGIT, (digit) =>
			digit === "0" ? "1" : "0"
		);
		expect(altered).not.toBe(nextCursor);
		await expect(tagUsage(f, { cursor: altered })).rejects.toThrow(
			"INVALID_INPUT"
		);
		await expect(
			tagUsage(f, { cursor: nextCursor, usage: "unused" })
		).rejects.toThrow("INVALID_INPUT");
		await expect(
			tagUsage(f, { cursor: nextCursor, sort: "least_used" })
		).rejects.toThrow("INVALID_INPUT");

		const secondHash = "b".repeat(64);
		await f.t.run(async ({ db }) =>
			db.insert("mcp_oauth_tokens", {
				connectionId: f.connectionId,
				expiresAt: Date.now() + 600_000,
				kind: "access",
				scopes: ["spendly:read"],
				tokenHash: secondHash,
			})
		);
		await expect(
			f.t.query(tagReadRefs.usage, {
				...f.credential,
				cursor: nextCursor,
				tokenHash: secondHash,
			})
		).rejects.toThrow("INVALID_INPUT");

		await f.t.run(async ({ db }) =>
			db.patch(f.connectionId, { userId: f.foreignUserId })
		);
		await expect(tagUsage(f, { cursor: nextCursor })).rejects.toThrow(
			"INVALID_INPUT"
		);
	});

	it("allows exactly 1,000 owned tags and never reports a partial ranking above that", async () => {
		const f = await fixture();
		await f.t.run(async ({ db }) => {
			for (let index = 0; index < 999; index += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Seed the full owned tag range.
				await db.insert("tags", {
					createdAt: index,
					name: `Tag ${index}`,
					userId: f.userId,
				});
			}
		});
		const first = await tagUsage(f);
		expect(first).toMatchObject({
			matchedCount: 1000,
			tagCount: 1000,
			unusedCount: 1000,
		});
		expect(first.tags).toHaveLength(20);
		await addTag(f);
		await expect(tagUsage(f, { usage: "in_use" })).rejects.toThrow(
			"RESOURCE_LIMIT_EXCEEDED"
		);
	});

	it("fails closed on malformed links and a wrong-owner expense from storage", async () => {
		const f = await fixture();
		const usageFor = async (expense: unknown) => {
			// The schema and user index normally make these corrupt rows unreachable.
			const ctx = {
				db: {
					query: () => ({
						withIndex: () => ({
							paginate: async () => ({ isDone: true, page: [expense] }),
							take: async () => [],
						}),
					}),
				},
			} as unknown as QueryCtx;
			return await readRankedTagUsage(ctx, f.userId, f.credential, {});
		};
		await expect(
			usageFor({ tagIds: "malformed", userId: f.userId })
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
		await expect(
			usageFor({ tagIds: [], userId: f.foreignUserId })
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
	});
});

describe("user-wide tag usage", () => {
	it("includes cycleless and archived-account expenses across cycles, excludes other users, and ignores money", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			const accountTypeId = await ctx.db.insert("account_types", {
				balanceNature: "asset",
				createdAt: 1,
				name: "Old",
				normalizedName: "old",
				order: 0,
				userId: f.userId,
			});
			const accountId = await ctx.db.insert("accounts", {
				accountTypeId,
				createdAt: 1,
				currentBalance: 0,
				isArchived: true,
				name: "Archived",
				startingBalance: 0,
				userId: f.userId,
			});
			for (let index = 0; index < 2; index += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				const cycleId = await ctx.db.insert("expense_cycles", {
					createdAt: index,
					endDate: "2026-02-01",
					name: "Cycle",
					startDate: "2026-01-01",
					userId: f.userId,
				});
				await ctx.db.insert("expenses", {
					accountId,
					amount: -1,
					createdAt: index,
					currencySnapshot: "unsupported",
					cycleId,
					date: "2026-01-01",
					tagIds: [f.tagId],
					userId: f.userId,
				});
			}
		});
		await addExpenses(f, 1, { amount: Number.MAX_VALUE });
		await addExpenses(f, 1, { tagIds: [f.tagId], userId: f.foreignUserId });
		await addExpenses(f, 1, {
			amount: 0,
			currencySnapshot: "UNKNOWN",
			tagIds: undefined,
		});
		const page = await f.t.query(tagReadRefs.list, f.credential);
		expect(page.tags[0]?.usage).toEqual({
			complete: true,
			countKind: "exact",
			expenseCount: 3,
			order: "date_created_asc",
			scanLimit: 1000,
			scannedExpenseCount: 4,
			scope: "all_owned_expenses",
		});
		expect(
			(await f.t.query(tagReadRefs.get, { ...f.credential, tagId: f.tagId }))
				.tag.usage
		).toEqual(page.tags[0]?.usage);
		expect(await tagUsage(f)).toMatchObject({
			expensesCounted: 4,
			inUseCount: 1,
			tagCount: 1,
			tags: [{ expenseCount: 3, id: f.tagId }],
			unusedCount: 0,
		});
	});
	it.each([1000, 1001])(
		"reports honest usage coverage for %s expenses independently from exact first-page tag count",
		async (count) => {
			const f = await fixture();
			await addExpenses(f, count);
			const page = await f.t.query(tagReadRefs.list, f.credential);
			expect(page).toMatchObject({
				complete: true,
				globalFilteredCount: 1,
				isDone: true,
				pageMatchedCount: 1,
			});
			expect(page.tags[0]?.usage).toMatchObject({
				complete: count === 1000,
				countKind: count === 1000 ? "exact" : "verified_lower_bound",
				expenseCount: 1000,
				scannedExpenseCount: 1000,
			});
		}
	);
	it("does not claim unscanned links are verified or count the sentinel", async () => {
		const f = await fixture();
		await addExpenses(f, 1000, { tagIds: [] });
		await addExpenses(f, 1, { createdAt: 1001, tagIds: [f.foreignTagId] });
		const result = await f.t.query(tagReadRefs.get, {
			...f.credential,
			tagId: f.tagId,
		});
		expect(result.tag.usage).toMatchObject({
			complete: false,
			countKind: "verified_lower_bound",
			expenseCount: 0,
			scannedExpenseCount: 1000,
		});
	});
	it("computes one shared scan for 50 tags and caches owned reference validation across 1000 expenses", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			for (let index = 0; index < 49; index += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("tags", {
					createdAt: index + 2,
					name: `T${index}`,
					userId: f.userId,
				});
			}
		});
		await addExpenses(f, 1000);
		await f.t.run(async (ctx) => {
			const selected = await ctx.db
				.query("tags")
				.withIndex("by_userId", (q) => q.eq("userId", f.userId))
				.collect();
			const query = vi.spyOn(ctx.db, "query");
			const get = vi.spyOn(ctx.db, "get");
			try {
				const usage = await readTagUsage(ctx, f.userId, selected);
				expect(query.mock.calls.map(([table]) => table)).toEqual(["expenses"]);
				expect(get).not.toHaveBeenCalled();
				expect(usage.size).toBe(50);
				expect(usage.get(f.tagId)?.expenseCount).toBe(1000);
			} finally {
				query.mockRestore();
				get.mockRestore();
			}
		});
		const page = await f.t.query(tagReadRefs.list, {
			...f.credential,
			limit: 50,
		});
		expect(page.tags).toHaveLength(50);
		expect(
			page.tags.filter((tag) => tag.usage.expenseCount === 0)
		).toHaveLength(49);
	});
	it("counts a tagged expense once per tag, verifies non-output references once, and never joins money/cycles/accounts", async () => {
		const f = await fixture();
		const other = await addTag(f);
		await addExpenses(f, 2, { tagIds: [f.tagId, other] });
		await f.t.run(async (ctx) => {
			const row = await ctx.db.get(f.tagId);
			if (!row) {
				throw new Error("Missing fixture tag");
			}
			const get = vi.spyOn(ctx.db, "get");
			try {
				expect(
					(await readTagUsage(ctx, f.userId, [row])).get(f.tagId)?.expenseCount
				).toBe(2);
				expect(get.mock.calls).toEqual([[other]]);
			} finally {
				get.mockRestore();
			}
		});
	});
	it.each(["foreign", "missing", "duplicate", "oversize", "blank_reference"])(
		"rejects %s links in list, get and ranked usage, even on filtered pages",
		async (condition) => {
			const f = await fixture();
			let tagIds = [f.tagId, f.foreignTagId];
			if (condition === "missing") {
				const deleted = await addTag(f);
				await f.t.run(async (ctx) => await ctx.db.delete(deleted));
				tagIds = [deleted];
			}
			if (condition === "duplicate") {
				tagIds = [f.tagId, f.tagId];
			}
			if (condition === "oversize") {
				tagIds = await f.t.run(async ({ db }) => {
					const ids: Id<"tags">[] = [];
					for (let i = 0; i < 21; i += 1) {
						ids.push(
							// biome-ignore lint/performance/noAwaitInLoops: Seed distinct owned links to isolate the size limit.
							await db.insert("tags", {
								createdAt: i,
								name: `Tag ${i}`,
								userId: f.userId,
							})
						);
					}
					return ids;
				});
			}
			if (condition === "blank_reference") {
				tagIds = [await addTag(f, "   ")];
			}
			await addExpenses(f, 1, { tagIds });
			const code =
				condition === "oversize"
					? "RESOURCE_LIMIT_EXCEEDED"
					: "DATA_INTEGRITY_ERROR";
			await expect(
				f.t.query(tagReadRefs.get, { ...f.credential, tagId: f.tagId })
			).rejects.toThrow(code);
			await expect(
				f.t.query(tagReadRefs.list, { ...f.credential, query: "no-match" })
			).rejects.toThrow(code);
			await expect(
				f.t.query(tagReadRefs.usage, { ...f.credential, usage: "unused" })
			).rejects.toThrow(code);
		}
	);
	it("accepts legacy null/absent tagIds as untagged but rejects malformed shapes and foreign prefix rows", async () => {
		const f = await fixture();
		// The current schema does not write null; directly exercise the read boundary for legacy/corrupt rows.
		const usageFor = async (rows: unknown[]) => {
			const take = vi.fn().mockResolvedValue(rows);
			const ctx = {
				db: {
					query: () => ({ withIndex: () => ({ order: () => ({ take }) }) }),
				},
			} as unknown as QueryCtx;
			return await readTagUsage(ctx, f.userId, []);
		};
		expect(
			(
				await usageFor([
					{ tagIds: null, userId: f.userId },
					{ userId: f.userId },
				])
			).size
		).toBe(0);
		for (const tagIds of ["not-an-array", {}, [null], [1]]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(usageFor([{ tagIds, userId: f.userId }])).rejects.toThrow(
				"DATA_INTEGRITY_ERROR"
			);
		}
		await expect(
			usageFor([{ tagIds: [], userId: f.foreignUserId }])
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
	});
});
