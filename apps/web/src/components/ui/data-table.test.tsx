// @vitest-environment jsdom

import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Calendar, StickyNote, Tag } from "lucide-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DataTable } from "./data-table";
import type { DataTableColumn } from "./data-table-columns";

interface Item {
	count: number;
	id: string;
	name: string;
	note: string;
}

const items: Item[] = [
	{ count: 2, id: "b", name: "Beta", note: "second" },
	{ count: 3, id: "c", name: "Gamma", note: "third" },
	{ count: 1, id: "a", name: "Alpha", note: "first" },
];
const columns: DataTableColumn<Item>[] = [
	{ accessorKey: "name", header: "Name", icon: Tag, id: "name", width: 160 },
	{
		accessorKey: "count",
		footer: () => "Sum 6",
		header: "Count",
		icon: Calendar,
		id: "count",
		sortLabels: { asc: "Lowest first", desc: "Highest first" },
		width: 120,
	},
	{
		accessorKey: "note",
		enableSorting: false,
		grow: true,
		header: "Note",
		icon: StickyNote,
		id: "note",
		width: 160,
	},
];
const getLabel = (item: Item) => item.name;
const onOpen = vi.fn();
const isBeta = (item: (typeof items)[number]) => item === items[0];
const getRowId = (item: Item) => item.id;
const renderItem = (item: Item) => <p>{item.name}</p>;
const COMMAND = /^(?:Move|Hide)/;
const COLUMNS_BUTTON = /Columns/;
const STORAGE_KEY = "spendly:table-layout:items";

const DEFAULT_SORT = { desc: true, id: "count" };
function renderSortedTable(data = [items[1], items[0], items[2]]) {
	return render(
		<DataTable
			columns={columns}
			data={data}
			defaultSort={DEFAULT_SORT}
			getLabel={getLabel}
			getRowId={getRowId}
			id="items"
			noun={{ one: "item", other: "items" }}
			onOpen={onOpen}
			renderItem={renderItem}
		/>
	);
}
function renderTable(data = items, placeholder?: string) {
	return render(
		<DataTable
			columns={columns}
			data={data}
			getLabel={getLabel}
			getRowId={getRowId}
			id="items"
			noun={{ one: "item", other: "items" }}
			onOpen={onOpen}
			placeholder={placeholder}
			renderItem={renderItem}
			toolbar={<button type="button">Filter items</button>}
		/>
	);
}
const manyItems = (count: number) =>
	Array.from({ length: count }, (_, index) => ({
		...items[0],
		id: String(index),
		name: `Item ${index + 1}`,
	}));
const headers = () =>
	screen
		.getAllByRole("columnheader")
		.map((header) => header.getAttribute("aria-label"))
		.filter(Boolean);
const names = () =>
	screen
		.getAllByRole("row")
		.slice(1, -1)
		.map((row) => within(row).getAllByRole("cell")[1].textContent);
async function choose(menu: string, item: string) {
	const user = userEvent.setup();
	await user.click(screen.getByRole("button", { name: menu }));
	await user.click(
		screen.getByRole(COMMAND.test(item) ? "menuitem" : "menuitemradio", {
			name: item,
		})
	);
}

beforeEach(() => {
	window.localStorage.clear();
	vi.clearAllMocks();
});
afterEach(() => vi.stubGlobal("innerWidth", 1024));

describe("column menu", () => {
	it("sorts both ways, shows the current direction and clears sorting", async () => {
		renderTable();
		const header = () => screen.getByRole("columnheader", { name: "Count" });
		await choose("Count", "Lowest first");
		expect(names()).toEqual(["Alpha", "Beta", "Gamma"]);
		expect(header()).toHaveAttribute("aria-sort", "ascending");
		await choose("Count", "Highest first");
		expect(names()).toEqual(["Gamma", "Beta", "Alpha"]);
		expect(header()).toHaveAttribute("aria-sort", "descending");
		await choose("Count", "No sorting");
		expect(names()).toEqual(["Beta", "Gamma", "Alpha"]);
		expect(header()).toHaveAttribute("aria-sort", "none");
	});

	it("offers no sorting for a column that cannot be sorted", async () => {
		renderTable();
		await userEvent.setup().click(screen.getByRole("button", { name: "Note" }));
		expect(screen.queryByRole("menuitemradio")).not.toBeInTheDocument();
		expect(screen.getByRole("menuitem", { name: "Hide column" })).toBeVisible();
	});

	it("moves columns together with their cells and stops at the edges", async () => {
		renderTable();
		await choose("Note", "Move to start");
		expect(headers()).toEqual(["Note", "Name", "Count"]);
		expect(names()).toEqual(["second", "third", "first"]);
		await userEvent.setup().click(screen.getByRole("button", { name: "Note" }));
		expect(screen.getByRole("menuitem", { name: "Move left" })).toHaveAttribute(
			"aria-disabled",
			"true"
		);
	});

	it("keeps the row count beside a total that moves to the front", async () => {
		renderTable();
		await choose("Count", "Move to start");
		const footer = screen.getAllByRole("row").at(-1);
		expect(footer).toHaveTextContent("Sum 63 items");
	});
});

describe("default order", () => {
	const direction = (name: string) =>
		screen.getByRole("columnheader", { name }).getAttribute("aria-sort");

	it("shows the order rows arrive in without counting it as a change", async () => {
		renderSortedTable();
		expect(direction("Count")).toBe("descending");
		expect(names()).toEqual(["Gamma", "Beta", "Alpha"]);
		expect(
			screen.queryByRole("button", { name: "Reset table" })
		).not.toBeInTheDocument();
		await userEvent
			.setup()
			.click(screen.getByRole("button", { name: "Count" }));
		expect(
			screen.getByRole("menuitemradio", { name: "Highest first" })
		).toBeChecked();
		expect(
			screen.queryByRole("menuitemradio", { name: "No sorting" })
		).not.toBeInTheDocument();
	});

	it("comes back when another sorting is cleared or its own order is chosen", async () => {
		renderSortedTable();
		await choose("Name", "Name A–Z");
		expect(direction("Count")).toBe("none");
		expect(names()).toEqual(["Alpha", "Beta", "Gamma"]);
		await choose("Name", "No sorting");
		expect(direction("Count")).toBe("descending");
		await choose("Count", "Lowest first");
		expect(names()).toEqual(["Alpha", "Beta", "Gamma"]);
		await choose("Count", "Highest first");
		expect(names()).toEqual(["Gamma", "Beta", "Alpha"]);
		expect(screen.getByRole("button", { name: "Reset table" })).toBeDisabled();
	});

	it("marks the default order in the phone's sort menu, still unhighlighted", async () => {
		vi.stubGlobal("innerWidth", 390);
		renderSortedTable();
		await userEvent
			.setup()
			.click(screen.getByRole("button", { name: "Sort by" }));
		expect(
			screen.getByRole("menuitemradio", { name: "Highest first" })
		).toBeChecked();
		expect(
			screen.queryByRole("menuitemradio", { name: "Default order" })
		).not.toBeInTheDocument();
	});
});

describe("hidden columns", () => {
	it("hides a sorted column, drops its sorting and restores it from Columns", async () => {
		renderTable();
		await choose("Count", "Lowest first");
		await choose("Count", "Hide column");
		expect(headers()).toEqual(["Name", "Note"]);
		expect(names()).toEqual(["Beta", "Gamma", "Alpha"]);

		const user = userEvent.setup();
		await user.click(screen.getByRole("button", { name: "Columns 1 hidden" }));
		const toggle = screen.getByRole("menuitemcheckbox", { name: "Count" });
		expect(toggle).not.toBeChecked();
		await user.click(toggle);
		expect(toggle).toBeChecked();
		await user.keyboard("{Escape}");
		expect(headers()).toEqual(["Name", "Count", "Note"]);
	});
});

describe("remembered layout", () => {
	it("survives a remount and can be reset", async () => {
		const { unmount } = renderTable();
		await choose("Name", "Move right");
		await choose("Note", "Hide column");
		unmount();
		renderTable();
		expect(headers()).toEqual(["Count", "Name"]);
		await userEvent
			.setup()
			.click(screen.getByRole("button", { name: "Reset table" }));
		expect(headers()).toEqual(["Name", "Count", "Note"]);
		expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
	});

	it("still works when browser storage is blocked", async () => {
		const blocked = () => {
			throw new Error("blocked");
		};
		const read = vi
			.spyOn(Storage.prototype, "getItem")
			.mockImplementation(blocked);
		const write = vi
			.spyOn(Storage.prototype, "setItem")
			.mockImplementation(blocked);
		renderTable();
		await choose("Note", "Hide column");
		expect(headers()).toEqual(["Name", "Count"]);
		read.mockRestore();
		write.mockRestore();
	});
});

describe("undo and reset", () => {
	const undo = () =>
		screen.getByRole("button", { name: "Undo last table change" });
	const reset = () => screen.getByRole("button", { name: "Reset table" });

	it("stays out of the way until something changes", () => {
		renderTable();
		expect(
			screen.queryByRole("button", { name: "Reset table" })
		).not.toBeInTheDocument();
	});

	it("steps back through changes, restoring the sorting a hidden column had", async () => {
		const user = userEvent.setup();
		renderTable();
		await choose("Note", "Move to start");
		await choose("Count", "Lowest first");
		await choose("Count", "Hide column");
		expect(headers()).toEqual(["Note", "Name"]);

		await user.click(undo());
		expect(headers()).toEqual(["Note", "Name", "Count"]);
		expect(names()).toEqual(["first", "second", "third"]);
		await user.click(undo());
		expect(names()).toEqual(["second", "third", "first"]);
		await user.click(undo());
		expect(headers()).toEqual(["Name", "Count", "Note"]);
		expect(
			screen.queryByRole("button", { name: "Undo last table change" })
		).not.toBeInTheDocument();
	});

	it("resets everything at once and can undo an accidental reset", async () => {
		const user = userEvent.setup();
		renderTable();
		await choose("Count", "Highest first");
		await choose("Note", "Hide column");
		await user.click(reset());
		expect(headers()).toEqual(["Name", "Count", "Note"]);
		expect(names()).toEqual(["Beta", "Gamma", "Alpha"]);
		expect(reset()).toBeDisabled();
		await user.click(undo());
		expect(headers()).toEqual(["Name", "Count"]);
		expect(names()).toEqual(["Gamma", "Beta", "Alpha"]);
	});
});

describe("resizing", () => {
	const widths = () =>
		JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}").widths;

	beforeEach(() => {
		vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(200);
	});
	afterEach(() => vi.restoreAllMocks());

	it("follows the pointer, holds the other columns and respects the minimum", () => {
		renderTable();
		const handle = screen.getByRole("separator", { name: "Resize Count" });
		fireEvent.pointerMove(handle, { clientX: 500 });
		expect(widths()).toBeUndefined();
		fireEvent.pointerDown(handle, { clientX: 100 });
		fireEvent.pointerMove(handle, { clientX: 160 });
		expect(widths()).toEqual({ count: 260, name: 200, note: 200 });
		fireEvent.pointerMove(handle, { clientX: -900 });
		expect(widths().count).toBe(80);
		fireEvent.lostPointerCapture(handle);
		fireEvent.pointerMove(handle, { clientX: 300 });
		expect(widths().count).toBe(80);
	});

	it("undoes a whole drag at once and ignores a click's jitter", async () => {
		renderTable();
		const handle = screen.getByRole("separator", { name: "Resize Count" });
		fireEvent.pointerDown(handle, { clientX: 100 });
		fireEvent.pointerMove(handle, { clientX: 101 });
		expect(widths()).toBeUndefined();
		for (const clientX of [120, 150, 180]) {
			fireEvent.pointerMove(handle, { clientX });
		}
		expect(widths().count).toBe(280);
		await userEvent
			.setup()
			.click(screen.getByRole("button", { name: "Undo last table change" }));
		expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
	});

	it("works with the arrow keys", async () => {
		renderTable();
		const handle = screen.getByRole("separator", { name: "Resize Name" });
		handle.focus();
		await userEvent.setup().keyboard("{ArrowRight}");
		expect(widths().name).toBe(216);
		await userEvent.setup().keyboard("{ArrowLeft}");
		expect(widths().name).toBe(184);
	});

	it("fits the column to its longest content on double-click or Enter", async () => {
		const user = userEvent.setup();
		const longest = vi
			.spyOn(HTMLElement.prototype, "getBoundingClientRect")
			.mockImplementation(function measure(this: HTMLElement) {
				return new DOMRect(
					0,
					0,
					this.textContent?.includes("Gamma") ? 312.4 : 90
				);
			});
		renderTable();
		const handle = (name: string) => screen.getByRole("separator", { name });
		await user.dblClick(handle("Resize Name"));
		expect(widths()).toEqual({ count: 200, name: 313, note: 200 });
		handle("Resize Note").focus();
		await user.keyboard("{Enter}");
		expect(widths().note).toBe(90);

		longest.mockReturnValue(new DOMRect(0, 0, 2000));
		await user.dblClick(handle("Resize Note"));
		expect(widths().note).toBe(480);
		expect(document.querySelector("body > [aria-hidden]")).toBeNull();
	});
});

describe("long and narrow layouts", () => {
	const changePageSize = (size: string) => {
		fireEvent.click(screen.getByRole("combobox", { name: "Rows per page" }));
		fireEvent.keyDown(screen.getByRole("option", { name: size }), {
			key: "Enter",
		});
	};

	it("stays as tall as ten rows when a page has more, which then scroll", () => {
		const { container } = renderTable(manyItems(60));
		const scroller = container.querySelector<HTMLElement>(
			"[data-slot=table-container]"
		);
		// Ten rows set the height themselves.
		expect(names()).toHaveLength(10);
		expect(scroller?.style.maxHeight).toBe("");
		for (const size of ["20", "50"]) {
			changePageSize(size);
			expect(names()).toHaveLength(Number(size));
			// Ten rows with the header and the total, at 44px each.
			expect(scroller?.style.maxHeight).toBe("527px");
		}
	});

	it("starts a new page at its first row", () => {
		const { container } = renderTable(manyItems(60));
		changePageSize("20");
		const scroller = container.querySelector("[data-slot=table-container]");
		if (!scroller) {
			throw new Error("Expected the table's scroll area");
		}
		scroller.scrollTop = 300;
		fireEvent.click(screen.getByRole("button", { name: "Next" }));
		expect(scroller.scrollTop).toBe(0);
	});

	it("uses the list when a sidebar leaves a wide window too little room", () => {
		const available = vi
			.spyOn(HTMLElement.prototype, "clientWidth", "get")
			.mockReturnValue(480);
		renderTable();
		expect(screen.queryByRole("table")).not.toBeInTheDocument();
		expect(screen.getAllByRole("listitem")).toHaveLength(3);
		available.mockRestore();
	});

	it("ignores the desktop layout on phones and offers no column controls", () => {
		window.localStorage.setItem(
			STORAGE_KEY,
			JSON.stringify({ hidden: ["count"], order: [], widths: {} })
		);
		vi.stubGlobal("innerWidth", 390);
		renderTable();
		expect(screen.getAllByRole("listitem")).toHaveLength(3);
		expect(screen.getByText("Sum 6")).toBeVisible();
		expect(
			screen.queryByRole("button", { name: COLUMNS_BUTTON })
		).not.toBeInTheDocument();
	});
});

describe("controls", () => {
	const rowsPerPage = () =>
		screen.queryByRole("combobox", { name: "Rows per page" });
	const choosePageSize = (size: string) => {
		fireEvent.click(screen.getByRole("combobox", { name: "Rows per page" }));
		fireEvent.keyDown(screen.getByRole("option", { name: size }), {
			key: "Enter",
		});
	};

	it("shows page controls only when there are more rows than one page", () => {
		const { unmount } = renderTable(manyItems(10));
		expect(rowsPerPage()).not.toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: "Next" })
		).not.toBeInTheDocument();
		unmount();
		renderTable(manyItems(11));
		expect(screen.getByText("Page 1 of 2")).toBeVisible();
	});

	it("keeps the page size within reach after everything fits on one page", () => {
		renderTable(manyItems(12));
		choosePageSize("20");
		expect(screen.getByText("Item 12")).toBeVisible();
		expect(
			screen.queryByRole("button", { name: "Next" })
		).not.toBeInTheDocument();
		choosePageSize("10");
		expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
	});

	it("gives the page controls beside each other the same size", () => {
		renderTable(manyItems(11));
		expect(rowsPerPage()).toHaveAttribute("data-size", "sm");
		for (const name of ["Previous", "Next"]) {
			expect(screen.getByRole("button", { name })).toHaveAttribute(
				"data-size",
				"sm"
			);
		}
		// The size variant outranks a plain height class, which would do nothing.
		expect(rowsPerPage()).not.toHaveClass("h-8");
	});

	it("keeps the page's controls in place while a placeholder stands in for rows", () => {
		renderTable(manyItems(11), "Loading items");
		expect(screen.getByText("Loading items")).toBeVisible();
		expect(screen.getByRole("button", { name: "Filter items" })).toBeVisible();
		expect(screen.queryByRole("table")).not.toBeInTheDocument();
		expect(rowsPerPage()).not.toBeInTheDocument();
	});
});

describe("opening rows", () => {
	it("opens once from anywhere in the row or from the keyboard", async () => {
		const user = userEvent.setup();
		renderTable();
		await user.click(screen.getByText("second"));
		expect(onOpen).toHaveBeenCalledExactlyOnceWith(items[0]);
		screen.getByRole("button", { name: "Edit Gamma" }).focus();
		await user.keyboard("{Enter}");
		expect(onOpen).toHaveBeenCalledTimes(2);
		expect(onOpen).toHaveBeenLastCalledWith(items[1]);
	});

	it.each([1024, 390])(
		"leaves out rows that cannot open at %dpx",
		async (width) => {
			vi.stubGlobal("innerWidth", width);
			const user = userEvent.setup();
			render(
				<DataTable
					canOpen={isBeta}
					columns={columns}
					data={items}
					getLabel={getLabel}
					getRowId={getRowId}
					id="items"
					noun={{ one: "item", other: "items" }}
					onOpen={onOpen}
					renderItem={renderItem}
				/>
			);
			expect(screen.getByRole("button", { name: "Edit Beta" })).toBeVisible();
			expect(
				screen.queryByRole("button", { name: "Edit Gamma" })
			).not.toBeInTheDocument();
			await user.click(screen.getByText("Gamma"));
			expect(onOpen).not.toHaveBeenCalled();
			await user.click(screen.getByText("Beta"));
			expect(onOpen).toHaveBeenCalledExactlyOnceWith(items[0]);
		}
	);

	it("opens list rows the same way on phones", async () => {
		vi.stubGlobal("innerWidth", 390);
		const user = userEvent.setup();
		renderTable();
		await user.click(screen.getByText("Beta"));
		expect(onOpen).toHaveBeenCalledExactlyOnceWith(items[0]);
		screen.getByRole("button", { name: "Edit Alpha" }).focus();
		await user.keyboard("{Enter}");
		expect(onOpen).toHaveBeenCalledTimes(2);
		expect(onOpen).toHaveBeenLastCalledWith(items[2]);
	});
});
