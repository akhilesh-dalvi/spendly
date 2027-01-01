import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { makeFunctionReference } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { api } from "../_generated/api";
import { forEachSequential } from "../lib/async";
import schema from "../schema";
import { modules } from "../test.setup";
import {
	accountWriteBatchResultSchema,
	accountWriteReceiptSchema,
} from "./accountWriteContracts";
import {
	highImpactApprovalViewSchema,
	highImpactBatchResultSchema,
	highImpactReceiptSchema,
	highImpactStatusReceiptSchema,
} from "./highImpactContracts";
import {
	highImpactPreparedStamp,
	highImpactSnapshot,
} from "./highImpactOperationHelpers";
import { resolveHighImpact } from "./highImpactResolutionHelpers";
import { parseHighImpactCommand } from "./highImpactValidationHelpers";
import { cleanupExpiredRef } from "./maintenance";
import { sha256 } from "./oauth";
import { defaultPermissions } from "./permissionContracts";

const RESOURCE = "https://some.convex.site/mcp";
const getApproval = makeFunctionReference<
	"mutation",
	{ operationId: string },
	unknown
>("mcp/highImpactApproval:get");
const approve = makeFunctionReference<
	"mutation",
	{ operationId: string; snapshotHash: string },
	{ accepted: boolean }
>("mcp/highImpactApproval:approve");
const deny = makeFunctionReference<
	"mutation",
	{ operationId: string; snapshotHash: string },
	{ accepted: boolean }
>("mcp/highImpactApproval:deny");
afterEach(() => {
	vi.unstubAllEnvs();
	vi.useRealTimers();
});
// Actual local SDK/facade/private transactions and signed-claim-shaped test identities,
// not proof of deployed Clerk claims, human intent, or real ChatGPT/Claude acceptance.
const fixture = async (enabled = true) => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://clerk.test");
	for (const phase of [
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
	]) {
		vi.stubEnv(`SPENDLY_MCP_${phase}_ENABLED`, "true");
	}
	vi.stubEnv("SPENDLY_MCP_HIGH_IMPACT_ENABLED", enabled ? "true" : "false");
	const t = convexTest(schema, modules);
	const tokens = {
		high: "h".repeat(43),
		read: "r".repeat(43),
		write: "w".repeat(43),
	};
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "high-sdk-owner",
			createdAt: Date.now(),
			currency: "USD",
			email: "fixture@example.test",
			timezone: "UTC",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "high-sdk",
			createdAt: Date.now(),
			name: "Synthetic connected host",
			redirectUris: ["https://client.test/callback"],
		});
		await forEachSequential(
			["read", "write", "high"] as const,
			async (role) => {
				const scopes: Array<
					"spendly:read" | "spendly:write" | "spendly:high-impact"
				> = ["spendly:read"];
				if (role !== "read") {
					scopes.push("spendly:write");
				}
				if (role === "high") {
					scopes.push("spendly:high-impact");
				}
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
		);
		const typeId = await ctx.db.insert("account_types", {
			balanceNature: "asset",
			createdAt: Date.now(),
			name: "Cash",
			normalizedName: "cash",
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
			currentBalance: 0.3,
			isArchived: true,
			name: "Old archived",
			startingBalance: 0.4,
			userId,
		});
		const activeAccountId = await ctx.db.insert("accounts", {
			accountTypeId: typeId,
			createdAt: Date.now(),
			currency: "USD",
			currentBalance: 0.3,
			name: "Active",
			startingBalance: 0.3,
			userId,
		});
		const toAccountId = await ctx.db.insert("accounts", {
			accountTypeId: typeId,
			createdAt: Date.now(),
			currency: "USD",
			currentBalance: 0.2,
			name: "Destination",
			startingBalance: 0.2,
			userId,
		});
		await ctx.db.patch(userId, { defaultAccountId: activeAccountId });
		const cycleId = await ctx.db.insert("expense_cycles", {
			createdAt: Date.now(),
			endDate: "2026-02-01",
			name: "January",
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
			name: "Needs",
			order: 0,
			userId,
		});
		const categoryId = await ctx.db.insert("categories", {
			categoryTypeId,
			createdAt: Date.now(),
			cycleId,
			name: "Food",
			order: 0,
			userId,
		});
		const emptyCategoryId = await ctx.db.insert("categories", {
			createdAt: Date.now(),
			cycleId: emptyCycleId,
			isHidden: true,
			name: "Hidden empty",
			order: 0,
			userId,
		});
		const tagId = await ctx.db.insert("tags", {
			createdAt: Date.now(),
			name: "Work",
			userId,
		});
		const expenseId = await ctx.db.insert("expenses", {
			accountId,
			amount: 0.1,
			categoryId,
			createdAt: Date.now(),
			currencySnapshot: "USD",
			cycleId,
			date: "2026-01-15",
			spentOn: "Lunch",
			tagIds: [tagId],
			userId,
		});
		const ledgerId = await ctx.db.insert("account_transactions", {
			accountId,
			amount: -0.1,
			balanceAfter: 0.3,
			createdAt: Date.now(),
			currencySnapshot: "USD",
			date: "2026-01-15",
			expenseId,
			source: "mcp",
			type: "expense",
			userId,
		});
		return {
			accountId,
			activeAccountId,
			categoryId,
			categoryTypeId,
			cycleId,
			emptyCategoryId,
			emptyCycleId,
			expenseId,
			ledgerId,
			tagId,
			toAccountId,
			typeId,
			unusedTypeId,
			userId,
		};
	});
	const connect = async (role: "read" | "write" | "high") => {
		const client = new Client(
			{ name: "high-sdk", version: "1.0.0" },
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
	const web = t.withIdentity({
		azp: "https://spendly.test",
		issuer: "https://clerk.test",
		subject: "high-sdk-owner",
	});
	const approveOperation = async (operationId: string) => {
		const view = highImpactApprovalViewSchema.parse(
			await web.mutation(getApproval, { operationId })
		);
		const decision = await web.mutation(approve, {
			operationId,
			snapshotHash: view.snapshotHash,
		});
		if (!decision.accepted) {
			throw new Error("Expected accepted browser approval fixture");
		}
		return view;
	};
	return { t, ...ids, approveOperation, connect, web };
};
const prepare = async (client: Client, input: Record<string, unknown>) => {
	const response = await client.callTool({
		arguments: input,
		name: "spendly_prepare_high_impact_operation",
	});
	const output = z
		.strictObject({
			approvalUrl: z.string().url(),
			receipt: highImpactReceiptSchema,
		})
		.parse(response.structuredContent);
	const { receipt } = output;
	if (
		output.approvalUrl !==
		`https://spendly.test/mcp/approve/${receipt.operationId}`
	) {
		throw new Error("Unexpected approval link in preparation");
	}
	return receipt;
};
const commit = async (client: Client, operationId: string) =>
	highImpactBatchResultSchema.parse(
		(
			await client.callTool({
				arguments: { operationIds: [operationId] },
				name: "spendly_commit_high_impact_operations",
			})
		).structuredContent
	).results[0];
const status = async (client: Client, operationId: string) =>
	highImpactReceiptSchema.parse(
		(
			await client.callTool({
				arguments: { operationId },
				name: "spendly_high_impact_operation_status",
			})
		).structuredContent
	);

const openInrAccount = async (
	client: Client,
	accountTypeId: string,
	name: string,
	startingBalance: number
) => {
	const { operationId } = accountWriteReceiptSchema.parse(
		(
			await client.callTool({
				arguments: {
					accountTypeId,
					currency: "INR",
					date: "2026-01-02",
					name,
					operation: "create_account",
					startingBalance,
				},
				name: "spendly_prepare_account_operation",
			})
		).structuredContent
	);
	const { results } = accountWriteBatchResultSchema.parse(
		(
			await client.callTool({
				arguments: { operationIds: [operationId] },
				name: "spendly_commit_account_operations",
			})
		).structuredContent
	);
	const [result] = results;
	if (result?.state !== "committed" || !result.result?.entityId) {
		throw new Error("Expected an account with recorded opening money");
	}
	return result.result.entityId;
};

const transferInput = (f: Awaited<ReturnType<typeof fixture>>) => ({
	amount: 0.4,
	date: "2026-01-05",
	expectedFromRevision: 1,
	expectedToRevision: 1,
	fromAccountId: f.activeAccountId,
	operation: "transfer",
	toAccountId: f.toAccountId,
});

const setBalancePolicy = async (
	f: Awaited<ReturnType<typeof fixture>>,
	balances: "allow" | "review" | "blocked"
) => {
	const connection = await f.t.run(async ({ db }) => {
		const rows = await db.query("mcp_connections").collect();
		return rows.find((row) => row.scopes.includes("spendly:high-impact"));
	});
	if (!connection) {
		throw new Error("Missing fixture connection");
	}
	await f.web.mutation(api.mcp.connections.updatePermissions, {
		connectionId: connection._id,
		expectedRevision: 1,
		permissions: { ...defaultPermissions("full"), balances },
	});
};

describe("Phase 8 trusted approval and high-impact SDK", () => {
	it("returns in-chat authorization without an approval URL and enforces later blocking over HTTP", async () => {
		const f = await fixture();
		const connection = await f.t.run(async (ctx) => {
			const rows = await ctx.db.query("mcp_connections").collect();
			return rows.find((row) => row.scopes.includes("spendly:high-impact"));
		});
		if (!connection) {
			throw new Error("Missing fixture connection");
		}
		const update = makeFunctionReference<"mutation">(
			"mcp/connections:updatePermissions"
		);
		await f.web.mutation(update, {
			connectionId: connection._id,
			expectedRevision: 1,
			permissions: defaultPermissions("full"),
		});
		const client = await f.connect("high");
		try {
			const response = await client.callTool({
				arguments: {
					accountTypeId: f.unusedTypeId,
					expectedRevision: 1,
					operation: "delete_account_type",
				},
				name: "spendly_prepare_high_impact_operation",
			});
			const output = z
				.strictObject({ receipt: highImpactReceiptSchema })
				.parse(response.structuredContent);
			expect(output.receipt.approvalMode).toBe("allow");
			expect(await commit(client, output.receipt.operationId)).toMatchObject({
				state: "committed",
			});
			await f.web.mutation(update, {
				connectionId: connection._id,
				expectedRevision: 2,
				permissions: {
					...defaultPermissions("full"),
					deleteRecords: "blocked",
				},
			});
			const denied = await client.callTool({
				arguments: {
					expectedRevision: 1,
					operation: "delete_tag",
					tagId: f.tagId,
				},
				name: "spendly_prepare_high_impact_operation",
			});
			expect(denied.isError).toBe(true);
			expect(denied.structuredContent).toMatchObject({
				code: "HIGH_IMPACT_PERMISSION_REQUIRED",
			});
		} finally {
			await client.close();
		}
	});
	it.each([true, false])(
		"advertises full consent on initial OAuth only when available (enabled=%s)",
		async (enabled) => {
			const { t } = await fixture(enabled);
			const response = await t.fetch("/mcp", { body: "{}", method: "POST" });
			expect(response.status).toBe(401);
			expect(response.headers.get("WWW-Authenticate")).toContain(
				enabled
					? 'scope="spendly:read spendly:write spendly:high-impact"'
					: 'scope="spendly:read"'
			);
			await expect(response.json()).resolves.toEqual({
				code: "AUTHENTICATION_REQUIRED",
			});
		}
	);
	it("cleans expired high-impact receipts without dropping live approvals or financial history", async () => {
		const f = await fixture();
		const client = await f.connect("high");
		try {
			const expired = await prepare(client, {
				accountTypeId: f.unusedTypeId,
				expectedRevision: 1,
				operation: "delete_account_type",
			});
			await f.approveOperation(expired.operationId);
			expect(await commit(client, expired.operationId)).toMatchObject({
				state: "committed",
			});
			const live = await prepare(client, {
				expectedRevision: 1,
				operation: "delete_tag",
				tagId: f.tagId,
			});
			await f.t.run(async (ctx) => {
				const operation = await ctx.db
					.query("mcp_high_impact_operations")
					.withIndex("by_operationId", (q) =>
						q.eq("operationId", expired.operationId)
					)
					.unique();
				if (!operation) {
					throw new Error("Expected committed high-impact receipt");
				}
				await ctx.db.patch(operation._id, { expiresAt: Date.now() - 1 });
			});
			expect((await f.t.mutation(cleanupExpiredRef, {})).deleted).toBe(1);
			await f.t.run(async (ctx) => {
				const remaining = await ctx.db
					.query("mcp_high_impact_operations")
					.collect();
				expect(remaining).toHaveLength(1);
				expect(remaining[0].operationId).toBe(live.operationId);
				expect(await ctx.db.get(f.tagId)).not.toBeNull();
				expect(await ctx.db.get(f.expenseId)).not.toBeNull();
				expect(
					await ctx.db.query("account_transactions").collect()
				).toHaveLength(1);
			});
		} finally {
			await client.close();
		}
	});
	it("gates the 50-tool catalog and never promotes ordinary write permission", async () => {
		const f = await fixture(false);
		const off = await f.connect("write");
		try {
			expect(
				(await off.listTools()).tools.map((tool) => tool.name)
			).not.toContain("spendly_prepare_high_impact_operation");
		} finally {
			await off.close();
		}
		vi.stubEnv("SPENDLY_MCP_HIGH_IMPACT_ENABLED", "true");
		const high = await f.connect("high");
		try {
			expect((await high.listTools()).tools).toHaveLength(50);
		} finally {
			await high.close();
		}
		await forEachSequential(["read", "write"] as const, async (role) => {
			const client = await f.connect(role);
			try {
				await expect(
					client.callTool({
						arguments: {
							expectedRevision: 1,
							expenseId: f.expenseId,
							operation: "delete_expense",
						},
						name: "spendly_prepare_high_impact_operation",
					})
				).rejects.toThrow();
			} finally {
				await client.close();
			}
		});
	});
	it("requires trusted browser identity and exact approval before refund/deletion, then replays once", async () => {
		const f = await fixture();
		const client = await f.connect("high");
		try {
			const operation = await prepare(client, {
				expectedRevision: 1,
				expenseId: f.expenseId,
				operation: "delete_expense",
			});
			expect(await commit(client, operation.operationId)).toMatchObject({
				errorCode: "APPROVAL_REQUIRED",
				state: "prepared",
			});
			const view = highImpactApprovalViewSchema.parse(
				await f.web.mutation(getApproval, {
					operationId: operation.operationId,
				})
			);
			await expect(
				f.t.mutation(approve, {
					operationId: operation.operationId,
					snapshotHash: view.snapshotHash,
				})
			).rejects.toThrow();
			const forged = f.t.withIdentity({
				azp: "https://not-spendly.test",
				issuer: "https://clerk.test",
				subject: "high-sdk-owner",
			});
			await expect(
				forged.mutation(approve, {
					operationId: operation.operationId,
					snapshotHash: view.snapshotHash,
				})
			).rejects.toThrow();
			expect(
				(
					await client.callTool({
						arguments: {
							confirmed: true,
							expectedRevision: 1,
							expenseId: f.expenseId,
							operation: "delete_expense",
						},
						name: "spendly_prepare_high_impact_operation",
					})
				).isError
			).toBe(true);
			await f.approveOperation(operation.operationId);
			const saved = await commit(client, operation.operationId);
			expect(saved).toMatchObject({ state: "committed" });
			await f.t.run(async (ctx) => {
				expect(await ctx.db.get(f.expenseId)).toBeNull();
				expect((await ctx.db.get(f.accountId))?.currentBalance).toBe(0.4);
				const ledger = await ctx.db.query("account_transactions").collect();
				expect(ledger).toHaveLength(2);
				expect(ledger.find((row) => row._id !== f.ledgerId)).toMatchObject({
					amount: 0.1,
					currencySnapshot: "USD",
					expenseId: f.expenseId,
					source: "mcp",
				});
			});
			expect(await commit(client, operation.operationId)).toEqual(saved);
			const reader = await f.connect("read");
			try {
				expect(
					highImpactStatusReceiptSchema.parse(
						(
							await reader.callTool({
								arguments: { operationId: operation.operationId },
								name: "spendly_high_impact_operation_status",
							})
						).structuredContent
					)
				).toMatchObject({ result: { changed: true }, state: "committed" });
			} finally {
				await reader.close();
			}
		} finally {
			await client.close();
		}
	});
	it("preserves balances while detaching category/type/tag associations and rejects used deletion", async () => {
		const f = await fixture();
		const client = await f.connect("high");
		try {
			expect(
				(
					await client.callTool({
						arguments: {
							cycleId: f.cycleId,
							expectedRevision: 1,
							operation: "delete_cycle",
						},
						name: "spendly_prepare_high_impact_operation",
					})
				).isError
			).toBe(true);
			expect(
				(
					await client.callTool({
						arguments: {
							accountTypeId: f.typeId,
							expectedRevision: 1,
							operation: "delete_account_type",
						},
						name: "spendly_prepare_high_impact_operation",
					})
				).isError
			).toBe(true);
			const inputs = [
				{
					categoryTypeId: f.categoryTypeId,
					expectedRevision: 1,
					operation: "delete_category_type",
				},
				{
					categoryId: f.categoryId,
					expectedRevision: 2,
					operation: "delete_category",
				},
				{ expectedRevision: 1, operation: "delete_tag", tagId: f.tagId },
				{
					accountTypeId: f.unusedTypeId,
					expectedRevision: 1,
					operation: "delete_account_type",
				},
				{
					cycleId: f.emptyCycleId,
					expectedRevision: 1,
					operation: "delete_cycle",
				},
			];
			await forEachSequential(inputs, async (input) => {
				const operation = await prepare(client, input);
				await f.approveOperation(operation.operationId);
				expect(await commit(client, operation.operationId)).toMatchObject({
					state: "committed",
				});
			});
			await f.t.run(async (ctx) => {
				const expense = await ctx.db.get(f.expenseId);
				expect(expense).toMatchObject({
					accountId: f.accountId,
					amount: 0.1,
					cycleId: f.cycleId,
					spentOn: "Lunch",
				});
				expect(expense?.categoryId).toBeUndefined();
				expect(expense?.tagIds ?? []).toEqual([]);
				expect((await ctx.db.get(f.accountId))?.currentBalance).toBe(0.3);
				expect(
					await ctx.db.query("account_transactions").collect()
				).toHaveLength(1);
				expect(await ctx.db.get(f.emptyCategoryId)).toBeNull();
			});
		} finally {
			await client.close();
		}
	});
	it("archives/reactivates without restoring defaults or rewriting balances", async () => {
		const f = await fixture();
		const client = await f.connect("high");
		try {
			const inputs = [
				{
					accountId: f.activeAccountId,
					expectedRevision: 1,
					isArchived: true,
					operation: "set_account_archived",
				},
				{
					accountId: f.activeAccountId,
					expectedRevision: 2,
					isArchived: false,
					operation: "set_account_archived",
				},
				{
					accountTypeId: f.typeId,
					expectedRevision: 1,
					isArchived: true,
					operation: "set_account_type_archived",
				},
				{
					accountTypeId: f.typeId,
					expectedRevision: 2,
					isArchived: false,
					operation: "set_account_type_archived",
				},
			];
			await forEachSequential(inputs, async (input) => {
				const operation = await prepare(client, input);
				await f.approveOperation(operation.operationId);
				expect(await commit(client, operation.operationId)).toMatchObject({
					state: "committed",
				});
			});
			await f.t.run(async (ctx) => {
				expect((await ctx.db.get(f.userId))?.defaultAccountId).toBeUndefined();
				expect(await ctx.db.get(f.activeAccountId)).toMatchObject({
					currentBalance: 0.3,
					isArchived: false,
					startingBalance: 0.3,
				});
				expect(await ctx.db.get(f.typeId)).toMatchObject({ isArchived: false });
				expect(
					await ctx.db.query("account_transactions").collect()
				).toHaveLength(1);
			});
		} finally {
			await client.close();
		}
	});
	it("records Cash at 1,000 INR with one backdated adjustment and recovers the same receipt", async () => {
		const f = await fixture();
		await f.web.mutation(api.users.updateCurrency, { currency: "INR" });
		const accountId = await f.t.run(async (ctx) => {
			const now = Date.now();
			const cashId = await ctx.db.insert("accounts", {
				accountTypeId: f.typeId,
				createdAt: now,
				currency: "INR",
				currentBalance: 650,
				name: "Cash",
				startingBalance: 1000,
				userId: f.userId,
			});
			const ledgerFields = {
				accountId: cashId,
				createdAt: now,
				currencySnapshot: "INR",
				source: "mcp" as const,
				userId: f.userId,
			};
			await ctx.db.insert("account_transactions", {
				...ledgerFields,
				amount: 1000,
				balanceAfter: 1000,
				date: "2026-01-02",
				type: "opening_balance",
			});
			await ctx.db.insert("account_transactions", {
				...ledgerFields,
				amount: -350,
				balanceAfter: 650,
				date: "2026-01-15",
				type: "manual_adjustment",
			});
			return cashId;
		});
		const readLedger = () =>
			f.web.query(api.accounts.listTransactions, { accountId });
		const originalLedger = await readLedger();
		const accountsBefore = await f.web.query(api.accounts.list, {});
		const client = await f.connect("high");
		try {
			const prepared = await prepare(client, {
				accountId,
				actualBalance: 1000,
				date: "2026-01-10",
				expectedRevision: 1,
				note: "Counted cash",
				operation: "reconcile_account",
			});
			expect(prepared).toMatchObject({
				approvalMode: "review",
				proposal: {
					balances: [
						{
							accountId,
							after: 1000,
							before: 650,
							currency: "INR",
							delta: 350,
						},
					],
					date: "2026-01-10",
					note: "Counted cash",
				},
				state: "prepared",
			});
			const { operationId } = prepared;
			expect(await commit(client, operationId)).toMatchObject({
				errorCode: "APPROVAL_REQUIRED",
			});
			const view = await f.approveOperation(operationId);
			expect(view.proposal).toEqual(prepared.proposal);
			expect(view.proposal.effects.join(" ")).toContain(
				"A backdated entry adjusts the current balance; it does not reconstruct the balance on that date."
			);
			expect(await readLedger()).toEqual(originalLedger);

			const saved = await commit(client, operationId);
			const receipt = highImpactReceiptSchema.parse(
				(
					await client.callTool({
						arguments: { operationId },
						name: "spendly_high_impact_operation_status",
					})
				).structuredContent
			);
			expect(saved).toEqual({
				errorCode: null,
				operationId,
				state: "committed",
			});
			expect(receipt).toMatchObject({
				operationId,
				proposal: prepared.proposal,
				result: { changed: true, source: "mcp", transferId: null },
				state: "committed",
			});
			expect(await commit(client, operationId)).toEqual(saved);
			const ledger = await readLedger();
			const adjustmentId = receipt.result?.ledgerTransactionIds[0];
			expect(receipt.result?.ledgerTransactionIds).toHaveLength(1);
			expect(ledger.find(({ _id }) => _id === adjustmentId)).toMatchObject({
				amount: 350,
				balanceAfter: 1000,
				currencySnapshot: "INR",
				date: "2026-01-10",
				note: "Counted cash",
				source: "mcp",
				type: "manual_adjustment",
			});
			expect(ledger.filter(({ _id }) => _id !== adjustmentId)).toEqual(
				originalLedger
			);
			const accounts = await f.web.query(api.accounts.list, {});
			expect(accounts.find(({ _id }) => _id === accountId)).toMatchObject({
				currentBalance: 1000,
				startingBalance: 1000,
			});
			expect(accounts.filter(({ _id }) => _id !== accountId)).toEqual(
				accountsBefore.filter(({ _id }) => _id !== accountId)
			);
			expect(
				(await f.web.query(api.accounts.getSummary)).accounts.find(
					({ isDefault }) => isDefault
				)?._id
			).toBe(f.activeAccountId);
		} finally {
			await client.close();
		}
	});

	it.each(["allow", "review", "blocked"] as const)(
		"honors the saved %s balance permission without a conflicting negative-balance warning",
		async (balances) => {
			const f = await fixture();
			const connection = await f.t.run(async (ctx) => {
				const rows = await ctx.db.query("mcp_connections").collect();
				return rows.find((row) => row.scopes.includes("spendly:high-impact"));
			});
			if (!connection) {
				throw new Error("Missing fixture connection");
			}
			await f.web.mutation(api.mcp.connections.updatePermissions, {
				connectionId: connection._id,
				expectedRevision: 1,
				permissions: { ...defaultPermissions("full"), balances },
			});
			const client = await f.connect("high");
			try {
				const response = await client.callTool({
					arguments: {
						accountId: f.activeAccountId,
						actualBalance: -0.1,
						date: "2026-01-10",
						expectedRevision: 1,
						operation: "reconcile_account",
					},
					name: "spendly_prepare_high_impact_operation",
				});
				if (balances === "blocked") {
					expect(response.isError).toBe(true);
					expect(response.structuredContent).toMatchObject({
						code: "HIGH_IMPACT_PERMISSION_REQUIRED",
					});
					return;
				}
				const { approvalUrl, receipt } = z
					.strictObject({
						approvalUrl: z.string().url().optional(),
						receipt: highImpactReceiptSchema,
					})
					.parse(response.structuredContent);
				expect(receipt).toMatchObject({
					approvalMode: balances,
					proposal: {
						balances: [
							{ after: -0.1, before: 0.3, currency: "USD", delta: -0.4 },
						],
						note: null,
						warnings: [
							{
								code: "NEGATIVE_BALANCE",
								message: expect.stringContaining("negative"),
							},
						],
					},
				});
				expect(receipt.proposal.warnings[0]?.message).toContain(
					"saved approval setting"
				);
				if (balances === "review") {
					expect(approvalUrl).toBe(
						`https://spendly.test/mcp/approve/${receipt.operationId}`
					);
					expect(await commit(client, receipt.operationId)).toMatchObject({
						errorCode: "APPROVAL_REQUIRED",
					});
					await f.approveOperation(receipt.operationId);
				} else {
					expect(approvalUrl).toBeUndefined();
				}
				expect(await commit(client, receipt.operationId)).toMatchObject({
					state: "committed",
				});
			} finally {
				await client.close();
			}
		}
	);

	it("records the approved 300 INR transfer once, with both ledger links and the chosen date and note", async () => {
		const f = await fixture();
		await f.web.mutation(api.users.updateCurrency, { currency: "INR" });
		const client = await f.connect("high");
		try {
			const cashId = await openInrAccount(client, f.typeId, "Cash", 1000);
			const savingsId = await openInrAccount(client, f.typeId, "Savings", 200);
			const readLedger = () => f.web.query(api.accounts.listTransactions, {});
			const originalLedger = await readLedger();
			const receipt = await prepare(client, {
				...transferInput(f),
				amount: 300,
				fromAccountId: cashId,
				note: "Move to savings",
				toAccountId: savingsId,
			});
			expect(receipt.proposal).toMatchObject({
				balances: [
					{
						accountId: cashId,
						after: 700,
						before: 1000,
						currency: "INR",
						delta: -300,
					},
					{
						accountId: savingsId,
						after: 500,
						before: 200,
						currency: "INR",
						delta: 300,
					},
				],
				date: "2026-01-05",
				note: "Move to savings",
				warnings: [],
			});
			const { operationId } = receipt;
			expect(await commit(client, operationId)).toMatchObject({
				errorCode: "APPROVAL_REQUIRED",
				state: "prepared",
			});
			expect(await readLedger()).toEqual(originalLedger);
			const view = await f.approveOperation(operationId);
			expect(view.proposal).toEqual(receipt.proposal);
			expect(view.proposal.effects.join(" ")).toContain(
				"A backdated transfer adjusts current balances; it does not reconstruct balances on that date."
			);
			const saved = await commit(client, operationId);
			expect(saved).toEqual({
				errorCode: null,
				operationId,
				state: "committed",
			});
			const recovered = await status(client, operationId);
			expect(recovered.proposal).toEqual(receipt.proposal);
			expect(recovered.state).toBe("committed");
			expect(await commit(client, operationId)).toEqual(saved);
			expect(await status(client, operationId)).toEqual(recovered);
			const { result } = recovered;
			expect(result?.ledgerTransactionIds).toHaveLength(2);
			expect(result?.transferId).toEqual(expect.any(String));
			const ledger = await readLedger();
			const signedEffects = result?.ledgerTransactionIds.map((id) =>
				ledger.find(({ _id }) => _id === id)
			);
			const common = {
				currencySnapshot: "INR",
				date: "2026-01-05",
				note: "Move to savings",
				source: "mcp",
				transferId: result?.transferId,
			};
			expect(signedEffects).toMatchObject([
				{
					...common,
					accountId: cashId,
					amount: -300,
					balanceAfter: 700,
					type: "transfer_out",
				},
				{
					...common,
					accountId: savingsId,
					amount: 300,
					balanceAfter: 500,
					type: "transfer_in",
				},
			]);
			expect(
				ledger.filter(({ _id }) => !result?.ledgerTransactionIds.includes(_id))
			).toEqual(originalLedger);
			const accounts = await f.web.query(api.accounts.list, {});
			expect(accounts.find(({ _id }) => _id === cashId)).toMatchObject({
				currentBalance: 700,
				startingBalance: 1000,
			});
			expect(accounts.find(({ _id }) => _id === savingsId)).toMatchObject({
				currentBalance: 500,
				startingBalance: 200,
			});
			const summary = await f.web.query(api.accounts.getSummary);
			expect(
				summary.accounts
					.filter(({ isDefault }) => isDefault)
					.map(({ _id }) => _id)
			).toEqual([f.activeAccountId]);
			expect(
				await f.t.run(
					async ({ db }) => await db.query("account_transfers").collect()
				)
			).toMatchObject([
				{
					_id: result?.transferId,
					amount: 300,
					date: "2026-01-05",
					fromAccountId: cashId,
					note: "Move to savings",
					source: "mcp",
					toAccountId: savingsId,
				},
			]);
		} finally {
			await client.close();
		}
	});

	it.each(["allow", "review", "blocked"] as const)(
		"uses the saved %s policy for a transfer that leaves a negative balance",
		async (mode) => {
			const f = await fixture();
			await setBalancePolicy(f, mode);
			const client = await f.connect("high");
			try {
				expect(client.getInstructions()).toContain(
					"Follow the receipt approvalMode"
				);
				expect(client.getInstructions()).not.toContain(
					"scope AND a short-lived single-use approval"
				);
				const response = await client.callTool({
					arguments: transferInput(f),
					name: "spendly_prepare_high_impact_operation",
				});
				if (mode === "blocked") {
					expect(response.isError).toBe(true);
					expect(response.structuredContent).toMatchObject({
						code: "HIGH_IMPACT_PERMISSION_REQUIRED",
					});
					expect(
						await f.t.run(
							async ({ db }) => await db.query("account_transfers").collect()
						)
					).toEqual([]);
					return;
				}
				const { approvalUrl, receipt } = z
					.strictObject({
						approvalUrl: z.string().url().optional(),
						receipt: highImpactReceiptSchema,
					})
					.parse(response.structuredContent);
				expect(receipt).toMatchObject({
					approvalMode: mode,
					proposal: {
						balances: [{ after: -0.1, currency: "USD" }, { after: 0.6 }],
						note: null,
						warnings: [
							{
								code: "NEGATIVE_BALANCE",
								message: expect.stringContaining("saved approval setting"),
							},
						],
					},
				});
				if (mode === "review") {
					expect(approvalUrl).toBe(
						`https://spendly.test/mcp/approve/${receipt.operationId}`
					);
					expect(await commit(client, receipt.operationId)).toMatchObject({
						errorCode: "APPROVAL_REQUIRED",
					});
					await f.approveOperation(receipt.operationId);
				} else {
					expect(approvalUrl).toBeUndefined();
				}
				expect(await commit(client, receipt.operationId)).toMatchObject({
					state: "committed",
				});
			} finally {
				await client.close();
			}
		}
	);

	it("can still approve and recover a transfer prepared with the old disclosure", async () => {
		const f = await fixture();
		const client = await f.connect("high");
		try {
			const { operationId } = await prepare(client, transferInput(f));
			// Model a persisted pre-change receipt without changing its inputs or financial evidence.
			await f.t.run(async (ctx) => {
				const user = await ctx.db.get(f.userId);
				const operation = await ctx.db
					.query("mcp_high_impact_operations")
					.withIndex("by_operationId", (q) => q.eq("operationId", operationId))
					.unique();
				if (!(user && operation)) {
					throw new Error("Missing prepared transfer or owner fixture");
				}
				const legacy = await resolveHighImpact(
					ctx,
					user,
					parseHighImpactCommand(operation.input),
					operation.createdAt,
					{
						legacyTransferCopy: true,
					}
				);
				const previous = {
					...operation,
					proposal: legacy.proposal,
					snapshotHash: await highImpactSnapshot(
						f.userId,
						operation.connectionId,
						legacy.fingerprint
					),
				};
				await ctx.db.patch(operation._id, {
					preparedFingerprint: await highImpactPreparedStamp(previous),
					proposal: previous.proposal,
					snapshotHash: previous.snapshotHash,
				});
			});
			expect(await commit(client, operationId)).toMatchObject({
				errorCode: "APPROVAL_REQUIRED",
			});
			const view = await f.approveOperation(operationId);
			expect(view.proposal.effects).toHaveLength(1);
			expect(view.proposal.warnings[0]?.message).toBe(
				"The listed signed resulting balance is negative. Review and explicitly approve this exact effect in the browser."
			);
			const committed = await commit(client, operationId);
			expect(committed).toMatchObject({ state: "committed" });
			expect(await status(client, operationId)).toMatchObject({
				proposal: view.proposal,
				state: "committed",
			});
			expect(await commit(client, operationId)).toEqual(committed);
			expect(
				await f.t.run(
					async ({ db }) => await db.query("account_transfers").collect()
				)
			).toHaveLength(1);
		} finally {
			await client.close();
		}
	});

	it.each(["Web source", "CLI destination"] as const)(
		"rejects the same approved transfer after a native %s balance change",
		async (side) => {
			const f = await fixture();
			const client = await f.connect("high");
			try {
				const { operationId } = await prepare(client, transferInput(f));
				await f.approveOperation(operationId);
				const adjustment = { date: "2026-01-06", newBalance: 0.9 };
				if (side === "Web source") {
					await f.web.mutation(api.accounts.updateBalance, {
						...adjustment,
						accountId: f.activeAccountId,
					});
				} else {
					await f.web.mutation(api.cli.v1.accounts.adjustBalance, {
						...adjustment,
						accountId: f.toAccountId,
						expectedPreferredCurrency: "USD",
						expectedRevision: 1,
						idempotencyKey: "adjust-destination",
					});
				}
				const accountsAfterNative = await f.web.query(api.accounts.list, {});
				const ledgerAfterNative = await f.web.query(
					api.accounts.listTransactions,
					{}
				);
				const failed = await commit(client, operationId);
				expect(failed).toEqual({
					errorCode: "REVISION_CONFLICT",
					operationId,
					state: "failed",
				});
				expect(await status(client, operationId)).toMatchObject({
					...failed,
					result: null,
				});
				expect(await commit(client, operationId)).toEqual(failed);
				expect(await f.web.query(api.accounts.list, {})).toEqual(
					accountsAfterNative
				);
				expect(await f.web.query(api.accounts.listTransactions, {})).toEqual(
					ledgerAfterNative
				);
				expect(
					await f.t.run(
						async ({ db }) => await db.query("account_transfers").collect()
					)
				).toEqual([]);
			} finally {
				await client.close();
			}
		}
	);

	it("records exact reconciliation and paired internal transfer only after browser review", async () => {
		const f = await fixture();
		const client = await f.connect("high");
		try {
			const reconcile = await prepare(client, {
				accountId: f.activeAccountId,
				actualBalance: 0.5,
				date: "2026-01-10",
				expectedRevision: 1,
				note: "Counted",
				operation: "reconcile_account",
			});
			await f.approveOperation(reconcile.operationId);
			expect(await commit(client, reconcile.operationId)).toMatchObject({
				state: "committed",
			});
			const transfer = await prepare(client, {
				amount: 0.2,
				date: "2026-01-05",
				expectedFromRevision: 2,
				expectedToRevision: 1,
				fromAccountId: f.activeAccountId,
				note: "Internal",
				operation: "transfer",
				toAccountId: f.toAccountId,
			});
			await f.approveOperation(transfer.operationId);
			expect(await commit(client, transfer.operationId)).toMatchObject({
				state: "committed",
			});
			await f.t.run(async (ctx) => {
				expect((await ctx.db.get(f.activeAccountId))?.currentBalance).toBe(0.3);
				expect((await ctx.db.get(f.toAccountId))?.currentBalance).toBe(0.4);
				const ledger = await ctx.db.query("account_transactions").collect();
				expect(ledger).toHaveLength(4);
				expect(
					ledger.find((row) => row.type === "manual_adjustment")
				).toMatchObject({
					amount: 0.2,
					balanceAfter: 0.5,
					currencySnapshot: "USD",
				});
				expect(ledger.find((row) => row.type === "transfer_out")).toMatchObject(
					{ amount: -0.2, currencySnapshot: "USD" }
				);
				expect(ledger.find((row) => row.type === "transfer_in")).toMatchObject({
					amount: 0.2,
					currencySnapshot: "USD",
				});
				expect(await ctx.db.query("account_transfers").collect()).toHaveLength(
					1
				);
			});
		} finally {
			await client.close();
		}
	});
	it.each([
		{
			caseName: "Web saves in the preferred currency",
			delta: 0.5,
			mode: "web",
			newBalance: 0.8,
		},
		{
			caseName: "Web rejects a non-finite target",
			error: "INVALID_BALANCE",
			mode: "web",
			newBalance: Number.POSITIVE_INFINITY,
		},
		{
			caseName: "CLI saves in the preferred currency",
			delta: 0.5,
			expectedPreferredCurrency: "EUR",
			mode: "cli",
			newBalance: 0.8,
		},
		{
			caseName: "CLI rejects an out-of-date preference",
			error: "PREFERRED_CURRENCY_CONFLICT",
			expectedPreferredCurrency: "USD",
			mode: "cli",
			newBalance: 0.8,
		},
	])(
		"only a saved native adjustment changes the revision of the approved account: $caseName",
		async ({ delta, error, expectedPreferredCurrency, mode, newBalance }) => {
			const f = await fixture();
			const client = await f.connect("high");
			try {
				await f.web.mutation(api.users.updateCurrency, { currency: "EUR" });
				const stale = await prepare(client, {
					accountId: f.activeAccountId,
					actualBalance: 0.6,
					date: "2026-01-10",
					expectedRevision: 1,
					operation: "reconcile_account",
				});
				await f.approveOperation(stale.operationId);
				const adjustment = {
					accountId: f.activeAccountId,
					date: "2026-01-11",
					newBalance,
				};
				const adjust = () =>
					mode === "web"
						? f.web.mutation(api.accounts.updateBalance, adjustment)
						: f.web.mutation(api.cli.v1.accounts.adjustBalance, {
								...adjustment,
								expectedPreferredCurrency,
								expectedRevision: 1,
								idempotencyKey: "native-adjustment",
							});
				if (error) {
					await expect(adjust()).rejects.toThrow(error);
					expect(
						await f.web.query(api.accounts.listTransactions, {
							accountId: f.activeAccountId,
						})
					).toEqual([]);
					expect(await commit(client, stale.operationId)).toMatchObject({
						state: "committed",
					});
					return;
				}
				await adjust();
				expect(await commit(client, stale.operationId)).toMatchObject({
					errorCode: "REVISION_CONFLICT",
					state: "failed",
				});
				const ledger = await f.web.query(api.accounts.listTransactions, {
					accountId: f.activeAccountId,
				});
				expect(ledger).toMatchObject([
					{
						amount: delta,
						balanceAfter: newBalance,
						source: mode,
						type: "manual_adjustment",
					},
				]);
			} finally {
				await client.close();
			}
		}
	);

	it("invalidates changed approved targets and preserves durable denial without effects", async () => {
		const f = await fixture();
		const client = await f.connect("high");
		try {
			const stale = await prepare(client, {
				accountId: f.activeAccountId,
				actualBalance: 0.6,
				date: "2026-01-10",
				expectedRevision: 1,
				operation: "reconcile_account",
			});
			await f.approveOperation(stale.operationId);
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.activeAccountId, { name: "Changed in web" });
			});
			expect(await commit(client, stale.operationId)).toMatchObject({
				errorCode: "REVISION_CONFLICT",
				state: "failed",
			});
			const rejected = await prepare(client, {
				expectedRevision: 1,
				operation: "delete_tag",
				tagId: f.tagId,
			});
			const view = highImpactApprovalViewSchema.parse(
				await f.web.mutation(getApproval, { operationId: rejected.operationId })
			);
			expect(
				await f.web.mutation(deny, {
					operationId: rejected.operationId,
					snapshotHash: view.snapshotHash,
				})
			).toEqual({ accepted: true });
			expect(await commit(client, rejected.operationId)).toMatchObject({
				errorCode: "APPROVAL_DENIED",
				state: "failed",
			});
			await f.t.run(async (ctx) => {
				expect((await ctx.db.get(f.activeAccountId))?.currentBalance).toBe(0.3);
				expect(await ctx.db.get(f.tagId)).not.toBeNull();
				expect(
					await ctx.db.query("account_transactions").collect()
				).toHaveLength(1);
			});
		} finally {
			await client.close();
		}
	});
	it("can report unknown/stopped batch outcomes without losing earlier summaries", () => {
		expect(
			highImpactBatchResultSchema.safeParse({
				results: [
					{ errorCode: null, operationId: "a".repeat(43), state: "committed" },
					{
						errorCode: "OUTCOME_UNKNOWN",
						operationId: "b".repeat(43),
						state: "unknown",
					},
					{
						errorCode: "OUTCOME_UNKNOWN",
						operationId: "c".repeat(43),
						state: "not_attempted",
					},
				],
			}).success
		).toBe(true);
	});
});
