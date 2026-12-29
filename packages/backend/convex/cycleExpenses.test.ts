// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";

const setup = async () => {
	const test = convexTest(schema, modules);
	const owner = test.withIdentity({ subject: "cycle-expenses-owner" });
	const stranger = test.withIdentity({ subject: "cycle-expenses-stranger" });
	await owner.mutation(api.users.create, { email: "owner@example.test" });
	await stranger.mutation(api.users.create, { email: "other@example.test" });
	const addCycle = async (startDate: string, endDate: string) =>
		await owner.mutation(api.cycles.create, {
			endDate,
			name: startDate,
			startDate,
		});
	const addCategory = async (cycleId: Id<"expense_cycles">, name: string) =>
		(await owner.mutation(api.categories.create, { cycleId, name }))?._id;
	const addExpense = async (
		date: string,
		amount: number,
		categoryId?: Id<"categories">
	) =>
		(
			await owner.mutation(api.expenses.create, {
				accountId: null,
				amount,
				categoryId,
				date,
				spentOn: `Expense ${amount}`,
			})
		)._id;
	const get = async (expenseId: Id<"expenses">) =>
		await owner.query(api.expenses.get, { expenseId });
	const getSpent = async (cycleId: Id<"expense_cycles">) =>
		(await owner.query(api.aggregations.getCycleSummary, { cycleId }))
			.totalSpent;
	return {
		addCategory,
		addCycle,
		addExpense,
		get,
		getSpent,
		owner,
		stranger,
		test,
	};
};

describe("expenses follow a cycle's dates", () => {
	it("adds earlier expenses without a cycle to a new one", async () => {
		const { addCycle, addExpense, get, getSpent, owner, stranger } =
			await setup();
		const december = await addCycle("2026-12-01", "2027-01-01");
		const kept = await addExpense("2026-12-31", 7);
		const rent = await addExpense("2027-01-01", 22_000);
		await addExpense("2027-01-31", 1500);
		const later = await addExpense("2027-02-01", 5);
		const foreign = await stranger.mutation(api.expenses.create, {
			accountId: null,
			amount: 99,
			date: "2027-01-02",
		});
		const dates = { endDate: "2027-02-01", startDate: "2027-01-01" };
		expect(await owner.query(api.cycles.previewDates, dates)).toEqual({
			joining: { amount: 23_500, count: 2 },
			leaving: { amount: 0, count: 0, losingCategory: 0 },
		});

		const january = await addCycle(dates.startDate, dates.endDate);
		expect(await getSpent(january._id)).toBe(23_500);
		expect(await get(rent)).toMatchObject({
			amount: 22_000,
			cycleId: january._id,
			date: "2027-01-01",
			spentOn: "Expense 22000",
		});
		expect((await get(kept)).cycleId).toBe(december._id);
		expect((await get(later)).cycleId).toBeUndefined();
		expect(
			(await stranger.query(api.expenses.get, { expenseId: foreign._id }))
				.cycleId
		).toBeUndefined();
	});

	it("adds them when a cycle is extended", async () => {
		const { addCycle, addExpense, get, owner } = await setup();
		const cycle = await addCycle("2026-12-01", "2026-12-31");
		const dinner = await addExpense("2026-12-31", 500);
		expect((await get(dinner)).cycleId).toBeUndefined();
		await owner.mutation(api.cycles.update, {
			endDate: "2027-01-01",
			id: cycle._id,
		});
		expect((await get(dinner)).cycleId).toBe(cycle._id);
	});

	it("moves expenses out of a shortened cycle only when asked to", async () => {
		const { addCategory, addCycle, addExpense, get, getSpent, owner } =
			await setup();
		const cycle = await addCycle("2026-12-01", "2027-01-01");
		const eatingOut = await addCategory(cycle._id, "Eating out");
		const dinner = await addExpense("2026-12-31", 2000, eatingOut);
		const lunch = await addExpense("2026-12-30", 300, eatingOut);
		const taxi = await addExpense("2026-12-31", 100);
		const change = { endDate: "2026-12-31", id: cycle._id };
		expect(
			await owner.query(api.cycles.previewDates, {
				...change,
				startDate: "2026-12-01",
			})
		).toEqual({
			joining: { amount: 0, count: 0 },
			leaving: { amount: 2100, count: 2, losingCategory: 1 },
		});

		await owner.mutation(api.cycles.update, change);
		expect(await getSpent(cycle._id)).toBe(2400);
		await owner.mutation(api.cycles.update, {
			endDate: "2027-01-01",
			id: cycle._id,
		});

		await owner.mutation(api.cycles.update, {
			...change,
			moveOutExpenses: true,
		});
		expect(await getSpent(cycle._id)).toBe(300);
		const moved = await get(dinner);
		expect(moved).toMatchObject({
			amount: 2000,
			date: "2026-12-31",
			spentOn: "Expense 2000",
		});
		expect([moved.cycleId, moved.categoryId]).toEqual([undefined, undefined]);
		expect((await get(taxi)).cycleId).toBeUndefined();
		expect(await get(lunch)).toMatchObject({
			categoryId: eatingOut,
			cycleId: cycle._id,
		});
		// The category itself stays, with its other expenses.
		expect(
			(await owner.query(api.categories.list, { cycleId: cycle._id })).map(
				({ name }) => name
			)
		).toEqual(["Eating out"]);
	});

	it("moves to the cycle covering the day, keeping a category of the same name", async () => {
		const { addCategory, addCycle, addExpense, get, owner } = await setup();
		const december = await addCycle("2026-12-01", "2027-01-01");
		const dinner = await addExpense(
			"2026-12-31",
			2000,
			await addCategory(december._id, "Eating out")
		);
		const gift = await addExpense(
			"2026-12-31",
			700,
			await addCategory(december._id, "Gifts")
		);
		// Shortened without moving anything out, as the CLI does.
		await owner.mutation(api.cycles.update, {
			endDate: "2026-12-31",
			id: december._id,
		});
		const january = await addCycle("2026-12-31", "2027-02-01");
		const januaryEatingOut = await addCategory(january._id, " eating OUT ");
		const change = {
			endDate: "2026-12-30",
			id: december._id,
			startDate: "2026-12-01",
		};
		expect(
			(await owner.query(api.cycles.previewDates, change)).leaving
		).toEqual({ amount: 2700, count: 2, losingCategory: 1 });
		await owner.mutation(api.cycles.update, {
			...change,
			moveOutExpenses: true,
		});
		expect(await get(dinner)).toMatchObject({
			categoryId: januaryEatingOut,
			cycleId: january._id,
		});
		const movedGift = await get(gift);
		expect(movedGift.cycleId).toBe(january._id);
		expect(movedGift.categoryId).toBeUndefined();
	});

	it("touches no expense when only the name changes", async () => {
		const { addCycle, addExpense, get, owner } = await setup();
		const cycle = await addCycle("2026-12-01", "2027-01-01");
		const outside = await addExpense("2026-12-31", 10);
		await owner.mutation(api.cycles.update, {
			endDate: "2026-12-31",
			id: cycle._id,
		});
		const before = await get(outside);
		const dates = { endDate: "2026-12-31", startDate: "2026-12-01" };
		await owner.mutation(api.cycles.update, {
			...dates,
			id: cycle._id,
			moveOutExpenses: true,
			name: "Renamed",
		});
		expect(await get(outside)).toEqual({ ...before, cycleName: "Renamed" });
		expect(
			await owner.query(api.cycles.previewDates, { ...dates, id: cycle._id })
		).toEqual({
			joining: { amount: 0, count: 0 },
			leaving: { amount: 0, count: 0, losingCategory: 0 },
		});
	});

	it("previews only the reader's own cycle", async () => {
		const { addCycle, stranger, test } = await setup();
		const cycle = await addCycle("2026-12-01", "2027-01-01");
		const args = {
			endDate: "2026-12-31",
			id: cycle._id,
			startDate: "2026-12-01",
		};
		await expect(stranger.query(api.cycles.previewDates, args)).rejects.toThrow(
			"UNAUTHORIZED"
		);
		await expect(test.query(api.cycles.previewDates, args)).rejects.toThrow();
	});
});
