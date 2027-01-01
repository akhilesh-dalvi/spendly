import { defineSchema } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import {
	expenseEditsEnabled,
	type McpScope,
	READ_SCOPE,
	WRITE_SCOPE,
} from "./config";
import {
	assertExpenseEditProposalBudget,
	expenseEditJsonBytes,
	MAX_EXPENSE_EDIT_RECEIPT_BYTES,
	recoverExpenseEditReceipt,
} from "./expenseEditBudgetHelpers";
import {
	compactExpenseEditReceipt,
	type ExpenseEditInput,
	expenseEditBatchInputSchema,
	expenseEditBatchResultSchema,
	expenseEditCommitRequestSchema,
	expenseEditOperationIdSchema,
	expenseEditReceiptSchema,
	expenseEditStatusReceiptSchema,
	prepareExpenseEditSchema,
} from "./expenseEditContracts";
import { applyExpenseEdit } from "./expenseEditEffectHelpers";
import { resolveExpenseEdit } from "./expenseEditResolutionHelpers";
import { expenseEditTables } from "./expenseEditSchema";
import { expenseEditRefs } from "./expenseEdits";
import { OPERATION_RETENTION_MS } from "./foundation";

const RESOURCE = "https://test-mcp.convex.site/mcp";
const operationId = (index = 0) => index.toString().padStart(43, "a");
const testSchema = defineSchema({ ...schema.tables, ...expenseEditTables });
const fixture = async () => {
	for (const flag of [
		"CYCLE_READS",
		"EXPENSE_READS",
		"EXPENSE_WRITES",
		"CATEGORY_READS",
		"ACCOUNT_READS",
		"TAG_READS",
		"TAG_WRITES",
		"EXPENSE_EDITS",
	]) {
		vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, "true");
	}
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	const t = convexTest(testSchema, modules);
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "owner",
			createdAt: Date.now(),
			currency: "USD",
			email: "owner@test.test",
			timezone: "Asia/Tokyo",
		});
		const foreignUserId = await ctx.db.insert("users", {
			clerkId: "foreign",
			createdAt: Date.now(),
			email: "foreign@test.test",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "fixture",
			createdAt: Date.now(),
			name: "Fixture",
			redirectUris: ["https://client.test/callback"],
		});
		const typeId = await ctx.db.insert("account_types", {
			balanceNature: "liability",
			createdAt: Date.now(),
			name: " Liability ",
			normalizedName: "liability",
			order: 0,
			userId,
		});
		const accountId = await ctx.db.insert("accounts", {
			accountTypeId: typeId,
			createdAt: Date.now(),
			createdSource: "web",
			currency: "USD",
			currentBalance: 0.7,
			name: " Old account ",
			startingBalance: 1,
			userId,
		});
		const otherAccountId = await ctx.db.insert("accounts", {
			accountTypeId: typeId,
			createdAt: Date.now(),
			currency: "USD",
			currentBalance: 5,
			name: "New account",
			startingBalance: 5,
			userId,
		});
		const cycleId = await ctx.db.insert("expense_cycles", {
			createdAt: Date.now(),
			endDate: "2026-02-01",
			name: " January ",
			startDate: "2026-01-01",
			userId,
		});
		const otherCycleId = await ctx.db.insert("expense_cycles", {
			createdAt: Date.now(),
			endDate: "2026-03-01",
			name: "February",
			startDate: "2026-02-01",
			userId,
		});
		const categoryTypeId = await ctx.db.insert("category_types", {
			createdAt: Date.now(),
			name: " Food ",
			userId,
		});
		const categoryId = await ctx.db.insert("categories", {
			categoryTypeId,
			createdAt: Date.now(),
			cycleId,
			name: " Cafe ",
			order: 0,
			userId,
		});
		const otherCategoryId = await ctx.db.insert("categories", {
			createdAt: Date.now(),
			cycleId: otherCycleId,
			name: "Cafe",
			order: 0,
			userId,
		});
		const tagId = await ctx.db.insert("tags", {
			createdAt: Date.now(),
			name: " Work ",
			userId,
		});
		const otherTagId = await ctx.db.insert("tags", {
			createdAt: Date.now(),
			name: "Travel",
			userId,
		});
		const foreignTagId = await ctx.db.insert("tags", {
			createdAt: Date.now(),
			name: "Private",
			userId: foreignUserId,
		});
		const expenseId = await ctx.db.insert("expenses", {
			accountId,
			amount: 0.3,
			categoryId,
			createdAt: Date.now(),
			createdSource: "web",
			currencySnapshot: "USD",
			cycleId,
			date: "2026-01-10",
			lastModifiedSource: "cli",
			normalizedSpentOn: "legacy search spelling",
			spentOn: " Raw Note ",
			tagIds: [tagId],
			userId,
		});
		const foreignExpenseId = await ctx.db.insert("expenses", {
			amount: 1,
			createdAt: Date.now(),
			date: "2026-01-10",
			userId: foreignUserId,
		});
		const ledgerId = await ctx.db.insert("account_transactions", {
			accountId,
			amount: -0.3,
			balanceAfter: 0.7,
			createdAt: Date.now(),
			currencySnapshot: "USD",
			date: "2026-01-10",
			expenseId,
			note: "original",
			source: "web",
			type: "expense",
			userId,
		});
		await ctx.db.patch(userId, { defaultAccountId: otherAccountId });
		return {
			accountId,
			categoryId,
			categoryTypeId,
			clientId,
			cycleId,
			expenseId,
			foreignExpenseId,
			foreignTagId,
			foreignUserId,
			ledgerId,
			otherAccountId,
			otherCategoryId,
			otherCycleId,
			otherTagId,
			tagId,
			typeId,
			userId,
		};
	});
	let serial = 0;
	const connect = async (writable = true, userId = ids.userId) => {
		serial += 1;
		const tokenHash = serial.toString().padStart(64, "b");
		const connectionId = await t.run(async (ctx) => {
			const scopes: McpScope[] = writable
				? [READ_SCOPE, WRITE_SCOPE]
				: [READ_SCOPE];
			const insertedConnectionId = await ctx.db.insert("mcp_connections", {
				clientId: ids.clientId,
				createdAt: Date.now(),
				expiresAt: Date.now() + 2 * OPERATION_RETENTION_MS,
				rateCount: 0,
				rateWindowStart: Date.now(),
				resource: RESOURCE,
				scopes,
				userId,
			});
			await ctx.db.insert("mcp_oauth_tokens", {
				connectionId: insertedConnectionId,
				expiresAt: Date.now() + 2 * OPERATION_RETENTION_MS,
				kind: "access",
				scopes,
				tokenHash,
			});
			return insertedConnectionId;
		});
		return { connectionId, credential: { resource: RESOURCE, tokenHash } };
	};
	const connection = await connect();
	const input = (patch: Partial<ExpenseEditInput> = {}): ExpenseEditInput => ({
		expectedRevision: 1,
		expenseId: ids.expenseId,
		note: "Edited",
		...patch,
	});
	const preflight = async (patch: Partial<ExpenseEditInput> = {}) =>
		await t.query(expenseEditRefs.preflight, {
			...connection.credential,
			input: input(patch),
		});
	const prepare = async (patch: Partial<ExpenseEditInput> = {}, index = 0) =>
		await t.mutation(expenseEditRefs.prepare, {
			...connection.credential,
			input: input(patch),
			operationId: operationId(index),
		});
	const commit = async (index = 0, acknowledgedWarnings?: string[]) =>
		await t.mutation(expenseEditRefs.commit, {
			...connection.credential,
			operationId: operationId(index),
			...(acknowledgedWarnings ? { acknowledgedWarnings } : {}),
		});
	const receipt = async (index = 0) =>
		await t.query(expenseEditRefs.receipt, {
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
			user: await ctx.db.get(ids.userId),
		}));
	const records = async () =>
		await t.run(async (ctx) => ({
			audits: await ctx.db.query("mcp_audit").collect(),
			operations: await ctx.db.query("mcp_expense_edit_operations").collect(),
		}));
	return {
		t,
		...ids,
		...connection,
		commit,
		connect,
		entities,
		input,
		preflight,
		prepare,
		receipt,
		records,
	};
};
afterEach(() => {
	vi.unstubAllEnvs();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("expense edit intent and field projection", () => {
	it.each([1001, 2000])(
		"preserves and clears readable %i-character legacy notes without blocking corrections",
		async (length) => {
			const f = await fixture();
			const note = "x".repeat(length);
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.expenseId, { spentOn: note });
			});
			const before = await f.entities();
			const noop = await f.prepare({ note: undefined });
			expect(noop.proposal.before.note).toBe(note);
			expect(await f.commit()).toMatchObject({
				result: { changed: false },
				state: "committed",
			});
			expect(await f.entities()).toEqual(before);
			await f.prepare({ amount: 0.2, note: undefined }, 1);
			expect(await f.commit(1)).toMatchObject({ state: "committed" });
			await f.t.run(async (ctx) => {
				expect(await ctx.db.get(f.expenseId)).toMatchObject({
					amount: 0.2,
					revision: 2,
					spentOn: note,
				});
				expect((await ctx.db.get(f.accountId))?.currentBalance).toBe(0.8);
			});
			await f.prepare({ expectedRevision: 2, note: null }, 2);
			expect(await f.commit(2)).toMatchObject({ state: "committed" });
			await f.t.run(async (ctx) => {
				expect((await ctx.db.get(f.expenseId))?.spentOn).toBeUndefined();
				expect(
					await ctx.db.query("account_transactions").collect()
				).toHaveLength(2);
			});
			expect(
				prepareExpenseEditSchema.safeParse(f.input({ note })).success
			).toBe(false);
		}
	);
	it("admits only explicit real dates, unique bounded tags, positive revisions and non-editable currency", () => {
		const input = { expectedRevision: 1, expenseId: "expense" };
		expect(prepareExpenseEditSchema.parse(input)).toEqual(input);
		for (const patch of [
			{ date: "2026-02-29" },
			{ date: "today" },
			{ date: "2026-1-01" },
			{ currency: "EUR" },
			{ expectedRevision: 0 },
			{ amount: 0 },
			{ note: " " },
			{ tagIds: ["a", "a"] },
			{ tagIds: new Array(21).fill("a") },
		]) {
			expect(
				prepareExpenseEditSchema.safeParse({ ...input, ...patch }).success
			).toBe(false);
		}
		expect(
			prepareExpenseEditSchema.safeParse({ ...input, date: "2024-02-29" })
				.success
		).toBe(true);
		expect(expenseEditOperationIdSchema.safeParse(operationId()).success).toBe(
			true
		);
		expect(expenseEditOperationIdSchema.safeParse("caller-key").success).toBe(
			false
		);
	});
	it("preflight is read-only; metadata updates project only changed fields and preserve raw names/money/defaults", async () => {
		const f = await fixture();
		const before = await f.entities();
		const preview = await f.preflight();
		expect(preview.proposal.before.account?.name).toBe(" Old account ");
		expect(preview.proposal.before.tags[0]?.name).toBe(" Work ");
		expect(preview.proposal.changedFields).toEqual(["note"]);
		expect(await f.entities()).toEqual(before);
		expect(await f.records()).toEqual({ audits: [], operations: [] });
		const p = await f.prepare();
		expect(p.expiresAt - p.createdAt).toBe(OPERATION_RETENTION_MS);
		const c = await f.commit();
		expect(expenseEditReceiptSchema.safeParse(c).success).toBe(true);
		expect(c.result).toMatchObject({
			expenseId: f.expenseId,
			ledgerTransactionIds: [],
			revision: 2,
		});
		const after = await f.entities();
		const expense = before.expenses.find((row) => row._id === f.expenseId);
		expect(after.expenses.find((row) => row._id === f.expenseId)).toEqual({
			...expense,
			lastModifiedSource: "mcp",
			normalizedSpentOn: "edited",
			revision: 2,
			spentOn: "Edited",
		});
		expect({ ...after, expenses: [] }).toEqual({ ...before, expenses: [] });
		expect((await f.records()).audits.map((row) => row.operation)).toEqual([
			"expense_edit",
			"expense_edit",
		]);
		expect(Object.keys((await f.records()).audits[0] ?? {}).sort()).toEqual(
			[
				"_creationTime",
				"_id",
				"connectionId",
				"createdAt",
				"operation",
				"operationId",
				"outcome",
				"source",
				"userId",
			].sort()
		);
	});
	it("null clears note/category/cycle and [] clears tags without financial effects", async () => {
		const f = await fixture();
		const before = await f.entities();
		await f.prepare({
			categoryId: null,
			cycleId: null,
			note: null,
			tagIds: [],
		});
		expect((await f.commit()).state).toBe("committed");
		const after = await f.entities();
		const expense = after.expenses.find((row) => row._id === f.expenseId);
		expect(expense?.spentOn).toBeUndefined();
		expect(expense?.normalizedSpentOn).toBeUndefined();
		expect(expense?.categoryId).toBeUndefined();
		expect(expense?.cycleId).toBeUndefined();
		expect(expense?.tagIds).toEqual([]);
		expect(after.ledger).toEqual(before.ledger);
		expect(after.accounts).toEqual(before.accounts);
	});
	it("no-op preserves raw expense, absent revision, [] versus undefined and all provenance", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.expenseId, { tagIds: undefined });
		});
		const before = await f.entities();
		const p = await f.prepare({
			accountId: f.accountId,
			amount: 0.3,
			note: undefined,
			tagIds: [],
		});
		expect(p.proposal.changed).toBe(false);
		expect(p.proposal.after.revision).toBe(1);
		expect((await f.commit()).result?.changed).toBe(false);
		expect(await f.entities()).toEqual(before);
	});
	it("set-equivalent tag replacement retains original ordering without rewriting unrelated search spelling", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.expenseId, { tagIds: [f.tagId, f.otherTagId] });
		});
		const before = await f.entities();
		await f.prepare({ note: undefined, tagIds: [f.otherTagId, f.tagId] });
		await f.commit();
		expect(await f.entities()).toEqual(before);
	});
	it("accepts twenty unique owned tags and validates all before/after references", async () => {
		const f = await fixture();
		const tags = await f.t.run(async (ctx) => {
			const ids: Id<"tags">[] = [];
			for (let index = 0; index < 20; index += 1) {
				ids.push(
					// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
					await ctx.db.insert("tags", {
						createdAt: Date.now(),
						name: `Tag ${index}`,
						userId: f.userId,
					})
				);
			}
			return ids;
		});
		await f.prepare({ note: undefined, tagIds: tags });
		await f.commit();
		expect(
			(await f.t.run(async (ctx) => await ctx.db.get(f.expenseId)))?.tagIds
		).toEqual(tags);
		await expect(
			f.prepare({ expectedRevision: 2, tagIds: [f.foreignTagId] }, 1)
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.tagId, { userId: f.foreignUserId });
			await ctx.db.patch(f.expenseId, { tagIds: [f.tagId] });
		});
		await expect(
			f.preflight({ expectedRevision: 2, tagIds: [] })
		).rejects.toThrow("RESOURCE_NOT_FOUND");
	});
});

describe("exact account corrections and original debit evidence", () => {
	it("0.3 to 0.2 appends one exact delta on the same account without liability sign conversion", async () => {
		const f = await fixture();
		const before = await f.entities();
		const p = await f.prepare({
			amount: 0.2,
			note: undefined,
		});
		expect(p.proposal.balances).toMatchObject([
			{
				after: 0.8,
				before: 0.7,
				delta: 0.1,
				expectedRevision: 1,
				resultingRevision: 2,
			},
		]);
		const c = await f.commit();
		expect(c.result?.ledgerTransactionIds).toHaveLength(1);
		const after = await f.entities();
		expect(after.ledger.find((row) => row._id === f.ledgerId)).toEqual(
			before.ledger[0]
		);
		expect(after.ledger.find((row) => row._id !== f.ledgerId)).toMatchObject({
			amount: 0.1,
			balanceAfter: 0.8,
			currencySnapshot: "USD",
			date: "2026-01-10",
			source: "mcp",
		});
		expect(after.accounts.find((row) => row._id === f.accountId)).toMatchObject(
			{
				currentBalance: 0.8,
				lastModifiedSource: "mcp",
				revision: 2,
				startingBalance: 1,
			}
		);
		expect(after.user).toEqual(before.user);
		// A second correction verifies the accumulated exact source net, not just the first row.
		await f.prepare({ amount: 0.3, expectedRevision: 2, note: undefined }, 1);
		await f.commit(1);
		expect(
			(await f.entities()).accounts.find((row) => row._id === f.accountId)
				?.currentBalance
		).toBe(0.7);
	});
	it("moving accounts refunds the verified old debit and appends a new debit; detach refunds", async () => {
		const f = await fixture();
		await f.prepare({
			accountId: f.otherAccountId,
			amount: 0.2,
			note: undefined,
		});
		await f.commit();
		let after = await f.entities();
		expect(
			after.accounts.find((row) => row._id === f.accountId)?.currentBalance
		).toBe(1);
		expect(
			after.accounts.find((row) => row._id === f.otherAccountId)?.currentBalance
		).toBe(4.8);
		expect(after.ledger.map((row) => row.amount)).toEqual([-0.3, 0.3, -0.2]);
		await f.prepare(
			{ accountId: null, expectedRevision: 2, note: undefined },
			1
		);
		await f.commit(1);
		after = await f.entities();
		expect(
			after.accounts.find((row) => row._id === f.otherAccountId)?.currentBalance
		).toBe(5);
		expect(
			after.expenses.find((row) => row._id === f.expenseId)?.accountId
		).toBeUndefined();
		expect(after.ledger.map((row) => row.amount)).toEqual([
			-0.3, 0.3, -0.2, 0.2,
		]);
	});
	it("retains archived account/type for amount corrections and refunds, but blocks new archived assignments", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.accountId, { isArchived: true });
			await ctx.db.patch(f.typeId, { isArchived: true });
		});
		await f.prepare({ amount: 0.2 });
		await f.commit();
		await expect(
			f.prepare({ accountId: f.otherAccountId, expectedRevision: 2 }, 1)
		).rejects.toThrow("ACCOUNT_ARCHIVED");
		await f.prepare({ accountId: null, expectedRevision: 2 }, 1);
		await f.commit(1);
		expect(
			(await f.entities()).accounts.find((row) => row._id === f.accountId)
				?.currentBalance
		).toBe(1);
	});
	it.each([undefined, "unknown", "EUR"])(
		"reviews corrections in the preference with saved expense unit %s",
		async (currencySnapshot) => {
			const f = await fixture();
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.expenseId, { currencySnapshot });
			});
			const before = await f.entities();
			expect(
				(await f.preflight({ amount: 0.2 })).proposal.balances[0]
			).toMatchObject({ currency: "USD", delta: 0.1 });
			expect(await f.entities()).toEqual(before);
			expect(
				(await f.preflight({ date: "2026-01-11" })).proposal.balances[0]
			).toMatchObject({ currency: "USD", delta: 0 });
			await f.prepare({ tagIds: [] });
			await f.commit();
			const after = await f.entities();
			expect(after.ledger).toEqual(before.ledger);
			expect(after.accounts).toEqual(before.accounts);
			expect(
				after.expenses.find((row) => row._id === f.expenseId)?.currencySnapshot
			).toBe(currencySnapshot);
		}
	);
	it.each([undefined, "EUR", "unknown"])(
		"refunds with a saved account currency of %s",
		async (currency) => {
			const f = await fixture();
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.accountId, { currency });
			});
			await f.prepare({ accountId: null });
			expect(await f.commit()).toMatchObject({
				proposal: { balances: [{ currency: "USD", delta: 0.3 }] },
				state: "committed",
			});
		}
	);
	it.each([undefined, "EUR", "unknown"])(
		"refunds with a saved ledger currency of %s",
		async (currencySnapshot) => {
			const f = await fixture();
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.ledgerId, { currencySnapshot });
			});
			await f.prepare({ accountId: null });
			expect(await f.commit()).toMatchObject({
				proposal: { balances: [{ currency: "USD", delta: 0.3 }] },
				state: "committed",
			});
		}
	);
	it("rejects a nonzero historical debit regardless of its saved currency", async () => {
		const f = await fixture();
		const extra = await f.t.run(
			async (ctx) =>
				await ctx.db.insert("account_transactions", {
					accountId: f.otherAccountId,
					amount: 0,
					balanceAfter: 5,
					createdAt: Date.now(),
					date: "2026-01-10",
					expenseId: f.expenseId,
					source: "cli",
					type: "expense",
					userId: f.userId,
				})
		);
		expect(
			(await f.preflight({ accountId: null })).proposal.balances[0].delta
		).toBe(0.3);
		await f.t.run(async (ctx) => {
			await ctx.db.patch(extra, { amount: 0.1, currencySnapshot: "USD" });
		});
		await expect(f.preflight({ accountId: null })).rejects.toThrow(
			"DATA_INTEGRITY_ERROR"
		);
		await f.t.run(async (ctx) => {
			await ctx.db.patch(extra, { amount: 0 });
			await ctx.db.patch(f.otherAccountId, { currency: undefined });
		});
		expect(
			(await f.preflight({ accountId: null })).proposal.balances[0].delta
		).toBe(0.3);
	});
	it.each(["missing", "wrong_net", "foreign", "wrong_type"])(
		"fails closed on %s original debit evidence",
		async (defect) => {
			const f = await fixture();
			await f.t.run(async (ctx) => {
				if (defect === "missing") {
					await ctx.db.delete(f.ledgerId);
				}
				if (defect === "wrong_net") {
					await ctx.db.patch(f.ledgerId, { amount: -0.2 });
				}
				if (defect === "foreign") {
					await ctx.db.patch(f.ledgerId, { userId: f.foreignUserId });
				}
				if (defect === "wrong_type") {
					await ctx.db.patch(f.ledgerId, { type: "manual_adjustment" });
				}
			});
			await expect(f.prepare({ accountId: null })).rejects.toThrow(
				"DATA_INTEGRITY_ERROR"
			);
		}
	);
	it("unassigned with no ledger can change verified amount or attach, never assumes a refund", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.delete(f.ledgerId);
			await ctx.db.patch(f.expenseId, { accountId: undefined });
		});
		const p = await f.prepare({ amount: 0.2, note: undefined });
		expect(p.proposal.balances).toEqual([]);
		await f.commit();
		await f.prepare(
			{ accountId: f.otherAccountId, expectedRevision: 2, note: undefined },
			1
		);
		await f.commit(1);
		expect((await f.entities()).ledger.map((row) => row.amount)).toEqual([
			-0.2,
		]);
	});
	it("rejects inexact precision and unsafe source/current balances before effects", async () => {
		const f = await fixture();
		await expect(f.prepare({ amount: 0.1 + 0.2 })).rejects.toThrow(
			"MONEY_PRECISION_INVALID"
		);
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.accountId, { currentBalance: 0.333 });
		});
		expect(
			(await f.preflight({ amount: 0.2 })).proposal.balances[0].after
		).toBe(0.433);
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.accountId, { currentBalance: 1e20 });
		});
		await expect(f.prepare({ amount: 0.2 })).rejects.toThrow(
			"MONEY_AMOUNT_UNSAFE"
		);
	});
});

describe("date and category intent", () => {
	it("moves a debit between dates without rewriting prior entries or changing the current balance", async () => {
		const f = await fixture();
		const before = await f.entities();
		const prepared = await f.prepare({ date: "2026-01-02", note: undefined });
		const dated = [
			{ amount: 0.3, date: "2026-01-10" },
			{ amount: -0.3, date: "2026-01-02" },
		];
		expect(prepared.proposal.balances).toMatchObject([
			{
				accountId: f.accountId,
				after: 0.7,
				before: 0.7,
				delta: 0,
				ledgerEntries: dated,
			},
		]);
		const committed = await f.commit();
		expect(committed.result?.ledgerTransactionIds).toHaveLength(2);
		const after = await f.entities();
		expect(
			after.accounts.find(({ _id }) => _id === f.accountId)?.currentBalance
		).toBe(0.7);
		expect(after.ledger.slice(0, before.ledger.length)).toEqual(before.ledger);
		expect(after.ledger.slice(before.ledger.length)).toMatchObject(dated);
		expect(await f.commit()).toEqual(committed);
		expect(await f.entities()).toEqual(after);
		expect(after.expenses.find((row) => row._id === f.expenseId)).toMatchObject(
			{ categoryId: f.categoryId, cycleId: f.cycleId, date: "2026-01-02" }
		);
	});
	it("date moving cycles requires explicit compatible category or null, never drops/infer/copies", async () => {
		const f = await fixture();
		const before = await f.entities();
		await expect(f.preflight({ date: "2026-02-10" })).rejects.toThrow(
			"CATEGORY_CYCLE_MISMATCH"
		);
		await expect(
			f.preflight({ cycleId: null, date: "2026-02-10" })
		).rejects.toThrow("CATEGORY_CYCLE_MISMATCH");
		await f.prepare({
			categoryId: f.otherCategoryId,
			date: "2026-02-10",
			note: undefined,
		});
		await f.commit();
		const after = await f.entities();
		expect(after.expenses.find((row) => row._id === f.expenseId)).toMatchObject(
			{
				categoryId: f.otherCategoryId,
				cycleId: f.otherCycleId,
				date: "2026-02-10",
			}
		);
		expect(after.cycles).toEqual(before.cycles);
		expect(after.categories).toEqual(before.categories);
		await f.prepare(
			{ categoryId: null, date: "2026-04-01", expectedRevision: 2 },
			1
		);
		await f.commit(1);
		expect(
			(await f.t.run(async (ctx) => await ctx.db.get(f.expenseId)))?.cycleId
		).toBeUndefined();
	});
	it("unchanged date retains omitted cycle even when overlapping; changed date rejects ambiguous ranges", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.insert("expense_cycles", {
				createdAt: Date.now(),
				endDate: "2026-02-01",
				name: "Overlap",
				startDate: "2026-01-01",
				userId: f.userId,
			});
		});
		await f.prepare({ date: "2026-01-10" });
		await f.commit();
		await expect(
			f.prepare({ date: "2026-01-11", expectedRevision: 2 }, 1)
		).rejects.toThrow("CYCLE_AMBIGUOUS");
		await f.prepare(
			{
				categoryId: null,
				cycleId: null,
				date: "2026-01-11",
				expectedRevision: 2,
			},
			1
		);
		await f.commit(1);
	});
});

describe("freshness, permissions and durable recovery", () => {
	it("defaults off and requires exact true for every prerequisite", () => {
		expect(expenseEditsEnabled({})).toBe(false);
		const enabled = {
			SPENDLY_MCP_ACCOUNT_READS_ENABLED: "true",
			SPENDLY_MCP_CATEGORY_READS_ENABLED: "true",
			SPENDLY_MCP_CYCLE_READS_ENABLED: "true",
			SPENDLY_MCP_EXPENSE_EDITS_ENABLED: "true",
			SPENDLY_MCP_EXPENSE_READS_ENABLED: "true",
			SPENDLY_MCP_EXPENSE_WRITES_ENABLED: "true",
			SPENDLY_MCP_TAG_READS_ENABLED: "true",
			SPENDLY_MCP_TAG_WRITES_ENABLED: "true",
		};
		expect(expenseEditsEnabled(enabled)).toBe(true);
		for (const key of Object.keys(enabled)) {
			for (const value of [undefined, "false", "TRUE", "1"]) {
				expect(expenseEditsEnabled({ ...enabled, [key]: value })).toBe(false);
			}
		}
	});
	it.each([
		"expense",
		"account",
		"type",
		"category",
		"category_type",
		"cycle",
		"tag",
		"ledger",
		"fresh_ledger",
	])(
		"revalidates raw %s dependencies including legacy writes without revision increments",
		async (dependency) => {
			const f = await fixture();
			await f.prepare({ amount: 0.2 });
			await f.t.run(async (ctx) => {
				switch (dependency) {
					case "expense":
						await ctx.db.patch(f.expenseId, { spentOn: "old web changed" });
						break;
					case "account":
						await ctx.db.patch(f.accountId, { currentBalance: 0.6 });
						break;
					case "type":
						await ctx.db.patch(f.typeId, { name: " Changed " });
						break;
					case "category":
						await ctx.db.patch(f.categoryId, { name: " Changed " });
						break;
					case "category_type":
						await ctx.db.patch(f.categoryTypeId, { name: " Changed " });
						break;
					case "cycle":
						await ctx.db.patch(f.cycleId, { name: " Changed " });
						break;
					case "tag":
						await ctx.db.patch(f.tagId, { name: " Changed " });
						break;
					case "ledger":
						await ctx.db.patch(f.ledgerId, { source: "cli" });
						break;
					case "fresh_ledger": {
						const row = await ctx.db.get(f.ledgerId);
						if (!row) {
							throw new Error("Missing ledger");
						}
						const { _id, _creationTime, ...values } = row;
						await ctx.db.insert("account_transactions", {
							...values,
							amount: 0,
						});
						break;
					}
					default:
						throw new Error("Unknown dependency");
				}
			});
			const before = await f.entities();
			expect(await f.commit()).toMatchObject({
				errorCode: "REVISION_CONFLICT",
				state: "failed",
			});
			expect(await f.entities()).toEqual(before);
			const { audits } = await f.records();
			expect(audits.map((row) => row.outcome)).toEqual(["prepared", "failed"]);
		}
	);
	it("requires revision freshness and rereads ownership and newly appeared cycles", async () => {
		const f = await fixture();
		await expect(f.prepare({ expectedRevision: 2 })).rejects.toThrow(
			"REVISION_CONFLICT"
		);
		await f.prepare({ date: "2026-01-11" });
		await f.t.run(async (ctx) => {
			await ctx.db.insert("expense_cycles", {
				createdAt: Date.now(),
				endDate: "2026-01-20",
				name: "New overlap",
				startDate: "2026-01-01",
				userId: f.userId,
			});
		});
		expect(await f.commit()).toMatchObject({
			errorCode: "CYCLE_AMBIGUOUS",
			state: "failed",
		});
		await f.prepare({}, 1);
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.tagId, { userId: f.foreignUserId });
		});
		expect(await f.commit(1)).toMatchObject({
			errorCode: "RESOURCE_NOT_FOUND",
			state: "failed",
		});
	});
	it("warning review failure stays prepared; same ID can retry only exact acknowledgments", async () => {
		const f = await fixture();
		const before = await f.entities();
		const p = await f.prepare({ amount: 2 });
		expect(p.proposal.warnings.map((warning) => warning.code)).toEqual([
			"NEGATIVE_BALANCE",
		]);
		for (const acknowledgments of [
			undefined,
			["UNKNOWN"],
			["NEGATIVE_BALANCE", "NEGATIVE_BALANCE"],
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
			expect(await f.commit(0, acknowledgments)).toMatchObject({
				errorCode: "WARNING_REVIEW_REQUIRED",
				state: "prepared",
			});
		}
		expect(await f.entities()).toEqual(before);
		expect((await f.receipt()).errorCode).toBeNull();
		expect((await f.commit(0, ["NEGATIVE_BALANCE"])).state).toBe("committed");
		expect(
			(await f.entities()).accounts.find((row) => row._id === f.accountId)
				?.currentBalance
		).toBe(-1);
	});
	it("revalidates the actual debit after warning review rather than treating host acknowledgment as proof", async () => {
		const f = await fixture();
		await f.prepare({ amount: 2 });
		await f.commit();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.ledgerId, {
				amount: -0.2,
				currencySnapshot: undefined,
			});
		});
		expect(await f.commit(0, ["NEGATIVE_BALANCE"])).toMatchObject({
			errorCode: "DATA_INTEGRITY_ERROR",
			state: "failed",
		});
	});
	it.each(["EXPENSE_EDITS", "TAG_WRITES", "EXPENSE_WRITES"])(
		"all private endpoints fail closed with %s disabled or non-exact true",
		async (flag) => {
			const f = await fixture();
			await f.prepare();
			for (const value of ["", "false", "TRUE", "1"]) {
				vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, value);
				// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
				await expect(f.preflight()).rejects.toThrow("FEATURE_NOT_ENABLED");
				await expect(f.prepare({}, 1)).rejects.toThrow("FEATURE_NOT_ENABLED");
				await expect(f.commit()).rejects.toThrow("FEATURE_NOT_ENABLED");
				await expect(f.receipt()).rejects.toThrow("FEATURE_NOT_ENABLED");
			}
		}
	);
	it("current W for preflight/prepare/commit, R-only recovery after reconnect, ownership and revocation", async () => {
		const f = await fixture();
		await f.prepare();
		const read = await f.connect(false);
		await expect(
			f.t.query(expenseEditRefs.preflight, {
				...read.credential,
				input: f.input(),
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		await expect(
			f.t.mutation(expenseEditRefs.prepare, {
				...read.credential,
				input: f.input(),
				operationId: operationId(1),
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		await expect(
			f.t.mutation(expenseEditRefs.commit, {
				...read.credential,
				operationId: operationId(),
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		expect(
			(
				await f.t.query(expenseEditRefs.receipt, {
					...read.credential,
					operationId: operationId(),
				})
			).state
		).toBe("prepared");
		const foreign = await f.connect(true, f.foreignUserId);
		await expect(
			f.t.query(expenseEditRefs.receipt, {
				...foreign.credential,
				operationId: operationId(),
			})
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(
			f.preflight({ expenseId: f.foreignExpenseId })
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.connectionId, { revokedAt: Date.now() });
		});
		await expect(f.commit()).rejects.toThrow("AUTHENTICATION_REQUIRED");
		await expect(f.receipt()).rejects.toThrow("AUTHENTICATION_REQUIRED");
	});
	it("replays immutable original outcome after deletion and preference changes, never applies effects twice", async () => {
		const f = await fixture();
		await f.prepare({ amount: 0.2 });
		const c = await f.commit();
		await f.t.run(async (ctx) => {
			await ctx.db.delete(f.expenseId);
			await ctx.db.delete(f.accountId);
			await ctx.db.delete(f.tagId);
			await ctx.db.patch(f.userId, {
				currency: "EUR",
				defaultAccountId: undefined,
			});
		});
		const before = await f.entities();
		expect(await f.commit()).toEqual(c);
		expect(await f.receipt()).toEqual(c);
		expect(await f.entities()).toEqual(before);
	});
	it("thirty-day expiration fails before entity effects and twenty pending operations are user-bounded", async () => {
		vi.useFakeTimers();
		const f = await fixture();
		const before = await f.entities();
		for (let index = 0; index < 20; index += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
			await f.prepare({}, index);
		}
		await expect(f.preflight()).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await expect(f.prepare({}, 20)).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		// Transaction time can tick ahead of the frozen wall clock between commits.
		const prepared = await f.records();
		vi.setSystemTime(
			Math.max(...prepared.operations.map((operation) => operation.expiresAt))
		);
		await expect(f.receipt()).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(f.commit()).rejects.toThrow("RESOURCE_NOT_FOUND");
		expect(await f.entities()).toEqual(before);
		expect((await f.prepare({}, 20)).state).toBe("prepared");
	});
	it("unexpected failure after entity effects rolls back expense, balances, appended ledger, receipt and audit", async () => {
		const f = await fixture();
		await f.prepare({ amount: 0.2 });
		const before = await f.entities();
		const records = await f.records();
		await expect(
			f.t.run(async (ctx) => {
				const user = await ctx.db.get(f.userId);
				if (!user) {
					throw new Error("Missing user");
				}
				const resolved = await resolveExpenseEdit(
					ctx,
					user,
					f.input({ amount: 0.2 })
				);
				await applyExpenseEdit(
					ctx,
					resolved.expense,
					resolved.proposal,
					Date.now()
				);
				await ctx.db.patch(
					records.operations[0]?._id ??
						("missing" as Id<"mcp_expense_edit_operations">),
					{ state: "committed" }
				);
				await ctx.db.insert("mcp_audit", {
					connectionId: f.connectionId,
					createdAt: Date.now(),
					operation: "expense_edit",
					operationId: operationId(),
					outcome: "committed",
					source: "mcp",
					userId: f.userId,
				});
				throw new Error("injected storage fault");
			})
		).rejects.toThrow("injected storage fault");
		expect(await f.entities()).toEqual(before);
		expect(await f.records()).toEqual(records);
	});
});

describe("bounded scans and legacy reference integrity", () => {
	it("metadata corrections never require arithmetic on unknown legacy account/ledger units", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.expenseId, {
				amount: 0.333,
				currencySnapshot: undefined,
			});
			await ctx.db.patch(f.accountId, {
				currency: undefined,
				currentBalance: 0.777,
				isArchived: true,
			});
			await ctx.db.patch(f.ledgerId, {
				amount: -0.333,
				currencySnapshot: undefined,
			});
		});
		const before = await f.entities();
		expect(
			(await f.preflight({ date: "2026-01-09" })).proposal.balances[0]
		).toMatchObject({ after: 0.777, currency: "USD" });
		await f.prepare({ tagIds: [] });
		await f.commit();
		const after = await f.entities();
		expect(after.accounts).toEqual(before.accounts);
		expect(after.ledger).toEqual(before.ledger);
		expect(
			after.expenses.find((row) => row._id === f.expenseId)?.currencySnapshot
		).toBeUndefined();
	});
	it("requires zero net on every historical account without a currency check", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			for (const amount of [-0.1, 0.1]) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("account_transactions", {
					accountId: f.otherAccountId,
					amount,
					balanceAfter: 5,
					createdAt: Date.now(),
					currencySnapshot: "USD",
					date: "2026-01-01",
					expenseId: f.expenseId,
					source: "cli",
					type: "expense",
					userId: f.userId,
				});
			}
		});
		await f.prepare({ accountId: null });
		expect((await f.commit()).state).toBe("committed");
		expect(
			(await f.entities()).accounts.find((row) => row._id === f.otherAccountId)
				?.revision
		).toBeUndefined();
	});
	it("does not approve unreviewed dated effects on a former account with a zero lifetime net", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			const entry = {
				accountId: f.otherAccountId,
				balanceAfter: 5,
				createdAt: Date.now(),
				currencySnapshot: "USD",
				expenseId: f.expenseId,
				source: "cli" as const,
				type: "expense" as const,
				userId: f.userId,
			};
			await ctx.db.insert("account_transactions", {
				...entry,
				amount: -0.1,
				date: "2026-01-01",
			});
			await ctx.db.insert("account_transactions", {
				...entry,
				amount: 0.1,
				date: "2026-01-02",
			});
		});
		const before = await f.entities();
		await expect(f.prepare({ accountId: null })).rejects.toThrow(
			"DATA_INTEGRITY_ERROR"
		);
		expect(await f.entities()).toEqual(before);
	});
	it("does not prepare a correction whose dated entries exceed the reviewed response bound", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			const amounts = Array.from({ length: 12 }, (_, i) =>
				i < 6 ? -0.01 : 0.01
			);
			for (const [i, amount] of amounts.entries()) {
				// biome-ignore lint/performance/noAwaitInLoops: Insert the dated history in order.
				await ctx.db.insert("account_transactions", {
					accountId: f.accountId,
					amount,
					balanceAfter: 0.7,
					createdAt: Date.now(),
					currencySnapshot: "USD",
					date: `2025-12-${String(i + 1).padStart(2, "0")}`,
					expenseId: f.expenseId,
					source: "cli",
					type: "expense",
					userId: f.userId,
				});
			}
		});
		const before = await f.entities();
		await expect(f.prepare({ accountId: null })).rejects.toThrow(
			"RESOURCE_LIMIT_EXCEEDED"
		);
		expect(await f.entities()).toEqual(before);
	});
	it("rechecks the full 1000-row ledger bound before refund and skips ledger scans for metadata", async () => {
		const f = await fixture();
		await f.prepare({ accountId: null });
		await f.t.run(async (ctx) => {
			for (let index = 0; index < 1000; index += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("account_transactions", {
					accountId: f.accountId,
					amount: 0,
					balanceAfter: 0.7,
					createdAt: index,
					currencySnapshot: "USD",
					date: "2026-01-01",
					expenseId: f.expenseId,
					type: "expense",
					userId: f.userId,
				});
			}
		});
		expect(await f.commit()).toMatchObject({
			errorCode: "RESOURCE_LIMIT_EXCEEDED",
			state: "failed",
		});
		await expect(f.preflight({ amount: 0.2 })).rejects.toThrow(
			"RESOURCE_LIMIT_EXCEEDED"
		);
		await f.prepare({}, 1);
		expect((await f.commit(1)).state).toBe("committed");
	});
	it("bounds the whole 10000-cycle predecessor range, but unchanged dates do not scan unrelated history", async () => {
		const f = await fixture();
		await f.prepare({ date: "2026-01-11" });
		await f.t.run(async (ctx) => {
			for (let index = 0; index < 10_000; index += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("expense_cycles", {
					createdAt: index,
					endDate: "2020-02-01",
					name: "Ended predecessor",
					startDate: "2020-01-01",
					userId: f.userId,
				});
			}
		});
		expect(await f.commit()).toMatchObject({
			errorCode: "RESOURCE_LIMIT_EXCEEDED",
			state: "failed",
		});
		await expect(f.preflight({ date: "2026-01-11" })).rejects.toThrow(
			"RESOURCE_LIMIT_EXCEEDED"
		);
		await f.prepare({}, 1);
		expect((await f.commit(1)).state).toBe("committed");
	});
	it.each([" ", "\t\u2003", "x".repeat(201)])(
		"rejects invalid raw reference names without trimming/repairing: %s",
		async (name) => {
			const f = await fixture();
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.accountId, { name });
			});
			await expect(f.preflight({ accountId: null })).rejects.toThrow(
				"DATA_INTEGRITY_ERROR"
			);
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.accountId, { name: "Valid" });
				await ctx.db.patch(f.otherTagId, { name });
			});
			await expect(f.preflight({ tagIds: [f.otherTagId] })).rejects.toThrow(
				"DATA_INTEGRITY_ERROR"
			);
		}
	);
	it("changing current preferences between prepare and commit expires without selecting new defaults", async () => {
		const f = await fixture();
		await f.prepare({ amount: 0.2 });
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.userId, {
				currency: "EUR",
				defaultAccountId: undefined,
				timezone: "America/New_York",
			});
		});
		expect(await f.commit()).toMatchObject({
			errorCode: "PREFERRED_CURRENCY_CHANGED",
			state: "failed",
		});
		expect(
			(await f.entities()).expenses.find((row) => row._id === f.expenseId)
		).toMatchObject({
			accountId: f.accountId,
			categoryId: f.categoryId,
			currencySnapshot: "USD",
		});
	});
});

describe("receipt and batch byte bounds", () => {
	it("budgets worst terminal before operation writes, then compacts legacy invalid proposals independently", async () => {
		const f = await fixture();
		const p = await f.prepare();
		expect(() =>
			assertExpenseEditProposalBudget(p.proposal, p.createdAt)
		).not.toThrow();
		const c = await f.commit();
		await f.t.run(async (ctx) => {
			const [operation] = await ctx.db
				.query("mcp_expense_edit_operations")
				.collect();
			if (!operation) {
				throw new Error("Missing operation");
			}
			await ctx.db.patch(operation._id, {
				proposal: {
					...p.proposal,
					before: { ...p.proposal.before, note: "x".repeat(2001) },
				},
			});
		});
		const compact = compactExpenseEditReceipt(c);
		expect(await f.receipt()).toEqual(compact);
		expect(await f.commit()).toEqual(compact);
		expect(expenseEditStatusReceiptSchema.safeParse(compact).success).toBe(
			true
		);
		expect(recoverExpenseEditReceipt({ ...c, proposal: null })).toEqual(
			compact
		);
	});
	it("legacy invalid prepared proposal fails durably before entities, while valid-looking tampering cannot change intent", async () => {
		const f = await fixture();
		const p = await f.prepare({ amount: 0.2 });
		const before = await f.entities();
		await f.t.run(async (ctx) => {
			const [operation] = await ctx.db
				.query("mcp_expense_edit_operations")
				.collect();
			if (!operation) {
				throw new Error("Missing operation");
			}
			await ctx.db.patch(operation._id, {
				proposal: {
					...p.proposal,
					after: { ...p.proposal.after, note: "x".repeat(2001) },
				},
			});
		});
		expect(await f.commit()).toMatchObject({
			errorCode: "DATA_INTEGRITY_ERROR",
			proposalOmitted: true,
			result: null,
			state: "failed",
		});
		expect(await f.entities()).toEqual(before);
		const second = await f.prepare({}, 1);
		await f.t.run(async (ctx) => {
			const operation = await ctx.db
				.query("mcp_expense_edit_operations")
				.withIndex("by_operationId", (q) => q.eq("operationId", operationId(1)))
				.unique();
			if (!operation) {
				throw new Error("Missing operation");
			}
			await ctx.db.patch(operation._id, {
				proposal: {
					...second.proposal,
					after: { ...second.proposal.after, note: "Unapproved" },
				},
			});
		});
		expect(await f.commit(1)).toMatchObject({
			errorCode: "REVISION_CONFLICT",
			state: "failed",
		});
		expect(await f.entities()).toEqual(before);
	});
	it("all terminal errors fit with worst result IDs and future timestamps after admission", async () => {
		const f = await fixture();
		const p = await f.prepare({ amount: 0.2 });
		const full = expenseEditReceiptSchema.parse({
			...p,
			committedAt: Number.MAX_VALUE,
			createdAt: 0.000_001_000_000_000_000_000_2,
			errorCode: "PREFERRED_CURRENCY_CHANGED",
			expiresAt: Number.MAX_VALUE,
			failedAt: Number.MAX_VALUE,
			result: {
				changed: true,
				expenseId: "\u0000".repeat(200),
				ledgerTransactionIds: ["\u0000".repeat(200), "\u0000".repeat(200)],
				revision: p.proposal.after.revision,
				source: "mcp",
			},
			state: "committed",
		});
		expect(expenseEditJsonBytes(full)).toBeLessThan(
			MAX_EXPENSE_EDIT_RECEIPT_BYTES
		);
		expect(expenseEditJsonBytes(compactExpenseEditReceipt(full))).toBeLessThan(
			MAX_EXPENSE_EDIT_RECEIPT_BYTES
		);
	});
	it("escaped twenty-tag before/after proposals cannot evade preflight byte admission", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			const ids: Id<"tags">[] = [];
			for (let index = 0; index < 20; index += 1) {
				ids.push(
					// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
					await ctx.db.insert("tags", {
						createdAt: Date.now(),
						name: "\u0000".repeat(200),
						userId: f.userId,
					})
				);
			}
			await ctx.db.patch(f.expenseId, { tagIds: ids });
		});
		const before = await f.entities();
		await expect(f.preflight()).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await expect(f.prepare()).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		expect(await f.entities()).toEqual(before);
		expect(await f.records()).toEqual({ audits: [], operations: [] });
	});
	it("batch requests accept only 1..10 unique IDs and bounded acknowledgments; summaries exclude financial proposals", () => {
		expect(
			expenseEditBatchInputSchema.safeParse({ operations: [] }).success
		).toBe(false);
		expect(
			expenseEditBatchInputSchema.safeParse({
				operations: [
					{ operationId: operationId() },
					{ operationId: operationId() },
				],
			}).success
		).toBe(false);
		expect(
			expenseEditBatchInputSchema.safeParse({
				operations: Array.from({ length: 11 }, (_, index) => ({
					operationId: operationId(index),
				})),
			}).success
		).toBe(false);
		expect(
			expenseEditCommitRequestSchema.safeParse({
				acknowledgedWarnings: ["NEGATIVE_BALANCE", "NEGATIVE_BALANCE"],
				operationId: operationId(),
			}).success
		).toBe(false);
		const summary = expenseEditBatchResultSchema.parse({
			results: Array.from({ length: 10 }, (_, index) => ({
				errorCode: "\u0000".repeat(200),
				operationId: operationId(index),
				state: "unknown",
			})),
		});
		expect(expenseEditJsonBytes(summary)).toBeLessThan(
			MAX_EXPENSE_EDIT_RECEIPT_BYTES
		);
		expect(
			expenseEditBatchResultSchema.safeParse({
				results: [{ ...summary.results[0], proposal: {} }],
			}).success
		).toBe(false);
	});
});
