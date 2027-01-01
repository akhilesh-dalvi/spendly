import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { makeFunctionReference } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import schema from "../schema";
import { modules } from "../test.setup";
import {
	accountBalancePageSchema,
	accountDetailSchema,
	accountLedgerPageSchema,
	accountTotalsSchema,
	accountTypeDetailSchema,
} from "./accountReadContracts";
import {
	accountStatusReceiptSchema,
	accountWriteBatchResultSchema,
	accountWriteReceiptSchema,
} from "./accountWriteContracts";
import { sha256 } from "./oauth";

const RESOURCE = "https://some.convex.site/mcp";
afterEach(() => vi.unstubAllEnvs());
// Actual local SDK/HTTP/private dispatch with synthetic identities, not provider/host acceptance.
const fixture = async (reads = true, writes = true) => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	for (const phase of ["CYCLE_READS", "EXPENSE_READS", "CATEGORY_READS"]) {
		vi.stubEnv(`SPENDLY_MCP_${phase}_ENABLED`, "true");
	}
	vi.stubEnv("SPENDLY_MCP_ACCOUNT_READS_ENABLED", reads ? "true" : "false");
	vi.stubEnv("SPENDLY_MCP_ACCOUNT_WRITES_ENABLED", writes ? "true" : "false");
	const t = convexTest(schema, modules);
	const tokens = { read: "r".repeat(43), write: "w".repeat(43) };
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "account-sdk-owner",
			createdAt: Date.now(),
			currency: "USD",
			email: "fixture@example.test",
			timezone: "UTC",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "account-sdk",
			createdAt: Date.now(),
			name: "Fixture",
			redirectUris: ["https://client.test/callback"],
		});
		for (const role of ["read", "write"] as const) {
			const scopes =
				role === "read"
					? ["spendly:read" as const]
					: ["spendly:read" as const, "spendly:write" as const];
			// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
			const connectionId = await ctx.db.insert("mcp_connections", {
				clientId,
				createdAt: Date.now(),
				expiresAt: Date.now() + 600_000,
				rateCount: 0,
				rateWindowStart: Date.now(),
				resource: RESOURCE,
				scopes,
				userId,
			});
			await ctx.db.insert("mcp_oauth_tokens", {
				connectionId,
				expiresAt: Date.now() + 600_000,
				kind: "access",
				scopes,
				tokenHash: await sha256(tokens[role]),
			});
		}
		const typeId = await ctx.db.insert("account_types", {
			balanceNature: "asset",
			color: "#112233",
			createdAt: Date.now(),
			icon: "banknote",
			name: "Cash",
			normalizedName: "cash",
			order: 3,
			userId,
		});
		const liabilityTypeId = await ctx.db.insert("account_types", {
			balanceNature: "liability",
			color: "#334455",
			createdAt: Date.now(),
			icon: "credit-card",
			name: "Credit Card",
			normalizedName: "credit card",
			order: 4,
			userId,
		});
		const accountId = await ctx.db.insert("accounts", {
			accountTypeId: typeId,
			createdAt: Date.now(),
			currency: "USD",
			currentBalance: 0.3,
			name: "Cash account",
			startingBalance: 0.3,
			userId,
		});
		const unknownAccountId = await ctx.db.insert("accounts", {
			accountTypeId: typeId,
			createdAt: Date.now(),
			currentBalance: 2,
			name: "Legacy",
			startingBalance: 2,
			userId,
		});
		const liabilityAccountId = await ctx.db.insert("accounts", {
			accountTypeId: liabilityTypeId,
			createdAt: Date.now(),
			currency: "USD",
			currentBalance: -5,
			isArchived: true,
			name: "Archived liability",
			startingBalance: -5,
			userId,
		});
		await ctx.db.patch(userId, { defaultAccountId: accountId });
		await ctx.db.insert("account_transactions", {
			accountId,
			amount: 0.3,
			balanceAfter: 0.3,
			createdAt: Date.now(),
			currencySnapshot: "USD",
			date: "2026-01-01",
			source: "mcp",
			type: "opening_balance",
			userId,
		});
		await ctx.db.insert("account_transactions", {
			accountId,
			amount: 0.1,
			balanceAfter: 0.1,
			createdAt: Date.now(),
			date: "2026-02-01",
			source: "web",
			type: "manual_adjustment",
			userId,
		});
		return {
			accountId,
			liabilityAccountId,
			liabilityTypeId,
			typeId,
			unknownAccountId,
			userId,
		};
	});
	const connect = async (role: "read" | "write") => {
		const client = new Client(
			{ name: "account-sdk", version: "1.0.0" },
			{
				supportedProtocolVersions: ["2025-11-25"],
				versionNegotiation: { mode: "legacy" },
			}
		);
		await client.connect(
			new StreamableHTTPClientTransport(new URL(RESOURCE), {
				fetch: async (input, init) => {
					const url = new URL(input);
					return await t.fetch(url.pathname + url.search, init);
				},
				requestInit: { headers: { Authorization: `Bearer ${tokens[role]}` } },
			})
		);
		return client;
	};
	return { t, ...ids, connect };
};
const prepare = async (client: Client, input: Record<string, unknown>) =>
	accountWriteReceiptSchema.parse(
		(
			await client.callTool({
				arguments: input,
				name: "spendly_prepare_account_operation",
			})
		).structuredContent
	);
const commit = async (client: Client, operationId: string) =>
	accountWriteBatchResultSchema.parse(
		(
			await client.callTool({
				arguments: { operationIds: [operationId] },
				name: "spendly_commit_account_operations",
			})
		).structuredContent
	).results[0];
describe("Phase 5 account SDK integration", () => {
	it("creates a styled type and a zero-opening account without guessing a new default", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		try {
			const typeProposal = await prepare(client, {
				balanceNature: "asset",
				color: "#aabbcc",
				icon: "wallet",
				name: "Travel",
				operation: "create_type",
			});
			const saved = accountStatusReceiptSchema.parse(
				await commit(client, typeProposal.operationId)
			);
			if (!saved.result?.entityId) {
				throw new Error("Expected created account type");
			}
			const accountProposal = await prepare(client, {
				accountTypeId: saved.result.entityId,
				currency: "USD",
				date: "2026-03-15",
				name: "Zero opening",
				operation: "create_account",
				startingBalance: 0,
			});
			expect(accountProposal.proposal.defaultWillChange).toBe(false);
			expect(await commit(client, accountProposal.operationId)).toMatchObject({
				state: "committed",
			});
			await f.t.run(async (ctx) => {
				const type = await ctx.db
					.query("account_types")
					.withIndex("by_userId_normalizedName", (q) =>
						q.eq("userId", f.userId).eq("normalizedName", "travel")
					)
					.unique();
				expect(type).toMatchObject({
					color: "#AABBCC",
					createdSource: "mcp",
					icon: "wallet",
					revision: 1,
				});
				const account = (await ctx.db.query("accounts").collect()).find(
					(row) => row.name === "Zero opening"
				);
				if (!account) {
					throw new Error("Expected created account");
				}
				expect(account).not.toHaveProperty("currency");
				expect(account).toMatchObject({
					currentBalance: 0,
					startingBalance: 0,
				});
				expect(
					await ctx.db
						.query("account_transactions")
						.withIndex("by_accountId_date", (q) =>
							q.eq("accountId", account._id)
						)
						.collect()
				).toMatchObject([
					{ amount: 0, balanceAfter: 0, currencySnapshot: "USD" },
				]);
				expect((await ctx.db.get(f.userId))?.defaultAccountId).toBe(
					f.accountId
				);
			});
		} finally {
			await client.close();
		}
	});
	it("permits archived metadata with its retained archived type but rejects new archived assignments", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		try {
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.liabilityTypeId, { isArchived: true });
			});
			const proposed = await prepare(client, {
				accountId: f.liabilityAccountId,
				expectedRevision: 1,
				name: "Renamed archived",
				operation: "update_account",
			});
			expect(await commit(client, proposed.operationId)).toMatchObject({
				state: "committed",
			});
			const rejected = await client.callTool({
				arguments: {
					accountId: f.accountId,
					accountTypeId: f.liabilityTypeId,
					expectedRevision: 1,
					operation: "update_account",
				},
				name: "spendly_prepare_account_operation",
			});
			expect(rejected.isError).toBe(true);
			await f.t.run(async (ctx) => {
				expect(await ctx.db.get(f.liabilityAccountId)).toMatchObject({
					accountTypeId: f.liabilityTypeId,
					currency: "USD",
					currentBalance: -5,
					isArchived: true,
					name: "Renamed archived",
					startingBalance: -5,
				});
				expect(await ctx.db.get(f.accountId)).toMatchObject({
					accountTypeId: f.typeId,
				});
				expect(
					await ctx.db.query("account_transactions").collect()
				).toHaveLength(2);
			});
		} finally {
			await client.close();
		}
	});
	it("gates accounts separately and advertises all 37 tools when all local flags are enabled", async () => {
		const f = await fixture(false, true);
		const disabled = await f.connect("write");
		try {
			const names = (await disabled.listTools()).tools.map((tool) => tool.name);
			expect(names).toContain("spendly_list_categories");
			expect(names).not.toContain("spendly_list_accounts");
			expect(names).not.toContain("spendly_account_totals");
		} finally {
			await disabled.close();
		}
		vi.stubEnv("SPENDLY_MCP_ACCOUNT_READS_ENABLED", "true");
		for (const phase of ["CYCLE_WRITES", "EXPENSE_WRITES", "CATEGORY_WRITES"]) {
			vi.stubEnv(`SPENDLY_MCP_${phase}_ENABLED`, "true");
		}
		const all = await f.connect("write");
		try {
			const names = (await all.listTools()).tools.map((tool) => tool.name);
			expect(names).toHaveLength(37);
			expect(names).toContain("spendly_account_totals");
			expect(names).toContain("spendly_prepare_account_operation");
			expect(names).toContain("spendly_prepare_category_operation");
		} finally {
			await all.close();
		}
	});
	it("advertises and dispatches complete account totals with read-only permission", async () => {
		const f = await fixture();
		const client = await f.connect("read");
		try {
			const name = "spendly_account_totals";
			const { tools } = await client.listTools();
			const advertised = tools.find((tool) => tool.name === name);
			expect(advertised?.annotations).toEqual({
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
				readOnlyHint: true,
			});
			expect(advertised?.inputSchema.additionalProperties).toBe(false);
			const active = await client.callTool({ arguments: {}, name });
			expect(active.isError).not.toBe(true);
			expect(accountTotalsSchema.parse(active.structuredContent)).toMatchObject(
				{
					accountCount: 2,
					accountsScanned: 3,
					archivedAccountsExcluded: 1,
					scope: "all_matching_accounts",
					status: "complete",
					total: { amount: 2.3, currency: "USD" },
				}
			);
			const archived = await client.callTool({
				arguments: { accountTypeId: f.liabilityTypeId, includeArchived: true },
				name,
			});
			expect(
				accountTotalsSchema.parse(archived.structuredContent)
			).toMatchObject({
				accountCount: 1,
				archivedAccountsExcluded: 0,
				status: "complete",
				total: { amount: -5, currency: "USD" },
			});
			const missing = await client.callTool({
				arguments: { accountTypeId: "not-an-id" },
				name,
			});
			expect(missing).toMatchObject({
				isError: true,
				structuredContent: { code: "RESOURCE_NOT_FOUND" },
			});
		} finally {
			await client.close();
		}
	});
	it("reads signed balances and historical entries in the preferred currency", async () => {
		const f = await fixture();
		const client = await f.connect("read");
		try {
			const unknown = accountDetailSchema.parse(
				(
					await client.callTool({
						arguments: { accountId: f.unknownAccountId },
						name: "spendly_get_account",
					})
				).structuredContent
			).account;
			expect(unknown).toMatchObject({
				currency: "USD",

				revision: 1,
			});
			const balances = accountBalancePageSchema.parse(
				(
					await client.callTool({
						arguments: {},
						name: "spendly_account_balances",
					})
				).structuredContent
			);
			expect(balances.summary).toMatchObject({
				available: true,
				currentTotals: [{ amount: 2.3, currency: "USD" }],
				openingTotals: [{ amount: 2.3, currency: "USD" }],
			});
			const liabilities = accountBalancePageSchema.parse(
				(
					await client.callTool({
						arguments: {
							accountTypeId: f.liabilityTypeId,
							includeArchived: true,
						},
						name: "spendly_account_balances",
					})
				).structuredContent
			);
			expect(liabilities.summary.currentTotals).toEqual([
				{ amount: -5, currency: "USD" },
			]);
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.accountId, { currentBalance: 0.7 });
			});
			const ledger = accountLedgerPageSchema.parse(
				(
					await client.callTool({
						arguments: { accountId: f.accountId },
						name: "spendly_account_ledger",
					})
				).structuredContent
			);
			expect(ledger.account.currentBalance).toBe(0.7);
			expect(ledger.entries[0]).toMatchObject({
				amount: 0.1,
				balanceAfter: 0.1,
				currency: "USD",
			});
			expect(ledger.entries[1]).toMatchObject({
				balanceAfter: 0.3,
				currency: "USD",
			});
			const type = accountTypeDetailSchema.parse(
				(
					await client.callTool({
						arguments: { accountTypeId: f.liabilityTypeId },
						name: "spendly_get_account_type",
					})
				).structuredContent
			).accountType;
			expect(type.usage).toMatchObject({
				archivedAccountCount: 1,
				canDelete: false,
			});
			await expect(
				client.callTool({
					arguments: {
						balanceNature: "asset",
						name: "Travel",
						operation: "create_type",
					},
					name: "spendly_prepare_account_operation",
				})
			).rejects.toThrow();
		} finally {
			await client.close();
		}
	});
	it("creates verified negative opening money atomically and recovers the immutable original result", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		try {
			const proposal = await prepare(client, {
				accountTypeId: f.liabilityTypeId,
				currency: "USD",
				date: "2026-03-15",
				makeDefault: true,
				name: "New liability",
				operation: "create_account",
				startingBalance: -0.2,
			});
			const applied = await commit(client, proposal.operationId);
			expect(applied).toMatchObject({ state: "committed" });
			await f.t.run(async (ctx) => {
				const accounts = await ctx.db
					.query("accounts")
					.withIndex("by_userId", (q) => q.eq("userId", f.userId))
					.collect();
				const account = accounts.find((row) => row.name === "New liability");
				if (!account) {
					throw new Error("Expected created account");
				}
				expect(account).not.toHaveProperty("currency");
				expect(account).toMatchObject({
					createdSource: "mcp",
					currentBalance: -0.2,
					revision: 1,
					startingBalance: -0.2,
				});
				const opening = await ctx.db
					.query("account_transactions")
					.withIndex("by_accountId_date", (q) => q.eq("accountId", account._id))
					.collect();
				expect(opening).toHaveLength(1);
				expect(opening[0]).toMatchObject({
					amount: -0.2,
					balanceAfter: -0.2,
					currencySnapshot: "USD",
					date: "2026-03-15",
					source: "mcp",
					type: "opening_balance",
				});
				expect((await ctx.db.get(f.userId))?.defaultAccountId).toBe(
					account._id
				);
				await ctx.db.patch(account._id, {
					currentBalance: 0,
					name: "Later rename",
				});
			});
			expect(await commit(client, proposal.operationId)).toEqual(applied);
			const reader = await f.connect("read");
			try {
				expect(
					accountStatusReceiptSchema.parse(
						(
							await reader.callTool({
								arguments: { operationId: proposal.operationId },
								name: "spendly_account_operation_status",
							})
						).structuredContent
					)
				).toEqual(applied);
			} finally {
				await reader.close();
			}
		} finally {
			await client.close();
		}
	});
	it("preserves omitted names/opening money while changing default and clearing type styles", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		try {
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.accountId, { name: " Cash account " });
				await ctx.db.patch(f.typeId, { name: " Cash " });
			});
			const type = await prepare(client, {
				accountTypeId: f.typeId,
				color: null,
				expectedRevision: 1,
				icon: null,
				operation: "update_type",
			});
			expect(await commit(client, type.operationId)).toMatchObject({
				state: "committed",
			});
			const metadata = await prepare(client, {
				accountId: f.accountId,
				accountTypeId: f.typeId,
				expectedRevision: 1,
				operation: "update_account",
			});
			expect(await commit(client, metadata.operationId)).toMatchObject({
				state: "committed",
			});
			const makeDefault = await prepare(client, {
				accountId: f.unknownAccountId,
				expectedRevision: 1,
				operation: "set_default_account",
			});
			expect(await commit(client, makeDefault.operationId)).toMatchObject({
				state: "committed",
			});
			await f.t.run(async (ctx) => {
				const account = await ctx.db.get(f.accountId);
				expect(account).toMatchObject({
					currency: "USD",
					currentBalance: 0.3,
					name: " Cash account ",
					startingBalance: 0.3,
				});
				const storedType = await ctx.db.get(f.typeId);
				expect(storedType?.name).toBe(" Cash ");
				expect(storedType?.color).toBeUndefined();
				expect(storedType?.icon).toBeUndefined();
				expect(storedType?.order).toBe(3);
				expect((await ctx.db.get(f.userId))?.defaultAccountId).toBe(
					f.unknownAccountId
				);
			});
		} finally {
			await client.close();
		}
	});
	it("blocks referenced nature changes and restores only missing default types without reactivation", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		try {
			const blocked = await client.callTool({
				arguments: {
					accountTypeId: f.liabilityTypeId,
					balanceNature: "asset",
					expectedRevision: 1,
					operation: "update_type",
				},
				name: "spendly_prepare_account_operation",
			});
			expect(blocked.isError).toBe(true);
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.liabilityTypeId, {
					color: "#ABCDEF",
					icon: "wallet",
					isArchived: true,
				});
			});
			const restore = await prepare(client, {
				operation: "restore_default_types",
			});
			expect(await commit(client, restore.operationId)).toMatchObject({
				state: "committed",
			});
			await f.t.run(async (ctx) => {
				expect(await ctx.db.query("account_types").collect()).toHaveLength(6);
				expect(await ctx.db.get(f.liabilityTypeId)).toMatchObject({
					balanceNature: "liability",
					color: "#ABCDEF",
					icon: "wallet",
					isArchived: true,
					order: 4,
				});
			});
			// Existing web RPC return validators must accept MCP provenance/revision fields.
			const web = f.t.withIdentity({ subject: "account-sdk-owner" });
			await expect(
				web.query(makeFunctionReference<"query">("accountTypes:list"), {
					includeArchived: true,
				})
			).resolves.toHaveLength(6);
			await expect(
				web.query(makeFunctionReference<"query">("accounts:listTransactions"), {
					accountId: f.accountId,
				})
			).resolves.toBeDefined();
		} finally {
			await client.close();
		}
	});
});
