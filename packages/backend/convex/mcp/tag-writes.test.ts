import { ConvexError } from "convex/values";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { MAX_OWNED_TAGS } from "../domain/tagOperations";
import { forEachSequential } from "../lib/async";
import schema from "../schema";
import { modules } from "../test.setup";
import { commitIndividually } from "./batches";
import { type McpScope, READ_SCOPE, WRITE_SCOPE } from "./config";
import { expenseWriteRefs } from "./expenseWrites";
import { OPERATION_RETENTION_MS } from "./foundation";
import {
	assertTagProposalBudget,
	MAX_TAG_RECEIPT_BYTES,
	recoverTagReceipt,
	tagJsonBytes,
} from "./tagWriteBudgetHelpers";
import {
	compactTagReceipt,
	tagOperationIdSchema,
	tagStatusReceiptSchema,
	tagWriteBatchInputSchema,
	tagWriteBatchResultSchema,
	tagWriteCommandSchema,
	tagWriteReceiptSchema,
	tagWriteResultSchema,
} from "./tagWriteContracts";
import { tagFingerprint } from "./tagWriteHelpers";
import { MAX_PENDING_TAG_OPERATIONS, tagWriteRefs } from "./tagWrites";

const RESOURCE = "https://test-mcp.convex.site/mcp";
const SHA256 = /^[a-f0-9]{64}$/u;
type Command = z.input<typeof tagWriteCommandSchema>;
const operationId = (index = 0) => index.toString().padStart(43, "a");
const fixture = async (transactionLimits = false) => {
	for (const flag of [
		"CYCLE_READS",
		"EXPENSE_READS",
		"CATEGORY_READS",
		"ACCOUNT_READS",
		"TAG_READS",
		"TAG_WRITES",
	]) {
		vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, "true");
	}
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	const t = convexTest({ modules, schema, transactionLimits });
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "owner",
			createdAt: Date.now(),
			email: "owner@example.test",
		});
		const foreignUserId = await ctx.db.insert("users", {
			clerkId: "foreign",
			createdAt: Date.now(),
			email: "foreign@example.test",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "fixture",
			createdAt: Date.now(),
			name: "Fixture",
			redirectUris: ["https://client.test/callback"],
		});
		const tagId = await ctx.db.insert("tags", {
			createdAt: Date.now(),
			createdSource: "web",
			name: " Travel ",
			userId,
		});
		const otherTagId = await ctx.db.insert("tags", {
			createdAt: Date.now(),
			lastModifiedSource: "cli",
			name: "Work",
			userId,
		});
		const foreignTagId = await ctx.db.insert("tags", {
			createdAt: Date.now(),
			name: "Private",
			userId: foreignUserId,
		});
		const cycleId = await ctx.db.insert("expense_cycles", {
			createdAt: Date.now(),
			endDate: "2026-01-31",
			name: "Cycle",
			startDate: "2026-01-01",
			userId,
		});
		const categoryId = await ctx.db.insert("categories", {
			createdAt: Date.now(),
			cycleId,
			name: "Category",
			order: 0,
			plannedAmount: 123,
			userId,
		});
		const typeId = await ctx.db.insert("account_types", {
			balanceNature: "asset",
			createdAt: Date.now(),
			name: "Cash",
			normalizedName: "cash",
			order: 0,
			userId,
		});
		const accountId = await ctx.db.insert("accounts", {
			accountTypeId: typeId,
			createdAt: Date.now(),
			currentBalance: -321,
			isArchived: true,
			name: "Archived unknown currency",
			startingBalance: -123,
			userId,
		});
		const expenseId = await ctx.db.insert("expenses", {
			accountId,
			amount: 12.34,
			categoryId,
			createdAt: Date.now(),
			createdSource: "web",
			currencySnapshot: "legacy-unknown",
			cycleId,
			date: "2026-01-03",
			lastModifiedSource: "cli",
			normalizedSpentOn: "untouched note",
			spentOn: "untouched note",
			tagIds: [tagId],
			userId,
		});
		const foreignExpenseId = await ctx.db.insert("expenses", {
			amount: 1,
			createdAt: Date.now(),
			date: "2026-01-03",
			userId: foreignUserId,
		});
		await ctx.db.insert("account_transactions", {
			accountId,
			amount: -12.34,
			balanceAfter: -321,
			createdAt: Date.now(),
			date: "2026-01-03",
			expenseId,
			note: "ledger unchanged",
			source: "web",
			type: "expense",
			userId,
		});
		await ctx.db.patch(userId, { defaultAccountId: accountId });
		return {
			accountId,
			clientId,
			expenseId,
			foreignExpenseId,
			foreignTagId,
			foreignUserId,
			otherTagId,
			tagId,
			userId,
		};
	});
	let serial = 0;
	const connect = async (writable = true, userId = ids.userId) => {
		serial += 1;
		const tokenHash = serial.toString().padStart(64, "a");
		const connectionId = await t.run(async (ctx) => {
			const scopes: McpScope[] = writable
				? [READ_SCOPE, WRITE_SCOPE]
				: [READ_SCOPE];
			const insertedConnectionId = await ctx.db.insert("mcp_connections", {
				clientId: ids.clientId,
				createdAt: Date.now(),
				expiresAt: Date.now() + OPERATION_RETENTION_MS * 2,
				rateCount: 0,
				rateWindowStart: Date.now(),
				resource: RESOURCE,
				scopes,
				userId,
			});
			await ctx.db.insert("mcp_oauth_tokens", {
				connectionId: insertedConnectionId,
				expiresAt: Date.now() + OPERATION_RETENTION_MS * 2,
				kind: "access",
				scopes,
				tokenHash,
			});
			return insertedConnectionId;
		});
		return { connectionId, credential: { resource: RESOURCE, tokenHash } };
	};
	const connection = await connect();
	const create: Command = { name: "New tag", operation: "create_tag" };
	const rename = (
		name = "Renamed",
		expectedRevision = 1
	): Extract<Command, { operation: "rename_tag" }> => ({
		expectedRevision,
		name,
		operation: "rename_tag",
		tagId: ids.tagId,
	});
	const update = (
		mode: "add" | "remove" | "replace" | "clear" = "add",
		tagIds?: string[],
		expectedRevision = 1
	): Command => ({
		expectedRevision,
		expenseId: ids.expenseId,
		mode,
		operation: "update_expense_tags",
		...(tagIds === undefined ? {} : { tagIds }),
	});
	const prepare = async (input: Command = create, index = 0) =>
		await t.mutation(tagWriteRefs.prepare, {
			...connection.credential,
			input,
			operationId: operationId(index),
		});
	const preflight = async (input: Command = create) =>
		await t.query(tagWriteRefs.preflight, { ...connection.credential, input });
	const commit = async (index = 0) =>
		await t.mutation(tagWriteRefs.commit, {
			...connection.credential,
			operationId: operationId(index),
		});
	const receipt = async (index = 0) =>
		await t.query(tagWriteRefs.receipt, {
			...connection.credential,
			operationId: operationId(index),
		});
	const entities = async () =>
		await t.run(async (ctx) => ({
			accounts: await ctx.db.query("accounts").collect(),
			categories: await ctx.db.query("categories").collect(),
			cycles: await ctx.db.query("expense_cycles").collect(),
			expenses: await ctx.db.query("expenses").collect(),
			ledger: await ctx.db.query("account_transactions").collect(),
			tags: await ctx.db.query("tags").collect(),
			users: await ctx.db.query("users").collect(),
		}));
	const records = async () =>
		await t.run(async (ctx) => ({
			audits: await ctx.db.query("mcp_audit").collect(),
			operations: await ctx.db.query("mcp_tag_operations").collect(),
		}));
	const patchOperation = async (values: Partial<Doc<"mcp_tag_operations">>) =>
		await t.run(async (ctx) => {
			const row = await ctx.db
				.query("mcp_tag_operations")
				.withIndex("by_operationId", (q) => q.eq("operationId", operationId()))
				.unique();
			if (!row) {
				throw new Error("Missing operation");
			}
			await ctx.db.patch(row._id, values);
		});
	const addTags = async (count: number, name = "Tag") =>
		await t.run(async (ctx) => {
			const tagIds: Id<"tags">[] = [];
			for (let index = 0; index < count; index += 1) {
				tagIds.push(
					// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
					await ctx.db.insert("tags", {
						createdAt: Date.now(),
						name: `${name}${index}`,
						userId: ids.userId,
					})
				);
			}
			return tagIds;
		});
	return {
		t,
		...ids,
		...connection,
		addTags,
		commit,
		connect,
		create,
		entities,
		patchOperation,
		preflight,
		prepare,
		receipt,
		records,
		rename,
		update,
	};
};
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	vi.useRealTimers();
});

describe("strict tag command admission", () => {
	it.each([
		{ name: " ", operation: "create_tag" },
		{ name: "a".repeat(201), operation: "create_tag" },
		{ amount: 2, name: "x", operation: "create_tag" },
		{ name: "x", onDuplicate: "merge", operation: "create_tag" },
		{ name: "x", operation: "rename_tag", tagId: "id" },
		{ expectedRevision: 0, name: "x", operation: "rename_tag", tagId: "id" },
		{
			expectedRevision: 1,
			expenseId: "id",
			mode: "clear",
			operation: "update_expense_tags",
			tagIds: ["id"],
		},
		{
			expectedRevision: 1,
			expenseId: "id",
			mode: "add",
			operation: "update_expense_tags",
			tagIds: [],
		},
		{
			expectedRevision: 1,
			expenseId: "id",
			mode: "remove",
			operation: "update_expense_tags",
		},
		{
			expectedRevision: 1,
			expenseId: "id",
			mode: "replace",
			operation: "update_expense_tags",
			tagIds: ["id", "id"],
		},
		{
			expectedRevision: 1,
			expenseId: "id",
			mode: "replace",
			operation: "update_expense_tags",
			tagIds: Array.from({ length: 21 }, (_, i) => `id${i}`),
		},
		{
			expectedRevision: 1,
			expenseId: "id",
			mode: "replace",
			name: "automatic tag",
			operation: "update_expense_tags",
			tagIds: [],
		},
	])("rejects invalid command %#", (input) => {
		expect(tagWriteCommandSchema.safeParse(input).success).toBe(false);
	});
	it("defaults reuse, trims only explicit names, and accepts clear/replace empty", () => {
		expect(
			tagWriteCommandSchema.parse({ name: " New ", operation: "create_tag" })
		).toEqual({ name: "New", onDuplicate: "reuse", operation: "create_tag" });
		for (const mode of ["clear", "replace"]) {
			expect(
				tagWriteCommandSchema.safeParse({
					expectedRevision: 1,
					expenseId: "id",
					mode,
					operation: "update_expense_tags",
					tagIds: [],
				}).success
			).toBe(true);
		}
		expect(tagOperationIdSchema.safeParse(operationId()).success).toBe(true);
		expect(tagOperationIdSchema.safeParse("caller-id").success).toBe(false);
	});
	it("preflight is read only, nested and returns normalized admitted input", async () => {
		const f = await fixture();
		const before = await f.entities();
		expect(
			await f.preflight({ name: " New ", operation: "create_tag" })
		).toMatchObject({
			input: { name: "New", onDuplicate: "reuse", operation: "create_tag" },
			proposal: { created: true, reused: false },
		});
		expect(await f.entities()).toEqual(before);
		expect(await f.records()).toEqual({ audits: [], operations: [] });
		await expect(
			f.prepare({ name: " ", operation: "create_tag" })
		).rejects.toThrow("INVALID_INPUT");
		expect(await f.records()).toEqual({ audits: [], operations: [] });
	});
});

describe("create and rename tags", () => {
	it("reuses a unique normalized match without any spelling/revision/provenance effects", async () => {
		const f = await fixture();
		const before = await f.entities();
		const p = await f.prepare({ name: " travel ", operation: "create_tag" });
		expect(p.proposal).toMatchObject({
			after: [{ name: " Travel ", revision: 1 }],
			before: [{ name: " Travel ", revision: 1 }],
			changed: false,
			created: false,
			reused: true,
		});
		expect(await f.commit()).toMatchObject({
			result: {
				changed: false,
				created: false,
				entityId: f.tagId,
				reused: true,
				revision: 1,
			},
			state: "committed",
		});
		expect(await f.entities()).toEqual(before);
	});
	it("creates a new provenance snapshot and preserves unrelated entities", async () => {
		const f = await fixture();
		const before = await f.entities();
		const p = await f.prepare({ name: " Fresh ", operation: "create_tag" });
		expect(p.proposal).toMatchObject({
			after: [{ id: null, name: "Fresh", revision: 1 }],
			before: [],
			created: true,
			reused: false,
		});
		const c = await f.commit();
		expect(c).toMatchObject({
			result: { changed: true, created: true, reused: false, revision: 1 },
			state: "committed",
		});
		const after = await f.entities();
		expect(
			after.tags.find((tag) => tag._id === c.result?.entityId)
		).toMatchObject({
			createdSource: "mcp",
			lastModifiedSource: "mcp",
			name: "Fresh",
			revision: 1,
		});
		expect({ ...after, tags: before.tags }).toEqual(before);
		expect(p.proposal.notice).toContain("persists separately");
	});
	it("rejects disallowed duplicates and ambiguous matches rather than selecting one", async () => {
		const f = await fixture();
		await expect(
			f.prepare({
				name: "TRAVEL",
				onDuplicate: "error",
				operation: "create_tag",
			})
		).rejects.toThrow("INVALID_INPUT");
		await f.t.run(async (ctx) => {
			await ctx.db.insert("tags", {
				createdAt: Date.now(),
				name: "travel",
				userId: f.userId,
			});
		});
		await expect(
			f.prepare({ name: "travel", operation: "create_tag" })
		).rejects.toThrow("INVALID_INPUT");
		expect(await f.records()).toEqual({ audits: [], operations: [] });
	});
	it("finds unique matches and ambiguity beyond 500 rows", async () => {
		const f = await fixture();
		await f.addTags(510);
		const [late] = await f.addTags(1, "Late");
		expect(
			(await f.prepare({ name: "late0", operation: "create_tag" })).proposal
				.tagId
		).toBe(late);
		await f.t.run(async (ctx) => {
			await ctx.db.insert("tags", {
				createdAt: Date.now(),
				name: " LATE0 ",
				userId: f.userId,
			});
		});
		await expect(
			f.preflight({ name: "late0", operation: "create_tag" })
		).rejects.toThrow("INVALID_INPUT");
		expect(await f.commit()).toMatchObject({
			errorCode: "INVALID_INPUT",
			state: "failed",
		});
	});
	it("fails closed beyond the full 1000-row cap, allows reuse at cap but no new row", async () => {
		const f = await fixture();
		await f.addTags(MAX_OWNED_TAGS - 2);
		expect(
			(await f.preflight({ name: "travel", operation: "create_tag" })).proposal
				.reused
		).toBe(true);
		await expect(f.preflight()).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await f.addTags(1, "Overflow");
		await expect(
			f.prepare({ name: "travel", operation: "create_tag" })
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
	});
	it("rechecks concurrent creation and never silently changes a prepared create to reuse", async () => {
		const f = await fixture();
		await f.prepare();
		await f.prepare(f.create, 1);
		const first = await f.commit();
		expect(first.result?.created).toBe(true);
		expect(await f.commit(1)).toMatchObject({
			errorCode: "REVISION_CONFLICT",
			state: "failed",
		});
		expect(await f.commit()).toEqual(first);
		const p = await f.prepare(f.create, 2);
		expect(p.proposal.reused).toBe(true);
	});
	it("rejects a conflicting rename at prepare without saving an operation or audit", async () => {
		const f = await fixture();
		const before = await f.entities();
		await expect(f.prepare(f.rename(" wORK "))).rejects.toMatchObject({
			data: { code: "INVALID_INPUT" },
		});
		expect(await f.entities()).toEqual(before);
		expect(await f.records()).toEqual({ audits: [], operations: [] });
	});
	it("fails a prepared rename if a Web save claims the name, and replays the failure", async () => {
		const f = await fixture();
		const owner = f.t.withIdentity({ subject: "owner" });
		await f.prepare(f.rename("Offsite"));
		const claimedId = await owner.mutation(api.tags.create, {
			name: " offSITE ",
		});
		const before = await f.entities();
		const failed = await f.commit();
		expect(failed).toMatchObject({
			errorCode: "INVALID_INPUT",
			result: null,
			state: "failed",
		});
		expect(await f.entities()).toEqual(before);
		const recorded = await f.records();
		expect(recorded.audits.map(({ outcome }) => outcome)).toEqual([
			"prepared",
			"failed",
		]);
		await owner.mutation(api.tags.update, {
			name: "Released",
			tagId: claimedId,
		});
		expect(await f.commit()).toEqual(failed);
		expect(await f.receipt()).toEqual(failed);
		expect(await f.records()).toEqual(recorded);
	});
	it("renames only the explicit ID after an unrelated tag is added and retains associations", async () => {
		const f = await fixture();
		const p = await f.prepare(f.rename(" Private "));
		await f.addTags(1);
		const before = await f.entities();
		expect(p.proposal).toMatchObject({
			after: [{ id: f.tagId, name: "Private", revision: 2 }],
			before: [{ id: f.tagId, name: " Travel " }],
		});
		const committed = await f.commit();
		expect(committed).toMatchObject({
			result: {
				changed: true,
				created: false,
				entityId: f.tagId,
				reused: false,
				revision: 2,
			},
			state: "committed",
		});
		const after = await f.entities();
		expect(after.tags.find((tag) => tag._id === f.otherTagId)).toEqual(
			before.tags.find((tag) => tag._id === f.otherTagId)
		);
		expect({ ...after, tags: before.tags }).toEqual(before);
		expect(after.tags.find((tag) => tag._id === f.tagId)).toMatchObject({
			createdSource: "web",
			lastModifiedSource: "mcp",
			name: "Private",
			revision: 2,
		});
		await f.t.withIdentity({ subject: "owner" }).mutation(api.tags.update, {
			name: "Later",
			tagId: f.tagId,
		});
		expect(await f.commit()).toEqual(committed);
		expect(await f.t.run((ctx) => ctx.db.get(f.tagId))).toMatchObject({
			name: "Later",
		});
	});
	it("retains a true no-op and allows own-case fixes beside an old duplicate", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.tagId, { name: "Travel" });
			await ctx.db.patch(f.otherTagId, { name: " tRAVEL " });
		});
		const before = await f.entities();
		await f.prepare(f.rename(" Travel "));
		expect(await f.commit()).toMatchObject({
			result: { changed: false, revision: 1 },
		});
		expect(await f.entities()).toEqual(before);
		await f.prepare(f.rename("TRAVEL"), 1);
		expect(await f.commit(1)).toMatchObject({
			result: { changed: true, revision: 2 },
		});
	});
	it.each(["free", "taken", "finished"] as const)(
		"recovers a pre-fix rename row with a %s name without changing the stored format",
		async (scenario) => {
			const f = await fixture();
			const name = scenario === "free" ? "Offsite" : "Work";
			const input = f.rename(name);
			const result = {
				changed: true,
				created: false,
				entityId: f.tagId,
				entityKind: "tag",
				reused: false,
				revision: 2,
				source: "mcp",
			} as const;
			const proposal = {
				after: [{ id: f.tagId, name, revision: 2 }],
				afterRevision: 2,
				before: [{ id: f.tagId, name: " Travel ", revision: 1 }],
				beforeRevision: 1,
				changed: true,
				created: false,
				expenseId: null,
				notice:
					"Metadata only: no financial effects or expense creation. Create matches trimmed case-insensitive names: reuse returns a unique existing tag unchanged; error rejects any match; ambiguous matches are rejected. Rename never merges tags or changes associations. Assignment uses existing owned IDs only. Create/reuse persists separately from any later expense creation; failure or cancellation of that expense does not undo this tag.",
				operation: input.operation,
				reused: false,
				tagId: f.tagId,
			} satisfies Doc<"mcp_tag_operations">["proposal"];
			const createdAt = Date.now();
			await f.t.run(async (ctx) => {
				const tag = await ctx.db.get(f.tagId);
				const user = await ctx.db.get(f.userId);
				if (!(tag && user)) {
					throw new Error("Missing stored rename fixture");
				}
				// Before the fix, the only rename dependency was the full target tag.
				const record = {
					connectionId: f.connectionId,
					createdAt,
					expiresAt: createdAt + OPERATION_RETENTION_MS,
					fingerprint: await tagFingerprint([tag]),
					input,
					operationId: operationId(),
					profileFingerprint: await tagFingerprint(user),
					proposal,
					userId: f.userId,
				};
				const preparedFingerprint = await tagFingerprint(record);
				if (scenario === "finished") {
					await ctx.db.patch(f.tagId, {
						lastModifiedSource: "mcp",
						name,
						revision: 2,
					});
					await ctx.db.insert("mcp_tag_operations", {
						...record,
						committedAt: createdAt,
						preparedFingerprint,
						result,
						state: "committed",
					});
				} else {
					await ctx.db.insert("mcp_tag_operations", {
						...record,
						preparedFingerprint,
						result: null,
						state: "prepared",
					});
				}
			});
			const before = await f.entities();
			const receipt = await f.commit();
			expect(receipt).toMatchObject(
				scenario === "taken"
					? {
							errorCode: "INVALID_INPUT",
							proposal,
							result: null,
							state: "failed",
						}
					: { errorCode: null, proposal, result, state: "committed" }
			);
			const after = await f.entities();
			if (scenario === "free") {
				expect(after.tags.find((tag) => tag._id === f.tagId)).toMatchObject({
					name,
					revision: 2,
				});
				expect({ ...after, tags: before.tags }).toEqual(before);
			} else {
				expect(after).toEqual(before);
			}
			const records = await f.records();
			expect(records.audits.map(({ outcome }) => outcome)).toEqual(
				scenario === "finished"
					? []
					: [scenario === "free" ? "committed" : "failed"]
			);
			expect(await f.receipt()).toEqual(receipt);
			expect(await f.commit()).toEqual(receipt);
			expect(await f.records()).toEqual(records);
		}
	);

	it("scans beyond 1,000 tags through the last row and leaves saves untouched above Convex's read limit", {
		timeout: 30_000,
	}, async () => {
		const f = await fixture(true);
		const owner = f.t.withIdentity({ subject: "owner" });
		await f.addTags(1000);

		const lastName = " tAG999 ";
		const initial = await f.entities();
		const conflict = { data: "TAG_NAME_CONFLICT" };
		await expect(
			owner.mutation(api.tags.create, { name: lastName })
		).rejects.toMatchObject(conflict);
		expect(await f.entities()).toEqual(initial);
		await expect(
			owner.mutation(api.tags.update, { name: lastName, tagId: f.otherTagId })
		).rejects.toMatchObject(conflict);
		expect(await f.entities()).toEqual(initial);
		await expect(f.prepare(f.rename(lastName))).rejects.toMatchObject({
			data: { code: "INVALID_INPUT" },
		});
		expect(await f.entities()).toEqual(initial);

		const webId = await owner.mutation(api.tags.create, { name: "Web create" });
		expect(
			await owner.mutation(api.tags.update, {
				name: "Web rename",
				tagId: webId,
			})
		).toMatchObject({ name: "Web rename" });
		const mcpName = "x".repeat(120);
		await f.prepare(f.rename(mcpName));
		expect(await f.commit()).toMatchObject({ state: "committed" });
		expect(await f.t.run((ctx) => ctx.db.get(f.tagId))).toMatchObject({
			name: mcpName,
			revision: 2,
		});

		await forEachSequential(
			Array.from({ length: 30 }, (_, index) => index),
			async (index) => {
				await f.addTags(1000, `Batch${index}-`);
			}
		);
		await f.addTags(900, "Near limit");
		expect(
			await owner.mutation(api.tags.update, {
				name: "Near limit",
				tagId: webId,
			})
		).toMatchObject({ name: "Near limit" });
		expect(await f.prepare(f.rename("MCP overflow", 2), 1)).toMatchObject({
			state: "prepared",
		});

		await f.addTags(200, "Overflow");
		const readState = () =>
			f.t.run(async (ctx) => ({
				account: await ctx.db.get(f.accountId),
				expense: await ctx.db.get(f.expenseId),
				ledger: await ctx.db.query("account_transactions").collect(),
				tag: await ctx.db.get(f.tagId),
				webTag: await ctx.db.get(webId),
			}));
		const before = await readState();
		const records = await f.records();
		const readLimit =
			"Scanned too many documents in a single function execution (limit: 32000)";
		await expect(
			owner.mutation(api.tags.update, { name: "Web overflow", tagId: webId })
		).rejects.toThrow(readLimit);
		expect(await readState()).toEqual(before);
		await expect(f.prepare(f.rename("MCP overflow", 2), 2)).rejects.toThrow(
			readLimit
		);
		expect(await readState()).toEqual(before);
		expect(await f.records()).toEqual(records);
		await expect(f.commit(1)).rejects.toThrow(readLimit);
		expect(await readState()).toEqual(before);
		expect(await f.records()).toEqual(records);
	});

	it("lets only one overlapping Web, CLI, or MCP create/rename claim a name in serialized test transactions", async () => {
		const f = await fixture();
		const owner = f.t.withIdentity({ subject: "owner" });
		const cli = api.cli.v1.resources;
		const cliTag = await owner.mutation(api.tags.create, {
			name: "CLI original",
		});
		const cliRename = { name: " Claimed ", tagId: cliTag };
		const { editSnapshot } = await owner.query(cli.previewTagRename, cliRename);
		await f.prepare(f.rename("Claimed"));

		// convex-test serializes these overlapping calls; this does not exercise real OCC retries.
		const [results, receipt] = await Promise.all([
			Promise.allSettled([
				owner.mutation(api.tags.create, { name: " Claimed " }),
				owner.mutation(api.tags.update, {
					name: "CLAIMED",
					tagId: f.otherTagId,
				}),
				owner.mutation(cli.createTag, {
					idempotencyKey: "competing-create",
					name: "claimed",
				}),
				owner.mutation(cli.renameTag, {
					...cliRename,
					expectedEditSnapshot: editSnapshot,
					idempotencyKey: "competing-rename",
				}),
			]),
			f.commit(),
		]);
		if (receipt.state !== "committed") {
			expect(receipt).toMatchObject({
				errorCode: "INVALID_INPUT",
				state: "failed",
			});
		}
		expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(
			receipt.state === "committed" ? 0 : 1
		);
		for (const [index, result] of results.entries()) {
			if (result.status === "rejected") {
				expect(result).toMatchObject({
					reason: {
						data:
							index < 2 ? "TAG_NAME_CONFLICT" : { code: "TAG_NAME_CONFLICT" },
					},
				});
			}
		}
		expect(
			(await owner.query(api.tags.list, {})).filter(
				(tag) => tag.name.trim().toLowerCase() === "claimed"
			)
		).toHaveLength(1);
	});
});

describe("metadata-only expense tag sets", () => {
	it.each(["add", "remove", "replace", "clear"] as const)(
		"%s patches only tagIds/revision/lastModifiedSource despite legacy currency/archived account",
		async (mode) => {
			const f = await fixture();
			const before = await f.entities();
			const inputIds =
				mode === "add" || mode === "replace" ? [f.otherTagId] : [f.tagId];
			const p = await f.prepare(
				f.update(mode, mode === "clear" ? undefined : inputIds)
			);
			const expectedByMode = {
				add: [f.tagId, f.otherTagId],
				clear: [],
				remove: [],
				replace: [f.otherTagId],
			};
			const expected = expectedByMode[mode];
			expect(p.proposal.expenseId).toBe(f.expenseId);
			expect(p.proposal.before.map((tag) => tag.id)).toEqual([f.tagId]);
			expect(p.proposal.after.map((tag) => tag.id)).toEqual(expected);
			const serialized = JSON.stringify(p.proposal);
			for (const financial of [
				"amount",
				"currency",
				"accountId",
				"date",
				"spentOn",
				"cycleId",
				"categoryId",
			]) {
				expect(serialized).not.toContain(`"${financial}"`);
			}
			expect(await f.commit()).toMatchObject({
				result: {
					changed: true,
					created: false,
					entityId: f.expenseId,
					entityKind: "expense",
					reused: false,
					revision: 2,
				},
				state: "committed",
			});
			const after = await f.entities();
			expect(after.expenses).toEqual(
				before.expenses.map((expense) =>
					expense._id === f.expenseId
						? {
								...expense,
								lastModifiedSource: "mcp",
								revision: 2,
								tagIds: expected,
							}
						: expense
				)
			);
			expect({ ...after, expenses: before.expenses }).toEqual(before);
		}
	);
	it.each([
		"add-existing",
		"remove-absent",
		"clear-unset",
		"clear-empty",
		"replace-same-set",
	])(
		"preserves representation and all provenance for no-op %s",
		async (kind) => {
			const f = await fixture();
			let input = f.update("add", [f.tagId]);
			if (kind === "remove-absent") {
				input = f.update("remove", [f.otherTagId]);
			}
			if (kind === "clear-unset" || kind === "clear-empty") {
				await f.t.run(async (ctx) => {
					await ctx.db.patch(f.expenseId, {
						tagIds: kind === "clear-unset" ? undefined : [],
					});
				});
				input = f.update("clear");
			}
			if (kind === "replace-same-set") {
				await f.t.run(async (ctx) => {
					await ctx.db.patch(f.expenseId, { tagIds: [f.tagId, f.otherTagId] });
				});
				input = f.update("replace", [f.otherTagId, f.tagId]);
			}
			const before = await f.entities();
			await f.prepare(input);
			expect(await f.commit()).toMatchObject({
				result: { changed: false, revision: 1 },
			});
			expect(await f.entities()).toEqual(before);
		}
	);
	it("replace [] clears; adding a 21st tag fails without effects", async () => {
		const f = await fixture();
		const ids = await f.addTags(20);
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.expenseId, { tagIds: ids });
		});
		await expect(f.prepare(f.update("add", [f.tagId]))).rejects.toThrow(
			"RESOURCE_LIMIT_EXCEEDED"
		);
		const p = await f.prepare(f.update("replace", []));
		expect(p.proposal.after).toEqual([]);
		expect(await f.commit()).toMatchObject({
			result: { changed: true },
			state: "committed",
		});
	});
	it.each([
		"foreign-before",
		"duplicate-before",
		"oversized-before",
		"invalid-name",
		"blank-name",
	])("rejects corrupt or unowned tag dependencies: %s", async (kind) => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			if (kind === "foreign-before") {
				await ctx.db.patch(f.expenseId, { tagIds: [f.foreignTagId] });
			}
			if (kind === "duplicate-before") {
				await ctx.db.patch(f.expenseId, { tagIds: [f.tagId, f.tagId] });
			}
			if (kind === "oversized-before") {
				await ctx.db.patch(f.expenseId, {
					tagIds: Array.from({ length: 21 }, () => f.tagId),
				});
			}
			if (kind === "invalid-name" || kind === "blank-name") {
				await ctx.db.patch(f.tagId, {
					name: kind === "invalid-name" ? "a".repeat(201) : " ",
				});
			}
		});
		const before = await f.entities();
		await expect(f.prepare(f.update("clear"))).rejects.toThrow(
			kind === "foreign-before" ? "RESOURCE_NOT_FOUND" : "DATA_INTEGRITY_ERROR"
		);
		expect(await f.entities()).toEqual(before);
	});
	it("validates even remove-absent IDs, never creates tags while assigning, and requires explicit ownership", async () => {
		const f = await fixture();
		for (const input of [
			f.update("remove", [f.foreignTagId]),
			f.update("replace", ["missing"]),
			{ ...f.update("clear"), expenseId: f.foreignExpenseId },
			{ ...f.rename(), tagId: f.foreignTagId },
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
			await expect(f.prepare(input)).rejects.toThrow("RESOURCE_NOT_FOUND");
		}
		expect(await f.records()).toEqual({ audits: [], operations: [] });
	});
	it("allows 200-code-unit nonblank legacy tag spelling without normalization effects", async () => {
		const f = await fixture();
		const name = ` ${"界".repeat(198)} `;
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.otherTagId, { name });
		});
		expect(
			(await f.prepare(f.update("add", [f.otherTagId]))).proposal.after[1]?.name
		).toBe(name);
		expect((await f.commit()).state).toBe("committed");
		expect(
			(await f.entities()).tags.find((tag) => tag._id === f.otherTagId)?.name
		).toBe(name);
	});
});

describe("guards, immutable outcomes and atomicity", () => {
	it.each(["preflight", "prepare", "commit", "receipt"] as const)(
		"enforces the exact rollout gate at %s",
		async (method) => {
			const f = await fixture();
			await f.prepare();
			for (const flag of ["TAG_WRITES", "TAG_READS", "ACCOUNT_READS"]) {
				for (const value of ["false", "TRUE", ""]) {
					vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, value);
					// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
					await expect(f[method]()).rejects.toThrow("FEATURE_NOT_ENABLED");
				}
				vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, "true");
			}
		}
	);
	it("requires current write access on preflight/prepare/commit but read access for receipt", async () => {
		const f = await fixture();
		await f.prepare();
		const reader = await f.connect(false);
		await expect(
			f.t.query(tagWriteRefs.preflight, {
				...reader.credential,
				input: f.create,
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		await expect(
			f.t.mutation(tagWriteRefs.prepare, {
				...reader.credential,
				input: f.create,
				operationId: operationId(1),
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		await expect(
			f.t.mutation(tagWriteRefs.commit, {
				...reader.credential,
				operationId: operationId(),
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		expect(
			await f.t.query(tagWriteRefs.receipt, {
				...reader.credential,
				operationId: operationId(),
			})
		).toEqual(await f.receipt());
		const foreign = await f.connect(true, f.foreignUserId);
		for (const ref of [tagWriteRefs.commit, tagWriteRefs.receipt]) {
			if (ref === tagWriteRefs.commit) {
				// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
				await expect(
					f.t.mutation(tagWriteRefs.commit, {
						...foreign.credential,
						operationId: operationId(),
					})
				).rejects.toThrow("RESOURCE_NOT_FOUND");
			} else {
				await expect(
					f.t.query(tagWriteRefs.receipt, {
						...foreign.credential,
						operationId: operationId(),
					})
				).rejects.toThrow("RESOURCE_NOT_FOUND");
			}
		}
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.connectionId, { revokedAt: Date.now() });
		});
		for (const method of [
			"preflight",
			"prepare",
			"commit",
			"receipt",
		] as const) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(f[method]()).rejects.toThrow("AUTHENTICATION_REQUIRED");
		}
	});
	it("checks legacy revision 1 on rename and expense updates", async () => {
		const f = await fixture();
		await expect(f.prepare(f.rename("x", 2))).rejects.toThrow(
			"REVISION_CONFLICT"
		);
		await expect(f.prepare(f.update("clear", undefined, 2))).rejects.toThrow(
			"REVISION_CONFLICT"
		);
	});
	it.each(["expense", "tag", "profile", "ownership", "revision"])(
		"catches raw stale dependencies without revision increments: %s",
		async (kind) => {
			const f = await fixture();
			await f.prepare(f.update("add", [f.otherTagId]));
			await f.t.run(async (ctx) => {
				if (kind === "expense") {
					await ctx.db.patch(f.expenseId, { spentOn: "ordinary web edit" });
				}
				if (kind === "tag") {
					await ctx.db.patch(f.otherTagId, { name: "ordinary rename" });
				}
				if (kind === "profile") {
					await ctx.db.patch(f.userId, { currency: "unknown" });
				}
				if (kind === "ownership") {
					await ctx.db.patch(f.otherTagId, { userId: f.foreignUserId });
				}
				if (kind === "revision") {
					await ctx.db.patch(f.expenseId, { revision: 2 });
				}
			});
			const before = await f.entities();
			expect(await f.commit()).toMatchObject({
				errorCode:
					kind === "ownership" ? "RESOURCE_NOT_FOUND" : "REVISION_CONFLICT",
				state: "failed",
			});
			expect(await f.entities()).toEqual(before);
			expect((await f.records()).audits.map((row) => row.outcome)).toEqual([
				"prepared",
				"failed",
			]);
		}
	);
	it("stamps preparation and raw tag dependencies to reject tampering and ordinary rename races", async () => {
		const f = await fixture();
		const p = await f.prepare(f.rename());
		const [row] = (await f.records()).operations;
		expect(row?.fingerprint).toMatch(SHA256);
		expect(row?.profileFingerprint).toMatch(SHA256);
		expect(row?.preparedFingerprint).toMatch(SHA256);
		await f.patchOperation({ proposal: { ...p.proposal, changed: false } });
		expect(await f.commit()).toMatchObject({
			errorCode: "REVISION_CONFLICT",
			state: "failed",
		});
		await f.prepare(f.rename(), 1);
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.tagId, { name: "web" });
		});
		expect(await f.commit(1)).toMatchObject({
			errorCode: "REVISION_CONFLICT",
			state: "failed",
		});
		expect(await tagFingerprint({ a: 1, b: 2 })).toBe(
			await tagFingerprint({ a: 1, b: 2 })
		);
	});
	it("limits pending to 20 per user across connections and releases terminal slots", async () => {
		const f = await fixture();
		for (let index = 0; index < MAX_PENDING_TAG_OPERATIONS; index += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
			await f.prepare(f.create, index);
		}
		await expect(f.preflight()).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		const second = await f.connect();
		await expect(
			f.t.mutation(tagWriteRefs.prepare, {
				...second.credential,
				input: f.create,
				operationId: operationId(20),
			})
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await f.commit();
		await f.prepare(f.create, 20);
		expect((await f.records()).operations).toHaveLength(21);
	});
	it("replays original stable IDs/revisions after later rename, reassignment or deletion", async () => {
		const f = await fixture();
		const prepared = await f.prepare();
		const committed = await f.commit();
		await f.t.run(async (ctx) => {
			const id =
				committed.result?.entityId &&
				ctx.db.normalizeId("tags", committed.result.entityId);
			if (id) {
				await ctx.db.delete(id);
			}
		});
		expect(await f.commit()).toEqual(committed);
		expect(await f.receipt()).toEqual(committed);
		expect("proposal" in committed && committed.proposal).toEqual(
			prepared.proposal
		);
		await expect(f.prepare()).rejects.toThrow("INVALID_INPUT");
		await f.prepare(f.update("clear"), 1);
		const expenseReceipt = await f.commit(1);
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.expenseId, { revision: 99, tagIds: [f.otherTagId] });
		});
		expect(await f.commit(1)).toEqual(expenseReceipt);
	});
	it("retains immutable results for 30 days; after expiry, neither pending nor committed receipts are exposed", async () => {
		vi.useFakeTimers();
		const f = await fixture();
		const p = await f.prepare();
		expect(p.expiresAt - p.createdAt).toBe(OPERATION_RETENTION_MS);
		const c = await f.commit();
		expect(await f.receipt()).toEqual(c);
		await f.prepare(f.rename(), 1);
		const before = await f.entities();
		vi.setSystemTime(p.expiresAt + 100);
		await expect(f.receipt()).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(f.commit()).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(f.receipt(1)).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(f.commit(1)).rejects.toThrow("RESOURCE_NOT_FOUND");
		expect(await f.entities()).toEqual(before);
		await f.t.run(async (ctx) => {
			for (const row of await ctx.db
				.query("mcp_tag_operations")
				.withIndex("by_expiresAt", (q) => q.lte("expiresAt", Date.now()))
				.take(10)) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.delete(row._id);
			}
		});
		await expect(f.receipt()).rejects.toThrow("RESOURCE_NOT_FOUND");
	});
	it.each(["create", "rename", "expense"])(
		"rolls back %s entity/receipt/audit on post-effect failure, including known errors",
		async (kind) => {
			const f = await fixture();
			const commands: Record<string, Command> = {
				create: f.create,
				expense: f.update("clear"),
				rename: f.rename(),
			};
			await f.prepare(commands[kind]);
			const before = await f.entities();
			const records = await f.records();
			vi.spyOn(tagWriteResultSchema, "parse").mockImplementationOnce(() => {
				throw new ConvexError("INVALID_INPUT");
			});
			await expect(f.commit()).rejects.toThrow("INVALID_INPUT");
			expect(await f.entities()).toEqual(before);
			expect(await f.records()).toEqual(records);
		}
	);
	it("rolls back receipt/audit failures after an entity effect and preparation output failures", async () => {
		const f = await fixture();
		vi.spyOn(tagWriteReceiptSchema, "parse").mockImplementationOnce(() => {
			throw new Error("prepare fault");
		});
		await expect(f.prepare()).rejects.toThrow("prepare fault");
		expect(await f.records()).toEqual({ audits: [], operations: [] });
		await f.prepare();
		const before = await f.entities();
		const records = await f.records();
		vi.spyOn(tagWriteReceiptSchema, "safeParse").mockImplementationOnce(() => {
			throw new Error("receipt fault");
		});
		await expect(f.commit()).rejects.toThrow("receipt fault");
		expect(await f.entities()).toEqual(before);
		expect(await f.records()).toEqual(records);
		await f.commit();
		// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
		for (const row of (await f.records()).audits) {
			expect(Object.keys(row).sort()).toEqual([
				"_creationTime",
				"_id",
				"connectionId",
				"createdAt",
				"operation",
				"operationId",
				"outcome",
				"source",
				"userId",
			]);
		}
	});
	it("status/replay recovers legacy invalid proposals using only immutable metadata", async () => {
		const f = await fixture();
		const p = await f.prepare();
		const c = await f.commit();
		await f.patchOperation({
			proposal: {
				...p.proposal,
				after: [{ id: null, name: "x".repeat(201), revision: 1 }],
			},
		});
		const compact = compactTagReceipt(c);
		expect(await f.receipt()).toEqual(compact);
		expect(await f.commit()).toEqual(compact);
		expect(compact.result).toEqual(c.result);
	});
});

describe("byte admission and independent partial flows", () => {
	it("checks full worst terminal before mint/effects, including 20 escaped names repeated before/after", async () => {
		const f = await fixture();
		const ids = await f.addTags(20);
		await f.t.run(async (ctx) => {
			for (const id of ids) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.patch(id, { name: "\u0000".repeat(200) });
			}
			await ctx.db.patch(f.expenseId, { tagIds: ids });
		});
		const before = await f.entities();
		await expect(
			f.preflight(f.update("add", [ids[0] ?? f.tagId]))
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await expect(
			f.prepare(f.update("add", [ids[0] ?? f.tagId]))
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		expect(await f.records()).toEqual({ audits: [], operations: [] });
		expect(await f.entities()).toEqual(before);
	});
	it("admits bounded Unicode full proposals, checks byte growth at commit, and compacts oversized legacy proposals", async () => {
		const f = await fixture();
		const ids = await f.addTags(20);
		await f.t.run(async (ctx) => {
			for (const id of ids) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.patch(id, { name: "界".repeat(200) });
			}
			await ctx.db.patch(f.expenseId, { tagIds: ids });
		});
		const p = await f.prepare(f.update("add", [ids[0] ?? f.tagId]));
		expect(() =>
			assertTagProposalBudget(p.proposal, p.createdAt)
		).not.toThrow();
		const c = await f.commit();
		expect(tagJsonBytes(c)).toBeLessThan(MAX_TAG_RECEIPT_BYTES);
		const oversized = {
			...p,
			proposal: {
				...p.proposal,
				after: p.proposal.after.map((tag) => ({
					...tag,
					name: "\u0000".repeat(200),
				})),
				before: p.proposal.before.map((tag) => ({
					...tag,
					name: "\u0000".repeat(200),
				})),
			},
		};
		expect(() =>
			assertTagProposalBudget(oversized.proposal, p.createdAt)
		).toThrow("RESOURCE_LIMIT_EXCEEDED");
		expect(recoverTagReceipt(oversized)).toEqual(compactTagReceipt(oversized));
		const g = await fixture();
		const prepared = await g.prepare(g.update("add", [g.otherTagId]));
		await g.t.run(async (ctx) => {
			await ctx.db.patch(g.otherTagId, { name: "\u0000".repeat(200) });
		});
		expect(await g.commit()).toMatchObject({
			errorCode: "REVISION_CONFLICT",
			state: "failed",
		});
		expect(prepared.proposal.after).toHaveLength(2);
	});
	it("bounds ten compact metadata receipts and escaped failure roots well below 32 KiB", async () => {
		const f = await fixture();
		const p = await f.prepare();
		const compact = compactTagReceipt({
			...p,
			committedAt: Number.MAX_VALUE,
			createdAt: Number.MAX_VALUE,
			expiresAt: Number.MAX_VALUE,
			failedAt: Number.MAX_VALUE,
			result: {
				changed: false,
				created: false,
				entityId: "z".repeat(64),
				entityKind: "expense",
				reused: false,
				revision: Number.MAX_SAFE_INTEGER,
				source: "mcp",
			},
		});
		expect(tagStatusReceiptSchema.safeParse(compact).success).toBe(true);
		expect(
			tagJsonBytes(
				tagWriteBatchResultSchema.parse({
					results: new Array(10).fill(compact),
				})
			)
		).toBeLessThan(MAX_TAG_RECEIPT_BYTES);
		expect(
			tagJsonBytes(
				tagWriteBatchResultSchema.parse({
					results: Array.from({ length: 10 }, (_, index) => ({
						errorCode: "\u0000".repeat(200),
						operationId: operationId(index),
						state: "unknown",
					})),
				})
			)
		).toBeLessThan(MAX_TAG_RECEIPT_BYTES);
		expect(
			tagWriteResultSchema.safeParse({ ...compact.result, entityId: "界" })
				.success
		).toBe(false);
		expect(
			tagWriteResultSchema.safeParse({
				...compact.result,
				entityId: "z".repeat(65),
			}).success
		).toBe(false);
	});
	it("batches require 1..10 unique IDs, permit partial success and stop unknown outcomes", async () => {
		expect(
			tagWriteBatchInputSchema.safeParse({ operationIds: [] }).success
		).toBe(false);
		expect(
			tagWriteBatchInputSchema.safeParse({
				operationIds: [operationId(), operationId()],
			}).success
		).toBe(false);
		expect(
			tagWriteBatchInputSchema.safeParse({
				operationIds: Array.from({ length: 11 }, (_, i) => operationId(i)),
			}).success
		).toBe(false);
		const f = await fixture();
		await f.prepare();
		await f.commit();
		await f.prepare({ ...f.rename(), tagId: f.otherTagId }, 1);
		await f.prepare(f.update("clear"), 2);
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.otherTagId, { name: "raw stale" });
		});
		const results = await commitIndividually(
			[operationId(), operationId(1), operationId(2)],
			async (id) =>
				await f.t.mutation(tagWriteRefs.commit, {
					...f.credential,
					operationId: id,
				})
		);
		expect(results.map((row) => row.state)).toEqual([
			"committed",
			"failed",
			"committed",
		]);
		expect(tagWriteBatchResultSchema.safeParse({ results }).success).toBe(true);
		const callback = vi.fn((_id: string) =>
			Promise.reject(new Error("transport uncertain"))
		);
		const unknown = await commitIndividually(
			[operationId(), operationId(1)],
			callback
		);
		expect(unknown.map((row) => row.state)).toEqual([
			"unknown",
			"not_attempted",
		]);
		expect(callback).toHaveBeenCalledTimes(1);
	});
	it("committed create tag survives a separate expense admission failure", async () => {
		const f = await fixture();
		await f.prepare();
		const tag = await f.commit();
		const before = await f.entities();
		vi.stubEnv("SPENDLY_MCP_EXPENSE_WRITES_ENABLED", "true");
		await expect(
			f.t.mutation(expenseWriteRefs.prepare, {
				...f.credential,
				input: {
					accountId: null,
					amount: 0,
					categoryId: null,
					currency: "USD",
					cycleId: null,
					date: "2026-01-03",
					tagIds: [tag.result?.entityId ?? "missing"],
				},
				operationId: operationId(1),
			})
		).rejects.toThrow("INVALID_INPUT");
		expect(await f.receipt()).toEqual(tag);
		expect(await f.commit()).toEqual(tag);
		expect(await f.entities()).toEqual(before);
		expect(before.expenses).toHaveLength(2);
		expect(before.tags.some((row) => row._id === tag.result?.entityId)).toBe(
			true
		);
	});
	it.each(["failed", "cancelled"])(
		"tag creation remains committed after a separately prepared expense is %s",
		async (outcome) => {
			const f = await fixture();
			await f.prepare();
			const tag = await f.commit();
			vi.stubEnv("SPENDLY_MCP_EXPENSE_WRITES_ENABLED", "true");
			const expense = await f.t.mutation(expenseWriteRefs.prepare, {
				...f.credential,
				input: {
					accountId: null,
					amount: 1,
					categoryId: null,
					currency: "USD",
					cycleId: null,
					date: "2026-01-03",
					tagIds: [tag.result?.entityId ?? "missing"],
				},
				operationId: operationId(1),
			});
			expect(expense.state).toBe("prepared");
			if (outcome === "failed") {
				await f.t.run(async (ctx) => {
					await ctx.db.patch(f.userId, { currency: "EUR" });
				});
			}
			const before = await f.entities();
			if (outcome === "failed") {
				expect(
					await f.t.mutation(expenseWriteRefs.commit, {
						...f.credential,
						operationId: operationId(1),
					})
				).toMatchObject({
					errorCode: "PREFERRED_CURRENCY_CHANGED",
					state: "failed",
				});
			}
			// Cancellation deliberately makes no commit call; no multi-tool compensation occurs.
			expect(await f.receipt()).toEqual(tag);
			expect(await f.commit()).toEqual(tag);
			expect(await f.entities()).toEqual(before);
			expect(before.tags.some((row) => row._id === tag.result?.entityId)).toBe(
				true
			);
		}
	);
});
