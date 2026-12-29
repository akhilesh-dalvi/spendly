import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import {
	type CategoryPage,
	type CategoryPreviousPage,
	type CategoryTypePage,
	categoryDetailSchema,
	categoryGetInputSchema,
	categoryListInputSchema,
	categoryPageSchema,
	categoryPreviousInputSchema,
	categoryPreviousPageSchema,
	categoryTypeDetailSchema,
	categoryTypeGetInputSchema,
	categoryTypeListInputSchema,
	categoryTypePageSchema,
} from "./categoryReadContracts";
import { categoryReadRefs } from "./categoryReads";
import { categoryReadsEnabled } from "./config";

const RESOURCE = "https://category-mcp.convex.site/mcp";
const START = "2026-03-01";
const PRIVATE_FIELDS = /tokenHash|userId|email|INR|PRIVATE/u;
const fixture = async () => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	vi.stubEnv("SPENDLY_MCP_CYCLE_READS_ENABLED", "true");
	vi.stubEnv("SPENDLY_MCP_EXPENSE_READS_ENABLED", "true");
	vi.stubEnv("SPENDLY_MCP_CATEGORY_READS_ENABLED", "true");
	const t = convexTest(schema, modules);
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "category-owner",
			createdAt: 1,
			currency: "INR",
			email: "owner@example.test",
		});
		const foreignUserId = await ctx.db.insert("users", {
			clerkId: "category-other",
			createdAt: 1,
			email: "private@example.test",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "category-client",
			createdAt: 1,
			name: "Fixture",
			redirectUris: ["https://client.test/callback"],
		});
		const connectionId = await ctx.db.insert("mcp_connections", {
			clientId,
			createdAt: 1,
			expiresAt: Date.now() + 86_400_000,
			rateCount: 0,
			rateWindowStart: Date.now(),
			resource: RESOURCE,
			scopes: ["spendly:read"],
			userId,
		});
		const tokenId = await ctx.db.insert("mcp_oauth_tokens", {
			connectionId,
			expiresAt: Date.now() + 600_000,
			kind: "access",
			scopes: ["spendly:read"],
			tokenHash: "a".repeat(64),
		});
		const cycleId = await ctx.db.insert("expense_cycles", {
			createdAt: 1,
			endDate: "2026-04-01",
			name: "March",
			startDate: START,
			userId,
		});
		const foreignCycleId = await ctx.db.insert("expense_cycles", {
			createdAt: 1,
			endDate: "2026-04-01",
			name: "PRIVATE",
			startDate: START,
			userId: foreignUserId,
		});
		const categoryTypeId = await ctx.db.insert("category_types", {
			color: "green",
			createdAt: 1,
			name: "Needs",
			order: 0,
			userId,
		});
		const foreignTypeId = await ctx.db.insert("category_types", {
			createdAt: 1,
			name: "PRIVATE TYPE",
			userId: foreignUserId,
		});
		const categoryId = await ctx.db.insert("categories", {
			categoryTypeId,
			createdAt: 1,
			cycleId,
			icon: "food",
			name: "Food",
			order: 0,
			planCurrencySnapshot: "USD",
			plannedAmount: 25,
			userId,
		});
		const foreignCategoryId = await ctx.db.insert("categories", {
			createdAt: 1,
			cycleId: foreignCycleId,
			name: "PRIVATE CATEGORY",
			order: 0,
			userId: foreignUserId,
		});
		return {
			categoryId,
			categoryTypeId,
			connectionId,
			cycleId,
			foreignCategoryId,
			foreignCycleId,
			foreignTypeId,
			foreignUserId,
			tokenId,
			userId,
		};
	});
	return {
		t,
		...ids,
		credential: { resource: RESOURCE, tokenHash: "a".repeat(64) },
	};
};
type Fixture = Awaited<ReturnType<typeof fixture>>;
const addCategory = async (
	f: Fixture,
	values: Partial<Omit<Doc<"categories">, "_id" | "_creationTime">> = {}
) =>
	await f.t.run(
		async (ctx) =>
			await ctx.db.insert("categories", {
				createdAt: 1,
				cycleId: f.cycleId,
				name: "Other",
				order: 1,
				userId: f.userId,
				...values,
			})
	);
const addExpense = async (
	f: Fixture,
	values: Partial<Omit<Doc<"expenses">, "_id" | "_creationTime">> = {}
) =>
	await f.t.run(
		async (ctx) =>
			await ctx.db.insert("expenses", {
				amount: 1,
				categoryId: f.categoryId,
				createdAt: 1,
				currencySnapshot: "USD",
				cycleId: f.cycleId,
				date: START,
				userId: f.userId,
				...values,
			})
	);
const addCycle = async (
	f: Fixture,
	startDate: string,
	name = "Prior",
	endDate = START
) =>
	await f.t.run(
		async (ctx) =>
			await ctx.db.insert("expense_cycles", {
				createdAt: 1,
				endDate,
				name,
				startDate,
				userId: f.userId,
			})
	);
const reads = (f: Fixture) => [
	() =>
		f.t.query(categoryReadRefs.list, { ...f.credential, cycleId: f.cycleId }),
	() =>
		f.t.query(categoryReadRefs.get, {
			...f.credential,
			categoryId: f.categoryId,
		}),
	() =>
		f.t.query(categoryReadRefs.previous, {
			...f.credential,
			currentCycleId: f.cycleId,
		}),
	() => f.t.query(categoryReadRefs.types, f.credential),
	() =>
		f.t.query(categoryReadRefs.type, {
			...f.credential,
			categoryTypeId: f.categoryTypeId,
		}),
];
const bulkCategories = async (
	f: Fixture,
	count: number,
	values: Partial<Omit<Doc<"categories">, "_id" | "_creationTime">> = {}
) =>
	await f.t.run(async (ctx) => {
		const ids: Id<"categories">[] = [];
		for (let index = 0; index < count; index += 1) {
			ids.push(
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("categories", {
					createdAt: index + 1,
					cycleId: f.cycleId,
					name: index === count - 1 ? "Late TARGET" : "Ordinary",
					order: index + 1,
					userId: f.userId,
					...values,
				})
			);
		}
		return ids;
	});
const bulkExpenses = async (
	f: Fixture,
	count: number,
	categoryId = f.categoryId
) =>
	await f.t.run(async (ctx) => {
		for (let index = 0; index < count; index += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
			await ctx.db.insert("expenses", {
				amount: 0.01,
				categoryId,
				createdAt: index + 1,
				currencySnapshot: "USD",
				cycleId: f.cycleId,
				date: START,
				userId: f.userId,
			});
		}
	});
afterEach(() => vi.unstubAllEnvs());

describe("category read contracts", () => {
	it("requires explicit IDs, bounds selectors and rejects credentials or unknown fields", () => {
		expect(categoryListInputSchema.parse({ cycleId: "cycle" })).toEqual({
			cycleId: "cycle",
			includeHidden: false,
			limit: 20,
			mode: "exact",
			sort: "order_asc",
		});
		for (const input of [
			{},
			{ cycleId: "" },
			{ cycleId: "c", limit: 51 },
			{ cycleId: "c", limit: 1.5 },
			{ cycleId: "c", limit: 0 },
			{ cycleId: "c", query: " " },
			{ cycleId: "c", query: "x".repeat(201) },
			{ cycleId: "c", query: `${" ".repeat(201)}x` },
			{ cursor: "", cycleId: "c" },
			{ cycleId: "c", sort: "name" },
			{ cycleId: "c", mode: "fuzzy" },
			{ cycleId: "c", userId: "foreign" },
			{ cycleId: "c", tokenHash: "secret" },
		]) {
			expect(categoryListInputSchema.safeParse(input).success).toBe(false);
		}
		expect(
			categoryGetInputSchema.safeParse({ categoryId: "id", cycleId: "c" })
				.success
		).toBe(false);
		expect(
			categoryPreviousInputSchema.safeParse({ currentCycleId: "c", limit: 50 })
				.success
		).toBe(true);
		expect(
			categoryPreviousInputSchema.safeParse({ cycleId: "c" }).success
		).toBe(false);
		expect(
			categoryTypeListInputSchema.safeParse({ includeHidden: true }).success
		).toBe(false);
		expect(
			categoryTypeGetInputSchema.safeParse({ categoryTypeId: "id" }).success
		).toBe(true);
	});
});

describe("category access boundaries", () => {
	it.each([undefined, "false", "TRUE", " true", "1"])(
		"gates all five boundaries for category flag %s",
		async (value) => {
			const f = await fixture();
			vi.stubEnv("SPENDLY_MCP_CATEGORY_READS_ENABLED", value);
			expect(categoryReadsEnabled()).toBe(false);
			for (const read of reads(f)) {
				// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
				await expect(read()).rejects.toThrow("FEATURE_NOT_ENABLED");
			}
		}
	);
	it.each([
		"SPENDLY_MCP_CYCLE_READS_ENABLED",
		"SPENDLY_MCP_EXPENSE_READS_ENABLED",
	])("requires parent gate %s at every boundary", async (flag) => {
		const f = await fixture();
		vi.stubEnv(flag, "false");
		for (const read of reads(f)) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(read()).rejects.toThrow("FEATURE_NOT_ENABLED");
		}
	});
	it.each(["revoked", "expired", "no_read", "refresh"])(
		"rechecks %s credentials at all boundaries",
		async (mode) => {
			const f = await fixture();
			await f.t.run(async (ctx) => {
				if (mode === "revoked") {
					await ctx.db.patch(f.connectionId, { revokedAt: Date.now() });
				} else if (mode === "expired") {
					await ctx.db.patch(f.tokenId, { expiresAt: Date.now() - 1 });
				} else if (mode === "refresh") {
					await ctx.db.patch(f.tokenId, { kind: "refresh" });
				} else {
					await ctx.db.patch(f.tokenId, { scopes: ["spendly:write"] });
				}
			});
			for (const read of reads(f)) {
				// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
				await expect(read()).rejects.toThrow("AUTHENTICATION_REQUIRED");
			}
		}
	);
	it("rejects foreign and malformed input references even when queries are empty", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => await ctx.db.delete(f.foreignCategoryId));
		await expect(
			f.t.query(categoryReadRefs.list, {
				...f.credential,
				cycleId: f.foreignCycleId,
			})
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(
			f.t.query(categoryReadRefs.previous, {
				...f.credential,
				currentCycleId: f.foreignCycleId,
			})
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(
			f.t.query(categoryReadRefs.list, {
				...f.credential,
				categoryTypeId: f.foreignTypeId,
				cycleId: f.cycleId,
				query: "absent",
			})
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(
			f.t.query(categoryReadRefs.get, {
				...f.credential,
				categoryId: f.foreignCategoryId,
			})
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(
			f.t.query(categoryReadRefs.type, {
				...f.credential,
				categoryTypeId: f.foreignTypeId,
			})
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(
			f.t.query(categoryReadRefs.get, { ...f.credential, categoryId: "bad-id" })
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(
			f.t.query(categoryReadRefs.types, {
				...f.credential,
				resource: "https://other.test/mcp",
			})
		).rejects.toThrow("AUTHENTICATION_REQUIRED");
	});
	it.each(["owner", "cycle", "type"] as const)(
		"rejects corrupt category %s joins before filtering",
		async (field) => {
			const f = await fixture();
			await f.t.run(
				async (ctx) =>
					await ctx.db.patch(
						f.categoryId,
						{
							cycle: { cycleId: f.foreignCycleId },
							owner: { userId: f.foreignUserId },
							type: { categoryTypeId: f.foreignTypeId },
						}[field]
					)
			);
			if (field !== "owner") {
				await expect(
					f.t.query(categoryReadRefs.get, {
						...f.credential,
						categoryId: f.categoryId,
					})
				).rejects.toThrow("DATA_INTEGRITY_ERROR");
			}
			if (field !== "cycle") {
				await expect(
					f.t.query(categoryReadRefs.list, {
						...f.credential,
						cycleId: f.cycleId,
						query: "absent",
					})
				).rejects.toThrow("DATA_INTEGRITY_ERROR");
			}
		}
	);
	it("never counts foreign categories or foreign cycles in type usage", async () => {
		const f = await fixture();
		const bad = await addCategory(f, {
			categoryTypeId: f.categoryTypeId,
			cycleId: f.foreignCycleId,
			userId: f.foreignUserId,
		});
		await expect(
			f.t.query(categoryReadRefs.type, {
				...f.credential,
				categoryTypeId: f.categoryTypeId,
			})
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
		await expect(
			f.t.query(categoryReadRefs.types, { ...f.credential, query: "absent" })
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
		await f.t.run(async (ctx) => await ctx.db.patch(bad, { userId: f.userId }));
		await expect(
			f.t.query(categoryReadRefs.type, {
				...f.credential,
				categoryTypeId: f.categoryTypeId,
			})
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
	});
	it.each(["owner", "cycle"])(
		"fails closed on foreign expense %s links",
		async (field) => {
			const f = await fixture();
			await addExpense(
				f,
				field === "owner"
					? { userId: f.foreignUserId }
					: { cycleId: f.foreignCycleId }
			);
			await expect(
				f.t.query(categoryReadRefs.get, {
					...f.credential,
					categoryId: f.categoryId,
				})
			).rejects.toThrow("DATA_INTEGRITY_ERROR");
		}
	);
});

describe("category metadata and monetary context", () => {
	it("returns owned snapshot metadata without writes, preferences, private fields or guessed empty totals", async () => {
		const f = await fixture();
		const before = await f.t.run(async (ctx) => ({
			category: await ctx.db.get(f.categoryId),
			user: await ctx.db.get(f.userId),
		}));
		const detail = await f.t.query(categoryReadRefs.get, {
			...f.credential,
			categoryId: f.categoryId,
		});
		expect(categoryDetailSchema.safeParse(detail).success).toBe(true);
		expect(detail.category).toMatchObject({
			categoryType: { color: "green", id: f.categoryTypeId, name: "Needs" },
			createdSource: null,
			cycle: { id: f.cycleId, name: "March" },
			icon: "food",
			id: f.categoryId,
			isHidden: false,
			lastModifiedSource: null,
			name: "Food",
			plan: {
				amount: 25,
				available: true,
				currency: "USD",
				currencySource: "plan_snapshot",
			},
			planCurrencySnapshot: "USD",
			plannedAmount: 25,
			revision: 1,
			updatedAt: null,
		});
		expect(detail.category.usage).toEqual({
			available: false,
			complete: true,
			error: "NO_EXPENSES",
			expenseCount: 0,
			scope: "category_all_expenses",
			totals: null,
		});
		expect(JSON.stringify(detail)).not.toMatch(PRIVATE_FIELDS);
		const after = await f.t.run(async (ctx) => ({
			category: await ctx.db.get(f.categoryId),
			user: await ctx.db.get(f.userId),
		}));
		expect(after).toEqual(before);
	});
	it("returns empty owned cycles, distinguishes same names, and explicitly includes hidden categories", async () => {
		const f = await fixture();
		const empty = await addCycle(f, "2026-04-01", "April", "2026-05-01");
		expect(
			(
				await f.t.query(categoryReadRefs.list, {
					...f.credential,
					cycleId: empty,
				})
			).categories
		).toEqual([]);
		const hidden = await addCategory(f, {
			cycleId: empty,
			isHidden: true,
			name: "Food",
		});
		const excluded = await f.t.query(categoryReadRefs.list, {
			...f.credential,
			cycleId: empty,
		});
		expect(excluded).toMatchObject({
			categories: [],
			complete: true,
			pageMatchedCount: 0,
			scanned: 1,
		});
		const included = await f.t.query(categoryReadRefs.list, {
			...f.credential,
			cycleId: empty,
			includeHidden: true,
		});
		expect(included.categories[0]).toMatchObject({
			cycle: { id: empty },
			id: hidden,
			isHidden: true,
			name: "Food",
		});
		expect(
			(
				await f.t.query(categoryReadRefs.get, {
					...f.credential,
					categoryId: hidden,
				})
			).category.isHidden
		).toBe(true);
	});
	it.each([undefined, "XXX"])(
		"retains raw legacy plan %s without using today's preference",
		async (snapshot) => {
			const f = await fixture();
			await f.t.run(
				async (ctx) =>
					await ctx.db.patch(f.categoryId, { planCurrencySnapshot: snapshot })
			);
			const { category } = await f.t.query(categoryReadRefs.get, {
				...f.credential,
				categoryId: f.categoryId,
			});
			expect(category.planCurrencySnapshot).toBe(snapshot ?? null);
			expect(category.plan).toMatchObject({
				amount: 25,
				available: false,
				currency: null,
				moneyStatus: snapshot ? "unsupported" : "unknown",
			});
		}
	);
	it("preserves zero plan and never fabricates an unset plan", async () => {
		const f = await fixture();
		await f.t.run(
			async (ctx) => await ctx.db.patch(f.categoryId, { plannedAmount: 0 })
		);
		expect(
			(
				await f.t.query(categoryReadRefs.get, {
					...f.credential,
					categoryId: f.categoryId,
				})
			).category.plan
		).toMatchObject({ amount: 0, available: true });
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.categoryId, {
					planCurrencySnapshot: undefined,
					plannedAmount: undefined,
				})
		);
		expect(
			(
				await f.t.query(categoryReadRefs.get, {
					...f.credential,
					categoryId: f.categoryId,
				})
			).category.plan
		).toMatchObject({
			amount: null,
			available: false,
			currency: null,
			moneyStatus: "unset",
		});
	});
	it("groups exact minor units, including mixed units and JPY, with no FX or scalar total", async () => {
		const f = await fixture();
		await addExpense(f, { amount: 0.1 });
		await addExpense(f, { amount: 0.2 });
		await addExpense(f, { amount: 3, currencySnapshot: "JPY" });
		const { category } = await f.t.query(categoryReadRefs.get, {
			...f.credential,
			categoryId: f.categoryId,
		});
		expect(category.usage).toEqual({
			available: true,
			complete: true,
			error: null,
			expenseCount: 3,
			scope: "category_all_expenses",
			totals: [
				{ amount: 3, currency: "JPY" },
				{ amount: 0.3, currency: "USD" },
			],
		});
	});
	it.each([undefined, "XXX"])(
		"suppresses all totals, not just bad currency %s",
		async (currencySnapshot) => {
			const f = await fixture();
			await addExpense(f, { amount: 100 });
			await addExpense(f, { amount: 2, currencySnapshot });
			const { category } = await f.t.query(categoryReadRefs.get, {
				...f.credential,
				categoryId: f.categoryId,
			});
			expect(category.usage).toMatchObject({
				available: false,
				complete: true,
				error: currencySnapshot
					? "MONEY_CURRENCY_UNSUPPORTED"
					: "MONEY_CURRENCY_UNKNOWN",
				expenseCount: 2,
				totals: null,
			});
		}
	);
	it.each([
		{ amount: 0.001, currencySnapshot: "USD" },
		{ amount: 1.1, currencySnapshot: "JPY" },
		{ amount: 1e16, currencySnapshot: "USD" },
		{ amount: -1, currencySnapshot: "USD" },
	])("rejects unsafe expense money %j", async (values) => {
		const f = await fixture();
		await addExpense(f, values);
		await expect(
			f.t.query(categoryReadRefs.get, {
				...f.credential,
				categoryId: f.categoryId,
			})
		).rejects.toThrow("MONEY_");
	});
	it("does not fabricate a monetary total on minor-unit overflow", async () => {
		const f = await fixture();
		await addExpense(f, { amount: 90_071_992_547_400 });
		await addExpense(f, { amount: 90_071_992_547_400 });
		expect(
			(
				await f.t.query(categoryReadRefs.get, {
					...f.credential,
					categoryId: f.categoryId,
				})
			).category.usage
		).toMatchObject({
			available: false,
			error: "MONEY_AMOUNT_UNSAFE",
			totals: null,
		});
	});
	it("reports exactly 500 expenses completely and fails closed at 501", async () => {
		const f = await fixture();
		await bulkExpenses(f, 500);
		expect(
			(
				await f.t.query(categoryReadRefs.get, {
					...f.credential,
					categoryId: f.categoryId,
				})
			).category.usage
		).toMatchObject({
			complete: true,
			expenseCount: 500,
			totals: [{ amount: 5, currency: "USD" }],
		});
		await addExpense(f);
		await expect(
			f.t.query(categoryReadRefs.get, {
				...f.credential,
				categoryId: f.categoryId,
			})
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
	});
	it("bounds aggregate fan-out across a page", async () => {
		const f = await fixture();
		await bulkExpenses(f, 500);
		for (let index = 0; index < 4; index += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
			await bulkExpenses(f, 500, await addCategory(f));
		}
		await expect(
			f.t.query(categoryReadRefs.list, { ...f.credential, cycleId: f.cycleId })
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
	});
});

describe("prior-cycle unused suggestions", () => {
	it("uses strictly nearest prior START, trims/case-folds even hidden current names, and separates planned from actual", async () => {
		const f = await fixture();
		const older = await addCycle(f, "2026-01-01", "Older", "2026-12-01");
		const prior = await addCycle(f, "2026-02-01", "February");
		await addCycle(f, START, "Same start", "2026-03-20");
		await addCategory(f, { cycleId: older, name: "Not nearest" });
		await addCategory(f, { cycleId: prior, name: "  fOoD " });
		await addCategory(f, { isHidden: true, name: " CURRENT HIDDEN " });
		await addCategory(f, { cycleId: prior, name: "current hidden" });
		const priorId = await addCategory(f, {
			cycleId: prior,
			name: "Travel",
			planCurrencySnapshot: "EUR",
			plannedAmount: 80,
		});
		await addExpense(f, {
			amount: 12.5,
			categoryId: priorId,
			currencySnapshot: "USD",
			cycleId: prior,
		});
		const before = await f.t.run(async (ctx) => await ctx.db.get(priorId));
		const result = await f.t.query(categoryReadRefs.previous, {
			...f.credential,
			currentCycleId: f.cycleId,
		});
		expect(categoryPreviousPageSchema.safeParse(result).success).toBe(true);
		expect(result).toMatchObject({
			comparison: "trim_case_insensitive_name",
			currentCategoryCount: 2,
			currentCycle: { id: f.cycleId },
			currentNamesComplete: true,
			sourceCycle: { id: prior, name: "February" },
		});
		expect(result.suggestions).toHaveLength(1);
		expect(result.suggestions[0]).toMatchObject({
			category: { cycle: { id: prior }, id: priorId },
			priorActual: {
				available: true,
				complete: true,
				expenseCount: 1,
				totals: [{ amount: 12.5, currency: "USD" }],
			},
			priorPlanned: { amount: 80, available: true, currency: "EUR" },
		});
		expect(await f.t.run(async (ctx) => await ctx.db.get(priorId))).toEqual(
			before
		);
	});
	it("returns no source when there is no strictly earlier cycle", async () => {
		const f = await fixture();
		await addCycle(f, START, "Same start", "2026-04-02");
		const result = await f.t.query(categoryReadRefs.previous, {
			...f.credential,
			currentCycleId: f.cycleId,
		});
		expect(result).toMatchObject({
			complete: true,
			nextCursor: null,
			scanned: 0,
			sourceCycle: null,
			suggestions: [],
		});
	});
	it("rejects ties at nearest prior start regardless of different end dates", async () => {
		const f = await fixture();
		await addCycle(f, "2026-02-01", "A", "2026-02-15");
		await addCycle(f, "2026-02-01", "B", "2026-02-28");
		await expect(
			f.t.query(categoryReadRefs.previous, {
				...f.credential,
				currentCycleId: f.cycleId,
			})
		).rejects.toThrow("CYCLE_AMBIGUOUS");
	});
	it("fails closed when current-name comparison exceeds 500 instead of suggesting already used names", async () => {
		const f = await fixture();
		await addCycle(f, "2026-02-01");
		await bulkCategories(f, 500);
		await expect(
			f.t.query(categoryReadRefs.previous, {
				...f.credential,
				currentCycleId: f.cycleId,
			})
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
	});
	it("checks every current-name join and prior join even when no suggestions match", async () => {
		const f = await fixture();
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.categoryId, { categoryTypeId: f.foreignTypeId })
		);
		await expect(
			f.t.query(categoryReadRefs.previous, {
				...f.credential,
				currentCycleId: f.cycleId,
			})
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.categoryId, { categoryTypeId: f.categoryTypeId })
		);
		const prior = await addCycle(f, "2026-02-01");
		await addCategory(f, {
			cycleId: prior,
			name: "Food",
			userId: f.foreignUserId,
		});
		await expect(
			f.t.query(categoryReadRefs.previous, {
				...f.credential,
				currentCycleId: f.cycleId,
				query: "absent",
			})
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
	});
});

describe("category-type usage", () => {
	it("counts owned links across all cycles, including hidden links and raw legacy style", async () => {
		const f = await fixture();
		const prior = await addCycle(f, "2026-02-01");
		await addCategory(f, {
			categoryTypeId: f.categoryTypeId,
			cycleId: prior,
			isHidden: true,
		});
		await addCategory(f, { categoryTypeId: f.categoryTypeId, cycleId: prior });
		const result = await f.t.query(categoryReadRefs.type, {
			...f.credential,
			categoryTypeId: f.categoryTypeId,
		});
		expect(categoryTypeDetailSchema.safeParse(result).success).toBe(true);
		expect(result.categoryType).toMatchObject({
			color: "green",
			id: f.categoryTypeId,
			usage: {
				categoryCount: 3,
				complete: true,
				cycleCount: 2,
				hiddenCategoryCount: 1,
				scope: "all_cycles",
			},
		});
		const page = await f.t.query(categoryReadRefs.types, f.credential);
		expect(categoryTypePageSchema.safeParse(page).success).toBe(true);
		expect(page.types).toEqual([result.categoryType]);
	});
	it("returns complete zero usage and preserves non-hex legacy color without claiming validity", async () => {
		const f = await fixture();
		const categoryTypeId = await f.t.run(
			async (ctx) =>
				await ctx.db.insert("category_types", {
					color: "legacy invalid color",
					createdAt: 1,
					name: "Unused",
					userId: f.userId,
				})
		);
		expect(
			(
				await f.t.query(categoryReadRefs.type, {
					...f.credential,
					categoryTypeId,
				})
			).categoryType
		).toMatchObject({
			color: "legacy invalid color",
			order: null,
			usage: {
				categoryCount: 0,
				complete: true,
				cycleCount: 0,
				hiddenCategoryCount: 0,
			},
		});
	});
	it("counts all 500 links and never presents a 500-row sample as full usage at 501", async () => {
		const f = await fixture();
		await bulkCategories(f, 499, { categoryTypeId: f.categoryTypeId });
		expect(
			(
				await f.t.query(categoryReadRefs.type, {
					...f.credential,
					categoryTypeId: f.categoryTypeId,
				})
			).categoryType.usage.categoryCount
		).toBe(500);
		await addCategory(f, { categoryTypeId: f.categoryTypeId });
		await expect(
			f.t.query(categoryReadRefs.type, {
				...f.credential,
				categoryTypeId: f.categoryTypeId,
			})
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await expect(
			f.t.query(categoryReadRefs.types, f.credential)
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
	});
});

describe("indexed category pagination and response bounds", () => {
	it("continues beyond 600 rows with empty filtered pages and a late partial-name match", async () => {
		const f = await fixture();
		const ids = await bulkCategories(f, 601);
		let cursor: string | null = null;
		let scanned = 0;
		const found: string[] = [];
		let pages = 0;
		do {
			// biome-ignore lint/performance/noAwaitInLoops: Read each page in sequence using the preceding cursor or fixture state.
			const page: CategoryPage = await f.t.query(categoryReadRefs.list, {
				...f.credential,
				cursor,
				cycleId: f.cycleId,
				limit: 50,
				mode: "partial",
				query: "TARGET",
			});
			expect(categoryPageSchema.safeParse(page).success).toBe(true);
			expect(page.scanned).toBeLessThanOrEqual(50);
			expect(page.globalFilteredCount).toBeNull();
			if (pages === 0) {
				expect(page).toMatchObject({
					categories: [],
					complete: false,
					scanIncomplete: true,
				});
			}
			scanned += page.scanned;
			found.push(...page.categories.map((category) => category.id));
			cursor = page.nextCursor;
			pages += 1;
		} while (cursor !== null && pages < 20);
		expect(scanned).toBe(602);
		expect(pages).toBe(13);
		expect(found).toEqual([ids[600]]);
		const exact = await f.t.query(categoryReadRefs.list, {
			...f.credential,
			cycleId: f.cycleId,
			limit: 50,
			query: "target",
			sort: "order_desc",
		});
		expect(exact.categories).toEqual([]);
	});
	it("paginates previous suggestions beyond 500 source categories without a full-scan ceiling", async () => {
		const f = await fixture();
		const prior = await addCycle(f, "2026-02-01");
		await bulkCategories(f, 601, { cycleId: prior });
		let cursor: string | null = null;
		let found = 0;
		let scanned = 0;
		do {
			// biome-ignore lint/performance/noAwaitInLoops: Read each page in sequence using the preceding cursor or fixture state.
			const page: CategoryPreviousPage = await f.t.query(
				categoryReadRefs.previous,
				{
					...f.credential,
					currentCycleId: f.cycleId,
					cursor,
					limit: 50,
					query: "Late TARGET",
				}
			);
			found += page.suggestions.length;
			scanned += page.scanned;
			cursor = page.nextCursor;
		} while (cursor !== null && scanned < 700);
		expect(scanned).toBe(601);
		expect(found).toBe(1);
	});
	it("paginates more than 600 types and keeps indexed order stable", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			for (let index = 0; index < 601; index += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("category_types", {
					createdAt: 1,
					name: index === 600 ? "Late" : "Other",
					order: index + 1,
					userId: f.userId,
				});
			}
		});
		let cursor: string | null = null;
		let found = 0;
		let scanned = 0;
		do {
			// biome-ignore lint/performance/noAwaitInLoops: Read each page in sequence using the preceding cursor or fixture state.
			const page: CategoryTypePage = await f.t.query(categoryReadRefs.types, {
				...f.credential,
				cursor,
				limit: 50,
				query: " late ",
			});
			found += page.types.length;
			scanned += page.scanned;
			cursor = page.nextCursor;
		} while (cursor !== null && scanned < 700);
		expect(scanned).toBe(602);
		expect(found).toBe(1);
		const desc = await f.t.query(categoryReadRefs.types, {
			...f.credential,
			limit: 2,
			sort: "order_desc",
		});
		expect(desc.types.map((categoryType) => categoryType.order)).toEqual([
			601, 600,
		]);
	});
	it("binds cursors to normalized selectors, endpoint, user, resource and exact credential", async () => {
		const f = await fixture();
		await bulkCategories(f, 2);
		const page = await f.t.query(categoryReadRefs.list, {
			...f.credential,
			cycleId: f.cycleId,
			limit: 1,
			query: " FOOD ",
		});
		expect(page.nextCursor).not.toBeNull();
		const base = {
			...f.credential,
			cursor: page.nextCursor,
			cycleId: f.cycleId,
			limit: 1,
			query: "food",
		};
		await expect(f.t.query(categoryReadRefs.list, base)).resolves.toMatchObject(
			{ categories: [] }
		);
		for (const selector of [
			{ query: "other" },
			{ includeHidden: true },
			{ categoryTypeId: null },
			{ sort: "order_desc" as const },
			{ mode: "partial" as const },
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(
				f.t.query(categoryReadRefs.list, { ...base, ...selector })
			).rejects.toThrow("INVALID_INPUT");
		}
		await expect(
			f.t.query(categoryReadRefs.types, {
				...f.credential,
				cursor: page.nextCursor,
			})
		).rejects.toThrow("INVALID_INPUT");
		await expect(
			f.t.query(categoryReadRefs.previous, {
				...f.credential,
				currentCycleId: f.cycleId,
				cursor: page.nextCursor,
			})
		).rejects.toThrow("INVALID_INPUT");
		await f.t.run(
			async (ctx) =>
				await ctx.db.insert("mcp_oauth_tokens", {
					connectionId: f.connectionId,
					expiresAt: Date.now() + 60_000,
					kind: "access",
					scopes: ["spendly:read"],
					tokenHash: "b".repeat(64),
				})
		);
		await expect(
			f.t.query(categoryReadRefs.list, { ...base, tokenHash: "b".repeat(64) })
		).rejects.toThrow("INVALID_INPUT");
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.connectionId, { userId: f.foreignUserId })
		);
		await expect(
			f.t.query(categoryReadRefs.list, { ...base, cycleId: f.foreignCycleId })
		).rejects.toThrow("INVALID_INPUT");
	});
	it("rejects oversized output instead of silently truncating rows or styles", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			for (let index = 0; index < 49; index += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("categories", {
					createdAt: 1,
					cycleId: f.cycleId,
					icon: "i".repeat(200),
					name: "x".repeat(200),
					order: index + 1,
					userId: f.userId,
				});
			}
		});
		await expect(
			f.t.query(categoryReadRefs.list, {
				...f.credential,
				cycleId: f.cycleId,
				limit: 50,
			})
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.categoryTypeId, { color: "x".repeat(201) })
		);
		await expect(
			f.t.query(categoryReadRefs.type, {
				...f.credential,
				categoryTypeId: f.categoryTypeId,
			})
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
	});
});
