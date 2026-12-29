import { format } from "date-fns";
import { describe, expect, it } from "vitest";
import {
	findEndingCycle,
	findOverlap,
	formatCycleDates,
	getCycleLength,
	getCyclePeriod,
	getDaysLeft,
	getLastDay,
	suggestCycleDates,
} from "./cycle-dates";

const december = { endDate: "2027-01-01", startDate: "2026-12-01" };

describe("cycle dates", () => {
	it.each([
		["2027-01-01", "2026-12-31"],
		["2028-03-01", "2028-02-29"],
		["2026-12-25", "2026-12-24"],
	])("reads a stored end of %s as %s", (endDate, lastDay) => {
		expect(format(getLastDay(endDate), "yyyy-MM-dd")).toBe(lastDay);
	});

	it.each([
		["2026-11-30", "upcoming"],
		["2026-12-01", "current"],
		["2026-12-31", "current"],
		["2027-01-01", "past"],
	])("on %s December is %s", (today, period) => {
		expect(getCyclePeriod(december, today)).toBe(period);
	});

	it.each([
		[new Date(2026, 11, 29, 23, 30), 3],
		[new Date(2026, 11, 31, 8), 1],
		[new Date(2027, 0, 5), 0],
	])("counts the days left on %s as %s", (today, days) => {
		expect(getDaysLeft(december, today)).toBe(days);
	});

	it("counts every day of a cycle, its last one included", () => {
		expect(getCycleLength(december)).toBe(31);
		expect(
			getCycleLength({ endDate: "2026-12-02", startDate: "2026-12-01" })
		).toBe(1);
	});

	it("writes the year once, unless a cycle spans two", () => {
		expect(formatCycleDates(december)).toBe("Dec 1 – Dec 31, 2026");
		expect(
			formatCycleDates({ endDate: "2027-01-25", startDate: "2026-12-25" })
		).toBe("Dec 25, 2026 – Jan 24, 2027");
	});

	it("finds an overlap, but not between cycles that meet", () => {
		const january = { endDate: "2027-02-01", startDate: "2027-01-01" };
		expect(findOverlap([december], january)).toBeUndefined();
		expect(
			findOverlap([december], { ...january, startDate: "2026-12-31" })
		).toBe(december);
	});

	const cycle = (startDate: string, endDate: string) => ({
		endDate,
		startDate,
	});
	it.each([
		["this month without cycles", [], "2026-12-01", "2026-12-31"],
		["next month after this one", [december], "2027-01-01", "2027-01-31"],
		[
			"the month after the last of several",
			[cycle("2027-01-01", "2027-02-01"), december],
			"2027-02-01",
			"2027-02-28",
		],
		[
			"this month despite a far later cycle",
			[cycle("2099-01-02", "2099-02-01")],
			"2026-12-01",
			"2026-12-31",
		],
		[
			"the next monthly pay period",
			[cycle("2026-11-25", "2026-12-25"), cycle("2026-12-25", "2027-01-25")],
			"2027-01-25",
			"2027-02-24",
		],
		[
			"the next two weeks",
			[cycle("2026-12-18", "2027-01-02")],
			"2027-01-02",
			"2027-01-16",
		],
		[
			"only the gap before the next cycle",
			[december, cycle("2027-01-10", "2027-02-10")],
			"2027-01-01",
			"2027-01-09",
		],
	])("suggests %s", (_, cycles, from, to) => {
		const range = suggestCycleDates(cycles, new Date(2026, 11, 29, 12));
		expect(format(range.from, "yyyy-MM-dd")).toBe(from);
		expect(format(range.to, "yyyy-MM-dd")).toBe(to);
	});

	it.each([
		["a week before the end", new Date(2026, 11, 25), december],
		["on the last day", new Date(2026, 11, 31, 23), december],
		["earlier than that", new Date(2026, 11, 24), undefined],
		["once nothing covers today", new Date(2027, 0, 1), null],
	])("reminds of a missing next cycle: %s", (_, today, expected) => {
		expect(findEndingCycle([december], today)).toBe(expected);
	});

	it("needs no reminder once the next cycle exists, but a gap does", () => {
		const today = new Date(2026, 11, 29);
		const january = cycle("2027-01-01", "2027-02-01");
		expect(findEndingCycle([january, december], today)).toBeUndefined();
		const later = cycle("2027-01-05", "2027-02-05");
		expect(findEndingCycle([later, december], today)).toBe(december);
	});
});
