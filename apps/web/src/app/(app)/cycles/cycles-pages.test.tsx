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
	createCategory: vi.fn(),
	error: vi.fn(),
	pathname: "/cycles",
	push: vi.fn(),
	queries: new Map<string, unknown>(),
	query: vi.fn(),
	remove: vi.fn(),
	removeCategory: vi.fn(),
	replace: vi.fn(),
	search: new URLSearchParams(),
	success: vi.fn(),
	update: vi.fn(),
	updateCategory: vi.fn(),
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
				[name(api.categories.remove), mocks.removeCategory],
				[name(api.categories.create), mocks.createCategory],
				[name(api.categories.update), mocks.updateCategory],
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
// Responsive Recharts sizing is peripheral to the route's behavior in jsdom.
vi.mock("@/components/category-type-chart", () => ({
	CategoryTypeChart: () => <div>Allocation chart</div>,
}));
vi.mock("@/components/category-spending-chart", () => ({
	CategorySpendingChart: () => <div>Spending chart</div>,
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
function setSummary(spent = 25, planned = 100) {
	fixture(api.aggregations.getCycleSummary, {
		categoryStats: [],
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
	mocks.removeCategory.mockReset().mockResolvedValue(null);
	mocks.createCategory.mockReset().mockResolvedValue({ _id: foodId });
	mocks.updateCategory.mockReset().mockResolvedValue({ _id: foodId });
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
	fixture(api.aggregations.getHistoricalCategoryStats, {
		cycleName: "June budget",
		stats: { Food: 80 },
	});
});
afterEach(() => vi.useRealTimers());
async function renderDetail(tab = "overview") {
	mocks.search = new URLSearchParams(tab === "overview" ? "" : `tab=${tab}`);
	const params = Promise.resolve({ id: cycleId });
	let view: ReturnType<typeof render> | undefined;
	await act(async () => {
		await params;
		view = render(
			<Suspense fallback={<p>Resolving route</p>}>
				<CycleDetailPage params={params} />
			</Suspense>
		);
	});
	if (!view) {
		throw new Error("Route did not render");
	}
	return view;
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

const onUrlUpdate = (event: UrlUpdateEvent) => mocks.url(event.queryString);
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
			screen.getByRole("button", { name: "Delete Cycle" })
		);
		expect(screen.getByRole("alertdialog")).toHaveTextContent(
			"no expenses assigned"
		);
		await interaction.click(screen.getByRole("button", { name: "Cancel" }));
		expect(mocks.remove).not.toHaveBeenCalled();
		await interaction.click(
			screen.getByRole("button", { name: "Delete Cycle" })
		);
		await interaction.click(
			within(screen.getByRole("alertdialog")).getByRole("button", {
				name: "Delete Cycle",
			})
		);
		await waitFor(() =>
			expect(mocks.remove).toHaveBeenCalledWith({ id: cycleId })
		);
		expect(mocks.success).toHaveBeenCalledWith("Cycle deleted successfully");
		expect(mocks.push).toHaveBeenCalledWith("/cycles");
	});

	it.each([new Error("ConvexError: Cycle has expenses"), "offline"])(
		"reports delete failure without navigating (%s)",
		async (error) => {
			mocks.remove.mockRejectedValue(error);
			await renderEdit();
			const interaction = userEvent.setup();
			await interaction.click(
				screen.getByRole("button", { name: "Delete Cycle" })
			);
			await interaction.click(
				within(screen.getByRole("alertdialog")).getByRole("button", {
					name: "Delete Cycle",
				})
			);
			await waitFor(() =>
				expect(mocks.error).toHaveBeenCalledWith(
					error instanceof Error
						? "Cycle has expenses"
						: "Failed to delete cycle"
				)
			);
			expect(mocks.push).not.toHaveBeenCalled();
		}
	);
});

describe("cycle detail route", () => {
	it("shows budget totals and routes tabs without losing other search parameters", async () => {
		await renderDetail("overview&keep=1");
		expect(
			screen.getByRole("heading", { name: "July budget" })
		).toBeInTheDocument();
		expect(screen.getByText("$25.00")).toBeInTheDocument();
		expect(screen.getByText("$75.00")).toBeInTheDocument();
		expect(screen.getByText("Remaining")).toBeInTheDocument();
		expect(screen.getByRole("link", { name: "Edit" })).toHaveAttribute(
			"href",
			"/cycles/july/edit"
		);
		await userEvent.setup().click(screen.getByRole("tab", { name: "Plan" }));
		expect(mocks.replace).toHaveBeenCalledWith("/cycles/july?tab=plan&keep=1");
	});

	it.each([
		[120, 100, "Over Budget"],
		[0, 0, "Remaining"],
	] as const)("handles budget totals %s/%s", async (spent, planned, label) => {
		setSummary(spent, planned);
		await renderDetail();
		expect(screen.getByText(label)).toBeInTheDocument();
		if (planned === 0) {
			expect(screen.getByText("-")).toBeInTheDocument();
		} else {
			expect(screen.getByText("$20.00")).toBeInTheDocument();
			expect(screen.getByText("(120%)")).toBeInTheDocument();
		}
	});

	it("navigates previous/next cycles while preserving the active tab", async () => {
		await renderDetail("activity");
		expect(
			screen.getByRole("heading", { name: "Transactions" })
		).toBeInTheDocument();
		expect(screen.getByText("No transactions")).toBeInTheDocument();
		const [previous, next] = screen.getAllByRole("button", { name: "" });
		const interaction = userEvent.setup();
		await interaction.click(previous);
		expect(mocks.push).toHaveBeenCalledWith("/cycles/june?tab=activity");
		await interaction.click(next);
		expect(mocks.push).toHaveBeenCalledWith("/cycles/aug?tab=activity");
	});

	it("disables adjacent navigation for a single cycle", async () => {
		fixture(api.cycles.list, [current]);
		await renderDetail();
		for (const button of screen.getAllByRole("button", { name: "" })) {
			expect(button).toBeDisabled();
		}
	});

	it("displays historical category spend and supports cancelling category deletion", async () => {
		await renderDetail("plan");
		expect(screen.getByText("Category Planning")).toBeInTheDocument();
		expect(screen.getByText("Last: $80.00")).toBeInTheDocument();
		const interaction = userEvent.setup();
		const food = screen
			.getByRole("heading", { name: "Food" })
			.closest('[data-slot="card"]');
		if (!(food instanceof HTMLElement)) {
			throw new Error("Category card missing");
		}
		const [, remove] = within(food).getAllByRole("button", { name: "" });
		await interaction.click(remove);
		expect(screen.getByRole("alertdialog")).toHaveTextContent(
			'delete the category "Food"'
		);
		await interaction.click(screen.getByRole("button", { name: "Cancel" }));
		expect(mocks.removeCategory).not.toHaveBeenCalled();
		await interaction.click(remove);
		await interaction.click(
			screen.getByRole("button", { name: "Delete Category" })
		);
		await waitFor(() =>
			expect(mocks.removeCategory).toHaveBeenCalledWith({ categoryId: foodId })
		);
		expect(mocks.success).toHaveBeenCalledWith("Category deleted");
	});

	it("shows an empty plan and opens/closes the real add-category dialog", async () => {
		fixture(api.categories.list, []);
		await renderDetail("plan");
		expect(screen.getByText("No categories added yet.")).toBeInTheDocument();
		const interaction = userEvent.setup();
		await interaction.click(
			screen.getByRole("button", { name: "Add your first category" })
		);
		expect(screen.getByRole("dialog")).toHaveAccessibleName(
			"Add Category to July budget"
		);
		await interaction.keyboard("{Escape}");
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
	});

	it("deletes a cycle from its detail route", async () => {
		await renderDetail();
		const interaction = userEvent.setup();
		await interaction.click(screen.getByRole("button", { name: "Delete" }));
		await interaction.click(
			screen.getByRole("button", { name: "Delete Cycle" })
		);
		await waitFor(() =>
			expect(mocks.remove).toHaveBeenCalledWith({ id: cycleId })
		);
		expect(mocks.push).toHaveBeenCalledWith("/cycles");
	});

	it("handles a missing detail cycle with a route back to the list", async () => {
		mocks.queries.set(getFunctionName(api.cycles.get), null);
		await renderDetail();
		expect(
			screen.getByRole("heading", { name: "Cycle not found" })
		).toBeInTheDocument();
		expect(
			screen.getByRole("link", { name: "Back to Cycles" })
		).toHaveAttribute("href", "/cycles");
	});

	it.each([new Error("ConvexError: Cycle has expenses"), "offline"])(
		"handles detail deletion errors without navigating (%s)",
		async (error) => {
			mocks.remove.mockRejectedValue(error);
			await renderDetail();
			const interaction = userEvent.setup();
			await interaction.click(screen.getByRole("button", { name: "Delete" }));
			await interaction.click(
				screen.getByRole("button", { name: "Delete Cycle" })
			);
			await waitFor(() =>
				expect(mocks.error).toHaveBeenCalledWith(
					error instanceof Error
						? "Cycle has expenses"
						: "Failed to delete cycle"
				)
			);
			expect(mocks.push).not.toHaveBeenCalled();
		}
	);

	it("closes the add-category dialog only after the real form saves", async () => {
		await renderDetail("plan");
		const interaction = userEvent.setup();
		await interaction.click(
			screen.getByRole("button", { name: "Add Category" })
		);
		const dialog = screen.getByRole("dialog");
		await interaction.type(
			within(dialog).getByPlaceholderText("Category name"),
			"Travel"
		);
		await interaction.click(
			within(dialog).getByRole("button", { name: "Add Category" })
		);
		await waitFor(() =>
			expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
		);
		expect(mocks.createCategory).toHaveBeenCalledWith(
			expect.objectContaining({ cycleId, name: "Travel" })
		);
	});

	it("opens an existing category editor and closes it after saving", async () => {
		await renderDetail("plan");
		const food = screen
			.getByRole("heading", { name: "Food" })
			.closest('[data-slot="card"]');
		if (!(food instanceof HTMLElement)) {
			throw new Error("Category card missing");
		}
		const interaction = userEvent.setup();
		await interaction.click(
			within(food).getAllByRole("button", { name: "" })[0]
		);
		const dialog = screen.getByRole("dialog", { name: "Edit Category: Food" });
		await interaction.click(
			within(dialog).getByRole("button", { name: "Save Changes" })
		);
		await waitFor(() =>
			expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
		);
		expect(mocks.updateCategory).toHaveBeenCalledWith(
			expect.objectContaining({ id: foodId, name: "Food" })
		);
	});

	it("reports category deletion errors and keeps the plan visible", async () => {
		mocks.removeCategory.mockRejectedValue(new Error("offline"));
		await renderDetail("plan");
		const food = screen
			.getByRole("heading", { name: "Food" })
			.closest('[data-slot="card"]');
		if (!(food instanceof HTMLElement)) {
			throw new Error("Category card missing");
		}
		const interaction = userEvent.setup();
		await interaction.click(
			within(food).getAllByRole("button", { name: "" })[1]
		);
		await interaction.click(
			screen.getByRole("button", { name: "Delete Category" })
		);
		await waitFor(() =>
			expect(mocks.error).toHaveBeenCalledWith("Failed to delete category")
		);
		expect(
			screen.getByRole("heading", { name: "Category Planning" })
		).toBeInTheDocument();
	});

	it("waits for summary data before showing cycle contents", async () => {
		fixture(api.aggregations.getCycleSummary, undefined);
		await renderDetail();
		expect(
			screen.queryByRole("heading", { name: "July budget" })
		).not.toBeInTheDocument();
	});
});
