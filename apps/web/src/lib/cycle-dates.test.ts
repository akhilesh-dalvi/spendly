import { format } from "date-fns";
import { describe, expect, it } from "vitest";
import { getCyclePeriod, getLastDay } from "./cycle-dates";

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
});
