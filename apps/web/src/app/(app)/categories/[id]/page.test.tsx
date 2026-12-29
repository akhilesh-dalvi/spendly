// @vitest-environment jsdom

import { api } from "@spendly/backend/convex/_generated/api";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getFunctionName } from "convex/server";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CategoryDetailPage from "./page";

const mocks = vi.hoisted(() => ({
	error: vi.fn(),
	push: vi.fn(),
	query: vi.fn(),
	remove: vi.fn(),
	success: vi.fn(),
	update: vi.fn(),
}));
vi.mock("convex/react", () => ({
	useMutation: (reference: Parameters<typeof getFunctionName>[0]) =>
		({
			"categories:remove": mocks.remove,
			"categories:update": mocks.update,
		})[getFunctionName(reference)],
	useQuery: (...args: unknown[]) => mocks.query(...args),
}));
vi.mock("@clerk/nextjs", () => ({
	useAuth: () => ({ isLoaded: true, isSignedIn: true }),
}));
vi.mock("next/navigation", () => ({
	usePathname: () => `/categories/${categoryId}`,
	useRouter: () => ({ push: mocks.push }),
	useSearchParams: () => new URLSearchParams(),
}));
vi.mock("sonner", () => ({
	toast: { error: mocks.error, success: mocks.success },
}));
// Forms have dedicated tests; inspect the public defaults and close callbacks here.
vi.mock("@/components/category-form", () => ({
	CategoryForm: ({ onSuccess, ...props }: { onSuccess: () => void }) => (
		<div>
			<output data-testid="category-defaults">{JSON.stringify(props)}</output>
			<button onClick={onSuccess} type="button">
				Finish category edit
			</button>
		</div>
	),
}));
vi.mock("@/components/expense-form", () => ({
	ExpenseForm: ({ onSuccess, ...props }: { onSuccess: () => void }) => (
		<div>
			<output data-testid="expense-defaults">{JSON.stringify(props)}</output>
			<button onClick={onSuccess} type="button">
				Finish expense
			</button>
		</div>
	),
}));
const categoryId = "category-rent";
const cycleId = "cycle-march";
const category = {
	_id: categoryId,
	categoryTypeId: "type-needs",
	cycleId,
	icon: "🏠",
	isHidden: false,
	name: "Rent",
	plannedAmount: 100,
};
const expenses = [
	{ _id: "expense-coffee", amount: 25, date: "2026-03-02", spentOn: "Coffee" },
	{ _id: "expense-rent", amount: 50, date: "2026-03-01", spentOn: null },
];
const cycles = [
	{
		_id: "cycle-april",
		endDate: "2026-05-01",
		name: "April",
		startDate: "2026-04-01",
	},
	{
		_id: cycleId,
		endDate: "2026-04-01",
		name: "March",
		startDate: "2026-03-01",
	},
	{
		_id: "cycle-february",
		endDate: "2026-03-01",
		name: "February",
		startDate: "2026-02-01",
	},
];
const fixtures = new Map<string, unknown>();
const chooseAction = async (
	user: ReturnType<typeof userEvent.setup>,
	name: string
) => {
	await user.click(screen.getByRole("button", { name: "More actions" }));
	await user.click(screen.getByRole("menuitem", { name }));
};
const page = (params: Promise<{ id: string }>) => (
	<NuqsTestingAdapter hasMemory>
		<Suspense fallback={<p>Waiting for route</p>}>
			<CategoryDetailPage params={params} />
		</Suspense>
	</NuqsTestingAdapter>
);
const renderPage = async () => {
	const params = Promise.resolve({ id: categoryId });
	let view!: ReturnType<typeof render>;
	await act(async () => {
		view = render(page(params));
		await params;
	});
	await screen.findByRole("heading", { level: 1, name: "Rent" });
	return { ...view, refresh: () => view.rerender(page(params)) };
};

afterEach(() => vi.useRealTimers());
beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date(2026, 2, 27, 12));
	vi.clearAllMocks();
	fixtures.clear();
	fixtures.set(getFunctionName(api.categories.get), category);
	fixtures.set(getFunctionName(api.categories.listTypes), [
		{ _id: "type-needs", color: "#123456", name: "Needs" },
	]);
	fixtures.set(getFunctionName(api.aggregations.getHistoricalCategoryStats), {
		cycleName: "February",
		stats: { Rent: 60 },
	});
	fixtures.set(getFunctionName(api.expenses.list), expenses);
	fixtures.set(getFunctionName(api.cycles.list), cycles);
	fixtures.set(getFunctionName(api.tags.list), []);
	fixtures.set(getFunctionName(api.accounts.list), [
		{ _id: "cash", accountTypeName: "Cash", name: "Pocket" },
	]);
	fixtures.set(getFunctionName(api.users.get), { currency: "USD" });
	mocks.query.mockImplementation(
		(reference: Parameters<typeof getFunctionName>[0], args: unknown) =>
			args === "skip" ? undefined : fixtures.get(getFunctionName(reference))
	);
	mocks.remove.mockResolvedValue({ affectedExpenses: 0 });
	mocks.update.mockResolvedValue(undefined);
});

describe("category detail and transaction columns", () => {
	it("waits for category and expenses and renders the not-found back link", async () => {
		fixtures.set(getFunctionName(api.categories.get), undefined);
		const params = Promise.resolve({ id: categoryId });
		let view!: ReturnType<typeof render>;
		await act(async () => {
			view = render(page(params));
			await params;
		});
		const { rerender } = view;
		await waitFor(() =>
			expect(mocks.query).toHaveBeenCalledWith(
				api.aggregations.getHistoricalCategoryStats,
				"skip"
			)
		);
		expect(
			screen.queryByRole("heading", { name: "Rent" })
		).not.toBeInTheDocument();
		fixtures.set(getFunctionName(api.categories.get), category);
		fixtures.set(getFunctionName(api.expenses.list), undefined);
		rerender(page(params));
		expect(
			screen.queryByRole("heading", { name: "Rent" })
		).not.toBeInTheDocument();
		fixtures.set(getFunctionName(api.expenses.list), []);
		fixtures.set(getFunctionName(api.categories.get), null);
		rerender(page(params));
		expect(
			screen.getByRole("heading", { name: "Category not found" })
		).toBeVisible();
		expect(
			screen.getByRole("link", { name: "Back to Cycles" })
		).toHaveAttribute("href", "/cycles");
	});

	it("shows owned query filters, aggregate budget, description fallback and real table sorting and filtering", async () => {
		const user = userEvent.setup();
		await renderPage();
		expect(mocks.query).toHaveBeenCalledWith(api.categories.get, {
			id: categoryId,
		});
		expect(mocks.query).toHaveBeenCalledWith(api.expenses.list, { categoryId });
		expect(mocks.query).toHaveBeenCalledWith(
			api.aggregations.getHistoricalCategoryStats,
			{ currentCycleId: cycleId }
		);
		expect(screen.getByRole("link", { name: "Back to March" })).toHaveAttribute(
			"href",
			`/cycles/${cycleId}`
		);
		expect(screen.getByRole("link", { name: "March" })).toHaveAttribute(
			"href",
			`/cycles/${cycleId}`
		);
		expect(screen.getByText("Needs")).toBeVisible();
		expect(
			within(screen.getByRole("banner")).getByText("$75.00")
		).toBeVisible();
		expect(screen.getByText("75% of $100.00 planned")).toBeVisible();
		expect(screen.getByText("$25.00 left")).toBeVisible();
		const rows = () =>
			within(screen.getByRole("table")).getAllByRole("row").slice(1);
		// Calendar days must not shift with the viewer's timezone.
		expect(rows()[1]).toHaveTextContent("Mar 1, 2026");
		expect(rows()[2]).toHaveTextContent("2 expenses$75.00");
		const sortBy = async (column: string, order: string) => {
			await user.click(screen.getByRole("button", { name: column }));
			await user.click(screen.getByRole("menuitemradio", { name: order }));
		};
		await sortBy("Date", "Oldest first");
		expect(rows()[0]).toHaveTextContent("$50.00");
		await sortBy("Date", "Newest first");
		expect(rows()[0]).toHaveTextContent("Coffee");
		await sortBy("Amount", "Highest amount");
		expect(rows()[0]).toHaveTextContent("$50.00");
		await user.type(
			screen.getByPlaceholderText("Search expenses..."),
			" Coffee "
		);
		expect(rows()).toHaveLength(2);
		expect(rows()[0]).toHaveTextContent("Coffee");
		await user.clear(screen.getByPlaceholderText("Search expenses..."));
		await user.type(
			screen.getByPlaceholderText("Search expenses..."),
			"nonexistent"
		);
		expect(screen.getByText("No results.")).toBeVisible();
	});

	it.each([
		{ left: "$60.00 left", spent: 40, used: 40 },
		{ left: "$0.00 left", spent: 100, used: 100 },
		{ left: "$25.00 over", spent: 125, used: 125 },
	])(
		"shows $spent spent of a 100 budget as $left",
		async ({ left, spent, used }) => {
			fixtures.set(getFunctionName(api.expenses.list), [
				{ ...expenses[0], amount: spent },
			]);
			await renderPage();
			expect(screen.getByText(left)).toBeVisible();
			expect(screen.getByText(`${used}% of $100.00 planned`)).toBeVisible();
			const bar = screen.getByRole("progressbar", { name: "Budget used" });
			expect(bar).toHaveAttribute("aria-valuenow", `${Math.min(used, 100)}`);
			// The same bar as a cycle's, whatever the type and however much is spent.
			expect(bar).not.toHaveAttribute("style");
		}
	);

	it.each([undefined, 0])(
		"does not call money spent without a budget (%s) remaining",
		async (plannedAmount) => {
			fixtures.set(getFunctionName(api.categories.get), {
				...category,
				plannedAmount,
			});
			await renderPage();
			expect(screen.getByText("No budget planned")).toBeVisible();
			// The days go on, but there is no amount to spread over them.
			expect(screen.getByText("5 days left")).toBeVisible();
			expect(screen.queryByRole("progressbar")).toBeNull();
		}
	);

	it.each([
		{ count: 499, isLimited: false },
		{ count: 500, isLimited: true },
	])(
		"warns that amounts may be incomplete with $count loaded expenses: $isLimited",
		async ({ count, isLimited }) => {
			fixtures.set(
				getFunctionName(api.expenses.list),
				Array.from({ length: count }, (_, index) => ({
					...expenses[0],
					_id: `expense-${index}`,
				}))
			);
			await renderPage();
			const notice = screen.queryByText("Showing up to 500", { exact: false });
			expect(Boolean(notice)).toBe(isLimited);
			expect(screen.getByText(`${count} expenses`)).toBeVisible();
		}
	);

	it("handles absent plans, type, cycle and historical record, and adds an expense to an empty category", async () => {
		const user = userEvent.setup();
		fixtures.set(getFunctionName(api.categories.get), {
			...category,
			categoryTypeId: undefined,
			icon: undefined,
			plannedAmount: undefined,
		});
		fixtures.set(getFunctionName(api.categories.listTypes), []);
		fixtures.set(getFunctionName(api.cycles.list), []);
		fixtures.set(
			getFunctionName(api.aggregations.getHistoricalCategoryStats),
			null
		);
		fixtures.set(getFunctionName(api.expenses.list), []);
		await renderPage();
		expect(screen.getByText("📦")).toBeVisible();
		expect(screen.getByText("No budget planned")).toBeVisible();
		expect(screen.queryByText("Needs")).not.toBeInTheDocument();
		expect(screen.getByText("No expenses yet")).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Add expense" }));
		expect(
			screen.getByRole("dialog", { name: "Add Expense to Rent" })
		).toBeVisible();
		expect(
			JSON.parse(screen.getByTestId("expense-defaults").textContent ?? "{}")
		).toEqual({ defaultValues: { categoryId } });
		await user.click(screen.getByRole("button", { name: "Finish expense" }));
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
	});

	it("passes category defaults and historical spend to edit, and closes both dialog actions on success", async () => {
		const user = userEvent.setup();
		await renderPage();
		await chooseAction(user, "Edit category");
		expect(
			JSON.parse(screen.getByTestId("category-defaults").textContent ?? "{}")
		).toEqual({
			categoryId,
			cycleId,
			defaultValues: {
				categoryTypeId: "type-needs",
				icon: "🏠",
				name: "Rent",
				plannedAmount: 100,
			},
			historicalSpent: { amount: 60, cycleName: "February" },
		});
		await user.click(
			screen.getByRole("button", { name: "Finish category edit" })
		);
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "Add expense" }));
		expect(
			screen.getByRole("dialog", { name: "Add Expense to Rent" })
		).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Finish expense" }));
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
	});

	it("omits null defaults and unmatched historical spending while editing an untyped category", async () => {
		const user = userEvent.setup();
		fixtures.set(getFunctionName(api.categories.get), {
			...category,
			categoryTypeId: null,
			icon: null,
			plannedAmount: null,
		});
		fixtures.set(getFunctionName(api.aggregations.getHistoricalCategoryStats), {
			cycleName: "February",
			stats: { Food: 20 },
		});
		await renderPage();
		await chooseAction(user, "Edit category");
		expect(
			JSON.parse(screen.getByTestId("category-defaults").textContent ?? "{}")
		).toEqual({ categoryId, cycleId, defaultValues: { name: "Rent" } });
	});

	it.each([false, true])(
		"toggles dashboard visibility from hidden=%s and surfaces mutation failure",
		async (isHidden) => {
			const user = userEvent.setup();
			fixtures.set(getFunctionName(api.categories.get), {
				...category,
				isHidden,
			});
			await renderPage();
			expect(screen.queryByText("Hidden from dashboard") !== null).toBe(
				isHidden
			);
			const action = isHidden ? "Show on dashboard" : "Hide from dashboard";
			await chooseAction(user, action);
			expect(mocks.update).toHaveBeenCalledWith({
				id: categoryId,
				isHidden: !isHidden,
			});
			await waitFor(() =>
				expect(mocks.success).toHaveBeenCalledWith(
					isHidden
						? "Category now visible on dashboard"
						: "Category hidden from dashboard"
				)
			);
			mocks.update.mockRejectedValueOnce(new Error("offline"));
			await chooseAction(user, action);
			await waitFor(() =>
				expect(mocks.error).toHaveBeenCalledWith("Failed to update visibility")
			);
			expect(mocks.push).not.toHaveBeenCalled();
		}
	);

	it.each([0, 2])(
		"requires confirmation and redirects after deletion with %s affected expenses",
		async (affectedExpenses) => {
			const user = userEvent.setup();
			mocks.remove.mockResolvedValueOnce({ affectedExpenses });
			await renderPage();
			await chooseAction(user, "Delete");
			expect(screen.getByRole("alertdialog")).toHaveTextContent(
				"Its expenses are kept and become Uncategorized."
			);
			await user.click(screen.getByRole("button", { name: "Cancel" }));
			expect(mocks.remove).not.toHaveBeenCalled();
			await chooseAction(user, "Delete");
			await user.click(screen.getByRole("button", { name: "Delete category" }));
			await waitFor(() =>
				expect(mocks.push).toHaveBeenCalledWith(`/cycles/${cycleId}`)
			);
			expect(mocks.remove).toHaveBeenCalledWith({ categoryId });
			expect(mocks.success).toHaveBeenCalledWith(
				affectedExpenses
					? "Category deleted. 2 expenses moved to Uncategorized."
					: "Category deleted"
			);
			expect(
				screen.queryByRole("heading", { name: "Rent" })
			).not.toBeInTheDocument();
			expect(mocks.query).toHaveBeenCalledWith(api.categories.get, "skip");
			expect(mocks.query).toHaveBeenCalledWith(api.expenses.list, "skip");
		}
	);

	it("recovers from deletion failure without leaving the page, and omits the expense warning for an empty category", async () => {
		const user = userEvent.setup();
		mocks.remove.mockRejectedValueOnce(new Error("offline"));
		fixtures.set(getFunctionName(api.expenses.list), []);
		await renderPage();
		await chooseAction(user, "Delete");
		expect(screen.getByRole("alertdialog")).not.toHaveTextContent(
			"Uncategorized"
		);
		await user.click(screen.getByRole("button", { name: "Delete category" }));
		await waitFor(() =>
			expect(mocks.error).toHaveBeenCalledWith("Failed to delete category")
		);
		expect(screen.getByRole("heading", { name: "Rent" })).toBeVisible();
		expect(mocks.push).not.toHaveBeenCalled();
		await chooseAction(user, "Hide from dashboard");
		expect(mocks.update).toHaveBeenCalledWith({
			id: categoryId,
			isHidden: true,
		});
	});

	it("compares with the cycle before and says how long what is left has to last", async () => {
		await renderPage();
		expect(screen.getByText("$60.00 last cycle")).toBeVisible();
		expect(screen.getByText("5 days left · $5.00 a day")).toBeVisible();
	});

	it("shows only the plan until an upcoming cycle has expenses", async () => {
		vi.setSystemTime(new Date(2026, 1, 10, 12));
		fixtures.set(getFunctionName(api.expenses.list), []);
		await renderPage();
		const header = within(screen.getByRole("banner"));
		expect(header.getByText("Planned")).toBeVisible();
		expect(header.getByText("$100.00")).toBeVisible();
		expect(header.getByText("$60.00 last cycle")).toBeVisible();
		expect(screen.queryByRole("progressbar")).toBeNull();
	});

	it("leads to the same category in the cycles around it, where there is one", async () => {
		mocks.query.mockImplementation(
			(reference: Parameters<typeof getFunctionName>[0], args: unknown) => {
				const name = getFunctionName(reference);
				if (name !== getFunctionName(api.categories.list)) {
					return args === "skip" ? undefined : fixtures.get(name);
				}
				return JSON.stringify(args).includes("cycle-february")
					? [{ _id: "rent-february", name: "rent " }]
					: [{ _id: "food-april", name: "Food" }];
			}
		);
		await renderPage();
		expect(
			screen.getByRole("link", { name: "Previous cycle: rent in February" })
		).toHaveAttribute("href", "/categories/rent-february");
		expect(screen.getByRole("button", { name: "Next cycle" })).toBeDisabled();
	});

	it.each([
		{ expected: undefined, now: new Date(2026, 2, 27), when: "current" },
		{ expected: cycleId, now: new Date(2026, 5, 1), when: "past" },
		{ expected: cycleId, now: new Date(2026, 0, 1), when: "upcoming" },
	])(
		"tells the expense form about the cycle only when it is $when",
		async ({ expected, now }) => {
			vi.setSystemTime(now);
			await renderPage();
			await userEvent
				.setup()
				.click(screen.getByRole("button", { name: "Add expense" }));
			expect(
				JSON.parse(screen.getByTestId("expense-defaults").textContent ?? "{}")
			).toEqual({ cycleId: expected, defaultValues: { categoryId } });
		}
	);

	it("filters by date, account and tag, but not by what the category settles", async () => {
		const user = userEvent.setup();
		await renderPage();
		expect(screen.queryByRole("combobox", { name: "Cycle" })).toBeNull();
		expect(screen.queryByRole("combobox", { name: "Category" })).toBeNull();
		await user.click(screen.getByRole("combobox", { name: "Account" }));
		await user.click(screen.getByRole("option", { name: "Pocket · Cash" }));
		expect(mocks.query).toHaveBeenCalledWith(api.expenses.list, {
			accountId: "cash",
			categoryId,
		});
	});

	it("opens a transaction in the expense editor", async () => {
		const user = userEvent.setup();
		await renderPage();
		await user.click(screen.getByText("Coffee"));
		expect(mocks.push).toHaveBeenCalledExactlyOnceWith(
			"/expenses/expense-coffee"
		);
		await user.click(
			screen.getByRole("button", { name: "Edit $50.00 on Mar 1, 2026" })
		);
		expect(mocks.push).toHaveBeenLastCalledWith("/expenses/expense-rent");
	});
});
