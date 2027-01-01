import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import schema from "../schema";
import { modules } from "../test.setup";
import { type McpScope, READ_SCOPE, WRITE_SCOPE } from "./config";
import { expenseDetailSchema } from "./expenseReadContracts";
import {
	type ExpenseCreateInput,
	expenseWriteBatchResultSchema,
	expenseWriteReceiptSchema,
} from "./expenseWriteContracts";
import { expenseWriteRefs } from "./expenseWrites";
import { OPERATION_RETENTION_MS } from "./foundation";
import { sha256 } from "./oauth";

// Fictional, in-memory data only. SDK transport is local, not ChatGPT/Claude acceptance.
const RESOURCE = "https://some.convex.site/mcp";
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
		const token = serial.toString().padStart(43, "a");
		const tokenHash = await sha256(token);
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
		return {
			...connection,
			credential: { resource: RESOURCE, tokenHash },
			token,
		};
	};

	const sdk = async (
		role: "read" | "write",
		afterResponse?: (response: Response) => Promise<void>
	) => {
		const auth = await connect(ids.userId, role === "write");
		const client = new Client(
			{ name: "expense-create-regression", version: "1.0.0" },
			{
				supportedProtocolVersions: ["2025-11-25"],
				versionNegotiation: { mode: "legacy" },
			}
		);
		await client.connect(
			new StreamableHTTPClientTransport(new URL(RESOURCE), {
				fetch: async (input, init) => {
					const url = new URL(input);
					const response = await t.fetch(url.pathname + url.search, init);
					await afterResponse?.(response);
					return response;
				},
				requestInit: { headers: { Authorization: `Bearer ${auth.token}` } },
			})
		);
		return client;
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
	return {
		t,
		...ids,
		...connection,
		commit,
		connect,
		prepare,
		receipt,
		sdk,
		snapshot,
	};
};

const prepareWithSdk = async (client: Client, input: Record<string, unknown>) =>
	expenseWriteReceiptSchema.parse(
		(
			await client.callTool({
				arguments: input,
				name: "spendly_prepare_expense_create",
			})
		).structuredContent
	);
const commitWithSdk = async (client: Client, id: string) =>
	expenseWriteBatchResultSchema.parse(
		(
			await client.callTool({
				arguments: { operations: [{ operationId: id }] },
				name: "spendly_commit_expense_operations",
			})
		).structuredContent
	);

afterEach(() => vi.unstubAllEnvs());

describe("F027 expense creation regressions", () => {
	it("saves every explicit 350 INR lunch field and recovers a dropped commit response without a second debit", async () => {
		const f = await fixture();
		await f.t.run(({ db }) => db.patch(f.userId, { currency: "INR" }));
		const selected = await f.t.run(async (ctx) => {
			const defaultAccount = await ctx.db.get(f.accountId);
			if (!defaultAccount) {
				throw new Error("Expected default account fixture");
			}
			const accountId = await ctx.db.insert("accounts", {
				accountTypeId: defaultAccount.accountTypeId,
				createdAt: Date.now(),
				currency: "INR",
				currentBalance: 1000,
				name: "Travel cash",
				revision: 1,
				startingBalance: 1000,
				userId: f.userId,
			});
			const tagId = await ctx.db.insert("tags", {
				createdAt: Date.now(),
				name: "Team",
				userId: f.userId,
			});
			return { accountId, tagId };
		});
		const before = await f.t.run(async (ctx) => ({
			defaultAccount: await ctx.db.get(f.accountId),
			tags: await ctx.db.query("tags").collect(),
			user: await ctx.db.get(f.userId),
		}));
		let dropResponse = false;
		const client = await f.sdk("write", async (response) => {
			if (dropResponse) {
				dropResponse = false;
				// Finish the real local HTTP response, then lose it before the SDK receives it.
				await response.clone().text();
				throw new Error("Synthetic lost commit response");
			}
		});
		const reader = await f.sdk("read");
		try {
			const prepared = await prepareWithSdk(client, {
				accountId: selected.accountId,
				amount: 350,
				categoryId: f.categoryId,
				currency: "INR",
				cycleId: f.cycleId,
				date: "2026-03-15",
				note: "  Team lunch  ",
				tagIds: [selected.tagId, f.tagId],
			});
			expect(prepared.proposal).toMatchObject({
				account: { id: selected.accountId, name: "Travel cash" },
				amount: 350,
				balance: { after: 650, before: 1000, delta: -350 },
				category: { id: f.categoryId, name: "Food" },
				currency: "INR",
				cycle: { id: f.cycleId, name: "March" },
				date: "2026-03-15",
				note: "Team lunch",
				sources: {
					account: "explicit",
					category: "explicit",
					currency: "explicit",
					cycle: "explicit",
					date: "explicit",
				},
				tags: [
					{ id: selected.tagId, name: "Team" },
					{ id: f.tagId, name: "Trip" },
				],
				warnings: [],
			});
			expect(
				await f.t.run(async (ctx) => ({
					account: await ctx.db.get(selected.accountId),
					expenses: await ctx.db.query("expenses").collect(),
					ledger: await ctx.db.query("account_transactions").collect(),
				}))
			).toMatchObject({
				account: { currentBalance: 1000, revision: 1 },
				expenses: [],
				ledger: [],
			});
			dropResponse = true;
			await expect(commitWithSdk(client, prepared.operationId)).rejects.toThrow(
				"Synthetic lost commit response"
			);
			const recovered = expenseWriteReceiptSchema.parse(
				(
					await reader.callTool({
						arguments: { operationId: prepared.operationId },
						name: "spendly_expense_operation_status",
					})
				).structuredContent
			);
			expect(recovered).toMatchObject({
				operationId: prepared.operationId,
				proposal: prepared.proposal,
				state: "committed",
			});
			expect(
				(await commitWithSdk(client, prepared.operationId)).results
			).toEqual([recovered]);
			const { result } = recovered;
			if (!result) {
				throw new Error("Expected recovered committed expense");
			}
			const detail = expenseDetailSchema.parse(
				(
					await reader.callTool({
						arguments: { expenseId: result.expenseId },
						name: "spendly_get_expense",
					})
				).structuredContent
			);
			expect(detail.expense).toMatchObject({
				account: prepared.proposal.account,
				amount: 350,
				category: prepared.proposal.category,
				createdSource: "mcp",
				currency: "INR",
				cycle: { id: f.cycleId, name: "March" },
				date: "2026-03-15",
				id: result.expenseId,
				note: "Team lunch",
				revision: 1,
				tags: prepared.proposal.tags,
			});
			const after = await f.t.run(async (ctx) => ({
				account: await ctx.db.get(selected.accountId),
				audit: await ctx.db.query("mcp_audit").collect(),
				defaultAccount: await ctx.db.get(f.accountId),
				expenses: await ctx.db.query("expenses").collect(),
				ledger: await ctx.db.query("account_transactions").collect(),
				operations: await ctx.db.query("mcp_expense_operations").collect(),
				tags: await ctx.db.query("tags").collect(),
				user: await ctx.db.get(f.userId),
			}));
			expect(after.account).toMatchObject({
				currency: "INR",
				currentBalance: 650,
				revision: 2,
				startingBalance: 1000,
			});
			expect(after.defaultAccount).toEqual(before.defaultAccount);
			expect(after.user).toEqual(before.user);
			expect(after.tags).toEqual(before.tags);
			expect(after.expenses).toMatchObject([
				{
					_id: result.expenseId,
					accountId: selected.accountId,
					amount: 350,
					categoryId: f.categoryId,
					currencySnapshot: "INR",
					cycleId: f.cycleId,
					date: "2026-03-15",
					normalizedSpentOn: "team lunch",
					spentOn: "Team lunch",
					tagIds: [selected.tagId, f.tagId],
					userId: f.userId,
				},
			]);
			expect(after.ledger).toMatchObject([
				{
					_id: result.ledgerTransactionId,
					accountId: selected.accountId,
					amount: -350,
					balanceAfter: 650,
					currencySnapshot: "INR",
					date: "2026-03-15",
					expenseId: result.expenseId,
					note: "Team lunch",
					source: "mcp",
					type: "expense",
					userId: f.userId,
				},
			]);
			expect(after.operations).toMatchObject([
				{ operationId: prepared.operationId, state: "committed" },
			]);
			expect(after.audit.map((row) => row.outcome)).toEqual([
				"prepared",
				"committed",
			]);
		} finally {
			await client.close();
			await reader.close();
		}
	});
	it("rechecks create-disabled policy without losing the prepared ID or terminal recovery", async () => {
		const f = await fixture();
		const prepared = await f.prepare();
		const permissions = {
			archiveAccounts: "blocked" as const,
			balances: "blocked" as const,
			createRecords: false,
			deleteRecords: "blocked" as const,
			editRecords: true,
		};
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.connectionId, { permissions });
		});
		const before = await f.snapshot();
		await expect(
			f.t.query(expenseWriteRefs.preflight, {
				...f.credential,
				input: baseInput,
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		await expect(f.prepare(baseInput, 1)).rejects.toThrow(
			"WRITE_PERMISSION_REQUIRED"
		);
		await expect(f.commit()).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		expect(await f.receipt()).toEqual(prepared);
		expect(await f.snapshot()).toEqual(before);
		expect(
			await f.t.run(async (ctx) => ({
				audit: await ctx.db.query("mcp_audit").collect(),
				operations: await ctx.db.query("mcp_expense_operations").collect(),
			}))
		).toMatchObject({
			audit: [{ outcome: "prepared" }],
			operations: [{ operationId: operationId(), state: "prepared" }],
		});
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.connectionId, {
				permissions: { ...permissions, createRecords: true },
			});
		});
		const committed = await f.commit();
		expect(committed.state).toBe("committed");
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.connectionId, { permissions });
		});
		const after = await f.snapshot();
		expect(await f.commit()).toEqual(committed);
		expect(await f.receipt()).toEqual(committed);
		expect(await f.snapshot()).toEqual(after);
		expect(after.expenses).toHaveLength(1);
		expect(after.ledger).toHaveLength(1);
	});
	it.each([
		{ amount: 0, code: "INVALID_INPUT" },
		{ amount: -350, code: "INVALID_INPUT" },
		{ amount: 0.009, code: "INVALID_INPUT" },
		{ amount: 0.011, code: "MONEY_PRECISION_INVALID" },
	])(
		"rejects runtime amount $amount before allocating or writing",
		async ({ amount, code }) => {
			const f = await fixture();
			const input = { ...baseInput, amount };
			const before = await f.snapshot();
			await expect(
				f.t.query(expenseWriteRefs.preflight, { ...f.credential, input })
			).rejects.toThrow(code);
			await expect(f.prepare(input)).rejects.toThrow(code);
			expect(await f.snapshot()).toEqual(before);
			expect(
				await f.t.run(async (ctx) => ({
					audit: await ctx.db.query("mcp_audit").collect(),
					operations: await ctx.db.query("mcp_expense_operations").collect(),
				}))
			).toEqual({ audit: [], operations: [] });
		}
	);
	it("commits the smallest two-decimal expense with an exact matching ledger debit", async () => {
		const f = await fixture();
		const prepared = await f.prepare({ ...baseInput, amount: 0.01 });
		expect(prepared.proposal.balance).toMatchObject({
			after: 0.29,
			before: 0.3,
			delta: -0.01,
		});
		const committed = await f.commit();
		expect(committed.state).toBe("committed");
		const after = await f.snapshot();
		expect(after.expenses).toMatchObject([
			{ amount: 0.01, currencySnapshot: "USD" },
		]);
		expect(after.accounts[0].currentBalance).toBe(0.29);
		expect(after.ledger).toMatchObject([
			{ amount: -0.01, balanceAfter: 0.29, currencySnapshot: "USD" },
		]);
	});
	it.each([
		{ compatible: false, date: "2026-02-28" },
		{ compatible: true, date: "2026-03-01" },
		{ compatible: true, date: "2026-03-31" },
		{ compatible: false, date: "2026-04-01" },
	])(
		"requires the explicit category to contain date $date under automatic cycle selection",
		async ({ date, compatible }) => {
			const f = await fixture();
			const input = { ...baseInput, categoryId: f.categoryId, date };
			const before = await f.snapshot();
			if (!compatible) {
				await expect(f.prepare(input)).rejects.toThrow(
					"CATEGORY_CYCLE_MISMATCH"
				);
				expect(await f.snapshot()).toEqual(before);
				return;
			}
			const prepared = await f.prepare(input);
			expect(prepared.proposal).toMatchObject({
				category: { id: f.categoryId },
				cycle: { id: f.cycleId },
				date,
				sources: { category: "explicit", cycle: "date", date: "explicit" },
			});
			expect((await f.commit()).state).toBe("committed");
			expect((await f.snapshot()).expenses).toMatchObject([
				{ categoryId: f.categoryId, cycleId: f.cycleId, date },
			]);
		}
	);
	it("unexpected post-write presentation failure rolls back expense, debit, ledger, operation and audit, then permits same-ID recovery", async () => {
		const f = await fixture();
		const prepared = await f.prepare();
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
		// Restore only the injected fixture corruption; retry the original intent.
		await f.t.run(async (ctx) => {
			await ctx.db.patch(stored[0]._id, { expiresAt: prepared.expiresAt });
		});
		expect(await f.receipt()).toEqual(prepared);
		const committed = await f.commit();
		expect(committed.state).toBe("committed");
		expect(await f.commit()).toEqual(committed);
		expect(await f.receipt()).toEqual(committed);
		const after = await f.snapshot();
		expect(after.expenses).toHaveLength(1);
		expect(after.ledger).toHaveLength(1);
		expect(after.accounts[0].currentBalance).toBe(0.1);
		expect(
			await f.t.run(async (ctx) => await ctx.db.query("mcp_audit").collect())
		).toMatchObject([{ outcome: "prepared" }, { outcome: "committed" }]);
	});
});

describe("existing expense tag selection", () => {
	it("rejects mixed owned and foreign tags without allocating an ID or changing tags", async () => {
		const f = await fixture();
		const foreignTagId = await f.t.run(
			async (ctx) =>
				await ctx.db.insert("tags", {
					createdAt: Date.now(),
					name: "Trip",
					userId: f.foreignUserId,
				})
		);
		const tagsBefore = await f.t.run(
			async (ctx) => await ctx.db.query("tags").collect()
		);
		const before = await f.snapshot();
		const input = { ...baseInput, tagIds: [f.tagId, foreignTagId] };
		await expect(
			f.t.query(expenseWriteRefs.preflight, { ...f.credential, input })
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(f.prepare(input)).rejects.toThrow("RESOURCE_NOT_FOUND");
		expect(await f.snapshot()).toEqual(before);
		expect(
			await f.t.run(async (ctx) => ({
				audit: await ctx.db.query("mcp_audit").collect(),
				operations: await ctx.db.query("mcp_expense_operations").collect(),
			}))
		).toEqual({ audit: [], operations: [] });
		await f.prepare({ ...baseInput, tagIds: [f.tagId] });
		expect((await f.commit()).state).toBe("committed");
		expect((await f.snapshot()).expenses).toMatchObject([
			{ tagIds: [f.tagId] },
		]);
		expect(
			await f.t.run(async (ctx) => await ctx.db.query("tags").collect())
		).toEqual(tagsBefore);
	});
	it.each([
		{ change: "rename", code: "REVISION_CONFLICT" },
		{ change: "owner", code: "RESOURCE_NOT_FOUND" },
	])(
		"rejects a tag $change after preparation without silently retargeting",
		async ({ change, code }) => {
			const f = await fixture();
			const prepared = await f.prepare({ ...baseInput, tagIds: [f.tagId] });
			await f.t.run(async (ctx) => {
				await ctx.db.patch(
					f.tagId,
					change === "rename"
						? { name: "Renamed elsewhere" }
						: { userId: f.foreignUserId }
				);
			});
			const before = await f.snapshot();
			const failed = await f.commit();
			expect(failed).toMatchObject({
				errorCode: code,
				proposal: prepared.proposal,
				result: null,
				state: "failed",
			});
			expect(await f.receipt()).toEqual(failed);
			expect(await f.commit()).toEqual(failed);
			expect(await f.snapshot()).toEqual(before);
		}
	);
});
