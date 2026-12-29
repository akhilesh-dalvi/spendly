// @vitest-environment jsdom

import { api } from "@spendly/backend/convex/_generated/api";
import type { Doc, Id } from "@spendly/backend/convex/_generated/dataModel";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
	type FunctionReference,
	type FunctionReturnType,
	getFunctionName,
} from "convex/server";
import { ConvexError } from "convex/values";
import { NuqsTestingAdapter, type UrlUpdateEvent } from "nuqs/adapters/testing";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EditCycleModal from "../@modal/(.)cycles/[id]/edit/page";
import NewCycleModal from "../@modal/(.)cycles/new/page";
import EditCyclePage from "./[id]/edit/page";
import CycleDetailPage from "./[id]/page";
import NewCyclePage from "./new/page";
import CyclesIndex from "./page";

const OPEN_BUTTON = /^Open /;

const mocks = vi.hoisted(() => ({
	back: vi.fn(),
	create: vi.fn(),
	error: vi.fn(),
	pathname: "/cycles",
	push: vi.fn(),
	queries: new Map<string, unknown>(),
	query: vi.fn(),
	remove: vi.fn(),
	replace: vi.fn(),
	search: new URLSearchParams(),
	success: vi.fn(),
	update: vi.fn(),
	url: vi.fn(),
}));
vi.mock("convex/react", async () => {
	const { getFunctionName: name } = await import("convex/server");
	return {
		useMutation: (ref: FunctionReference<"mutation">) =>
			new Map([
				[name(api.cycles.create), mocks.create],
				[name(api.cycles.update), mocks.update],
				[name(api.cycles.remove), mocks.remove],
			]).get(name(ref)),
		useQueries: (
			queries: Record<
				string,
				{ args: { cycleId: string }; query: FunctionReference<"query"> }
			>
		) =>
			Object.fromEntries(
				Object.entries(queries).map(([key, { args, query }]) => [
					key,
					mocks.queries.get(`${name(query)}:${args.cycleId}`),
				])
			),
		useQuery: (ref: FunctionReference<"query">, args?: unknown) => {
			mocks.query(name(ref), args);
			return args === "skip" ? undefined : mocks.queries.get(name(ref));
		},
	};
});
vi.mock("@clerk/nextjs", () => ({
	useAuth: () => ({ isLoaded: true, isSignedIn: true }),
}));
vi.mock("next/navigation", () => ({
	usePathname: () => mocks.pathname,
	useRouter: () => ({
		back: mocks.back,
		push: mocks.push,
		replace: mocks.replace,
	}),
	useSearchParams: () => mocks.search,
}));
vi.mock("sonner", () => ({
	toast: { error: mocks.error, success: mocks.success },
}));
function fixture<T extends FunctionReference<"query">>(
	ref: T,
	value: FunctionReturnType<T> | undefined
) {
	mocks.queries.set(getFunctionName(ref), value);
}
const userId = "user" as Id<"users">;
const cycleId = "july" as Id<"expense_cycles">;
const foodId = "food" as Id<"categories">;
function cycle(
	id: string,
	name: string,
	startDate: string,
	endDate: string
): Doc<"expense_cycles"> {
	return {
		_creationTime: 0,
		_id: id as Id<"expense_cycles">,
		createdAt: 0,
		endDate,
		name,
		startDate,
		userId,
	};
}
const current = cycle("july", "July budget", "2026-07-01", "2026-08-01");
const upcoming = cycle("aug", "August budget", "2026-08-01", "2026-09-01");
const past = cycle("june", "June budget", "2026-06-01", "2026-07-01");
const older = cycle("may", "May budget", "2026-05-01", "2026-06-01");
const categories: FunctionReturnType<typeof api.categories.list> = [
	{
		_creationTime: 0,
		_id: foodId,
		createdAt: 0,
		cycleId,
		icon: "🍲",
		name: "Food",
		order: 0,
		plannedAmount: 100,
		typeColor: "#123456",
		typeName: "Needs",
		userId,
	},
];
type CategoryStat = FunctionReturnType<
	typeof api.aggregations.getCycleSummary
>["categoryStats"][number];
function stat(
	name: string,
	spent: number,
	planned: number | null,
	type?: string
): CategoryStat {
	return {
		categoryId: name.toLowerCase() as Id<"categories">,
		diff: null,
		icon: null,
		isHidden: false,
		name,
		planned,
		progress: null,
		spent,
		typeColor: type ? "#123456" : null,
		typeId: type ? (type.toLowerCase() as Id<"category_types">) : null,
		typeName: type ?? null,
	};
}
const food = stat("Food", 20, 60, "Needs");
const rent = { ...stat("Rent", 50, 40, "Needs"), isHidden: true };
const fun = stat("Fun", 5, null, "Wants");
const uncategorized = {
	...stat("Uncategorized", 7, null),
	typeName: "Uncategorized",
};
function setSummary(
	spent = 25,
	planned = 100,
	categoryStats: CategoryStat[] = []
) {
	fixture(api.aggregations.getCycleSummary, {
		categoryStats,
		cycleId,
		cycleName: current.name,
		daysRemaining: 22,
		endDate: current.endDate,
		remaining: planned - spent,
		startDate: current.startDate,
		totalPlanned: planned,
		totalSpent: spent,
		typeStats: [],
	});
}
const expense: FunctionReturnType<typeof api.expenses.list>[number] = {
	_creationTime: 0,
	_id: "lunch" as Id<"expenses">,
	accountName: null,
	accountTypeBalanceNature: null,
	accountTypeColor: null,
	accountTypeIcon: null,
	accountTypeId: null,
	accountTypeName: null,
	amount: 12,
	categoryIcon: null,
	categoryName: "Food",
	categoryTypeColor: null,
	createdAt: 0,
	cycleId,
	cycleName: current.name,
	date: "2026-07-05",
	spentOn: "Lunch",
	tagNames: [],
	userId,
};
/** One cycle's totals, as the list loads them. */
const setTotals = (id: string, totalSpent: number, totalPlanned: number) =>
	mocks.queries.set(
		`${getFunctionName(api.aggregations.getCycleSummary)}:${id}`,
		{ totalPlanned, totalSpent }
	);
beforeEach(() => {
	vi.clearAllMocks();
	window.localStorage.clear();
	window.sessionStorage.clear();
	vi.stubGlobal("innerWidth", 1024);
	mocks.queries.clear();
	mocks.pathname = "/cycles";
	mocks.search = new URLSearchParams();
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date(2026, 6, 10, 12));
	mocks.create.mockReset().mockResolvedValue(current);
	mocks.update.mockReset().mockResolvedValue(current);
	mocks.remove.mockReset().mockResolvedValue(null);
	fixture(api.users.get, {
		_creationTime: 0,
		_id: userId,
		clerkId: "clerk",
		createdAt: 0,
		currency: "USD",
		email: "test@example.com",
	});
	fixture(api.cycles.list, [upcoming, current, past, older]);
	fixture(api.cycles.get, current);
	setSummary();
	setTotals("july", 25, 100);
	setTotals("june", 300, 200);
	setTotals("may", 50, 0);
	setTotals("aug", 0, 400);
	fixture(api.categories.list, categories);
	fixture(api.categories.listTypes, []);
	fixture(api.expenses.list, []);
	fixture(api.accounts.list, []);
	fixture(api.tags.list, []);
	fixture(api.aggregations.getHistoricalCategoryStats, {
		cycleName: "June budget",
		stats: { Food: 80 },
	});
});
afterEach(() => vi.useRealTimers());
const onUrlUpdate = (event: UrlUpdateEvent) => mocks.url(event.queryString);
async function renderDetail(search = "") {
	mocks.pathname = "/cycles/july";
	mocks.search = new URLSearchParams(search);
	const params = Promise.resolve({ id: cycleId });
	await act(async () => {
		await params;
		render(
			<NuqsTestingAdapter
				hasMemory
				onUrlUpdate={onUrlUpdate}
				searchParams={search}
			>
				<Suspense fallback={<p>Resolving route</p>}>
					<CycleDetailPage params={params} />
				</Suspense>
			</NuqsTestingAdapter>
		);
	});
}
async function renderEdit(id = cycleId) {
	const params = Promise.resolve({ id });
	await act(async () => {
		await params;
		render(
			<Suspense fallback={<p>Resolving route</p>}>
				<EditCyclePage params={params} />
			</Suspense>
		);
	});
}

function CyclesPage({ search = "" }: { search?: string }) {
	return (
		<NuqsTestingAdapter
			hasMemory
			onUrlUpdate={onUrlUpdate}
			searchParams={search}
		>
			<CyclesIndex />
		</NuqsTestingAdapter>
	);
}
const cycleNames = () =>
	screen
		.queryAllByRole("button", { name: OPEN_BUTTON })
		.map((button) => button.getAttribute("aria-label")?.slice("Open ".length));
const getRow = (name: string) =>
	screen.getByRole("row", { name: new RegExp(name) });

describe("cycles index route", () => {
	it("loads before offering a first-cycle action for an empty account", () => {
		fixture(api.cycles.list, undefined);
		const view = render(<CyclesPage />);
		expect(screen.queryByText("No cycles yet")).not.toBeInTheDocument();
		fixture(api.cycles.list, []);
		view.rerender(<CyclesPage />);
		expect(screen.getByText("No cycles yet")).toBeVisible();
		expect(
			screen.getByRole("link", { name: "Create your first cycle" })
		).toHaveAttribute("href", "/cycles/new");
	});

	it("shows each cycle's dates, status, plan and what is left, newest first", () => {
		render(<CyclesPage />);
		expect(cycleNames()).toEqual([
			"August budget",
			"July budget",
			"June budget",
			"May budget",
		]);
		const cells = (name: string) =>
			within(getRow(name))
				.getAllByRole("cell")
				.slice(2)
				.map((cell) => cell.textContent);
		expect(cells("August budget")).toEqual([
			"Aug 1 – Aug 31, 202631 days",
			"Upcoming",
			"$400.00",
			"$0.00",
			"$400.00",
		]);
		expect(cells("July budget")).toEqual([
			"Jul 1 – Jul 31, 202631 days",
			"Current",
			"$100.00",
			"$25.0025%",
			"$75.0075%",
		]);
		expect(getRow("July budget")).toHaveTextContent("July budget22 days left");
		expect(getRow("June budget")).not.toHaveTextContent("days left");
		expect(cells("June budget").slice(1)).toEqual([
			"Past",
			"$200.00",
			"$300.00150%",
			"-$100.00-50%",
		]);
		// Without a plan there is nothing left of it, whatever was spent.
		expect(cells("May budget").slice(2)).toEqual(["-", "$50.00", "-"]);
		expect(screen.getByRole("row", { name: "4 cycles $375.00" })).toBeVisible();
	});

	it("sorts by what was really spent and planned, cycles without a plan last", async () => {
		const user = userEvent.setup();
		render(<CyclesPage />);
		const sortBy = async (column: string, order: string) => {
			await user.click(screen.getByRole("button", { name: column }));
			await user.click(screen.getByRole("menuitemradio", { name: order }));
		};
		await sortBy("Spent", "Highest spent");
		expect(cycleNames()).toEqual([
			"June budget",
			"May budget",
			"July budget",
			"August budget",
		]);
		await sortBy("Planned", "Lowest planned");
		expect(cycleNames()).toEqual([
			"July budget",
			"June budget",
			"August budget",
			"May budget",
		]);
	});

	it("filters by status, keeps it in the link and opens a cycle", async () => {
		const user = userEvent.setup();
		render(<CyclesPage />);
		expect(screen.getByRole("radio", { name: "All 4" })).toBeChecked();
		await user.click(screen.getByRole("radio", { name: "Past 2" }));
		expect(cycleNames()).toEqual(["June budget", "May budget"]);
		expect(mocks.url).toHaveBeenLastCalledWith("?status=past");
		await user.click(screen.getByText("June budget"));
		expect(mocks.push).toHaveBeenCalledExactlyOnceWith("/cycles/june");
	});

	it("keeps the filter while a dialog is open over the page", async () => {
		const user = userEvent.setup();
		const view = render(<CyclesPage />);
		await user.click(screen.getByRole("radio", { name: "Past 2" }));
		mocks.pathname = "/cycles/new";
		view.rerender(<CyclesPage />);
		expect(cycleNames()).toEqual(["June budget", "May budget"]);
	});

	it("starts from the status in the link and says when it holds no cycles", () => {
		fixture(api.cycles.list, [past]);
		render(<CyclesPage search="?status=upcoming" />);
		expect(screen.getByRole("radio", { name: "Upcoming 0" })).toBeChecked();
		expect(screen.getByText("No upcoming cycles")).toBeVisible();
		expect(cycleNames()).toEqual([]);
	});

	it("reminds of the next cycle only near the end, until it exists", () => {
		fixture(api.cycles.list, [current, past]);
		const view = render(<CyclesPage />);
		expect(screen.queryByRole("status")).not.toBeInTheDocument();

		vi.setSystemTime(new Date(2026, 6, 29, 12));
		view.rerender(<CyclesPage />);
		const reminder = screen.getByRole("status");
		expect(reminder).toHaveTextContent("July budget has 3 days left");
		expect(reminder).toHaveTextContent("There's no cycle after it yet.");
		expect(
			within(reminder).getByRole("link", { name: "Create August 2026" })
		).toHaveAttribute("href", "/cycles/new");

		vi.setSystemTime(new Date(2026, 6, 31, 12));
		view.rerender(<CyclesPage />);
		expect(reminder).toHaveTextContent("July budget ends today");

		fixture(api.cycles.list, [upcoming, current, past]);
		view.rerender(<CyclesPage />);
		expect(screen.queryByRole("status")).not.toBeInTheDocument();
	});

	it("says when no cycle covers today", () => {
		fixture(api.cycles.list, [past]);
		render(<CyclesPage />);
		const reminder = screen.getByRole("status");
		expect(reminder).toHaveTextContent("No cycle covers today");
		expect(
			within(reminder).getByRole("link", { name: "Create July 2026" })
		).toBeVisible();
	});

	it("finds cycles by name or date and can clear the search", async () => {
		const user = userEvent.setup();
		render(<CyclesPage />);
		const search = screen.getByPlaceholderText("Search cycles...");
		await user.type(search, " june ");
		expect(cycleNames()).toEqual(["June budget"]);
		await user.clear(search);
		await user.type(search, "jul 31");
		expect(cycleNames()).toEqual(["July budget"]);
		await user.clear(search);
		await user.type(search, "nothing");
		expect(screen.getByText("No matching cycles")).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Clear search" }));
		expect(cycleNames()).toHaveLength(4);
	});

	it("tells amounts that are loading from ones that are missing", () => {
		const key = `${getFunctionName(api.aggregations.getCycleSummary)}:`;
		mocks.queries.set(`${key}july`, undefined);
		mocks.queries.set(`${key}june`, new Error("UNAUTHORIZED"));
		const view = render(<CyclesPage />);
		expect(cycleNames()).toHaveLength(4);
		const loading = (row: HTMLElement) =>
			within(row).queryAllByRole("img", { name: "Loading amount" });
		expect(loading(getRow("July budget"))).toHaveLength(3);
		expect(loading(getRow("June budget"))).toHaveLength(0);
		expect(
			within(getRow("June budget"))
				.getAllByRole("cell")
				.slice(4)
				.map((cell) => cell.textContent)
		).toEqual(["-", "-", "-"]);
		// The total waits for every cycle.
		expect(loading(getRow("4 cycles"))).toHaveLength(1);
		setTotals("july", 25, 100);
		view.rerender(<CyclesPage />);
		expect(getRow("4 cycles")).toHaveTextContent("$75.00");
	});

	it("says planned, left or over in the phone's list, and nothing without a plan", () => {
		vi.stubGlobal("innerWidth", 390);
		render(<CyclesPage />);
		const items = screen.getAllByRole("listitem");
		expect(items[1]).toHaveTextContent("Current");
		expect(items[1]).toHaveTextContent("Jul 1 – Jul 31, 2026 · 22 days left");
		expect(items[0]).toHaveTextContent("$400.00 planned");
		expect(items[1]).toHaveTextContent("$75.00 left");
		expect(items[2]).toHaveTextContent("$100.00 over");
		expect(items[2]).not.toHaveTextContent("Past");
		expect(items[2]).toHaveTextContent("Jun 1 – Jun 30, 2026 · 30 days");
		expect(items[2]).not.toHaveTextContent("days left");
		expect(items[3]).not.toHaveTextContent("left");
	});
});

describe("new and edit cycle dialogs", () => {
	it("creates a cycle and returns to the page behind", async () => {
		render(<NewCycleModal />);
		const dialog = screen.getByRole("dialog", { name: "New cycle" });
		await userEvent
			.setup()
			.click(within(dialog).getByRole("button", { name: "Create Cycle" }));
		await waitFor(() => expect(mocks.back).toHaveBeenCalledOnce());
		expect(mocks.create).toHaveBeenCalledOnce();
		expect(mocks.push).not.toHaveBeenCalled();
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
	});

	it("edits a cycle once it has loaded, and closes without saving", async () => {
		const params = Promise.resolve({ id: cycleId });
		const modal = (
			<Suspense fallback={<p>Resolving route</p>}>
				<EditCycleModal params={params} />
			</Suspense>
		);
		fixture(api.cycles.get, undefined);
		let view!: ReturnType<typeof render>;
		await act(async () => {
			await params;
			view = render(modal);
		});
		const dialog = screen.getByRole("dialog", { name: "Edit cycle" });
		expect(within(dialog).queryByLabelText("Cycle name")).toBeNull();
		fixture(api.cycles.get, current);
		view.rerender(
			<Suspense fallback={<p>Resolving route</p>}>
				<EditCycleModal params={params} />
			</Suspense>
		);
		expect(within(dialog).getByLabelText("Cycle name")).toHaveValue(
			"July budget"
		);
		await userEvent.setup().keyboard("{Escape}");
		expect(mocks.back).toHaveBeenCalledOnce();
		expect(mocks.update).not.toHaveBeenCalled();
	});
});

describe("new and edit cycle routes", () => {
	it("keeps a typed name when the cycles load and other dates are suggested", async () => {
		fixture(api.cycles.list, undefined);
		const { rerender } = render(<NewCyclePage />);
		const user = userEvent.setup();
		const name = () => screen.getByLabelText("Cycle name");
		expect(name()).toHaveValue("July 2026");
		await user.clear(name());
		await user.type(name(), "Goa trip");
		fixture(api.cycles.list, [current]);
		rerender(<NewCyclePage />);
		expect(name()).toHaveValue("Goa trip");
	});

	it.each(["back", "list"] as const)(
		"abandons a copy-none draft through %s navigation without saving",
		async (navigation) => {
			render(<NewCyclePage />);
			const interaction = userEvent.setup();
			await interaction.click(screen.getByRole("combobox"));
			await interaction.click(
				screen.getByRole("option", { name: "Copy from July budget" })
			);
			await interaction.click(screen.getByRole("button", { name: "Change" }));
			await interaction.click(
				screen.getByRole("checkbox", { name: "All categories" })
			);
			expect(screen.getByText("No categories will be copied.")).toBeVisible();
			await interaction.click(
				screen.getByRole("button", {
					name: navigation === "back" ? "" : "View all cycles",
				})
			);
			if (navigation === "back") {
				expect(mocks.back).toHaveBeenCalledOnce();
			} else {
				expect(mocks.push).toHaveBeenCalledWith("/cycles");
			}
			expect(mocks.create).not.toHaveBeenCalled();
			expect(mocks.update).not.toHaveBeenCalled();
		}
	);

	it("creates with the real form and provides back/list navigation", async () => {
		render(<NewCyclePage />);
		const interaction = userEvent.setup();
		await interaction.click(screen.getByRole("button", { name: "" }));
		expect(mocks.back).toHaveBeenCalledOnce();
		await interaction.click(
			screen.getByRole("button", { name: "View all cycles" })
		);
		expect(mocks.push).toHaveBeenCalledWith("/cycles");
		await interaction.click(
			screen.getByRole("button", { name: "Create Cycle" })
		);
		await waitFor(() =>
			expect(mocks.push).toHaveBeenCalledWith("/cycles/july")
		);
		expect(mocks.create).toHaveBeenCalledWith(
			// July and August have cycles already.
			expect.objectContaining({ endDate: "2026-10-01", name: "September 2026" })
		);
	});

	it("loads edit data, saves the real form, and navigates to the edited cycle", async () => {
		await renderEdit();
		expect(screen.getByLabelText("Cycle name")).toHaveValue("July budget");
		const interaction = userEvent.setup();
		await interaction.click(screen.getByRole("button", { name: "" }));
		expect(mocks.back).toHaveBeenCalledOnce();
		await interaction.click(
			screen.getByRole("button", { name: "Save Changes" })
		);
		await waitFor(() =>
			expect(mocks.update).toHaveBeenCalledWith({
				endDate: "2026-08-01",
				id: cycleId,
				name: "July budget",
				startDate: "2026-07-01",
			})
		);
		expect(mocks.push).toHaveBeenCalledWith("/cycles/july");
	});

	it("shows edit loading without rendering a form", async () => {
		fixture(api.cycles.get, undefined);
		await renderEdit();
		expect(screen.queryByLabelText("Cycle name")).not.toBeInTheDocument();
		expect(mocks.query).toHaveBeenCalledWith(getFunctionName(api.cycles.get), {
			cycleId,
		});
	});

	it("handles missing cycles and returns to the list", async () => {
		// Stale routes may receive no document despite the query's non-null type.
		mocks.queries.set(getFunctionName(api.cycles.get), null);
		await renderEdit();
		expect(
			screen.getByRole("heading", { name: "Cycle not found" })
		).toBeInTheDocument();
		await userEvent
			.setup()
			.click(screen.getByRole("button", { name: "Back to Cycles" }));
		expect(mocks.push).toHaveBeenCalledWith("/cycles");
	});

	it("cancels and confirms cycle deletion through the real alert dialog", async () => {
		await renderEdit();
		const interaction = userEvent.setup();
		await interaction.click(
			screen.getByRole("button", { name: "Delete cycle" })
		);
		expect(screen.getByRole("alertdialog")).toHaveTextContent(
			"also deletes its categories"
		);
		await interaction.click(screen.getByRole("button", { name: "Cancel" }));
		expect(mocks.remove).not.toHaveBeenCalled();
		await interaction.click(
			screen.getByRole("button", { name: "Delete cycle" })
		);
		await interaction.click(
			within(screen.getByRole("alertdialog")).getByRole("button", {
				name: "Delete cycle",
			})
		);
		await waitFor(() =>
			expect(mocks.remove).toHaveBeenCalledWith({ id: cycleId })
		);
		expect(mocks.success).toHaveBeenCalledWith("Cycle deleted");
		expect(mocks.push).toHaveBeenCalledWith("/cycles");
	});

	it.each([
		{
			error: new ConvexError("CYCLE_HAS_EXPENSES"),
			message: "This cycle has expenses, so it can't be deleted",
		},
		{ error: "offline", message: "Failed to delete cycle" },
	])("stays on the page and says: $message", async ({ error, message }) => {
		mocks.remove.mockRejectedValue(error);
		await renderEdit();
		const interaction = userEvent.setup();
		await interaction.click(
			screen.getByRole("button", { name: "Delete cycle" })
		);
		await interaction.click(
			within(screen.getByRole("alertdialog")).getByRole("button", {
				name: "Delete cycle",
			})
		);
		await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(message));
		expect(mocks.push).not.toHaveBeenCalled();
	});
});

describe("cycle detail route", () => {
	const rows = () =>
		screen
			.getAllByRole("row")
			.slice(1)
			.map((row) =>
				within(row)
					.getAllByRole("cell")
					.slice(1)
					.map((cell) => cell.textContent)
			);
	const openMenu = async (item: string) => {
		const user = userEvent.setup();
		await user.click(screen.getByRole("button", { name: "More actions" }));
		await user.click(screen.getByRole("menuitem", { name: item }));
		return user;
	};

	it("says how the cycle is doing and how long what is left has to last", async () => {
		await renderDetail();
		expect(screen.getByRole("heading", { name: "July budget" })).toBeVisible();
		expect(screen.getByText("Jul 1 – Jul 31, 2026 · 31 days")).toBeVisible();
		expect(screen.getByText("Current")).toBeVisible();
		expect(screen.getByText("25% of $100.00 planned")).toBeVisible();
		expect(screen.getByText("$75.00 left")).toBeVisible();
		expect(screen.getByText("22 days left · $3.41 a day")).toBeVisible();
	});

	it.each([
		{ note: "22 days left", planned: 100, says: "$20.00 over", spent: 120 },
		{ note: "22 days left", planned: 0, says: "No budget planned", spent: 9 },
	])(
		"offers no daily amount when nothing is left: $says",
		async ({ note, planned, says, spent }) => {
			setSummary(spent, planned);
			await renderDetail();
			expect(screen.getByText(says)).toBeVisible();
			expect(screen.getByText(note)).toBeVisible();
		}
	);

	it.each([
		{ cycle: past, status: "Past" },
		{ cycle: upcoming, status: "Upcoming" },
	])("counts no days left for a cycle that is $status", async (given) => {
		fixture(api.cycles.get, given.cycle);
		await renderDetail();
		expect(screen.getByText(given.status)).toBeVisible();
		expect(screen.queryByText("days left", { exact: false })).toBeNull();
	});

	it("compares every category's plan with what was spent, highest first", async () => {
		setSummary(82, 100, [food, fun, uncategorized, rent]);
		await renderDetail();
		expect(rows()).toEqual([
			[
				"📦RentHidden from dashboard",
				"Needs",
				"$40.00",
				"$50.00125%",
				"-$10.00-25%",
				"-",
			],
			["📦Food", "Needs", "$60.00", "$20.0033%", "$40.0067%", "$80.00"],
			["📦Uncategorized", "-", "-", "$7.00", "-", "-"],
			["📦Fun", "Wants", "-", "$5.00", "-", "-"],
			["4 categories", "", "$100.00", "$82.00", "$18.00", ""],
		]);
		const user = userEvent.setup();
		await user.click(screen.getByRole("button", { name: "Open Food" }));
		expect(mocks.push).toHaveBeenLastCalledWith("/categories/food");
		await user.click(
			screen.getByRole("button", { name: "Open Uncategorized" })
		);
		expect(mocks.push).toHaveBeenLastCalledWith(
			"/cycles/july?tab=expenses&category=uncategorized"
		);
	});

	it("compares only the plan with the last cycle until something is spent", async () => {
		fixture(api.cycles.get, upcoming);
		setSummary(0, 100, [
			stat("Food", 0, 40, "Needs"),
			stat("Gifts", 0, null),
			stat("Rent", 0, 60, "Needs"),
		]);
		await renderDetail();
		expect(rows()).toEqual([
			["📦Rent", "Needs", "$60.00", "-"],
			["📦Food", "Needs", "$40.00", "$80.00"],
			["📦Gifts", "-", "-", "-"],
			["3 categories", "", "$100.00", ""],
		]);
		expect(screen.getByLabelText("Plan by type")).toHaveTextContent(
			"Needs$100.00 plannedNo type$0.00 planned"
		);
		expect(screen.queryByRole("progressbar")).toBeNull();
		expect(screen.queryByText("0%", { exact: false })).toBeNull();
	});

	it("counts money spent ahead of an upcoming cycle against its plan", async () => {
		fixture(api.cycles.get, upcoming);
		setSummary(75, 100, [
			stat("Food", 0, 40, "Needs"),
			stat("Rent", 60, 60, "Needs"),
			stat("Fun", 15, null, "Wants"),
		]);
		await renderDetail();
		expect(rows()).toEqual([
			["📦Rent", "Needs", "$60.00", "$60.00100%", "$0.000%", "-"],
			["📦Food", "Needs", "$40.00", "$0.000%", "$40.00100%", "$80.00"],
			["📦Fun", "Wants", "-", "$15.00", "-", "-"],
			["3 categories", "", "$100.00", "$75.00", "$25.00", ""],
		]);
		expect(screen.getByText("Upcoming")).toBeVisible();
		expect(screen.getByText("75% of $100.00 planned")).toBeVisible();
		expect(screen.getByLabelText("Spending by type")).toHaveTextContent(
			"Needs$60.00 spent$40.00 left"
		);
	});

	it("shows the plan and the last cycle in the phone's list", async () => {
		vi.stubGlobal("innerWidth", 390);
		fixture(api.cycles.get, upcoming);
		setSummary(0, 40, [stat("Food", 0, 40, "Needs"), stat("Gifts", 0, null)]);
		await renderDetail();
		const [first, second] = screen.getAllByRole("listitem");
		expect(first).toHaveTextContent("$40.00Needs$80.00 last cycle");
		expect(second).toHaveTextContent("-No type");
		expect(screen.getByText("2 categories").parentElement).toHaveTextContent(
			"2 categories$40.00"
		);
	});

	it("turns pages like every other table, back to the first after filtering", async () => {
		setSummary(
			0,
			0,
			Array.from({ length: 25 }, (_, index) =>
				stat(`Item ${index}`, 0, 1, index < 12 ? "Needs" : "Wants")
			)
		);
		await renderDetail();
		const user = userEvent.setup();
		expect(rows()).toHaveLength(11);
		await user.click(screen.getByRole("button", { name: "Next" }));
		expect(screen.getByText("Page 2 of 3")).toBeVisible();
		await user.click(screen.getByRole("radio", { name: "Needs 12" }));
		expect(screen.getByText("Page 1 of 2")).toBeVisible();
	});

	it("narrows categories by type, keeps it in the link and totals what shows", async () => {
		setSummary(82, 100, [food, fun, uncategorized, rent]);
		await renderDetail();
		const user = userEvent.setup();
		expect(
			screen.getAllByRole("radio").map((radio) => radio.textContent)
		).toEqual(["All 4", "Needs 2", "No type 1", "Wants 1"]);
		await user.click(screen.getByRole("radio", { name: "Needs 2" }));
		expect(mocks.url).toHaveBeenLastCalledWith("?type=needs");
		expect(rows().at(-1)).toEqual([
			"2 categories",
			"",
			"$100.00",
			"$70.00",
			"$30.00",
			"",
		]);
		await user.type(screen.getByPlaceholderText("Search categories..."), "fun");
		expect(screen.getByText("No matching categories")).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Clear search" }));
		expect(rows()).toHaveLength(3);
	});

	it("says what each type spent and has left, whichever is picked", async () => {
		setSummary(1005, 100, [
			{ ...food, spent: 700 },
			{ ...rent, spent: 299 },
			fun,
			{ ...uncategorized, spent: 1 },
		]);
		await renderDetail("type=wants");
		const split = () =>
			[
				...screen.getByLabelText("Spending by type").querySelectorAll("div"),
			].map((group) => group.textContent);
		expect(split()).toEqual([
			"Needs$999.00 spent$899.00 over",
			"Wants$5.00 spentNo budget planned",
			"No type$1.00 spentNo budget planned",
		]);
		await userEvent.setup().hover(screen.getByText("$899.00 over"));
		expect(await screen.findByRole("tooltip")).toHaveTextContent(
			"$100.00 planned across 2 categories"
		);
	});

	it("compares no types when every category has the same one", async () => {
		setSummary(70, 100, [food, rent]);
		await renderDetail();
		expect(screen.queryByLabelText("Spending by type")).toBeNull();
	});

	it("shortens a long list of types to the largest and opens the rest", async () => {
		const stats = ["Bills", "Fun", "Home", "Kids", "Pets", "Work"].map(
			(type, index) => stat(`${type} money`, (index + 1) * 10, 100, type)
		);
		setSummary(210, 600, stats);
		await renderDetail();
		const user = userEvent.setup();
		const split = () =>
			[
				...screen.getByLabelText("Spending by type").querySelectorAll("div"),
			].map((group) => group.textContent);
		expect(split()).toEqual([
			"Work$60.00 spent$40.00 left",
			"Pets$50.00 spent$50.00 left",
			"Kids$40.00 spent$60.00 left",
			"3 more$60.00 spent$240.00 left",
		]);
		await user.click(screen.getByRole("button", { name: "3 more" }));
		expect(split()).toHaveLength(7);
		await user.click(screen.getByRole("button", { name: "Show fewer" }));
		expect(split()).toHaveLength(4);
		await user.click(screen.getByRole("combobox", { name: "Type" }));
		await user.click(screen.getByRole("option", { name: "Bills 1" }));
		expect(mocks.url).toHaveBeenLastCalledWith("?type=bills");
		expect(rows().map(([name]) => name)).toEqual([
			"📦Bills money",
			"1 category",
		]);
		await user.click(
			screen.getByRole("button", { name: "Remove type filter" })
		);
		expect(rows()).toHaveLength(7);
	});

	it("shows every category when the type in the link isn't used here", async () => {
		setSummary(25, 60, [food, fun]);
		await renderDetail("type=gone");
		expect(screen.getByRole("radio", { name: "All 2" })).toBeChecked();
		expect(rows()).toHaveLength(3);
	});

	it("shows only the total its amounts add up to in the phone's list", async () => {
		vi.stubGlobal("innerWidth", 390);
		setSummary(75, 100, [food, rent, fun]);
		await renderDetail();
		const [first, second, third] = screen.getAllByRole("listitem");
		expect(first).toHaveTextContent("$50.00Needs$10.00 over");
		expect(second).toHaveTextContent("$20.00Needs$40.00 left");
		expect(third).toHaveTextContent("$5.00Wants");
		expect(screen.getByText("3 categories").parentElement).toHaveTextContent(
			"3 categories$75.00"
		);
	});

	it("switches to the expenses and adds one to the cycle in view", async () => {
		fixture(api.expenses.list, [expense]);
		await renderDetail("type=needs");
		expect(screen.getByRole("link", { name: "Add category" })).toHaveAttribute(
			"href",
			"/categories/new?id=july"
		);
		await userEvent
			.setup()
			.click(screen.getByRole("tab", { name: "Expenses" }));
		expect(mocks.url).toHaveBeenLastCalledWith("?type=needs&tab=expenses");
		expect(getRow("Lunch")).toHaveTextContent("$12.00");
		expect(screen.getByPlaceholderText("Search expenses...")).toBeVisible();
		expect(screen.getByRole("link", { name: "Add expense" })).toHaveAttribute(
			"href",
			"/expenses/new"
		);
	});

	it("filters its expenses like the Expenses page, within the cycle", async () => {
		fixture(api.expenses.list, [expense]);
		await renderDetail("tab=expenses&cycle=june");
		const user = userEvent.setup();
		// The cycle is settled, so there is none to choose or to clear.
		expect(screen.queryByRole("combobox", { name: "Cycle" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Clear all" })).toBeNull();
		await user.click(screen.getByRole("combobox", { name: "Category" }));
		await user.click(screen.getByRole("option", { name: "Food" }));
		expect(mocks.query).toHaveBeenCalledWith("expenses:list", {
			categoryId: foodId,
			cycleId,
		});
		expect(mocks.query).not.toHaveBeenCalledWith(
			"expenses:list",
			expect.objectContaining({ cycleId: "june" })
		);
		await user.click(screen.getByRole("button", { name: "Clear all" }));
		expect(screen.getByRole("tab", { name: "Expenses" })).toHaveAttribute(
			"aria-selected",
			"true"
		);
		expect(getRow("Lunch")).toBeVisible();
	});

	it("opens on its uncategorized expenses from a link", async () => {
		fixture(api.expenses.list, [
			expense,
			{
				...expense,
				_id: "parking" as Id<"expenses">,
				categoryName: null,
				spentOn: "Parking",
			},
			{ ...expense, categoryId: foodId, spentOn: "Dinner" },
		]);
		await renderDetail("tab=expenses&category=uncategorized");
		expect(mocks.query).toHaveBeenCalledWith("expenses:list", {
			cycleId,
			uncategorized: true,
		});
		expect(getRow("Parking")).toBeVisible();
		expect(screen.queryByText("Dinner")).toBeNull();
	});

	it.each([
		{ cycle: past, day: "2026-06-30", name: "a past" },
		{ cycle: upcoming, day: "2026-08-01", name: "an upcoming" },
	])(
		"dates a new expense inside $name cycle",
		async ({ cycle: shown, day }) => {
			fixture(api.cycles.get, shown);
			await renderDetail("tab=expenses");
			expect(screen.getByText("No expenses yet")).toBeVisible();
			expect(screen.getByRole("link", { name: "Add expense" })).toHaveAttribute(
				"href",
				`/expenses/new?date=${day}`
			);
		}
	);

	it("links to the cycles around it, keeping the tab", async () => {
		await renderDetail("tab=expenses");
		expect(
			screen.getByRole("link", { name: "Previous cycle: June budget" })
		).toHaveAttribute("href", "/cycles/june?tab=expenses");
		expect(
			screen.getByRole("link", { name: "Next cycle: August budget" })
		).toHaveAttribute("href", "/cycles/aug?tab=expenses");
	});

	it("has nowhere to go from the only cycle", async () => {
		fixture(api.cycles.list, [current]);
		await renderDetail();
		expect(
			screen.getByRole("button", { name: "Previous cycle" })
		).toBeDisabled();
		expect(screen.getByRole("button", { name: "Next cycle" })).toBeDisabled();
	});

	it("offers the first category to an empty cycle", async () => {
		await renderDetail();
		expect(screen.getByText("No categories yet")).toBeVisible();
		expect(
			screen.getByRole("link", { name: "Add your first category" })
		).toHaveAttribute("href", "/categories/new?id=july");
	});

	it("deletes an empty cycle after asking", async () => {
		await renderDetail();
		const user = await openMenu("Delete");
		const dialog = screen.getByRole("alertdialog", {
			name: "Delete July budget?",
		});
		await user.click(
			within(dialog).getByRole("button", { name: "Delete cycle" })
		);
		await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/cycles"));
		expect(mocks.remove).toHaveBeenCalledWith({ id: cycleId });
		// Asking the backend for a deleted cycle would break the page.
		expect(mocks.query).toHaveBeenLastCalledWith("cycles:list", undefined);
		expect(
			mocks.query.mock.calls.filter(([name]) => name === "cycles:get").at(-1)
		).toEqual(["cycles:get", "skip"]);
	});

	it("explains why a cycle with expenses can't be deleted", async () => {
		fixture(api.expenses.list, [expense]);
		await renderDetail();
		await openMenu("Delete");
		const dialog = screen.getByRole("alertdialog", {
			name: "July budget has expenses",
		});
		expect(
			within(dialog)
				.getAllByRole("button")
				.map((button) => button.textContent)
		).toEqual(["Close"]);
	});

	it("handles a missing cycle with a route back to the list", async () => {
		mocks.queries.set(getFunctionName(api.cycles.get), null);
		await renderDetail();
		expect(
			screen.getByRole("heading", { name: "Cycle not found" })
		).toBeVisible();
		expect(
			screen.getByRole("link", { name: "Back to Cycles" })
		).toHaveAttribute("href", "/cycles");
	});

	it("waits for the totals before showing the cycle", async () => {
		fixture(api.aggregations.getCycleSummary, undefined);
		await renderDetail();
		expect(screen.queryByRole("heading", { name: "July budget" })).toBeNull();
	});
});
