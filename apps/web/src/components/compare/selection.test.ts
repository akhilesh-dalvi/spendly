import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { describe, expect, it } from "vitest";
import { getCompareHref, getDefaultCycleIds, readSelection } from "./selection";

const cycle = (id: string, startDate: string, endDate: string) => ({
	_id: id as Id<"expense_cycles">,
	endDate,
	startDate,
});
const october = cycle("oct", "2026-10-01", "2026-11-01");
const november = cycle("nov", "2026-11-01", "2026-12-01");
const december = cycle("dec", "2026-12-01", "2027-01-01");
const january = cycle("jan", "2027-01-01", "2027-02-01");
const day = (date: string) => new Date(`${date}T12:00:00`);

describe("the cycles compared at first", () => {
	const all = [january, december, november, october];

	it.each([
		{ expected: ["nov", "dec"], today: "2026-12-30", why: "nearly over" },
		{ expected: ["oct", "nov"], today: "2026-12-03", why: "just started" },
		{ expected: ["nov", "dec"], today: "2027-01-02", why: "over" },
	])(
		"are the last two worth comparing when December is $why",
		({ expected, today }) => {
			expect(getDefaultCycleIds(all, day(today))).toEqual(expected);
		}
	);

	it("include a cycle that just started when there is only one before it", () => {
		expect(getDefaultCycleIds([december, november], day("2026-12-03"))).toEqual(
			["nov", "dec"]
		);
	});

	it("include the next cycle's plan when only one has started", () => {
		expect(getDefaultCycleIds([january, december], day("2026-12-30"))).toEqual([
			"dec",
			"jan",
		]);
		expect(getDefaultCycleIds([december], day("2026-12-30"))).toEqual(["dec"]);
		expect(getDefaultCycleIds([])).toEqual([]);
	});
});

describe("the cycles in a link", () => {
	const cycles = ["one", "two", "three", "four", "five", "six"].map((id) =>
		cycle(id, "2026-01-01", "2026-02-01")
	);

	it.each(["", " , , "])("are none for '%s'", (param) => {
		expect(readSelection(param, cycles)).toEqual({
			hasMissing: false,
			ids: [],
			isTooLong: false,
		});
	});

	it("are each used once, without the ones that are gone", () => {
		expect(readSelection(" two ,two,gone,, one", cycles)).toEqual({
			hasMissing: true,
			ids: ["two", "one"],
			isTooLong: false,
		});
	});

	it("stop at the most that fit", () => {
		expect(readSelection("one,two,three,four,five,six", cycles)).toEqual({
			hasMissing: false,
			ids: ["one", "two", "three", "four", "five"],
			isTooLong: true,
		});
	});

	it("read back the same", () => {
		expect(getCompareHref(["one", "two"])).toBe("/compare?cycles=one,two");
		expect(getCompareHref([])).toBe("/compare?cycles=");
	});

	it("keep the pair picked for the change until one of them is removed", () => {
		const pair = { from: "one", to: "two" };
		expect(getCompareHref(["one", "two", "three"], pair)).toBe(
			"/compare?cycles=one,two,three&from=one&to=two"
		);
		expect(getCompareHref(["two", "three"], pair)).toBe(
			"/compare?cycles=two,three&to=two"
		);
	});
});
