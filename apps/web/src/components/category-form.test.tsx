// @vitest-environment jsdom

import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CategoryForm } from "./category-form";

const mocks = vi.hoisted(() => ({
	create: vi.fn(),
	createType: vi.fn(),
	error: vi.fn(),
	query: vi.fn(),
	success: vi.fn(),
	update: vi.fn(),
}));
vi.mock("convex/react", () => ({
	useMutation: (reference: Parameters<typeof getFunctionName>[0]) =>
		({
			"categories:create": mocks.create,
			"categories:createType": mocks.createType,
			"categories:update": mocks.update,
		})[getFunctionName(reference)],
	useQuery: (...args: unknown[]) => mocks.query(...args),
}));
vi.mock("sonner", () => ({
	toast: { error: mocks.error, success: mocks.success },
}));
vi.mock("@/hooks/use-currency", () => ({
	useCurrency: () => ({
		currency: "USD",
		format: (amount: number) => `$${amount.toFixed(2)}`,
	}),
}));

const cycleId = "cycle-march" as Id<"expense_cycles">;
const categoryId = "category-rent" as Id<"categories">;
const types = [
	{ _id: "type-needs", color: "#3b82f6", name: "Needs" },
	{ _id: "type-wants", name: "Wants" },
];
const previous = [
	{
		_id: "old-rent",
		categoryTypeId: "type-needs",
		icon: "🏠",
		name: "Rent",
		plannedAmount: 1200,
	},
	{ _id: "old-books", name: "Books", plannedAmount: 30 },
];
function pendingMutation() {
	let resolve: () => void = () => {
		throw new Error("Mutation has not started");
	};
	let reject: (reason: Error) => void = (_reason) => {
		throw new Error("Mutation has not started");
	};
	const promise = new Promise<void>((done, fail) => {
		resolve = done;
		reject = fail;
	});
	return { promise, reject, resolve };
}

const names = () => screen.getAllByPlaceholderText("Category name");
const amounts = () => screen.getAllByPlaceholderText("0.00");
const typeSelects = () =>
	screen
		.getAllByRole("combobox")
		.filter(
			(element) => element.getAttribute("aria-label") !== "Choose an icon"
		);

beforeEach(() => {
	vi.clearAllMocks();
	mocks.query.mockImplementation(
		(reference: Parameters<typeof getFunctionName>[0]) =>
			({
				"categories:list": [{ _id: categoryId, name: "Travel" }],
				"categories:listPreviousCycleUnused": previous,
				"categories:listTypes": types,
			})[getFunctionName(reference)]
	);
	mocks.create.mockResolvedValue({ _id: categoryId });
	mocks.update.mockResolvedValue(undefined);
	mocks.createType.mockResolvedValue({ _id: "type-custom" });
});
afterEach(() => {
	vi.restoreAllMocks();
});

describe("CategoryForm", () => {
	it.each([false, true])(
		"blocks native duplicate submissions until settlement and allows retry after rejection (editing=%s)",
		async (editing) => {
			vi.spyOn(console, "error").mockImplementation(() => undefined);
			const first = pendingMutation();
			const retry = pendingMutation();
			const mutation = editing ? mocks.update : mocks.create;
			mutation
				.mockReturnValueOnce(first.promise)
				.mockReturnValueOnce(retry.promise);
			const onSuccess = vi.fn();
			render(
				<CategoryForm
					categoryId={editing ? categoryId : undefined}
					cycleId={cycleId}
					defaultValues={{ name: "Books", plannedAmount: 25 }}
					onSuccess={onSuccess}
				/>
			);
			const button = screen.getByRole("button", {
				name: editing ? "Save Changes" : "Add Category",
			});
			const form = button.closest("form");
			if (!form) {
				throw new Error("Missing form");
			}
			// Native submits bypass disabled buttons and can arrive in the same render.
			await act(() => {
				fireEvent.submit(form);
				fireEvent.submit(form);
			});
			await waitFor(() => expect(mutation).toHaveBeenCalledTimes(1));
			await act(() => {
				fireEvent.submit(form);
			});
			expect(mutation).toHaveBeenCalledTimes(1);
			expect(onSuccess).not.toHaveBeenCalled();
			await act(() => first.reject(new Error("offline")));
			await waitFor(() =>
				expect(mocks.error).toHaveBeenCalledWith(
					editing ? "Failed to update category" : "Failed to add categories"
				)
			);
			expect(names()[0]).toHaveValue("Books");
			await act(() => {
				fireEvent.submit(form);
				fireEvent.submit(form);
			});
			await waitFor(() => expect(mutation).toHaveBeenCalledTimes(2));
			await act(() => {
				fireEvent.submit(form);
			});
			expect(mutation).toHaveBeenCalledTimes(2);
			expect(onSuccess).not.toHaveBeenCalled();
			await act(() => retry.resolve());
			await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
		}
	);

	it("names the category fields after their visible labels", () => {
		render(<CategoryForm cycleId={cycleId} />);
		expect(screen.getByRole("textbox", { name: "Name" })).toBe(names()[0]);
		expect(screen.getByRole("combobox", { name: "Type" })).toBeEnabled();
	});

	it("requires a named category and creates a typed budget with a real emoji selection", async () => {
		const user = userEvent.setup();
		const onSuccess = vi.fn();
		render(<CategoryForm cycleId={cycleId} onSuccess={onSuccess} />);
		expect(screen.getByRole("button", { name: "Add Category" })).toBeDisabled();
		await user.type(names()[0], "   ");
		expect(screen.getByRole("button", { name: "Add Category" })).toBeDisabled();
		await user.clear(names()[0]);
		await user.type(names()[0], "Groceries");
		fireEvent.change(amounts()[0], { target: { value: "125.50" } });
		expect(amounts()[0]).toHaveValue("125.50");
		fireEvent.change(amounts()[0], { target: { value: "125.555" } });
		expect(amounts()[0]).toHaveValue("125.50");
		fireEvent.change(amounts()[0], { target: { value: "-10" } });
		expect(amounts()[0]).toHaveValue("125.50");
		await user.click(typeSelects()[0]);
		await user.click(screen.getByRole("option", { name: "Needs" }));
		await user.click(screen.getByRole("combobox", { name: "Choose an icon" }));
		await user.type(screen.getByPlaceholderText("Search emojis..."), "salad");
		await user.click(screen.getByRole("button", { name: "🥗" }));
		await user.click(screen.getByRole("button", { name: "Add Category" }));
		await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
		expect(mocks.create).toHaveBeenCalledWith({
			categoryTypeId: "type-needs",
			cycleId,
			icon: "🥗",
			name: "Groceries",
			plannedAmount: 125.5,
		});
		expect(mocks.success).toHaveBeenCalledWith("Category added successfully");
		expect(names()[0]).toHaveValue("");
		expect(amounts()[0]).toHaveValue("");
	});

	it("fills an empty row from a previous cycle, suppresses duplicates, appends suggestions and removes rows", async () => {
		const user = userEvent.setup();
		render(<CategoryForm cycleId={cycleId} />);
		await user.click(screen.getByRole("button", { name: "🏠 Rent" }));
		expect(names()).toHaveLength(1);
		expect(names()[0]).toHaveValue("Rent");
		expect(amounts()[0]).toHaveValue("1200");
		expect(
			screen.queryByRole("button", { name: "🏠 Rent" })
		).not.toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "📦 Books" }));
		expect(names()).toHaveLength(2);
		expect(names()[1]).toHaveValue("Books");
		expect(screen.queryByText("From the last cycle")).not.toBeInTheDocument();
		await user.click(
			screen.getByRole("button", { name: "Add another category" })
		);
		expect(names()).toHaveLength(3);
		await user.click(
			screen.getByRole("button", { name: "Remove this category" })
		);
		expect(names()).toHaveLength(2);
		await user.click(screen.getByRole("button", { name: "Add Categories" }));
		await waitFor(() =>
			expect(mocks.success).toHaveBeenCalledWith(
				"Categories added successfully"
			)
		);
		expect(mocks.create).toHaveBeenCalledTimes(2);
		expect(mocks.create).toHaveBeenNthCalledWith(1, {
			categoryTypeId: "type-needs",
			cycleId,
			icon: "🏠",
			name: "Rent",
			plannedAmount: 1200,
		});
		expect(mocks.create).toHaveBeenNthCalledWith(2, {
			categoryTypeId: undefined,
			cycleId,
			icon: "📦",
			name: "Books",
			plannedAmount: 30,
		});
	});

	it("filters previous suggestions case-insensitively and appends rather than overwriting a budget-only row", async () => {
		const user = userEvent.setup();
		render(
			<CategoryForm cycleId={cycleId} defaultValues={{ name: "  rEnT  " }} />
		);
		expect(
			screen.queryByRole("button", { name: "🏠 Rent" })
		).not.toBeInTheDocument();
		await user.click(
			screen.getByRole("button", { name: "Add another category" })
		);
		fireEvent.change(amounts()[1], { target: { value: "20" } });
		await user.click(screen.getByRole("button", { name: "📦 Books" }));
		expect(names()).toHaveLength(3);
		expect(names()[1]).toHaveValue("");
		expect(amounts()[1]).toHaveValue("20");
		expect(names()[2]).toHaveValue("Books");
		expect(amounts()[2]).toHaveValue("30");
	});

	it("edits one category, uses historical spending and clears type and optional budget in the mutation", async () => {
		const user = userEvent.setup();
		const onSuccess = vi.fn();
		render(
			<CategoryForm
				categoryId={categoryId}
				cycleId={cycleId}
				defaultValues={{
					categoryTypeId: "type-needs",
					icon: "🏠",
					name: "Rent",
					plannedAmount: 1200,
				}}
				historicalSpent={{ amount: 1100, cycleName: "February" }}
				onSuccess={onSuccess}
			/>
		);
		expect(
			screen.queryByRole("button", { name: "Add another category" })
		).not.toBeInTheDocument();
		expect(screen.queryByText("From the last cycle")).not.toBeInTheDocument();
		await user.click(
			screen.getByRole("button", { name: "Use last cycle ($1100.00)" })
		);
		expect(amounts()[0]).toHaveValue("1100");
		await user.clear(amounts()[0]);
		await user.clear(names()[0]);
		await user.type(names()[0], "Housing");
		await user.click(typeSelects()[0]);
		await user.click(screen.getByRole("option", { name: "No type" }));
		await user.click(screen.getByRole("button", { name: "Save Changes" }));
		await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
		expect(mocks.update).toHaveBeenCalledWith({
			categoryTypeId: null,
			icon: "🏠",
			id: categoryId,
			name: "Housing",
			plannedAmount: null,
		});
		expect(mocks.create).not.toHaveBeenCalled();
		expect(mocks.success).toHaveBeenCalledWith("Category updated");
	});

	it("keeps the decimals of a typed planned amount", async () => {
		const user = userEvent.setup();
		render(<CategoryForm cycleId={cycleId} />);
		await user.type(names()[0], "Snacks");
		await user.type(amounts()[0], "9.05");
		expect(amounts()[0]).toHaveValue("9.05");
		await user.click(screen.getByRole("button", { name: "Add Category" }));
		await waitFor(() =>
			expect(mocks.create).toHaveBeenCalledWith(
				expect.objectContaining({ name: "Snacks", plannedAmount: 9.05 })
			)
		);
	});

	it("skips a blank category and saves the rest", async () => {
		const user = userEvent.setup();
		render(<CategoryForm cycleId={cycleId} />);
		await user.type(names()[0], " Snacks ");
		await user.click(
			screen.getByRole("button", { name: "Add another category" })
		);
		await user.click(screen.getByRole("button", { name: "Add Category" }));
		await waitFor(() => expect(mocks.create).toHaveBeenCalledOnce());
		expect(mocks.create).toHaveBeenCalledWith(
			expect.objectContaining({ name: "Snacks" })
		);
	});

	it("says which names are missing or already taken, until they change", async () => {
		const user = userEvent.setup();
		render(<CategoryForm cycleId={cycleId} />);
		const addRow = () =>
			user.click(screen.getByRole("button", { name: "Add another category" }));
		await user.type(names()[0], "travel");
		await addRow();
		await user.type(names()[1], "Snacks");
		await addRow();
		await user.type(names()[2], "snacks");
		await addRow();
		await user.type(amounts()[3], "20");
		await user.click(screen.getByRole("button", { name: "Add Categories" }));
		expect(names()[0]).toHaveAccessibleDescription(
			"This cycle already has travel."
		);
		expect(names()[1]).not.toHaveAccessibleDescription();
		expect(names()[2]).toHaveAccessibleDescription(
			"This cycle already has snacks."
		);
		expect(names()[3]).toHaveAccessibleDescription("Enter a name.");
		expect(mocks.create).not.toHaveBeenCalled();
		await user.type(names()[0], "s abroad");
		expect(names()[0]).not.toHaveAccessibleDescription();
	});

	it("keeps its fields, and what is typed, while the page around it updates", () => {
		const editor = () => (
			<CategoryForm
				categoryId={categoryId}
				cycleId={cycleId}
				defaultValues={{ icon: "🏠", name: "Rent" }}
			/>
		);
		const { rerender } = render(editor());
		const [field] = names();
		rerender(editor());
		expect(names()[0]).toBe(field);
		fireEvent.change(field, { target: { value: "Housing" } });
		rerender(editor());
		expect(names()[0]).toHaveValue("Housing");
	});

	it("lets a category keep a name that another one shares", async () => {
		const user = userEvent.setup();
		render(
			<CategoryForm
				categoryId={categoryId}
				cycleId={cycleId}
				defaultValues={{ icon: "✈️", name: "Travel" }}
			/>
		);
		await user.type(amounts()[0], "50");
		await user.click(screen.getByRole("button", { name: "Save Changes" }));
		await waitFor(() =>
			expect(mocks.update).toHaveBeenCalledWith({
				categoryTypeId: undefined,
				icon: "✈️",
				id: categoryId,
				name: "Travel",
				plannedAmount: 50,
			})
		);
	});

	it("disables saving while editing is pending and uses the selected uncolored type", async () => {
		const user = userEvent.setup();
		let finish: () => void = () => undefined;
		mocks.update.mockReturnValueOnce(
			new Promise<void>((resolve) => {
				finish = resolve;
			})
		);
		render(
			<CategoryForm
				categoryId={categoryId}
				cycleId={cycleId}
				defaultValues={{ name: "Books" }}
			/>
		);
		await user.click(typeSelects()[0]);
		await user.click(screen.getByRole("option", { name: "Wants" }));
		await user.click(screen.getByRole("button", { name: "Save Changes" }));
		expect(screen.getByRole("button", { name: "Saving..." })).toBeDisabled();
		expect(mocks.update).toHaveBeenCalledWith({
			categoryTypeId: "type-wants",
			icon: "📦",
			id: categoryId,
			name: "Books",
			plannedAmount: undefined,
		});
		finish();
		await waitFor(() =>
			expect(screen.getByRole("button", { name: "Save Changes" })).toBeEnabled()
		);
	});

	it.each([false, true])(
		"preserves values on failed saves and supports retry (editing=%s)",
		async (editing) => {
			const user = userEvent.setup();
			vi.spyOn(console, "error").mockImplementation(() => undefined);
			(editing ? mocks.update : mocks.create).mockRejectedValueOnce(
				new Error("offline")
			);
			const onSuccess = vi.fn();
			render(
				<CategoryForm
					categoryId={editing ? categoryId : undefined}
					cycleId={cycleId}
					defaultValues={{ name: "Books", plannedAmount: 25 }}
					onSuccess={onSuccess}
				/>
			);
			await user.click(
				screen.getByRole("button", {
					name: editing ? "Save Changes" : "Add Category",
				})
			);
			await waitFor(() =>
				expect(mocks.error).toHaveBeenCalledWith(
					editing ? "Failed to update category" : "Failed to add categories"
				)
			);
			expect(onSuccess).not.toHaveBeenCalled();
			expect(names()[0]).toHaveValue("Books");
			expect(amounts()[0]).toHaveValue("25");
			await user.click(
				screen.getByRole("button", {
					name: editing ? "Save Changes" : "Add Category",
				})
			);
			await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
		}
	);

	it("creates a type inside the selector and applies it to the category", async () => {
		const user = userEvent.setup();
		mocks.createType.mockImplementationOnce(() => {
			mocks.query.mockImplementation(
				(reference: Parameters<typeof getFunctionName>[0]) =>
					getFunctionName(reference) === "categories:listTypes"
						? [
								...types,
								{ _id: "type-custom", color: "#3b82f6", name: "Travel" },
							]
						: previous
			);
			return Promise.resolve({ _id: "type-custom" });
		});
		render(<CategoryForm cycleId={cycleId} />);
		await user.type(names()[0], "Flights");
		await user.click(typeSelects()[0]);
		await user.click(screen.getByRole("button", { name: "New type" }));
		expect(
			screen.getByRole("dialog", { name: "Add category type" })
		).toBeVisible();
		await user.type(screen.getByLabelText("Type name"), "Travel");
		await user.click(screen.getByRole("button", { name: "Add category type" }));
		await waitFor(() =>
			expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
		);
		await user.keyboard("{Escape}");
		await user.click(typeSelects()[0]);
		await user.click(screen.getByRole("option", { name: "Travel" }));
		await user.click(screen.getByRole("button", { name: "Add Category" }));
		await waitFor(() =>
			expect(mocks.create).toHaveBeenCalledWith({
				categoryTypeId: "type-custom",
				cycleId,
				icon: "📦",
				name: "Flights",
				plannedAmount: undefined,
			})
		);
	});

	it("shows adding state while a create is pending and supports queries that are still loading", async () => {
		const user = userEvent.setup();
		mocks.query.mockReturnValue(undefined);
		let finish: () => void = () => undefined;
		mocks.create.mockReturnValueOnce(
			new Promise<void>((resolve) => {
				finish = resolve;
			})
		);
		render(<CategoryForm cycleId={cycleId} />);
		expect(screen.queryByText("From the last cycle")).not.toBeInTheDocument();
		await user.type(names()[0], "Travel");
		await user.click(screen.getByRole("button", { name: "Add Category" }));
		expect(screen.getByRole("button", { name: "Adding..." })).toBeDisabled();
		finish();
		await waitFor(() =>
			expect(mocks.success).toHaveBeenCalledWith("Category added successfully")
		);
	});
});
