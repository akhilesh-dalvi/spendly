import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { forEachSequential } from "../lib/async";
import schema from "../schema";
import { modules } from "../test.setup";
import { expensePageSchema } from "./expenseReadContracts";
import { sha256 } from "./oauth";

const RESOURCE = "https://some.convex.site/mcp";
const TOKEN = "b".repeat(43);
afterEach(() => vi.unstubAllEnvs());

// Synthetic local SDK/HTTP/native-query evidence, never actual-host acceptance.
const fixture = async () => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	vi.stubEnv("SPENDLY_MCP_CYCLE_READS_ENABLED", "true");
	vi.stubEnv("SPENDLY_MCP_EXPENSE_READS_ENABLED", "true");
	vi.stubEnv("SPENDLY_MCP_EXPENSE_WRITES_ENABLED", "false");
	const t = convexTest(schema, modules);
	const tokenHash = await sha256(TOKEN);
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "expense-sdk-owner",
			createdAt: 1,
			currency: "USD",
			email: "fixture@example.test",
			timezone: "UTC",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "recent-expenses-fixture",
			createdAt: 1,
			name: "Fixture",
			redirectUris: ["https://client.test/callback"],
		});
		const connectionId = await ctx.db.insert("mcp_connections", {
			clientId,
			createdAt: 1,
			expiresAt: Date.now() + 600_000,
			rateCount: 0,
			rateWindowStart: Date.now(),
			resource: RESOURCE,
			scopes: ["spendly:read"],
			userId,
		});
		await ctx.db.insert("mcp_oauth_tokens", {
			connectionId,
			expiresAt: Date.now() + 600_000,
			kind: "access",
			scopes: ["spendly:read"],
			tokenHash,
		});
		const accountTypeId = await ctx.db.insert("account_types", {
			balanceNature: "asset",
			createdAt: 1,
			name: "Cash",
			normalizedName: "cash",
			order: 0,
			userId,
		});
		const accountId = await ctx.db.insert("accounts", {
			accountTypeId,
			createdAt: 1,
			currency: "USD",
			currentBalance: 1000,
			name: "Cash",
			startingBalance: 1000,
			userId,
		});
		await ctx.db.patch(userId, { defaultAccountId: accountId });
		const cycleId = await ctx.db.insert("expense_cycles", {
			createdAt: 1,
			endDate: "2026-04-01",
			name: "March",
			startDate: "2026-03-01",
			userId,
		});
		const categoryId = await ctx.db.insert("categories", {
			createdAt: 1,
			cycleId,
			name: "Food",
			order: 0,
			userId,
		});
		const tagId = await ctx.db.insert("tags", {
			createdAt: 1,
			name: "Lunch",
			userId,
		});
		return { accountId, categoryId, cycleId, tagId, userId };
	});
	const connect = async () => {
		const client = new Client(
			{ name: "recent-expenses-fixture", version: "1.0.0" },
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
				requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
			})
		);
		return client;
	};
	return { t, ...ids, connect };
};
type Fixture = Awaited<ReturnType<typeof fixture>>;
// Fictional recorded-unit history: date ordering must cross cycles, not follow
// the selected/default cycle, account currency or preferred display currency.
const recentHistory = async (f: Fixture) =>
	await f.t.run(async (ctx) => {
		const priorCycleId = await ctx.db.insert("expense_cycles", {
			createdAt: 1,
			endDate: "2026-03-01",
			name: "February",
			startDate: "2026-02-01",
			userId: f.userId,
		});
		const priorCategoryId = await ctx.db.insert("categories", {
			createdAt: 1,
			cycleId: priorCycleId,
			name: "Groceries",
			order: 0,
			userId: f.userId,
		});
		const teaId = await ctx.db.insert("expenses", {
			amount: 30,
			createdAt: 2,
			currencySnapshot: "INR",
			cycleId: f.cycleId,
			date: "2026-03-03",
			spentOn: "Tea",
			userId: f.userId,
		});
		const coffeeId = await ctx.db.insert("expenses", {
			accountId: f.accountId,
			amount: 120,
			categoryId: f.categoryId,
			createdAt: 1,
			currencySnapshot: "INR",
			cycleId: f.cycleId,
			date: "2026-03-03",
			spentOn: "Coffee",
			tagIds: [f.tagId],
			userId: f.userId,
		});
		const groceriesId = await ctx.db.insert("expenses", {
			amount: 600,
			categoryId: priorCategoryId,
			createdAt: 999,
			currencySnapshot: "INR",
			cycleId: priorCycleId,
			date: "2026-02-28",
			spentOn: "Groceries",
			userId: f.userId,
		});
		const busId = await ctx.db.insert("expenses", {
			amount: 40,
			createdAt: 9999,
			currencySnapshot: "INR",
			date: "2026-01-30",
			spentOn: "Bus fare",
			userId: f.userId,
		});
		const olderIds: Id<"expenses">[] = [];
		await forEachSequential(
			Array.from({ length: 8 }, (_, index) => index + 1),
			async (day) => {
				olderIds.push(
					await ctx.db.insert("expenses", {
						amount: day,
						createdAt: day,
						currencySnapshot: "USD",
						cycleId: priorCycleId,
						date: `2026-02-0${day}`,
						spentOn: `February item ${day}`,
						userId: f.userId,
					})
				);
			}
		);
		const foreignUserId = await ctx.db.insert("users", {
			clerkId: "recent-history-foreign",
			createdAt: 1,
			email: "foreign@example.test",
		});
		const foreignExpenseId = await ctx.db.insert("expenses", {
			amount: 999,
			createdAt: 1,
			currencySnapshot: "USD",
			date: "2026-04-01",
			spentOn: "Foreign expense",
			userId: foreignUserId,
		});
		return {
			busId,
			coffeeId,
			foreignExpenseId,
			groceriesId,
			priorCategoryId,
			priorCycleId,
			recentIds: [teaId, coffeeId, groceriesId, ...olderIds.reverse(), busId],
		};
	});
describe("cross-cycle recent expenses over read-only MCP HTTP", () => {
	it("returns the latest ten across cycles, then the remaining records, without claiming global totals or writing", async () => {
		const f = await fixture();
		const history = await recentHistory(f);
		const financialState = async () =>
			await f.t.run(async (ctx) => ({
				accounts: await ctx.db.query("accounts").collect(),
				expenses: await ctx.db.query("expenses").collect(),
				ledger: await ctx.db.query("account_transactions").collect(),
				operations: await ctx.db.query("mcp_expense_operations").collect(),
			}));
		const before = await financialState();
		const client = await f.connect();
		try {
			const firstResult = await client.callTool({
				arguments: { limit: 10 },
				name: "spendly_list_expenses",
			});
			expect(firstResult.isError).not.toBe(true);
			const first = expensePageSchema.parse(firstResult.structuredContent);
			expect(first.expenses.map((row) => row.id)).toEqual(
				history.recentIds.slice(0, 10)
			);
			expect(first).toMatchObject({
				complete: false,
				globalFilteredCount: null,
				isDone: false,
				pageMatchedCount: 10,
				pageTotals: [
					{ amount: 750, currency: "INR" },
					{ amount: 35, currency: "USD" },
				],
				pageTotalsError: null,
				scanIncomplete: true,
				scanned: 10,
				totalsScope: "page",
			});
			expect(first.nextCursor).not.toBeNull();
			expect(first.expenses[1]).toMatchObject({
				account: { id: f.accountId, name: "Cash" },
				amount: 120,
				category: { id: f.categoryId, name: "Food" },
				currency: "INR",
				currencySource: "expense_snapshot",
				cycle: { id: f.cycleId, name: "March" },
				date: "2026-03-03",
				id: history.coffeeId,
				note: "Coffee",
				tags: [{ id: f.tagId, name: "Lunch" }],
			});
			expect(first.expenses[2]).toMatchObject({
				amount: 600,
				category: { id: history.priorCategoryId, name: "Groceries" },
				currency: "INR",
				cycle: { id: history.priorCycleId, name: "February" },
				id: history.groceriesId,
			});
			const lastResult = await client.callTool({
				arguments: { cursor: first.nextCursor, limit: 10 },
				name: "spendly_list_expenses",
			});
			expect(lastResult.isError).not.toBe(true);
			const last = expensePageSchema.parse(lastResult.structuredContent);
			expect(last).toMatchObject({
				complete: true,
				globalFilteredCount: null,
				isDone: true,
				nextCursor: null,
				pageMatchedCount: 2,
				pageTotals: [
					{ amount: 40, currency: "INR" },
					{ amount: 1, currency: "USD" },
				],
				scanned: 2,
			});
			expect(last.expenses[1]).toMatchObject({
				account: null,
				category: null,
				cycle: null,
				id: history.busId,
				note: "Bus fare",
			});
			expect(
				[...first.expenses, ...last.expenses].map((row) => row.id)
			).toEqual(history.recentIds);
			expect(await financialState()).toEqual(before);
		} finally {
			await client.close();
		}
	});
	it("keeps identical date/creation-time ties stable across single-record pages without repeating or skipping either record", async () => {
		const f = await fixture();
		const history = await recentHistory(f);
		await f.t.run(async (ctx) => {
			await ctx.db.patch(history.recentIds[0], { createdAt: 1 });
		});
		const client = await f.connect();
		try {
			const first = expensePageSchema.parse(
				(
					await client.callTool({
						arguments: { limit: 1 },
						name: "spendly_list_expenses",
					})
				).structuredContent
			);
			const second = expensePageSchema.parse(
				(
					await client.callTool({
						arguments: { cursor: first.nextCursor, limit: 1 },
						name: "spendly_list_expenses",
					})
				).structuredContent
			);
			const repeated = expensePageSchema.parse(
				(
					await client.callTool({
						arguments: { limit: 1 },
						name: "spendly_list_expenses",
					})
				).structuredContent
			);
			expect(first.expenses).toEqual(repeated.expenses);
			expect(first.expenses).toHaveLength(1);
			expect(second.expenses).toHaveLength(1);
			expect(
				new Set([...first.expenses, ...second.expenses].map((row) => row.id))
			).toEqual(new Set([history.recentIds[0], history.coffeeId]));
		} finally {
			await client.close();
		}
	});
	it("continues empty cycleless-filtered pages until the older matching record is reached", async () => {
		const f = await fixture();
		const history = await recentHistory(f);
		const client = await f.connect();
		try {
			let cursor: string | null = null;
			const counts: number[] = [];
			const seen: string[] = [];
			let scanned = 0;
			await forEachSequential([0, 1, 2], async () => {
				const result = await client.callTool({
					arguments: { cursor, cycleId: null, limit: 5 },
					name: "spendly_list_expenses",
				});
				expect(result.isError).not.toBe(true);
				const page = expensePageSchema.parse(result.structuredContent);
				expect(page.globalFilteredCount).toBeNull();
				expect(page.complete).toBe(page.nextCursor === null);
				counts.push(page.pageMatchedCount);
				seen.push(...page.expenses.map((row) => row.id));
				scanned += page.scanned;
				cursor = page.nextCursor;
			});
			expect(cursor).toBeNull();
			expect(counts).toEqual([0, 0, 1]);
			expect(scanned).toBe(12);
			expect(seen).toEqual([history.busId]);
		} finally {
			await client.close();
		}
	});
	it.each([undefined, "XXX"])(
		"keeps an unlabelled/unsupported %s expense readable without guessed currency or known-only totals",
		async (currencySnapshot) => {
			const f = await fixture();
			const history = await recentHistory(f);
			await f.t.run(async (ctx) => {
				await ctx.db.patch(history.coffeeId, { currencySnapshot });
				await ctx.db.patch(f.userId, { currency: "EUR", timezone: undefined });
			});
			const client = await f.connect();
			try {
				const result = await client.callTool({
					arguments: { limit: 10 },
					name: "spendly_list_expenses",
				});
				expect(result.isError).not.toBe(true);
				const page = expensePageSchema.parse(result.structuredContent);
				expect(page.expenses.map((row) => row.id)).toEqual(
					history.recentIds.slice(0, 10)
				);
				expect(page.expenses[1]).toMatchObject({
					amount: 120,
					currency: null,
					currencySource: "unknown",
					id: history.coffeeId,
					moneyStatus:
						currencySnapshot === undefined ? "unknown" : "unsupported",
					warnings: [
						currencySnapshot === undefined
							? "MONEY_CURRENCY_UNKNOWN"
							: "MONEY_CURRENCY_UNSUPPORTED",
					],
				});
				expect(page.expenses[2]).toMatchObject({
					amount: 600,
					currency: "INR",
					id: history.groceriesId,
				});
				expect(page.pageTotals).toBeNull();
				expect(page.pageTotalsError).toBe(
					currencySnapshot === undefined
						? "MONEY_CURRENCY_UNKNOWN"
						: "MONEY_CURRENCY_UNSUPPORTED"
				);
			} finally {
				await client.close();
			}
		}
	);
	it("returns an honest empty first page when there are no owned expenses", async () => {
		const f = await fixture();
		const client = await f.connect();
		try {
			const result = await client.callTool({
				arguments: { limit: 10 },
				name: "spendly_list_expenses",
			});
			expect(result.isError).not.toBe(true);
			expect(expensePageSchema.parse(result.structuredContent)).toEqual({
				complete: true,
				expenses: [],
				globalFilteredCount: 0,
				isDone: true,
				nextCursor: null,
				pageMatchedCount: 0,
				pageTotals: [],
				pageTotalsError: null,
				scanIncomplete: false,
				scanned: 0,
				totalsScope: "page",
			});
		} finally {
			await client.close();
		}
	});
	it("preserves native Web/CLI cross-cycle reads and preferred-label semantics", async () => {
		const f = await fixture();
		const history = await recentHistory(f);
		const native = f.t.withIdentity({ subject: "expense-sdk-owner" });
		const recent = await native.query(api.expenses.listRecent, { limit: 5 });
		expect(recent.map((row) => row.date)).toEqual([
			"2026-03-03",
			"2026-03-03",
			"2026-02-28",
			"2026-02-08",
			"2026-02-07",
		]);
		expect(recent.map((row) => row._id)).toEqual(
			expect.arrayContaining([history.coffeeId, history.groceriesId])
		);
		expect(recent.find((row) => row._id === history.coffeeId)).toMatchObject({
			accountName: "Cash",
			amount: 120,
			categoryName: "Food",
			spentOn: "Coffee",
			tagNames: ["Lunch"],
		});
		const webHistory = await native.query(api.expenses.list, {});
		expect(webHistory).toHaveLength(12);
		expect(webHistory.map((row) => row._id)).toContain(history.busId);
		expect(webHistory.map((row) => row._id)).not.toContain(
			history.foreignExpenseId
		);
		const first = await native.query(api.cli.v1.expenses.list, { limit: 10 });
		expect(first.hasMore).toBe(true);
		expect(first.items.map((row) => row.id)).toEqual(
			history.recentIds.slice(0, 10)
		);
		expect(first.items[1]).toMatchObject({
			amount: 120,
			currency: "USD",
			currencySnapshot: "INR",
			id: history.coffeeId,
		});
		const last = await native.query(api.cli.v1.expenses.list, {
			cursor: first.nextCursor ?? undefined,
			limit: 10,
		});
		expect(last).toMatchObject({ hasMore: false, nextCursor: null });
		expect([...first.items, ...last.items].map((row) => row.id)).toEqual(
			history.recentIds
		);
		expect(last.items[1]).toMatchObject({
			account: null,
			category: null,
			cycle: null,
			id: history.busId,
		});
	});
});
