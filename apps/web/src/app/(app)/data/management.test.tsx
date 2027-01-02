// @vitest-environment jsdom
import {
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type FunctionReference, getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { beforeEach, describe, expect, it, vi } from "vitest";
import TagsPage from "./tags/page";
import TypesPage from "./types/page";

const state = vi.hoisted(() => ({
	create: vi.fn(),
	data: undefined as unknown,
	error: vi.fn(),
	remove: vi.fn(),
	success: vi.fn(),
	update: vi.fn(),
}));
vi.mock("convex/react", () => ({
	useMutation: (reference: FunctionReference<"mutation">) => {
		const name = getFunctionName(reference);
		if (name.endsWith("create") || name.endsWith("createType")) {
			return state.create;
		}
		if (name.endsWith("update") || name.endsWith("updateType")) {
			return state.update;
		}
		return state.remove;
	},
	useQuery: () => state.data,
}));
vi.mock("sonner", () => ({
	toast: { error: state.error, success: state.success },
}));

const resources = [
	{
		createButton: "Create tag",
		createError: "Failed to create tag",
		createSuccess: "Tag created successfully",
		deleteError: "Failed to delete tag",
		deleteWarning: '"Travel" is on 1 expense.',
		editError: "Failed to update tag",
		empty: "No tags found",
		heading: "Tags",
		idKey: "tagId",
		label: "tags",
		nameLabel: "Tag name",
		newButton: "New tag",
		noMatch: "No matching tags",
		Page: TagsPage,
		search: "Search tags...",
		suggestion: "Work",
	},
	{
		createButton: "Create type",
		createError: "Failed to create category type",
		createSuccess: "Category type created successfully",
		deleteError: "Failed to delete category type",
		deleteWarning: '"Travel" is used by 1 category.',
		editError: "Failed to update category type",
		empty: "No category types found",
		heading: "Category Types",
		idKey: "id",
		label: "types",
		nameLabel: "Type name",
		newButton: "New type",
		noMatch: "No matching types",
		Page: TypesPage,
		search: "Search types...",
		suggestion: "Savings",
	},
] as const;
const BADGE_TEXT = "[data-slot=badge], [data-slot=badge] > span";
const records = [
	{
		_id: "first",
		color: "#3b82f6",
		createdAt: Date.UTC(2026, 0, 1),
		name: "Travel",
		usageCount: 1,
	},
	{
		_id: "second",
		createdAt: Date.UTC(2026, 0, 2),
		name: "Unused",
		usageCount: 0,
	},
	{
		_id: "third",
		color: "invalid",
		createdAt: Date.UTC(2026, 0, 3),
		name: "Recurring",
		usageCount: 2,
	},
];

beforeEach(() => {
	state.data = records;
	vi.resetAllMocks();
	state.create.mockResolvedValue("created");
	state.update.mockResolvedValue(undefined);
	state.remove.mockResolvedValue(undefined);
});

for (const resource of resources) {
	describe(`${resource.label} management`, () => {
		it("distinguishes loading, empty collections, and no matching search results", async () => {
			state.data = undefined;
			const { rerender, container } = render(<resource.Page />);
			expect(
				screen.getByRole("heading", { name: resource.heading })
			).toBeVisible();
			expect(
				container.querySelector('[data-slot="skeleton"]')
			).toBeInTheDocument();
			state.data = [];
			rerender(<resource.Page />);
			expect(screen.getByText(resource.empty)).toBeVisible();
			state.data = records;
			rerender(<resource.Page />);
			await userEvent
				.setup()
				.type(screen.getByPlaceholderText(resource.search), "not present");
			expect(screen.getByText(resource.noMatch)).toBeVisible();
			await userEvent
				.setup()
				.click(screen.getByRole("button", { name: "Clear filters" }));
			expect(screen.getByText("Travel")).toBeVisible();
			expect(screen.getByPlaceholderText(resource.search)).toHaveValue("");
		});

		it("filters usage and case-insensitive search without changing overall totals", async () => {
			const user = userEvent.setup();
			render(<resource.Page />);
			await user.click(screen.getByRole("radio", { name: "In use 2" }));
			expect(
				within(screen.getByRole("table")).queryByText("Unused")
			).not.toBeInTheDocument();
			await user.type(screen.getByPlaceholderText(resource.search), " TRAVEL ");
			expect(
				within(screen.getByRole("table")).getByText("Travel")
			).toBeVisible();
			expect(
				within(screen.getByRole("table")).queryByText("Recurring")
			).not.toBeInTheDocument();
			await user.clear(screen.getByPlaceholderText(resource.search));
			await user.click(screen.getByRole("radio", { name: "Unused 1" }));
			expect(
				within(screen.getByRole("table")).getAllByRole("row")
			).toHaveLength(3);
			await user.click(screen.getByRole("radio", { name: "All 3" }));
			expect(
				within(screen.getByRole("table")).getByText("Unused", {
					selector: BADGE_TEXT,
				})
			).toBeVisible();
			await user.click(screen.getByRole("button", { name: "Usage" }));
			await user.click(
				screen.getByRole("menuitemradio", { name: "Most used" })
			);
			expect(screen.getAllByRole("row")[1]).toHaveTextContent("Recurring");
			expect(
				within(screen.getByRole("table")).getAllByRole("row")
			).toHaveLength(5);
		});

		it("requires a non-blank name, applies suggestions, and resets a dismissed creation form", async () => {
			const user = userEvent.setup();
			render(<resource.Page />);
			await user.click(
				screen.getByRole("button", { name: resource.newButton })
			);
			const dialog = screen.getByRole("dialog");
			const submit = within(dialog).getByRole("button", {
				name: resource.createButton,
			});
			expect(submit).toBeDisabled();
			fireEvent.submit(
				within(dialog).getByLabelText(resource.nameLabel).closest("form") ??
					dialog
			);
			expect(state.create).not.toHaveBeenCalled();
			await user.click(
				within(dialog).getByRole("button", {
					name: resource.suggestion,
				})
			);
			expect(within(dialog).getByLabelText(resource.nameLabel)).toHaveValue(
				resource.suggestion
			);
			await user.keyboard("{Escape}");
			await user.click(
				screen.getByRole("button", { name: resource.newButton })
			);
			expect(
				screen.getByLabelText(resource.nameLabel, { selector: "input" })
			).toHaveValue("");
		});

		it("creates a trimmed name with the selected color and closes the dialog only on success", async () => {
			const user = userEvent.setup();
			render(<resource.Page />);
			await user.click(
				screen.getByRole("button", { name: resource.newButton })
			);
			await user.type(
				screen.getByLabelText(resource.nameLabel, { selector: "input" }),
				"  New item  "
			);
			if (resource.label === "types") {
				await user.click(
					screen.getByRole("button", { name: "Select #10b981 color" })
				);
			}
			await user.click(
				screen.getByRole("button", { name: resource.createButton })
			);
			await waitFor(() =>
				expect(state.create).toHaveBeenCalledWith(
					resource.label === "tags"
						? { name: "New item" }
						: { color: "#10b981", name: "New item" }
				)
			);
			expect(state.success).toHaveBeenCalledWith(resource.createSuccess);
			expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		});

		it.each([
			new Error("ConvexError: Name already exists"),
			{ unexpected: true },
			// biome-ignore lint/suspicious/useErrorMessage: Verify the fallback for blank backend messages.
			new Error(" "),
		])(
			"keeps creation input available after backend failure %#",
			async (failure) => {
				state.create.mockRejectedValue(failure);
				const user = userEvent.setup();
				render(<resource.Page />);
				await user.click(
					screen.getByRole("button", { name: resource.newButton })
				);
				await user.type(
					screen.getByLabelText(resource.nameLabel, { selector: "input" }),
					"New item"
				);
				await user.click(
					screen.getByRole("button", { name: resource.createButton })
				);
				await waitFor(() =>
					expect(state.error).toHaveBeenCalledWith(
						failure instanceof Error && failure.message.trim()
							? "Name already exists"
							: resource.createError
					)
				);
				expect(
					screen.getByLabelText(resource.nameLabel, { selector: "input" })
				).toHaveValue("New item");
				expect(
					screen.getByRole("button", { name: resource.createButton })
				).toBeEnabled();
			}
		);

		it.each([false, true])(
			"edits an existing row and preserves input on failure=$0",
			async (failure) => {
				if (failure) {
					state.update.mockRejectedValue({ unexpected: true });
				}
				const user = userEvent.setup();
				render(<resource.Page />);
				const row = within(screen.getByRole("table"))
					.getByText("Unused", { selector: BADGE_TEXT })
					.closest("tr");
				if (!row) {
					throw new Error("Expected item row");
				}
				await user.click(row);
				const input = screen.getByLabelText(resource.nameLabel, {
					selector: "input",
				});
				await user.clear(input);
				expect(
					screen.getByRole("button", { name: "Save Changes" })
				).toBeDisabled();
				fireEvent.submit(input.closest("form") ?? input);
				expect(state.update).not.toHaveBeenCalled();
				await user.type(input, "  Renamed  ");
				if (resource.label === "types") {
					fireEvent.change(screen.getByLabelText("Color"), {
						target: { value: "#ef4444" },
					});
				}
				await user.click(screen.getByRole("button", { name: "Save Changes" }));
				await waitFor(() =>
					expect(state.update).toHaveBeenCalledWith(
						expect.objectContaining({
							[resource.idKey]: "second",
							name: "Renamed",
						})
					)
				);
				if (failure) {
					expect(state.error).toHaveBeenCalledWith(resource.editError);
					expect(input).toHaveValue("  Renamed  ");
					await user.keyboard("{Escape}");
				} else {
					expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
				}
			}
		);

		it.each([false, true])(
			"deletes the intended row and handles failure=$0",
			async (failure) => {
				if (failure) {
					state.remove.mockRejectedValue({ unexpected: true });
				}
				const user = userEvent.setup();
				render(<resource.Page />);
				const row = within(screen.getByRole("table"))
					.getByText("Travel")
					.closest("tr");
				if (!row) {
					throw new Error("Expected item row");
				}
				await user.click(row);
				const editor = screen.getByRole("dialog");
				await user.click(
					within(editor).getByRole("button", { name: "Delete" })
				);
				const dialog = screen.getByRole("alertdialog");
				expect(dialog).toHaveTextContent(resource.deleteWarning);
				expect(state.remove).not.toHaveBeenCalled();
				await user.click(
					within(dialog).getByRole("button", { name: "Delete" })
				);
				await waitFor(() =>
					expect(state.remove).toHaveBeenCalledWith({
						[resource.idKey]: "first",
					})
				);
				if (failure) {
					expect(state.error).toHaveBeenCalledWith(resource.deleteError);
					expect(screen.getByRole("dialog")).toBeVisible();
				} else {
					expect(state.success).toHaveBeenCalled();
					expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
				}
			}
		);
	});
}

describe("tag name conflicts", () => {
	it.each(["create", "edit"] as const)(
		"keeps the %s dialog and typed name on conflict and allows a retry",
		async (action) => {
			const creating = action === "create";
			const save = creating ? state.create : state.update;
			const error = new ConvexError("TAG_NAME_CONFLICT");
			error.message = `[CONVEX M(tags:${creating ? "create" : "update"})] Server Error\nUncaught ConvexError: TAG_NAME_CONFLICT\n  Called by client`;
			save.mockRejectedValueOnce(error);
			const user = userEvent.setup();
			render(<TagsPage />);
			if (creating) {
				await user.click(screen.getByRole("button", { name: "New tag" }));
			} else {
				const row = within(screen.getByRole("table"))
					.getByText("Unused", { selector: BADGE_TEXT })
					.closest("tr");
				if (!row) {
					throw new Error("Expected tag row");
				}
				await user.click(row);
			}
			const dialog = screen.getByRole("dialog", {
				name: creating ? "Create tag" : "Edit tag",
			});
			const input = within(dialog).getByLabelText("Tag name");
			const submit = within(dialog).getByRole("button", {
				name: creating ? "Create tag" : "Save Changes",
			});
			await user.clear(input);
			await user.type(input, "  Work  ");
			await user.click(submit);
			await waitFor(() =>
				expect(state.error).toHaveBeenCalledExactlyOnceWith(
					"A tag named “Work” already exists."
				)
			);
			expect(dialog).toBeVisible();
			expect(input).toHaveValue("  Work  ");
			expect(state.success).not.toHaveBeenCalled();

			await user.clear(input);
			await user.type(input, "Offsite");
			await user.click(submit);
			await waitFor(() => expect(dialog).not.toBeInTheDocument());
			expect(save).toHaveBeenCalledTimes(2);
			expect(save).toHaveBeenLastCalledWith(
				creating ? { name: "Offsite" } : { name: "Offsite", tagId: "second" }
			);
			expect(state.success).toHaveBeenCalledExactlyOnceWith(
				creating ? "Tag created successfully" : "Tag updated successfully"
			);
		}
	);

	it("closes the edit dialog after saving the unchanged name", async () => {
		const user = userEvent.setup();
		render(<TagsPage />);
		const row = within(screen.getByRole("table"))
			.getByText("Unused", { selector: BADGE_TEXT })
			.closest("tr");
		if (!row) {
			throw new Error("Expected tag row");
		}
		await user.click(row);
		await user.click(screen.getByRole("button", { name: "Save Changes" }));
		await waitFor(() =>
			expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
		);
		expect(state.update).toHaveBeenCalledExactlyOnceWith({
			name: "Unused",
			tagId: "second",
		});
		expect(state.success).toHaveBeenCalledExactlyOnceWith(
			"Tag updated successfully"
		);
	});
});

describe("tag expenses", () => {
	it("links a used tag to its expenses without opening the editor", async () => {
		const user = userEvent.setup();
		render(<TagsPage />);
		const link = screen.getByRole("link", { name: "1 expense" });
		expect(link).toHaveAttribute("href", "/expenses?tag=first");
		await user.click(link);
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		expect(
			screen.queryByRole("link", { name: "0 expenses" })
		).not.toBeInTheDocument();
	});
});
