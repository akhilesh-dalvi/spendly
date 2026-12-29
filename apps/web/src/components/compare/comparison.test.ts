import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compareCycles, describeComparison } from "./comparison";
import type { ChangePair } from "./selection";

type Spending = Record<string, [spent: number, planned?: number]>;

const money = (amount: number) => `$${amount.toFixed(2)}`;

const toStat = (name: string, [spent, planned]: Spending[string]) => ({
	categoryId: name === "Uncategorized" ? "uncategorized" : `${name}-id`,
	icon: null,
	name,
	planned: planned ?? null,
	spent,
	typeColor: null,
});

/** A cycle for a month of 2026, and what was spent in it. */
function month(number: number, name: string, spending: Spending) {
	const toDate = (value: number) =>
		new Date(Date.UTC(2026, value - 1, 1)).toISOString().slice(0, 10);
	const categoryStats = Object.entries(spending).map(([category, amounts]) =>
		toStat(category, amounts)
	);
	const cycle = {
		_id: name as Id<"expense_cycles">,
		endDate: toDate(number + 1),
		name,
		startDate: toDate(number),
	};
	return {
		cycle,
		summary: {
			categoryStats,
			totalPlanned: categoryStats.reduce(
				(total, { planned }) => total + (planned ?? 0),
				0
			),
			totalSpent: categoryStats.reduce((total, { spent }) => total + spent, 0),
		},
	};
}

const comparePair = (pair: ChangePair, ...months: ReturnType<typeof month>[]) =>
	compareCycles(
		months.map(({ cycle }) => cycle),
		Object.fromEntries(
			months.map(({ cycle, summary }) => [cycle._id, summary])
		),
		pair
	);
const compare = (...months: ReturnType<typeof month>[]) =>
	comparePair({}, ...months);
const describeMonths = (...months: ReturnType<typeof month>[]) =>
	describeComparison(compare(...months), money);

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date("2026-12-30T12:00:00"));
});
afterEach(() => vi.useRealTimers());

const october = month(10, "October 2026", {
	Food: [60, 100],
	Fun: [20],
	Rent: [500, 500],
});
const november = month(11, "November 2026", {
	Food: [90, 80],
	Rent: [500, 500],
});
const december = month(12, "December 2026", {
	Food: [50, 80],
	Rent: [500, 500],
	Travel: [300, 250],
	Uncategorized: [6],
});
const january = month(13, "January 2027", { Food: [0, 80], Rent: [0, 500] });

describe("comparing cycles", () => {
	it("lines them up by date, whichever was picked first", () => {
		const { cycles, from, to } = compare(january, december, october);
		expect(cycles.map(({ shortName }) => shortName)).toEqual([
			"Oct",
			"Dec",
			"Jan",
		]);
		expect(from?.name).toBe("October 2026");
		expect(to?.name).toBe("December 2026");
	});

	it("puts the biggest change first and accounts for every expense", () => {
		const { categories, change } = compare(november, december);
		expect(categories.map((item) => [item.name, item.change])).toEqual([
			["Travel", 300],
			["Food", -40],
			["Uncategorized", 6],
			["Rent", 0],
		]);
		expect(change).toBe(266);
		expect(categories.reduce((sum, item) => sum + (item.change ?? 0), 0)).toBe(
			change
		);
	});

	it("tells overspending from spending without a plan", () => {
		const { categories } = compare(november, december);
		const [travel, food, uncategorized] = categories;
		expect(travel.amounts).toMatchObject([
			undefined,
			{ left: -50, spent: 300 },
		]);
		expect(food.amounts).toMatchObject([
			{ left: -10, planned: 80 },
			{ left: 30, planned: 80 },
		]);
		expect(uncategorized.amounts[1]).toMatchObject({
			left: undefined,
			planned: undefined,
		});
	});

	it("averages from three cycles on, with nothing for a missing category", () => {
		expect(compare(november, december).average).toBeUndefined();
		const { average, categories } = compare(october, november, december);
		expect(average).toBe(675.33);
		expect(
			Object.fromEntries(categories.map((item) => [item.name, item.average]))
		).toEqual({
			Food: 66.67,
			Fun: 6.67,
			Rent: 500,
			Travel: 100,
			Uncategorized: 2,
		});
	});

	it("matches categories by name in any case, and adds up repeated ones", () => {
		const first = month(10, "First", { Food: [10, 20], "food ": [5, 10] });
		const second = month(11, "Second", { FOOD: [7] });
		const { categories } = compare(first, second);
		expect(categories).toHaveLength(1);
		expect(categories[0]).toMatchObject({
			amounts: [
				{ categoryIds: ["Food-id", "food -id"], planned: 30, spent: 15 },
				{ spent: 7 },
			],
			change: -8,
			name: "FOOD",
		});
	});

	it("keeps a category that is called Uncategorized apart", () => {
		const named = month(11, "Named", { Uncategorized: [5] });
		named.summary.categoryStats[0].categoryId = "real";
		expect(compare(named, december).categories.map(({ key }) => key)).toEqual(
			expect.arrayContaining(["name:uncategorized", "uncategorized"])
		);
	});

	it("does not take a rounding error for a change", () => {
		const first = month(10, "First", { Food: [0.3] });
		const second = month(11, "Second", { Food: [0.1 + 0.2] });
		expect(compare(first, second)).toMatchObject({
			categories: [{ change: 0 }],
			change: 0,
		});
	});

	it("leaves out cycles that have not started or were never used", () => {
		const unused = month(8, "August 2026", {});
		const { average, change } = compare(
			unused,
			october,
			november,
			december,
			january
		);
		expect(average).toBe(675.33);
		expect(change).toBe(266);
	});

	it("names months in full once two are the same", () => {
		const lastYear = month(-1, "November 2025", { Food: [1] });
		expect(
			compare(lastYear, november, month(12, "Holiday", {})).cycles.map(
				({ shortName }) => shortName
			)
		).toEqual(["Nov 2025", "Nov 2026", "Holiday"]);
	});
});

describe("the two cycles the change is between", () => {
	const all = [october, november, december, january];

	it("can be any two, which the order and the words follow", () => {
		const comparison = comparePair(
			{ from: "October 2026", to: "December 2026" },
			...all
		);
		expect(comparison.change).toBe(276);
		expect(
			comparison.categories.map((item) => [item.name, item.change])
		).toEqual([
			["Travel", 300],
			["Fun", -20],
			["Food", -10],
			["Uncategorized", 6],
			["Rent", 0],
		]);
		// The average is of every cycle, whichever two are picked.
		expect(comparison.average).toBe(675.33);
		expect(describeComparison(comparison, money).detail).toBe(
			"You spent $276.00 more in December 2026 than in October 2026"
		);
	});

	it.each([
		{ pair: {}, reason: "none were picked" },
		{ pair: { from: "gone", to: "gone" }, reason: "they are gone" },
		{ pair: { to: "January 2027" }, reason: "one has not started" },
		{
			pair: { from: "December 2026", to: "October 2026" },
			reason: "they are the wrong way round",
		},
	])("are the newest two when $reason", ({ pair }) => {
		const { from, to } = comparePair(pair, ...all);
		expect([from?.name, to?.name]).toEqual(["November 2026", "December 2026"]);
	});

	it("takes the cycle before when only the newer one is picked", () => {
		const { from, to } = comparePair({ to: "November 2026" }, ...all);
		expect([from?.name, to?.name]).toEqual(["October 2026", "November 2026"]);
	});
});

describe("the comparison in words", () => {
	it("says how much more, less or the same was spent", () => {
		const cheap = month(11, "Cheap", { Food: [80], Rent: [100] });
		const same = month(11, "Same", { Food: [580] });
		expect(describeMonths(november, december)).toEqual({
			title: "You spent $266.00 more in December 2026 than in November 2026",
		});
		expect(describeMonths(october, cheap)).toEqual({
			title: "You spent $400.00 less in Cheap than in October 2026",
		});
		expect(describeMonths(october, same)).toEqual({
			title: "You spent the same in Same as in October 2026",
		});
	});

	it("starts with what is usual from three cycles on", () => {
		expect(describeMonths(october, november, december, january)).toEqual({
			detail: "You spent $266.00 more in December 2026 than in November 2026",
			title: "You spend $675.33 on average",
		});
	});

	it("says when the last two of three were the same", () => {
		const same = month(11, "Same", { Food: [580] });
		const again = month(12, "Again", { Food: [580] });
		expect(describeMonths(october, same, again).detail).toBe(
			"You spent the same in Again as in Same"
		);
	});

	it.each([
		{
			months: [december, january],
			title: "Only December 2026 has expenses",
		},
		{
			months: [month(7, "July", {}), month(8, "August", {})],
			title: "Nothing spent in these cycles yet",
		},
		{
			months: [january, month(14, "February 2027", { Food: [0, 90] })],
			title: "These cycles haven't started yet",
		},
	])("explains why there is no change: $title", ({ months, title }) => {
		expect(describeMonths(...months)).toMatchObject({ title });
		expect(compare(...months)).toMatchObject({
			average: undefined,
			change: undefined,
		});
	});
});
