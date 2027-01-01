import { defineSchema } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import schema from "../schema";
import { modules } from "../test.setup";
import {
	HIGH_IMPACT_SCOPE,
	type McpScope,
	READ_SCOPE,
	WRITE_SCOPE,
} from "./config";
import { OPERATION_RETENTION_MS } from "./foundation";
import {
	highImpactApprovalDecision,
	highImpactApprovalView,
	highImpactRefs,
} from "./highImpact";
import {
	assertHighImpactBudget,
	highImpactJsonBytes,
	MAX_HIGH_IMPACT_RECEIPT_BYTES,
	recoverHighImpactReceipt,
} from "./highImpactBudgetHelpers";
import {
	compactHighImpactReceipt,
	type HighImpactCommand,
	highImpactApprovalViewSchema,
	highImpactBatchInputSchema,
	highImpactBatchResultSchema,
	highImpactCommandSchema,
	highImpactOperationIdSchema,
	highImpactReceiptSchema,
	highImpactStatusReceiptSchema,
} from "./highImpactContracts";
import { applyHighImpact } from "./highImpactEffectHelpers";
import {
	HIGH_IMPACT_APPROVAL_MS,
	HIGH_IMPACT_PREPARATION_MS,
} from "./highImpactOperationHelpers";
import { resolveHighImpact } from "./highImpactResolutionHelpers";
import { highImpactTables } from "./highImpactSchema";

const RESOURCE = "https://test-mcp.convex.site/mcp";
const opId = (serial = 0) => serial.toString().padStart(43, "a");
const allScopes: McpScope[] = [READ_SCOPE, WRITE_SCOPE, HIGH_IMPACT_SCOPE];
const testSchema = defineSchema({ ...schema.tables, ...highImpactTables });
const fixture = async () => {
	for (const flag of [
		"CYCLE_READS",
		"CYCLE_WRITES",
		"EXPENSE_READS",
		"EXPENSE_WRITES",
		"CATEGORY_READS",
		"CATEGORY_WRITES",
		"ACCOUNT_READS",
		"ACCOUNT_WRITES",
		"TAG_READS",
		"TAG_WRITES",
		"EXPENSE_EDITS",
		"CYCLE_COPY",
		"HIGH_IMPACT",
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
			name: "Fixture client",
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
		const unusedTypeId = await ctx.db.insert("account_types", {
			balanceNature: "asset",
			createdAt: Date.now(),
			name: "Unused",
			normalizedName: "unused",
			order: 1,
			userId,
		});
		const accountId = await ctx.db.insert("accounts", {
			accountTypeId: typeId,
			createdAt: Date.now(),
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
			name: "Other account",
			startingBalance: 5,
			userId,
		});
		await ctx.db.patch(userId, { defaultAccountId: accountId });
		const cycleId = await ctx.db.insert("expense_cycles", {
			createdAt: Date.now(),
			endDate: "2026-02-01",
			name: " January ",
			startDate: "2026-01-01",
			userId,
		});
		const emptyCycleId = await ctx.db.insert("expense_cycles", {
			createdAt: Date.now(),
			endDate: "2026-03-01",
			name: "Empty",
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
		const emptyCategoryId = await ctx.db.insert("categories", {
			createdAt: Date.now(),
			cycleId: emptyCycleId,
			isHidden: true,
			name: "Empty",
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
			name: "Other",
			userId,
		});
		const foreignTagId = await ctx.db.insert("tags", {
			createdAt: Date.now(),
			name: "Private foreign tag",
			userId: foreignUserId,
		});
		const expenseId = await ctx.db.insert("expenses", {
			accountId,
			amount: 0.3,
			categoryId,
			createdAt: Date.now(),
			currencySnapshot: "USD",
			cycleId,
			date: "2026-01-10",
			lastModifiedSource: "cli",
			normalizedSpentOn: "legacy",
			spentOn: " Raw Note ",
			tagIds: [tagId, otherTagId],
			userId,
		});
		const ledgerId = await ctx.db.insert("account_transactions", {
			accountId,
			amount: -0.3,
			balanceAfter: 0.7,
			createdAt: Date.now(),
			currencySnapshot: "USD",
			date: "2026-01-10",
			expenseId,
			source: "web",
			type: "expense",
			userId,
		});
		return {
			accountId,
			categoryId,
			categoryTypeId,
			clientId,
			cycleId,
			emptyCategoryId,
			emptyCycleId,
			expenseId,
			foreignTagId,
			foreignUserId,
			ledgerId,
			otherAccountId,
			otherTagId,
			tagId,
			typeId,
			unusedTypeId,
			userId,
		};
	});
	let serial = 0;
	const connect = async (
		scopes: McpScope[] = allScopes,
		userId = ids.userId
	) => {
		serial += 1;
		const tokenHash = serial.toString().padStart(64, "b");
		const connectionId = await t.run(async (ctx) => {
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
	const { credential, connectionId } = await connect();
	const prepare = async (input: HighImpactCommand, attemptIndex = 0) =>
		await t.mutation(highImpactRefs.prepare, {
			...credential,
			input,
			operationId: opId(attemptIndex),
		});
	const view = async (operationId = opId()) =>
		await t.run(
			async (ctx) => await highImpactApprovalView(ctx, ids.userId, operationId)
		);
	// INTERNAL unit seam; not evidence of browser identity verification by the public adapter.
	const decide = async (
		decision: "approve" | "deny" = "approve",
		operationId = opId(),
		hash?: string
	) => {
		const snapshotHash = hash ?? (await view(operationId)).snapshotHash;
		return await t.run(
			async (ctx) =>
				await highImpactApprovalDecision(
					ctx,
					ids.userId,
					operationId,
					snapshotHash,
					decision
				)
		);
	};
	const commit = async (operationId = opId()) =>
		await t.mutation(highImpactRefs.commit, { ...credential, operationId });
	const receipt = async (operationId = opId()) =>
		await t.query(highImpactRefs.receipt, { ...credential, operationId });
	const approveCommit = async (input: HighImpactCommand) => {
		await prepare(input);
		await decide();
		return await commit();
	};
	const entities = async () =>
		await t.run(async (ctx) => ({
			accounts: await ctx.db.query("accounts").collect(),
			accountTypes: await ctx.db.query("account_types").collect(),
			categories: await ctx.db.query("categories").collect(),
			categoryTypes: await ctx.db.query("category_types").collect(),
			cycles: await ctx.db.query("expense_cycles").collect(),
			expenses: await ctx.db.query("expenses").collect(),
			ledger: await ctx.db.query("account_transactions").collect(),
			tags: await ctx.db.query("tags").collect(),
			transfers: await ctx.db.query("account_transfers").collect(),
			users: await ctx.db.query("users").collect(),
		}));
	const operation = async () =>
		await t.run(
			async (ctx) =>
				await ctx.db
					.query("mcp_high_impact_operations")
					.withIndex("by_operationId", (q) => q.eq("operationId", opId()))
					.unique()
		);
	const reconcile = (actualBalance = 0): HighImpactCommand => ({
		accountId: ids.accountId,
		actualBalance,
		date: "2026-01-01",
		expectedRevision: 1,
		note: null,
		operation: "reconcile_account",
	});
	const transfer = (amount = 0.1): HighImpactCommand => ({
		amount,
		date: "2026-01-01",
		expectedFromRevision: 1,
		expectedToRevision: 1,
		fromAccountId: ids.accountId,
		operation: "transfer",
		toAccountId: ids.otherAccountId,
	});
	return {
		t,
		...ids,
		approveCommit,
		commit,
		connect,
		connectionId,
		credential,
		decide,
		entities,
		operation,
		prepare,
		receipt,
		reconcile,
		transfer,
		view,
	};
};
afterEach(() => {
	vi.unstubAllEnvs();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("ten exact high-impact operations", () => {
	it("deletes an expense, refunds an archived account/type exactly, and retains original plus compensating history", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.accountId, { isArchived: true });
			await ctx.db.patch(f.typeId, { isArchived: true });
		});
		const before = await f.entities();
		const prepared = await f.prepare({
			expectedRevision: 1,
			expenseId: f.expenseId,
			operation: "delete_expense",
		});
		expect(prepared.proposal.balances[0]).toMatchObject({
			after: 1,
			before: 0.7,
			delta: 0.3,
		});
		expect(prepared.proposal.counts.ledgerEvidenceRows).toBe(1);
		expect(
			(await f.view()).proposal.targets.some(
				(target) => target.name === " Old account "
			)
		).toBe(true);
		await f.decide();
		const committed = await f.commit();
		expect(committed.state).toBe("committed");
		const after = await f.entities();
		expect(after.expenses).toHaveLength(0);
		expect(after.ledger).toHaveLength(2);
		expect(after.ledger[0]).toEqual(before.ledger[0]);
		expect(after.ledger[1]).toMatchObject({
			amount: 0.3,
			balanceAfter: 1,
			currencySnapshot: "USD",
			expenseId: f.expenseId,
			source: "mcp",
			type: "expense",
		});
		expect(
			after.accounts.find((account) => account._id === f.accountId)
		).toMatchObject({ currentBalance: 1, isArchived: true, revision: 2 });
		expect(await f.commit()).toEqual(committed);
		expect(await f.receipt()).toEqual(committed);
		expect(await f.entities()).toEqual(after);
	});
	it("deletes only a completely empty cycle and cascades its hidden categories", async () => {
		const f = await fixture();
		const receipt = await f.approveCommit({
			cycleId: f.emptyCycleId,
			expectedRevision: 1,
			operation: "delete_cycle",
		});
		expect(receipt.result?.deletedCategories).toBe(1);
		const after = await f.entities();
		expect(after.cycles.some((cycle) => cycle._id === f.emptyCycleId)).toBe(
			false
		);
		expect(
			after.categories.some((category) => category._id === f.emptyCategoryId)
		).toBe(false);
		expect(after.expenses).toHaveLength(1);
	});
	it("uncategorizes while preserving cycle and every monetary/other expense field", async () => {
		const f = await fixture();
		const before = await f.entities();
		await f.approveCommit({
			categoryId: f.categoryId,
			expectedRevision: 1,
			operation: "delete_category",
		});
		const after = await f.entities();
		const { categoryId: _categoryId, ...preserved } = before.expenses[0];
		expect(after.expenses[0]).toEqual({
			...preserved,
			lastModifiedSource: "mcp",
			revision: 2,
		});
		expect(after.accounts).toEqual(before.accounts);
		expect(after.ledger).toEqual(before.ledger);
	});
	it("deletes a category type and clears only category type assignments", async () => {
		const f = await fixture();
		const before = await f.entities();
		const result = await f.approveCommit({
			categoryTypeId: f.categoryTypeId,
			expectedRevision: 1,
			operation: "delete_category_type",
		});
		expect(result.result?.affectedCategories).toBe(1);
		const after = await f.entities();
		const category = before.categories.find((row) => row._id === f.categoryId);
		const { categoryTypeId: _categoryTypeId, ...preserved } = category ?? {};
		expect(after.categories.find((row) => row._id === f.categoryId)).toEqual({
			...preserved,
			lastModifiedSource: "mcp",
			revision: 2,
		});
		expect(after.expenses).toEqual(before.expenses);
		expect(after.categoryTypes).toHaveLength(0);
	});
	it("detaches only the deleted tag and never counts or reveals foreign expenses", async () => {
		const f = await fixture();
		const foreignExpenseId = await f.t.run(
			async (ctx) =>
				await ctx.db.insert("expenses", {
					amount: 999,
					createdAt: Date.now(),
					date: "2026-01-01",
					tagIds: [f.tagId],
					userId: f.foreignUserId,
				})
		);
		const prepared = await f.prepare({
			expectedRevision: 1,
			operation: "delete_tag",
			tagId: f.tagId,
		});
		expect(prepared.proposal.counts.affectedExpenses).toBe(1);
		expect(JSON.stringify(prepared)).not.toContain(foreignExpenseId);
		await f.decide();
		await f.commit();
		const after = await f.entities();
		expect(after.expenses.find((row) => row._id === f.expenseId)).toMatchObject(
			{
				amount: 0.3,
				categoryId: f.categoryId,
				cycleId: f.cycleId,
				revision: 2,
				tagIds: [f.otherTagId],
			}
		);
		expect(
			after.expenses.find((row) => row._id === foreignExpenseId)?.tagIds
		).toEqual([f.tagId]);
	});
	it("deletes only an unused account type, with no financial effects", async () => {
		const f = await fixture();
		const before = await f.entities();
		await f.approveCommit({
			accountTypeId: f.unusedTypeId,
			expectedRevision: 1,
			operation: "delete_account_type",
		});
		const after = await f.entities();
		expect(after.accountTypes.some((row) => row._id === f.unusedTypeId)).toBe(
			false
		);
		expect(after.accounts).toEqual(before.accounts);
		expect(after.ledger).toEqual(before.ledger);
	});
	it("archives an account and explicitly clears default, preserving balances/type/history", async () => {
		const f = await fixture();
		const before = await f.entities();
		const prepared = await f.prepare({
			accountId: f.accountId,
			expectedRevision: 1,
			isArchived: true,
			operation: "set_account_archived",
		});
		expect(prepared.proposal.defaultAccount).toMatchObject({
			after: null,
			cleared: true,
		});
		await f.decide();
		await f.commit();
		const after = await f.entities();
		expect(
			after.users.find((row) => row._id === f.userId)?.defaultAccountId
		).toBeUndefined();
		expect(after.accounts.find((row) => row._id === f.accountId)).toMatchObject(
			{ currency: "USD", currentBalance: 0.7, isArchived: true, revision: 2 }
		);
		expect(after.accountTypes).toEqual(before.accountTypes);
		expect(after.ledger).toEqual(before.ledger);
		await f.prepare(
			{
				accountId: f.accountId,
				expectedRevision: 2,
				isArchived: false,
				operation: "set_account_archived",
			},
			1
		);
		await f.decide("approve", opId(1));
		await f.commit(opId(1));
		expect(
			(await f.entities()).users.find((row) => row._id === f.userId)
				?.defaultAccountId
		).toBeUndefined();
	});
	it("archives a type without rewriting existing accounts and never restores default", async () => {
		const f = await fixture();
		const before = await f.entities();
		await f.approveCommit({
			accountTypeId: f.typeId,
			expectedRevision: 1,
			isArchived: true,
			operation: "set_account_type_archived",
		});
		const after = await f.entities();
		expect(after.accounts).toEqual(before.accounts);
		expect(after.ledger).toEqual(before.ledger);
		expect(
			after.users.find((row) => row._id === f.userId)?.defaultAccountId
		).toBeUndefined();
		await f.prepare(
			{
				accountTypeId: f.typeId,
				expectedRevision: 2,
				isArchived: false,
				operation: "set_account_type_archived",
			},
			1
		);
		await f.decide("approve", opId(1));
		await f.commit(opId(1));
		expect(
			(await f.entities()).users.find((row) => row._id === f.userId)
				?.defaultAccountId
		).toBeUndefined();
	});
	it("reconciles to zero with one exact signed adjustment at the frozen date", async () => {
		const f = await fixture();
		const prepared = await f.prepare(f.reconcile());
		expect(prepared.proposal.balances[0]).toMatchObject({
			after: 0,
			before: 0.7,
			delta: -0.7,
		});
		await f.decide();
		await f.commit();
		const after = await f.entities();
		expect(after.ledger[1]).toMatchObject({
			amount: -0.7,
			balanceAfter: 0,
			currencySnapshot: "USD",
			date: "2026-01-01",
			type: "manual_adjustment",
		});
	});
	it("requires browser approval even for a reconciliation no-op and makes no entity change", async () => {
		const f = await fixture();
		const before = await f.entities();
		await f.prepare(f.reconcile(0.7));
		expect((await f.commit()).errorCode).toBe("APPROVAL_REQUIRED");
		await f.decide();
		const committed = await f.commit();
		expect(committed.result).toMatchObject({
			changed: false,
			ledgerTransactionIds: [],
		});
		expect(await f.entities()).toEqual(before);
	});
	it("transfers exact cents with paired signed ledger despite different legacy currencies", async () => {
		const f = await fixture();
		await f.t.run(({ db }) => db.patch(f.otherAccountId, { currency: "EUR" }));
		const result = await f.approveCommit(f.transfer(0.1));
		const after = await f.entities();
		expect(result.result?.transferId).toBeTruthy();
		expect(result.result?.ledgerTransactionIds).toHaveLength(2);
		expect(after.accounts.find((row) => row._id === f.accountId)).toMatchObject(
			{ currentBalance: 0.6, revision: 2 }
		);
		expect(
			after.accounts.find((row) => row._id === f.otherAccountId)
		).toMatchObject({ currency: "EUR", currentBalance: 5.1, revision: 2 });
		expect(
			after.ledger
				.slice(1)
				.map((row) => [
					row.type,
					row.amount,
					row.balanceAfter,
					row.currencySnapshot,
				])
		).toEqual([
			["transfer_out", -0.1, 0.6, "USD"],
			["transfer_in", 0.1, 5.1, "USD"],
		]);
		expect(after.transfers[0]).toMatchObject({
			amount: 0.1,
			fromAccountId: f.accountId,
			source: "mcp",
			toAccountId: f.otherAccountId,
		});
	});
});

describe("approval and access boundaries", () => {
	it("keeps a missing approval transient and cannot accept model confirmation/warnings/extras", async () => {
		const f = await fixture();
		await f.prepare(f.reconcile(-1));
		const before = await f.entities();
		expect((await f.commit()).errorCode).toBe("APPROVAL_REQUIRED");
		expect((await f.operation())?.state).toBe("prepared");
		expect((await f.operation())?.approvedAt).toBeUndefined();
		expect(await f.entities()).toEqual(before);
		expect(
			highImpactCommandSchema.safeParse({ ...f.reconcile(), confirmed: true })
				.success
		).toBe(false);
		await expect(
			f.t.mutation(highImpactRefs.commit, {
				...f.credential,
				operationId: opId(),
				...{ acknowledgedWarnings: ["NEGATIVE_BALANCE"], confirmed: true },
			})
		).rejects.toThrow();
		const view = await f.view();
		expect(highImpactApprovalViewSchema.safeParse(view).success).toBe(true);
		expect(view.proposal.warnings[0]?.code).toBe("NEGATIVE_BALANCE");
		await f.decide();
		expect((await f.commit()).state).toBe("committed");
	});
	it.each([[READ_SCOPE], [READ_SCOPE, WRITE_SCOPE]] as McpScope[][])(
		"rejects missing high-impact access %j at every write boundary",
		async (...scopes) => {
			const f = await fixture();
			const connection = await f.connect(scopes as McpScope[]);
			for (const call of [
				() =>
					f.t.query(highImpactRefs.preflight, {
						...connection.credential,
						input: f.reconcile(),
					}),
				() =>
					f.t.mutation(highImpactRefs.prepare, {
						...connection.credential,
						input: f.reconcile(),
						operationId: opId(),
					}),
				() =>
					f.t.mutation(highImpactRefs.commit, {
						...connection.credential,
						operationId: opId(),
					}),
			]) {
				// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
				await expect(call()).rejects.toThrow();
			}
			expect(await f.operation()).toBeNull();
		}
	);
	it("requires current original connection R/W/H at both browser approval and commit", async () => {
		const f = await fixture();
		await f.prepare(f.reconcile());
		const view = await f.view();
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.connectionId, {
					scopes: [READ_SCOPE, WRITE_SCOPE],
				})
		);
		await expect(
			f.decide("approve", opId(), view.snapshotHash)
		).rejects.toThrow();
		await expect(f.commit()).rejects.toThrow();
		expect((await f.operation())?.approvedAt).toBeUndefined();
	});
	it("rejects commit after H is revoked even if browser approval was already granted", async () => {
		const f = await fixture();
		await f.prepare(f.reconcile());
		await f.decide();
		const before = await f.entities();
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.connectionId, { revokedAt: Date.now() })
		);
		await expect(f.commit()).rejects.toThrow();
		expect(await f.entities()).toEqual(before);
	});
	it("allows same-connection token refresh but not another connection to consume approval", async () => {
		const f = await fixture();
		await f.prepare(f.reconcile());
		await f.decide();
		const reconnect = await f.connect();
		await expect(
			f.t.mutation(highImpactRefs.commit, {
				...reconnect.credential,
				operationId: opId(),
			})
		).rejects.toThrow("HIGH_IMPACT_PERMISSION_REQUIRED");
		const tokenHash = "f".repeat(64);
		await f.t.run(
			async (ctx) =>
				await ctx.db.insert("mcp_oauth_tokens", {
					connectionId: f.connectionId,
					expiresAt: Date.now() + 60_000,
					kind: "access",
					scopes: allScopes,
					tokenHash,
				})
		);
		const committed = await f.t.mutation(highImpactRefs.commit, {
			operationId: opId(),
			resource: RESOURCE,
			tokenHash,
		});
		const readOnlyReconnect = await f.connect([READ_SCOPE]);
		expect(
			await f.t.query(highImpactRefs.receipt, {
				...readOnlyReconnect.credential,
				operationId: opId(),
			})
		).toEqual(committed);
	});
	it("durably declines, never automatically reapproves, and exposes no financial payload in audit", async () => {
		const f = await fixture();
		await f.prepare(f.reconcile());
		const view = await f.view();
		expect((await f.decide("deny")).errorCode).toBe("APPROVAL_DENIED");
		expect(
			(await f.decide("approve", opId(), view.snapshotHash)).errorCode
		).toBe("APPROVAL_DENIED");
		expect((await f.commit()).state).toBe("failed");
		const audits = await f.t.run(
			async (ctx) => await ctx.db.query("mcp_audit").collect()
		);
		expect(audits.map((row) => row.outcome)).toEqual(["prepared", "failed"]);
		expect(Object.keys(audits[0]).sort()).toEqual(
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
	it("bounds preparation to 10 minutes, approval to 5, and retains receipts separately for 30 days", async () => {
		const f = await fixture();
		const prepared = await f.prepare(f.reconcile());
		expect(prepared.preparedExpiresAt - prepared.createdAt).toBe(
			HIGH_IMPACT_PREPARATION_MS
		);
		expect(prepared.expiresAt - prepared.createdAt).toBe(
			OPERATION_RETENTION_MS
		);
		await f.decide();
		const approved = await f.operation();
		expect(approved?.approvalExpiresAt).toBeLessThanOrEqual(
			prepared.preparedExpiresAt
		);
		vi.spyOn(Date, "now").mockReturnValue(
			(approved?.approvalExpiresAt ?? 0) + 1
		);
		expect((await f.commit()).errorCode).toBe("APPROVAL_EXPIRED");
		expect((await f.operation())?.approvalUsedAt).toBeUndefined();
		expect((await f.commit()).errorCode).toBe("APPROVAL_EXPIRED");
	});
	it("persists preparation expiry before any entity effect and rejects browser refresh of expired approval", async () => {
		const f = await fixture();
		const prepared = await f.prepare(f.reconcile());
		const view = await f.view();
		const before = await f.entities();
		vi.spyOn(Date, "now").mockReturnValue(prepared.preparedExpiresAt + 1);
		expect(
			(await f.decide("approve", opId(), view.snapshotHash)).errorCode
		).toBe("OPERATION_EXPIRED");
		expect((await f.operation())?.state).toBe("failed");
		expect(await f.entities()).toEqual(before);
	});
	it("does not extend an already-approved operation or consume it twice", async () => {
		const f = await fixture();
		await f.prepare(f.reconcile());
		await f.decide();
		const approved = await f.operation();
		vi.spyOn(Date, "now").mockReturnValue((approved?.approvedAt ?? 0) + 100);
		await f.decide();
		expect((await f.operation())?.approvalExpiresAt).toBe(
			approved?.approvalExpiresAt
		);
		await f.commit();
		const used = await f.operation();
		expect(used?.approvalUsedAt).toBeDefined();
		await f.commit();
		expect(await f.operation()).toEqual(used);
	});
	it("rejects foreign browser principals, operation IDs and entity references without data leakage", async () => {
		const f = await fixture();
		await f.prepare(f.reconcile());
		await expect(
			f.t.run(
				async (ctx) =>
					await highImpactApprovalView(ctx, f.foreignUserId, opId())
			)
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(
			f.t.run(
				async (ctx) =>
					await highImpactApprovalDecision(
						ctx,
						f.foreignUserId,
						opId(),
						"a".repeat(64),
						"approve"
					)
			)
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		const foreign = await f.connect(allScopes, f.foreignUserId);
		await expect(
			f.t.query(highImpactRefs.receipt, {
				...foreign.credential,
				operationId: opId(),
			})
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(
			f.prepare(
				{ expectedRevision: 1, operation: "delete_tag", tagId: f.foreignTagId },
				1
			)
		).rejects.toThrow("RESOURCE_NOT_FOUND");
	});
	it("enforces every rollout prerequisite including status reads", async () => {
		const f = await fixture();
		await f.prepare(f.reconcile());
		for (const flag of [
			"HIGH_IMPACT",
			"ACCOUNT_WRITES",
			"EXPENSE_EDITS",
			"CYCLE_COPY",
		]) {
			vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, "TRUE");
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(f.receipt()).rejects.toThrow("FEATURE_NOT_ENABLED");
			await expect(f.commit()).rejects.toThrow("FEATURE_NOT_ENABLED");
			await expect(f.view()).rejects.toThrow("FEATURE_NOT_ENABLED");
			vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, "true");
		}
	});
});

describe("fresh raw snapshots and fail-closed financial evidence", () => {
	it("rejects foreign indexed account-type usage before lifecycle preparation", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.userId, { defaultAccountId: undefined });
			await ctx.db.insert("accounts", {
				accountTypeId: f.typeId,
				createdAt: Date.now(),
				currentBalance: 0,
				isArchived: true,
				name: "Foreign corrupt archived link",
				startingBalance: 0,
				userId: f.foreignUserId,
			});
		});
		const before = await f.entities();
		await expect(
			f.prepare({
				accountTypeId: f.typeId,
				expectedRevision: 1,
				isArchived: true,
				operation: "set_account_type_archived",
			})
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
		expect(await f.entities()).toEqual(before);
	});
	it.each(["owned", "foreign"] as const)(
		"invalidates approved account-type lifecycle effects after new %s indexed usage",
		async (owner) => {
			const f = await fixture();
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.userId, { defaultAccountId: undefined });
			});
			await f.prepare({
				accountTypeId: f.typeId,
				expectedRevision: 1,
				isArchived: true,
				operation: "set_account_type_archived",
			});
			await f.decide();
			await f.t.run(async (ctx) => {
				await ctx.db.insert("accounts", {
					accountTypeId: f.typeId,
					createdAt: Date.now(),
					currentBalance: 0,
					isArchived: true,
					name: "New archived usage",
					startingBalance: 0,
					userId: owner === "owned" ? f.userId : f.foreignUserId,
				});
			});
			const before = await f.entities();
			expect(await f.commit()).toMatchObject({
				errorCode: "REVISION_CONFLICT",
				state: "failed",
			});
			expect(await f.entities()).toEqual(before);
		}
	);
	it.each(["balance", "profile", "default", "type", "expense", "affected_set"])(
		"invalidates approval on raw %s changes without MCP revision increments",
		async (change) => {
			const f = await fixture();
			const input: HighImpactCommand =
				change === "expense" || change === "affected_set"
					? {
							categoryId: f.categoryId,
							expectedRevision: 1,
							operation: "delete_category",
						}
					: f.reconcile();
			await f.prepare(input);
			const view = await f.view();
			await f.decide();
			await f.t.run(async (ctx) => {
				if (change === "balance") {
					await ctx.db.patch(f.accountId, { currentBalance: 0.8 });
				}
				if (change === "profile") {
					await ctx.db.patch(f.userId, { timezone: "UTC" });
				}
				if (change === "default") {
					await ctx.db.patch(f.userId, { defaultAccountId: f.otherAccountId });
				}
				if (change === "type") {
					await ctx.db.patch(f.typeId, { name: "Changed type" });
				}
				if (change === "expense") {
					await ctx.db.patch(f.expenseId, { spentOn: "Ordinary web edit" });
				}
				if (change === "affected_set") {
					await ctx.db.insert("expenses", {
						amount: 1,
						categoryId: f.categoryId,
						createdAt: Date.now(),
						cycleId: f.cycleId,
						date: "2026-01-01",
						userId: f.userId,
					});
				}
			});
			const before = await f.entities();
			await expect(f.view()).rejects.toThrow("REVISION_CONFLICT");
			expect((await f.commit()).errorCode).toBe("REVISION_CONFLICT");
			expect(await f.entities()).toEqual(before);
			expect((await f.decide("approve", opId(), view.snapshotHash)).state).toBe(
				"failed"
			);
		}
	);
	it("rejects a stale view hash durably before granting approval", async () => {
		const f = await fixture();
		await f.prepare(f.reconcile());
		expect((await f.decide("approve", opId(), "a".repeat(64))).errorCode).toBe(
			"REVISION_CONFLICT"
		);
		expect((await f.operation())?.approvedAt).toBeUndefined();
	});
	it("rechecks blocked cycle deletion including hidden category-only and mismatched references", async () => {
		const f = await fixture();
		await expect(
			f.prepare({
				cycleId: f.cycleId,
				expectedRevision: 1,
				operation: "delete_cycle",
			})
		).rejects.toThrow("RESOURCE_IN_USE");
		await f.t.run(
			async (ctx) =>
				await ctx.db.insert("expenses", {
					amount: 1,
					categoryId: f.emptyCategoryId,
					createdAt: Date.now(),
					date: "2026-01-01",
					userId: f.userId,
				})
		);
		await expect(
			f.prepare({
				cycleId: f.emptyCycleId,
				expectedRevision: 1,
				operation: "delete_cycle",
			})
		).rejects.toThrow("RESOURCE_IN_USE");
		expect(await f.operation()).toBeNull();
	});
	it("detects new cycle references and account-type use after approval", async () => {
		const f = await fixture();
		await f.prepare({
			cycleId: f.emptyCycleId,
			expectedRevision: 1,
			operation: "delete_cycle",
		});
		await f.decide();
		await f.t.run(
			async (ctx) =>
				await ctx.db.insert("expenses", {
					amount: 1,
					categoryId: f.emptyCategoryId,
					createdAt: Date.now(),
					cycleId: f.cycleId,
					date: "2026-01-01",
					userId: f.userId,
				})
		);
		expect((await f.commit()).errorCode).toBe("REVISION_CONFLICT");
	});
	it("uses the preference for deletion; refunds only the debit that exists", async () => {
		const f = await fixture();
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.ledgerId, { currencySnapshot: undefined })
		);
		expect(
			(
				await f.prepare({
					expectedRevision: 1,
					expenseId: f.expenseId,
					operation: "delete_expense",
				})
			).proposal.balances[0]
		).toMatchObject({ currency: "USD", delta: 0.3 });
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.expenseId, {
				accountId: undefined,
				currencySnapshot: undefined,
			});
			await ctx.db.delete(f.ledgerId);
		});
		expect(
			(
				await f.prepare(
					{
						expectedRevision: 1,
						expenseId: f.expenseId,
						operation: "delete_expense",
					},
					1
				)
			).proposal.balances
		).toEqual([]);
	});
	it("allows a known-unit unassigned expense only with no outstanding debit", async () => {
		const f = await fixture();
		await f.t.run(
			async (ctx) => await ctx.db.patch(f.expenseId, { accountId: undefined })
		);
		await expect(
			f.prepare({
				expectedRevision: 1,
				expenseId: f.expenseId,
				operation: "delete_expense",
			})
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
		await f.t.run(async (ctx) => await ctx.db.delete(f.ledgerId));
		const result = await f.approveCommit({
			expectedRevision: 1,
			expenseId: f.expenseId,
			operation: "delete_expense",
		});
		expect(result.result?.ledgerTransactionIds).toEqual([]);
	});
	it.each([
		"foreign_category",
		"foreign_tags",
		"duplicate_tags",
		"foreign_ledger",
		"bad_net",
	])("fails closed on %s before preparing", async (corruption) => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			if (corruption === "foreign_category") {
				await ctx.db.patch(f.categoryId, { userId: f.foreignUserId });
			}
			if (corruption === "foreign_tags") {
				await ctx.db.patch(f.expenseId, { tagIds: [f.foreignTagId] });
			}
			if (corruption === "duplicate_tags") {
				await ctx.db.patch(f.expenseId, { tagIds: [f.tagId, f.tagId] });
			}
			if (corruption === "foreign_ledger") {
				await ctx.db.patch(f.ledgerId, { userId: f.foreignUserId });
			}
			if (corruption === "bad_net") {
				await ctx.db.patch(f.ledgerId, { amount: -0.2 });
			}
		});
		await expect(
			f.prepare({
				expectedRevision: 1,
				expenseId: f.expenseId,
				operation: "delete_expense",
			})
		).rejects.toThrow();
		expect(await f.operation()).toBeNull();
	});
	it("rejects used account types including archived and corrupt foreign usage", async () => {
		const f = await fixture();
		await f.t.run(
			async (ctx) => await ctx.db.patch(f.accountId, { isArchived: true })
		);
		await expect(
			f.prepare({
				accountTypeId: f.typeId,
				expectedRevision: 1,
				operation: "delete_account_type",
			})
		).rejects.toThrow("RESOURCE_IN_USE");
		await f.t.run(
			async (ctx) =>
				await ctx.db.insert("accounts", {
					accountTypeId: f.unusedTypeId,
					createdAt: Date.now(),
					currentBalance: 1,
					name: "Private",
					startingBalance: 1,
					userId: f.foreignUserId,
				})
		);
		await expect(
			f.prepare({
				accountTypeId: f.unusedTypeId,
				expectedRevision: 1,
				operation: "delete_account_type",
			})
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
	});
	it("refuses a transfer that would lose cents from the source balance without saving anything", async () => {
		const f = await fixture();
		await f.t.run(({ db }) =>
			db.patch(f.accountId, { currentBalance: 90_000_000_000_000 })
		);
		const before = await f.entities();

		await expect(f.prepare(f.transfer(0.01))).rejects.toThrow(
			"MONEY_AMOUNT_UNSAFE"
		);
		expect(await f.operation()).toBeNull();
		expect(await f.entities()).toEqual(before);
	});
	it("ignores saved currencies but rejects new precision, inactive accounts and stale revisions", async () => {
		const f = await fixture();
		await expect(f.prepare(f.transfer(0.001))).rejects.toThrow(
			"MONEY_PRECISION_INVALID"
		);
		await f.t.run(
			async (ctx) => await ctx.db.patch(f.otherAccountId, { currency: "EUR" })
		);
		expect((await f.prepare(f.transfer())).proposal.balances).toMatchObject([
			{ currency: "USD" },
			{ currency: "USD" },
		]);
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.otherAccountId, { currency: undefined })
		);
		expect((await f.prepare(f.transfer(), 1)).proposal.balances).toMatchObject([
			{ currency: "USD" },
			{ currency: "USD" },
		]);
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.otherAccountId, {
					currency: "USD",
					isArchived: true,
				})
		);
		await expect(f.prepare(f.transfer())).rejects.toThrow("ACCOUNT_ARCHIVED");
		await expect(
			f.prepare({ ...f.reconcile(), expectedRevision: 2 } as HighImpactCommand)
		).rejects.toThrow("REVISION_CONFLICT");
	});
	it("freezes omitted dates using the saved IANA timezone rather than UTC/preferences currency", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(Date.UTC(2026, 0, 1, 20));
		const f = await fixture();
		const prepared = await f.prepare({
			accountId: f.accountId,
			actualBalance: -0.1,
			expectedRevision: 1,
			operation: "reconcile_account",
		});
		expect(prepared.proposal.date).toBe("2026-01-02");
		expect(prepared.proposal.balances[0].currency).toBe("USD");
		expect(prepared.proposal.warnings).toHaveLength(1);
		await f.decide();
		await f.commit();
	});
});

describe("complete dependency ranges and additional safety edges", () => {
	it("rejects another user's targets for all ten operations with no effect or persisted proposal", async () => {
		const f = await fixture();
		const foreign = await f.connect(allScopes, f.foreignUserId);
		const inputs: HighImpactCommand[] = [
			{
				expectedRevision: 1,
				expenseId: f.expenseId,
				operation: "delete_expense",
			},
			{
				cycleId: f.emptyCycleId,
				expectedRevision: 1,
				operation: "delete_cycle",
			},
			{
				categoryId: f.categoryId,
				expectedRevision: 1,
				operation: "delete_category",
			},
			{
				categoryTypeId: f.categoryTypeId,
				expectedRevision: 1,
				operation: "delete_category_type",
			},
			{ expectedRevision: 1, operation: "delete_tag", tagId: f.tagId },
			{
				accountTypeId: f.unusedTypeId,
				expectedRevision: 1,
				operation: "delete_account_type",
			},
			{
				accountId: f.accountId,
				expectedRevision: 1,
				isArchived: true,
				operation: "set_account_archived",
			},
			{
				accountTypeId: f.typeId,
				expectedRevision: 1,
				isArchived: true,
				operation: "set_account_type_archived",
			},
			f.reconcile(),
			f.transfer(),
		];
		const before = await f.entities();
		for (const input of inputs) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(
				f.t.query(highImpactRefs.preflight, { ...foreign.credential, input })
			).rejects.toThrow("RESOURCE_NOT_FOUND");
			await expect(
				f.t.mutation(highImpactRefs.prepare, {
					...foreign.credential,
					input,
					operationId: opId(),
				})
			).rejects.toThrow("RESOURCE_NOT_FOUND");
		}
		expect(await f.entities()).toEqual(before);
		expect(await f.operation()).toBeNull();
	});
	it("persists a decline as no-effect denial even if the viewed target subsequently changes", async () => {
		const f = await fixture();
		await f.prepare(f.reconcile());
		const view = await f.view();
		await f.t.run(
			async (ctx) => await ctx.db.patch(f.accountId, { currentBalance: 0.8 })
		);
		expect((await f.decide("deny", opId(), view.snapshotHash)).errorCode).toBe(
			"APPROVAL_DENIED"
		);
		expect((await f.operation())?.approvedAt).toBeUndefined();
	});
	it("turns a target deleted after approval into durable conflict before any new entity write", async () => {
		const f = await fixture();
		await f.prepare({
			expectedRevision: 1,
			operation: "delete_tag",
			tagId: f.tagId,
		});
		await f.decide();
		await f.t.run(async (ctx) => await ctx.db.delete(f.tagId));
		const before = await f.entities();
		expect((await f.commit()).errorCode).toBe("REVISION_CONFLICT");
		expect(await f.entities()).toEqual(before);
		expect((await f.operation())?.approvalUsedAt).toBeUndefined();
	});
	it.each([
		"delete_cycle",
		"delete_category",
		"delete_category_type",
		"delete_expense",
	] as const)(
		"rejects the full %s dependency range at 1001 before any effect",
		async (operation) => {
			const f = await fixture();
			await f.t.run(async (ctx) => {
				for (let index = 0; index < 1000; index += 1) {
					if (
						operation === "delete_cycle" ||
						operation === "delete_category_type"
					) {
						// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
						await ctx.db.insert("categories", {
							categoryTypeId:
								operation === "delete_category_type"
									? f.categoryTypeId
									: undefined,
							createdAt: Date.now(),
							cycleId:
								operation === "delete_cycle" ? f.emptyCycleId : f.cycleId,
							name: "Extra",
							order: index + 1,
							userId: f.userId,
						});
					} else if (operation === "delete_category") {
						await ctx.db.insert("expenses", {
							amount: 1,
							categoryId: f.categoryId,
							createdAt: Date.now(),
							cycleId: f.cycleId,
							date: "2026-01-01",
							userId: f.userId,
						});
					} else {
						await ctx.db.insert("account_transactions", {
							accountId: f.accountId,
							amount: 0,
							balanceAfter: 0.7,
							createdAt: Date.now(),
							currencySnapshot: "USD",
							date: "2026-01-01",
							expenseId: f.expenseId,
							type: "expense",
							userId: f.userId,
						});
					}
				}
			});
			const inputs = {
				delete_category: {
					categoryId: f.categoryId,
					expectedRevision: 1,
					operation: "delete_category",
				},
				delete_category_type: {
					categoryTypeId: f.categoryTypeId,
					expectedRevision: 1,
					operation: "delete_category_type",
				},
				delete_cycle: {
					cycleId: f.emptyCycleId,
					expectedRevision: 1,
					operation: "delete_cycle",
				},
				delete_expense: {
					expectedRevision: 1,
					expenseId: f.expenseId,
					operation: "delete_expense",
				},
			} as const;
			await expect(f.prepare(inputs[operation])).rejects.toThrow(
				"RESOURCE_LIMIT_EXCEEDED"
			);
			expect(await f.operation()).toBeNull();
		}
	);
	it.each([
		"category_expense",
		"type_category",
		"category_cycle",
		"category_type",
		"account_type",
		"default_account",
	])(
		"blocks corrupt foreign %s joins without exposing foreign data",
		async (join) => {
			const f = await fixture();
			await f.t.run(async (ctx) => {
				if (join === "category_expense") {
					await ctx.db.patch(f.expenseId, { userId: f.foreignUserId });
				}
				if (join === "type_category") {
					await ctx.db.patch(f.categoryId, { userId: f.foreignUserId });
				}
				if (join === "category_cycle") {
					await ctx.db.patch(f.cycleId, { userId: f.foreignUserId });
				}
				if (join === "category_type") {
					await ctx.db.patch(f.categoryTypeId, { userId: f.foreignUserId });
				}
				if (join === "account_type") {
					await ctx.db.patch(f.typeId, { userId: f.foreignUserId });
				}
				if (join === "default_account") {
					await ctx.db.patch(f.accountId, { userId: f.foreignUserId });
				}
			});
			let input: HighImpactCommand = {
				categoryId: f.categoryId,
				expectedRevision: 1,
				operation: "delete_category",
			};
			if (join === "type_category") {
				input = {
					categoryTypeId: f.categoryTypeId,
					expectedRevision: 1,
					operation: "delete_category_type",
				};
			}
			if (join === "account_type") {
				input = f.reconcile();
			}
			if (join === "default_account") {
				input = {
					accountTypeId: f.typeId,
					expectedRevision: 1,
					isArchived: true,
					operation: "set_account_type_archived",
				};
			}
			const before = await f.entities();
			await expect(f.prepare(input)).rejects.toThrow();
			expect(await f.entities()).toEqual(before);
			expect(await f.operation()).toBeNull();
		}
	);
	it("permits complete category-only uncategorization, retaining absent cycle and money metadata", async () => {
		const f = await fixture();
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.expenseId, {
					currencySnapshot: undefined,
					cycleId: undefined,
				})
		);
		const before = await f.entities();
		await f.approveCommit({
			categoryId: f.categoryId,
			expectedRevision: 1,
			operation: "delete_category",
		});
		const after = await f.entities();
		expect(after.expenses[0]).toMatchObject({
			amount: 0.3,
			revision: 2,
			tagIds: [f.tagId, f.otherTagId],
		});
		expect(after.expenses[0].cycleId).toBeUndefined();
		expect(after.expenses[0].categoryId).toBeUndefined();
		expect(after.ledger).toEqual(before.ledger);
	});
	it("revalidates archived-account evidence outside the original account without treating an obsolete saved unit as a change", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			for (const amount of [-0.3, 0.3]) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("account_transactions", {
					accountId: f.otherAccountId,
					amount,
					balanceAfter: 5,
					createdAt: Date.now(),
					currencySnapshot: "USD",
					date: "2026-01-01",
					expenseId: f.expenseId,
					type: "expense",
					userId: f.userId,
				});
			}
			await ctx.db.patch(f.otherAccountId, { isArchived: true });
		});
		const prepared = await f.prepare({
			expectedRevision: 1,
			expenseId: f.expenseId,
			operation: "delete_expense",
		});
		expect(prepared.proposal.counts.ledgerEvidenceRows).toBe(3);
		await f.decide();
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.otherAccountId, { currency: undefined })
		);
		expect((await f.commit()).state).toBe("committed");
	});
	it("rejects active-account reactivation into an archived type and never infers a new default", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.accountId, { isArchived: true });
			await ctx.db.patch(f.typeId, { isArchived: true });
		});
		await expect(
			f.prepare({
				accountId: f.accountId,
				expectedRevision: 1,
				isArchived: false,
				operation: "set_account_archived",
			})
		).rejects.toThrow("ACCOUNT_ARCHIVED");
	});
	it("expires an approved operation durably instead of extending approval through another browser decision", async () => {
		const f = await fixture();
		await f.prepare(f.reconcile());
		const view = await f.view();
		await f.decide();
		const before = await f.entities();
		const approved = await f.operation();
		vi.spyOn(Date, "now").mockReturnValue(
			(approved?.approvedAt ?? 0) + HIGH_IMPACT_APPROVAL_MS + 1
		);
		expect(
			(await f.decide("approve", opId(), view.snapshotHash)).errorCode
		).toBe("APPROVAL_EXPIRED");
		expect(await f.entities()).toEqual(before);
	});
	it("caps approval at preparation expiry and allows new admission after preparation expires", async () => {
		const f = await fixture();
		const prepared = await f.prepare(f.reconcile());
		vi.spyOn(Date, "now").mockReturnValue(prepared.preparedExpiresAt - 100);
		await f.decide();
		expect((await f.operation())?.approvalExpiresAt).toBe(
			prepared.preparedExpiresAt
		);
		vi.spyOn(Date, "now").mockReturnValue(prepared.preparedExpiresAt + 1);
		expect((await f.commit()).errorCode).toBe("OPERATION_EXPIRED");
		expect((await f.prepare(f.reconcile(), 1)).state).toBe("prepared");
	});
	it("reads terminal outcomes after original revocation but cannot approve on that connection", async () => {
		const f = await fixture();
		const committed = await f.approveCommit(f.reconcile());
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.connectionId, { revokedAt: Date.now() })
		);
		const reconnected = await f.connect([READ_SCOPE]);
		expect(
			await f.t.query(highImpactRefs.receipt, {
				...reconnected.credential,
				operationId: opId(),
			})
		).toEqual(committed);
		await expect(f.view()).rejects.toThrow();
	});
	it("performs preflight without reserving an operation, audit or approval and keeps helpers unregistered", async () => {
		const f = await fixture();
		const before = await f.entities();
		await f.t.query(highImpactRefs.preflight, {
			...f.credential,
			input: f.reconcile(),
		});
		expect(await f.operation()).toBeNull();
		expect(await f.entities()).toEqual(before);
		expect(
			await f.t.run(async (ctx) => await ctx.db.query("mcp_audit").collect())
		).toEqual([]);
		expect("isMutation" in highImpactApprovalDecision).toBe(false);
		expect("isQuery" in highImpactApprovalView).toBe(false);
	});
});

describe("budgets, atomicity and recovery", () => {
	it("rolls back approval consumption, entity effects, receipt and audit on unexpected storage failure; same ID remains usable", async () => {
		const f = await fixture();
		const input = f.transfer();
		await f.prepare(input);
		await f.decide();
		const before = await f.entities();
		const operation = await f.operation();
		await expect(
			f.t.run(async (ctx) => {
				const user = await ctx.db.get(f.userId);
				if (!(user && operation)) {
					throw new Error("Missing fixture");
				}
				const resolved = await resolveHighImpact(
					ctx,
					user,
					input,
					operation.createdAt
				);
				await ctx.db.patch(operation._id, { approvalUsedAt: Date.now() });
				const result = await applyHighImpact(
					ctx,
					user,
					input,
					resolved,
					Date.now()
				);
				await ctx.db.patch(operation._id, {
					committedAt: Date.now(),
					result,
					state: "committed",
				});
				await ctx.db.insert("mcp_audit", {
					connectionId: f.connectionId,
					createdAt: Date.now(),
					operation: "high_impact",
					operationId: opId(),
					outcome: "committed",
					source: "mcp",
					userId: f.userId,
				});
				throw new Error("injected storage fault");
			})
		).rejects.toThrow("injected storage fault");
		expect(await f.entities()).toEqual(before);
		expect(await f.operation()).toEqual(operation);
		expect((await f.commit()).state).toBe("committed");
	});
	it("caps active preparations at 20 before new operation persistence", async () => {
		const f = await fixture();
		for (let index = 0; index < 20; index += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
			await f.prepare(f.reconcile(), index);
		}
		await expect(
			f.t.query(highImpactRefs.preflight, {
				...f.credential,
				input: f.reconcile(),
			})
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await expect(f.prepare(f.reconcile(), 20)).rejects.toThrow(
			"RESOURCE_LIMIT_EXCEEDED"
		);
		const records = await f.t.run(
			async (ctx) => await ctx.db.query("mcp_high_impact_operations").collect()
		);
		expect(records).toHaveLength(20);
	});
	it("fails full user tag-history scans closed at 1001 and never silently edits a prefix", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			for (let index = 0; index < 1000; index += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("expenses", {
					amount: 1,
					createdAt: Date.now(),
					date: "2026-01-01",
					userId: f.userId,
				});
			}
		});
		await expect(
			f.prepare({
				expectedRevision: 1,
				operation: "delete_tag",
				tagId: f.tagId,
			})
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		expect(await f.operation()).toBeNull();
	});
	it("rejects oversized exact cycle impact before mint/effects and validates worst-case terminal budget", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			for (let index = 0; index < 100; index += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("categories", {
					createdAt: Date.now(),
					cycleId: f.emptyCycleId,
					name: `${"\u0000".repeat(199)}x`,
					order: index + 1,
					userId: f.userId,
				});
			}
		});
		await expect(
			f.t.query(highImpactRefs.preflight, {
				...f.credential,
				input: {
					cycleId: f.emptyCycleId,
					expectedRevision: 1,
					operation: "delete_cycle",
				},
			})
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		const prepared = await f.prepare(f.reconcile());
		expect(() =>
			assertHighImpactBudget(prepared.proposal, Date.now())
		).not.toThrow();
		expect(highImpactJsonBytes(prepared)).toBeLessThan(
			MAX_HIGH_IMPACT_RECEIPT_BYTES
		);
	});
	it("recovers terminal metadata independently from an obsolete proposal using canonical IDs and safe enums", async () => {
		const f = await fixture();
		const committed = await f.approveCommit(f.reconcile());
		const invalid = { ...committed, proposal: { old: true } };
		expect(highImpactReceiptSchema.safeParse(invalid).success).toBe(false);
		const compact = recoverHighImpactReceipt(invalid);
		expect(compact).toEqual(compactHighImpactReceipt(invalid));
		expect(highImpactStatusReceiptSchema.safeParse(compact).success).toBe(true);
		expect(() =>
			compactHighImpactReceipt({ ...invalid, operationId: "é".repeat(43) })
		).toThrow();
		expect(() =>
			compactHighImpactReceipt({ ...invalid, operation: "forged" })
		).toThrow();
		expect(
			highImpactBatchInputSchema.safeParse({ operationIds: [opId(), opId()] })
				.success
		).toBe(false);
		expect(
			highImpactBatchInputSchema.safeParse({ operationIds: [] }).success
		).toBe(false);
		expect(
			highImpactBatchInputSchema.safeParse({
				operationIds: Array.from({ length: 11 }, (_, index) => opId(index)),
			}).success
		).toBe(false);
		expect(
			highImpactBatchResultSchema.safeParse({
				results: [{ errorCode: null, operationId: opId(), state: "committed" }],
			}).success
		).toBe(true);
		expect(highImpactOperationIdSchema.safeParse(opId()).success).toBe(true);
	});
	it("detects copied/tampered DB preparation stamps rather than trusting caller-visible hashes", async () => {
		const f = await fixture();
		await f.prepare(f.reconcile());
		const operation = await f.operation();
		if (!operation) {
			throw new Error("Missing operation");
		}
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(operation._id, { input: f.reconcile(10) })
		);
		expect((await f.commit()).errorCode).toBe("REVISION_CONFLICT");
		expect((await f.operation())?.approvedAt).toBeUndefined();
	});
	it("rejects max-safe revisions and unreadable names before approval or effects", async () => {
		const f = await fixture();
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.accountId, { revision: Number.MAX_SAFE_INTEGER })
		);
		await expect(
			f.prepare({
				accountId: f.accountId,
				expectedRevision: Number.MAX_SAFE_INTEGER,
				isArchived: true,
				operation: "set_account_archived",
			})
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await f.t.run(async (ctx) => await ctx.db.patch(f.tagId, { name: " " }));
		await expect(
			f.prepare({
				expectedRevision: 1,
				operation: "delete_tag",
				tagId: f.tagId,
			})
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
	});
});
