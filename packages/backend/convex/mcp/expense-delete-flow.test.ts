import { makeFunctionReference } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";
import {
	HIGH_IMPACT_SCOPE,
	type McpScope,
	READ_SCOPE,
	WRITE_SCOPE,
} from "./config";
import { OPERATION_RETENTION_MS } from "./foundation";
import { highImpactRefs } from "./highImpact";
import {
	type HighImpactCommand,
	highImpactApprovalViewSchema,
} from "./highImpactContracts";
import { legacyPermissions } from "./permissionContracts";

// Fictional records only. Signed-claim-shaped identities exercise the guarded
// browser adapter, not deployed Clerk verification or actual host acceptance.
const RESOURCE = "https://test-mcp.convex.site/mcp";
const opId = (serial = 0) => serial.toString().padStart(43, "a");
const allScopes: McpScope[] = [READ_SCOPE, WRITE_SCOPE, HIGH_IMPACT_SCOPE];
const getDeletionApproval = makeFunctionReference<
	"mutation",
	{ operationId: string },
	unknown
>("mcp/highImpactApproval:get");
const approveDeletion = makeFunctionReference<
	"mutation",
	{ operationId: string; snapshotHash: string },
	{ accepted: boolean }
>("mcp/highImpactApproval:approve");
const lunchFixture = async () => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://clerk.test");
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
	const t = convexTest(schema, modules);
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "owner",
			createdAt: Date.now(),
			currency: "INR",
			email: "owner@example.test",
			timezone: "Asia/Kolkata",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "f039-fixture",
			createdAt: Date.now(),
			name: "Synthetic host",
			redirectUris: ["https://client.test/callback"],
		});
		const connectionId = await ctx.db.insert("mcp_connections", {
			clientId,
			createdAt: Date.now(),
			expiresAt: Date.now() + OPERATION_RETENTION_MS,
			rateCount: 0,
			rateWindowStart: Date.now(),
			resource: RESOURCE,
			scopes: allScopes,
			userId,
		});
		await ctx.db.insert("mcp_oauth_tokens", {
			connectionId,
			expiresAt: Date.now() + OPERATION_RETENTION_MS,
			kind: "access",
			scopes: allScopes,
			tokenHash: "b".repeat(64),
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
			currency: "INR",
			currentBalance: 650,
			name: "Cash",
			startingBalance: 1000,
			userId,
		});
		const otherAccountId = await ctx.db.insert("accounts", {
			accountTypeId: typeId,
			createdAt: Date.now(),
			currency: "INR",
			currentBalance: 5000,
			name: "Savings",
			startingBalance: 5000,
			userId,
		});
		await ctx.db.patch(userId, { defaultAccountId: accountId });
		const cycleId = await ctx.db.insert("expense_cycles", {
			createdAt: Date.now(),
			endDate: "2026-02-01",
			name: "January",
			startDate: "2026-01-01",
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
			name: "Personal",
			userId,
		});
		const expenseId = await ctx.db.insert("expenses", {
			accountId,
			amount: 350,
			categoryId,
			createdAt: Date.now(),
			currencySnapshot: "INR",
			cycleId,
			date: "2026-01-10",
			normalizedSpentOn: "lunch",
			spentOn: "Lunch",
			tagIds: [tagId],
			userId,
		});
		const ledgerId = await ctx.db.insert("account_transactions", {
			accountId,
			amount: -350,
			balanceAfter: 650,
			createdAt: Date.now(),
			currencySnapshot: "INR",
			date: "2026-01-10",
			expenseId,
			note: "Lunch",
			source: "web",
			type: "expense",
			userId,
		});
		return {
			accountId,
			connectionId,
			expenseId,
			ledgerId,
			otherAccountId,
			typeId,
			userId,
		};
	});
	const credential = { resource: RESOURCE, tokenHash: "b".repeat(64) };
	const web = t.withIdentity({
		azp: "https://spendly.test",
		issuer: "https://clerk.test",
		subject: "owner",
	});
	const input = (expectedRevision = 1): HighImpactCommand => ({
		expectedRevision,
		expenseId: ids.expenseId,
		operation: "delete_expense",
	});
	const prepare = async (command: HighImpactCommand, serial = 0) =>
		await t.mutation(highImpactRefs.prepare, {
			...credential,
			input: command,
			operationId: opId(serial),
		});
	const commit = async (operationId = opId()) =>
		await t.mutation(highImpactRefs.commit, { ...credential, operationId });
	const receipt = async (operationId = opId()) =>
		await t.query(highImpactRefs.receipt, { ...credential, operationId });
	const approve = async (serial = 0) => {
		const view = highImpactApprovalViewSchema.parse(
			await web.mutation(getDeletionApproval, { operationId: opId(serial) })
		);
		return await web.mutation(approveDeletion, {
			operationId: opId(serial),
			snapshotHash: view.snapshotHash,
		});
	};
	const entities = async () =>
		await t.run(async (ctx) => ({
			accounts: await ctx.db.query("accounts").collect(),
			accountTypes: await ctx.db.query("account_types").collect(),
			categories: await ctx.db.query("categories").collect(),
			cycles: await ctx.db.query("expense_cycles").collect(),
			expenses: await ctx.db.query("expenses").collect(),
			ledger: await ctx.db.query("account_transactions").collect(),
			tags: await ctx.db.query("tags").collect(),
			transfers: await ctx.db.query("account_transfers").collect(),
			users: await ctx.db.query("users").collect(),
		}));
	const records = async () =>
		await t.run(async (ctx) => ({
			audits: await ctx.db.query("mcp_audit").collect(),
			operations: await ctx.db.query("mcp_high_impact_operations").collect(),
		}));
	return {
		t,
		...ids,
		approve,
		commit,
		credential,
		entities,
		input,
		prepare,
		receipt,
		records,
		web,
	};
};
afterEach(() => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
});

describe("F039 exact lunch deletion under the saved owner policy", () => {
	it("refunds the verified ledger date when an older expense date edit did not move the debit", async () => {
		const f = await lunchFixture();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.expenseId, { date: "2026-01-12", revision: 2 });
		});
		const before = await f.entities();
		const prepared = await f.prepare(f.input(2));
		expect(prepared.proposal.expense?.date).toBe("2026-01-12");
		expect(prepared.proposal.balances).toMatchObject([
			{ delta: 350, ledgerEntries: [{ amount: 350, date: "2026-01-10" }] },
		]);
		await f.approve();
		const receipt = await f.commit(prepared.operationId);
		expect(receipt).toMatchObject({ state: "committed" });
		const after = await f.entities();
		expect(after.ledger.slice(0, before.ledger.length)).toEqual(before.ledger);
		expect(after.ledger.slice(before.ledger.length)).toMatchObject([
			{
				amount: 350,
				balanceAfter: 1000,
				date: "2026-01-10",
				expenseId: f.expenseId,
			},
		]);
		expect(await f.commit(prepared.operationId)).toEqual(receipt);
		expect(await f.entities()).toEqual(after);
	});
	it.each([
		["allow", false],
		["review", true],
	] as const)(
		"previews and commits one 350 INR refund with %s deletion-only permission (archived account/type: %s)",
		async (mode, archived) => {
			const f = await lunchFixture();
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.connectionId, {
					permissions: {
						...legacyPermissions(allScopes),
						balances: "blocked",
						createRecords: false,
						deleteRecords: mode,
						editRecords: false,
					},
				});
				if (archived) {
					await ctx.db.patch(f.accountId, { isArchived: true });
					await ctx.db.patch(f.typeId, { isArchived: true });
				}
			});
			const before = await f.entities();
			const preflight = await f.t.query(highImpactRefs.preflight, {
				...f.credential,
				input: f.input(),
			});
			expect(await f.records()).toEqual({ audits: [], operations: [] });
			expect(await f.entities()).toEqual(before);
			const prepared = await f.prepare(f.input());
			expect(prepared.approvalMode).toBe(mode);
			expect(prepared.proposal).toEqual(preflight.proposal);
			expect(prepared.proposal).toMatchObject({
				archive: null,
				balances: [
					{
						accountId: f.accountId,
						after: 1000,
						before: 650,
						currency: "INR",
						delta: 350,
						expectedRevision: 1,
						resultingRevision: 2,
					},
				],
				counts: { affectedExpenses: 1, ledgerEvidenceRows: 1 },
				date: "2026-01-10",
				defaultAccount: { after: null, before: null, cleared: false },
				expense: {
					amount: 350,
					currency: "INR",
					date: "2026-01-10",
					expenseId: f.expenseId,
					note: "Lunch",
				},
			});
			expect(prepared.proposal.targets).toEqual(
				expect.arrayContaining([
					{
						id: f.expenseId,
						kind: "expense",
						name: "Expense on 2026-01-10",
						revision: 1,
					},
					{ id: f.accountId, kind: "account", name: "Cash", revision: 1 },
					{
						id: f.typeId,
						kind: "account_type",
						name: " Liability ",
						revision: 1,
					},
				])
			);
			expect(await f.entities()).toEqual(before);
			if (mode === "review") {
				expect(await f.commit()).toMatchObject({
					errorCode: "APPROVAL_REQUIRED",
					state: "prepared",
				});
				expect(await f.entities()).toEqual(before);
				expect(await f.approve()).toEqual({ accepted: true });
				expect(await f.entities()).toEqual(before);
			}
			const saved = await f.commit();
			expect(saved).toMatchObject({
				result: {
					affectedExpenses: 1,
					changed: true,
					source: "mcp",
					transferId: null,
				},
				state: "committed",
			});
			expect(saved.result?.ledgerTransactionIds).toHaveLength(1);
			const after = await f.entities();
			expect(after.expenses).toEqual([]);
			expect(after.ledger).toHaveLength(2);
			expect(after.ledger[0]).toEqual(before.ledger[0]);
			expect(after.ledger[1]).toMatchObject({
				_id: saved.result?.ledgerTransactionIds[0],
				accountId: f.accountId,
				amount: 350,
				balanceAfter: 1000,
				currencySnapshot: "INR",
				date: "2026-01-10",
				expenseId: f.expenseId,
				source: "mcp",
				type: "expense",
				userId: f.userId,
			});
			expect(
				after.accounts.find((row) => row._id === f.accountId)
			).toMatchObject({
				currency: "INR",
				currentBalance: 1000,
				revision: 2,
			});
			expect(
				after.accounts.find((row) => row._id === f.accountId)?.isArchived
			).toBe(archived ? true : undefined);
			expect(
				after.accounts.find((row) => row._id === f.otherAccountId)
			).toEqual(before.accounts[1]);
			expect(after.users).toEqual(before.users);
			expect(after.accountTypes).toEqual(before.accountTypes);
			expect(after.categories).toEqual(before.categories);
			expect(after.cycles).toEqual(before.cycles);
			expect(after.tags).toEqual(before.tags);
			expect(after.transfers).toEqual([]);
			// Lost-response recovery must use the SAME ID, even though its target is gone.
			expect(await f.receipt()).toEqual(saved);
			expect(await f.commit()).toEqual(saved);
			expect(await f.commit()).toEqual(saved);
			expect(await f.entities()).toEqual(after);
			expect((await f.records()).audits.map((row) => row.outcome)).toEqual([
				"prepared",
				"committed",
			]);
		}
	);

	it("ordinary create/edit permission cannot override blocked deletion", async () => {
		const f = await lunchFixture();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.connectionId, {
				permissions: {
					...legacyPermissions(allScopes),
					deleteRecords: "blocked",
				},
			});
		});
		const before = await f.entities();
		await expect(f.prepare(f.input())).rejects.toThrow(
			"HIGH_IMPACT_PERMISSION_REQUIRED"
		);
		expect(await f.entities()).toEqual(before);
		expect(await f.records()).toEqual({ audits: [], operations: [] });
	});
});

describe("F039 native Web/CLI changes and retained debit evidence", () => {
	it.each([
		["web", "note"],
		["web", "amount"],
		["cli", "note"],
		["cli", "amount"],
	])(
		"invalidates approved deletion after a real %s %s edit and refunds only the fresh exact amount",
		async (surface, field) => {
			const f = await lunchFixture();
			await f.prepare(f.input());
			expect(await f.approve()).toEqual({ accepted: true });
			const patch =
				field === "note" ? { spentOn: "Corrected lunch" } : { amount: 325 };
			if (surface === "web") {
				await f.web.mutation(api.expenses.update, {
					...patch,
					id: f.expenseId,
				});
			} else {
				await f.web.mutation(api.cli.v1.expenses.update, {
					...patch,
					expectedRevision: 1,
					expenseId: f.expenseId,
					idempotencyKey: "f039-edit",
				});
			}
			const native = await f.entities();
			expect(native.expenses[0]).toMatchObject({
				currencySnapshot: "INR",
				revision: 2,
			});
			expect(await f.commit()).toMatchObject({
				errorCode: "REVISION_CONFLICT",
				state: "failed",
			});
			expect(await f.entities()).toEqual(native);
			expect(await f.commit()).toMatchObject({
				errorCode: "REVISION_CONFLICT",
				state: "failed",
			});
			const fresh = await f.prepare(f.input(2), 1);
			expect(fresh.proposal.balances).toMatchObject([
				{
					after: 1000,
					before: field === "note" ? 650 : 675,
					currency: "INR",
					delta: field === "note" ? 350 : 325,
				},
			]);
			expect(await f.approve(1)).toEqual({ accepted: true });
			expect(await f.commit(opId(1))).toMatchObject({ state: "committed" });
			const after = await f.entities();
			expect(after.expenses).toEqual([]);
			expect(after.ledger.slice(0, native.ledger.length)).toEqual(
				native.ledger
			);
			expect(after.ledger.map((row) => row.amount)).toEqual(
				field === "note" ? [-350, 350] : [-350, 25, 325]
			);
			expect(
				after.accounts.find((row) => row._id === f.accountId)
			).toMatchObject({ currency: "INR", currentBalance: 1000 });
			expect(after.users).toEqual(native.users);
		}
	);

	it.each(["web", "cli"])(
		"deletes a lunch detached by %s without inventing another refund or using the default",
		async (surface) => {
			const f = await lunchFixture();
			if (surface === "web") {
				await f.web.mutation(api.expenses.update, {
					accountId: null,
					id: f.expenseId,
				});
			} else {
				await f.web.mutation(api.cli.v1.expenses.update, {
					accountId: null,
					expectedRevision: 1,
					expenseId: f.expenseId,
					idempotencyKey: "f039-detach",
				});
			}
			const detached = await f.entities();
			expect(detached.expenses[0].accountId).toBeUndefined();
			expect(detached.ledger.map((row) => row.amount)).toEqual([-350, 350]);
			const prepared = await f.prepare(f.input(2));
			expect(prepared.proposal.balances).toEqual([]);
			expect(prepared.proposal.counts.ledgerEvidenceRows).toBe(2);
			expect(await f.approve()).toEqual({ accepted: true });
			expect(await f.commit()).toMatchObject({
				result: { ledgerTransactionIds: [] },
				state: "committed",
			});
			const after = await f.entities();
			expect(after).toEqual({ ...detached, expenses: [] });
		}
	);

	it.each(["web", "cli"])(
		"expires after a native %s edit and currency change; a fresh refund works",
		async (surface) => {
			const f = await lunchFixture();
			await f.prepare(f.input());
			expect(await f.approve()).toEqual({ accepted: true });
			await f.web.mutation(api.users.updateCurrency, { currency: "USD" });
			if (surface === "web") {
				await f.web.mutation(api.expenses.update, {
					amount: 325,
					id: f.expenseId,
				});
			} else {
				await f.web.mutation(api.cli.v1.expenses.update, {
					amount: 325,
					expectedRevision: 1,
					expenseId: f.expenseId,
					idempotencyKey: "f039-new-preference",
				});
			}
			const native = await f.entities();
			expect(native.expenses[0].currencySnapshot).toBe("USD");
			expect(
				native.accounts.find((row) => row._id === f.accountId)?.currency
			).toBe("INR");
			expect(native.ledger.map((row) => row.currencySnapshot)).toEqual([
				"INR",
				"USD",
			]);
			expect(await f.commit()).toMatchObject({
				errorCode: "PREFERRED_CURRENCY_CHANGED",
				state: "failed",
			});
			const fresh = await f.prepare(f.input(2), 1);
			expect(fresh.proposal.balances).toMatchObject([
				{ after: 1000, currency: "USD", delta: 325 },
			]);
			expect(await f.entities()).toEqual(native);
			expect(await f.approve(1)).toEqual({ accepted: true });
			expect(await f.commit(opId(1))).toMatchObject({ state: "committed" });
			const after = await f.entities();
			expect(after.expenses).toEqual([]);
			expect(after.ledger).toEqual([
				...native.ledger,
				expect.objectContaining({ amount: 325, currencySnapshot: "USD" }),
			]);
		}
	);

	it.each(["web", "cli"])(
		"reports conflict after %s already deleted the target and never refunds twice",
		async (surface) => {
			const f = await lunchFixture();
			await f.prepare(f.input());
			expect(await f.approve()).toEqual({ accepted: true });
			if (surface === "web") {
				await f.web.mutation(api.expenses.remove, { id: f.expenseId });
			} else {
				const preview = await f.web.mutation(
					api.cli.v1.expenses.previewDelete,
					{ expenseId: f.expenseId }
				);
				await f.web.mutation(api.cli.v1.expenses.remove, {
					confirmationToken: preview.confirmationToken,
					expectedRevision: preview.revision,
					expenseId: f.expenseId,
					idempotencyKey: "f039-native-delete",
				});
			}
			const native = await f.entities();
			expect(native.expenses).toEqual([]);
			expect(native.ledger.map((row) => row.amount)).toEqual([-350, 350]);
			expect(await f.commit()).toMatchObject({
				errorCode: "REVISION_CONFLICT",
				state: "failed",
			});
			expect(await f.commit()).toMatchObject({
				errorCode: "REVISION_CONFLICT",
				state: "failed",
			});
			await expect(f.prepare(f.input(), 1)).rejects.toThrow(
				"RESOURCE_NOT_FOUND"
			);
			expect(await f.entities()).toEqual(native);
		}
	);
});

describe("F039 financial rejection and transaction rollback", () => {
	it.each([
		["expense_unknown", null],
		["account_unknown", null],
		["ledger_mismatch", null],
		["expense_precision", "DATA_INTEGRITY_ERROR"],
		["account_precision", null],
		["ledger_precision", "DATA_INTEGRITY_ERROR"],
	])(
		"reviews %s using the preference and requires an exact original debit",
		async (change, code) => {
			const f = await lunchFixture();
			await f.t.run(async (ctx) => {
				switch (change) {
					case "expense_unknown":
						await ctx.db.patch(f.expenseId, { currencySnapshot: undefined });
						break;
					case "account_unknown":
						await ctx.db.patch(f.accountId, { currency: undefined });
						break;
					case "ledger_mismatch":
						await ctx.db.patch(f.ledgerId, { currencySnapshot: "USD" });
						break;
					case "expense_precision":
						await ctx.db.patch(f.expenseId, { amount: 350.001 });
						break;
					case "account_precision":
						await ctx.db.patch(f.accountId, { currentBalance: 650.001 });
						break;
					case "ledger_precision":
						await ctx.db.patch(f.ledgerId, { amount: -350.001 });
						break;
					default:
						throw new Error("Unexpected fixture change");
				}
			});
			const before = await f.entities();
			if (code) {
				await expect(f.prepare(f.input())).rejects.toThrow(code);
				expect(await f.records()).toEqual({ audits: [], operations: [] });
			} else {
				const prepared = await f.prepare(f.input());
				expect(prepared.proposal.balances[0]).toMatchObject({
					currency: "INR",
					delta: 350,
				});
			}
			expect(await f.entities()).toEqual(before);
		}
	);

	it("rolls back an actual commit failure after deletion/refund, then reuses the same approved ID once", async () => {
		const f = await lunchFixture();
		await f.prepare(f.input());
		expect(await f.approve()).toEqual({ accepted: true });
		const before = await f.entities();
		const records = await f.records();
		const effects = await import("./highImpactEffectHelpers");
		const apply = effects.applyHighImpact;
		const fault = vi
			.spyOn(effects, "applyHighImpact")
			.mockImplementationOnce(async (...args) => {
				await apply(...args);
				throw new Error("injected post-deletion storage failure");
			});
		try {
			await expect(f.commit()).rejects.toThrow(
				"injected post-deletion storage failure"
			);
			expect(fault).toHaveBeenCalledOnce();
		} finally {
			fault.mockRestore();
		}
		expect(await f.entities()).toEqual(before);
		expect(await f.records()).toEqual(records);
		const saved = await f.commit();
		expect(saved).toMatchObject({ state: "committed" });
		expect(saved.result?.ledgerTransactionIds).toHaveLength(1);
		const after = await f.entities();
		expect(after.expenses).toEqual([]);
		expect(after.ledger.map((row) => row.amount)).toEqual([-350, 350]);
		expect(await f.receipt()).toEqual(saved);
		expect(await f.commit()).toEqual(saved);
		expect(await f.entities()).toEqual(after);
	});
});
