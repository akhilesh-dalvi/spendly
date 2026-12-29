import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";
import { type McpScope, READ_SCOPE, WRITE_SCOPE } from "./config";
import {
	type ExpenseEditInput,
	expenseEditBatchResultSchema,
	expenseEditReceiptSchema,
	expenseEditStatusReceiptSchema,
} from "./expenseEditContracts";
import { expenseEditRefs } from "./expenseEdits";
import { expenseDetailSchema } from "./expenseReadContracts";
import { expenseWriteRefs } from "./expenseWrites";
import { OPERATION_RETENTION_MS } from "./foundation";
import { sha256 } from "./oauth";
import { legacyPermissions } from "./permissionContracts";

// Fictional in-memory records; local SDK/HTTP is not actual-host acceptance.
const RESOURCE = "https://some.convex.site/mcp";
const operationId = (index = 0) => index.toString().padStart(43, "e");
const fixture = async () => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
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
	const t = convexTest(schema, modules);
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "edit-flow-owner",
			createdAt: Date.now(),
			currency: "INR",
			email: "owner@example.test",
			timezone: "Asia/Kolkata",
		});
		const foreignUserId = await ctx.db.insert("users", {
			clerkId: "edit-flow-other",
			createdAt: Date.now(),
			email: "other@example.test",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "edit-flow",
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
			currency: "INR",
			currentBalance: 650,
			name: "Cash",
			startingBalance: 1000,
			userId,
		});
		const otherAccountId = await ctx.db.insert("accounts", {
			accountTypeId,
			createdAt: Date.now(),
			currency: "INR",
			currentBalance: 5000,
			name: "Savings",
			startingBalance: 5000,
			userId,
		});
		await ctx.db.patch(userId, { defaultAccountId: otherAccountId });
		const cycleId = await ctx.db.insert("expense_cycles", {
			createdAt: Date.now(),
			endDate: "2026-04-01",
			name: "March",
			startDate: "2026-03-01",
			userId,
		});
		const nextCycleId = await ctx.db.insert("expense_cycles", {
			createdAt: Date.now(),
			endDate: "2026-05-01",
			name: "April",
			startDate: "2026-04-01",
			userId,
		});
		const categoryId = await ctx.db.insert("categories", {
			createdAt: Date.now(),
			cycleId,
			name: "Food",
			order: 0,
			userId,
		});
		const nextCategoryId = await ctx.db.insert("categories", {
			createdAt: Date.now(),
			cycleId: nextCycleId,
			name: "Team meals",
			order: 0,
			userId,
		});
		const tagId = await ctx.db.insert("tags", {
			createdAt: Date.now(),
			name: "Personal",
			userId,
		});
		const otherTagId = await ctx.db.insert("tags", {
			createdAt: Date.now(),
			name: "Work",
			userId,
		});
		const expenseId = await ctx.db.insert("expenses", {
			accountId,
			amount: 350,
			categoryId,
			createdAt: Date.now(),
			createdSource: "web",
			currencySnapshot: "INR",
			cycleId,
			date: "2026-03-15",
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
			date: "2026-03-15",
			expenseId,
			note: "Lunch",
			source: "web",
			type: "expense",
			userId,
		});
		return {
			accountId,
			categoryId,
			clientId,
			cycleId,
			expenseId,
			foreignUserId,
			ledgerId,
			nextCategoryId,
			nextCycleId,
			otherAccountId,
			otherTagId,
			tagId,
			userId,
		};
	});
	let serial = 0;
	const connect = async (writable = true) => {
		serial += 1;
		const token = serial.toString().padStart(43, "t");
		const tokenHash = await sha256(token);
		const scopes: McpScope[] = writable
			? [READ_SCOPE, WRITE_SCOPE]
			: [READ_SCOPE];
		const connectionId = await t.run(async (ctx) => {
			const id = await ctx.db.insert("mcp_connections", {
				clientId: ids.clientId,
				createdAt: Date.now(),
				expiresAt: Date.now() + 2 * OPERATION_RETENTION_MS,
				rateCount: 0,
				rateWindowStart: Date.now(),
				resource: RESOURCE,
				scopes,
				userId: ids.userId,
			});
			await ctx.db.insert("mcp_oauth_tokens", {
				connectionId: id,
				expiresAt: Date.now() + 2 * OPERATION_RETENTION_MS,
				kind: "access",
				scopes,
				tokenHash,
			});
			return id;
		});
		return {
			connectionId,
			credential: { resource: RESOURCE, tokenHash },
			token,
		};
	};
	const connection = await connect();
	const input = (patch: Partial<ExpenseEditInput> = {}): ExpenseEditInput => ({
		amount: 300,
		expectedRevision: 1,
		expenseId: ids.expenseId,
		...patch,
	});
	const prepare = async (patch: Partial<ExpenseEditInput> = {}, index = 0) =>
		await t.mutation(expenseEditRefs.prepare, {
			...connection.credential,
			input: input(patch),
			operationId: operationId(index),
		});
	const commit = async (index = 0) =>
		await t.mutation(expenseEditRefs.commit, {
			...connection.credential,
			operationId: operationId(index),
		});
	const snapshot = async () =>
		await t.run(async (ctx) => ({
			accounts: await ctx.db.query("accounts").collect(),
			categories: await ctx.db.query("categories").collect(),
			cycles: await ctx.db.query("expense_cycles").collect(),
			expense: await ctx.db.get(ids.expenseId),
			ledger: await ctx.db.query("account_transactions").collect(),
			tags: await ctx.db.query("tags").collect(),
			user: await ctx.db.get(ids.userId),
		}));
	const records = async () =>
		await t.run(async (ctx) => ({
			audits: await ctx.db.query("mcp_audit").collect(),
			operations: await ctx.db.query("mcp_expense_edit_operations").collect(),
		}));
	const sdk = async (
		writable = true,
		afterResponse?: (response: Response) => Promise<void>
	) => {
		const auth = await connect(writable);
		const client = new Client(
			{ name: "expense-edit-flow", version: "1.0.0" },
			{
				supportedProtocolVersions: ["2025-11-25"],
				versionNegotiation: { mode: "legacy" },
			}
		);
		await client.connect(
			new StreamableHTTPClientTransport(new URL(RESOURCE), {
				fetch: async (request, init) => {
					const url = new URL(request);
					const response = await t.fetch(url.pathname + url.search, init);
					await afterResponse?.(response);
					return response;
				},
				requestInit: { headers: { Authorization: `Bearer ${auth.token}` } },
			})
		);
		return client;
	};
	return {
		t,
		...ids,
		...connection,
		commit,
		input,
		prepare,
		records,
		sdk,
		snapshot,
	};
};
const commitWithSdk = async (client: Client, id: string) =>
	expenseEditBatchResultSchema.parse(
		(
			await client.callTool({
				arguments: { operations: [{ operationId: id }] },
				name: "spendly_commit_expense_edits",
			})
		).structuredContent
	);
afterEach(() => vi.unstubAllEnvs());

describe("F028 combined correction and interrupted-response recovery", () => {
	it.each([false, true])(
		"corrects the lunch and all metadata with account reassignment=%s, without repeating effects",
		async (moveAccount) => {
			const f = await fixture();
			const before = await f.snapshot();
			let dropResponse = false;
			const client = await f.sdk(true, async (response) => {
				if (dropResponse) {
					dropResponse = false;
					await response.clone().text();
					throw new Error("Synthetic lost edit response");
				}
			});
			const reader = await f.sdk(false);
			const input = f.input({
				...(moveAccount ? { accountId: f.otherAccountId } : {}),
				categoryId: f.nextCategoryId,
				date: "2026-04-05",
				note: "  Team lunch corrected  ",
				tagIds: [f.otherTagId],
			});
			try {
				const prepared = expenseEditReceiptSchema.parse(
					(
						await client.callTool({
							arguments: input,
							name: "spendly_prepare_expense_edit",
						})
					).structuredContent
				);
				expect(prepared.proposal.after).toMatchObject({
					account: { id: moveAccount ? f.otherAccountId : f.accountId },
					amount: 300,
					category: { id: f.nextCategoryId },
					currencySnapshot: "INR",
					cycle: { id: f.nextCycleId },
					date: "2026-04-05",
					note: "Team lunch corrected",
					revision: 2,
					tags: [{ id: f.otherTagId, name: "Work" }],
				});
				expect(prepared.proposal.changedFields).toEqual([
					"amount",
					"date",
					"note",
					...(moveAccount ? ["accountId"] : []),
					"categoryId",
					"cycleId",
					"tagIds",
				]);
				const refund = { amount: 350, date: "2026-03-15" };
				const charge = { amount: -300, date: "2026-04-05" };
				expect(prepared.proposal.balances).toMatchObject(
					moveAccount
						? [
								{
									accountId: f.accountId,
									after: 1000,
									before: 650,
									delta: 350,
									ledgerEntries: [refund],
								},
								{
									accountId: f.otherAccountId,
									after: 4700,
									before: 5000,
									delta: -300,
									ledgerEntries: [charge],
								},
							]
						: [
								{
									accountId: f.accountId,
									after: 700,
									before: 650,
									delta: 50,
									ledgerEntries: [refund, charge],
								},
							]
				);
				expect(await f.snapshot()).toEqual(before);
				dropResponse = true;
				await expect(
					commitWithSdk(client, prepared.operationId)
				).rejects.toThrow("Synthetic lost edit response");
				const recovered = expenseEditStatusReceiptSchema.parse(
					(
						await reader.callTool({
							arguments: { operationId: prepared.operationId },
							name: "spendly_expense_edit_status",
						})
					).structuredContent
				);
				expect(recovered).toMatchObject({
					operationId: prepared.operationId,
					proposal: prepared.proposal,
					result: { changed: true, expenseId: f.expenseId, revision: 2 },
					state: "committed",
				});
				expect(recovered.result?.ledgerTransactionIds).toHaveLength(2);
				expect(
					(await commitWithSdk(client, prepared.operationId)).results
				).toEqual([
					{
						errorCode: null,
						operationId: prepared.operationId,
						state: "committed",
					},
				]);
				const detail = expenseDetailSchema.parse(
					(
						await reader.callTool({
							arguments: { expenseId: f.expenseId },
							name: "spendly_get_expense",
						})
					).structuredContent
				);
				expect(detail.expense).toMatchObject({
					account: { id: moveAccount ? f.otherAccountId : f.accountId },
					amount: 300,
					category: { id: f.nextCategoryId },
					createdSource: "web",
					currency: "INR",
					cycle: { id: f.nextCycleId },
					date: "2026-04-05",
					lastModifiedSource: "mcp",
					note: "Team lunch corrected",
					revision: 2,
					tags: [{ id: f.otherTagId, name: "Work" }],
				});
				const after = await f.snapshot();
				expect(recovered.result?.ledgerTransactionIds).toEqual(
					after.ledger
						.filter((row) => row._id !== f.ledgerId)
						.map((row) => row._id)
				);
				expect(after.ledger.find((row) => row._id === f.ledgerId)).toEqual(
					before.ledger[0]
				);
				expect(
					after.ledger.filter((row) => row._id !== f.ledgerId)
				).toMatchObject(
					[
						{ ...refund, accountId: f.accountId, balanceAfter: 1000 },
						{
							...charge,
							accountId: moveAccount ? f.otherAccountId : f.accountId,
							balanceAfter: moveAccount ? 4700 : 700,
						},
					].map((entry) => ({
						...entry,
						currencySnapshot: "INR",
						expenseId: f.expenseId,
						source: "mcp",
						type: "expense",
					}))
				);
				for (const effect of prepared.proposal.balances) {
					expect(
						after.accounts.find((row) => row._id === effect.accountId)
					).toMatchObject({
						currency: "INR",
						currentBalance: effect.after,
						revision: effect.resultingRevision,
					});
				}
				expect(after.categories).toEqual(before.categories);
				expect(after.cycles).toEqual(before.cycles);
				expect(after.tags).toEqual(before.tags);
				expect(after.user).toEqual(before.user);
				if (!moveAccount) {
					expect(
						after.accounts.find((row) => row._id === f.otherAccountId)
					).toEqual(
						before.accounts.find((row) => row._id === f.otherAccountId)
					);
				}
				// A freshly reviewed identical intention is a no-op, not a second correction.
				const noop = await f.prepare({ ...input, expectedRevision: 2 }, 1);
				expect(noop.proposal).toMatchObject({
					balances: [],
					changed: false,
					financial: false,
				});
				expect(await f.commit(1)).toMatchObject({
					result: { changed: false, revision: 2 },
				});
				expect(await f.snapshot()).toEqual(after);
				expect((await f.records()).audits.map((row) => row.outcome)).toEqual([
					"prepared",
					"committed",
					"prepared",
					"committed",
				]);
			} finally {
				await client.close();
				await reader.close();
			}
		}
	);
});

it("distinguishes a stale CLI expense write from replay of an accepted CLI request", async () => {
	const f = await fixture();
	const owner = f.t.withIdentity({ subject: "edit-flow-owner" });
	const { _id: expenseId } = await owner.mutation(api.expenses.create, {
		accountId: f.accountId,
		amount: 100,
		date: "2026-03-16",
		spentOn: "Hardware",
	});
	const client = await f.sdk();
	try {
		const read = async () => {
			const { expense } = expenseDetailSchema.parse(
				(
					await client.callTool({
						arguments: { expenseId },
						name: "spendly_get_expense",
					})
				).structuredContent
			);
			if (expense.revision === null) {
				throw new Error("Expected a stored revision for the new expense");
			}
			return { ...expense, revision: expense.revision };
		};
		const initial = await read();
		expect(initial.revision).toBe(1);
		const cliRequest = {
			amount: 125,
			expectedRevision: initial.revision,
			expenseId,
			idempotencyKey: "revision-expense-cli",
		};
		const mcpEdit = expenseEditReceiptSchema.parse(
			(
				await client.callTool({
					arguments: {
						expectedRevision: initial.revision,
						expenseId,
						note: "Hardware supplies",
					},
					name: "spendly_prepare_expense_edit",
				})
			).structuredContent
		);
		expect(
			(await commitWithSdk(client, mcpEdit.operationId)).results[0]
		).toMatchObject({
			state: "committed",
		});
		const current = await read();
		expect(current).toMatchObject({ note: "Hardware supplies", revision: 2 });
		const before = await f.snapshot();
		const update = (request: typeof cliRequest) =>
			owner.mutation(api.cli.v1.expenses.update, request);
		await expect(update(cliRequest)).rejects.toThrow(
			"EXPENSE_REVISION_CONFLICT"
		);
		expect(await read()).toEqual(current);
		expect(await f.snapshot()).toEqual(before);

		const fresh = {
			...cliRequest,
			expectedRevision: current.revision,
			idempotencyKey: "reviewed-expense-cli",
		};
		const accepted = await update(fresh);
		expect(accepted).toMatchObject({ amount: 125, revision: 3 });
		await owner.mutation(api.expenses.update, {
			id: expenseId,
			spentOn: "Reviewed supplies",
		});
		const latest = await read();
		expect(latest).toMatchObject({
			amount: 125,
			currency: "INR",
			note: "Reviewed supplies",
			revision: 4,
		});
		const after = await f.snapshot();
		expect(after.ledger.slice(0, before.ledger.length)).toEqual(before.ledger);
		expect(after.ledger.slice(before.ledger.length)).toMatchObject([
			{ amount: -25, balanceAfter: 525, currencySnapshot: "INR", expenseId },
		]);
		await expect(update(fresh)).resolves.toEqual(accepted);
		await expect(
			update({ ...fresh, expectedRevision: latest.revision })
		).rejects.toThrow("IDEMPOTENCY_CONFLICT");
		await expect(
			update({ ...fresh, idempotencyKey: "another-expense-intent" })
		).rejects.toThrow("EXPENSE_REVISION_CONFLICT");
		expect(await read()).toEqual(latest);
		expect(await f.snapshot()).toEqual(after);
	} finally {
		await client.close();
	}
});

describe("F028 native writers invalidate previews without losing compatible history", () => {
	it("does not overwrite the assignment changed by a native Web cycle edit", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.expenseId, {
				createdSource: "cli",
				lastModifiedSource: "mcp",
			});
		});
		const original = await f.snapshot();
		await f.prepare({
			amount: undefined,
			note: "Prepared before the Web edit",
		});
		const owner = f.t.withIdentity({ subject: "edit-flow-owner" });
		await owner.mutation(api.cycles.update, {
			id: f.cycleId,
			moveOutExpenses: true,
			startDate: "2026-03-16",
		});
		const native = await f.snapshot();
		expect(native.expense).toMatchObject({
			amount: 350,
			createdSource: "cli",
			currencySnapshot: "INR",
			date: "2026-03-15",
			lastModifiedSource: "web",
			revision: 2,
		});
		expect(native.expense?.cycleId).toBeUndefined();
		expect(native.expense?.categoryId).toBeUndefined();
		expect(native.accounts).toEqual(original.accounts);
		expect(native.ledger).toEqual(original.ledger);
		expect(await f.commit()).toMatchObject({
			errorCode: "REVISION_CONFLICT",
			state: "failed",
		});
		expect(await f.snapshot()).toEqual(native);
	});
	it.each([
		["web", "note"],
		["web", "amount"],
		["cli", "note"],
		["cli", "amount"],
	])(
		"rejects a stale preparation after a real %s %s edit, then accepts a fresh correction",
		async (surface, field) => {
			const f = await fixture();
			const original = await f.snapshot();
			await f.prepare();
			const owner = f.t.withIdentity({ subject: "edit-flow-owner" });
			const patch =
				field === "note" ? { spentOn: "Native correction" } : { amount: 325 };
			if (surface === "web") {
				await owner.mutation(api.expenses.update, {
					...patch,
					id: f.expenseId,
				});
			} else {
				await owner.mutation(api.cli.v1.expenses.update, {
					...patch,
					expectedRevision: 1,
					expenseId: f.expenseId,
					idempotencyKey: "native-edit",
				});
			}
			const native = await f.snapshot();
			expect(native.expense).toMatchObject({
				currencySnapshot: "INR",
				lastModifiedSource: surface,
				revision: 2,
			});
			expect(await f.commit()).toMatchObject({
				errorCode: "REVISION_CONFLICT",
				state: "failed",
			});
			expect(await f.snapshot()).toEqual(native);
			expect(await f.commit()).toMatchObject({
				errorCode: "REVISION_CONFLICT",
				state: "failed",
			});
			const fresh = await f.prepare({ amount: 275, expectedRevision: 2 }, 1);
			expect(fresh.proposal.balances).toMatchObject([
				{
					after: 725,
					before: field === "note" ? 650 : 675,
					delta: field === "note" ? 75 : 50,
				},
			]);
			expect(await f.commit(1)).toMatchObject({ state: "committed" });
			const after = await f.snapshot();
			expect(
				after.accounts.find((row) => row._id === f.accountId)
			).toMatchObject({
				currency: "INR",
				currentBalance: 725,
			});
			expect(after.ledger.find((row) => row._id === f.ledgerId)).toEqual(
				original.ledger[0]
			);
			expect(after.ledger.slice(0, native.ledger.length)).toEqual(
				native.ledger
			);
			expect(after.ledger.map((row) => row.amount)).toEqual(
				field === "note" ? [-350, 75] : [-350, 25, 50]
			);
			expect(after.expense).toMatchObject({
				amount: 275,
				currencySnapshot: "INR",
				revision: 3,
			});
		}
	);
	it.each(["web", "cli"])(
		"does not reuse units invalidated by a native %s amount edit under another preference",
		async (surface) => {
			const f = await fixture();
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.userId, { currency: "USD" });
			});
			const owner = f.t.withIdentity({ subject: "edit-flow-owner" });
			if (surface === "web") {
				await owner.mutation(api.expenses.update, {
					amount: 325,
					id: f.expenseId,
				});
			} else {
				await owner.mutation(api.cli.v1.expenses.update, {
					amount: 325,
					expectedRevision: 1,
					expenseId: f.expenseId,
					idempotencyKey: "native-new-preference",
				});
			}
			const native = await f.snapshot();
			expect(native.expense?.currencySnapshot).toBeUndefined();
			expect(
				native.accounts.find((row) => row._id === f.accountId)?.currency
			).toBeUndefined();
			expect(native.ledger.map((row) => row.currencySnapshot)).toEqual([
				"INR",
				undefined,
			]);
			await expect(f.prepare({ expectedRevision: 2 })).rejects.toThrow(
				"MONEY_CURRENCY_UNKNOWN"
			);
			expect(await f.snapshot()).toEqual(native);
			expect(await f.records()).toEqual({ audits: [], operations: [] });
			await f.prepare({
				amount: undefined,
				expectedRevision: 2,
				note: "Metadata only",
			});
			expect(await f.commit()).toMatchObject({ state: "committed" });
			const after = await f.snapshot();
			expect(after.accounts).toEqual(native.accounts);
			expect(after.ledger).toEqual(native.ledger);
			expect(after.expense?.currencySnapshot).toBeUndefined();
		}
	);
});

describe("F028 exact edit authority and new assignment guards", () => {
	it("create-only authority cannot prepare or commit an edit; restoring edit permission retries the same ID", async () => {
		const f = await fixture();
		const prepared = await f.prepare();
		const before = await f.snapshot();
		const records = await f.records();
		const permissions = {
			...legacyPermissions([READ_SCOPE, WRITE_SCOPE]),
			editRecords: false,
		};
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.connectionId, { permissions });
		});
		await expect(
			f.t.query(expenseEditRefs.preflight, {
				...f.credential,
				input: f.input(),
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		await expect(f.prepare({}, 1)).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		await expect(f.commit()).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		expect(await f.snapshot()).toEqual(before);
		expect(await f.records()).toEqual(records);
		expect(
			await f.t.query(expenseEditRefs.receipt, {
				...f.credential,
				operationId: prepared.operationId,
			})
		).toEqual(prepared);
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.connectionId, {
				permissions: { ...permissions, editRecords: true },
			});
		});
		expect(await f.commit()).toMatchObject({ state: "committed" });
		expect((await f.snapshot()).ledger.map((row) => row.amount)).toEqual([
			-350, 50,
		]);
	});
	it("edit-only authority permits corrections, not creation; terminal replay survives edit permission removal", async () => {
		const f = await fixture();
		const permissions = {
			...legacyPermissions([READ_SCOPE, WRITE_SCOPE]),
			createRecords: false,
		};
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.connectionId, { permissions });
		});
		await expect(
			f.t.mutation(expenseWriteRefs.prepare, {
				...f.credential,
				input: { amount: 350, currency: "INR", date: "2026-03-15" },
				operationId: operationId(2),
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		await f.prepare();
		const saved = await f.commit();
		const after = await f.snapshot();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.connectionId, {
				permissions: { ...permissions, editRecords: false },
			});
		});
		// Terminal replay recovers an outcome; it does not authorize another write.
		expect(await f.commit()).toEqual(saved);
		await expect(
			f.prepare({ amount: 275, expectedRevision: 2 }, 1)
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		expect(await f.snapshot()).toEqual(after);
	});
	it.each(["account", "category", "cycle", "tag"])(
		"rejects a foreign destination %s before creating an edit receipt",
		async (target) => {
			const f = await fixture();
			await f.t.run(async (ctx) => {
				const destinations = {
					account: f.otherAccountId,
					category: f.nextCategoryId,
					cycle: f.nextCycleId,
					tag: f.otherTagId,
				};
				switch (target) {
					case "account":
					case "category":
					case "cycle":
					case "tag":
						await ctx.db.patch(destinations[target], {
							userId: f.foreignUserId,
						});
						break;
					default:
						throw new Error("Unknown destination fixture");
				}
			});
			const before = await f.snapshot();
			await expect(
				f.prepare({
					accountId: f.otherAccountId,
					categoryId: f.nextCategoryId,
					cycleId: f.nextCycleId,
					// Keep the date for direct cycle ownership admission; a changed date
					// first resolves only owned ranges and rejects a nonmatching cycle.
					date: target === "cycle" ? undefined : "2026-04-05",
					tagIds: [f.otherTagId],
				})
			).rejects.toThrow("RESOURCE_NOT_FOUND");
			expect(await f.snapshot()).toEqual(before);
			expect(await f.records()).toEqual({ audits: [], operations: [] });
		}
	);
	it.each([
		["unknown", "MONEY_CURRENCY_UNKNOWN"],
		["mismatch", "MONEY_CURRENCY_MISMATCH"],
		["precision", "MONEY_PRECISION_INVALID"],
	])(
		"rejects %s destination money without applying the old-account refund",
		async (defect, code) => {
			const f = await fixture();
			await f.t.run(async (ctx) => {
				await ctx.db.patch(
					f.otherAccountId,
					defect === "precision"
						? { currentBalance: 5000.001 }
						: { currency: defect === "unknown" ? undefined : "USD" }
				);
			});
			const before = await f.snapshot();
			await expect(
				f.prepare({
					accountId: f.otherAccountId,
					note: "Do not partially save",
				})
			).rejects.toThrow(code);
			expect(await f.snapshot()).toEqual(before);
			expect(await f.records()).toEqual({ audits: [], operations: [] });
		}
	);
});
