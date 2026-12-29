// @vitest-environment jsdom

import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ResolvedAccount } from "@/lib/accounts";
import AccountDetailPage from "./page";

const mocks = vi.hoisted(() => ({
	archive: vi.fn(),
	error: vi.fn(),
	loadMore: vi.fn(),
	paginated: vi.fn(),
	push: vi.fn(),
	query: vi.fn(),
	report: vi.fn(),
	setDefault: vi.fn(),
	success: vi.fn(),
	update: vi.fn(),
}));
vi.mock("convex/react", () => ({
	useMutation: (reference: Parameters<typeof getFunctionName>[0]) =>
		({
			"accounts:archive": mocks.archive,
			"users:updateDefaultAccount": mocks.setDefault,
		})[getFunctionName(reference)] ?? mocks.update,
	usePaginatedQuery: (...args: unknown[]) => mocks.paginated(...args),
	useQuery: (...args: unknown[]) => mocks.query(...args),
}));
vi.mock("next/navigation", () => ({
	useParams: () => ({ id: "account-1" }),
	useRouter: () => ({ push: mocks.push }),
}));
vi.mock("sonner", () => ({
	toast: { error: mocks.error, success: mocks.success },
}));
vi.mock("@/lib/report-error", () => ({ reportError: mocks.report }));

const account: ResolvedAccount = {
	_creationTime: 1,
	_id: "account-1" as Id<"accounts">,
	accountTypeBalanceNature: "asset",
	accountTypeColor: "#14B8A6",
	accountTypeIcon: "landmark",
	accountTypeId: "type-bank" as Id<"account_types">,
	accountTypeName: "Bank",
	createdAt: 1,
	currentBalance: 100,
	isArchived: false,
	name: "Checking",
	startingBalance: 80,
	userId: "user-1" as Id<"users">,
};
const accountTypes = [
	{
		_id: account.accountTypeId,
		balanceNature: "asset",
		isArchived: false,
		name: "Bank",
	},
];
const queryValues = (
	currentAccount = account,
	user: { currency?: string; defaultAccountId?: string } = {}
) => {
	mocks.query.mockImplementation(
		(reference: Parameters<typeof getFunctionName>[0]) =>
			({
				"accounts:get": currentAccount,
				"accounts:list": [currentAccount],
				"accountTypes:getUsage": { accountCount: 1 },
				"accountTypes:list": accountTypes,
				"users:get": user,
			})[getFunctionName(reference)]
	);
};

beforeEach(() => {
	vi.clearAllMocks();
	queryValues();
	mocks.paginated.mockReturnValue({
		loadMore: mocks.loadMore,
		results: [],
		status: "Exhausted",
	});
	mocks.archive.mockResolvedValue(undefined);
	mocks.setDefault.mockResolvedValue(undefined);
	mocks.update.mockResolvedValue(undefined);
});

describe("AccountDetailPage", () => {
	it("waits for initial ledger and account loading, then displays an actionable empty activity state", () => {
		mocks.query.mockReturnValue(undefined);
		const { rerender } = render(<AccountDetailPage />);
		expect(
			screen.queryByRole("button", { name: "Make default" })
		).not.toBeInTheDocument();
		queryValues();
		mocks.paginated.mockReturnValue({
			loadMore: mocks.loadMore,
			results: [],
			status: "LoadingFirstPage",
		});
		rerender(<AccountDetailPage />);
		expect(screen.queryByText("No activity yet")).not.toBeInTheDocument();
		mocks.paginated.mockReturnValue({
			loadMore: mocks.loadMore,
			results: [],
			status: "Exhausted",
		});
		rerender(<AccountDetailPage />);
		expect(screen.getByText("No activity yet")).toBeVisible();
		expect(screen.getByLabelText("Account name")).toHaveValue("Checking");
		expect(
			screen.queryByRole("button", { name: "Load 50 more" })
		).not.toBeInTheDocument();
	});

	it("navigates back and edits through the real form without changing the immutable opening snapshot", async () => {
		const user = userEvent.setup();
		render(<AccountDetailPage />);
		await user.click(screen.getByRole("button", { name: "Back to accounts" }));
		expect(mocks.push).toHaveBeenCalledWith("/accounts");
		expect(screen.getByText("$80.00")).toBeVisible();
		expect(screen.getByText("$100.00")).toBeVisible();
		await user.clear(screen.getByLabelText("Account name"));
		await user.type(screen.getByLabelText("Account name"), "Everyday");
		await user.click(screen.getByRole("button", { name: "Save changes" }));
		await waitFor(() =>
			expect(mocks.success).toHaveBeenCalledWith("Account updated")
		);
		expect(mocks.update).toHaveBeenCalledWith({
			accountId: account._id,
			accountTypeId: account.accountTypeId,
			name: "Everyday",
		});
	});

	it("sets the default account with a guarded pending state, then shows disabled default status from updated preferences", async () => {
		const user = userEvent.setup();
		let finish: () => void = () => undefined;
		mocks.setDefault.mockReturnValueOnce(
			new Promise<void>((resolve) => {
				finish = resolve;
			})
		);
		const { rerender } = render(<AccountDetailPage />);
		await user.click(screen.getByRole("button", { name: "Make default" }));
		expect(mocks.setDefault).toHaveBeenCalledWith({ accountId: account._id });
		expect(screen.getByRole("button", { name: "Make default" })).toBeDisabled();
		expect(screen.getByRole("button", { name: "Archive" })).toBeDisabled();
		finish();
		await waitFor(() =>
			expect(mocks.success).toHaveBeenCalledWith(
				"Checking is now your default account"
			)
		);
		queryValues(account, { defaultAccountId: account._id });
		rerender(<AccountDetailPage />);
		expect(
			screen.getByRole("button", { name: "Default account" })
		).toBeDisabled();
		expect(screen.getByText("Default", { exact: true })).toBeVisible();
	});

	it("reports a failed default update and re-enables actions without changing the displayed preference", async () => {
		const user = userEvent.setup();
		const error = new Error("offline");
		mocks.setDefault.mockRejectedValueOnce(error);
		render(<AccountDetailPage />);
		await user.click(screen.getByRole("button", { name: "Make default" }));
		await waitFor(() =>
			expect(mocks.error).toHaveBeenCalledWith(
				"Failed to update the default account"
			)
		);
		expect(mocks.report).toHaveBeenCalledWith(error, {
			feature: "accounts",
			operation: "set-default",
		});
		expect(screen.getByRole("button", { name: "Make default" })).toBeEnabled();
	});

	it("requires archive confirmation and supports cancellation without a mutation", async () => {
		const user = userEvent.setup();
		render(<AccountDetailPage />);
		await user.click(screen.getByRole("button", { name: "Archive" }));
		expect(
			screen.getByRole("alertdialog", { name: "Archive Checking?" })
		).toBeVisible();
		expect(
			screen.getByText(
				"The account will be hidden from new expenses and transfers. Existing history and balances will remain available."
			)
		).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Cancel" }));
		expect(mocks.archive).not.toHaveBeenCalled();
		await user.click(screen.getByRole("button", { name: "Archive" }));
		await user.click(screen.getByRole("button", { name: "Archive account" }));
		await waitFor(() =>
			expect(mocks.success).toHaveBeenCalledWith("Account archived")
		);
		expect(mocks.archive).toHaveBeenCalledWith({
			accountId: account._id,
			isArchived: true,
		});
	});

	it("reports archive failures with the operation boundary and allows another attempt", async () => {
		const user = userEvent.setup();
		const error = new Error("offline");
		mocks.archive.mockRejectedValueOnce(error);
		render(<AccountDetailPage />);
		await user.click(screen.getByRole("button", { name: "Archive" }));
		await user.click(screen.getByRole("button", { name: "Archive account" }));
		await waitFor(() =>
			expect(mocks.error).toHaveBeenCalledWith("Failed to archive account")
		);
		expect(mocks.report).toHaveBeenCalledWith(error, {
			feature: "accounts",
			operation: "archive",
		});
		expect(screen.getByRole("button", { name: "Archive" })).toBeEnabled();
	});

	it.each([false, true])(
		"reactivates archived liability accounts and handles failure=%s",
		async (failure) => {
			const user = userEvent.setup();
			queryValues(
				{
					...account,
					accountTypeBalanceNature: "liability",
					accountTypeColor: null,
					isArchived: true,
					lastModifiedSource: "web",
					revision: 2,
				},
				{ currency: "INR" }
			);
			const error = new Error("offline");
			if (failure) {
				mocks.archive.mockRejectedValueOnce(error);
			}
			render(<AccountDetailPage />);
			expect(screen.getByText("Bank · Money owed · INR")).toBeVisible();
			expect(
				screen.queryByRole("button", { name: "Make default" })
			).not.toBeInTheDocument();
			expect(
				screen.queryByRole("button", { name: "Transfer" })
			).not.toBeInTheDocument();
			await user.click(screen.getByRole("button", { name: "Reactivate" }));
			expect(mocks.archive).toHaveBeenCalledWith({
				accountId: account._id,
				isArchived: false,
			});
			if (failure) {
				await waitFor(() =>
					expect(mocks.error).toHaveBeenCalledWith(
						"Failed to reactivate account"
					)
				);
				expect(mocks.report).toHaveBeenCalledWith(error, {
					feature: "accounts",
					operation: "reactivate",
				});
			} else {
				await waitFor(() =>
					expect(mocks.success).toHaveBeenCalledWith("Account reactivated")
				);
			}
			expect(screen.getByRole("button", { name: "Reactivate" })).toBeEnabled();
		}
	);

	const results = [
		{
			_id: "transfer",
			amount: -5,
			balanceAfter: 65,
			date: "2026-01-03",
			type: "transfer_out",
		},
		{
			_id: "expense",
			amount: -10,
			balanceAfter: 70,
			date: "2026-01-02",
			note: "Groceries",
			type: "expense",
		},
		{
			_id: "opening",
			amount: 80,
			balanceAfter: 80,
			date: "2026-01-01",
			note: "Opening balance",
			type: "opening_balance",
		},
	];

	it("shows the ledger as a read-only table in order, naming each type once", async () => {
		const user = userEvent.setup();
		mocks.paginated.mockReturnValue({
			loadMore: mocks.loadMore,
			results,
			status: "Exhausted",
		});
		render(<AccountDetailPage />);
		expect(screen.getByRole("heading", { name: "Activity" })).toBeVisible();
		const rows = screen.getAllByRole("row").map((row) => row.textContent);
		expect(rows.slice(1)).toEqual([
			"1Jan 3, 2026-Transfer out-$5.00$65.00",
			"2Jan 2, 2026GroceriesExpense-$10.00$70.00",
			"3Jan 1, 2026-Opening balance+$80.00$80.00",
			"3 entries",
		]);
		expect(
			screen.queryByRole("searchbox", { name: "Search" })
		).not.toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "Amount" }));
		expect(screen.getByRole("menuitem", { name: "Hide column" })).toBeVisible();
		expect(screen.queryByRole("menuitemradio")).not.toBeInTheDocument();
	});

	it("lists the ledger on phones without a sort menu", () => {
		vi.stubGlobal("innerWidth", 390);
		try {
			mocks.paginated.mockReturnValue({
				loadMore: mocks.loadMore,
				results,
				status: "Exhausted",
			});
			render(<AccountDetailPage />);
			const items = screen
				.getAllByRole("listitem")
				.map((item) => item.textContent);
			expect(items).toEqual([
				"Transfer out-$5.00Jan 3, 2026$65.00 balance",
				"Groceries-$10.00Expense · Jan 2, 2026$70.00 balance",
				"Opening balance+$80.00Jan 1, 2026$80.00 balance",
			]);
			expect(
				screen.queryByRole("button", { name: "Sort by" })
			).not.toBeInTheDocument();
		} finally {
			vi.stubGlobal("innerWidth", 1024);
		}
	});

	it("shows every loaded entry at once and requests another 50", async () => {
		const user = userEvent.setup();
		const many = Array.from({ length: 50 }, (_, index) => ({
			...results[1],
			_id: `expense-${index}`,
			note: `Entry ${index + 1}`,
		}));
		mocks.paginated.mockReturnValue({
			loadMore: mocks.loadMore,
			results: many,
			status: "CanLoadMore",
		});
		const { rerender } = render(<AccountDetailPage />);
		expect(screen.getByText("Entry 50")).toBeInTheDocument();
		expect(screen.getByText("50 latest entries")).toBeVisible();
		expect(
			screen.queryByRole("combobox", { name: "Rows per page" })
		).not.toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "Load 50 more" }));
		expect(mocks.loadMore).toHaveBeenCalledWith(50);
		expect(mocks.paginated).toHaveBeenCalledWith(
			expect.anything(),
			{ accountId: account._id },
			{ initialNumItems: 50 }
		);
		mocks.paginated.mockReturnValue({
			loadMore: mocks.loadMore,
			results: many,
			status: "LoadingMore",
		});
		rerender(<AccountDetailPage />);
		expect(screen.getByRole("button", { name: "Load 50 more" })).toBeDisabled();
	});
});
