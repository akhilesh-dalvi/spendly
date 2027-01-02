import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import {
	adjacentCyclesSchema,
	type CycleFindPage,
	type CyclePage,
	cycleAdjacentSchema,
	cycleDetailSchema,
	cycleFindPageSchema,
	cycleMetadataSchema,
	cyclePageSchema,
	findCyclesSchema,
	getCycleSchema,
	listCyclesSchema,
} from "./cycleContracts";
import { cycleRefs } from "./cycles";

const RESOURCE = "https://test-mcp.convex.site/mcp";
const DATE = "2026-03-01";
const fixture = async (write = false) => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	vi.stubEnv("SPENDLY_MCP_CYCLE_READS_ENABLED", "true");
	const t = convexTest(schema, modules);
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "cycle-owner",
			createdAt: Date.now(),
			email: "fixture@example.test",
		});
		const foreignUserId = await ctx.db.insert("users", {
			clerkId: "cycle-other",
			createdAt: Date.now(),
			email: "other@example.test",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "fixture-client",
			createdAt: Date.now(),
			name: "Fixture",
			redirectUris: ["https://client.test/callback"],
		});
		const scopes = write
			? ["spendly:read" as const, "spendly:write" as const]
			: ["spendly:read" as const];
		const connectionId = await ctx.db.insert("mcp_connections", {
			clientId,
			createdAt: Date.now(),
			expiresAt: Date.now() + 86_400_000,
			rateCount: 0,
			rateWindowStart: Date.now(),
			resource: RESOURCE,
			scopes,
			userId,
		});
		const tokenId = await ctx.db.insert("mcp_oauth_tokens", {
			connectionId,
			expiresAt: Date.now() + 600_000,
			kind: "access",
			scopes,
			tokenHash: "a".repeat(64),
		});
		return { connectionId, foreignUserId, tokenId, userId };
	});
	const add = async (
		values: Partial<Omit<Doc<"expense_cycles">, "_id" | "_creationTime">> = {}
	) =>
		await t.run(
			async (ctx) =>
				await ctx.db.insert("expense_cycles", {
					createdAt: Date.now(),
					endDate: "2026-04-01",
					name: "March",
					startDate: "2026-03-01",
					userId: ids.userId,
					...values,
				})
		);
	return {
		t,
		...ids,
		add,
		credential: { resource: RESOURCE, tokenHash: "a".repeat(64) },
		date: DATE,
	};
};
type Fixture = Awaited<ReturnType<typeof fixture>>;
const bulk = async (f: Fixture, count: number, lateName?: string) =>
	await f.t.run(async (ctx) => {
		const ids: Id<"expense_cycles">[] = [];
		for (let index = 0; index < count; index += 1) {
			ids.push(
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("expense_cycles", {
					createdAt: index,
					endDate: "2020-02-01",
					name: index === count - 1 && lateName ? lateName : `Cycle ${index}`,
					startDate: "2020-01-01",
					userId: f.userId,
				})
			);
		}
		return ids;
	});

afterEach(() => {
	vi.unstubAllEnvs();
	vi.useRealTimers();
});

describe("cycle contracts", () => {
	it("uses strict schemas, real dates, exclusive selectors and bounded defaults", () => {
		expect(listCyclesSchema.parse({})).toEqual({ limit: 20, sort: "desc" });
		expect(findCyclesSchema.parse({ query: "March" }).mode).toBe("exact");
		for (const input of [
			{ limit: 0 },
			{ limit: 51 },
			{ limit: 1.5 },
			{ userId: "other" },
			{ date: "2026-02-30" },
			{ date: "tomorrow" },
			{ cursor: "" },
		]) {
			expect(listCyclesSchema.safeParse(input).success).toBe(false);
		}
		for (const input of [
			{},
			{ query: " " },
			{ query: "a".repeat(201) },
			{ containingDate: DATE, query: "March" },
			{ containingDate: "today", mode: "fuzzy" },
		]) {
			expect(findCyclesSchema.safeParse(input).success).toBe(false);
		}
		expect(
			findCyclesSchema.safeParse({ containingDate: "today" }).success
		).toBe(true);
		expect(
			getCycleSchema.safeParse({ cycleId: "", userId: "other" }).success
		).toBe(false);
		expect(
			adjacentCyclesSchema.safeParse({ cycleId: "x", direction: "latest" })
				.success
		).toBe(false);
	});
});

describe("cycle database authorization", () => {
	it.each([false, true])(
		"accepts verified read scope (write=%s) for all four internal queries",
		async (write) => {
			const f = await fixture(write);
			const cycleId = await f.add({
				createdSource: "web",
				lastModifiedSource: "mcp",
				revision: 4,
			});
			const args = { ...f.credential, date: DATE };
			const list = await f.t.query(cycleRefs.list, args);
			expect(cyclePageSchema.parse(list).cycles).toHaveLength(1);
			const get = await f.t.query(cycleRefs.get, { ...args, cycleId });
			expect(cycleDetailSchema.parse(get).cycle).toMatchObject({
				createdSource: "web",
				id: cycleId,
				lastModifiedSource: "mcp",
				revision: 4,
			});
			const find = await f.t.query(cycleRefs.find, { ...args, query: "March" });
			expect(cycleFindPageSchema.parse(find).selection).toBe("resolved");
			const adjacent = await f.t.query(cycleRefs.adjacent, {
				...args,
				cycleId,
				direction: "next",
			});
			expect(cycleAdjacentSchema.parse(adjacent).cycle).toBeNull();
		}
	);
	it.each([undefined, "false", "TRUE", "1"])(
		"rejects all boundaries when feature flag is %s",
		async (flag) => {
			const f = await fixture();
			vi.stubEnv("SPENDLY_MCP_CYCLE_READS_ENABLED", flag);
			const args = { ...f.credential, date: DATE };
			await expect(f.t.query(cycleRefs.list, args)).rejects.toThrow(
				"FEATURE_NOT_ENABLED"
			);
			await expect(
				f.t.query(cycleRefs.get, { ...args, cycleId: "missing" })
			).rejects.toThrow("FEATURE_NOT_ENABLED");
			await expect(
				f.t.query(cycleRefs.find, { ...args, query: "March" })
			).rejects.toThrow("FEATURE_NOT_ENABLED");
			await expect(
				f.t.query(cycleRefs.adjacent, {
					...args,
					cycleId: "missing",
					direction: "next",
				})
			).rejects.toThrow("FEATURE_NOT_ENABLED");
		}
	);
	it.each([
		"expired",
		"revoked",
		"wrong_resource",
		"missing_user",
		"missing_token",
		"no_read",
		"consumed",
		"refresh",
		"expired_connection",
	])("revalidates %s at every query boundary", async (failure) => {
		const f = await fixture();
		const cycleId = await f.add();
		await f.t.run(async (ctx) => {
			if (failure === "expired") {
				await ctx.db.patch(f.tokenId, { expiresAt: Date.now() - 1 });
			}
			if (failure === "revoked") {
				await ctx.db.patch(f.connectionId, { revokedAt: Date.now() });
			}
			if (failure === "missing_user") {
				await ctx.db.delete(f.userId);
			}
			if (failure === "missing_token") {
				await ctx.db.delete(f.tokenId);
			}
			if (failure === "no_read") {
				await ctx.db.patch(f.tokenId, { scopes: [] });
			}
			if (failure === "consumed") {
				await ctx.db.patch(f.tokenId, { consumedAt: Date.now() });
			}
			if (failure === "refresh") {
				await ctx.db.patch(f.tokenId, { kind: "refresh" });
			}
			if (failure === "expired_connection") {
				await ctx.db.patch(f.connectionId, { expiresAt: Date.now() - 1 });
			}
		});
		const args = {
			...f.credential,
			date: DATE,
			resource:
				failure === "wrong_resource" ? "https://other.test/mcp" : RESOURCE,
		};
		await expect(f.t.query(cycleRefs.list, args)).rejects.toThrow(
			"AUTHENTICATION_REQUIRED"
		);
		await expect(
			f.t.query(cycleRefs.get, { ...args, cycleId })
		).rejects.toThrow("AUTHENTICATION_REQUIRED");
		await expect(
			f.t.query(cycleRefs.find, { ...args, query: "March" })
		).rejects.toThrow("AUTHENTICATION_REQUIRED");
		await expect(
			f.t.query(cycleRefs.adjacent, { ...args, cycleId, direction: "next" })
		).rejects.toThrow("AUTHENTICATION_REQUIRED");
	});
	it("makes foreign and missing anchors indistinguishable and never scans another user", async () => {
		const f = await fixture();
		const foreignId = await f.add({ userId: f.foreignUserId });
		const missingId = await f.add();
		await f.t.run(async (ctx) => await ctx.db.delete(missingId));
		const args = { ...f.credential, date: DATE };
		for (const cycleId of [foreignId, missingId, "not-an-id", f.userId]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(
				f.t.query(cycleRefs.get, { ...args, cycleId })
			).rejects.toThrow("RESOURCE_NOT_FOUND");
			await expect(
				f.t.query(cycleRefs.adjacent, { ...args, cycleId, direction: "next" })
			).rejects.toThrow("RESOURCE_NOT_FOUND");
		}
		expect((await f.t.query(cycleRefs.list, args)).cycles).toEqual([]);
		expect(
			(await f.t.query(cycleRefs.find, { ...args, query: "March" })).selection
		).toBe("not_found");
	});
	it("returns an empty complete no-setup result without provisioning or preferences changes", async () => {
		const f = await fixture();
		const before = await f.t.run(async (ctx) => await ctx.db.get(f.userId));
		const result = await f.t.query(cycleRefs.list, {
			...f.credential,
			date: DATE,
		});
		expect(result).toMatchObject({
			complete: true,
			cycles: [],
			isDone: true,
			nextCursor: null,
			scanned: 0,
		});
		expect(await f.t.run(async (ctx) => await ctx.db.get(f.userId))).toEqual(
			before
		);
		for (const table of [
			"expense_cycles",
			"accounts",
			"categories",
			"mcp_operations",
			"mcp_audit",
		] as const) {
			expect(
				// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
				await f.t.run(async (ctx) => await ctx.db.query(table).collect())
			).toEqual([]);
		}
	});
});

describe("cycle plan filtering", () => {
	const enablePlan = () => {
		vi.stubEnv("SPENDLY_MCP_EXPENSE_READS_ENABLED", "true");
		vi.stubEnv("SPENDLY_MCP_CATEGORY_READS_ENABLED", "true");
	};
	const addCategories = async (
		f: Fixture,
		cycleId: Id<"expense_cycles">,
		plans: (number | undefined)[],
		options: { hidden?: boolean; userId?: Id<"users"> } = {}
	) => {
		await f.t.run(async ({ db }) => {
			for (const [index, plannedAmount] of plans.entries()) {
				// biome-ignore lint/performance/noAwaitInLoops: Insert plans in order to test validation after earlier matches.
				await db.insert("categories", {
					createdAt: index,
					cycleId,
					isHidden: options.hidden,
					name: "Category",
					order: index,
					plannedAmount,
					userId: options.userId ?? f.userId,
				});
			}
		});
	};

	it("classifies missing, zero, positive, mixed and hidden plans", async () => {
		const f = await fixture();
		enablePlan();
		const none = await f.add();
		const empty = await f.add();
		const zero = await f.add();
		const positive = await f.add();
		const mixed = await f.add();
		const hidden = await f.add();
		await addCategories(f, none, [undefined]);
		await addCategories(f, zero, [undefined, 0, 0]);
		await addCategories(f, positive, [1]);
		await addCategories(f, mixed, [0, 5, undefined]);
		await addCategories(f, hidden, [0], { hidden: true });
		const args = { ...f.credential, date: DATE, sort: "asc" as const };
		const withPlan = await f.t.query(cycleRefs.list, {
			...args,
			plan: "with_plan",
		});
		expect(withPlan.cycles.map(({ id, planState }) => [id, planState])).toEqual(
			[
				[zero, "planned_at_zero"],
				[positive, "planned"],
				[mixed, "planned"],
				[hidden, "planned_at_zero"],
			]
		);
		const without = await f.t.query(cycleRefs.list, {
			...args,
			plan: "without_plan",
		});
		expect(without.cycles.map(({ id, planState }) => [id, planState])).toEqual([
			[none, "no_plan"],
			[empty, "no_plan"],
		]);

		// Only list accepts the selector or returns planState.
		const plan = "with_plan";
		expect(findCyclesSchema.safeParse({ plan, query: "March" }).success).toBe(
			false
		);
		expect(getCycleSchema.safeParse({ cycleId: zero, plan }).success).toBe(
			false
		);
		expect(
			adjacentCyclesSchema.safeParse({ cycleId: zero, direction: "next", plan })
				.success
		).toBe(false);
		const [planned] = withPlan.cycles;
		const dateContext = {
			dateSource: "explicit",
			referenceDate: DATE,
			timezone: null,
		};
		expect(cycleMetadataSchema.safeParse(planned).success).toBe(false);
		expect(
			cycleDetailSchema.safeParse({ ...dateContext, cycle: planned }).success
		).toBe(false);
		expect(
			cycleAdjacentSchema.safeParse({
				...dateContext,
				anchor: planned,
				comparison: "strict_start_date",
				cycle: null,
				direction: "next",
			}).success
		).toBe(false);
		const found = await f.t.query(cycleRefs.find, { ...args, query: "March" });
		expect(
			cycleFindPageSchema.safeParse({ ...found, cycles: [planned] }).success
		).toBe(false);
	});

	it("applies status before inspecting plans and resumes through empty pages", async () => {
		const f = await fixture();
		enablePlan();
		await bulk(f, 2);
		const planned = await f.add({
			endDate: "2026-02-01",
			startDate: "2026-01-01",
		});
		await addCategories(f, planned, [0]);
		const current = await f.add();
		await addCategories(f, current, [-1]);
		const input = {
			...f.credential,
			date: DATE,
			limit: 1,
			plan: "with_plan" as const,
			sort: "asc" as const,
			status: "history" as const,
		};
		const first = await f.t.query(cycleRefs.list, input);
		expect(first).toMatchObject({
			complete: false,
			cycles: [],
			isDone: false,
			scanIncomplete: true,
			scanned: 1,
		});
		expect(first.nextCursor).not.toBeNull();
		await expect(
			f.t.query(cycleRefs.list, {
				...input,
				cursor: first.nextCursor,
				plan: "without_plan",
			})
		).rejects.toThrow("INVALID_INPUT");
		const second = await f.t.query(cycleRefs.list, {
			...input,
			cursor: first.nextCursor,
		});
		expect(second).toMatchObject({ complete: false, cycles: [], scanned: 1 });
		const third = await f.t.query(cycleRefs.list, {
			...input,
			cursor: second.nextCursor,
		});
		expect(third).toMatchObject({
			complete: false,
			cycles: [{ id: planned, planState: "planned_at_zero" }],
			scanned: 1,
		});
		const last = await f.t.query(cycleRefs.list, {
			...input,
			cursor: third.nextCursor,
		});
		expect(last).toMatchObject({
			complete: true,
			cycles: [],
			isDone: true,
			nextCursor: null,
			scanIncomplete: false,
		});
	});

	it("accepts a cursor issued with the pre-plan binding and omits planState", async () => {
		const f = await fixture();
		const [, next] = await bulk(f, 2);
		const raw = await f.t.run(async ({ db }) =>
			db
				.query("expense_cycles")
				.withIndex("by_userId_dates", (q) => q.eq("userId", f.userId))
				.order("asc")
				.paginate({ cursor: null, numItems: 1 })
		);
		const payload = JSON.stringify({
			binding: JSON.stringify(["list", DATE, "history", "asc"]),
			cursor: raw.continueCursor,
			version: 1,
		});
		const encoder = new TextEncoder();
		const key = await crypto.subtle.importKey(
			"raw",
			encoder.encode(f.credential.tokenHash),
			{ hash: "SHA-256", name: "HMAC" },
			false,
			["sign"]
		);
		const signature = await crypto.subtle.sign(
			"HMAC",
			key,
			encoder.encode(JSON.stringify([f.userId, RESOURCE, payload]))
		);
		const cursor = JSON.stringify({
			payload,
			signature: Array.from(new Uint8Array(signature), (byte) =>
				byte.toString(16).padStart(2, "0")
			).join(""),
		});
		const result = await f.t.query(cycleRefs.list, {
			...f.credential,
			cursor,
			date: DATE,
			limit: 1,
			sort: "asc",
			status: "history",
		});
		expect(result.cycles.map(({ id }) => id)).toEqual([next]);
		expect(result.cycles[0]).not.toHaveProperty("planState");
	});

	it("bounds all scanned categories together at 2,000 and allows retrying with a smaller page", async () => {
		const f = await fixture();
		enablePlan();
		const first = await f.add();
		const second = await f.add();
		await addCategories(
			f,
			first,
			Array.from({ length: 1000 }, () => 0)
		);
		await addCategories(
			f,
			second,
			Array.from({ length: 1000 }, () => 1)
		);
		const args = {
			...f.credential,
			date: DATE,
			plan: "with_plan" as const,
			sort: "asc" as const,
		};
		expect((await f.t.query(cycleRefs.list, args)).cycles).toMatchObject([
			{ id: first, planState: "planned_at_zero" },
			{ id: second, planState: "planned" },
		]);
		await addCategories(f, second, [1]);
		await expect(f.t.query(cycleRefs.list, args)).rejects.toThrow(
			"RESOURCE_LIMIT_EXCEEDED"
		);
		const page = await f.t.query(cycleRefs.list, { ...args, limit: 1 });
		expect(page).toMatchObject({
			complete: false,
			cycles: [{ id: first, planState: "planned_at_zero" }],
		});
		expect(
			(
				await f.t.query(cycleRefs.list, {
					...args,
					cursor: page.nextCursor,
					limit: 1,
				})
			).cycles
		).toMatchObject([{ id: second, planState: "planned" }]);
	});

	it.each([-1, Number.POSITIVE_INFINITY, Number.NaN])(
		"rejects an invalid plan (%s) even after finding a positive one",
		async (amount) => {
			const f = await fixture();
			enablePlan();
			const cycleId = await f.add();
			await addCategories(f, cycleId, [1, amount]);
			await expect(
				f.t.query(cycleRefs.list, {
					...f.credential,
					date: DATE,
					plan: "with_plan",
				})
			).rejects.toThrow("MONEY_AMOUNT_INVALID");
		}
	);

	it("verifies ownership even after finding a plan, and does not inspect categories without the filter", async () => {
		const f = await fixture();
		enablePlan();
		const cycleId = await f.add();
		const args = { ...f.credential, date: DATE };
		const before = await f.t.query(cycleRefs.list, args);
		await addCategories(f, cycleId, [1]);
		await addCategories(f, cycleId, [0], { userId: f.foreignUserId });
		await expect(
			f.t.query(cycleRefs.list, { ...args, plan: "with_plan" })
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
		expect(JSON.stringify(await f.t.query(cycleRefs.list, args))).toBe(
			JSON.stringify(before)
		);
	});
});

describe("cycle dates and temporal ordering", () => {
	it("uses inclusive starts and exclusive ends and returns ALL containing candidates", async () => {
		const f = await fixture();
		const feb = await f.add({
			endDate: DATE,
			name: "February",
			startDate: "2026-02-01",
		});
		const march = await f.add();
		const args = { ...f.credential, date: DATE };
		expect(
			(await f.t.query(cycleRefs.get, { ...args, cycleId: feb })).cycle.status
		).toBe("history");
		expect(
			(await f.t.query(cycleRefs.get, { ...args, cycleId: march })).cycle.status
		).toBe("current");
		const atStart = await f.t.query(cycleRefs.find, {
			...f.credential,
			containingDate: DATE,
		});
		expect(atStart.cycles.map((cycle) => cycle.id)).toEqual([march]);
		expect(atStart).toMatchObject({
			matchingMode: "containing_date",
			referenceDate: DATE,
			selection: "resolved",
		});
		await f.add({
			endDate: "2026-05-01",
			name: "Long",
			startDate: "2026-01-01",
		});
		const overlap = await f.t.query(cycleRefs.find, {
			...args,
			containingDate: DATE,
		});
		expect(overlap.cycles).toHaveLength(2);
		expect(overlap).toMatchObject({ ambiguous: true, selection: "ambiguous" });
		expect(
			(
				await f.t.query(cycleRefs.find, {
					...args,
					containingDate: "2026-05-01",
				})
			).cycles
		).toEqual([]);
	});
	it("uses strict start comparisons for previous/next, with deterministic equal-start ties", async () => {
		const f = await fixture();
		const feb = await f.add({
			endDate: DATE,
			name: "February",
			startDate: "2026-02-01",
		});
		const march = await f.add();
		const sameStart = await f.add({
			endDate: "2026-05-01",
			name: "Long March",
		});
		const april = await f.add({
			endDate: "2026-05-01",
			name: "April",
			startDate: "2026-04-01",
		});
		const args = { ...f.credential, date: DATE };
		for (const cycleId of [march, sameStart]) {
			// biome-ignore lint/performance/noAwaitInLoops: Use the same cycle fixture in order.
			const previous = await f.t.query(cycleRefs.adjacent, {
				...args,
				cycleId,
				direction: "previous",
			});
			expect(previous.cycle?.id).toBe(feb);
			expect(
				(
					await f.t.query(cycleRefs.adjacent, {
						...args,
						cycleId,
						direction: "next",
					})
				).cycle?.id
			).toBe(april);
		}
		expect(
			(
				await f.t.query(cycleRefs.adjacent, {
					...args,
					cycleId: feb,
					direction: "previous",
				})
			).cycle
		).toBeNull();
		expect(
			(
				await f.t.query(cycleRefs.adjacent, {
					...args,
					cycleId: april,
					direction: "previous",
				})
			).cycle?.id
		).toBe(sameStart);
		const ascending = await f.t.query(cycleRefs.list, { ...args, sort: "asc" });
		expect(ascending.cycles.map((cycle) => cycle.id)).toEqual([
			feb,
			march,
			sameStart,
			april,
		]);
		const descending = await f.t.query(cycleRefs.list, {
			...args,
			sort: "desc",
		});
		expect(descending.cycles.map((cycle) => cycle.id)).toEqual([
			april,
			sameStart,
			march,
			feb,
		]);
	});
	it("keeps identical start/end ties stable across pagination", async () => {
		const f = await fixture();
		const ids = await bulk(f, 7);
		const seen: string[] = [];
		let cursor: string | null = null;
		do {
			// biome-ignore lint/performance/noAwaitInLoops: Read each page in sequence using the preceding cursor or fixture state.
			const page: CyclePage = await f.t.query(cycleRefs.list, {
				...f.credential,
				cursor,
				date: DATE,
				limit: 2,
				sort: "asc",
			});
			seen.push(...page.cycles.map((cycle) => cycle.id));
			cursor = page.nextCursor;
		} while (cursor);
		expect(seen).toEqual(ids);
	});
	it.each([
		["2026-03-08T07:59:00Z", "2026-03-07"],
		["2026-03-08T08:01:00Z", "2026-03-08"],
		["2026-03-08T09:59:00Z", "2026-03-08"],
		["2026-03-08T10:01:00Z", "2026-03-08"],
		["2026-11-01T08:59:00Z", "2026-11-01"],
		["2026-11-01T09:01:00Z", "2026-11-01"],
	])(
		"classifies local today across midnight/DST at %s",
		async (now, expected) => {
			vi.useFakeTimers();
			vi.setSystemTime(new Date(now));
			const f = await fixture();
			await f.t.run(
				async (ctx) =>
					await ctx.db.patch(f.userId, { timezone: "America/Los_Angeles" })
			);
			await f.add();
			expect(await f.t.query(cycleRefs.list, f.credential)).toMatchObject({
				dateSource: "user_timezone",
				referenceDate: expected,
				timezone: "America/Los_Angeles",
			});
			expect(
				await f.t.query(cycleRefs.find, {
					...f.credential,
					containingDate: "today",
				})
			).toMatchObject({ containingDate: expected });
		}
	);
	it("requires timezone unless an explicit date is supplied, without changing it", async () => {
		const f = await fixture();
		const cycleId = await f.add();
		await expect(f.t.query(cycleRefs.list, f.credential)).rejects.toThrow(
			"TIMEZONE_REQUIRED"
		);
		await expect(
			f.t.query(cycleRefs.get, { ...f.credential, cycleId })
		).rejects.toThrow("TIMEZONE_REQUIRED");
		await expect(
			f.t.query(cycleRefs.find, { ...f.credential, query: "March" })
		).rejects.toThrow("TIMEZONE_REQUIRED");
		await expect(
			f.t.query(cycleRefs.find, {
				...f.credential,
				containingDate: "today",
				date: DATE,
			})
		).rejects.toThrow("TIMEZONE_REQUIRED");
		await expect(
			f.t.query(cycleRefs.adjacent, {
				...f.credential,
				cycleId,
				direction: "next",
			})
		).rejects.toThrow("TIMEZONE_REQUIRED");
		expect(
			(await f.t.query(cycleRefs.get, { ...f.credential, cycleId, date: DATE }))
				.referenceDate
		).toBe(DATE);
		expect(
			(await f.t.run(async (ctx) => await ctx.db.get(f.userId)))?.timezone
		).toBeUndefined();
	});
});

describe("cycle search and bounded pagination", () => {
	it("normalizes exact case/trim and reports duplicate-name ambiguity without choosing", async () => {
		const f = await fixture();
		const first = await f.add({ name: " March " });
		const args = { ...f.credential, date: DATE, query: " MARCH " };
		expect(await f.t.query(cycleRefs.find, args)).toMatchObject({
			ambiguous: false,
			normalizedQuery: "march",
			requiresConfirmationBeforeWrite: false,
			selection: "resolved",
		});
		const second = await f.add({
			endDate: "2025-04-01",
			name: "mArCh",
			startDate: "2025-03-01",
		});
		const result = await f.t.query(cycleRefs.find, args);
		expect(result.cycles.map((cycle) => cycle.id)).toEqual([first, second]);
		expect(result).toMatchObject({ ambiguous: true, selection: "ambiguous" });
	});
	it.each(["partial", "fuzzy"] as const)(
		"requires confirmation for ANY %s selection, even one exact-looking candidate",
		async (mode) => {
			const f = await fixture();
			await f.add();
			const result = await f.t.query(cycleRefs.find, {
				...f.credential,
				date: DATE,
				mode,
				query: "March",
			});
			expect(result).toMatchObject({
				matchingMode: mode,
				requiresConfirmationBeforeWrite: true,
				selection: "unresolved",
			});
			expect(result.cycles).toHaveLength(1);
			await f.add({ name: "March long" });
			expect(
				await f.t.query(cycleRefs.find, {
					...f.credential,
					date: DATE,
					mode,
					query: "March",
				})
			).toMatchObject({
				ambiguous: true,
				requiresConfirmationBeforeWrite: true,
				selection: "ambiguous",
			});
		}
	);
	it("preserves Unicode names whose normalized lowercase expands", async () => {
		const f = await fixture();
		const name = "İ".repeat(200);
		await f.add({ name });
		const result = await f.t.query(cycleRefs.find, {
			...f.credential,
			date: DATE,
			query: name,
		});
		expect(result.normalizedQuery).toHaveLength(400);
		expect(result.cycles[0].name).toBe(name);
		expect(result.selection).toBe("resolved");
	});
	it.each(["exact", "partial", "fuzzy"] as const)(
		"only claims no %s matches after a complete first scan",
		async (mode) => {
			const f = await fixture();
			await f.add();
			expect(
				await f.t.query(cycleRefs.find, {
					...f.credential,
					date: DATE,
					mode,
					query: "unrelated",
				})
			).toMatchObject({
				ambiguous: false,
				complete: true,
				selection: "not_found",
			});
		}
	);
	it("returns every dense discovery match across pages, without dropping a scanned remainder", async () => {
		const f = await fixture();
		const ids = await bulk(f, 113);
		const seen: string[] = [];
		let cursor: string | null = null;
		do {
			// biome-ignore lint/performance/noAwaitInLoops: Read each page in sequence using the preceding cursor or fixture state.
			const page: CycleFindPage = await f.t.query(cycleRefs.find, {
				...f.credential,
				cursor,
				date: DATE,
				limit: 7,
				mode: "partial",
				query: "cycle",
				sort: "asc",
			});
			expect(page.scanned).toBeLessThanOrEqual(7);
			expect(page.requiresConfirmationBeforeWrite).toBe(true);
			seen.push(...page.cycles.map((cycle) => cycle.id));
			cursor = page.nextCursor;
		} while (cursor);
		expect(seen).toEqual(ids);
	});
	it("uses deterministic fuzzy edits/token substrings without broad unrelated matches", async () => {
		const f = await fixture();
		await f.add({ name: "March travel 2026" });
		await f.add({ name: "January" });
		const typo = await f.t.query(cycleRefs.find, {
			...f.credential,
			date: DATE,
			mode: "fuzzy",
			query: "Januery",
		});
		expect(typo.cycles.map((cycle) => cycle.name)).toEqual(["January"]);
		const tokens = await f.t.query(cycleRefs.find, {
			...f.credential,
			date: DATE,
			mode: "fuzzy",
			query: "2026 March",
		});
		expect(tokens.cycles.map((cycle) => cycle.name)).toEqual([
			"March travel 2026",
		]);
		expect(
			(
				await f.t.query(cycleRefs.find, {
					...f.credential,
					date: DATE,
					mode: "partial",
					query: "travel",
				})
			).cycles
		).toHaveLength(1);
	});
	it("traverses >500 cycles with bounded pages, no dropped matches and explicit exhaustion", async () => {
		const f = await fixture();
		const ids = await bulk(f, 537);
		const seen: string[] = [];
		let cursor: string | null = null;
		do {
			// biome-ignore lint/performance/noAwaitInLoops: Read each page in sequence using the preceding cursor or fixture state.
			const page: CyclePage = await f.t.query(cycleRefs.list, {
				...f.credential,
				cursor,
				date: DATE,
				limit: 50,
				sort: "asc",
			});
			expect(page.scanned).toBeLessThanOrEqual(50);
			expect(page.complete).toBe(page.isDone);
			expect(page.scanIncomplete).toBe(!page.isDone);
			expect(page.nextCursor === null).toBe(page.isDone);
			seen.push(...page.cycles.map((cycle) => cycle.id));
			cursor = page.nextCursor;
		} while (cursor);
		expect(seen).toEqual(ids);
		expect(new Set(seen).size).toBe(537);
	});
	it("resumes past empty search pages to a late match without claiming not_found or unique", async () => {
		const f = await fixture();
		await bulk(f, 527, "Late target");
		let cursor: string | null = null;
		let scanned = 0;
		const seen: string[] = [];
		do {
			// biome-ignore lint/performance/noAwaitInLoops: Read each page in sequence using the preceding cursor or fixture state.
			const page: CycleFindPage = await f.t.query(cycleRefs.find, {
				...f.credential,
				cursor,
				date: DATE,
				limit: 50,
				query: "Late target",
				sort: "asc",
			});
			scanned += page.scanned;
			expect(page.selection).toBe("unresolved");
			expect(page.ambiguous).toBeNull();
			if (page.scanIncomplete) {
				expect(page.cycles).toEqual([]);
			}
			seen.push(...page.cycles.map((cycle) => cycle.name));
			cursor = page.nextCursor;
		} while (cursor);
		expect(scanned).toBe(527);
		expect(seen).toEqual(["Late target"]);
	});
	it("does not claim exact uniqueness when a duplicate may remain in the scan", async () => {
		const f = await fixture();
		await f.add();
		await f.add();
		const args = { ...f.credential, date: DATE, limit: 1, query: "March" };
		const first = await f.t.query(cycleRefs.find, args);
		expect(first).toMatchObject({
			ambiguous: null,
			complete: false,
			selection: "unresolved",
		});
		const second = await f.t.query(cycleRefs.find, {
			...args,
			cursor: first.nextCursor,
		});
		expect(second).toMatchObject({
			ambiguous: null,
			complete: true,
			selection: "unresolved",
		});
		expect(second.cycles[0].id).not.toBe(first.cycles[0].id);
	});
	it("paginates ALL date-containing matches rather than stopping at one or two", async () => {
		const f = await fixture();
		await bulk(f, 31);
		let cursor: string | null = null;
		const seen = new Set<string>();
		do {
			// biome-ignore lint/performance/noAwaitInLoops: Read each page in sequence using the preceding cursor or fixture state.
			const page: CycleFindPage = await f.t.query(cycleRefs.find, {
				...f.credential,
				containingDate: "2020-01-01",
				cursor,
				limit: 7,
			});
			for (const cycle of page.cycles) {
				seen.add(cycle.id);
			}
			cursor = page.nextCursor;
		} while (cursor);
		expect(seen.size).toBe(31);
	});
	it("filters status, preserves index sort, and exposes empty filtered pages", async () => {
		const f = await fixture();
		const history = await f.add({ endDate: DATE, startDate: "2026-02-01" });
		const current = await f.add();
		const upcoming = await f.add({
			endDate: "2026-05-01",
			startDate: "2026-04-01",
		});
		const args = { ...f.credential, date: DATE, sort: "asc" as const };
		for (const [status, id] of [
			["history", history],
			["current", current],
			["upcoming", upcoming],
		] as const) {
			expect(
				// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
				(await f.t.query(cycleRefs.list, { ...args, status })).cycles.map(
					(cycle) => cycle.id
				)
			).toEqual([id]);
			expect(
				(
					await f.t.query(cycleRefs.find, { ...args, query: "March", status })
				).cycles.map((cycle) => cycle.id)
			).toEqual([id]);
		}
		const empty = await f.t.query(cycleRefs.list, {
			...args,
			limit: 1,
			status: "upcoming",
		});
		expect(empty).toMatchObject({ complete: false, cycles: [], scanned: 1 });
		expect(empty.nextCursor).not.toBeNull();
	});
	it.each(["list", "find", "containing"] as const)(
		"continues %s using the returned reference date across midnight and timezone changes",
		async (operation) => {
			vi.useFakeTimers();
			vi.setSystemTime(new Date("2026-03-01T23:59:59.000Z"));
			const f = await fixture();
			await f.t.run(
				async (ctx) => await ctx.db.patch(f.userId, { timezone: "UTC" })
			);
			const ids = await bulk(f, 3);
			if (operation === "containing") {
				await f.t.run(async (ctx) => {
					for (const id of ids) {
						// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
						await ctx.db.patch(id, {
							endDate: "2026-04-01",
							startDate: "2026-03-01",
						});
					}
				});
			}
			const ref = operation === "list" ? cycleRefs.list : cycleRefs.find;
			const args = {
				...f.credential,
				limit: 1,
				...(operation === "find"
					? { mode: "partial" as const, query: "cycle" }
					: {}),
				...(operation === "containing" ? { containingDate: "today" } : {}),
			};
			const first = await f.t.query(ref, args);
			expect(first).toMatchObject({
				complete: false,
				dateSource: "user_timezone",
				referenceDate: "2026-03-01",
			});
			vi.setSystemTime(new Date("2026-03-02T00:00:01.000Z"));
			await expect(
				f.t.query(ref, { ...args, cursor: first.nextCursor })
			).rejects.toThrow("INVALID_INPUT");
			await f.t.run(
				async (ctx) =>
					await ctx.db.patch(f.userId, { timezone: "Pacific/Auckland" })
			);
			const next = await f.t.query(ref, {
				...args,
				cursor: first.nextCursor,
				date: first.referenceDate,
				...(operation === "containing"
					? { containingDate: first.referenceDate }
					: {}),
			});
			expect(next).toMatchObject({
				dateSource: "explicit",
				referenceDate: first.referenceDate,
				timezone: "Pacific/Auckland",
			});
			expect(next.cycles).toHaveLength(1);
			expect(next.cycles[0].id).not.toBe(first.cycles[0].id);
		}
	);

	it("binds cursors to user, operation, normalized selector, date, status and sort", async () => {
		const f = await fixture();
		await bulk(f, 3);
		const args = {
			...f.credential,
			date: DATE,
			limit: 1,
			mode: "partial" as const,
			query: "cycle",
		};
		const first = await f.t.query(cycleRefs.find, args);
		const cursor = first.nextCursor;
		expect(cursor).not.toBeNull();
		expect(
			await f.t.query(cycleRefs.find, { ...args, cursor, query: " CYCLE " })
		).toMatchObject({ scanned: 1 });
		for (const change of [
			{ query: "other" },
			{ mode: "fuzzy" as const },
			{ sort: "asc" as const },
			{ date: "2026-03-02" },
			{ status: "history" as const },
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(
				f.t.query(cycleRefs.find, { ...args, ...change, cursor })
			).rejects.toThrow("INVALID_INPUT");
		}
		await expect(
			f.t.query(cycleRefs.find, {
				...f.credential,
				containingDate: DATE,
				cursor,
			})
		).rejects.toThrow("INVALID_INPUT");
		await expect(
			f.t.query(cycleRefs.list, { ...f.credential, cursor, date: DATE })
		).rejects.toThrow("INVALID_INPUT");
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.connectionId, { userId: f.foreignUserId })
		);
		await expect(
			f.t.query(cycleRefs.find, { ...args, cursor })
		).rejects.toThrow("INVALID_INPUT");
	});
	it("rejects malformed and tampered cursors rather than accepting arbitrary index positions", async () => {
		const f = await fixture();
		await bulk(f, 3);
		const args = { ...f.credential, date: DATE, limit: 1 };
		const first = await f.t.query(cycleRefs.list, args);
		const envelope = JSON.parse(first.nextCursor ?? "{}");
		const tampered = JSON.stringify({ ...envelope, signature: "0".repeat(64) });
		for (const cursor of [
			"garbage",
			"{}",
			"null",
			"[]",
			tampered,
			"a".repeat(8193),
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(
				f.t.query(cycleRefs.list, { ...args, cursor })
			).rejects.toThrow("INVALID_INPUT");
		}
		// Convex's opaque index cursor may encode user/date keys; credentials must not leak.
		expect(JSON.parse(envelope.payload).binding).not.toContain(f.userId);
		expect(first.nextCursor).not.toContain(f.credential.tokenHash);
	});
});

describe("stored cycle integrity", () => {
	it("rejects invalid provenance and unknown output fields in the shared metadata contract", async () => {
		const f = await fixture();
		const cycleId = await f.add();
		const { cycle } = await f.t.query(cycleRefs.get, {
			...f.credential,
			cycleId,
			date: DATE,
		});
		for (const values of [
			{ createdSource: "unknown" },
			{ lastModifiedSource: "agent" },
			{ createdAt: Number.NaN },
			{ userId: f.userId },
		]) {
			expect(
				cycleMetadataSchema.safeParse({ ...cycle, ...values }).success
			).toBe(false);
		}
	});
	it("validates the selected adjacent record as well as the owned anchor", async () => {
		const f = await fixture();
		const cycleId = await f.add();
		await f.add({ endDate: "2026-99-01", startDate: "2026-04-01" });
		await expect(
			f.t.query(cycleRefs.adjacent, {
				...f.credential,
				cycleId,
				date: DATE,
				direction: "next",
			})
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
	});
	it.each([
		{ startDate: "2026-02-30" },
		{ endDate: "2026-99-01" },
		{ endDate: DATE },
		{ endDate: "2026-02-01" },
		{ name: " " },
		{ revision: 0 },
		{ revision: 1.5 },
		{ revision: Number.MAX_SAFE_INTEGER + 1 },
		{ createdAt: -1 },
	])("rejects malformed metadata %j on all read paths", async (values) => {
		const f = await fixture();
		const cycleId = await f.add(values);
		const args = { ...f.credential, date: DATE };
		await expect(f.t.query(cycleRefs.list, args)).rejects.toThrow(
			"DATA_INTEGRITY_ERROR"
		);
		await expect(
			f.t.query(cycleRefs.get, { ...args, cycleId })
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
		await expect(
			f.t.query(cycleRefs.find, { ...args, query: "no match" })
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
		await expect(
			f.t.query(cycleRefs.adjacent, { ...args, cycleId, direction: "next" })
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
	});
	it("fails on oversized stored names, never truncates legacy text", async () => {
		const f = await fixture();
		const cycleId = await f.add({ name: "x".repeat(201) });
		const args = { ...f.credential, date: DATE };
		await expect(
			f.t.query(cycleRefs.get, { ...args, cycleId })
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await expect(f.t.query(cycleRefs.list, args)).rejects.toThrow(
			"RESOURCE_LIMIT_EXCEEDED"
		);
	});
	it("enforces a byte result bound for multibyte names", async () => {
		const f = await fixture();
		for (let index = 0; index < 50; index += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
			await f.add({ name: "界".repeat(200) });
		}
		await expect(
			f.t.query(cycleRefs.list, { ...f.credential, date: DATE, limit: 50 })
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		expect(
			(
				await f.t.query(cycleRefs.list, {
					...f.credential,
					date: DATE,
					limit: 1,
				})
			).cycles[0].name
		).toBe("界".repeat(200));
	});
});
