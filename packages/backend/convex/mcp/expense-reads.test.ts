import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import { expenseReadsEnabled } from "./config";
import {
	type ExpensePage,
	expenseChoicesPageSchema,
	expenseChoicesSchema,
	expenseDetailSchema,
	expenseMetadataSchema,
	expensePageSchema,
	getExpenseSchema,
	listExpensesSchema,
} from "./expenseReadContracts";
import {
	encodeExpenseCursor,
	expenseCursorBinding,
} from "./expenseReadHelpers";
import { expenseReadRefs } from "./expenseReads";

const RESOURCE = "https://test-mcp.convex.site/mcp";
const DATE = "2026-03-01";
const PRIVATE_CHOICE_FIELDS = /Balance|ledger|userId|email/u;
const fixture = async (write = false) => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	vi.stubEnv("SPENDLY_MCP_CYCLE_READS_ENABLED", "true");
	vi.stubEnv("SPENDLY_MCP_EXPENSE_READS_ENABLED", "true");
	const t = convexTest(schema, modules);
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "expense-owner",
			createdAt: Date.now(),
			currency: "INR",
			email: "owner@example.test",
		});
		const foreignUserId = await ctx.db.insert("users", {
			clerkId: "expense-other",
			createdAt: Date.now(),
			email: "private@example.test",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "expense-client",
			createdAt: Date.now(),
			name: "Fixture",
			redirectUris: ["https://client.test/callback"],
		});
		const scopes = write
			? ["spendly:read" as const, "spendly:write" as const]
			: ["spendly:read" as const];
		const connectionId = await ctx.db.insert("mcp_connections", {
			clientId,
			createdAt: Date.now(),
			expiresAt: Date.now() + 86_400_000,
			rateCount: 0,
			rateWindowStart: Date.now(),
			resource: RESOURCE,
			scopes,
			userId,
		});
		const tokenId = await ctx.db.insert("mcp_oauth_tokens", {
			connectionId,
			expiresAt: Date.now() + 600_000,
			kind: "access",
			scopes,
			tokenHash: "a".repeat(64),
		});
		const cycleId = await ctx.db.insert("expense_cycles", {
			createdAt: 1,
			endDate: "2026-04-01",
			name: "March",
			startDate: DATE,
			userId,
		});
		const categoryTypeId = await ctx.db.insert("category_types", {
			color: "green",
			createdAt: 1,
			name: "Needs",
			userId,
		});
		const categoryId = await ctx.db.insert("categories", {
			categoryTypeId,
			createdAt: 1,
			cycleId,
			icon: "food",
			name: "Food",
			order: 0,
			userId,
		});
		const accountTypeId = await ctx.db.insert("account_types", {
			balanceNature: "asset",
			createdAt: 1,
			name: "Bank",
			normalizedName: "bank",
			order: 0,
			userId,
		});
		const accountId = await ctx.db.insert("accounts", {
			accountTypeId,
			createdAt: 1,
			currency: "EUR",
			currentBalance: 6789,
			name: "Checking",
			revision: 2,
			startingBalance: 12_345,
			userId,
		});
		const tagA = await ctx.db.insert("tags", {
			createdAt: 1,
			name: "Travel",
			userId,
		});
		const tagB = await ctx.db.insert("tags", {
			createdAt: 1,
			name: "Work",
			userId,
		});
		return {
			accountId,
			accountTypeId,
			categoryId,
			categoryTypeId,
			connectionId,
			cycleId,
			foreignUserId,
			tagA,
			tagB,
			tokenId,
			userId,
		};
	});
	const add = async (
		values: Partial<Omit<Doc<"expenses">, "_id" | "_creationTime">> = {}
	) =>
		await t.run(
			async (ctx) =>
				await ctx.db.insert("expenses", {
					amount: 1,
					createdAt: 1,
					currencySnapshot: "USD",
					date: DATE,
					userId: ids.userId,
					...values,
				})
		);
	return {
		t,
		...ids,
		add,
		credential: { resource: RESOURCE, tokenHash: "a".repeat(64) },
	};
};
type Fixture = Awaited<ReturnType<typeof fixture>>;
const bulk = async (f: Fixture, count: number, late = false) =>
	await f.t.run(async (ctx) => {
		const ids: Id<"expenses">[] = [];
		for (let index = 0; index < count; index += 1) {
			ids.push(
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("expenses", {
					amount: (count - index) / 100,
					createdAt: index,
					currencySnapshot: "USD",
					date: DATE,
					spentOn: late && index === count - 1 ? "Late TARGET" : "Ordinary",
					userId: f.userId,
				})
			);
		}
		return ids;
	});
afterEach(() => {
	vi.unstubAllEnvs();
	vi.useRealTimers();
});

describe("expense read contracts", () => {
	it("strictly bounds inputs, dates, tags, sort and setup choices", () => {
		expect(listExpensesSchema.parse({})).toEqual({
			limit: 20,
			sort: "date_desc",
		});
		for (const input of [
			{ userId: "other" },
			{ limit: 0 },
			{ limit: 51 },
			{ limit: 1.5 },
			{ fromDate: "2026-02-30" },
			{ toDate: "today" },
			{ fromDate: DATE, toDate: DATE },
			{ fromDate: "2026-04-01", toDate: DATE },
			{ tagIds: new Array(21).fill("x") },
			{ query: " " },
			{ query: "x".repeat(201) },
			{ query: `${" ".repeat(201)}x` },
			{ cursor: "" },
			{ currency: "XXX" },
			{ currency: "usd" },
		]) {
			expect(listExpensesSchema.safeParse(input).success).toBe(false);
		}
		expect(listExpensesSchema.safeParse({ sort: "amount_asc" }).success).toBe(
			true
		);
		expect(
			getExpenseSchema.safeParse({ expenseId: "id", userId: "other" }).success
		).toBe(false);
		for (const input of [
			{ kind: "categories" },
			{ cycleId: "id", kind: "tags" },
			{ includeHidden: true, kind: "tags" },
			{ cycleId: "id", includeArchived: true, kind: "categories" },
			{ kind: "accounts", mode: "fuzzy" },
			{ balances: true, kind: "accounts" },
		]) {
			expect(expenseChoicesSchema.safeParse(input).success).toBe(false);
		}
	});
});
describe("expense access boundaries", () => {
	it.each([false, true])(
		"accepts READ with optional write scope (%s) and returns minimal owned detail without mutation",
		async (write) => {
			const f = await fixture(write);
			const expenseId = await f.add({
				accountId: f.accountId,
				categoryId: f.categoryId,
				createdSource: "web",
				cycleId: f.cycleId,
				lastModifiedSource: "mcp",
				revision: 3,
				spentOn: "Lunch",
				tagIds: [f.tagA, f.tagB],
			});
			const before = await f.t.run(async (ctx) => await ctx.db.get(f.userId));
			const detail = expenseDetailSchema.parse(
				await f.t.query(expenseReadRefs.get, { ...f.credential, expenseId })
			);
			expect(detail.expense).toMatchObject({
				account: { id: f.accountId, name: "Checking" },
				amount: 1,
				category: { id: f.categoryId, name: "Food" },
				createdSource: "web",
				currency: "INR",
				cycle: { id: f.cycleId, name: "March" },
				date: DATE,
				id: expenseId,
				lastModifiedSource: "mcp",
				note: "Lunch",
				revision: 3,
				tags: [
					{ id: f.tagA, name: "Travel" },
					{ id: f.tagB, name: "Work" },
				],
			});
			expect(
				expensePageSchema.parse(
					await f.t.query(expenseReadRefs.list, f.credential)
				).expenses
			).toHaveLength(1);
			for (const kind of [
				"accounts",
				"categories",
				"account_types",
				"category_types",
				"tags",
			] as const) {
				const choices = expenseChoicesPageSchema.parse(
					// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
					await f.t.query(expenseReadRefs.choices, {
						...f.credential,
						kind,
						...(kind === "categories" ? { cycleId: f.cycleId } : {}),
					})
				);
				expect(choices.choices.length).toBeGreaterThan(0);
			}
			expect(await f.t.run(async (ctx) => await ctx.db.get(f.userId))).toEqual(
				before
			);
			for (const table of [
				"account_transactions",
				"mcp_operations",
				"mcp_audit",
			] as const) {
				expect(
					// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
					await f.t.run(async (ctx) => await ctx.db.query(table).collect())
				).toEqual([]);
			}
			const serialized = JSON.stringify(detail);
			for (const key of [
				"userId",
				"tokenHash",
				"email",
				"currentBalance",
				"normalizedSpentOn",
				"_creationTime",
			]) {
				expect(serialized).not.toContain(key);
			}
		}
	);
	it.each([undefined, "false", "TRUE", "1"])(
		"is default-off at every query for expense flag %s",
		async (flag) => {
			const f = await fixture();
			vi.stubEnv("SPENDLY_MCP_EXPENSE_READS_ENABLED", flag);
			expect(expenseReadsEnabled()).toBe(false);
			await expect(
				f.t.query(expenseReadRefs.list, f.credential)
			).rejects.toThrow("FEATURE_NOT_ENABLED");
			await expect(
				f.t.query(expenseReadRefs.get, {
					...f.credential,
					expenseId: "missing",
				})
			).rejects.toThrow("FEATURE_NOT_ENABLED");
			await expect(
				f.t.query(expenseReadRefs.choices, { ...f.credential, kind: "tags" })
			).rejects.toThrow("FEATURE_NOT_ENABLED");
		}
	);
	it("also requires the independent cycle-read flag", async () => {
		const f = await fixture();
		vi.stubEnv("SPENDLY_MCP_CYCLE_READS_ENABLED", "false");
		await expect(f.t.query(expenseReadRefs.list, f.credential)).rejects.toThrow(
			"FEATURE_NOT_ENABLED"
		);
		await expect(
			f.t.query(expenseReadRefs.get, { ...f.credential, expenseId: "missing" })
		).rejects.toThrow("FEATURE_NOT_ENABLED");
		await expect(
			f.t.query(expenseReadRefs.choices, { ...f.credential, kind: "accounts" })
		).rejects.toThrow("FEATURE_NOT_ENABLED");
	});
	it.each([
		"expired",
		"revoked",
		"wrong_resource",
		"missing_user",
		"missing_token",
		"write_only",
		"consumed",
		"refresh",
		"expired_connection",
		"grant_changed",
	])("revalidates %s at all internal boundaries", async (failure) => {
		const f = await fixture();
		const expenseId = await f.add();
		await f.t.run(async (ctx) => {
			if (failure === "expired") {
				await ctx.db.patch(f.tokenId, { expiresAt: Date.now() - 1 });
			}
			if (failure === "revoked") {
				await ctx.db.patch(f.connectionId, { revokedAt: Date.now() });
			}
			if (failure === "missing_user") {
				await ctx.db.delete(f.userId);
			}
			if (failure === "missing_token") {
				await ctx.db.delete(f.tokenId);
			}
			if (failure === "write_only") {
				await ctx.db.patch(f.connectionId, { scopes: ["spendly:write"] });
				await ctx.db.patch(f.tokenId, { scopes: ["spendly:write"] });
			}
			if (failure === "consumed") {
				await ctx.db.patch(f.tokenId, { consumedAt: Date.now() });
			}
			if (failure === "refresh") {
				await ctx.db.patch(f.tokenId, { kind: "refresh" });
			}
			if (failure === "expired_connection") {
				await ctx.db.patch(f.connectionId, { expiresAt: Date.now() - 1 });
			}
			if (failure === "grant_changed") {
				await ctx.db.patch(f.connectionId, { scopes: [] });
			}
		});
		const args = {
			...f.credential,
			resource:
				failure === "wrong_resource" ? "https://other.test/mcp" : RESOURCE,
		};
		await expect(f.t.query(expenseReadRefs.list, args)).rejects.toThrow(
			"AUTHENTICATION_REQUIRED"
		);
		await expect(
			f.t.query(expenseReadRefs.get, { ...args, expenseId })
		).rejects.toThrow("AUTHENTICATION_REQUIRED");
		await expect(
			f.t.query(expenseReadRefs.choices, { ...args, kind: "accounts" })
		).rejects.toThrow("AUTHENTICATION_REQUIRED");
	});
	it("makes missing, foreign, wrong-table and malformed expense IDs indistinguishable", async () => {
		const f = await fixture();
		const foreign = await f.add({
			spentOn: "PRIVATE",
			userId: f.foreignUserId,
		});
		const missing = await f.add();
		await f.t.run(async (ctx) => await ctx.db.delete(missing));
		for (const expenseId of [foreign, missing, f.userId, "invalid"]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(
				f.t.query(expenseReadRefs.get, { ...f.credential, expenseId })
			).rejects.toThrow("RESOURCE_NOT_FOUND");
		}
		expect(
			(await f.t.query(expenseReadRefs.list, f.credential)).expenses
		).toEqual([]);
	});
	it.each(["cycleId", "categoryId", "accountId", "tagIds"] as const)(
		"validates every supplied %s even with no matching rows",
		async (filter) => {
			const f = await fixture();
			const ids = {
				accountId: f.accountId,
				categoryId: f.categoryId,
				cycleId: f.cycleId,
				tagIds: f.tagA,
			};
			const foreign = ids[filter];
			await f.t.run(
				async (ctx) => await ctx.db.patch(foreign, { userId: f.foreignUserId })
			);
			for (const value of [foreign, "missing", f.userId]) {
				// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
				await expect(
					f.t.query(expenseReadRefs.list, {
						...f.credential,
						[filter]: filter === "tagIds" ? [value] : value,
					})
				).rejects.toThrow("RESOURCE_NOT_FOUND");
			}
			await f.t.run(async (ctx) => await ctx.db.delete(foreign));
			await expect(
				f.t.query(expenseReadRefs.list, {
					...f.credential,
					[filter]: filter === "tagIds" ? [foreign] : foreign,
				})
			).rejects.toThrow("RESOURCE_NOT_FOUND");
		}
	);
});
describe("expense filters and stable index ordering", () => {
	it.each([
		["stored date", " 2026-03-1 "],
		["description", "  TRAin  "],
		["category name", " fOO "],
		["account name", " CHECK "],
	])(
		"matches a partial %s without relying on other fields",
		async (_, query) => {
			const f = await fixture();
			const desired = await f.add({
				accountId: f.accountId,
				categoryId: f.categoryId,
				cycleId: f.cycleId,
				date: "2026-03-17",
				spentOn: "Train ticket",
			});
			await f.add({ spentOn: "Unrelated" });
			const page = await f.t.query(expenseReadRefs.list, {
				...f.credential,
				query,
			});
			expect(page.expenses.map((row) => row.id)).toEqual([desired]);
		}
	);
	it("does not join text fields or search tag names, amount, cycle name, IDs or null labels", async () => {
		const f = await fixture();
		const expenseId = await f.add({
			accountId: f.accountId,
			amount: 99.75,
			categoryId: f.categoryId,
			cycleId: f.cycleId,
			spentOn: "Ticket",
			tagIds: [f.tagA],
		});
		await f.add();
		const pages = await Promise.all(
			[
				"Food Checking",
				"Travel",
				"99.75",
				"March",
				expenseId,
				f.accountId,
				"Uncategorized",
				"Unassigned",
			].map((query) =>
				f.t.query(expenseReadRefs.list, { ...f.credential, query })
			)
		);
		for (const page of pages) {
			expect(page).toMatchObject({ expenses: [], globalFilteredCount: 0 });
		}
	});
	it("resumes an empty date page and finds an archived owned account without exposing foreign expenses", async () => {
		const f = await fixture();
		await f.t.run(({ db }) => db.patch(f.accountId, { isArchived: true }));
		await f.add();
		const desired = await f.add({
			accountId: f.accountId,
			amount: 0.25,
			date: "2026-03-31",
		});
		await f.add({
			date: "2026-03-15",
			spentOn: "Checking",
			userId: f.foreignUserId,
		});
		const args = {
			...f.credential,
			fromDate: DATE,
			limit: 1,
			query: "Check",
			sort: "date_asc" as const,
			toDate: "2026-04-01",
		};
		const first = await f.t.query(expenseReadRefs.list, args);
		expect(first).toMatchObject({
			expenses: [],
			globalFilteredCount: null,
			pageTotal: { amount: 0, currency: "INR" },
			scanIncomplete: true,
			scanned: 1,
		});
		expect(first.nextCursor).not.toBeNull();
		const last = await f.t.query(expenseReadRefs.list, {
			...args,
			cursor: first.nextCursor,
			query: " CHECK ",
		});
		expect(last.expenses.map((row) => row.id)).toEqual([desired]);
		expect(last).toMatchObject({
			complete: true,
			globalFilteredCount: null,
			pageMatchedCount: 1,
			pageTotal: { amount: 0.25, currency: "INR" },
			scanned: 1,
		});
	});
	it("combines ALL selected tags, note, dates, cycle/category/account and null selectors without timezone", async () => {
		const f = await fixture();
		const desired = await f.add({
			accountId: f.accountId,
			categoryId: f.categoryId,
			cycleId: f.cycleId,
			spentOn: "Train Lunch",
			tagIds: [f.tagA, f.tagB],
		});
		await f.add({
			accountId: f.accountId,
			categoryId: f.categoryId,
			cycleId: f.cycleId,
			spentOn: "Train Lunch",
			tagIds: [f.tagA],
		});
		await f.add({
			date: "2026-03-02",
			spentOn: "Train Lunch",
			tagIds: [f.tagA, f.tagB],
		});
		const cycleless = await f.add({ spentOn: "Cycleless" });
		const result = await f.t.query(expenseReadRefs.list, {
			...f.credential,
			accountId: f.accountId,
			categoryId: f.categoryId,
			cycleId: f.cycleId,
			fromDate: DATE,
			query: " LUNCH ",
			tagIds: [f.tagB, f.tagA],
			toDate: "2026-03-02",
		});
		expect(result.expenses.map((row) => row.id)).toEqual([desired]);
		expect(result).toMatchObject({
			globalFilteredCount: 1,
			pageMatchedCount: 1,
		});
		const nulls = await f.t.query(expenseReadRefs.list, {
			...f.credential,
			accountId: null,
			categoryId: null,
			cycleId: null,
			toDate: "2026-03-02",
		});
		expect(nulls.expenses.map((row) => row.id)).toEqual([cycleless]);
		expect(
			(await f.t.run(async (ctx) => await ctx.db.get(f.userId)))?.timezone
		).toBeUndefined();
	});
	it.each([undefined, "date_asc", "date_desc", "amount_asc"] as const)(
		"combines March bounds with text, account and all tags in %s order",
		async (sort) => {
			const f = await fixture();
			const matching = {
				accountId: f.accountId,
				spentOn: "Train ticket",
				tagIds: [f.tagA, f.tagB],
			};
			await f.add({ ...matching, date: "2026-02-28" });
			const first = await f.add({ ...matching, amount: 0.1 });
			await f.add({ ...matching, date: "2026-03-05", tagIds: [f.tagA] });
			await f.add({ ...matching, accountId: undefined, date: "2026-03-12" });
			const last = await f.add({
				...matching,
				amount: 0.2,
				date: "2026-03-31",
			});
			await f.add({ ...matching, date: "2026-04-01" });
			const page = await f.t.query(expenseReadRefs.list, {
				...f.credential,
				accountId: f.accountId,
				fromDate: DATE,
				query: "train",
				sort,
				tagIds: [f.tagB, f.tagA],
				toDate: "2026-04-01",
			});
			expect(page.expenses.map((row) => row.id)).toEqual(
				sort === "date_asc" || sort === "amount_asc"
					? [first, last]
					: [last, first]
			);
			expect(page).toMatchObject({
				complete: true,
				globalFilteredCount: 2,
				pageMatchedCount: 2,
				pageTotal: { amount: 0.3, currency: "INR" },
				scanned: sort === "amount_asc" ? 6 : 4,
				totalsScope: "page",
			});
		}
	);
	it("uses either date bound on its own without scanning dates outside the range", async () => {
		const f = await fixture();
		const earlier = await f.add({ date: "2026-02-28" });
		const later = await f.add();
		const lowerBound = await f.t.query(expenseReadRefs.list, {
			...f.credential,
			fromDate: DATE,
		});
		const upperBound = await f.t.query(expenseReadRefs.list, {
			...f.credential,
			sort: "date_asc",
			toDate: DATE,
		});
		expect(lowerBound.expenses.map((row) => row.id)).toEqual([later]);
		expect(upperBound.expenses.map((row) => row.id)).toEqual([earlier]);
		expect(lowerBound.scanned).toBe(1);
		expect(upperBound.scanned).toBe(1);
	});
	it("preserves global amount index order across saved currencies across pages", async () => {
		const f = await fixture();
		const high = await f.add({ amount: 10, date: "2026-03-03" });
		const low = await f.add({ amount: 0.1, date: "2026-03-02" });
		const middle = await f.add({ amount: 2, date: DATE });
		const different = await f.add({ amount: 0.01, currencySnapshot: "EUR" });
		const unlabelled = await f.add({
			amount: 0.02,
			currencySnapshot: undefined,
		});
		for (const sort of ["amount_asc", "amount_desc"] as const) {
			const seen: string[] = [];
			let cursor: string | null = null;
			do {
				// biome-ignore lint/performance/noAwaitInLoops: Read each page in sequence using the preceding cursor or fixture state.
				const page: ExpensePage = await f.t.query(expenseReadRefs.list, {
					...f.credential,
					cursor,
					limit: 1,
					sort,
				});
				expect(page.expenses[0].currency).toBe("INR");
				seen.push(...page.expenses.map((row) => row.id));
				cursor = page.nextCursor;
			} while (cursor);
			expect(seen).toEqual(
				sort === "amount_asc"
					? [different, unlabelled, low, middle, high]
					: [high, middle, low, unlabelled, different]
			);
		}
	});
	it("uses date then stored createdAt tie ordering rather than insertion or amount sorting", async () => {
		const f = await fixture();
		const later = await f.add({ amount: 1, createdAt: 2 });
		const earlier = await f.add({ amount: 100, createdAt: 1 });
		const nextDate = await f.add({ createdAt: 0, date: "2026-03-02" });
		for (const sort of ["date_asc", "date_desc"] as const) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			const page = await f.t.query(expenseReadRefs.list, {
				...f.credential,
				sort,
			});
			expect(page.expenses.map((row) => row.id)).toEqual(
				sort === "date_asc"
					? [earlier, later, nextDate]
					: [nextDate, later, earlier]
			);
		}
	});
	it("traverses 637 rows, including empty resumable pages and late matches, without history/count claims", async () => {
		const f = await fixture();
		const ids = await bulk(f, 637, true);
		for (const query of [undefined, "target"]) {
			const seen: string[] = [];
			let cursor: string | null = null;
			let scanned = 0;
			do {
				// biome-ignore lint/performance/noAwaitInLoops: Read each page in sequence using the preceding cursor or fixture state.
				const page: ExpensePage = await f.t.query(expenseReadRefs.list, {
					...f.credential,
					cursor,
					limit: 50,
					query,
					sort: "date_asc",
				});
				expect(page.scanned).toBeLessThanOrEqual(50);
				expect(page.pageMatchedCount).toBe(page.expenses.length);
				expect(page.globalFilteredCount).toBeNull();
				expect(page.complete).toBe(page.isDone);
				expect(page.scanIncomplete).toBe(!page.isDone);
				expect(page.nextCursor === null).toBe(page.isDone);
				if (query && page.scanIncomplete) {
					expect(page.expenses).toEqual([]);
					expect(page.pageTotal).toEqual({ amount: 0, currency: "INR" });
				}
				seen.push(...page.expenses.map((row) => row.id));
				scanned += page.scanned;
				cursor = page.nextCursor;
			} while (cursor);
			expect(scanned).toBe(637);
			expect(seen).toEqual(query ? [ids[636]] : ids);
		}
	});
	it("gives exact global count only for a complete first page and exact totals for each page's coverage", async () => {
		const f = await fixture();
		await f.add({ amount: 0.1 });
		await f.add({ amount: 0.2 });
		await f.add({ amount: 3, currencySnapshot: "EUR" });
		const whole = await f.t.query(expenseReadRefs.list, f.credential);
		expect(whole).toMatchObject({
			globalFilteredCount: 3,
			pageMatchedCount: 3,
			pageTotal: { amount: 3.3, currency: "INR" },
			pageTotalsError: null,
			totalsScope: "page",
		});
		const first = await f.t.query(expenseReadRefs.list, {
			...f.credential,
			limit: 2,
			sort: "date_asc",
		});
		expect(first.pageTotal).toEqual({ amount: 0.3, currency: "INR" });
		const last = await f.t.query(expenseReadRefs.list, {
			...f.credential,
			cursor: first.nextCursor,
			limit: 2,
			sort: "date_asc",
		});
		expect(last).toMatchObject({
			complete: true,
			globalFilteredCount: null,
			pageMatchedCount: 1,
			pageTotal: { amount: 3, currency: "INR" },
		});
	});
});

describe("expense cursor integrity", () => {
	it.each([
		{ resumes: true, selector: {}, sort: "date_desc" },
		{
			resumes: true,
			selector: { fromDate: DATE, toDate: "2026-04-01" },
			sort: "amount_asc",
		},
		{ resumes: false, selector: { query: "ordinary" }, sort: "date_desc" },
		{ resumes: false, selector: { query: "ordinary" }, sort: "amount_asc" },
		{ resumes: false, selector: { fromDate: DATE }, sort: "date_desc" },
		{ resumes: false, selector: { toDate: "2026-04-01" }, sort: "date_desc" },
	] as const)(
		"resumes old $sort cursor with $selector only if unaffected ($resumes)",
		async ({ selector, sort, resumes }) => {
			const f = await fixture();
			const ids = await bulk(f, 4);
			// Issue a cursor using the pre-search date/amount range and v3 selector binding.
			const oldPage = await f.t.run(({ db }) =>
				sort === "amount_asc"
					? db
							.query("expenses")
							.withIndex("by_userId_amount", (q) => q.eq("userId", f.userId))
							.order("asc")
							.paginate({ cursor: null, numItems: 1 })
					: db
							.query("expenses")
							.withIndex("by_userId_date_createdAt", (q) =>
								q.eq("userId", f.userId)
							)
							.order("desc")
							.paginate({ cursor: null, numItems: 1 })
			);
			const input = listExpensesSchema.parse({ ...selector, limit: 1, sort });
			const binding = await expenseCursorBinding([
				"expenses.list.v3",
				"INR",
				{
					fromDate: input.fromDate,
					query: input.query ?? null,
					sort,
					tagIds: [],
					toDate: input.toDate,
				},
			]);
			const cursor = await encodeExpenseCursor(
				oldPage.continueCursor,
				binding,
				f.credential,
				f.userId
			);
			const next = f.t.query(expenseReadRefs.list, {
				...f.credential,
				...input,
				cursor,
			});
			if (resumes) {
				expect((await next).expenses.map((row) => row.id)).toEqual([ids[2]]);
			} else {
				await expect(next).rejects.toThrow("INVALID_INPUT");
			}
		}
	);
	it("binds all normalized filters, operation, unit and ordering but accepts equivalent tag/query normalization", async () => {
		const f = await fixture();
		await bulk(f, 4);
		const args = {
			...f.credential,
			limit: 1,
			query: "ordinary",
			sort: "date_asc" as const,
			tagIds: [f.tagA, f.tagB],
		};
		const first = await f.t.query(expenseReadRefs.list, args);
		const cursor = first.nextCursor;
		expect(cursor).not.toBeNull();
		expect(
			await f.t.query(expenseReadRefs.list, {
				...args,
				cursor,
				query: " ORDINARY ",
				tagIds: [f.tagB, f.tagA, f.tagA],
			})
		).toMatchObject({ scanned: 1 });
		for (const change of [
			{ cycleId: null },
			{ categoryId: null },
			{ accountId: null },
			{ query: "other" },
			{ tagIds: [f.tagA] },
			{ fromDate: DATE },
			{ toDate: "2026-04-01" },
			{ sort: "amount_desc" as const },
			{ sort: "date_desc" as const },
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(
				f.t.query(expenseReadRefs.list, { ...args, ...change, cursor })
			).rejects.toThrow("INVALID_INPUT");
		}
		await expect(
			f.t.query(expenseReadRefs.choices, {
				...f.credential,
				cursor,
				kind: "tags",
			})
		).rejects.toThrow("INVALID_INPUT");
		const unfiltered = await f.t.query(expenseReadRefs.list, {
			...f.credential,
			limit: 1,
		});
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.connectionId, { userId: f.foreignUserId })
		);
		await expect(
			f.t.query(expenseReadRefs.list, {
				...f.credential,
				cursor: unfiltered.nextCursor,
				limit: 1,
			})
		).rejects.toThrow("INVALID_INPUT");
	});
	it("rejects malformed/tampered cursors and requires restarting after credential refresh", async () => {
		const f = await fixture();
		await bulk(f, 3);
		const args = { ...f.credential, limit: 1 };
		const first = await f.t.query(expenseReadRefs.list, args);
		const envelope = JSON.parse(first.nextCursor ?? "{}");
		for (const cursor of [
			"garbage",
			"{}",
			"null",
			"[]",
			JSON.stringify({ ...envelope, signature: "0".repeat(64) }),
			"x".repeat(8193),
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(
				f.t.query(expenseReadRefs.list, { ...args, cursor })
			).rejects.toThrow("INVALID_INPUT");
		}
		expect(first.nextCursor).not.toContain(f.credential.tokenHash);
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.tokenId, { tokenHash: "b".repeat(64) })
		);
		await expect(
			f.t.query(expenseReadRefs.list, {
				...args,
				cursor: first.nextCursor,
				tokenHash: "b".repeat(64),
			})
		).rejects.toThrow("INVALID_INPUT");
		expect(
			(
				await f.t.query(expenseReadRefs.list, {
					...args,
					tokenHash: "b".repeat(64),
				})
			).scanned
		).toBe(1);
	});
});

describe("stored expense monetary and join integrity", () => {
	it.each([undefined, "XXX", "USD"])(
		"reads and totals fractional expenses under JPY without using the saved currency %s",
		async (currencySnapshot) => {
			const f = await fixture();
			await f.t.run(({ db }) => db.patch(f.userId, { currency: "JPY" }));
			await f.add({ amount: 0.1 + 0.2 });
			const expenseId = await f.add({ amount: 12.345, currencySnapshot });
			const result = await f.t.query(expenseReadRefs.get, {
				...f.credential,
				expenseId,
			});
			expect(result.expense).toMatchObject({ amount: 12.345, currency: "JPY" });
			const page = await f.t.query(expenseReadRefs.list, f.credential);
			expect(page.expenses.map(({ amount }) => amount)).toEqual([12.345, 0.3]);
			expect(page.pageTotal).toEqual({ amount: 12.645, currency: "JPY" });
		}
	);
	it.each([
		[{ amount: 0 }, "MONEY_AMOUNT_INVALID"],
		[{ amount: -1 }, "MONEY_AMOUNT_INVALID"],
		[{ amount: Number.NaN }, "MONEY_AMOUNT_INVALID"],
		[{ amount: Number.POSITIVE_INFINITY }, "MONEY_AMOUNT_INVALID"],
		[{ amount: 1e16 }, "MONEY_AMOUNT_UNSAFE"],
		[{ date: "2026-02-30" }, "DATA_INTEGRITY_ERROR"],
		[{ revision: 0 }, "DATA_INTEGRITY_ERROR"],
		[{ revision: 1.5 }, "DATA_INTEGRITY_ERROR"],
		[{ createdAt: -1 }, "DATA_INTEGRITY_ERROR"],
	] as const)(
		"validates every scanned record before nonmatching filters (%j)",
		async (values, code) => {
			const f = await fixture();
			const expenseId = await f.add(values);
			await expect(
				f.t.query(expenseReadRefs.get, { ...f.credential, expenseId })
			).rejects.toThrow(code);
			await expect(
				f.t.query(expenseReadRefs.list, {
					...f.credential,
					query: "not-matching",
				})
			).rejects.toThrow(code);
		}
	);
	it("returns safe error/null rather than unsafe summed totals", async () => {
		const f = await fixture();
		await f.add({ amount: 4_600_000_000_000_000 });
		await f.add({ amount: 4_600_000_000_000_000 });
		expect(await f.t.query(expenseReadRefs.list, f.credential)).toMatchObject({
			pageTotal: null,
			pageTotalsError: "MONEY_AMOUNT_UNSAFE",
		});
	});
	it.each([
		"cycle",
		"category",
		"account",
		"tag",
		"account_type",
		"category_type",
	])("fails closed on foreign AND missing stored %s joins", async (join) => {
		const f = await fixture();
		const expenseId = await f.add({
			accountId: f.accountId,
			categoryId: f.categoryId,
			cycleId: f.cycleId,
			tagIds: [f.tagA],
		});
		const refs = {
			account: f.accountId,
			account_type: f.accountTypeId,
			category: f.categoryId,
			category_type: f.categoryTypeId,
			cycle: f.cycleId,
			tag: f.tagA,
		};
		const id = refs[join as keyof typeof refs];
		await f.t.run(
			async (ctx) => await ctx.db.patch(id, { userId: f.foreignUserId })
		);
		await expect(
			f.t.query(expenseReadRefs.get, { ...f.credential, expenseId })
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
		await expect(f.t.query(expenseReadRefs.list, f.credential)).rejects.toThrow(
			"DATA_INTEGRITY_ERROR"
		);
		await f.t.run(async (ctx) => await ctx.db.delete(id));
		await expect(
			f.t.query(expenseReadRefs.get, { ...f.credential, expenseId })
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
	});
	it("rejects an owned category in an inconsistent cycle", async () => {
		const f = await fixture();
		const expenseId = await f.add({ categoryId: f.categoryId });
		await expect(
			f.t.query(expenseReadRefs.get, { ...f.credential, expenseId })
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
	});
	it("enforces note/name/tag and UTF-8 result bounds without silent truncation", async () => {
		const f = await fixture();
		const expenseId = await f.add({ spentOn: "x".repeat(2001) });
		await expect(
			f.t.query(expenseReadRefs.get, { ...f.credential, expenseId })
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(expenseId, { spentOn: "界".repeat(2000) })
		);
		expect(
			(await f.t.query(expenseReadRefs.get, { ...f.credential, expenseId }))
				.expense.note
		).toHaveLength(2000);
		for (let index = 0; index < 6; index += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
			await f.add({ spentOn: "界".repeat(2000) });
		}
		await expect(f.t.query(expenseReadRefs.list, f.credential)).rejects.toThrow(
			"RESOURCE_LIMIT_EXCEEDED"
		);
		await f.t.run(async (ctx) => {
			await ctx.db.patch(expenseId, {
				spentOn: undefined,
				tagIds: new Array(21).fill(f.tagA),
			});
		});
		await expect(
			f.t.query(expenseReadRefs.get, { ...f.credential, expenseId })
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await f.t.run(async (ctx) => {
			await ctx.db.patch(expenseId, { accountId: f.accountId, tagIds: [] });
			await ctx.db.patch(f.accountId, { name: "x".repeat(201) });
		});
		await expect(
			f.t.query(expenseReadRefs.get, { ...f.credential, expenseId })
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
	});
	it("rejects extra fields/invalid provenance in the public DTO contract", async () => {
		const f = await fixture();
		const expenseId = await f.add();
		const { expense } = await f.t.query(expenseReadRefs.get, {
			...f.credential,
			expenseId,
		});
		for (const change of [
			{ userId: f.userId },
			{ createdSource: "agent" },
			{ lastModifiedSource: "unknown" },
			{ revision: Number.MAX_SAFE_INTEGER + 1 },
		]) {
			expect(
				expenseMetadataSchema.safeParse({ ...expense, ...change }).success
			).toBe(false);
		}
	});
});

describe("bounded supporting setup choices", () => {
	it("supports case-insensitive exact and partial name queries, archive/hidden restrictions and minimal DTOs", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.accountTypeId, { isArchived: true });
			await ctx.db.patch(f.categoryId, { isHidden: true });
		});
		expect(
			(
				await f.t.query(expenseReadRefs.choices, {
					...f.credential,
					kind: "accounts",
				})
			).choices
		).toEqual([]);
		const accounts = await f.t.query(expenseReadRefs.choices, {
			...f.credential,
			includeArchived: true,
			kind: "accounts",
			query: " CHECKING ",
		});
		expect(accounts.choices).toEqual([
			{
				accountType: {
					balanceNature: "asset",
					id: f.accountTypeId,
					name: "Bank",
				},
				accountTypeArchived: true,
				allowedForCreate: false,
				currency: "INR",
				id: f.accountId,
				isArchived: false,
				kind: "accounts",
				name: "Checking",
				revision: 2,
			},
		]);
		expect(JSON.stringify(accounts)).not.toMatch(PRIVATE_CHOICE_FIELDS);
		expect(
			(
				await f.t.query(expenseReadRefs.choices, {
					...f.credential,
					cycleId: f.cycleId,
					kind: "categories",
				})
			).choices
		).toEqual([]);
		const categories = await f.t.query(expenseReadRefs.choices, {
			...f.credential,
			cycleId: f.cycleId,
			includeHidden: true,
			kind: "categories",
			mode: "partial",
			query: "oo",
		});
		expect(categories.choices[0]).toMatchObject({
			allowedForCreate: false,
			isHidden: true,
			name: "Food",
		});
		expect(
			(
				await f.t.query(expenseReadRefs.choices, {
					...f.credential,
					kind: "tags",
					mode: "partial",
					query: "AV",
				})
			).choices.map((row) => row.name)
		).toEqual(["Travel"]);
		expect(
			(
				await f.t.query(expenseReadRefs.choices, {
					...f.credential,
					kind: "tags",
					query: "AV",
				})
			).choices
		).toEqual([]);
	});
	it("uses the preference for a legacy account and does not expose balances", async () => {
		const f = await fixture();
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.accountId, {
					currency: undefined,
				})
		);
		const page = await f.t.query(expenseReadRefs.choices, {
			...f.credential,
			includeArchived: true,
			kind: "accounts",
		});
		expect(page.choices[0]).toMatchObject({
			allowedForCreate: true,
			currency: "INR",
			isArchived: false,
		});
		expect(page.choices[0]).not.toHaveProperty("currentBalance");
	});
	it("requires an owned cycle, validates account type joins and category type/cycle ownership", async () => {
		const f = await fixture();
		for (const cycleId of ["missing", f.userId]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(
				f.t.query(expenseReadRefs.choices, {
					...f.credential,
					cycleId,
					kind: "categories",
				})
			).rejects.toThrow("RESOURCE_NOT_FOUND");
		}
		await f.t.run(
			async (ctx) => await ctx.db.patch(f.cycleId, { userId: f.foreignUserId })
		);
		await expect(
			f.t.query(expenseReadRefs.choices, {
				...f.credential,
				cycleId: f.cycleId,
				kind: "categories",
			})
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.cycleId, { userId: f.userId });
			await ctx.db.patch(f.categoryTypeId, { userId: f.foreignUserId });
			await ctx.db.patch(f.accountTypeId, { userId: f.foreignUserId });
		});
		await expect(
			f.t.query(expenseReadRefs.choices, {
				...f.credential,
				cycleId: f.cycleId,
				kind: "categories",
			})
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
		await expect(
			f.t.query(expenseReadRefs.choices, { ...f.credential, kind: "accounts" })
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
	});
	it("paginates choices before name filters and binds query/mode/kind/archive constraints", async () => {
		const f = await fixture();
		const args = {
			...f.credential,
			kind: "tags" as const,
			limit: 1,
			query: "work",
		};
		const first = await f.t.query(expenseReadRefs.choices, args);
		expect(first).toMatchObject({
			choices: [],
			globalFilteredCount: null,
			scanIncomplete: true,
			scanned: 1,
		});
		const last = await f.t.query(expenseReadRefs.choices, {
			...args,
			cursor: first.nextCursor,
			query: " WORK ",
		});
		expect(last).toMatchObject({ complete: true, globalFilteredCount: null });
		expect(last.choices.map((row) => row.name)).toEqual(["Work"]);
		for (const change of [
			{ query: "travel" },
			{ mode: "partial" as const },
			{ kind: "accounts" as const },
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(
				f.t.query(expenseReadRefs.choices, {
					...args,
					...change,
					cursor: first.nextCursor,
				})
			).rejects.toThrow("INVALID_INPUT");
		}
		const accounts = await f.t.query(expenseReadRefs.choices, {
			...f.credential,
			kind: "accounts",
			limit: 1,
		});
		expect(accounts).toMatchObject({
			complete: true,
			globalFilteredCount: 1,
			pageMatchedCount: 1,
		});
	});
	it("checks category row ownership even inside an owned cycle index range", async () => {
		const f = await fixture();
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.categoryId, { userId: f.foreignUserId })
		);
		await expect(
			f.t.query(expenseReadRefs.choices, {
				...f.credential,
				cycleId: f.cycleId,
				kind: "categories",
			})
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
	});
	it("binds archive/hidden selection state into choice cursors", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.insert("accounts", {
				accountTypeId: f.accountTypeId,
				createdAt: 1,
				currency: "USD",
				currentBalance: 0,
				name: "Second",
				startingBalance: 0,
				userId: f.userId,
			});
			await ctx.db.insert("categories", {
				createdAt: 1,
				cycleId: f.cycleId,
				name: "Second",
				order: 1,
				userId: f.userId,
			});
		});
		const accounts = await f.t.query(expenseReadRefs.choices, {
			...f.credential,
			kind: "accounts",
			limit: 1,
		});
		await expect(
			f.t.query(expenseReadRefs.choices, {
				...f.credential,
				cursor: accounts.nextCursor,
				includeArchived: true,
				kind: "accounts",
			})
		).rejects.toThrow("INVALID_INPUT");
		const categories = await f.t.query(expenseReadRefs.choices, {
			...f.credential,
			cycleId: f.cycleId,
			kind: "categories",
			limit: 1,
		});
		await expect(
			f.t.query(expenseReadRefs.choices, {
				...f.credential,
				cursor: categories.nextCursor,
				cycleId: f.cycleId,
				includeHidden: true,
				kind: "categories",
			})
		).rejects.toThrow("INVALID_INPUT");
	});
	it("enforces the UTF-8 result bound for minimal choice pages without truncation", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			for (let index = 0; index < 50; index += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("tags", {
					createdAt: index,
					name: "界".repeat(200),
					userId: f.userId,
				});
			}
		});
		await expect(
			f.t.query(expenseReadRefs.choices, {
				...f.credential,
				kind: "tags",
				limit: 50,
			})
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		expect(
			(
				await f.t.query(expenseReadRefs.choices, {
					...f.credential,
					kind: "tags",
					limit: 1,
				})
			).scanned
		).toBe(1);
		await f.t.run(
			async (ctx) => await ctx.db.patch(f.tagA, { name: "x".repeat(201) })
		);
		await expect(
			f.t.query(expenseReadRefs.choices, {
				...f.credential,
				kind: "tags",
				limit: 1,
			})
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
	});
	it("returns no-setup empty data without provisioning", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.delete(f.accountId);
			await ctx.db.delete(f.accountTypeId);
		});
		expect(
			await f.t.query(expenseReadRefs.choices, {
				...f.credential,
				kind: "accounts",
			})
		).toMatchObject({ choices: [], complete: true, globalFilteredCount: 0 });
		expect(await f.t.query(expenseReadRefs.list, f.credential)).toMatchObject({
			complete: true,
			expenses: [],
			globalFilteredCount: 0,
			pageTotal: { amount: 0, currency: "INR" },
		});
		expect(
			await f.t.run(async (ctx) => await ctx.db.query("accounts").collect())
		).toEqual([]);
	});
});
