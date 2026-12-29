// @vitest-environment jsdom
import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type FunctionReference, getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ComparePage from "../../app/(app)/compare/page";

const service = vi.hoisted(() => ({
	cycles: undefined as unknown,
	expenses: {} as Record<string, unknown>,
	params: new URLSearchParams(),
	query: vi.fn(),
	summaries: {} as Record<string, unknown>,
}));
vi.mock("@clerk/nextjs", () => ({
	useAuth: () => ({ isLoaded: true, isSignedIn: true }),
}));
vi.mock("next/navigation", async () => {
	const { useSyncExternalStore } = await import("react");
	return {
		useSearchParams: () =>
			useSyncExternalStore(
				(notify) => {
					window.addEventListener("test:navigation", notify);
					return () => window.removeEventListener("test:navigation", notify);
				},
				() => service.params
			),
	};
});
vi.mock("convex/react", () => ({
	useQueries: (
		queries: Record<
			string,
			{ args: Record<string, unknown>; query: FunctionReference<"query"> }
		>
	) =>
		Object.fromEntries(
			Object.entries(queries).map(([key, { args, query }]) => {
				const name = getFunctionName(query);
				service.query(name, args);
				return [
					key,
					name === "expenses:list"
						? service.expenses[key]
						: service.summaries[key],
				];
			})
		),
	useQuery: (ref: FunctionReference<"query">) =>
		getFunctionName(ref) === "cycles:list"
			? service.cycles
			: { currency: "USD" },
}));

const NAMES = ["October", "November", "December"];
const DECEMBER = /^December 2026/;
const NOVEMBER = /^November 2026/;
const OCTOBER = /^October 2026/;
const AUGUST = /^August 2026/;
const JULY = /^July 2026/;
const FOOD_ROW = /Food/;
const GIFTS_ROW = /Gifts/;
const TRAVEL_ROW = /Travel/;

const toCycle = (name: string, startDate: string, endDate: string) => ({
	_id: name as Id<"expense_cycles">,
	endDate,
	name: `${name} 2026`,
	startDate,
});
const cycles = [
	toCycle("December", "2026-12-01", "2027-01-01"),
	toCycle("November", "2026-11-01", "2026-12-01"),
	toCycle("October", "2026-10-01", "2026-11-01"),
	toCycle("September", "2026-09-01", "2026-10-01"),
	toCycle("August", "2026-08-01", "2026-09-01"),
	toCycle("July", "2026-07-01", "2026-08-01"),
];

function toSummary(spending: Record<string, [number, number?]>) {
	const categoryStats = Object.entries(spending).map(
		([name, [spent, planned]]) => ({
			categoryId: name === "Uncategorized" ? "uncategorized" : `${name}-id`,
			icon: "🧾",
			name,
			planned: planned ?? null,
			spent,
			typeColor: null,
		})
	);
	return {
		categoryStats,
		totalPlanned: categoryStats.reduce(
			(total, { planned }) => total + (planned ?? 0),
			0
		),
		totalSpent: categoryStats.reduce((total, { spent }) => total + spent, 0),
	};
}

const toExpense = (spentOn: string, amount: number) => ({
	_id: spentOn,
	amount,
	date: "2026-12-05",
	spentOn,
});

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date("2026-12-30T12:00:00"));
	vi.clearAllMocks();
	// Next follows the native history without a trip to the server.
	vi.spyOn(window.history, "pushState").mockImplementation(
		(_data, _unused, url) => {
			service.params = new URL(String(url), "http://localhost").searchParams;
			act(() => {
				window.dispatchEvent(new Event("test:navigation"));
			});
		}
	);
	service.params = new URLSearchParams();
	service.cycles = cycles;
	service.summaries = {
		August: toSummary({}),
		December: toSummary({
			Food: [50, 80],
			Travel: [300, 250],
			Uncategorized: [6],
		}),
		November: toSummary({ Food: [90, 80] }),
		October: toSummary({ Food: [60, 100] }),
	};
	service.expenses = {};
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

const getRow = (name: RegExp) => screen.getByRole("row", { name });
const openPicker = async (user: ReturnType<typeof userEvent.setup>) =>
	await user.click(screen.getByRole("combobox", { name: "Cycles to compare" }));

describe("comparison page", () => {
	it("opens with the last two cycles and says why they differ", () => {
		render(<ComparePage />);
		expect(
			screen.getByRole("heading", {
				name: "You spent $266.00 more in December 2026 than in November 2026",
			})
		).toBeVisible();
		const totals = within(screen.getByRole("list", { name: "Cycle totals" }));
		expect(totals.getAllByRole("listitem")).toHaveLength(2);
		expect(totals.getByText("113% of $80.00 planned")).toBeVisible();
		expect(totals.getByText("Ends Dec 31 · 2 days left")).toBeVisible();
		expect(totals.queryByText("Not counted")).not.toBeInTheDocument();
		expect(totals.getByText("$10.00 over")).not.toHaveClass("text-destructive");
		expect(totals.getByRole("link", { name: "December 2026" })).toHaveAttribute(
			"href",
			"/cycles/December"
		);
	});

	it("lists the biggest change first, with every expense accounted for", () => {
		render(<ComparePage />);
		const [, first, second, third, total] = screen.getAllByRole("row");
		expect(first).toHaveTextContent(
			"TravelPlannedSpentDifference-Planned$250.00Spent$300.00Difference$50.00 over$300.00 more"
		);
		expect(second).toHaveTextContent(
			"FoodPlannedSpentDifferencePlanned$80.00Spent$90.00Difference$10.00 overPlanned$80.00Spent$50.00Difference$30.00 left$40.00 less"
		);
		expect(third).toHaveTextContent(
			"UncategorizedPlannedSpentDifference-PlannedNo planSpent$6.00Difference-$6.00 more"
		);
		expect(total).toHaveTextContent(
			"3 categoriesPlanned$80.00Spent$90.00Difference$10.00 overPlanned$330.00Spent$356.00Difference$26.00 over$266.00 more"
		);
		expect(
			screen.queryByRole("columnheader", { name: "Average" })
		).not.toBeInTheDocument();
	});

	it("shows both the change and the average from three cycles on", () => {
		service.params = new URLSearchParams("cycles=December,October,November");
		render(<ComparePage />);
		expect(
			screen
				.getAllByRole("columnheader")
				.map((header) => header.getAttribute("aria-label"))
		).toEqual([null, "Category", "Oct", "Nov", "Dec", "Change", "Average"]);
		expect(getRow(TRAVEL_ROW)).toHaveTextContent("$300.00 more$100.00");
		expect(
			screen.getByRole("heading", {
				name: "You spend $168.67 on average",
			})
		).toBeVisible();
	});

	it("opens a category with its largest expenses and a way to see them all", async () => {
		const user = userEvent.setup();
		service.expenses = {
			"Travel-id": [
				toExpense("Taxi", 10),
				toExpense("Flight", 150),
				toExpense("", 40),
				toExpense("Hotel", 100),
			],
		};
		render(<ComparePage />);
		await user.click(screen.getByRole("button", { name: "Open Travel" }));
		const dialog = within(screen.getByRole("dialog", { name: "🧾Travel" }));
		expect(
			dialog.getByText("$300.00 more in December 2026 than in November 2026.")
		).toBeVisible();
		expect(
			within(dialog.getByRole("region", { name: "November 2026" })).getByText(
				"Nothing spent"
			)
		).toBeVisible();
		const december = within(
			dialog.getByRole("region", { name: "December 2026" })
		);
		expect(
			december.getAllByRole("listitem").map((item) => item.textContent)
		).toEqual([
			"FlightDec 5$150.00",
			"HotelDec 5$100.00",
			"No noteDec 5$40.00",
		]);
		expect(
			december.getByRole("link", {
				name: "See all 4 expenses in December 2026",
			})
		).toHaveAttribute("href", "/categories/Travel-id");
		await user.keyboard("{Escape}");
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
	});

	it("says when the expenses of a category cannot be loaded", async () => {
		service.expenses = { "Food-id": new Error("Unavailable") };
		const user = userEvent.setup();
		render(<ComparePage />);
		await user.click(screen.getByRole("button", { name: "Open Food" }));
		const december = within(
			screen.getByRole("region", { name: "December 2026" })
		);
		expect(
			december.getByText(
				"Couldn't load these expenses. Reload the page to try again."
			)
		).toBeVisible();
		expect(december.queryByRole("link")).not.toBeInTheDocument();
	});

	it("adds the averages up to the one in the title", () => {
		service.params = new URLSearchParams("cycles=October,November,December");
		service.summaries = {
			December: toSummary({ Food: [10], Fun: [10], Travel: [10] }),
			November: toSummary({ Food: [10], Fun: [10], Travel: [10] }),
			October: toSummary({ Food: [20], Fun: [20], Travel: [20] }),
		};
		render(<ComparePage />);
		expect(
			screen.getByRole("heading", { name: "You spend $40.00 on average" })
		).toBeVisible();
		// Each of the three is $13.33.
		expect(screen.getAllByRole("row").at(-1)).toHaveTextContent("$40.00");
	});

	it("looks up uncategorized expenses by their cycle", async () => {
		const user = userEvent.setup();
		service.expenses = { uncategorized: [toExpense("Mystery", 6)] };
		render(<ComparePage />);
		await user.click(
			screen.getByRole("button", { name: "Open Uncategorized" })
		);
		expect(service.query).toHaveBeenCalledWith("expenses:list", {
			cycleId: "December",
			uncategorized: true,
		});
		expect(screen.getByText("Mystery")).toBeVisible();
		expect(
			screen.getByRole("link", { name: "Open expenses in December 2026" })
		).toHaveAttribute(
			"href",
			"/cycles/December?tab=expenses&category=uncategorized"
		);
	});

	it("shows the plan of a cycle that has not started", () => {
		service.params = new URLSearchParams("cycles=December,January");
		service.cycles = [
			{
				...toCycle("January", "2027-01-01", "2027-02-01"),
				name: "January 2027",
			},
			...cycles,
		];
		service.summaries.January = toSummary({ Food: [0, 80] });
		render(<ComparePage />);
		expect(
			screen.getByRole("heading", { name: "Only December 2026 has expenses" })
		).toBeVisible();
		expect(
			screen.queryByRole("columnheader", { name: "Change" })
		).not.toBeInTheDocument();
		expect(getRow(FOOD_ROW)).toHaveTextContent(
			"Planned$80.00Spent$50.00Difference$30.00 leftPlanned$80.00Spent-Difference-"
		);
	});

	it("leaves a cycle empty where nothing was spent or planned", async () => {
		const user = userEvent.setup();
		service.summaries.November = toSummary({
			Food: [0, 80],
			Gifts: [30],
			Travel: [0],
		});
		render(<ComparePage />);
		expect(getRow(TRAVEL_ROW)).toHaveTextContent(
			"TravelPlannedSpentDifference-Planned$250.00Spent$300.00"
		);
		expect(getRow(FOOD_ROW)).toHaveTextContent(
			"Planned$80.00Spent$0.00Difference$80.00 left"
		);
		expect(getRow(GIFTS_ROW)).toHaveTextContent(
			"GiftsPlannedSpentDifferencePlannedNo planSpent$30.00Difference-"
		);
		await user.click(screen.getByRole("button", { name: "Open Travel" }));
		expect(
			screen.getByRole("region", { name: "November 2026" })
		).toHaveTextContent("November 2026Nothing spent");
	});

	it("searches the categories", async () => {
		const user = userEvent.setup();
		render(<ComparePage />);
		await user.type(
			screen.getByPlaceholderText("Search categories..."),
			"trav"
		);
		expect(screen.getAllByRole("row")).toHaveLength(3);
		await user.type(screen.getByPlaceholderText("Search categories..."), "zzz");
		expect(screen.getByText("No matching categories")).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Clear search" }));
		expect(screen.getAllByRole("row")).toHaveLength(5);
	});

	it("invites to add categories when the cycles have none", () => {
		service.params = new URLSearchParams("cycles=August,July");
		service.summaries.July = toSummary({});
		render(<ComparePage />);
		expect(screen.getByText("Nothing spent in these cycles yet")).toBeVisible();
		expect(
			screen.getByRole("link", { name: "Add categories" })
		).toHaveAttribute("href", "/categories/new?id=August");
	});

	it("waits for every cycle, and says when one cannot be loaded", () => {
		service.summaries.November = undefined;
		const { container, rerender } = render(<ComparePage />);
		expect(
			container.querySelector('[data-slot="skeleton"]')
		).toBeInTheDocument();
		expect(screen.queryByRole("table")).not.toBeInTheDocument();
		service.summaries = {
			...service.summaries,
			November: new Error("offline"),
		};
		service.cycles = [...cycles];
		rerender(<ComparePage />);
		expect(screen.getByText("Couldn't load these cycles")).toBeVisible();
	});

	it("waits for the cycles before anything else", () => {
		service.cycles = undefined;
		const { container } = render(<ComparePage />);
		expect(
			container.querySelector('[data-slot="skeleton"]')
		).toBeInTheDocument();
		expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
	});

	it.each([0, 1])("asks for another cycle with only %i", (count) => {
		service.cycles = cycles.slice(0, count);
		render(<ComparePage />);
		expect(screen.getByText("Nothing to compare yet")).toBeVisible();
		expect(screen.getByRole("link", { name: "New cycle" })).toHaveAttribute(
			"href",
			"/cycles/new"
		);
		expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
	});
});

describe("choosing which change to show", () => {
	const getPicked = () => [
		screen.getByRole("combobox", { name: "Change from" }).textContent,
		screen.getByRole("combobox", { name: "Change to" }).textContent,
	];
	const pick = async (
		user: ReturnType<typeof userEvent.setup>,
		label: string,
		name: string
	) => {
		await user.click(screen.getByRole("combobox", { name: label }));
		await user.click(screen.getByRole("option", { name }));
	};

	beforeEach(() => {
		service.params = new URLSearchParams(
			"cycles=October,November,December,August"
		);
	});

	it("marks the cycles that are not counted on their totals", () => {
		render(<ComparePage />);
		const totals = within(screen.getByRole("list", { name: "Cycle totals" }));
		expect(
			totals
				.getAllByRole("listitem")
				.filter((item) => item.textContent?.includes("Not counted"))
				.map((item) => within(item).getByRole("link").textContent)
		).toEqual(["August 2026"]);
	});

	it("follows the two cycles that are picked, everywhere", async () => {
		const user = userEvent.setup();
		render(<ComparePage />);
		expect(getPicked()).toEqual(["November 2026", "December 2026"]);
		await pick(user, "Change from", "October 2026");
		expect(window.history.pushState).toHaveBeenLastCalledWith(
			null,
			"",
			"/compare?cycles=October,November,December,August&from=October&to=December"
		);
		expect(getPicked()).toEqual(["October 2026", "December 2026"]);
		expect(
			screen.getByText(
				"You spent $296.00 more in December 2026 than in October 2026"
			)
		).toBeVisible();
		expect(getRow(FOOD_ROW)).toHaveTextContent("$10.00 less");
		await user.click(screen.getByRole("button", { name: "Open Food" }));
		expect(screen.getByRole("dialog")).toHaveTextContent(
			"$10.00 less in December 2026 than in October 2026."
		);
	});

	it("keeps them in order by moving the other side along", async () => {
		const user = userEvent.setup();
		render(<ComparePage />);
		await pick(user, "Change to", "November 2026");
		expect(getPicked()).toEqual(["October 2026", "November 2026"]);
		await pick(user, "Change from", "November 2026");
		expect(getPicked()).toEqual(["November 2026", "December 2026"]);
	});

	it("does not offer cycles that leave nothing to compare", async () => {
		const user = userEvent.setup();
		render(<ComparePage />);
		await user.click(screen.getByRole("combobox", { name: "Change from" }));
		const getDisabled = () =>
			screen
				.getAllByRole("option")
				.filter((option) => option.getAttribute("aria-disabled") === "true")
				.map((option) => option.textContent);
		expect(getDisabled()).toEqual(["August 2026", "December 2026"]);
		await user.keyboard("{Escape}");
		await user.click(screen.getByRole("combobox", { name: "Change to" }));
		expect(getDisabled()).toEqual(["August 2026", "October 2026"]);
	});

	it.each(["October,November", "November,December,August"])(
		"has nothing to choose when only two of %s have spending",
		(ids) => {
			service.params = new URLSearchParams({ cycles: ids });
			render(<ComparePage />);
			expect(
				screen.getByRole("columnheader", { name: "Change" })
			).toBeVisible();
			expect(
				screen.queryByRole("combobox", { name: "Change from" })
			).not.toBeInTheDocument();
		}
	);

	it("keeps the choice when another cycle is added", async () => {
		const user = userEvent.setup();
		service.params = new URLSearchParams(
			"cycles=October,November,December&from=October&to=November"
		);
		render(<ComparePage />);
		await openPicker(user);
		await user.click(screen.getByRole("option", { name: AUGUST }));
		await user.keyboard("{Escape}");
		expect(getPicked()).toEqual(["October 2026", "November 2026"]);
	});
});

describe("the chart", () => {
	const showChart = (cycleIds: string) => {
		service.params = new URLSearchParams({ cycles: cycleIds, view: "chart" });
		render(<ComparePage />);
	};
	const getBoxes = () =>
		within(screen.getByRole("list", { name: "Categories" })).getAllByRole(
			"heading"
		);
	const getBox = (name: string) => {
		const box = screen
			.getByRole("button", { name: `Open ${name}` })
			.closest("li");
		if (!box) {
			throw new Error(`No box for ${name}`);
		}
		return box;
	};
	const getStyles = (box: HTMLElement, slot: string, property: string) =>
		[...box.querySelectorAll<HTMLElement>(`[data-slot="${slot}"]`)].map(
			(element) => element.style.getPropertyValue(property)
		);

	it("is picked beside the table, and kept in the address", async () => {
		const user = userEvent.setup();
		render(<ComparePage />);
		expect(screen.getByRole("radio", { name: "Table" })).toBeChecked();
		await user.click(screen.getByRole("radio", { name: "Chart" }));
		expect(window.history.pushState).toHaveBeenLastCalledWith(
			null,
			"",
			"/compare?cycles=November,December&view=chart"
		);
		expect(screen.queryByRole("table")).not.toBeInTheDocument();
		// Pressing it again must not leave neither of them picked.
		await user.click(screen.getByRole("radio", { name: "Chart" }));
		expect(screen.getByRole("radio", { name: "Chart" })).toBeChecked();
		await user.click(screen.getByRole("radio", { name: "Table" }));
		expect(screen.getByRole("table")).toBeVisible();
	});

	it("has a line per cycle, biggest change first", () => {
		showChart("November,December");
		expect(getBoxes().map((heading) => heading.textContent)).toEqual([
			"🧾Travel",
			"🧾Food",
			"🧾Uncategorized",
		]);
		expect(getBox("Food")).toHaveTextContent(
			"$40.00 lessNov$10.00 overDec$30.00 left"
		);
		expect(getBox("Travel")).toHaveTextContent(
			"$300.00 moreNov-Dec$50.00 over"
		);
		expect(getBox("Uncategorized")).toHaveTextContent("Dec$6.00 spent");
	});

	it("tells what was spent and planned on hover, and to assistive technology", async () => {
		const user = userEvent.setup();
		showChart("November,December");
		const [november, december] = within(getBox("Food")).getAllByRole("img");
		expect(november).toHaveAccessibleName("$90.00 spent of $80.00 planned");
		expect(december).toHaveAccessibleName("$50.00 spent of $80.00 planned");
		expect(
			within(getBox("Uncategorized")).getByRole("img")
		).toHaveAccessibleName("$6.00 spent, no plan");
		await user.hover(november);
		expect(await screen.findByRole("tooltip")).toHaveTextContent(
			"November 2026Planned$80.00Spent$90.00Over$10.00"
		);
		// The whole box opens, wherever it is pressed.
		await user.click(november);
		expect(screen.getByRole("dialog", { name: "🧾Food" })).toBeVisible();
	});

	it("leaves out a difference that there is not on hover", async () => {
		const user = userEvent.setup();
		showChart("November,December");
		await user.hover(within(getBox("Uncategorized")).getByRole("img"));
		const tooltip = await screen.findByRole("tooltip");
		expect(tooltip).toHaveTextContent("December 2026PlannedNo planSpent$6.00");
		expect(tooltip).not.toHaveTextContent("Left");
	});

	it("draws amounts and plans on one scale within a category", () => {
		service.summaries.December = toSummary({ Food: [50, 100] });
		showChart("October,November,December");
		const food = getBox("Food");
		expect(getStyles(food, "spent-bar", "width")).toEqual([
			"60%",
			"90%",
			"50%",
		]);
		expect(getStyles(food, "planned-line", "left")).toEqual([
			"100%",
			"80%",
			"100%",
		]);
		expect(food).toHaveTextContent("$66.67 average");
	});

	it("dims the cycles the change is not between", () => {
		showChart("October,November,December");
		const bars = [
			...getBox("Food").querySelectorAll('[data-slot="spent-bar"]'),
		];
		expect(bars.map((bar) => bar.classList.contains("bg-primary"))).toEqual([
			false,
			true,
			true,
		]);
	});

	it("shows only the plan of a cycle that has not started", () => {
		service.cycles = [
			{
				...toCycle("January", "2027-01-01", "2027-02-01"),
				name: "January 2027",
			},
			...cycles,
		];
		service.summaries.January = toSummary({ Food: [0, 80] });
		showChart("November,December,January");
		const food = getBox("Food");
		expect(food).toHaveTextContent("Jan$80.00 planned");
		expect(getStyles(food, "spent-bar", "width")).toHaveLength(2);
		expect(getStyles(food, "planned-line", "left")).toHaveLength(3);
	});

	it("searches, and opens a category like the table does", async () => {
		const user = userEvent.setup();
		showChart("November,December");
		const search = screen.getByPlaceholderText("Search categories...");
		await user.type(search, "food");
		expect(getBoxes()).toHaveLength(1);
		await user.click(screen.getByRole("button", { name: "Open Food" }));
		expect(screen.getByRole("dialog", { name: "🧾Food" })).toBeVisible();
		await user.keyboard("{Escape}");
		await user.type(search, "zzz");
		expect(screen.getByText("No matching categories")).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Clear search" }));
		expect(getBoxes()).toHaveLength(3);
	});

	it("stays when the change or the cycles are chosen again", async () => {
		const user = userEvent.setup();
		showChart("October,November,December");
		await user.click(screen.getByRole("combobox", { name: "Change from" }));
		await user.click(screen.getByRole("option", { name: "October 2026" }));
		expect(window.history.pushState).toHaveBeenLastCalledWith(
			null,
			"",
			"/compare?cycles=October,November,December&from=October&to=December&view=chart"
		);
		await openPicker(user);
		await user.click(screen.getByRole("option", { name: AUGUST }));
		expect(window.history.pushState).toHaveBeenLastCalledWith(
			null,
			"",
			"/compare?cycles=October,November,December,August&from=October&to=December&view=chart"
		);
	});
});

describe("choosing the cycles", () => {
	it("adds to the ones shown at first, and keeps quick choices", async () => {
		const user = userEvent.setup();
		render(<ComparePage />);
		await openPicker(user);
		await user.click(screen.getByRole("option", { name: OCTOBER }));
		await user.click(screen.getByRole("option", { name: AUGUST }));
		expect(window.history.pushState).toHaveBeenLastCalledWith(
			null,
			"",
			"/compare?cycles=November,December,October,August"
		);
		expect(screen.getByText("4 cycles selected")).toBeVisible();
	});

	it("can be cleared without the first ones coming back", async () => {
		const user = userEvent.setup();
		render(<ComparePage />);
		await openPicker(user);
		await user.click(screen.getByRole("option", { name: NOVEMBER }));
		expect(
			screen.getByText("Choose another cycle to compare December 2026 with.")
		).toBeVisible();
		await user.click(screen.getByRole("option", { name: DECEMBER }));
		expect(window.history.pushState).toHaveBeenLastCalledWith(
			null,
			"",
			"/compare?cycles="
		);
		expect(screen.getByText("Choose cycles to compare")).toBeVisible();
	});

	it("stops at five until one is removed", async () => {
		const user = userEvent.setup();
		service.params = new URLSearchParams(
			"cycles=December,November,October,September,August"
		);
		service.summaries.September = toSummary({});
		render(<ComparePage />);
		await openPicker(user);
		const july = screen.getByRole("option", { name: JULY });
		expect(july).toHaveAttribute("aria-disabled", "true");
		expect(
			screen.getByText("That's all 5. Remove one to pick another.")
		).toBeVisible();
		await user.click(screen.getByRole("option", { name: AUGUST }));
		expect(july).toHaveAttribute("aria-disabled", "false");
	});

	it("finds a cycle by its name or dates", async () => {
		const user = userEvent.setup();
		render(<ComparePage />);
		await openPicker(user);
		const search = screen.getByPlaceholderText("Search cycles...");
		await user.type(search, "october");
		expect(screen.getAllByRole("option")).toHaveLength(1);
		await user.clear(search);
		await user.type(search, "Nov 30");
		expect(screen.getByRole("option", { name: NOVEMBER })).toBeVisible();
		await user.type(search, "zzz");
		expect(screen.getByText("No cycles found.")).toBeVisible();
	});

	it.each([
		{
			cycles: [...NAMES, "gone"],
			note: "Some cycles in this link no longer exist, so they are left out.",
		},
		{
			cycles: [...NAMES, "September", "August", "July"],
			note: "Only the first 5 cycles in this link are compared.",
		},
	])(
		"explains a link that cannot be followed: $note",
		({ cycles: ids, note }) => {
			service.params = new URLSearchParams({ cycles: ids.join(",") });
			service.summaries.September = toSummary({});
			render(<ComparePage />);
			expect(screen.getByRole("status")).toHaveTextContent(note);
		}
	);
});
