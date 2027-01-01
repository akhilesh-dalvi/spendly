import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import { expensePageSchema } from "./expenseReadContracts";
import {
	expenseStatusReceiptSchema,
	expenseWriteBatchResultSchema,
	expenseWriteReceiptSchema,
} from "./expenseWriteContracts";
import { sha256 } from "./oauth";

const RESOURCE = "https://some.convex.site/mcp";
afterEach(() => vi.unstubAllEnvs());
// Real SDK/HTTP/query/mutation plumbing; synthetic identities and records, not live-host evidence.
const fixture = async (reads = true, writes = true) => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	vi.stubEnv("SPENDLY_MCP_CYCLE_READS_ENABLED", "true");
	vi.stubEnv("SPENDLY_MCP_EXPENSE_READS_ENABLED", reads ? "true" : "false");
	vi.stubEnv("SPENDLY_MCP_EXPENSE_WRITES_ENABLED", writes ? "true" : "false");
	const t = convexTest(schema, modules);
	const tokens = { read: "b".repeat(43), write: "a".repeat(43) };
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "expense-sdk-owner",
			createdAt: Date.now(),
			currency: "USD",
			email: "fixture@example.test",
			timezone: "UTC",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "fixture",
			createdAt: Date.now(),
			name: "Fixture",
			redirectUris: ["https://client.test/callback"],
		});
		for (const role of ["write", "read"] as const) {
			const scopes =
				role === "write"
					? ["spendly:read" as const, "spendly:write" as const]
					: ["spendly:read" as const];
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
		const accountTypeId = await ctx.db.insert("account_types", {
			balanceNature: "asset",
			createdAt: Date.now(),
			name: "Cash",
			normalizedName: "cash",
			order: 0,
			userId,
		});
		const accountId = await ctx.db.insert("accounts", {
			accountTypeId,
			createdAt: Date.now(),
			currency: "USD",
			currentBalance: 0.3,
			name: "Cash",
			revision: 1,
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
			name: "Lunch",
			userId,
		});
		return { accountId, categoryId, cycleId, tagId, userId };
	});
	const connect = async (role: "read" | "write") => {
		const client = new Client(
			{ name: "expense-sdk-fixture", version: "1.0.0" },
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
	expenseWriteReceiptSchema.parse(
		(
			await client.callTool({
				arguments: input,
				name: "spendly_prepare_expense_create",
			})
		).structuredContent
	);
const commit = async (
	client: Client,
	operationId: string,
	acknowledgedWarnings?: string[]
) =>
	expenseWriteBatchResultSchema.parse(
		(
			await client.callTool({
				arguments: {
					operations: [
						{
							operationId,
							...(acknowledgedWarnings ? { acknowledgedWarnings } : {}),
						},
					],
				},
				name: "spendly_commit_expense_operations",
			})
		).structuredContent
	);

describe("Phase 3 SDK expense integration", () => {
	it.each(["oversized", "blank-reference"])(
		"recovers %s legacy receipts over the SDK without hiding committed IDs",
		async (legacyKind) => {
			const f = await fixture();
			const client = await f.connect("write");
			try {
				const prepared = await prepare(client, {
					accountId: null,
					amount: 0.01,
					categoryId: null,
					currency: "USD",
					cycleId: null,
					date: "2026-03-15",
				});
				const applied = expenseWriteBatchResultSchema.parse(
					(
						await client.callTool({
							arguments: {
								operations: [{ operationId: prepared.operationId }],
							},
							name: "spendly_commit_expense_operations",
						})
					).structuredContent
				);
				await f.t.run(async (ctx) => {
					const operation = await ctx.db
						.query("mcp_expense_operations")
						.withIndex("by_operationId", (q) =>
							q.eq("operationId", prepared.operationId)
						)
						.unique();
					if (!operation) {
						throw new Error("Expected legacy receipt fixture");
					}
					await ctx.db.patch(operation._id, {
						proposal: {
							...operation.proposal,
							note: legacyKind === "oversized" ? "\u0000".repeat(1000) : null,
							tags:
								legacyKind === "oversized"
									? Array.from({ length: 20 }, (_, index) => ({
											id: `legacy-tag-${index}`.padEnd(200, "t"),
											name: `x${"\u0000".repeat(199)}`,
										}))
									: [{ id: "legacy-tag", name: " " }],
						},
					});
				});
				const response = await client.callTool({
					arguments: { operationId: prepared.operationId },
					name: "spendly_expense_operation_status",
				});
				expect(response.isError).not.toBe(true);
				const recovered = expenseStatusReceiptSchema.parse(
					response.structuredContent
				);
				expect(recovered).toMatchObject({
					proposalOmitted: true,
					result: expenseWriteReceiptSchema.parse(applied.results[0]).result,
					state: "committed",
				});
				expect(
					new TextEncoder().encode(JSON.stringify(recovered)).byteLength
				).toBeLessThanOrEqual(32_768);
				const replay = await client.callTool({
					arguments: { operations: [{ operationId: prepared.operationId }] },
					name: "spendly_commit_expense_operations",
				});
				expect(replay.isError).not.toBe(true);
				expect(
					expenseWriteBatchResultSchema.parse(replay.structuredContent)
						.results[0]
				).toEqual(recovered);
				await f.t.run(async (ctx) => {
					expect(await ctx.db.query("expenses").collect()).toHaveLength(1);
					expect(
						await ctx.db.query("account_transactions").collect()
					).toHaveLength(0);
				});
			} finally {
				await client.close();
			}
		}
	);
	it("returns compact outcomes for oversized batches after commits, with full status recovery", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		try {
			const tagIds = await f.t.run(async (ctx) => {
				const ids: Id<"tags">[] = [];
				for (let index = 0; index < 20; index += 1) {
					ids.push(
						// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
						await ctx.db.insert("tags", {
							createdAt: Date.now(),
							name: `${index}`.padEnd(200, "t"),
							userId: f.userId,
						})
					);
				}
				return ids;
			});
			const operations: Array<{ operationId: string }> = [];
			for (let index = 0; index < 10; index += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
				const prepared = await prepare(client, {
					accountId: null,
					amount: 0.01,
					categoryId: null,
					currency: "USD",
					cycleId: null,
					date: "2026-03-15",
					note: "n".repeat(1000),
					tagIds,
				});
				operations.push({ operationId: prepared.operationId });
			}
			const response = await client.callTool({
				arguments: { operations },
				name: "spendly_commit_expense_operations",
			});
			await f.t.run(async (ctx) => {
				expect(await ctx.db.query("expenses").collect()).toHaveLength(10);
			});
			expect(response.isError).not.toBe(true);
			const batch = expenseWriteBatchResultSchema.parse(
				response.structuredContent
			);
			expect(batch.results).toHaveLength(10);
			for (const receipt of batch.results) {
				expect(receipt).toMatchObject({
					proposalOmitted: true,
					state: "committed",
				});
			}
			expect(
				new TextEncoder().encode(JSON.stringify(batch)).byteLength
			).toBeLessThanOrEqual(32_768);
			const recovered = expenseWriteReceiptSchema.parse(
				(
					await client.callTool({
						arguments: operations[0],
						name: "spendly_expense_operation_status",
					})
				).structuredContent
			);
			expect(recovered).toMatchObject({
				proposal: { note: "n".repeat(1000) },
				state: "committed",
			});
			await f.t.run(async (ctx) => {
				expect(await ctx.db.query("expenses").collect()).toHaveLength(10);
			});
		} finally {
			await client.close();
		}
	});

	it("keeps reads/writes independently off and never enables expenses via cycle tools", async () => {
		const f = await fixture(false, true);
		const client = await f.connect("write");
		try {
			const names = (await client.listTools()).tools.map((tool) => tool.name);
			expect(names).toContain("spendly_list_cycles");
			expect(names).not.toContain("spendly_list_expenses");
			expect(names).not.toContain("spendly_prepare_expense_create");
		} finally {
			await client.close();
		}
	});
	it("allows read-only discovery but rejects creation without altering records", async () => {
		const f = await fixture(true, false);
		const client = await f.connect("read");
		try {
			const { tools } = await client.listTools();
			const list = tools.find(({ name }) => name === "spendly_list_expenses");
			expect(list).toMatchObject({
				annotations: { readOnlyHint: true },
				inputSchema: {
					properties: {
						query: {
							description: expect.stringContaining(
								"category name or account name"
							),
						},
					},
				},
			});
			for (const guidance of [
				"tagIds",
				"includeArchived",
				"month names",
				"empty pages",
				"no match",
				"page totals",
			]) {
				expect(list?.description).toContain(guidance);
			}
			expect(tools.map(({ name }) => name)).not.toContain(
				"spendly_prepare_expense_create"
			);
			expect(
				(
					await client.callTool({
						arguments: { cycleId: f.cycleId, kind: "categories" },
						name: "spendly_expense_choices",
					})
				).isError
			).not.toBe(true);
		} finally {
			await client.close();
		}
		vi.stubEnv("SPENDLY_MCP_EXPENSE_WRITES_ENABLED", "true");
		const readonly = await f.connect("read");
		try {
			await expect(
				readonly.callTool({
					arguments: { amount: 0.1, date: "2026-03-15" },
					name: "spendly_prepare_expense_create",
				})
			).rejects.toThrow();
			await f.t.run(async (ctx) => {
				expect(await ctx.db.query("expenses").collect()).toEqual([]);
				expect(await ctx.db.query("mcp_expense_operations").collect()).toEqual(
					[]
				);
			});
		} finally {
			await readonly.close();
		}
	});
	it("finds category text with an account, tag and March date range over an empty HTTP page", async () => {
		const f = await fixture(true, false);
		const matchingId = await f.t.run(async ({ db }) => {
			const expense = {
				accountId: f.accountId,
				amount: 0.2,
				categoryId: f.categoryId,
				createdAt: 1,
				cycleId: f.cycleId,
				spentOn: "Ticket",
				userId: f.userId,
			};
			await db.insert("expenses", { ...expense, date: "2026-03-01" });
			const tagged = { ...expense, tagIds: [f.tagId] };
			await db.insert("expenses", { ...tagged, date: "2026-04-01" });
			return await db.insert("expenses", { ...tagged, date: "2026-03-31" });
		});
		const client = await f.connect("read");
		try {
			const args = {
				accountId: f.accountId,
				fromDate: "2026-03-01",
				limit: 1,
				query: " fOO ",
				sort: "date_asc",
				tagIds: [f.tagId],
				toDate: "2026-04-01",
			};
			const search = async (cursor?: string | null) =>
				expensePageSchema.parse(
					(
						await client.callTool({
							arguments: { ...args, cursor },
							name: "spendly_list_expenses",
						})
					).structuredContent
				);
			const first = await search();
			expect(first).toMatchObject({ expenses: [], scanIncomplete: true });
			expect(first.nextCursor).not.toBeNull();
			const last = await search(first.nextCursor);
			expect(last.expenses.map((row) => row.id)).toEqual([matchingId]);
			expect(last).toMatchObject({
				complete: true,
				globalFilteredCount: null,
				pageTotal: { amount: 0.2, currency: "USD" },
			});
		} finally {
			await client.close();
		}
	});
	it("atomically records exact-money expenses and recovers original receipts through READ", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		const reader = await f.connect("read");
		try {
			const first = await prepare(client, {
				amount: 0.1,
				categoryId: f.categoryId,
				date: "2026-03-15",
				note: "Lunch",
				tagIds: [f.tagId],
			});
			expect(first.proposal).toMatchObject({
				account: { id: f.accountId },
				amount: 0.1,
				balance: { after: 0.2, before: 0.3 },
				currency: "USD",
				sources: { account: "user_default" },
			});
			const applied = await commit(client, first.operationId);
			expect(applied.results[0]).toMatchObject({
				result: { source: "mcp" },
				state: "committed",
			});
			expect(await commit(client, first.operationId)).toEqual(applied);
			const second = await prepare(client, {
				amount: 0.2,
				categoryId: null,
				date: "2026-03-16",
				note: "Coffee",
			});
			expect(
				(await commit(client, second.operationId)).results[0]
			).toMatchObject({ state: "committed" });
			const page = expensePageSchema.parse(
				(
					await reader.callTool({
						arguments: {
							fromDate: "2026-03-01",
							sort: "amount_asc",
							toDate: "2026-04-01",
						},
						name: "spendly_list_expenses",
					})
				).structuredContent
			);
			expect(page.expenses.map((expense) => expense.amount)).toEqual([
				0.1, 0.2,
			]);
			expect(page).toMatchObject({
				pageTotal: { amount: 0.3, currency: "USD" },
				pageTotalsError: null,
				totalsScope: "page",
			});
			const recovered = expenseWriteReceiptSchema.parse(
				(
					await reader.callTool({
						arguments: { operationId: first.operationId },
						name: "spendly_expense_operation_status",
					})
				).structuredContent
			);
			expect(recovered).toEqual(applied.results[0]);
			const { result } = recovered;
			if (!result) {
				throw new Error("Expected committed expense");
			}
			expect(
				(
					await reader.callTool({
						arguments: { expenseId: result.expenseId },
						name: "spendly_get_expense",
					})
				).isError
			).not.toBe(true);
			await f.t.run(async (ctx) => {
				expect((await ctx.db.get(f.accountId))?.currentBalance).toBe(0);
				const ledger = await ctx.db.query("account_transactions").collect();
				expect(ledger).toHaveLength(2);
				expect(
					ledger.every(
						(row) => row.currencySnapshot === "USD" && row.source === "mcp"
					)
				).toBe(true);
				expect(await ctx.db.query("expenses").collect()).toHaveLength(2);
			});
		} finally {
			await client.close();
			await reader.close();
		}
	});
	it("honors explicit unassignment and treats identical payloads as distinct intentions", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		try {
			const input = {
				accountId: null,
				amount: 0.1,
				categoryId: null,
				currency: "USD",
				cycleId: null,
				date: "2026-03-15",
				note: "Same",
			};
			const first = await prepare(client, input);
			const second = await prepare(client, input);
			expect(first.operationId).not.toBe(second.operationId);
			expect(first.proposal).toMatchObject({
				account: null,
				balance: null,
				category: null,
				cycle: null,
			});
			expect(
				(await commit(client, first.operationId)).results[0]
			).toMatchObject({ state: "committed" });
			expect(
				(await commit(client, second.operationId)).results[0]
			).toMatchObject({ state: "committed" });
			await f.t.run(async (ctx) => {
				expect(await ctx.db.query("expenses").collect()).toHaveLength(2);
				expect(await ctx.db.query("account_transactions").collect()).toEqual(
					[]
				);
				expect((await ctx.db.get(f.accountId))?.currentBalance).toBe(0.3);
			});
		} finally {
			await client.close();
		}
	});
	it("requires warning review on the same prepared ID before a negative balance debit", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		try {
			const prepared = await prepare(client, {
				amount: 1,
				categoryId: null,
				date: "2026-03-15",
			});
			expect(prepared.proposal.warnings).toMatchObject([
				{ code: "NEGATIVE_BALANCE" },
			]);
			const unreviewed = await commit(client, prepared.operationId);
			expect(JSON.stringify(unreviewed)).toContain("WARNING_REVIEW_REQUIRED");
			const status = expenseWriteReceiptSchema.parse(
				(
					await client.callTool({
						arguments: { operationId: prepared.operationId },
						name: "spendly_expense_operation_status",
					})
				).structuredContent
			);
			expect(status.state).toBe("prepared");
			await f.t.run(async (ctx) => {
				expect(await ctx.db.query("expenses").collect()).toEqual([]);
				expect((await ctx.db.get(f.accountId))?.currentBalance).toBe(0.3);
			});
			expect(
				(await commit(client, prepared.operationId, ["NEGATIVE_BALANCE"]))
					.results[0]
			).toMatchObject({ state: "committed" });
			await f.t.run(async (ctx) => {
				expect((await ctx.db.get(f.accountId))?.currentBalance).toBe(-0.7);
				expect(await ctx.db.query("expenses").collect()).toHaveLength(1);
			});
		} finally {
			await client.close();
		}
	});
});
