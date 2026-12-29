import { describe, expect, it } from "vitest";
import {
	DEFAULT_LAYOUT,
	distributeWidths,
	getColumnOrder,
	getVisibleColumns,
	isDefaultLayout,
	moveColumn,
	parseTableLayout,
	toggleColumn,
} from "./table-layout";

const columns = ["date", "amount", "account", "note"];
const layout = (values: Partial<typeof DEFAULT_LAYOUT>) => ({
	...DEFAULT_LAYOUT,
	...values,
});

describe("saved table layouts", () => {
	it("restores a valid layout", () => {
		const saved = layout({
			hidden: ["note"],
			order: ["amount", "date"],
			widths: { date: 200 },
		});
		expect(parseTableLayout(JSON.stringify(saved), columns)).toEqual(saved);
	});

	it.each([
		["nothing saved", null],
		["malformed JSON", "{"],
		["an unexpected shape", '{"hidden":"note"}'],
		[
			"an unusably narrow column",
			'{"hidden":[],"order":[],"widths":{"date":1}}',
		],
		["every column hidden", JSON.stringify(layout({ hidden: columns }))],
	])("falls back to the default for %s", (_reason, saved) => {
		expect(parseTableLayout(saved, columns)).toEqual(DEFAULT_LAYOUT);
	});

	it("ignores removed columns and appends new ones", () => {
		const saved = layout({ order: ["removed", "note", "date", "note"] });
		expect(getColumnOrder(saved, columns)).toEqual([
			"note",
			"date",
			"amount",
			"account",
		]);
	});
});

describe("moving columns", () => {
	it.each([
		["left", ["date", "account", "amount", "note"]],
		["right", ["date", "amount", "note", "account"]],
		["start", ["account", "date", "amount", "note"]],
		["end", ["date", "amount", "note", "account"]],
	] as const)("moves %s", (target, expected) => {
		const moved = moveColumn(DEFAULT_LAYOUT, columns, "account", target);
		expect(getColumnOrder(moved, columns)).toEqual(expected);
	});

	it("steps over hidden columns", () => {
		const moved = moveColumn(
			layout({ hidden: ["amount"] }),
			columns,
			"account",
			"left"
		);
		expect(getVisibleColumns(moved, columns)).toEqual([
			"account",
			"date",
			"note",
		]);
	});

	it.each([
		["date", "left"],
		["date", "start"],
		["note", "right"],
		["note", "end"],
		["unknown", "left"],
	] as const)("leaves %s in place when moved %s", (columnId, target) => {
		expect(moveColumn(DEFAULT_LAYOUT, columns, columnId, target)).toBe(
			DEFAULT_LAYOUT
		);
	});
});

describe("hiding columns", () => {
	it("hides a column and brings it back to the same place", () => {
		const hidden = toggleColumn(DEFAULT_LAYOUT, columns, "amount", 120);
		expect(getVisibleColumns(hidden, columns)).toEqual([
			"date",
			"account",
			"note",
		]);
		const restored = toggleColumn(hidden, columns, "amount", 120);
		expect(getVisibleColumns(restored, columns)).toEqual(columns);
		expect(isDefaultLayout(restored)).toBe(true);
	});

	it("trades width with resized columns so the table keeps its size", () => {
		const resized = layout({
			widths: { account: 200, amount: 100, date: 100, note: 400 },
		});
		const hidden = toggleColumn(resized, columns, "note", 160);
		expect(hidden.widths).toEqual({
			account: 400,
			amount: 200,
			date: 200,
			note: 400,
		});
		expect(toggleColumn(hidden, columns, "note", 160).widths).toEqual(
			resized.widths
		);
	});

	it("uses the preferred width for a column hidden before any resize", () => {
		const resized = layout({
			hidden: ["note"],
			widths: { account: 200, amount: 200, date: 200 },
		});
		expect(toggleColumn(resized, columns, "note", 150).widths).toEqual({
			account: 150,
			amount: 150,
			date: 150,
		});
	});

	it("never hides the last visible column", () => {
		const last = layout({ hidden: ["date", "amount", "account"] });
		expect(toggleColumn(last, columns, "note", 120)).toBe(last);
	});
});

describe("filling the available width", () => {
	const text = { grow: true, width: 140 };
	const total = (widths: number[]) =>
		widths.reduce((sum, width) => sum + width, 0);

	it("gives spare space to text columns first", () => {
		expect(distributeWidths([{ width: 100 }, text, text], 500)).toEqual([
			100, 200, 200,
		]);
	});

	it("shares the rest once text is comfortable, as with few columns", () => {
		const widths = distributeWidths(
			[text, { width: 190 }, { width: 144 }],
			1080
		);
		expect(widths.map(Math.round)).toEqual([462, 332, 286]);
		expect(total(widths)).toBeCloseTo(1080);
	});

	it("shares everything when no text column is visible", () => {
		expect(distributeWidths([{ width: 100 }, { width: 200 }], 400)).toEqual([
			150, 250,
		]);
	});

	it.each([
		["too little room", 100],
		["an unmeasured table", Number.POSITIVE_INFINITY],
	])("keeps the preferred widths for %s", (_reason, available) => {
		expect(distributeWidths([text, { width: 190 }], available)).toEqual([
			140, 190,
		]);
	});
});
