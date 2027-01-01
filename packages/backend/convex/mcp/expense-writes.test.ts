import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Doc } from "../_generated/dataModel";
import { ANALYTICS_NOTICE_VERSION } from "../domain/analyticsPolicy";
import schema from "../schema";
import { modules } from "../test.setup";
import {
	expenseWritesEnabled,
	type McpScope,
	READ_SCOPE,
	WRITE_SCOPE,
} from "./config";
import {
	assertExpenseProposalBudget,
	compactExpenseReceipt,
	MAX_EXPENSE_RECEIPT_BYTES,
} from "./expenseWriteBudget";
import {
	type ExpenseCreateInput,
	expenseCompactReceiptSchema,
	expenseOperationIdSchema,
	expenseStatusReceiptSchema,
	expenseWriteBatchResultSchema,
	expenseWriteBatchSchema,
	expenseWriteErrorCodeSchema,
	expenseWriteReceiptSchema,
	prepareExpenseCreateSchema,
} from "./expenseWriteContracts";
import {
	MAX_EXPENSE_CATEGORY_SCAN,
	MAX_EXPENSE_CYCLE_SCAN,
	resolveExpenseCreate,
} from "./expenseWriteResolutionHelpers";
import {
	expenseWriteRefs,
	MAX_PENDING_EXPENSE_OPERATIONS,
} from "./expenseWrites";
import { OPERATION_RETENTION_MS } from "./foundation";
import { cleanupExpiredRef } from "./maintenance";

const RESOURCE = "https://test-mcp.convex.site/mcp";
const operationId = (index = 0) => index.toString().padStart(43, "a");
const baseInput: ExpenseCreateInput = {
	amount: 0.2,
	date: "2026-03-05",
	note: " Lunch ",
};
const fixture = async () => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	vi.stubEnv("SPENDLY_MCP_CYCLE_READS_ENABLED", "true");
	vi.stubEnv("SPENDLY_MCP_EXPENSE_READS_ENABLED", "true");
	vi.stubEnv("SPENDLY_MCP_EXPENSE_WRITES_ENABLED", "true");
	const t = convexTest(schema, modules);
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "owner",
			createdAt: Date.now(),
			currency: "USD",
			email: "owner@example.test",
			timezone: "America/New_York",
		});
		const foreignUserId = await ctx.db.insert("users", {
			clerkId: "other",
			createdAt: Date.now(),
			email: "other@example.test",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "test-client",
			createdAt: Date.now(),
			name: "Fixture",
			redirectUris: ["https://client.test/callback"],
		});
		const accountTypeId = await ctx.db.insert("account_types", {
			balanceNature: "asset",
			createdAt: Date.now(),
			name: "Bank",
			normalizedName: "bank",
			order: 0,
			userId,
		});
		const accountId = await ctx.db.insert("accounts", {
			accountTypeId,
			createdAt: Date.now(),
			currency: "USD",
			currentBalance: 0.3,
			name: "Cash",
			startingBalance: 0.3,
			userId,
		});
		await ctx.db.patch(userId, { defaultAccountId: accountId });
		const cycleId = await ctx.db.insert("expense_cycles", {
			createdAt: Date.now(),
			endDate: "2026-04-01",
			name: "March",
			startDate: "2026-03-01",
			userId,
		});
		const categoryId = await ctx.db.insert("categories", {
			createdAt: Date.now(),
			cycleId,
			name: "Food",
			order: 0,
			userId,
		});
		const tagId = await ctx.db.insert("tags", {
			createdAt: Date.now(),
			name: "Trip",
			userId,
		});
		return {
			accountId,
			accountTypeId,
			categoryId,
			clientId,
			cycleId,
			foreignUserId,
			tagId,
			userId,
		};
	});
	let serial = 0;
	const connect = async (userId = ids.userId, writable = true) => {
		serial += 1;
		const tokenHash = serial.toString().padStart(64, "a");
		const connection = await t.run(async (ctx) => {
			const scopes: McpScope[] = writable
				? [READ_SCOPE, WRITE_SCOPE]
				: [READ_SCOPE];
			const connectionId = await ctx.db.insert("mcp_connections", {
				clientId: ids.clientId,
				createdAt: Date.now(),
				expiresAt: Date.now() + OPERATION_RETENTION_MS * 2,
				rateCount: 0,
				rateWindowStart: Date.now(),
				resource: RESOURCE,
				scopes,
				userId,
			});
			const tokenId = await ctx.db.insert("mcp_oauth_tokens", {
				connectionId,
				expiresAt: Date.now() + OPERATION_RETENTION_MS * 2,
				kind: "access",
				scopes,
				tokenHash,
			});
			return { connectionId, tokenId };
		});
		return { ...connection, credential: { resource: RESOURCE, tokenHash } };
	};
	const connection = await connect();
	const prepare = async (input: ExpenseCreateInput = baseInput, index = 0) =>
		await t.mutation(expenseWriteRefs.prepare, {
			...connection.credential,
			input,
			operationId: operationId(index),
		});
	const commit = async (index = 0, acknowledgedWarnings?: string[]) =>
		await t.mutation(expenseWriteRefs.commit, {
			...connection.credential,
			operationId: operationId(index),
			...(acknowledgedWarnings ? { acknowledgedWarnings } : {}),
		});
	const receipt = async (index = 0) =>
		await t.query(expenseWriteRefs.receipt, {
			...connection.credential,
			operationId: operationId(index),
		});
	const snapshot = async () =>
		await t.run(async (ctx) => ({
			accounts: await ctx.db.query("accounts").collect(),
			categories: await ctx.db.query("categories").collect(),
			cycles: await ctx.db.query("expense_cycles").collect(),
			expenses: await ctx.db.query("expenses").collect(),
			ledger: await ctx.db.query("account_transactions").collect(),
		}));
	const addCycle = async (
		values: Partial<Omit<Doc<"expense_cycles">, "_id" | "_creationTime">> = {}
	) =>
		await t.run(
			async (ctx) =>
				await ctx.db.insert("expense_cycles", {
					createdAt: Date.now(),
					endDate: "2026-04-01",
					name: "Other",
					startDate: "2026-03-01",
					userId: ids.userId,
					...values,
				})
		);
	return {
		t,
		...ids,
		...connection,
		addCycle,
		commit,
		connect,
		prepare,
		receipt,
		snapshot,
	};
};
type Fixture = Awaited<ReturnType<typeof fixture>>;
const history = async (f: Fixture) =>
	await f.t.run(async (ctx) => {
		for (const date of ["2026-02-01", "2026-02-02", "2026-02-03"]) {
			// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
			await ctx.db.insert("expenses", {
				amount: 1,
				categoryId: f.categoryId,
				createdAt: Date.now(),
				date,
				normalizedSpentOn: "lunch",
				spentOn: "Lunch",
				userId: f.userId,
			});
		}
	});

afterEach(() => {
	vi.unstubAllEnvs();
	vi.useRealTimers();
});

describe("strict expense-create contracts", () => {
	it("normalizes notes, validates leap dates, and leaves omission distinct from null", () => {
		expect(prepareExpenseCreateSchema.parse(baseInput)).toEqual({
			...baseInput,
			note: "Lunch",
		});
		expect(
			prepareExpenseCreateSchema.parse({
				accountId: null,
				amount: 1,
				categoryId: null,
				date: "2024-02-29",
				note: null,
			})
		).toMatchObject({ accountId: null, categoryId: null, note: null });
		expect(prepareExpenseCreateSchema.parse({ amount: 1 })).not.toHaveProperty(
			"accountId"
		);
		expect(expenseOperationIdSchema.safeParse(operationId()).success).toBe(
			true
		);
	});
	it.each([
		{ amount: "1" },
		{ amount: 0 },
		{ amount: -1 },
		{ amount: 0.001 },
		{ amount: Number.POSITIVE_INFINITY },
		{ date: "2026-02-29" },
		{ date: "2026-04-31" },
		{ date: "today" },
		{ date: "2026-3-01" },
		{ note: " " },
		{ note: "x".repeat(1001) },
		{ currency: "XXX" },
		{ currency: "usd" },
		{ accountId: "" },
		{ tagIds: ["id", "id"] },
		{ tagIds: Array.from({ length: 21 }, (_, i) => `id${i}`) },
		{ userId: "other" },
		{ operationId: operationId() },
		{ confirmed: true },
		{ callback: "expense:create" },
	])("rejects invalid tool fields: %j", (override) => {
		expect(
			prepareExpenseCreateSchema.safeParse({ ...baseInput, ...override })
				.success
		).toBe(false);
	});
	it("uses per-ID acknowledgments and rejects duplicate requests and booleans", () => {
		expect(
			expenseWriteBatchSchema.parse({
				operations: [
					{
						acknowledgedWarnings: ["NEGATIVE_BALANCE"],
						operationId: operationId(),
					},
				],
			}).operations
		).toHaveLength(1);
		for (const operations of [
			[],
			[{ confirmed: true, operationId: operationId() }],
			[{ operationId: operationId() }, { operationId: operationId() }],
			[
				{
					acknowledgedWarnings: ["NEGATIVE_BALANCE", "NEGATIVE_BALANCE"],
					operationId: operationId(),
				},
			],
		]) {
			expect(expenseWriteBatchSchema.safeParse({ operations }).success).toBe(
				false
			);
		}
	});
});

describe("expense authorization and rollout", () => {
	it("requires every exact-true prerequisite flag and defaults off", () => {
		expect(expenseWritesEnabled({})).toBe(false);
		const enabled = {
			SPENDLY_MCP_CYCLE_READS_ENABLED: "true",
			SPENDLY_MCP_EXPENSE_READS_ENABLED: "true",
			SPENDLY_MCP_EXPENSE_WRITES_ENABLED: "true",
		};
		expect(expenseWritesEnabled(enabled)).toBe(true);
		for (const key of Object.keys(enabled)) {
			for (const value of [undefined, "false", "TRUE", "1"]) {
				expect(expenseWritesEnabled({ ...enabled, [key]: value })).toBe(false);
			}
		}
	});
	it.each([
		"SPENDLY_MCP_CYCLE_READS_ENABLED",
		"SPENDLY_MCP_EXPENSE_READS_ENABLED",
		"SPENDLY_MCP_EXPENSE_WRITES_ENABLED",
	])("revalidates %s at all entry points", async (flag) => {
		const f = await fixture();
		await f.prepare();
		vi.stubEnv(flag, "false");
		await expect(
			f.t.query(expenseWriteRefs.preflight, {
				...f.credential,
				input: baseInput,
			})
		).rejects.toThrow("FEATURE_NOT_ENABLED");
		await expect(f.prepare(baseInput, 1)).rejects.toThrow(
			"FEATURE_NOT_ENABLED"
		);
		await expect(f.commit()).rejects.toThrow("FEATURE_NOT_ENABLED");
		await expect(f.receipt()).rejects.toThrow("FEATURE_NOT_ENABLED");
	});
	it("requires WRITE for preflight/prepare/commit but READ can recover same-owner receipts", async () => {
		const f = await fixture();
		await f.prepare();
		const reader = await f.connect(f.userId, false);
		await expect(
			f.t.query(expenseWriteRefs.preflight, {
				...reader.credential,
				input: baseInput,
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		await expect(
			f.t.mutation(expenseWriteRefs.prepare, {
				...reader.credential,
				input: baseInput,
				operationId: operationId(1),
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		await expect(
			f.t.mutation(expenseWriteRefs.commit, {
				...reader.credential,
				operationId: operationId(),
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		expect(
			await f.t.query(expenseWriteRefs.receipt, {
				...reader.credential,
				operationId: operationId(),
			})
		).toEqual(await f.receipt());
		expect((await f.snapshot()).expenses).toHaveLength(0);
	});
	it.each([
		"revoked",
		"expired_token",
		"expired_connection",
		"consumed_token",
		"scope",
		"resource",
	])("revalidates authority at every entry: %s", async (kind) => {
		const f = await fixture();
		await f.prepare();
		await f.t.run(async (ctx) => {
			if (kind === "revoked") {
				await ctx.db.patch(f.connectionId, { revokedAt: Date.now() });
			} else if (kind === "expired_token") {
				await ctx.db.patch(f.tokenId, { expiresAt: Date.now() });
			} else if (kind === "expired_connection") {
				await ctx.db.patch(f.connectionId, { expiresAt: Date.now() });
			} else if (kind === "consumed_token") {
				await ctx.db.patch(f.tokenId, { consumedAt: Date.now() });
			} else if (kind === "scope") {
				await ctx.db.patch(f.connectionId, { scopes: [READ_SCOPE] });
			} else {
				await ctx.db.patch(f.connectionId, {
					resource: "https://other.test/mcp",
				});
			}
		});
		await expect(
			f.t.query(expenseWriteRefs.preflight, {
				...f.credential,
				input: baseInput,
			})
		).rejects.toThrow("AUTHENTICATION_REQUIRED");
		await expect(f.prepare(baseInput, 1)).rejects.toThrow(
			"AUTHENTICATION_REQUIRED"
		);
		await expect(f.commit()).rejects.toThrow("AUTHENTICATION_REQUIRED");
		await expect(f.receipt()).rejects.toThrow("AUTHENTICATION_REQUIRED");
		expect((await f.snapshot()).expenses).toHaveLength(0);
	});
	it("does not leak foreign receipts, or foreign resource IDs", async () => {
		const f = await fixture();
		await f.prepare();
		const foreign = await f.connect(f.foreignUserId);
		for (const id of [operationId(), operationId(99)]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(
				f.t.query(expenseWriteRefs.receipt, {
					...foreign.credential,
					operationId: id,
				})
			).rejects.toThrow("RESOURCE_NOT_FOUND");
			await expect(
				f.t.mutation(expenseWriteRefs.commit, {
					...foreign.credential,
					operationId: id,
				})
			).rejects.toThrow("RESOURCE_NOT_FOUND");
		}
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.accountId, { userId: f.foreignUserId });
			await ctx.db.patch(f.categoryId, { userId: f.foreignUserId });
			await ctx.db.patch(f.tagId, { userId: f.foreignUserId });
			await ctx.db.patch(f.cycleId, { userId: f.foreignUserId });
		});
		for (const input of [
			{ accountId: f.accountId },
			{ accountId: null, categoryId: f.categoryId },
			{ accountId: null, tagIds: [f.tagId] },
			{ accountId: null, cycleId: f.cycleId },
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
			await expect(f.prepare({ ...baseInput, ...input }, 1)).rejects.toThrow(
				"RESOURCE_NOT_FOUND"
			);
		}
	});
	it.each(["", "a".repeat(42), "a".repeat(44), "!".repeat(43)])(
		"rejects internal operation ID %j",
		async (id) => {
			const f = await fixture();
			await expect(
				f.t.mutation(expenseWriteRefs.prepare, {
					...f.credential,
					input: baseInput,
					operationId: id,
				})
			).rejects.toThrow("INVALID_INPUT");
			await expect(
				f.t.mutation(expenseWriteRefs.commit, {
					...f.credential,
					operationId: id,
				})
			).rejects.toThrow("INVALID_INPUT");
			await expect(
				f.t.query(expenseWriteRefs.receipt, {
					...f.credential,
					operationId: id,
				})
			).rejects.toThrow("INVALID_INPUT");
		}
	);
});

describe("expense defaults, resolution, currency and exact money", () => {
	it("discloses a full proposal before writes, then atomically debits 0.3 - 0.2 = 0.1 with both snapshots", async () => {
		const f = await fixture();
		const input = { ...baseInput, categoryId: f.categoryId, tagIds: [f.tagId] };
		const before = await f.snapshot();
		const checked = await f.t.query(expenseWriteRefs.preflight, {
			...f.credential,
			input,
		});
		expect(checked.input.note).toBe("Lunch");
		const prepared = expenseWriteReceiptSchema.parse(await f.prepare(input));
		expect(prepared).toMatchObject({
			errorCode: null,
			proposal: {
				account: { id: f.accountId, name: "Cash" },
				amount: 0.2,
				balance: {
					after: 0.1,
					before: 0.3,
					delta: -0.2,
					expectedRevision: 1,
					resultingRevision: 2,
				},
				category: { id: f.categoryId, name: "Food" },
				currency: "USD",
				cycle: { id: f.cycleId, name: "March" },
				date: "2026-03-05",
				note: "Lunch",
				sources: {
					account: "user_default",
					category: "explicit",
					currency: "user_default",
					cycle: "date",
					date: "explicit",
				},
				tags: [{ id: f.tagId, name: "Trip" }],
				warnings: [],
			},
			result: null,
			state: "prepared",
		});
		expect(prepared.expiresAt - prepared.createdAt).toBe(
			OPERATION_RETENTION_MS
		);
		expect(await f.snapshot()).toEqual(before);
		const committed = expenseWriteReceiptSchema.parse(await f.commit());
		expect(committed.proposal).toEqual(prepared.proposal);
		expect(committed).toMatchObject({
			result: { revision: 1, source: "mcp" },
			state: "committed",
		});
		const after = await f.snapshot();
		expect(after.expenses).toHaveLength(1);
		expect(after.expenses[0]).toMatchObject({
			_id: committed.result?.expenseId,
			accountId: f.accountId,
			amount: 0.2,
			categoryId: f.categoryId,
			createdSource: "mcp",
			currencySnapshot: "USD",
			cycleId: f.cycleId,
			date: "2026-03-05",
			lastModifiedSource: "mcp",
			normalizedSpentOn: "lunch",
			revision: 1,
			spentOn: "Lunch",
			tagIds: [f.tagId],
		});
		expect(after.accounts[0]).toMatchObject({
			currentBalance: 0.1,
			lastModifiedSource: "mcp",
			revision: 2,
		});
		expect(after.ledger).toHaveLength(1);
		expect(after.ledger[0]).toMatchObject({
			_id: committed.result?.ledgerTransactionId,
			amount: -0.2,
			balanceAfter: 0.1,
			currencySnapshot: "USD",
			date: "2026-03-05",
			expenseId: committed.result?.expenseId,
			note: "Lunch",
			source: "mcp",
			type: "expense",
		});
		expect(
			expenseWriteBatchResultSchema.parse({ results: [committed] }).results
		).toHaveLength(1);
		const audit = await f.t.run(
			async (ctx) => await ctx.db.query("mcp_audit").collect()
		);
		expect(audit.map((row) => row.outcome)).toEqual(["prepared", "committed"]);
		expect(Object.keys(audit[0]).sort()).toEqual([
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
	});
	it("does not debit or infer after explicit null, including when a valid default/history exists", async () => {
		const f = await fixture();
		await history(f);
		const before = await f.snapshot();
		const prepared = await f.prepare({
			...baseInput,
			accountId: null,
			categoryId: null,
			cycleId: null,
			note: null,
		});
		expect(prepared.proposal).toMatchObject({
			account: null,
			balance: null,
			category: null,
			cycle: null,
			note: null,
			sources: {
				account: "none",
				category: "none",
				currency: "user_default",
				cycle: "none",
			},
		});
		const committed = await f.commit();
		expect(committed.result?.ledgerTransactionId).toBeNull();
		expect((await f.snapshot()).accounts).toEqual(before.accounts);
		expect((await f.snapshot()).ledger).toEqual(before.ledger);
	});
	it.each(["missing", "deleted", "foreign", "archived", "type_archived"])(
		"omitted account rejects invalid default: %s",
		async (kind) => {
			const f = await fixture();
			await f.t.run(async (ctx) => {
				if (kind === "missing") {
					await ctx.db.patch(f.userId, { defaultAccountId: undefined });
				} else if (kind === "deleted") {
					await ctx.db.delete(f.accountId);
				} else if (kind === "foreign") {
					await ctx.db.patch(f.accountId, { userId: f.foreignUserId });
				} else if (kind === "archived") {
					await ctx.db.patch(f.accountId, { isArchived: true });
				} else {
					await ctx.db.patch(f.accountTypeId, { isArchived: true });
				}
			});
			await expect(f.prepare()).rejects.toThrow("DEFAULT_REQUIRED");
			expect(
				(await f.prepare({ ...baseInput, accountId: null })).proposal.account
			).toBeNull();
		}
	);
	it.each([
		"account",
		"account_type",
		"hidden_category",
		"missing_tag",
		"foreign_account_type",
		"foreign_category_type",
	])(
		"rejects explicit unavailable choices during preparation: %s",
		async (kind) => {
			const f = await fixture();
			await f.t.run(async (ctx) => {
				switch (kind) {
					case "account":
						await ctx.db.patch(f.accountId, { isArchived: true });
						break;
					case "account_type":
						await ctx.db.patch(f.accountTypeId, { isArchived: true });
						break;
					case "hidden_category":
						await ctx.db.patch(f.categoryId, { isHidden: true });
						break;
					case "missing_tag":
						await ctx.db.delete(f.tagId);
						break;
					case "foreign_account_type":
						await ctx.db.patch(f.accountTypeId, { userId: f.foreignUserId });
						break;
					case "foreign_category_type": {
						const categoryTypeId = await ctx.db.insert("category_types", {
							createdAt: Date.now(),
							name: "Foreign",
							userId: f.foreignUserId,
						});
						await ctx.db.patch(f.categoryId, { categoryTypeId });
						break;
					}
					default:
						throw new Error("Unknown choice change");
				}
			});
			const before = await f.snapshot();
			const expected =
				kind === "account" || kind === "account_type"
					? "ACCOUNT_ARCHIVED"
					: "RESOURCE_NOT_FOUND";
			await expect(
				f.prepare({
					...baseInput,
					accountId: f.accountId,
					categoryId: f.categoryId,
					tagIds: [f.tagId],
				})
			).rejects.toThrow(expected);
			expect(await f.snapshot()).toEqual(before);
		}
	);
	it("uses three exact normalized prior-year notes and one visible current category, not arbitrary defaults", async () => {
		const f = await fixture();
		expect((await f.prepare()).proposal).toMatchObject({
			category: null,
			sources: { category: "none" },
		});
		await history(f);
		expect((await f.prepare(baseInput, 1)).proposal).toMatchObject({
			category: { id: f.categoryId },
			sources: { category: "history" },
		});
		expect(
			(await f.prepare({ ...baseInput, categoryId: null }, 2)).proposal.category
		).toBeNull();
		await f.t.run(async (ctx) => {
			await ctx.db.insert("categories", {
				createdAt: Date.now(),
				cycleId: f.cycleId,
				name: " FOOD ",
				order: 1,
				userId: f.userId,
			});
		});
		await expect(f.prepare(baseInput, 3)).rejects.toThrow("DEFAULT_REQUIRED");
	});
	it.each([
		"too_few",
		"old",
		"different_note",
		"different_category",
		"hidden_current",
	])("does not guess history inference: %s", async (kind) => {
		const f = await fixture();
		await history(f);
		await f.t.run(async (ctx) => {
			const rows = await ctx.db.query("expenses").collect();
			if (kind === "too_few") {
				await ctx.db.delete(rows[0]._id);
			} else if (kind === "old") {
				for (const row of rows) {
					// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
					await ctx.db.patch(row._id, { date: "2024-01-01" });
				}
			} else if (kind === "different_note") {
				await ctx.db.patch(rows[0]._id, {
					normalizedSpentOn: "lunch elsewhere",
				});
			} else if (kind === "different_category") {
				await ctx.db.patch(rows[0]._id, { categoryId: undefined });
			} else {
				await ctx.db.patch(f.categoryId, { isHidden: true });
			}
		});
		expect((await f.prepare()).proposal).toMatchObject({
			category: null,
			sources: { category: "none" },
		});
	});
	it("allows an explicitly denominated account without rewriting unknown historical expense/ledger units", async () => {
		const f = await fixture();
		const old = await f.t.run(async (ctx) => {
			const expenseId = await ctx.db.insert("expenses", {
				accountId: f.accountId,
				amount: 1,
				createdAt: 1,
				date: "2020-01-01",
				userId: f.userId,
			});
			const ledgerId = await ctx.db.insert("account_transactions", {
				accountId: f.accountId,
				amount: -1,
				balanceAfter: 0.3,
				createdAt: 1,
				date: "2020-01-01",
				expenseId,
				type: "expense",
				userId: f.userId,
			});
			return {
				expense: await ctx.db.get(expenseId),
				ledger: await ctx.db.get(ledgerId),
			};
		});
		await f.prepare();
		await f.commit();
		const after = await f.snapshot();
		expect(after.expenses.find((row) => row._id === old.expense?._id)).toEqual(
			old.expense
		);
		expect(after.ledger.find((row) => row._id === old.ledger?._id)).toEqual(
			old.ledger
		);
		expect(
			after.ledger.filter((row) => row.currencySnapshot === "USD")
		).toHaveLength(1);
	});
	it.each([undefined, "EUR"])(
		"debits an account with saved currency %s in the preference",
		async (currency) => {
			const f = await fixture();
			await f.t.run(({ db }) => db.patch(f.accountId, { currency }));
			await f.prepare({ ...baseInput, currency: "USD" });
			expect(await f.commit()).toMatchObject({ state: "committed" });
			expect((await f.snapshot()).ledger).toMatchObject([
				{ amount: -0.2, currencySnapshot: "USD" },
			]);
		}
	);
	it.each([undefined, "XYZ"])(
		"defaults to USD when the preference is %s and rejects a different explicit unit",
		async (currency) => {
			const f = await fixture();
			await f.t.run(({ db }) => db.patch(f.userId, { currency }));
			await expect(
				f.prepare({ ...baseInput, accountId: null, currency: "EUR" })
			).rejects.toThrow("MONEY_CURRENCY_MISMATCH");
			expect(
				(await f.prepare({ ...baseInput, accountId: null })).proposal.currency
			).toBe("USD");
		}
	);
	it.each([0.001, 0.1 + 0.2, 12.5, 3.333_333_333_333_333_5])(
		"accepts a derived balance from stored amount %s",
		async (currentBalance) => {
			const f = await fixture();
			await f.t.run(async ({ db }) => {
				await db.patch(f.userId, { currency: "JPY" });
				await db.patch(f.accountId, { currency: "USD", currentBalance });
			});
			const p = await f.prepare({ ...baseInput, amount: 1 });
			expect(p.proposal).toMatchObject({
				balance: { delta: -1 },
				currency: "JPY",
			});
		}
	);
	it("refuses an expense that would lose cents from the balance without saving anything", async () => {
		const f = await fixture();
		await f.t.run(({ db }) =>
			db.patch(f.accountId, { currentBalance: 90_000_000_000_000 })
		);
		const before = await f.snapshot();

		await expect(f.prepare({ ...baseInput, amount: 0.01 })).rejects.toThrow(
			"MONEY_AMOUNT_UNSAFE"
		);
		await expect(f.receipt()).rejects.toThrow("RESOURCE_NOT_FOUND");
		expect(await f.snapshot()).toEqual(before);
	});
	it("checks expense precision including JPY and performs 0.1 + 0.2 exactly through sequential debits", async () => {
		const f = await fixture();
		await expect(f.prepare({ ...baseInput, amount: 1.001 })).rejects.toThrow(
			"MONEY_PRECISION_INVALID"
		);
		await f.prepare({ ...baseInput, amount: 0.1 });
		await f.commit();
		expect((await f.snapshot()).accounts[0].currentBalance).toBe(0.2);
		await f.prepare({ ...baseInput, amount: 0.2 }, 1);
		await f.commit(1);
		expect((await f.snapshot()).accounts[0].currentBalance).toBe(0);
		await f.t.run(async ({ db }) => {
			await db.patch(f.userId, { currency: "JPY" });
			await db.patch(f.accountId, { currentBalance: 100.5 });
		});
		await expect(f.prepare({ ...baseInput, amount: 0.2 }, 2)).rejects.toThrow(
			"MONEY_PRECISION_INVALID"
		);
		expect(
			(await f.prepare({ ...baseInput, amount: 1 }, 2)).proposal.currency
		).toBe("JPY");
	});
});

describe("saved-timezone dates and cycle-less creation", () => {
	it("requires a saved timezone for omitted date, but permits a real explicit date without one", async () => {
		const f = await fixture();
		await f.t.run(
			async (ctx) => await ctx.db.patch(f.userId, { timezone: undefined })
		);
		await expect(f.prepare({ accountId: null, amount: 1 })).rejects.toThrow(
			"TIMEZONE_REQUIRED"
		);
		expect(
			(await f.prepare({ accountId: null, amount: 1, date: "2024-02-29" }))
				.proposal.date
		).toBe("2024-02-29");
	});
	it.each([
		["2026-03-08T04:30:00Z", "2026-03-07"],
		["2026-03-08T07:30:00Z", "2026-03-08"],
		["2026-11-01T05:30:00Z", "2026-11-01"],
		["2026-11-01T06:30:00Z", "2026-11-01"],
		["2024-03-01T01:00:00Z", "2024-02-29"],
	])(
		"uses saved local today across DST/leap boundaries at %s",
		async (now, date) => {
			vi.useFakeTimers();
			vi.setSystemTime(new Date(now));
			const f = await fixture();
			expect((await f.prepare({ amount: 0.1 })).proposal).toMatchObject({
				date,
				sources: { date: "user_timezone" },
			});
		}
	);
	it("freezes prepared local today across midnight instead of silently shifting the expense", async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-03-08T04:59:00Z"));
		const f = await fixture();
		const prepared = await f.prepare({ amount: 0.1 });
		expect(prepared.proposal.date).toBe("2026-03-07");
		vi.setSystemTime(new Date("2026-03-08T05:01:00Z"));
		expect(
			expenseWriteReceiptSchema.parse(await f.commit()).proposal.date
		).toBe("2026-03-07");
		expect((await f.snapshot()).expenses[0].date).toBe("2026-03-07");
	});
	it("permits explicit/no-matching cycle-less requests without provisioning or category inference", async () => {
		const f = await fixture();
		for (const [index, input] of [
			{ ...baseInput, categoryId: null, cycleId: null },
			{ ...baseInput, date: "2024-02-29" },
		].entries()) {
			// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
			const prepared = await f.prepare({ ...input, accountId: null }, index);
			expect(prepared.proposal).toMatchObject({
				category: null,
				cycle: null,
				sources: { category: "none", cycle: "none" },
			});
			expect((await f.commit(index)).state).toBe("committed");
		}
		await expect(
			f.prepare({ ...baseInput, categoryId: f.categoryId, cycleId: null }, 2)
		).rejects.toThrow("CATEGORY_CYCLE_MISMATCH");
		expect((await f.snapshot()).cycles).toHaveLength(1);
	});
	it("rejects ambiguous overlapping cycles instead of choosing first/newest; explicit cycle disambiguates", async () => {
		const f = await fixture();
		await f.addCycle({ endDate: "2027-01-01", startDate: "2026-01-01" });
		await expect(f.prepare()).rejects.toThrow("CYCLE_AMBIGUOUS");
		expect(
			(await f.prepare({ ...baseInput, cycleId: f.cycleId })).proposal.cycle?.id
		).toBe(f.cycleId);
		await expect(
			f.prepare({ ...baseInput, cycleId: f.cycleId, date: "2026-04-01" }, 1)
		).rejects.toThrow("CATEGORY_CYCLE_MISMATCH");
	});
	it("finds an older containing cycle behind 600 newer ended cycles, and ignores foreign overlaps", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.cycleId, { startDate: "2020-01-01" });
			for (let i = 0; i < 600; i += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("expense_cycles", {
					createdAt: i,
					endDate: "2025-02-01",
					name: "Ended",
					startDate: "2025-01-01",
					userId: f.userId,
				});
			}
		});
		await f.addCycle({ userId: f.foreignUserId });
		expect((await f.prepare()).proposal.cycle?.id).toBe(f.cycleId);
	});
});

describe("warnings and commit-time revalidation", () => {
	it("missing or incorrect warning acknowledgments leave the operation prepared for same-ID retry", async () => {
		const f = await fixture();
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.accountTypeId, { balanceNature: "liability" })
		);
		const prepared = await f.prepare({ ...baseInput, amount: 1 });
		expect(prepared.proposal).toMatchObject({
			accountType: { balanceNature: "liability" },
			balance: { after: -0.7, delta: -1 },
			warnings: [{ code: "NEGATIVE_BALANCE" }],
		});
		const before = await f.snapshot();
		for (const acknowledgments of [
			undefined,
			[],
			["other"],
			["NEGATIVE_BALANCE", "NEGATIVE_BALANCE"],
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
			expect(await f.commit(0, acknowledgments)).toMatchObject({
				errorCode: "WARNING_REVIEW_REQUIRED",
				proposal: prepared.proposal,
				state: "prepared",
			});
			expect(await f.receipt()).toMatchObject({
				errorCode: null,
				state: "prepared",
			});
			expect(await f.snapshot()).toEqual(before);
		}
		const result = await f.commit(0, ["NEGATIVE_BALANCE"]);
		expect(result.state).toBe("committed");
		expect((await f.snapshot()).accounts[0].currentBalance).toBe(-0.7);
		expect(await f.commit()).toEqual(result);
	});
	it("does not accept a warning acknowledgment after the currency changes", async () => {
		const f = await fixture();
		await f.prepare({ ...baseInput, amount: 1 });
		expect(await f.commit()).toMatchObject({
			errorCode: "WARNING_REVIEW_REQUIRED",
			state: "prepared",
		});
		await f.t.run(({ db }) => db.patch(f.userId, { currency: "EUR" }));
		const before = await f.snapshot();
		const result = await f.commit(0, ["NEGATIVE_BALANCE"]);
		expect(result).toMatchObject({
			errorCode: "PREFERRED_CURRENCY_CHANGED",
			state: "failed",
		});
		expect(await f.snapshot()).toEqual(before);
		expect(await f.commit(0, ["NEGATIVE_BALANCE"])).toEqual(result);
	});
	it.each([
		"balance",
		"revision",

		"default",
		"missing_default",
		"profile_currency",
		"timezone",
		"cycle_dates",
		"cycle_overlap",
		"category_hidden",
		"category_foreign",
		"category_cycle",
		"tag_deleted",
		"account_archived",
		"type_archived",
		"type_foreign",
	])(
		"fails durably before any entity writes after %s changes",
		async (kind) => {
			const f = await fixture();
			await f.prepare({
				...baseInput,
				categoryId: f.categoryId,
				tagIds: [f.tagId],
			});
			await f.t.run(async (ctx) => {
				switch (kind) {
					case "balance":
						await ctx.db.patch(f.accountId, { currentBalance: 0.1 });
						break;
					case "revision":
						await ctx.db.patch(f.accountId, { revision: 2 });
						break;

					case "default": {
						const id = await ctx.db.insert("accounts", {
							accountTypeId: f.accountTypeId,
							createdAt: Date.now(),
							currency: "USD",
							currentBalance: 100,
							name: "New default",
							startingBalance: 100,
							userId: f.userId,
						});
						await ctx.db.patch(f.userId, { defaultAccountId: id });
						break;
					}
					case "missing_default":
						await ctx.db.patch(f.userId, { defaultAccountId: undefined });
						break;
					case "profile_currency":
						await ctx.db.patch(f.userId, { currency: "EUR" });
						break;
					case "timezone":
						await ctx.db.patch(f.userId, { timezone: "Asia/Kolkata" });
						break;
					case "cycle_dates":
						await ctx.db.patch(f.cycleId, { endDate: "2026-03-05" });
						break;
					case "cycle_overlap":
						await ctx.db.insert("expense_cycles", {
							createdAt: Date.now(),
							endDate: "2026-04-01",
							name: "Overlap",
							startDate: "2026-03-01",
							userId: f.userId,
						});
						break;
					case "category_hidden":
						await ctx.db.patch(f.categoryId, { isHidden: true });
						break;
					case "category_foreign":
						await ctx.db.patch(f.categoryId, { userId: f.foreignUserId });
						break;
					case "category_cycle": {
						const cycleId = await ctx.db.insert("expense_cycles", {
							createdAt: Date.now(),
							endDate: "2025-02-01",
							name: "Other",
							startDate: "2025-01-01",
							userId: f.userId,
						});
						await ctx.db.patch(f.categoryId, { cycleId });
						break;
					}
					case "tag_deleted":
						await ctx.db.delete(f.tagId);
						break;
					case "account_archived":
						await ctx.db.patch(f.accountId, { isArchived: true });
						break;
					case "type_archived":
						await ctx.db.patch(f.accountTypeId, { isArchived: true });
						break;
					case "type_foreign":
						await ctx.db.patch(f.accountTypeId, { userId: f.foreignUserId });
						break;
					default:
						throw new Error("Unknown change");
				}
			});
			const before = await f.snapshot();
			const failed = await f.commit(0, ["NEGATIVE_BALANCE"]);
			expect(failed).toMatchObject({ result: null, state: "failed" });
			if (
				[
					"balance",
					"revision",

					"default",
					"missing_default",
					"profile_currency",
					"timezone",
				].includes(kind)
			) {
				expect(failed.errorCode).toBe(
					kind === "profile_currency"
						? "PREFERRED_CURRENCY_CHANGED"
						: "REVISION_CONFLICT"
				);
			}
			expect(await f.snapshot()).toEqual(before);
			expect(await f.commit()).toEqual(failed);
		}
	);
	it("new negative-balance warnings invalidate the old proposal instead of accepting a newly supplied acknowledgment", async () => {
		const f = await fixture();
		const prepared = await f.prepare();
		expect(prepared.proposal.warnings).toEqual([]);
		await f.t.run(
			async (ctx) => await ctx.db.patch(f.accountId, { currentBalance: 0.1 })
		);
		expect(await f.commit(0, ["NEGATIVE_BALANCE"])).toMatchObject({
			errorCode: "REVISION_CONFLICT",
			proposal: prepared.proposal,
			state: "failed",
		});
		expect((await f.snapshot()).ledger).toHaveLength(0);
	});
	it("rechecks inference when a matching category appears after preparing uncategorized", async () => {
		const f = await fixture();
		await history(f);
		await f.t.run(
			async (ctx) => await ctx.db.patch(f.categoryId, { isHidden: true })
		);
		expect((await f.prepare()).proposal.category).toBeNull();
		await f.t.run(
			async (ctx) => await ctx.db.patch(f.categoryId, { isHidden: false })
		);
		expect(await f.commit()).toMatchObject({
			errorCode: "REVISION_CONFLICT",
			state: "failed",
		});
	});
	it("ignores removal of the saved unit between preparation and commit", async () => {
		const f = await fixture();
		await f.prepare({ ...baseInput, currency: "USD" });
		await f.t.run(
			async (ctx) => await ctx.db.patch(f.accountId, { currency: undefined })
		);
		expect(await f.commit()).toMatchObject({ state: "committed" });
		expect((await f.snapshot()).ledger).toMatchObject([
			{ currencySnapshot: "USD" },
		]);
	});
	it("fails durably on a newly ambiguous inferred category without switching the reviewed category", async () => {
		const f = await fixture();
		await history(f);
		const prepared = await f.prepare();
		await f.t.run(
			async (ctx) =>
				await ctx.db.insert("categories", {
					createdAt: Date.now(),
					cycleId: f.cycleId,
					name: "Food",
					order: 1,
					userId: f.userId,
				})
		);
		const before = await f.snapshot();
		expect(await f.commit()).toMatchObject({
			errorCode: "DEFAULT_REQUIRED",
			proposal: prepared.proposal,
			state: "failed",
		});
		expect(await f.snapshot()).toEqual(before);
	});
	it("rechecks malformed money as a normalized durable code, not an unsafe string error", async () => {
		const f = await fixture();
		await f.prepare();
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.accountId, {
					currentBalance: Number.MAX_SAFE_INTEGER + 1,
				})
		);
		expect(await f.commit()).toMatchObject({
			errorCode: "MONEY_AMOUNT_UNSAFE",
			state: "failed",
		});
		expect((await f.snapshot()).expenses).toHaveLength(0);
	});
});

const receiptBytes = (value: unknown) =>
	new TextEncoder().encode(JSON.stringify(value)).byteLength;

const oversizedInput = async (f: Fixture): Promise<ExpenseCreateInput> => {
	const tagIds = await f.t.run(async (ctx) => {
		// Valid Unicode strings whose JSON escapes cost six bytes per character.
		const name = "\u0000".repeat(200);
		for (const id of [f.accountId, f.accountTypeId, f.categoryId, f.cycleId]) {
			// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
			await ctx.db.patch(id, { name });
		}
		const ids: string[] = [];
		for (let index = 0; index < 20; index += 1) {
			ids.push(
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("tags", {
					createdAt: Date.now(),
					name,
					userId: f.userId,
				})
			);
		}
		return ids;
	});
	return {
		...baseInput,
		categoryId: f.categoryId,
		note: "\u0001".repeat(1000),
		tagIds,
	};
};

const referenceNameCases = (
	["accountId", "accountTypeId", "categoryId", "cycleId", "tagId"] as const
).flatMap((reference) =>
	[" ", "\t\u2003", "x".repeat(201)].map((name) => ({ name, reference }))
);

describe("expense reference name integrity", () => {
	it.each(referenceNameCases)(
		"rejects $reference name $name during preflight and prepare",
		async ({ reference, name }) => {
			const f = await fixture();
			await f.t.run(async (ctx) => await ctx.db.patch(f[reference], { name }));
			const input = {
				...baseInput,
				categoryId: f.categoryId,
				tagIds: [f.tagId],
			};
			const before = await f.snapshot();
			await expect(
				f.t.query(expenseWriteRefs.preflight, { ...f.credential, input })
			).rejects.toThrow("DATA_INTEGRITY_ERROR");
			await expect(f.prepare(input)).rejects.toThrow("DATA_INTEGRITY_ERROR");
			expect(await f.snapshot()).toEqual(before);
			expect(
				await f.t.run(
					async (ctx) => await ctx.db.query("mcp_expense_operations").collect()
				)
			).toHaveLength(0);
			expect(
				await f.t.run(async (ctx) => await ctx.db.query("mcp_audit").collect())
			).toHaveLength(0);
		}
	);

	it.each(referenceNameCases)(
		"durably fails without financial effects after $reference becomes $name",
		async ({ reference, name }) => {
			const f = await fixture();
			const prepared = await f.prepare({
				...baseInput,
				categoryId: f.categoryId,
				tagIds: [f.tagId],
			});
			await f.t.run(async (ctx) => await ctx.db.patch(f[reference], { name }));
			const before = await f.snapshot();
			const failed = await f.commit();
			expect(failed).toMatchObject({
				errorCode: "DATA_INTEGRITY_ERROR",
				proposal: prepared.proposal,
				result: null,
				state: "failed",
			});
			expect(await f.snapshot()).toEqual(before);
			expect(await f.receipt()).toEqual(failed);
			expect(await f.commit()).toEqual(failed);
		}
	);

	it("preserves nonblank reference names exactly, including surrounding whitespace", async () => {
		const f = await fixture();
		const name = ` ${"界".repeat(198)} `;
		await f.t.run(async (ctx) => {
			for (const id of [
				f.accountId,
				f.accountTypeId,
				f.categoryId,
				f.cycleId,
				f.tagId,
			]) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.patch(id, { name });
			}
		});
		const prepared = await f.prepare({
			...baseInput,
			categoryId: f.categoryId,
			tagIds: [f.tagId],
		});
		for (const reference of [
			prepared.proposal.account,
			prepared.proposal.accountType,
			prepared.proposal.category,
			prepared.proposal.cycle,
			...prepared.proposal.tags,
		]) {
			expect(reference?.name).toBe(name);
		}
		expect(expenseWriteReceiptSchema.parse(await f.commit()).proposal).toEqual(
			prepared.proposal
		);
	});
});

describe("expense receipt byte budgets", () => {
	it.each(["prepared", "committed", "failed", "expired"] as const)(
		"recovers legacy blank-reference %s metadata independently of proposal validation",
		async (state) => {
			const f = await fixture();
			const prepared = await f.prepare({ ...baseInput, tagIds: [f.tagId] });
			if (state === "committed") {
				await f.commit();
			}
			await f.t.run(async (ctx) => {
				const operation = await ctx.db
					.query("mcp_expense_operations")
					.withIndex("by_operationId", (q) =>
						q.eq("operationId", prepared.operationId)
					)
					.unique();
				if (!operation) {
					throw new Error("Expected legacy operation");
				}
				await ctx.db.patch(f.tagId, { name: " " });
				await ctx.db.patch(operation._id, {
					proposal: {
						...operation.proposal,
						tags: [{ id: f.tagId, name: " " }],
					},
					...(state === "failed"
						? {
								errorCode: "REVISION_CONFLICT",
								failedAt: Date.now(),
								state: "failed" as const,
							}
						: {}),
					...(state === "expired" ? { expiresAt: Date.now() - 1 } : {}),
				});
			});
			const before = await f.snapshot();
			if (state === "expired") {
				await expect(f.receipt()).rejects.toThrow("RESOURCE_NOT_FOUND");
				await expect(f.commit()).rejects.toThrow("RESOURCE_NOT_FOUND");
				expect(await f.snapshot()).toEqual(before);
				return;
			}
			const recovered = expenseStatusReceiptSchema.parse(await f.receipt());
			expect(recovered).toMatchObject({
				operationId: prepared.operationId,
				proposalOmitted: true,
				state,
			});
			expect(recovered).not.toHaveProperty("proposal");
			const replay = expenseStatusReceiptSchema.parse(await f.commit());
			if (state === "prepared") {
				expect(replay).toMatchObject({
					errorCode: "DATA_INTEGRITY_ERROR",
					proposalOmitted: true,
					state: "failed",
				});
				expect(await f.receipt()).toEqual(replay);
			} else {
				expect(replay).toEqual(recovered);
			}
			expect(await f.snapshot()).toEqual(before);
		}
	);
	it("keeps large Unicode proposals full when the worst terminal envelope fits", async () => {
		const f = await fixture();
		const input = await oversizedInput(f);
		await f.t.run(async (ctx) => {
			const ids = [f.accountId, f.accountTypeId, f.categoryId, f.cycleId];
			for (const id of ids) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.patch(id, { name: "界".repeat(200) });
			}
			for (const tag of await ctx.db.query("tags").collect()) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.patch(tag._id, { name: "界".repeat(200) });
			}
		});
		const prepared = expenseWriteReceiptSchema.parse(
			await f.prepare({ ...input, note: "界".repeat(1000) })
		);
		expect(receiptBytes(prepared)).toBeGreaterThan(16_384);
		expect(() =>
			assertExpenseProposalBudget(prepared.proposal, prepared.createdAt)
		).not.toThrow();
		const committed = expenseWriteReceiptSchema.parse(await f.commit());
		expect(committed).toMatchObject({
			proposal: prepared.proposal,
			state: "committed",
		});
		expect(receiptBytes(committed)).toBeLessThanOrEqual(
			MAX_EXPENSE_RECEIPT_BYTES
		);
		expect(await f.receipt()).toEqual(committed);
		// Maximal escaped IDs and long future timestamps still fit for any domain error.
		for (const errorCode of expenseWriteErrorCodeSchema.options) {
			const terminal = expenseWriteReceiptSchema.parse({
				...committed,
				committedAt: 0.000_001_000_000_000_000_000_2,
				createdAt: 0.000_001_000_000_000_000_000_2,
				errorCode,
				expiresAt: Number.MAX_VALUE,
				failedAt: Number.MAX_VALUE,
				result: {
					expenseId: "\u0000".repeat(200),
					ledgerTransactionId: "\u0000".repeat(200),
					revision: 1,
					source: "mcp",
				},
			});
			expect(receiptBytes(terminal)).toBeLessThanOrEqual(
				MAX_EXPENSE_RECEIPT_BYTES
			);
		}
	});

	it("bounds ten compact receipts with maximal escaped IDs, timestamps and every domain error without financial intent", async () => {
		const f = await fixture();
		const prepared = expenseWriteReceiptSchema.parse(await f.prepare());
		for (const errorCode of expenseWriteErrorCodeSchema.options) {
			const full = expenseWriteReceiptSchema.parse({
				...prepared,
				committedAt: 0.000_001_000_000_000_000_000_2,
				createdAt: 0.000_001_000_000_000_000_000_2,
				errorCode,
				expiresAt: Number.MAX_VALUE,
				failedAt: Number.MAX_VALUE,
				proposal: {
					...prepared.proposal,
					warnings: [
						{ code: "NEGATIVE_BALANCE", message: "\u0000".repeat(32_768) },
					],
				},
				result: {
					expenseId: "\u0000".repeat(200),
					ledgerTransactionId: "\u0000".repeat(200),
					revision: 1,
					source: "mcp",
				},
			});
			const compact = compactExpenseReceipt(full);
			expect(expenseCompactReceiptSchema.parse(compact)).toEqual(compact);
			expect(expenseStatusReceiptSchema.parse(compact)).toEqual(compact);
			expect(compact).not.toHaveProperty("proposal");
			expect(compact).toMatchObject({
				errorCode,
				proposalOmitted: true,
				result: full.result,
			});
			const batch = expenseWriteBatchResultSchema.parse({
				results: Array.from({ length: 10 }, () => compact),
			});
			expect(receiptBytes(batch)).toBeLessThanOrEqual(
				MAX_EXPENSE_RECEIPT_BYTES
			);
			const { proposalOmitted: _proposalOmitted, ...unmarked } = compact;
			expect(expenseStatusReceiptSchema.safeParse(unmarked).success).toBe(
				false
			);
		}
	});

	it("rejects schema-valid oversized proposals in preflight and prepare before operation or financial writes", async () => {
		const f = await fixture();
		const input = await oversizedInput(f);
		const before = await f.snapshot();
		await expect(
			f.t.query(expenseWriteRefs.preflight, {
				...f.credential,
				input,
			})
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await expect(f.prepare(input)).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		expect(await f.snapshot()).toEqual(before);
		expect(
			await f.t.run(async (ctx) => ({
				audit: await ctx.db.query("mcp_audit").collect(),
				operations: await ctx.db.query("mcp_expense_operations").collect(),
			}))
		).toEqual({ audit: [], operations: [] });
	});

	it("rejects a 32,707-byte preparation whose terminal result would cross 32 KiB", async () => {
		const f = await fixture();
		const input = await oversizedInput(f);
		const proposal = await f.t.run(async (ctx) => {
			const user = await ctx.db.get(f.userId);
			if (!user) {
				throw new Error("Missing user");
			}
			return (await resolveExpenseCreate(ctx, user, input, Date.now()))
				.proposal;
		});
		const prepared = expenseWriteReceiptSchema.parse({
			committedAt: null,
			createdAt: Date.now(),
			errorCode: null,
			expiresAt: Date.now() + OPERATION_RETENTION_MS,
			failedAt: null,
			operation: "create",
			operationId: operationId(),
			proposal,
			result: null,
			state: "prepared",
		});
		const noteBytes =
			32_707 -
			receiptBytes({ ...prepared, proposal: { ...proposal, note: "" } });
		const note =
			"\u0001".repeat(Math.floor(noteBytes / 6)) + "x".repeat(noteBytes % 6);
		const boundary = expenseWriteReceiptSchema.parse({
			...prepared,
			proposal: { ...proposal, note },
		});
		expect(receiptBytes(boundary)).toBe(32_707);
		expect(
			receiptBytes({
				...boundary,
				committedAt: Date.now(),
				result: {
					expenseId: "e".repeat(200),
					ledgerTransactionId: "l".repeat(200),
					revision: 1,
					source: "mcp",
				},
				state: "committed",
			})
		).toBeGreaterThan(32_768);
		const before = await f.snapshot();
		await expect(
			f.t.query(expenseWriteRefs.preflight, {
				...f.credential,
				input: { ...input, note },
			})
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await expect(f.prepare({ ...input, note })).rejects.toThrow(
			"RESOURCE_LIMIT_EXCEEDED"
		);
		expect(await f.snapshot()).toEqual(before);
	});

	it("durably rejects a legacy oversized preparation before effects and recovers a bounded proposal-free status", async () => {
		const f = await fixture();
		await f.prepare();
		const input = await oversizedInput(f);
		await f.t.run(async (ctx) => {
			const operation = await ctx.db.query("mcp_expense_operations").unique();
			const user = await ctx.db.get(f.userId);
			if (!(operation && user)) {
				throw new Error("Missing fixture");
			}
			const resolved = await resolveExpenseCreate(
				ctx,
				user,
				input,
				operation.createdAt
			);
			await ctx.db.patch(operation._id, {
				fingerprint: resolved.fingerprint,
				input,
				proposal: resolved.proposal,
			});
		});
		const before = await f.snapshot();
		expect(await f.receipt()).toMatchObject({
			proposalOmitted: true,
			result: null,
			state: "prepared",
		});
		const failed = await f.commit();
		expect(failed).toMatchObject({
			errorCode: "RESOURCE_LIMIT_EXCEEDED",
			result: null,
			state: "failed",
		});
		expect(await f.snapshot()).toEqual(before);
		const recovered = await f.receipt();
		expect(recovered).toMatchObject({
			errorCode: "RESOURCE_LIMIT_EXCEEDED",
			proposalOmitted: true,
			result: null,
			state: "failed",
		});
		expect(recovered).not.toHaveProperty("proposal");
		expect(receiptBytes(recovered)).toBeLessThanOrEqual(32_768);
		expect(await f.receipt()).toEqual(recovered);
		expect(await f.commit()).toEqual(failed);
		const reader = await f.connect(f.userId, false);
		expect(
			await f.t.query(expenseWriteRefs.receipt, {
				...reader.credential,
				operationId: operationId(),
			})
		).toEqual(recovered);
	});

	it.each(["committed", "expired"] as const)(
		"recovers compact legacy $state status without changing saved outcomes",
		async (state) => {
			const f = await fixture();
			await f.prepare();
			const result = state === "committed" ? (await f.commit()).result : null;
			await f.t.run(async (ctx) => {
				const operation = await ctx.db.query("mcp_expense_operations").unique();
				if (!operation) {
					throw new Error("Missing operation");
				}
				await ctx.db.patch(operation._id, {
					proposal: {
						...operation.proposal,
						warnings: [
							{ code: "NEGATIVE_BALANCE", message: "界".repeat(32_768) },
						],
					},
				});
			});
			if (state === "expired") {
				vi.useFakeTimers();
				vi.setSystemTime(Date.now() + OPERATION_RETENTION_MS + 1);
				const before = await f.snapshot();
				await expect(f.receipt()).rejects.toThrow("RESOURCE_NOT_FOUND");
				await expect(f.commit()).rejects.toThrow("RESOURCE_NOT_FOUND");
				expect(await f.snapshot()).toEqual(before);
				return;
			}
			const before = await f.snapshot();
			const recovered = expenseStatusReceiptSchema.parse(await f.receipt());
			expect(recovered).toMatchObject({ proposalOmitted: true, result, state });
			expect(recovered).not.toHaveProperty("proposal");
			expect(receiptBytes(recovered)).toBeLessThanOrEqual(
				MAX_EXPENSE_RECEIPT_BYTES
			);
			if (state === "committed") {
				const replay = expenseStatusReceiptSchema.parse(await f.commit());
				expect(replay).toEqual(recovered);
				expect(replay.result).toEqual(result);
				expect(receiptBytes(replay)).toBeLessThanOrEqual(
					MAX_EXPENSE_RECEIPT_BYTES
				);
			}
			expect(await f.receipt()).toEqual(recovered);
			expect(await f.snapshot()).toEqual(before);
		}
	);
});

describe("durable intent, replay, rollback and bounded retention", () => {
	it("lost-response replay returns the original immutable result after later expense and account edits", async () => {
		const f = await fixture();
		await f.prepare();
		const committed = await f.commit();
		const expenseId = committed.result?.expenseId;
		if (!expenseId) {
			throw new Error("Missing committed expense");
		}
		await f.t.run(async (ctx) => {
			const id = ctx.db.normalizeId("expenses", expenseId);
			if (!id) {
				throw new Error("Invalid expense ID");
			}
			await ctx.db.patch(id, { revision: 2, spentOn: "Later" });
			await ctx.db.patch(f.accountId, { currentBalance: 50, revision: 8 });
		});
		expect(await f.commit()).toEqual(committed);
		expect(await f.receipt()).toEqual(committed);
		expect((await f.snapshot()).expenses).toHaveLength(1);
		expect((await f.snapshot()).ledger).toHaveLength(1);
	});
	it("different server IDs represent two intentional identical expenses, not payload deduplication", async () => {
		const f = await fixture();
		const input = { ...baseInput, accountId: null };
		await f.prepare(input);
		await f.prepare(input, 1);
		const first = await f.commit();
		const second = await f.commit(1);
		expect(second.state).toBe("committed");
		expect(second.result?.expenseId).not.toBe(first.result?.expenseId);
		expect((await f.snapshot()).expenses).toHaveLength(2);
		await expect(f.prepare({ ...input, amount: 5 })).rejects.toThrow(
			"INVALID_INPUT"
		);
		expect(await f.receipt()).toEqual(first);
	});
	it("sequential identical assigned intentions each create their own expense and debit", async () => {
		const f = await fixture();
		const input = { ...baseInput, amount: 0.1, categoryId: null };
		await f.prepare(input);
		const first = await f.commit();
		await f.prepare(input, 1);
		const second = await f.commit(1);
		expect(first.state).toBe("committed");
		expect(second.state).toBe("committed");
		expect(second.result?.expenseId).not.toBe(first.result?.expenseId);
		const after = await f.snapshot();
		expect(after.expenses).toHaveLength(2);
		expect(after.ledger).toHaveLength(2);
		expect(after.accounts[0]).toMatchObject({
			currentBalance: 0.1,
			revision: 3,
		});
	});
	it("competing debits do not overwrite the first balance change", async () => {
		const f = await fixture();
		await f.prepare();
		await f.prepare(baseInput, 1);
		expect((await f.commit()).state).toBe("committed");
		expect(await f.commit(1)).toMatchObject({
			errorCode: "REVISION_CONFLICT",
			state: "failed",
		});
		expect((await f.snapshot()).accounts[0].currentBalance).toBe(0.1);
		expect((await f.snapshot()).ledger).toHaveLength(1);
	});
	it("reconnect permits same-owner receipt/commit, while the revoked original remains denied", async () => {
		const f = await fixture();
		await f.prepare();
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.connectionId, { revokedAt: Date.now() })
		);
		const fresh = await f.connect();
		const committed = await f.t.mutation(expenseWriteRefs.commit, {
			...fresh.credential,
			operationId: operationId(),
		});
		expect(committed.state).toBe("committed");
		const reader = await f.connect(f.userId, false);
		expect(
			await f.t.query(expenseWriteRefs.receipt, {
				...reader.credential,
				operationId: operationId(),
			})
		).toEqual(committed);
		await expect(f.receipt()).rejects.toThrow("AUTHENTICATION_REQUIRED");
	});
	it("expiry blocks prepared commits and withholds saved results immediately, without new entity effects", async () => {
		const f = await fixture();
		await f.prepare();
		await f.prepare({ ...baseInput, accountId: null }, 1);
		const committed = await f.commit(1);
		expect(await f.receipt(1)).toEqual(committed);
		vi.useFakeTimers();
		vi.setSystemTime(Date.now() + OPERATION_RETENTION_MS + 1);
		await expect(f.receipt()).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(f.commit()).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(f.commit(1)).rejects.toThrow("RESOURCE_NOT_FOUND");
		expect((await f.snapshot()).expenses).toHaveLength(1);
		expect((await f.snapshot()).ledger).toHaveLength(0);
	});
	it("parent indexed cleanup removes thirty-day receipts/audits without deleting financial state", async () => {
		const f = await fixture();
		await f.prepare();
		await f.commit();
		const before = await f.snapshot();
		await f.t.mutation(cleanupExpiredRef, {});
		expect((await f.receipt()).state).toBe("committed");
		vi.useFakeTimers();
		vi.setSystemTime(Date.now() + OPERATION_RETENTION_MS + 1);
		await f.t.mutation(cleanupExpiredRef, {});
		expect(
			await f.t.run(
				async (ctx) => await ctx.db.query("mcp_expense_operations").collect()
			)
		).toHaveLength(0);
		expect(
			await f.t.run(async (ctx) => await ctx.db.query("mcp_audit").collect())
		).toHaveLength(0);
		expect(await f.snapshot()).toEqual(before);
		await expect(f.receipt()).rejects.toThrow("RESOURCE_NOT_FOUND");
	});
	it("unexpected prepare receipt schema failure rolls back operation and audit inserts", async () => {
		const f = await fixture();
		const before = await f.snapshot();
		// Inject presentation failure: Convex transaction clocks cannot rewind before prior commits.
		vi.spyOn(expenseWriteReceiptSchema, "parse").mockImplementationOnce(() => {
			throw new Error("injected prepare receipt failure");
		});
		await expect(f.prepare()).rejects.toThrow(
			"injected prepare receipt failure"
		);
		expect(await f.snapshot()).toEqual(before);
		expect(
			await f.t.run(async (ctx) => ({
				audit: await ctx.db.query("mcp_audit").collect(),
				operations: await ctx.db.query("mcp_expense_operations").collect(),
			}))
		).toEqual({ audit: [], operations: [] });
	});

	it("unexpected post-write presentation failure rolls back expense, debit, ledger, operation and audit", async () => {
		const f = await fixture();
		await f.prepare();
		const before = await f.snapshot();
		await f.t.run(async (ctx) => {
			const operation = await ctx.db
				.query("mcp_expense_operations")
				.withIndex("by_operationId", (q) => q.eq("operationId", operationId()))
				.unique();
			if (!operation) {
				throw new Error("Missing operation");
			}
			// Explicit date keeps resolver unchanged; corrupt receipt expiry trips presentation only after writes.
			await ctx.db.patch(operation._id, {
				expiresAt: Number.POSITIVE_INFINITY,
			});
		});
		await expect(f.commit()).rejects.toThrow();
		expect(await f.snapshot()).toEqual(before);
		const stored = await f.t.run(
			async (ctx) => await ctx.db.query("mcp_expense_operations").collect()
		);
		expect(stored[0]).toMatchObject({ result: null, state: "prepared" });
		expect(
			await f.t.run(async (ctx) => await ctx.db.query("mcp_audit").collect())
		).toHaveLength(1);
	});
	it("limits active prepared operations to 20 with bounded indexed checks, releasing on commit/expiry", async () => {
		const f = await fixture();
		const input = { ...baseInput, accountId: null };
		for (let i = 0; i < MAX_PENDING_EXPENSE_OPERATIONS; i += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
			await f.prepare(input, i);
		}
		await expect(f.prepare(input, 20)).rejects.toThrow(
			"RESOURCE_LIMIT_EXCEEDED"
		);
		await expect(
			f.t.query(expenseWriteRefs.preflight, { ...f.credential, input })
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await f.commit();
		await f.prepare(input, 20);
		vi.useFakeTimers();
		vi.setSystemTime(Date.now() + OPERATION_RETENTION_MS + 1);
		expect((await f.prepare(input, 21)).state).toBe("prepared");
	});
	// The ordered history fixture exceeds the default deadline on coverage runners.
	it("bounds owned cycle predecessor scans rather than presenting a sampled match; explicit cycle bypasses unrelated history", async () => {
		const f = await fixture();
		await f.prepare();
		await f.t.run(async (ctx) => {
			for (let i = 0; i < MAX_EXPENSE_CYCLE_SCAN; i += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("expense_cycles", {
					createdAt: i,
					endDate: "2020-02-01",
					name: "Historical",
					startDate: "2020-01-01",
					userId: f.userId,
				});
			}
		});
		expect(await f.commit()).toMatchObject({
			errorCode: "RESOURCE_LIMIT_EXCEEDED",
			state: "failed",
		});
		await expect(f.prepare(baseInput, 1)).rejects.toThrow(
			"RESOURCE_LIMIT_EXCEEDED"
		);
		expect(
			(await f.prepare({ ...baseInput, cycleId: f.cycleId }, 1)).state
		).toBe("prepared");
	}, 15_000);
	it("bounds category inference scans and rechecks the bound at commit", async () => {
		const f = await fixture();
		await history(f);
		await f.prepare();
		await f.t.run(async (ctx) => {
			for (let i = 0; i < MAX_EXPENSE_CATEGORY_SCAN; i += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("categories", {
					createdAt: i,
					cycleId: f.cycleId,
					name: "Unrelated",
					order: i + 1,
					userId: f.userId,
				});
			}
		});
		expect(await f.commit()).toMatchObject({
			errorCode: "RESOURCE_LIMIT_EXCEEDED",
			state: "failed",
		});
		expect((await f.prepare({ ...baseInput, categoryId: null }, 1)).state).toBe(
			"prepared"
		);
	});
});

it("reports MCP expenses as recorded, the first one only once, without their details", async () => {
	vi.useFakeTimers();
	const f = await fixture();
	vi.stubEnv("POSTHOG_ENABLED", "true");
	vi.stubEnv("POSTHOG_PROJECT_TOKEN", "fake-token");
	await f.t.run(async (ctx) => {
		await ctx.db.patch(f.userId, { expenseRecordingVersion: 1 });
		await ctx.db.insert("analytics_consent", {
			decision: "granted",
			generation: 1,
			noticeVersion: ANALYTICS_NOTICE_VERSION,
			updatedAt: Date.now(),
			userId: f.userId,
		});
	});
	for (const index of [0, 1]) {
		// biome-ignore lint/performance/noAwaitInLoops: The second expense must follow the first.
		await f.prepare(
			{ ...baseInput, amount: 0.1, date: `2026-03-0${index + 5}` },
			index
		);
		await f.commit(index);
		// Retrying a finished operation must not report it again.
		await f.commit(index);
	}
	const outcomes = await f.t.run(async (ctx) =>
		(await ctx.db.system.query("_scheduled_functions").collect()).map(
			(job) => job.args[0]
		)
	);
	expect(outcomes).toMatchObject([
		{
			event: "expense_created",
			flags: { is_activation: true, time_to_first_expense: "under_10_minutes" },
			source: "mcp",
		},
		{
			event: "expense_created",
			flags: { is_activation: false },
			source: "mcp",
		},
	]);
	expect(outcomes).toHaveLength(2);
	expect(JSON.stringify(outcomes)).not.toContain("Lunch");
	const user = await f.t.run(async (ctx) => await ctx.db.get(f.userId));
	expect(user?.firstExpenseCreatedAt).toBeTypeOf("number");
});
