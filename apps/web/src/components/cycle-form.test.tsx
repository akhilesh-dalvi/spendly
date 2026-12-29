// @vitest-environment jsdom

import { api } from "@spendly/backend/convex/_generated/api";
import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
	type FunctionReference,
	type FunctionReturnType,
	getFunctionName,
} from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	Dialog,
	DialogContent,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/dialog";
import { CycleForm } from "./cycle-form";

const JULY_31_LABEL = /July 31st, 2026/;
const AUGUST_5_LABEL = /August 5th, 2026/;
const AUGUST_20_LABEL = /August 20th, 2026/;
const JUNE_20_LABEL = /June 20th, 2026/;
const JULY_5_LABEL = /July 5th, 2026/;
const JULY_18_LABEL = /July 18th, 2026/;

const mocks = vi.hoisted(() => ({
	categoriesByCycle: new Map<string, unknown>(),
	create: vi.fn(),
	error: vi.fn(),
	queries: new Map<string, unknown>(),
	query: vi.fn(),
	success: vi.fn(),
	update: vi.fn(),
}));
vi.mock("convex/react", async () => {
	const { getFunctionName: name } = await import("convex/server");
	return {
		useMutation: (ref: FunctionReference<"mutation">) =>
			name(ref) === name(api.cycles.create) ? mocks.create : mocks.update,
		useQueries: (
			queries: Record<
				string,
				{ args: unknown; query: FunctionReference<"query"> }
			>
		) =>
			Object.fromEntries(
				Object.entries(queries).map(([key, { args, query }]) => {
					mocks.query(name(query), args);
					return [key, mocks.queries.get(name(query))];
				})
			),
		useQuery: (ref: FunctionReference<"query">, args?: unknown) => {
			mocks.query(name(ref), args);
			if (
				name(ref) === name(api.categories.list) &&
				typeof args === "object" &&
				args !== null &&
				"cycleId" in args &&
				typeof args.cycleId === "string" &&
				mocks.categoriesByCycle.has(args.cycleId)
			) {
				return mocks.categoriesByCycle.get(args.cycleId);
			}
			return args === "skip" ? undefined : mocks.queries.get(name(ref));
		},
	};
});
vi.mock("sonner", () => ({
	toast: { error: mocks.error, success: mocks.success },
}));
vi.mock("@/hooks/use-currency", () => ({
	useCurrency: () => ({
		currency: "USD",
		format: (amount: number) => `$${amount.toFixed(2)}`,
	}),
}));
function fixture<T extends FunctionReference<"query">>(
	ref: T,
	value: FunctionReturnType<T> | undefined
) {
	mocks.queries.set(getFunctionName(ref), value);
}
const userId = "user" as Id<"users">;
const sourceId = "previous" as Id<"expense_cycles">;
const foodId = "food" as Id<"categories">;
const rentId = "rent" as Id<"categories">;
const source: FunctionReturnType<typeof api.cycles.list>[number] = {
	_creationTime: 0,
	_id: sourceId,
	createdAt: 0,
	endDate: "2026-07-01",
	name: "June budget",
	startDate: "2026-06-01",
	userId,
};
const categories: FunctionReturnType<typeof api.categories.list> = [
	{
		_creationTime: 0,
		_id: foodId,
		createdAt: 0,
		cycleId: sourceId,
		name: "Food",
		order: 0,
		plannedAmount: 300,
		typeColor: undefined,
		typeName: "Needs",
		userId,
	},
	{
		_creationTime: 0,
		_id: rentId,
		createdAt: 0,
		cycleId: sourceId,
		name: "Rent",
		order: 1,
		typeColor: undefined,
		typeName: undefined,
		userId,
	},
];
const NO_IMPACT = {
	joining: { amount: 0, count: 0 },
	leaving: { amount: 0, count: 0, losingCategory: 0 },
};
beforeEach(() => {
	vi.clearAllMocks();
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date(2026, 6, 10, 12));
	mocks.queries.clear();
	mocks.categoriesByCycle.clear();
	mocks.create.mockReset().mockResolvedValue({ _id: "new-cycle" });
	mocks.update.mockReset().mockResolvedValue(null);
	fixture(api.cycles.list, [source]);
	fixture(api.categories.list, categories);
	fixture(api.cycles.previewDates, NO_IMPACT);
});
afterEach(() => vi.useRealTimers());
const showCategories = () => screen.getByRole("button", { name: "Change" });
async function copyPrevious() {
	const interaction = userEvent.setup();
	await interaction.click(screen.getByRole("combobox"));
	await interaction.click(
		screen.getByRole("option", { name: "Copy from June budget" })
	);
	await interaction.click(showCategories());
	await screen.findByRole("checkbox", { name: "Food" });
	return interaction;
}

describe("CycleForm", () => {
	it("creates a cycle with the current month's defaults and returns the new ID", async () => {
		const onSuccess = vi.fn();
		render(<CycleForm onSuccess={onSuccess} />);
		expect(screen.getByLabelText("Cycle name")).toHaveValue("July 2026");
		expect(
			screen.getByRole("button", { name: "Jul 01, 2026 - Jul 31, 2026" })
		).toBeInTheDocument();
		expect(screen.getByText("31 days")).toBeVisible();
		expect(screen.getByRole("combobox")).toHaveTextContent(
			"Copy from June budget"
		);
		expect(screen.getByText("2 categories, $300.00 planned")).toBeVisible();
		// The list stays out of the way until it is asked for.
		expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
		await userEvent
			.setup()
			.click(screen.getByRole("button", { name: "Create Cycle" }));
		await waitFor(() =>
			expect(mocks.create).toHaveBeenCalledWith({
				categoryPlannedOverrides: [
					{ id: foodId, plannedAmount: 300 },
					{ id: rentId, plannedAmount: undefined },
				],
				copyCategoryIds: [foodId, rentId],
				copyFromCycleId: sourceId,
				endDate: "2026-08-01",
				includePlannedAmounts: true,
				name: "July 2026",
				startDate: "2026-07-01",
			})
		);
		expect(mocks.success).toHaveBeenCalledWith("Cycle created successfully");
		expect(onSuccess).toHaveBeenCalledWith("new-cycle");
	});

	it("starts from the cycle before the new one, not from a later one", () => {
		const cycleAt = (id: string, startDate: string, endDate: string) => ({
			...source,
			_id: id as Id<"expense_cycles">,
			endDate,
			name: id,
			startDate,
		});
		fixture(api.cycles.list, [
			cycleAt("Far later", "2099-01-01", "2099-02-01"),
			source,
			cycleAt("Older", "2026-05-01", "2026-06-01"),
		]);
		render(<CycleForm />);
		expect(screen.getByRole("combobox")).toHaveTextContent(
			"Copy from June budget"
		);
	});

	it("groups the cycles to copy by period, leaving out empty groups", async () => {
		fixture(api.cycles.list, [
			{
				...source,
				_id: "august" as Id<"expense_cycles">,
				endDate: "2026-09-01",
				name: "August budget",
				startDate: "2026-08-01",
			},
			{
				...source,
				_id: "july" as Id<"expense_cycles">,
				endDate: "2026-08-01",
				name: "July budget",
				startDate: "2026-07-01",
			},
			source,
		]);
		const view = render(<CycleForm />);
		const interaction = userEvent.setup();
		await interaction.click(screen.getByRole("combobox"));
		const listed = () =>
			screen.getAllByRole("group").map((group) => [
				group.getAttribute("aria-labelledby") &&
					document.getElementById(group.getAttribute("aria-labelledby") ?? "")
						?.textContent,
				...within(group)
					.getAllByRole("option")
					.map((option) => option.textContent),
			]);
		expect(listed()).toEqual([
			["Current", "Copy from July budget"],
			["Past", "Copy from June budget"],
			["Upcoming", "Copy from August budget"],
		]);
		await interaction.keyboard("{Escape}");
		fixture(api.cycles.list, [source]);
		view.rerender(<CycleForm />);
		await interaction.click(screen.getByRole("combobox"));
		expect(listed()).toEqual([["Past", "Copy from June budget"]]);
	});

	it("counts what is chosen while the list is open", async () => {
		render(<CycleForm />);
		const interaction = await copyPrevious();
		await interaction.click(screen.getByRole("checkbox", { name: "Rent" }));
		expect(
			screen.getByText("1 of 2 categories, $300.00 planned")
		).toBeVisible();
		const [food] = screen.getAllByPlaceholderText("No budget");
		await interaction.clear(food);
		await interaction.type(food, "450");
		expect(
			screen.getByText("1 of 2 categories, $450.00 planned")
		).toBeVisible();
	});

	it("validates a missing name without sending a mutation", async () => {
		render(<CycleForm />);
		const interaction = userEvent.setup();
		await interaction.clear(screen.getByLabelText("Cycle name"));
		await interaction.tab();
		await interaction.click(
			screen.getByRole("button", { name: "Create Cycle" })
		);
		expect(screen.getByLabelText("Cycle name")).toHaveValue("");
		expect(mocks.create).not.toHaveBeenCalled();
	});

	it("changes a date range using the real calendar and suggests the start month's name", async () => {
		render(<CycleForm />);
		const interaction = userEvent.setup();
		await interaction.clear(screen.getByLabelText("Cycle name"));
		await interaction.type(screen.getByLabelText("Cycle name"), "My budget");
		await interaction.click(
			screen.getByRole("button", { name: "Jul 01, 2026 - Jul 31, 2026" })
		);
		await interaction.click(
			screen.getAllByRole("button", { name: JULY_31_LABEL })[0]
		);
		await interaction.click(
			screen.getAllByRole("button", { name: JULY_31_LABEL })[0]
		);
		await interaction.click(
			screen.getByRole("button", { name: AUGUST_5_LABEL })
		);
		await interaction.click(
			screen.getByRole("button", { name: AUGUST_20_LABEL })
		);
		await interaction.keyboard("{Escape}");
		expect(screen.getByLabelText("Cycle name")).toHaveValue("August 2026");
		await interaction.click(
			screen.getByRole("button", { name: "Create Cycle" })
		);
		await waitFor(() =>
			expect(mocks.create).toHaveBeenCalledWith(
				expect.objectContaining({
					endDate: "2026-08-21",
					name: "August 2026",
					startDate: "2026-08-05",
				})
			)
		);
	});

	it("copies selected categories with editable planned overrides", async () => {
		const onSuccess = vi.fn();
		render(<CycleForm onSuccess={onSuccess} />);
		const interaction = await copyPrevious();
		expect(mocks.query).toHaveBeenCalledWith(
			getFunctionName(api.categories.list),
			{ cycleId: sourceId }
		);
		expect(
			screen.getByRole("checkbox", { name: "All categories" })
		).toBeChecked();
		const [food, rent] = screen.getAllByPlaceholderText("No budget");
		expect(food).toHaveValue("300");
		expect(rent).toHaveValue("");
		await interaction.clear(food);
		await interaction.type(food, "450");
		await interaction.click(screen.getByRole("checkbox", { name: "Rent" }));
		expect(rent).toBeDisabled();
		await interaction.click(
			screen.getByRole("button", { name: "Create Cycle" })
		);
		await waitFor(() =>
			expect(mocks.create).toHaveBeenCalledWith(
				expect.objectContaining({
					categoryPlannedOverrides: [{ id: foodId, plannedAmount: 450 }],
					copyCategoryIds: [foodId],
					copyFromCycleId: sourceId,
					includePlannedAmounts: true,
				})
			)
		);
		expect(onSuccess).toHaveBeenCalledWith("new-cycle");
	});

	it("toggles select-all and individual categories and can copy without categories", async () => {
		render(<CycleForm />);
		const interaction = await copyPrevious();
		await interaction.click(
			screen.getByRole("checkbox", { name: "All categories" })
		);
		expect(screen.getByRole("checkbox", { name: "Food" })).not.toBeChecked();
		expect(screen.getByRole("checkbox", { name: "Rent" })).not.toBeChecked();
		await interaction.click(screen.getByRole("checkbox", { name: "Food" }));
		expect(screen.getByRole("checkbox", { name: "Food" })).toBeChecked();
		await interaction.click(
			screen.getByRole("checkbox", { name: "All categories" })
		);
		expect(screen.getByRole("checkbox", { name: "Rent" })).toBeChecked();
		await interaction.click(
			screen.getByRole("checkbox", { name: "All categories" })
		);
		await interaction.click(
			screen.getByRole("button", { name: "Create Cycle" })
		);
		await waitFor(() =>
			expect(mocks.create).toHaveBeenCalledWith(
				expect.objectContaining({
					categoryPlannedOverrides: undefined,
					copyCategoryIds: [],
					copyFromCycleId: sourceId,
				})
			)
		);
	});

	it("clears and restores prefills immediately without changing category selection", async () => {
		render(<CycleForm />);
		const interaction = await copyPrevious();
		await interaction.click(
			screen.getByRole("checkbox", { name: "Copy budgets" })
		);
		expect(screen.getAllByPlaceholderText("No budget")[0]).toHaveValue("");
		await interaction.click(
			screen.getByRole("checkbox", { name: "Copy budgets" })
		);
		expect(screen.getAllByPlaceholderText("No budget")[0]).toHaveValue("300");
		await interaction.click(
			screen.getByRole("checkbox", { name: "Copy budgets" })
		);
		await interaction.click(screen.getByRole("checkbox", { name: "Rent" }));
		await interaction.click(
			screen.getByRole("button", { name: "Create Cycle" })
		);
		await waitFor(() =>
			expect(mocks.create).toHaveBeenCalledWith(
				expect.objectContaining({
					categoryPlannedOverrides: [{ id: foodId, plannedAmount: undefined }],
					includePlannedAmounts: false,
				})
			)
		);
	});

	it.each(["all", "individual"] as const)(
		"keeps the source visible when deselecting every category via %s",
		async (mode) => {
			render(<CycleForm />);
			const interaction = await copyPrevious();
			expect(screen.getByText("2 categories, $300.00 planned")).toBeVisible();
			if (mode === "all") {
				await interaction.click(
					screen.getByRole("checkbox", { name: "All categories" })
				);
			} else {
				await interaction.click(screen.getByRole("checkbox", { name: "Food" }));
				await interaction.click(screen.getByRole("checkbox", { name: "Rent" }));
			}
			expect(screen.getByRole("combobox")).toHaveTextContent("June budget");
			expect(screen.getByText("No categories will be copied.")).toHaveAttribute(
				"aria-live",
				"polite"
			);
			for (const input of screen.getAllByPlaceholderText("No budget")) {
				expect(input).toBeDisabled();
			}
			await interaction.click(
				screen.getByRole("button", { name: "Create Cycle" })
			);
			await waitFor(() =>
				expect(mocks.create).toHaveBeenCalledWith(
					expect.objectContaining({
						categoryPlannedOverrides: undefined,
						copyCategoryIds: [],
						copyFromCycleId: sourceId,
					})
				)
			);
		}
	);

	it("does not reselect categories after refresh, including new categories and temporary loading", async () => {
		const view = render(<CycleForm />);
		const interaction = await copyPrevious();
		await interaction.click(
			screen.getByRole("checkbox", { name: "All categories" })
		);
		fixture(api.categories.list, undefined);
		view.rerender(<CycleForm />);
		expect(screen.getByRole("button", { name: "Create Cycle" })).toBeDisabled();
		fixture(api.categories.list, [
			...categories.map((category) => ({ ...category })),
			{
				...categories[0],
				_id: "new" as Id<"categories">,
				name: "New category",
			},
		]);
		view.rerender(<CycleForm />);
		expect(
			await screen.findByText("No categories will be copied.")
		).toBeVisible();
		await interaction.click(showCategories());
		expect(
			screen.getByRole("checkbox", { name: "New category" })
		).not.toBeChecked();
		await interaction.click(
			screen.getByRole("button", { name: "Create Cycle" })
		);
		await waitFor(() =>
			expect(mocks.create).toHaveBeenCalledWith(
				expect.objectContaining({ copyCategoryIds: [] })
			)
		);
	});

	it("preserves a partial selection and custom plan on refresh, pruning removed categories", async () => {
		const view = render(<CycleForm />);
		const interaction = await copyPrevious();
		await interaction.click(screen.getByRole("checkbox", { name: "Rent" }));
		const [food] = screen.getAllByPlaceholderText("No budget");
		await interaction.clear(food);
		await interaction.type(food, "0");
		fixture(
			api.categories.list,
			categories.map((category) => ({ ...category, plannedAmount: 999 }))
		);
		view.rerender(<CycleForm />);
		expect(screen.getByRole("checkbox", { name: "Rent" })).not.toBeChecked();
		expect(food).toHaveValue("0");
		await interaction.click(
			screen.getByRole("button", { name: "Create Cycle" })
		);
		await waitFor(() =>
			expect(mocks.create).toHaveBeenCalledWith(
				expect.objectContaining({
					categoryPlannedOverrides: [{ id: foodId, plannedAmount: 0 }],
					copyCategoryIds: [foodId],
				})
			)
		);
		fixture(api.categories.list, [categories[1]]);
		view.rerender(<CycleForm />);
		expect(screen.getByText("No categories will be copied.")).toBeVisible();
	});

	it("preserves a cleared plan on refresh and prefills a newly selected category", async () => {
		const view = render(<CycleForm />);
		const interaction = await copyPrevious();
		const [food] = screen.getAllByPlaceholderText("No budget");
		await interaction.clear(food);
		const newId = "new-food" as Id<"categories">;
		fixture(api.categories.list, [
			...categories.map((category) => ({ ...category, plannedAmount: 999 })),
			{ ...categories[0], _id: newId, name: "New food", plannedAmount: 25 },
		]);
		view.rerender(<CycleForm />);
		expect(food).toHaveValue("");
		expect(
			screen.getByRole("checkbox", { name: "New food" })
		).not.toBeChecked();
		await interaction.click(screen.getByRole("checkbox", { name: "New food" }));
		expect(screen.getAllByPlaceholderText("No budget")[2]).toHaveValue("25");
		await interaction.click(
			screen.getByRole("button", { name: "Create Cycle" })
		);
		await waitFor(() =>
			expect(mocks.create).toHaveBeenCalledWith(
				expect.objectContaining({
					categoryPlannedOverrides: [
						{ id: foodId, plannedAmount: undefined },
						{ id: rentId, plannedAmount: undefined },
						{ id: newId, plannedAmount: 25 },
					],
				})
			)
		);
	});

	it("waits for late source categories before selecting all, even on native submit", async () => {
		fixture(api.categories.list, undefined);
		const view = render(<CycleForm />);
		const interaction = userEvent.setup();
		await interaction.click(screen.getByRole("combobox"));
		await interaction.click(
			screen.getByRole("option", { name: "Copy from June budget" })
		);
		const submit = screen.getByRole("button", { name: "Create Cycle" });
		expect(submit).toBeDisabled();
		expect(screen.getByText("Loading categories…")).toBeVisible();
		const form = submit.closest("form");
		if (!form) {
			throw new Error("Missing cycle form");
		}
		await act(async () => fireEvent.submit(form));
		expect(mocks.create).not.toHaveBeenCalled();
		fixture(api.categories.list, categories);
		view.rerender(<CycleForm />);
		await interaction.click(showCategories());
		expect(screen.getByRole("checkbox", { name: "Food" })).toBeChecked();
		expect(screen.getByRole("checkbox", { name: "Rent" })).toBeChecked();
		await interaction.click(submit);
		await waitFor(() =>
			expect(mocks.create).toHaveBeenCalledWith(
				expect.objectContaining({ copyCategoryIds: [foodId, rentId] })
			)
		);
	});

	it("initializes each newly chosen source without carrying a zero selection across sources", async () => {
		const otherId = "other" as Id<"expense_cycles">;
		fixture(api.cycles.list, [
			source,
			{ ...source, _id: otherId, name: "Other source" },
		]);
		mocks.categoriesByCycle.set(otherId, undefined);
		const view = render(<CycleForm />);
		const interaction = await copyPrevious();
		await interaction.click(
			screen.getByRole("checkbox", { name: "All categories" })
		);
		await interaction.click(screen.getByRole("combobox"));
		await interaction.click(
			screen.getByRole("option", { name: "Copy from Other source" })
		);
		expect(screen.getByRole("button", { name: "Create Cycle" })).toBeDisabled();
		mocks.categoriesByCycle.set(otherId, [
			{
				...categories[0],
				_id: "other-food" as Id<"categories">,
				cycleId: otherId,
				name: "Other food",
				plannedAmount: 0,
			},
		]);
		view.rerender(<CycleForm />);
		await interaction.click(showCategories());
		expect(
			await screen.findByRole("checkbox", { name: "Other food" })
		).toBeChecked();
		expect(screen.getByPlaceholderText("No budget")).toHaveValue("0");
		await interaction.click(screen.getByRole("combobox"));
		await interaction.click(
			screen.getByRole("option", { name: "Start without categories" })
		);
		await copyPrevious();
		expect(screen.getByRole("checkbox", { name: "Food" })).toBeChecked();
		expect(screen.getByRole("checkbox", { name: "Rent" })).toBeChecked();
	});

	it("submits an explicit empty selection for an empty source, even after categories arrive", async () => {
		fixture(api.categories.list, []);
		const view = render(<CycleForm />);
		const interaction = userEvent.setup();
		await interaction.click(screen.getByRole("combobox"));
		await interaction.click(
			screen.getByRole("option", { name: "Copy from June budget" })
		);
		fixture(api.categories.list, categories);
		view.rerender(<CycleForm />);
		expect(screen.getByText("No categories will be copied.")).toBeVisible();
		await interaction.click(
			screen.getByRole("button", { name: "Create Cycle" })
		);
		await waitFor(() =>
			expect(mocks.create).toHaveBeenCalledWith(
				expect.objectContaining({
					copyCategoryIds: [],
					copyFromCycleId: sourceId,
				})
			)
		);
	});

	it("retains copy-none on a failed save and retry", async () => {
		mocks.create.mockRejectedValueOnce(new Error("Offline"));
		render(<CycleForm />);
		const interaction = await copyPrevious();
		await interaction.click(
			screen.getByRole("checkbox", { name: "All categories" })
		);
		await interaction.click(
			screen.getByRole("button", { name: "Create Cycle" })
		);
		await waitFor(() =>
			expect(mocks.error).toHaveBeenCalledWith(
				"Couldn't save the cycle. Try again."
			)
		);
		await interaction.click(
			screen.getByRole("button", { name: "Create Cycle" })
		);
		await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(2));
		for (const [payload] of mocks.create.mock.calls) {
			expect(payload).toMatchObject({
				copyCategoryIds: [],
				copyFromCycleId: sourceId,
			});
		}
	});

	it.each(["Escape", "Close"] as const)(
		"dismisses a copy-none dialog via %s without saving",
		async (dismiss) => {
			render(
				<Dialog>
					<DialogTrigger>New Cycle</DialogTrigger>
					<DialogContent aria-describedby={undefined}>
						<DialogTitle>Create Cycle</DialogTitle>
						<CycleForm />
					</DialogContent>
				</Dialog>
			);
			const interaction = userEvent.setup();
			await interaction.click(
				screen.getByRole("button", { name: "New Cycle" })
			);
			await copyPrevious();
			await interaction.click(
				screen.getByRole("checkbox", { name: "All categories" })
			);
			if (dismiss === "Escape") {
				await interaction.keyboard("{Escape}");
			} else {
				await interaction.click(screen.getByRole("button", { name: "Close" }));
			}
			expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
			expect(mocks.create).not.toHaveBeenCalled();
			expect(mocks.update).not.toHaveBeenCalled();
			await interaction.click(
				screen.getByRole("button", { name: "New Cycle" })
			);
			expect(screen.getByRole("combobox")).toHaveTextContent(
				"Copy from June budget"
			);
			await copyPrevious();
			expect(screen.getByRole("checkbox", { name: "Food" })).toBeChecked();
		}
	);

	it("discards a zero-selection draft on unmount without mutations", async () => {
		const view = render(<CycleForm />);
		const interaction = await copyPrevious();
		await interaction.click(
			screen.getByRole("checkbox", { name: "All categories" })
		);
		view.unmount();
		expect(mocks.create).not.toHaveBeenCalled();
		expect(mocks.update).not.toHaveBeenCalled();
		render(<CycleForm />);
		await copyPrevious();
		expect(screen.getByRole("checkbox", { name: "Food" })).toBeChecked();
	});

	it("handles an empty source cycle and switching back to no-copy", async () => {
		fixture(api.categories.list, []);
		render(<CycleForm />);
		const interaction = userEvent.setup();
		await interaction.click(screen.getByRole("combobox"));
		await interaction.click(
			screen.getByRole("option", { name: "Copy from June budget" })
		);
		expect(
			screen.getByText("This cycle has no categories to copy.")
		).toBeInTheDocument();
		await interaction.click(screen.getByRole("combobox"));
		await interaction.click(
			screen.getByRole("option", { name: "Start without categories" })
		);
		expect(
			screen.queryByText("This cycle has no categories to copy.")
		).not.toBeInTheDocument();
		await interaction.click(
			screen.getByRole("button", { name: "Create Cycle" })
		);
		await waitFor(() =>
			expect(mocks.create).toHaveBeenCalledWith(
				expect.objectContaining({ copyFromCycleId: undefined })
			)
		);
	});

	it.each([undefined, []])(
		"does not offer copy controls before any previous cycles are available (%s)",
		(cycles) => {
			fixture(api.cycles.list, cycles);
			render(<CycleForm />);
			expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
			expect(
				screen.getByRole("button", { name: "Create Cycle" })
			).toBeEnabled();
		}
	);

	it("edits the existing cycle and preserves its custom name while changing dates", async () => {
		const onSuccess = vi.fn();
		render(
			<CycleForm
				cycleId={sourceId}
				defaultValues={{
					endDate: "2026-06-21",
					name: "Pay period",
					startDate: "2026-06-01",
				}}
				onSuccess={onSuccess}
			/>
		);
		expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
		const interaction = userEvent.setup();
		await interaction.click(
			screen.getByRole("button", { name: "Jun 01, 2026 - Jun 20, 2026" })
		);
		await interaction.click(
			screen.getByRole("button", { name: JUNE_20_LABEL })
		);
		await interaction.click(
			screen.getByRole("button", { name: JUNE_20_LABEL })
		);
		await interaction.click(screen.getByRole("button", { name: JULY_5_LABEL }));
		await interaction.click(
			screen.getByRole("button", { name: JULY_18_LABEL })
		);
		await interaction.keyboard("{Escape}");
		expect(screen.getByLabelText("Cycle name")).toHaveValue("Pay period");
		await interaction.click(
			screen.getByRole("button", { name: "Save Changes" })
		);
		await waitFor(() =>
			expect(mocks.update).toHaveBeenCalledWith({
				endDate: "2026-07-19",
				id: sourceId,
				name: "Pay period",
				startDate: "2026-07-05",
			})
		);
		expect(mocks.create).not.toHaveBeenCalled();
		expect(mocks.success).toHaveBeenCalledWith("Cycle updated successfully");
		expect(onSuccess).toHaveBeenCalledWith(sourceId);
	});

	it("suggests the next free month once cycles load", async () => {
		const july = {
			...source,
			_id: "july" as Id<"expense_cycles">,
			endDate: "2026-08-01",
			name: "July budget",
			startDate: "2026-07-01",
		};
		fixture(api.cycles.list, undefined);
		const view = render(<CycleForm />);
		fixture(api.cycles.list, [july, source]);
		view.rerender(<CycleForm />);
		expect(
			screen.getByRole("button", { name: "Aug 01, 2026 - Aug 31, 2026" })
		).toBeVisible();
		expect(screen.getByLabelText("Cycle name")).toHaveValue("August 2026");
		await userEvent
			.setup()
			.click(screen.getByRole("button", { name: "Create Cycle" }));
		await waitFor(() =>
			expect(mocks.create).toHaveBeenCalledWith(
				expect.objectContaining({
					endDate: "2026-09-01",
					name: "August 2026",
					startDate: "2026-08-01",
				})
			)
		);
	});

	it("names the cycle that picked dates overlap and will not save them", () => {
		render(
			<CycleForm
				cycleId={"july" as Id<"expense_cycles">}
				defaultValues={{
					endDate: "2026-08-01",
					name: "July",
					startDate: "2026-06-30",
				}}
			/>
		);
		expect(screen.getByRole("alert")).toHaveTextContent(
			"These dates overlap June budget (Jun 1 – Jun 30, 2026). Choose other dates."
		);
		expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
	});

	it("does not call the cycle it just saved an overlap", async () => {
		const view = render(<CycleForm />);
		mocks.create.mockImplementation(() => {
			fixture(api.cycles.list, [
				source,
				{
					...source,
					_id: "new-cycle" as Id<"expense_cycles">,
					endDate: "2026-08-01",
					startDate: "2026-07-01",
				},
			]);
			return Promise.resolve({ _id: "new-cycle" });
		});
		await userEvent
			.setup()
			.click(screen.getByRole("button", { name: "Create Cycle" }));
		await waitFor(() => expect(mocks.success).toHaveBeenCalled());
		view.rerender(<CycleForm />);
		expect(screen.queryByRole("alert")).not.toBeInTheDocument();
		expect(
			screen.getByRole("button", { name: "Jul 01, 2026 - Jul 31, 2026" })
		).toBeVisible();
	});

	it("says which earlier expenses a new cycle will add", () => {
		fixture(api.cycles.previewDates, {
			...NO_IMPACT,
			joining: { amount: 23_500, count: 2 },
		});
		const view = render(<CycleForm />);
		expect(
			screen.getByText(
				"2 expenses ($23500.00) without a cycle fall in these dates and will be added."
			)
		).toBeVisible();
		expect(mocks.query).toHaveBeenCalledWith(
			getFunctionName(api.cycles.previewDates),
			{ endDate: "2026-08-01", startDate: "2026-07-01" }
		);
		fixture(api.cycles.previewDates, NO_IMPACT);
		view.rerender(<CycleForm />);
		expect(screen.queryByText("will be added", { exact: false })).toBeNull();
	});

	/** Shortens June to end on the 20th. */
	const shortenJune = async () => {
		const interaction = userEvent.setup();
		await interaction.click(
			screen.getByRole("button", { name: "Jun 01, 2026 - Jun 30, 2026" })
		);
		await interaction.click(
			screen.getByRole("button", { name: JUNE_20_LABEL })
		);
		await interaction.keyboard("{Escape}");
		return interaction;
	};
	const june = (
		<CycleForm
			cycleId={sourceId}
			defaultValues={{
				endDate: "2026-07-01",
				name: "June",
				startDate: "2026-06-01",
			}}
		/>
	);

	it.each([
		{
			leaving: { amount: 2000, count: 1, losingCategory: 1 },
			text: "It will leave this cycle and become Uncategorized.",
			title: "1 expense ($2000.00) is outside the new dates",
		},
		{
			leaving: { amount: 2100, count: 3, losingCategory: 2 },
			text: "They will leave this cycle, and 2 of them will become Uncategorized.",
			title: "3 expenses ($2100.00) are outside the new dates",
		},
		{
			leaving: { amount: 50, count: 2, losingCategory: 0 },
			text: "They will leave this cycle.",
			title: "2 expenses ($50.00) are outside the new dates",
		},
	])("asks before moving out: $title", async ({ leaving, text, title }) => {
		fixture(api.cycles.previewDates, { ...NO_IMPACT, leaving });
		render(june);
		const interaction = await shortenJune();
		const save = screen.getByRole("button", { name: "Save Changes" });
		await interaction.click(save);
		const dialog = await screen.findByRole("alertdialog", { name: title });
		expect(dialog).toHaveTextContent(text);
		await interaction.click(screen.getByRole("button", { name: "Cancel" }));
		expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
		expect(mocks.update).not.toHaveBeenCalled();

		await interaction.click(save);
		await interaction.click(
			await screen.findByRole("button", { name: "Save and move out" })
		);
		await waitFor(() =>
			expect(mocks.update).toHaveBeenCalledExactlyOnceWith({
				endDate: "2026-06-21",
				id: sourceId,
				moveOutExpenses: true,
				name: "June",
				startDate: "2026-06-01",
			})
		);
	});

	it("saves shorter dates straight away when no expense is outside them", async () => {
		render(june);
		const interaction = await shortenJune();
		await interaction.click(
			screen.getByRole("button", { name: "Save Changes" })
		);
		await waitFor(() =>
			expect(mocks.update).toHaveBeenCalledExactlyOnceWith({
				endDate: "2026-06-21",
				id: sourceId,
				name: "June",
				startDate: "2026-06-01",
			})
		);
		expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
	});

	it("still works when expenses cannot be checked", async () => {
		mocks.queries.set(
			getFunctionName(api.cycles.previewDates),
			new Error("Could not find public function for 'cycles:previewDates'.")
		);
		const view = render(<CycleForm />);
		expect(screen.getByRole("button", { name: "Create Cycle" })).toBeEnabled();
		view.unmount();

		render(june);
		const interaction = await shortenJune();
		await interaction.click(
			screen.getByRole("button", { name: "Save Changes" })
		);
		// Without consent, expenses outside the dates stay in the cycle.
		await waitFor(() =>
			expect(mocks.update).toHaveBeenCalledExactlyOnceWith({
				endDate: "2026-06-21",
				id: sourceId,
				name: "June",
				startDate: "2026-06-01",
			})
		);
	});

	it("waits for the check on new dates before they can be saved", async () => {
		fixture(api.cycles.previewDates, undefined);
		render(june);
		expect(screen.getByRole("button", { name: "Save Changes" })).toBeEnabled();
		await shortenJune();
		expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
	});

	it("shows the last day of a saved cycle and saves the same dates back", async () => {
		render(
			<CycleForm
				cycleId={sourceId}
				defaultValues={{
					endDate: "2026-07-01",
					name: "June",
					startDate: "2026-06-01",
				}}
			/>
		);
		expect(
			screen.getByRole("button", { name: "Jun 01, 2026 - Jun 30, 2026" })
		).toBeVisible();
		await userEvent
			.setup()
			.click(screen.getByRole("button", { name: "Save Changes" }));
		await waitFor(() =>
			expect(mocks.update).toHaveBeenCalledWith({
				endDate: "2026-07-01",
				id: sourceId,
				name: "June",
				startDate: "2026-06-01",
			})
		);
	});

	it.each([
		[
			new Error("[CONVEX M(cycles:create)] Uncaught CYCLE_OVERLAP at x.ts:1"),
			"These dates overlap another cycle. Choose other dates.",
		],
		["offline", "Couldn't save the cycle. Try again."],
	])(
		"explains save errors plainly and retains the draft (%s)",
		async (error, message) => {
			mocks.create.mockRejectedValue(error);
			const onSuccess = vi.fn();
			render(<CycleForm onSuccess={onSuccess} />);
			await userEvent
				.setup()
				.click(screen.getByRole("button", { name: "Create Cycle" }));
			await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(message));
			expect(onSuccess).not.toHaveBeenCalled();
			expect(screen.getByLabelText("Cycle name")).toHaveValue("July 2026");
		}
	);

	it("does not navigate when creation returns no saved document", async () => {
		mocks.create.mockResolvedValue(null);
		const onSuccess = vi.fn();
		render(<CycleForm onSuccess={onSuccess} />);
		await userEvent
			.setup()
			.click(screen.getByRole("button", { name: "Create Cycle" }));
		await waitFor(() =>
			expect(mocks.success).toHaveBeenCalledWith("Cycle created successfully")
		);
		expect(onSuccess).not.toHaveBeenCalled();
	});

	it("allows retry after creation fails", async () => {
		mocks.create
			.mockRejectedValueOnce(new Error("ConvexError: Overlapping cycles"))
			.mockResolvedValueOnce({ _id: "retried-cycle" });
		const onSuccess = vi.fn();
		render(<CycleForm onSuccess={onSuccess} />);
		const interaction = userEvent.setup();
		const submit = screen.getByRole("button", { name: "Create Cycle" });
		await interaction.click(submit);
		await waitFor(() =>
			expect(mocks.error).toHaveBeenCalledWith(
				"Couldn't save the cycle. Try again."
			)
		);
		expect(onSuccess).not.toHaveBeenCalled();
		await interaction.click(submit);
		await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(2));
		expect(onSuccess).toHaveBeenCalledExactlyOnceWith("retried-cycle");
	});

	it("guards against a second update until the first settles", async () => {
		let resolve: (value: unknown) => void = () => {
			throw new Error("Mutation has not started");
		};
		mocks.update.mockImplementation(
			() =>
				new Promise((done) => {
					resolve = done;
				})
		);
		const onSuccess = vi.fn();
		render(<CycleForm cycleId={sourceId} onSuccess={onSuccess} />);
		const interaction = userEvent.setup();
		const submit = screen.getByRole("button", { name: "Save Changes" });
		await interaction.click(submit);
		await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
		expect(submit).toBeDisabled();
		const formElement = submit.closest("form");
		if (!formElement) {
			throw new Error("Cycle form was not rendered");
		}
		// Native submits must be protected even when they bypass the disabled button.
		await act(async () => fireEvent.submit(formElement));
		expect(mocks.update).toHaveBeenCalledOnce();
		expect(onSuccess).not.toHaveBeenCalled();
		await act(async () => resolve(null));
		expect(onSuccess).toHaveBeenCalledExactlyOnceWith(sourceId);
	});

	it("guards against a second submit until creation settles", async () => {
		let resolve: (value: unknown) => void = () => {
			throw new Error("Mutation has not started");
		};
		mocks.create.mockImplementation(
			() =>
				new Promise((done) => {
					resolve = done;
				})
		);
		const onSuccess = vi.fn();
		render(<CycleForm onSuccess={onSuccess} />);
		const interaction = userEvent.setup();
		const submit = screen.getByRole("button", { name: "Create Cycle" });
		await interaction.click(submit);
		await waitFor(() => expect(mocks.create).toHaveBeenCalledOnce());
		expect(submit).toBeDisabled();
		const formElement = submit.closest("form");
		if (!formElement) {
			throw new Error("Cycle form was not rendered");
		}
		// A programmatic submit can bypass disabled UI and must not start another save.
		await act(async () => fireEvent.submit(formElement));
		expect(mocks.create).toHaveBeenCalledOnce();
		await act(async () => resolve({ _id: "new-cycle" }));
		expect(onSuccess).toHaveBeenCalledWith("new-cycle");
	});
});
