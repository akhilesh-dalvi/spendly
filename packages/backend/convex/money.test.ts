import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import { forEachSequential } from "./lib/async";
import schema from "./schema";
import { modules } from "./test.setup";

const setup = async () => {
	const test = convexTest(schema, modules);
	const client = test.withIdentity({ subject: "money-owner" });
	const userId = await client.mutation(api.users.create, {
		email: "money@example.com",
	});
	const cycle = await client.mutation(api.cycles.create, {
		endDate: "2026-10-01",
		name: "September",
		startDate: "2026-09-01",
	});
	return { client, cycle, test, userId };
};

const nextCycle = {
	endDate: "2026-11-01",
	name: "October",
	startDate: "2026-10-01",
};

describe("recorded evidence without changing legacy Web and CLI semantics", () => {
	it("keeps scalar summaries available for mixed and unknown recorded units", async () => {
		const { test, client, userId, cycle } = await setup();
		await client.mutation(api.expenses.create, {
			accountId: null,
			amount: 1,
			date: "2026-09-01",
		});
		await client.mutation(api.users.updateCurrency, { currency: "EUR" });
		await client.mutation(api.expenses.create, {
			accountId: null,
			amount: 2,
			date: "2026-09-02",
		});
		await test.run(
			async (ctx) =>
				await ctx.db.insert("expenses", {
					amount: 3,
					createdAt: 1,
					cycleId: cycle._id,
					date: "2026-09-03",
					userId,
				})
		);
		expect(
			await client.query(api.aggregations.getCycleSummary, {
				cycleId: cycle._id,
			})
		).toMatchObject({
			remaining: -6,
			totalPlanned: 0,
			totalSpent: 6,
		});
		expect(
			await client.query(api.cli.v1.resources.getSummary, {
				cycleId: cycle._id,
				today: "2026-09-03",
			})
		).toMatchObject({ remaining: -6, totalPlanned: 0, totalSpent: 6 });
		const next = await client.mutation(api.cycles.create, nextCycle);
		expect(
			await client.query(api.aggregations.compareMultiple, {
				cycleIds: [cycle._id, next._id],
			})
		).toEqual([
			expect.objectContaining({ totalSpent: 6 }),
			expect.objectContaining({ totalSpent: 0 }),
		]);
	});

	it("records explicit new units while CLI presentation follows current preferences", async () => {
		const { test, client } = await setup();
		const expense = await client.mutation(api.expenses.create, {
			accountId: null,
			amount: 10,
			date: "2026-09-01",
		});
		expect(expense.currencySnapshot).toBe("USD");
		await client.mutation(api.users.updateCurrency, { currency: "EUR" });
		const metadata = await client.mutation(api.expenses.update, {
			amount: 10,
			id: expense._id,
			spentOn: "Only a note",
		});
		expect(metadata).toMatchObject({
			createdSource: "web",
			currencySnapshot: "USD",
			lastModifiedSource: "web",
			revision: 2,
		});
		expect(
			await client.query(api.cli.v1.expenses.get, { expenseId: expense._id })
		).toMatchObject({ currency: "EUR" });
		await client.mutation(api.expenses.update, { amount: 12, id: expense._id });
		expect(
			(await test.run(async (ctx) => await ctx.db.get(expense._id)))
				?.currencySnapshot
		).toBeUndefined();
		const newer = await client.mutation(api.expenses.create, {
			accountId: null,
			amount: 5,
			date: "2026-09-03",
		});
		expect(newer.currencySnapshot).toBe("EUR");
	});

	it("never backfills unknown expense units on metadata or amount edits", async () => {
		const { test, client, userId } = await setup();
		const expenseId = await test.run(
			async (ctx) =>
				await ctx.db.insert("expenses", {
					amount: 10,
					createdAt: 1,
					date: "2026-09-01",
					userId,
				})
		);
		await client.mutation(api.users.updateCurrency, { currency: "EUR" });
		await client.mutation(api.expenses.update, {
			amount: 10,
			id: expenseId,
			spentOn: "Note",
		});
		expect(
			(await test.run(async (ctx) => await ctx.db.get(expenseId)))
				?.currencySnapshot
		).toBeUndefined();
		await client.mutation(api.cli.v1.expenses.update, {
			amount: 12,
			expectedRevision: 2,
			expenseId,
			idempotencyKey: "legacy-correction",
		});
		expect(
			(await test.run(async (ctx) => await ctx.db.get(expenseId)))
				?.currencySnapshot
		).toBeUndefined();
		expect(
			await client.query(api.cli.v1.expenses.get, { expenseId })
		).toMatchObject({ amount: 12, currency: "EUR" });
	});

	it("snapshots changed plans without relabeling unchanged or legacy onboarding plans", async () => {
		const { test, client, userId, cycle } = await setup();
		const category = await client.mutation(api.categories.create, {
			cycleId: cycle._id,
			name: "Food",
			plannedAmount: 100,
		});
		if (!category) {
			throw new Error("Expected category");
		}
		expect(category.planCurrencySnapshot).toBe("USD");
		await client.mutation(api.users.updateCurrency, { currency: "EUR" });
		const rename = await client.mutation(api.categories.update, {
			id: category._id,
			name: "Groceries",
			plannedAmount: 100,
		});
		expect(rename?.planCurrencySnapshot).toBe("USD");
		const changed = await client.mutation(api.categories.update, {
			id: category._id,
			plannedAmount: 120,
		});
		expect(changed?.planCurrencySnapshot).toBe("EUR");
		const legacyId = await test.run(async (ctx) => {
			await ctx.db.patch(userId, { onboardingCycleId: cycle._id });
			return await ctx.db.insert("categories", {
				createdAt: 1,
				cycleId: cycle._id,
				name: "Legacy",
				order: 1,
				plannedAmount: 10,
				userId,
			});
		});
		await client.mutation(api.categories.update, {
			id: legacyId,
			name: "Renamed",
			plannedAmount: 10,
		});
		expect(
			(await test.run(async (ctx) => await ctx.db.get(legacyId)))
				?.planCurrencySnapshot
		).toBeUndefined();
		await client.mutation(api.categories.saveOnboardingCategories, {
			categories: [
				{ categoryId: legacyId, name: "Still legacy", plannedAmount: 10 },
				{ name: "New zero", plannedAmount: 0 },
			],
			cycleId: cycle._id,
		});
		const categories = await client.query(api.categories.list, {
			cycleId: cycle._id,
		});
		expect(
			categories.find((item) => item._id === legacyId)?.planCurrencySnapshot
		).toBeUndefined();
		expect(
			categories.find((item) => item.name === "New zero")?.planCurrencySnapshot
		).toBe("EUR");
		await client.mutation(api.categories.saveOnboardingCategories, {
			categories: [
				{ categoryId: legacyId, name: "Replaced", plannedAmount: 20 },
			],
			cycleId: cycle._id,
		});
		expect(
			(await test.run(async (ctx) => await ctx.db.get(legacyId)))
				?.planCurrencySnapshot
		).toBe("EUR");
	});

	it("preserves legacy cycle-copy behavior without claiming unknown or mismatched plan units", async () => {
		const { test, client, cycle } = await setup();
		const category = await client.mutation(api.categories.create, {
			cycleId: cycle._id,
			name: "Food",
			plannedAmount: 100,
		});
		if (!category) {
			throw new Error("Expected category");
		}
		const known = await client.mutation(api.cycles.create, {
			...nextCycle,
			copyFromCycleId: cycle._id,
			includePlannedAmounts: true,
		});
		expect(
			(await client.query(api.categories.list, { cycleId: known._id }))[0]
		).toMatchObject({ planCurrencySnapshot: "USD", plannedAmount: 100 });
		await client.mutation(api.users.updateCurrency, { currency: "EUR" });
		const mismatched = await client.mutation(api.cycles.create, {
			copyFromCycleId: cycle._id,
			endDate: "2026-12-01",
			includePlannedAmounts: true,
			name: "November",
			startDate: "2026-11-01",
		});
		const [mismatch] = await client.query(api.categories.list, {
			cycleId: mismatched._id,
		});
		expect(mismatch?.plannedAmount).toBe(100);
		expect(mismatch?.planCurrencySnapshot).toBeUndefined();
		await test.run(
			async (ctx) =>
				await ctx.db.patch(category._id, { planCurrencySnapshot: undefined })
		);
		const legacy = await client.mutation(api.cycles.create, {
			copyFromCycleId: cycle._id,
			endDate: "2027-01-01",
			includePlannedAmounts: true,
			name: "December",
			startDate: "2026-12-01",
		});
		const [unknown] = await client.query(api.categories.list, {
			cycleId: legacy._id,
		});
		expect(unknown?.plannedAmount).toBe(100);
		expect(unknown?.planCurrencySnapshot).toBeUndefined();
		const replaced = await client.mutation(api.cycles.create, {
			categoryPlannedOverrides: [{ id: category._id, plannedAmount: 50 }],
			copyFromCycleId: cycle._id,
			endDate: "2027-02-01",
			name: "January",
			startDate: "2027-01-01",
		});
		expect(
			(await client.query(api.categories.list, { cycleId: replaced._id }))[0]
		).toMatchObject({ planCurrencySnapshot: "EUR", plannedAmount: 50 });
	});

	it("keeps CLI plan snapshots fresh when editing MCP-created plans without new precision restrictions", async () => {
		const { test, client, cycle } = await setup();
		const category = await client.mutation(
			api.cli.v1.resources.createCategory,
			{
				cycleId: cycle._id,
				idempotencyKey: "plan-create",
				name: "CLI plan",
				plannedAmount: 100,
			}
		);
		expect(category).toMatchObject({
			planCurrencySnapshot: "USD",
			plannedAmount: 100,
		});
		await test.run(
			async (ctx) =>
				await ctx.db.patch(category.id, {
					createdSource: "mcp",
					lastModifiedSource: "mcp",
					revision: 3,
				})
		);
		await client.mutation(api.users.updateCurrency, { currency: "EUR" });
		await forEachSequential(
			[
				["unchanged", 100, "USD"],
				["changed", 120, "EUR"],
				["clear", null, undefined],
			] as const,
			async ([key, amount, expectedCurrency]) => {
				const input = { categoryId: category.id, plannedAmount: amount };
				const preview = await client.query(
					api.cli.v1.resources.previewCategoryEdit,
					input
				);
				const edited = await client.mutation(
					api.cli.v1.resources.editCategory,
					{
						...input,
						expectedEditSnapshot: preview.editSnapshot,
						idempotencyKey: `plan-${key}`,
					}
				);
				expect(edited.plannedAmount).toBe(amount);
				expect(
					(await test.run(async (ctx) => await ctx.db.get(category.id)))
						?.planCurrencySnapshot
				).toBe(expectedCurrency);
			}
		);
		await client.mutation(api.users.updateCurrency, { currency: "JPY" });
		const fractional = await client.mutation(
			api.cli.v1.resources.createCategory,
			{
				cycleId: cycle._id,
				idempotencyKey: "plan-legacy-precision",
				name: "Fractional JPY remains accepted by CLI",
				plannedAmount: 0.1,
			}
		);
		expect(fractional.plannedAmount).toBe(0.1);
		expect(
			(await test.run(async (ctx) => await ctx.db.get(fractional.id)))
				?.planCurrencySnapshot
		).toBeUndefined();
	});

	it("does not impose new precision failures or invent USD evidence from a display fallback", async () => {
		const { test, client, userId, cycle } = await setup();
		await client.mutation(api.users.updateCurrency, { currency: "JPY" });
		const expense = await client.mutation(api.expenses.create, {
			accountId: null,
			amount: 1.01,
			date: "2026-09-02",
		});
		expect(expense.currencySnapshot).toBeUndefined();
		const category = await client.mutation(api.categories.create, {
			cycleId: cycle._id,
			name: "Fraction",
			plannedAmount: 0.1,
		});
		expect(category?.planCurrencySnapshot).toBeUndefined();
		await test.run(
			async (ctx) => await ctx.db.patch(userId, { currency: undefined })
		);
		const fallback = await client.mutation(api.expenses.create, {
			accountId: null,
			amount: 1,
			date: "2026-09-03",
		});
		expect(fallback.currencySnapshot).toBeUndefined();
		expect(
			await client.query(api.cli.v1.expenses.get, { expenseId: fallback._id })
		).toMatchObject({ currency: "USD" });
	});
});
