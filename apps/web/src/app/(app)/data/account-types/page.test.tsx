// @vitest-environment jsdom

import type { Doc, Id } from "@spendly/backend/convex/_generated/dataModel";
import {
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AccountTypesPage from "./page";

const mocks = vi.hoisted(() => ({
	archive: vi.fn(),
	create: vi.fn(),
	error: vi.fn(),
	query: vi.fn(),
	remove: vi.fn(),
	seed: vi.fn(),
	success: vi.fn(),
	update: vi.fn(),
}));
vi.mock("convex/react", () => ({
	useMutation: (reference: Parameters<typeof getFunctionName>[0]) =>
		({
			"accountTypes:archive": mocks.archive,
			"accountTypes:create": mocks.create,
			"accountTypes:remove": mocks.remove,
			"accountTypes:seedDefaults": mocks.seed,
			"accountTypes:update": mocks.update,
		})[getFunctionName(reference)],
	useQueries: (queries: Record<string, { args: unknown; query: unknown }>) =>
		Object.fromEntries(
			Object.entries(queries).map(([key, { args, query }]) => [
				key,
				mocks.query(query, args),
			])
		),
	useQuery: (...args: unknown[]) => mocks.query(...args),
}));
vi.mock("sonner", () => ({
	toast: { error: mocks.error, success: mocks.success },
}));

const bank: Doc<"account_types"> = {
	_creationTime: 1,
	_id: "type-bank" as Id<"account_types">,
	balanceNature: "asset",
	color: "#14B8A6",
	createdAt: 1,
	icon: "landmark",
	isArchived: false,
	name: "Bank",
	normalizedName: "bank",
	order: 0,
	userId: "user-1" as Id<"users">,
};
const debt: Doc<"account_types"> = {
	...bank,
	_id: "type-debt" as Id<"account_types">,
	balanceNature: "liability",
	color: undefined,
	icon: undefined,
	isArchived: true,
	name: "Debt",
};
const unused: Doc<"account_types"> = {
	...bank,
	_id: "type-unused" as Id<"account_types">,
	name: "Travel",
};
const LIABILITY_DESCRIPTION = /Negative balances represent money owed/;
const EDIT_BUTTON = /^Edit /;
const USAGE_DESCRIPTION = /This type is assigned to/;
const queryValues = (
	types: Doc<"account_types">[] | undefined,
	usage:
		| { accountCount: number; canDelete: boolean; hasMoreAccounts?: boolean }
		| undefined = { accountCount: 0, canDelete: true }
) => {
	mocks.query.mockImplementation(
		(reference: Parameters<typeof getFunctionName>[0]) =>
			getFunctionName(reference) === "accountTypes:list" ? types : usage
	);
};
const openEditor = async (
	user: ReturnType<typeof userEvent.setup>,
	name: string
) => {
	await user.click(screen.getByRole("button", { name: `Edit ${name}` }));
	return screen.getByRole("dialog", { name: "Edit account type" });
};
const pick = async (
	user: ReturnType<typeof userEvent.setup>,
	group: "status" | "usage",
	name: string
) =>
	await user.click(
		within(
			screen.getByRole("radiogroup", { name: `Filter by ${group}` })
		).getByRole("radio", { name })
	);
const row = (name: string) => {
	const match = screen.getByText(name).closest("tr");
	if (!match) {
		throw new Error(`Missing row: ${name}`);
	}
	return match;
};

beforeEach(() => {
	vi.clearAllMocks();
	queryValues([bank, debt, unused]);
	mocks.create.mockResolvedValue(bank);
	mocks.update.mockResolvedValue(bank);
	mocks.archive.mockResolvedValue(undefined);
	mocks.remove.mockResolvedValue(undefined);
	mocks.seed.mockResolvedValue({ createdCount: 6 });
});

describe("AccountTypesPage", () => {
	it("transitions from loading to an actionable empty state", async () => {
		const user = userEvent.setup();
		queryValues(undefined);
		const { rerender } = render(<AccountTypesPage />);
		expect(screen.queryByText("No account types yet")).not.toBeInTheDocument();
		expect(screen.queryByRole("table")).not.toBeInTheDocument();
		queryValues([]);
		rerender(<AccountTypesPage />);
		expect(screen.getByText("No account types yet")).toBeVisible();
		expect(
			screen.getByRole("link", { name: "Back to dashboard" })
		).toHaveAttribute("href", "/dashboard");
		await user.click(screen.getByRole("button", { name: "Create a type" }));
		expect(
			screen.getByRole("dialog", { name: "Create account type" })
		).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Cancel" }));
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		expect(mocks.create).not.toHaveBeenCalled();
	});

	it("shows balance, archived state and usage, and blocks deletion while usage is unknown or in use", async () => {
		const user = userEvent.setup();
		// Explicitly simulate a loading usage response rather than the helper's default value.
		mocks.query.mockImplementation(
			(reference: Parameters<typeof getFunctionName>[0]) =>
				getFunctionName(reference) === "accountTypes:list"
					? [bank, debt]
					: undefined
		);
		const { rerender } = render(<AccountTypesPage />);
		expect(screen.getByText("2 types")).toBeVisible();
		expect(row("Bank")).toHaveTextContent("Asset");
		expect(row("Bank")).toHaveTextContent("Active");
		expect(row("Debt")).toHaveTextContent("Liability");
		expect(row("Debt")).toHaveTextContent("Archived");
		expect(row("Bank")).not.toHaveTextContent("accounts");
		const editor = await openEditor(user, "Bank");
		const remove = within(editor).getByRole("button", { name: "Delete" });
		expect(remove).toBeDisabled();
		queryValues([bank, debt], { accountCount: 1, canDelete: false });
		rerender(<AccountTypesPage />);
		expect(remove).toBeDisabled();
		await user.keyboard("{Escape}");
		expect(
			screen
				.getAllByRole("link", { name: "1 account" })
				.map((link) => link.getAttribute("href"))
		).toEqual([
			"/accounts?type=type-bank&status=all",
			"/accounts?type=type-debt&status=all",
		]);
		queryValues([bank, debt], {
			accountCount: 100,
			canDelete: false,
			hasMoreAccounts: true,
		});
		rerender(<AccountTypesPage />);
		expect(screen.getAllByText("100+ accounts")).toHaveLength(2);
	});

	it("filters by status and usage together, with counts for what is left", async () => {
		const user = userEvent.setup();
		mocks.query.mockImplementation(
			(
				reference: Parameters<typeof getFunctionName>[0],
				args: { accountTypeId?: string }
			) => {
				if (getFunctionName(reference) === "accountTypes:list") {
					return [bank, debt, unused];
				}
				const accountCount = args.accountTypeId === bank._id ? 3 : 0;
				return { accountCount, canDelete: accountCount === 0 };
			}
		);
		render(<AccountTypesPage />);
		const names = () =>
			screen
				.queryAllByRole("button", { name: EDIT_BUTTON })
				.map((button) => button.getAttribute("aria-label"));
		const all = screen.getByRole("button", { name: "All 3" });
		expect(names()).toHaveLength(3);
		expect(all).toHaveAttribute("aria-pressed", "true");

		await pick(user, "usage", "Unused 2");
		expect(names()).toEqual(["Edit Debt", "Edit Travel"]);
		expect(all).toHaveAttribute("aria-pressed", "false");
		await pick(user, "status", "Archived 1");
		expect(names()).toEqual(["Edit Debt"]);
		// Pressing a picked option again lets go of only that one.
		await pick(user, "usage", "Unused 1");
		expect(names()).toEqual(["Edit Debt"]);
		await pick(user, "usage", "In use 0");
		expect(names()).toEqual([]);
		await user.click(screen.getByRole("button", { name: "Clear filters" }));
		expect(names()).toHaveLength(3);
		await pick(user, "status", "Active 2");
		expect(names()).toEqual(["Edit Bank", "Edit Travel"]);
		await user.click(all);
		expect(names()).toHaveLength(3);
		expect(all).toHaveAttribute("aria-pressed", "true");

		await user.type(
			screen.getByPlaceholderText("Search types..."),
			"LIABILITY"
		);
		expect(names()).toEqual(["Edit Debt"]);
		await user.clear(screen.getByPlaceholderText("Search types..."));
		await user.click(screen.getByRole("button", { name: "Usage" }));
		await user.click(screen.getByRole("menuitemradio", { name: "Most used" }));
		expect(names()[0]).toBe("Edit Bank");
		await user.click(screen.getByRole("button", { name: "Status" }));
		await user.click(
			screen.getByRole("menuitemradio", { name: "Archived first" })
		);
		expect(names()[0]).toBe("Edit Debt");
	});

	it.each([
		[0, "All default account types already exist"],
		[1, "1 default type restored"],
		[4, "4 default types restored"],
	])(
		"restores defaults with an accurate count: %s",
		async (createdCount, message) => {
			const user = userEvent.setup();
			mocks.seed.mockResolvedValueOnce({ createdCount });
			render(<AccountTypesPage />);
			await user.click(
				screen.getByRole("button", { name: "Restore defaults" })
			);
			await waitFor(() => expect(mocks.success).toHaveBeenCalledWith(message));
			expect(mocks.seed).toHaveBeenCalledWith({});
		}
	);

	it("disables restoring while pending and recovers after a failure", async () => {
		const user = userEvent.setup();
		let reject: (error: Error) => void = () => undefined;
		mocks.seed.mockReturnValueOnce(
			new Promise((_, rejectPromise) => {
				reject = rejectPromise;
			})
		);
		render(<AccountTypesPage />);
		await user.click(screen.getByRole("button", { name: "Restore defaults" }));
		expect(
			screen.getByRole("button", { name: "Restore defaults" })
		).toBeDisabled();
		reject(new Error("offline"));
		await waitFor(() =>
			expect(mocks.error).toHaveBeenCalledWith(
				"Failed to restore default types"
			)
		);
		expect(
			screen.getByRole("button", { name: "Restore defaults" })
		).toBeEnabled();
	});

	it("validates create name and color and saves a trimmed liability type with selected icon and color", async () => {
		const user = userEvent.setup();
		render(<AccountTypesPage />);
		await user.click(screen.getByRole("button", { name: "New type" }));
		const name = screen.getByLabelText("Name");
		const form = name.closest("form");
		if (!form) {
			throw new Error("Missing create form");
		}
		fireEvent.submit(form);
		expect(screen.getByText("Enter an account type name.")).toBeVisible();
		await user.type(name, "  Mortgage  ");
		await user.clear(screen.getByLabelText("Color", { exact: true }));
		await user.type(screen.getByLabelText("Color", { exact: true }), "#abc");
		expect(screen.getByText("Enter a six-digit hex color.")).toBeVisible();
		expect(screen.getByRole("button", { name: "Create type" })).toBeDisabled();
		fireEvent.submit(form);
		expect(mocks.create).not.toHaveBeenCalled();
		await user.click(screen.getByRole("button", { name: "Use #EF4444" }));
		expect(screen.getByRole("button", { name: "Use #EF4444" })).toHaveAttribute(
			"aria-pressed",
			"true"
		);
		fireEvent.change(screen.getByLabelText("Choose account type color"), {
			target: { value: "#f59e0b" },
		});
		await user.click(screen.getByLabelText("Icon", { exact: true }));
		await user.click(screen.getByRole("option", { name: "Credit card" }));
		await user.click(screen.getByLabelText("Balance nature"));
		await user.click(
			screen.getByRole("option", { name: "Liability · money owed" })
		);
		expect(screen.getByText(LIABILITY_DESCRIPTION)).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Create type" }));
		await waitFor(() =>
			expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
		);
		expect(mocks.create).toHaveBeenCalledWith({
			balanceNature: "liability",
			color: "#f59e0b",
			icon: "credit-card",
			name: "Mortgage",
		});
		expect(mocks.success).toHaveBeenCalledWith("Account type created");
	});

	it("omits appearance defaults when creating and holds actions while saving", async () => {
		const user = userEvent.setup();
		let finish: () => void = () => undefined;
		mocks.create.mockReturnValueOnce(
			new Promise<void>((resolve) => {
				finish = resolve;
			})
		);
		render(<AccountTypesPage />);
		await user.click(screen.getByRole("button", { name: "New type" }));
		await user.type(screen.getByLabelText("Name"), "Cash");
		await user.click(screen.getByRole("button", { name: "Use default" }));
		await user.click(screen.getByLabelText("Icon", { exact: true }));
		await user.click(screen.getByRole("option", { name: "No icon" }));
		await user.click(screen.getByRole("button", { name: "Create type" }));
		expect(mocks.create).toHaveBeenCalledWith({
			balanceNature: "asset",
			color: undefined,
			icon: undefined,
			name: "Cash",
		});
		expect(screen.getByRole("button", { name: "Create type" })).toBeDisabled();
		expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
		finish();
		await waitFor(() =>
			expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
		);
	});

	it("edits an unused type and clears appearance with null instead of omitting update fields", async () => {
		const user = userEvent.setup();
		render(<AccountTypesPage />);
		await openEditor(user, "Bank");
		expect(screen.getByLabelText("Name")).toHaveValue("Bank");
		expect(screen.getByLabelText("Balance nature")).toBeEnabled();
		await user.clear(screen.getByLabelText("Name"));
		await user.type(screen.getByLabelText("Name"), "Reserve");
		await user.click(screen.getByRole("button", { name: "Use default" }));
		await user.click(screen.getByLabelText("Icon", { exact: true }));
		await user.click(screen.getByRole("option", { name: "No icon" }));
		await user.click(screen.getByRole("button", { name: "Save changes" }));
		await waitFor(() =>
			expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
		);
		expect(mocks.update).toHaveBeenCalledWith({
			accountTypeId: bank._id,
			balanceNature: "asset",
			color: null,
			icon: null,
			name: "Reserve",
		});
		expect(mocks.success).toHaveBeenCalledWith("Account type updated");
	});

	it.each([undefined, { accountCount: 2, canDelete: false }])(
		"locks balance nature when editing in-use or loading types: %j",
		async (usage) => {
			const user = userEvent.setup();
			mocks.query.mockImplementation(
				(reference: Parameters<typeof getFunctionName>[0]) =>
					getFunctionName(reference) === "accountTypes:list" ? [debt] : usage
			);
			render(<AccountTypesPage />);
			await openEditor(user, "Debt");
			expect(screen.getByLabelText("Balance nature")).toBeDisabled();
			expect(screen.getByText("Balance nature is locked")).toBeVisible();
			expect(screen.getByText(USAGE_DESCRIPTION)).toHaveTextContent(
				usage ? "2 accounts" : "one or more accounts"
			);
			await user.keyboard("{Escape}");
			expect(mocks.update).not.toHaveBeenCalled();
		}
	);

	it.each([false, true])(
		"keeps failed editor saves open with an actionable error (editing=%s)",
		async (editing) => {
			const user = userEvent.setup();
			(editing ? mocks.update : mocks.create).mockRejectedValueOnce(
				new Error("ACCOUNT_TYPE_NAME_TAKEN")
			);
			render(<AccountTypesPage />);
			if (editing) {
				await openEditor(user, "Bank");
			} else {
				await user.click(screen.getByRole("button", { name: "New type" }));
				await user.type(screen.getByLabelText("Name"), "Bank");
			}
			await user.click(
				screen.getByRole("button", {
					name: editing ? "Save changes" : "Create type",
				})
			);
			await waitFor(() =>
				expect(mocks.error).toHaveBeenCalledWith(
					"An account type with this name already exists."
				)
			);
			expect(screen.getByRole("dialog")).toBeVisible();
			expect(
				screen.getByRole("button", {
					name: editing ? "Save changes" : "Create type",
				})
			).toBeEnabled();
		}
	);

	it("confirms archiving, can cancel it, and keeps the editor open with its edits", async () => {
		const user = userEvent.setup();
		const { rerender } = render(<AccountTypesPage />);
		const editor = await openEditor(user, "Bank");
		await user.type(within(editor).getByLabelText("Name"), " draft");
		const archive = within(editor).getByRole("button", { name: "Archive" });
		await user.click(archive);
		const confirmation = screen.getByRole("alertdialog", {
			name: "Archive Bank?",
		});
		await user.click(
			within(confirmation).getByRole("button", { name: "Cancel" })
		);
		expect(mocks.archive).not.toHaveBeenCalled();
		await user.click(archive);
		await user.click(screen.getByRole("button", { name: "Archive type" }));
		await waitFor(() =>
			expect(mocks.success).toHaveBeenCalledWith("Account type archived")
		);
		expect(mocks.archive).toHaveBeenCalledWith({
			accountTypeId: bank._id,
			isArchived: true,
		});
		queryValues([{ ...bank, isArchived: true }, debt, unused]);
		rerender(<AccountTypesPage />);
		expect(within(editor).getByLabelText("Name")).toHaveValue("Bank draft");
		expect(
			within(editor).getByRole("button", { name: "Reactivate" })
		).toBeEnabled();
	});

	it("confirms deletion, can cancel it, and closes the editor afterwards", async () => {
		const user = userEvent.setup();
		render(<AccountTypesPage />);
		const editor = await openEditor(user, "Travel");
		const remove = within(editor).getByRole("button", { name: "Delete" });
		await user.click(remove);
		const confirmation = screen.getByRole("alertdialog", {
			name: "Delete Travel permanently?",
		});
		expect(confirmation).toHaveTextContent("Archive it instead");
		await user.click(
			within(confirmation).getByRole("button", { name: "Cancel" })
		);
		expect(mocks.remove).not.toHaveBeenCalled();
		await user.click(remove);
		await user.click(
			within(screen.getByRole("alertdialog")).getByRole("button", {
				name: "Delete",
			})
		);
		await waitFor(() =>
			expect(mocks.success).toHaveBeenCalledWith("Account type deleted")
		);
		expect(mocks.remove).toHaveBeenCalledWith({ accountTypeId: unused._id });
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
	});

	it("reactivates archived types without losing their identity", async () => {
		const user = userEvent.setup();
		render(<AccountTypesPage />);
		const editor = await openEditor(user, "Debt");
		await user.click(
			within(editor).getByRole("button", { name: "Reactivate" })
		);
		await waitFor(() =>
			expect(mocks.success).toHaveBeenCalledWith("Account type reactivated")
		);
		expect(mocks.archive).toHaveBeenCalledWith({
			accountTypeId: debt._id,
			isArchived: false,
		});
	});

	it.each([
		{ action: "Archive", confirm: "Archive type", name: "Bank" },
		{ action: "Reactivate", name: "Debt" },
		{ action: "Delete", confirm: "Delete", name: "Bank" },
	])(
		"holds the editor while $action is pending and reports a failure",
		async ({ action, confirm, name }) => {
			const user = userEvent.setup();
			const mutation = action === "Delete" ? mocks.remove : mocks.archive;
			let reject: (error: Error) => void = () => undefined;
			mutation.mockReturnValueOnce(
				new Promise((_, rejectPromise) => {
					reject = rejectPromise;
				})
			);
			render(<AccountTypesPage />);
			const editor = await openEditor(user, name);
			const button = within(editor).getByRole("button", { name: action });
			await user.click(button);
			if (confirm) {
				await user.click(
					within(screen.getByRole("alertdialog")).getByRole("button", {
						name: confirm,
					})
				);
			}
			expect(button).toBeDisabled();
			expect(
				within(editor).getByRole("button", { name: "Save changes" })
			).toBeDisabled();
			reject(new Error("offline"));
			await waitFor(() =>
				expect(mocks.error).toHaveBeenCalledWith(
					`Failed to ${action.toLowerCase()} the account type`
				)
			);
			expect(button).toBeEnabled();
			expect(editor).toBeVisible();
		}
	);
});
