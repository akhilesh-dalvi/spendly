// @vitest-environment jsdom

import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { Suspense } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ResolvedAccount } from "@/lib/accounts";
import AccountDetailPage from "./page";

const mocks = vi.hoisted(() => ({
	archive: vi.fn(),
	confirmCurrency: vi.fn(),
	error: vi.fn(),
	info: vi.fn(),
	legacyCurrencyReview: vi.fn(),
	loadMore: vi.fn(),
	location: { pathname: "/accounts/account-1", search: "" },
	paginated: vi.fn(),
	push: vi.fn(),
	query: vi.fn(),
	queryOnce: vi.fn(),
	recordedBalance: vi.fn(),
	report: vi.fn(),
	setDefault: vi.fn(),
	success: vi.fn(),
	update: vi.fn(),
}));
vi.mock("convex/react", () => ({
	useConvex: () => ({ query: mocks.queryOnce }),
	useMutation: (reference: Parameters<typeof getFunctionName>[0]) =>
		({
			"accounts:archive": mocks.archive,
			"accounts:confirmLegacyCurrency": mocks.confirmCurrency,
			"users:updateDefaultAccount": mocks.setDefault,
		})[getFunctionName(reference)] ?? mocks.update,
	usePaginatedQuery: (...args: unknown[]) => mocks.paginated(...args),
	useQuery: (...args: unknown[]) => mocks.query(...args),
}));
vi.mock("next/navigation", () => ({
	// What it returns while an expense is open over the page.
	useParams: () => ({ id: "expense-1" }),
	usePathname: () => mocks.location.pathname,
	useRouter: () => ({ push: mocks.push }),
	useSearchParams: () => new URLSearchParams(mocks.location.search),
}));
vi.mock("sonner", () => ({
	toast: { error: mocks.error, info: mocks.info, success: mocks.success },
}));
vi.mock("@/lib/report-error", () => ({ reportError: mocks.report }));

const OPEN_ENTRY = /^Open /;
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
				"accounts:getLegacyCurrencyReview": mocks.legacyCurrencyReview(),
				"accounts:getRecordedBalance": mocks.recordedBalance(),
				"accounts:list": [currentAccount],
				"accountTypes:getUsage": { accountCount: 1 },
				"accountTypes:list": accountTypes,
				"users:get": user,
			})[getFunctionName(reference)]
	);
};

const params = Promise.resolve({ id: "account-1" });
const page = (searchParams = "") => (
	<NuqsTestingAdapter hasMemory searchParams={searchParams}>
		<Suspense>
			<AccountDetailPage params={params} />
		</Suspense>
	</NuqsTestingAdapter>
);
async function renderPage(searchParams?: string) {
	// Rendering inside `act` also waits for the route params to arrive.
	return await act(async () => {
		const view = render(page(searchParams));
		await params;
		return view;
	});
}
async function openMenu(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole("button", { name: "More actions" }));
	return screen.getByRole("menu", { name: "More actions" });
}
async function openEditor(user: ReturnType<typeof userEvent.setup>) {
	const menu = await openMenu(user);
	await user.click(
		within(menu).getByRole("menuitem", { name: "Edit account" })
	);
}
async function openCurrency(user: ReturnType<typeof userEvent.setup>) {
	const menu = await openMenu(user);
	await user.click(
		within(menu).getByRole("menuitem", { name: "Check currency" })
	);
	return screen.getByRole("dialog", { name: "Checking currency" });
}
async function chooseCurrency(
	user: ReturnType<typeof userEvent.setup>,
	name: string
) {
	await user.click(screen.getByRole("combobox", { name: "Currency" }));
	await user.click(screen.getByRole("option", { name }));
}
const currencyQueries = () =>
	mocks.query.mock.calls
		.map(([reference]) => getFunctionName(reference))
		.filter(
			(name) =>
				name === "accounts:getRecordedBalance" ||
				name === "accounts:getLegacyCurrencyReview"
		);
async function chooseArchive(user: ReturnType<typeof userEvent.setup>) {
	const menu = await openMenu(user);
	await user.click(within(menu).getByRole("menuitem", { name: "Archive" }));
}

beforeEach(() => {
	vi.clearAllMocks();
	window.sessionStorage.clear();
	mocks.location = { pathname: "/accounts/account-1", search: "" };
	mocks.recordedBalance.mockReturnValue(undefined);
	mocks.legacyCurrencyReview.mockReturnValue(undefined);
	mocks.confirmCurrency.mockResolvedValue(null);
	queryValues();
	mocks.paginated.mockReturnValue({
		loadMore: mocks.loadMore,
		results: [],
		status: "Exhausted",
	});
	mocks.archive.mockResolvedValue(undefined);
	mocks.queryOnce.mockResolvedValue({});
	mocks.setDefault.mockResolvedValue(undefined);
	mocks.update.mockResolvedValue(undefined);
});

describe("AccountDetailPage", () => {
	it("waits for initial ledger and account loading, then displays an actionable empty activity state", async () => {
		mocks.query.mockReturnValue(undefined);
		const { rerender } = await renderPage();
		expect(
			screen.queryByRole("button", { name: "More actions" })
		).not.toBeInTheDocument();
		queryValues();
		mocks.paginated.mockReturnValue({
			loadMore: mocks.loadMore,
			results: [],
			status: "LoadingFirstPage",
		});
		rerender(page());
		expect(screen.queryByText("No activity yet")).not.toBeInTheDocument();
		mocks.paginated.mockReturnValue({
			loadMore: mocks.loadMore,
			results: [],
			status: "Exhausted",
		});
		rerender(page());
		expect(screen.getByText("No activity yet")).toBeVisible();
	});

	it("navigates back and edits through the real form without changing the immutable opening snapshot", async () => {
		const user = userEvent.setup();
		await renderPage();
		await user.click(screen.getByRole("button", { name: "Back to accounts" }));
		expect(mocks.push).toHaveBeenCalledWith("/accounts");
		expect(screen.getByText("$100.00")).toBeVisible();
		expect(
			screen.getByText("Opened at $80.00 · up $20.00 since")
		).toBeVisible();
		expect(screen.queryByLabelText("Account name")).not.toBeInTheDocument();
		await openEditor(user);
		expect(
			screen.getByRole("dialog", { name: "Edit account" })
		).toHaveAccessibleDescription("The opening balance cannot be changed.");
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
		await waitFor(() =>
			expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
		);
	});

	it("forgets an unsaved name when the editor is closed", async () => {
		const user = userEvent.setup();
		await renderPage();
		await openEditor(user);
		await user.type(screen.getByLabelText("Account name"), " draft");
		await user.keyboard("{Escape}");
		await openEditor(user);
		expect(screen.getByLabelText("Account name")).toHaveValue("Checking");
		expect(mocks.update).not.toHaveBeenCalled();
	});

	it("shows an account's own currency from the menu, whatever currency amounts are shown in", async () => {
		const user = userEvent.setup();
		queryValues(account, { currency: "USD" });
		await renderPage();
		expect(currencyQueries()).toEqual([]);
		mocks.recordedBalance.mockReturnValue({
			amount: 100,
			currency: "INR",
			moneyStatus: "known",
		});
		const dialog = await openCurrency(user);
		expect(within(dialog).getByText("₹100.00")).toBeVisible();
		expect(within(dialog).getByText("INR")).toBeVisible();
		expect(within(dialog).queryByText("$100.00")).not.toBeInTheDocument();
		expect(within(dialog).queryByRole("combobox")).not.toBeInTheDocument();
		expect(currencyQueries()).toContain("accounts:getRecordedBalance");
		expect(currencyQueries()).not.toContain("accounts:getLegacyCurrencyReview");
		await user.keyboard("{Escape}");
		expect(screen.getByRole("button", { name: "More actions" })).toHaveFocus();
		expect(screen.getByText("$100.00")).toBeVisible();
	});

	it.each([
		[
			{ amount: -10.125, currency: null, moneyStatus: "unsupported" },
			"It uses a currency Spendly doesn’t support.",
		],
		[
			{ amount: null, currency: null, moneyStatus: "unavailable" },
			"The saved balance or its currency can’t be read.",
		],
	])("says why a currency can't be shown for %j", async (balance, reason) => {
		const user = userEvent.setup();
		const { rerender } = await renderPage();
		const dialog = await openCurrency(user);
		expect(within(dialog).getByRole("status")).toHaveTextContent(
			"Checking saved currency"
		);
		mocks.recordedBalance.mockReturnValue(balance);
		rerender(page());
		expect(within(dialog).getByText(reason)).toBeVisible();
		expect(within(dialog).queryByText("$100.00")).not.toBeInTheDocument();
	});

	const opening = { amount: 1000, currency: null, moneyStatus: "unknown" };
	const saved = { amount: 1075.25, currency: null, moneyStatus: "unknown" };
	const preview = {
		account: { current: saved, opening },
		confirmation: null as object | null,
		expenses: [] as object[],
		ledger: [
			{
				amount: opening,
				balanceAfter: opening,
				date: "2026-09-01",
				id: "opening-1",
				type: "opening_balance",
			},
		],
		limitations: [] as string[],
		reviewVersion: "review-one",
		snapshot: "snapshot-one",
		status: "preview",
	};
	const inRupees = { ...opening, currency: "INR", moneyStatus: "known" };
	const showReview = (review: object) => {
		mocks.recordedBalance.mockReturnValue(saved);
		mocks.legacyCurrencyReview.mockReturnValue(review);
		queryValues(account, { currency: "USD" });
	};
	const RUPEES_CHECK = "My own records show ₹1,075.25";

	it("confirms a missing currency only after the owner checked their records", async () => {
		const user = userEvent.setup();
		showReview(preview);
		await renderPage();
		const dialog = within(await openCurrency(user));
		expect(dialog.getByText("1,075.25")).toBeVisible();
		expect(dialog.getByText("No currency saved")).toBeVisible();
		const submit = dialog.getByRole("button", { name: "Confirm currency" });
		expect(submit).toBeDisabled();
		await chooseCurrency(user, "Indian Rupee INR");
		expect(submit).toBeDisabled();
		await user.click(dialog.getByRole("checkbox", { name: RUPEES_CHECK }));
		await user.click(submit);
		expect(mocks.confirmCurrency).toHaveBeenCalledExactlyOnceWith({
			accountId: account._id,
			checkedOwnRecords: true,
			currency: "INR",
			reviewVersion: "review-one",
		});
		expect(mocks.success).toHaveBeenCalledWith("Currency confirmed", {
			description: "Checking has ₹1,075.25.",
		});
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		expect(mocks.update).not.toHaveBeenCalled();
	});

	it("shows a confirmed currency and does not ask to confirm it again", async () => {
		const user = userEvent.setup();
		showReview({
			...preview,
			confirmation: { confirmedAt: 1, currency: "INR", status: "current" },
		});
		await renderPage();
		const dialog = within(await openCurrency(user));
		expect(dialog.getByText("Confirmed by you")).toBeVisible();
		expect(dialog.getByText("₹1,075.25")).toBeVisible();
		await chooseCurrency(user, "Indian Rupee INR");
		expect(dialog.queryByRole("checkbox")).not.toBeInTheDocument();
	});

	it("points at the entries that rule a currency out and does not let it be confirmed", async () => {
		const user = userEvent.setup();
		showReview({
			...preview,
			expenses: [
				{ date: "2026-09-02", id: "expense-1", money: inRupees },
				{ date: "not-a-day", id: "expense-2", money: opening },
			],
			ledger: [
				{ ...preview.ledger[0], amount: inRupees, balanceAfter: inRupees },
				{
					...preview.ledger[0],
					amount: { amount: null, currency: null, moneyStatus: "unsupported" },
					date: "not-a-day",
					id: "adjustment-1",
					type: "manual_adjustment",
				},
			],
			limitations: ["transfer_counterparts_not_reviewed"],
		});
		await renderPage();
		const dialog = within(await openCurrency(user));
		expect(
			dialog.getByText("This account’s currency can’t be confirmed")
		).toBeVisible();
		await chooseCurrency(user, "Japanese Yen JPY");
		const status = dialog.getByRole("status");
		expect(status).toHaveTextContent("JPY doesn’t match this account");
		expect(status).toHaveTextContent("Some entries are saved in INR.");
		expect(status).toHaveTextContent("Some amounts aren’t possible in JPY.");
		expect(status).toHaveTextContent(
			"Some entries use a currency Spendly doesn’t support."
		);
		expect(status).toHaveTextContent(
			"It has transfers, and the other accounts can’t be checked here."
		);
		expect(dialog.queryByRole("checkbox")).not.toBeInTheDocument();
		expect(
			dialog.getByRole("button", { name: "Confirm currency" })
		).toBeDisabled();
		await user.click(dialog.getByRole("button", { name: "Saved entries (2)" }));
		const entries = dialog.getAllByRole("listitem");
		// The expense saved without a currency only repeats its ledger entry.
		expect(entries).toHaveLength(3);
		expect(entries[0]).toHaveTextContent("Opening balance");
		expect(entries[0]).toHaveTextContent("Not JPY");
		expect(entries[1]).toHaveTextContent("No date");
		expect(entries[1]).toHaveTextContent("Can’t be read");
		expect(entries[1]).not.toHaveTextContent("Not JPY");
		expect(entries[2]).toHaveTextContent("Expense details");
		await chooseCurrency(user, "Indian Rupee INR");
		expect(status).toHaveTextContent("INR can’t be confirmed");
	});

	it("clears the choice when the account changes, keeping the focus", async () => {
		const user = userEvent.setup();
		showReview(preview);
		const { rerender } = await renderPage();
		const dialog = within(await openCurrency(user));
		await chooseCurrency(user, "Indian Rupee INR");
		await user.click(dialog.getByRole("checkbox", { name: RUPEES_CHECK }));
		const picker = dialog.getByRole("combobox", { name: "Currency" });
		picker.focus();
		showReview({
			...preview,
			account: { ...preview.account, current: { ...saved, amount: 1070.25 } },
			confirmation: { status: "stale" },
			reviewVersion: "review-two",
		});
		rerender(page());
		expect(picker).toHaveFocus();
		expect(picker).toHaveTextContent("Choose a currency");
		expect(dialog.getByText("1,070.25")).toBeVisible();
		expect(dialog.getByRole("status")).toHaveTextContent(
			"This account changed. Choose its currency again."
		);
		expect(
			dialog.getByRole("button", { name: "Confirm currency" })
		).toBeDisabled();
	});

	it.each([
		[
			new ConvexError("LEGACY_CURRENCY_REVIEW_STALE"),
			"This account changed. Check its currency again before saving.",
		],
		[new Error("offline"), "Failed to confirm the currency"],
	])("keeps the dialog open when confirming fails: %s", async (error, text) => {
		const user = userEvent.setup();
		showReview(preview);
		mocks.confirmCurrency.mockRejectedValueOnce(error);
		await renderPage();
		const dialog = within(await openCurrency(user));
		await chooseCurrency(user, "Indian Rupee INR");
		await user.click(dialog.getByRole("checkbox", { name: RUPEES_CHECK }));
		await user.click(dialog.getByRole("button", { name: "Confirm currency" }));
		await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(text));
		expect(mocks.report).toHaveBeenCalledWith(error, {
			feature: "accounts",
			operation: "confirm-currency",
		});
		expect(mocks.success).not.toHaveBeenCalled();
		expect(
			dialog.getByRole("button", { name: "Confirm currency" })
		).toBeEnabled();
	});

	it.each([
		[
			{ rowLimit: 50, status: "row_limit" },
			"It has more than 50 entries, too many to check here.",
		],
		[{ status: "invalid_links" }, "Some of its entries can’t be read."],
	])(
		"offers no choice when entries can't all be checked: %j",
		async (review, reason) => {
			const user = userEvent.setup();
			showReview(review);
			await renderPage();
			const dialog = within(await openCurrency(user));
			expect(dialog.getByText("1,075.25")).toBeVisible();
			expect(dialog.getByText(reason)).toBeVisible();
			expect(dialog.queryByRole("combobox")).not.toBeInTheDocument();
		}
	);

	it("starts an expense from this account", async () => {
		await renderPage();
		expect(screen.getByRole("link", { name: "Add expense" })).toHaveAttribute(
			"href",
			"/expenses/new?accountId=account-1"
		);
	});

	it.each([
		["asset", 80, "Opened at $80.00"],
		["asset", 80.000_000_1, "Opened at $80.00"],
		["asset", 50, "Opened at $80.00 · down $30.00 since"],
		["liability", 50, "Opened at $80.00 · $30.00 more owed since"],
		["liability", 90, "Opened at $80.00 · $10.00 less owed since"],
	] as const)(
		"says how a balance moved: %s now at %d",
		async (accountTypeBalanceNature, currentBalance, text) => {
			queryValues({ ...account, accountTypeBalanceNature, currentBalance });
			await renderPage();
			expect(screen.getByText(text)).toBeVisible();
		}
	);

	it("sets the default account with a guarded pending state, then labels it and stops offering it", async () => {
		const user = userEvent.setup();
		let finish: () => void = () => undefined;
		mocks.setDefault.mockReturnValueOnce(
			new Promise<void>((resolve) => {
				finish = resolve;
			})
		);
		const { rerender } = await renderPage();
		await openMenu(user);
		await user.click(screen.getByRole("menuitem", { name: "Make default" }));
		expect(mocks.setDefault).toHaveBeenCalledWith({ accountId: account._id });
		expect(screen.getByRole("button", { name: "More actions" })).toBeDisabled();
		finish();
		await waitFor(() =>
			expect(mocks.success).toHaveBeenCalledWith(
				"Checking is now your default account"
			)
		);
		queryValues(account, { defaultAccountId: account._id });
		rerender(page());
		expect(screen.getByText("Default", { exact: true })).toBeVisible();
		await openMenu(user);
		expect(screen.getByRole("menuitem", { name: "Archive" })).toBeVisible();
		expect(
			screen.queryByRole("menuitem", { name: "Make default" })
		).not.toBeInTheDocument();
	});

	it("reports a failed default update and re-enables actions without changing the displayed preference", async () => {
		const user = userEvent.setup();
		const error = new Error("offline");
		mocks.setDefault.mockRejectedValueOnce(error);
		await renderPage();
		await openMenu(user);
		await user.click(screen.getByRole("menuitem", { name: "Make default" }));
		await waitFor(() =>
			expect(mocks.error).toHaveBeenCalledWith(
				"Failed to update the default account"
			)
		);
		expect(mocks.report).toHaveBeenCalledWith(error, {
			feature: "accounts",
			operation: "set-default",
		});
		expect(screen.getByRole("button", { name: "More actions" })).toBeEnabled();
	});

	it("requires archive confirmation and supports cancellation without a mutation", async () => {
		const user = userEvent.setup();
		await renderPage();
		await chooseArchive(user);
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
		expect(screen.getByRole("button", { name: "More actions" })).toHaveFocus();
		await chooseArchive(user);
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
		await renderPage();
		await chooseArchive(user);
		await user.click(screen.getByRole("button", { name: "Archive account" }));
		await waitFor(() =>
			expect(mocks.error).toHaveBeenCalledWith("Failed to archive account")
		);
		expect(mocks.report).toHaveBeenCalledWith(error, {
			feature: "accounts",
			operation: "archive",
		});
		expect(screen.getByRole("button", { name: "More actions" })).toBeEnabled();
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
			await renderPage();
			expect(screen.getByText("Bank · Money owed")).toBeVisible();
			expect(
				screen.queryByRole("link", { name: "Add expense" })
			).not.toBeInTheDocument();
			expect(
				screen.queryByRole("button", { name: "Transfer" })
			).not.toBeInTheDocument();
			const menu = await openMenu(user);
			expect(
				within(menu)
					.getAllByRole("menuitem")
					.map((item) => item.textContent)
			).toEqual(["Edit account", "Check currency"]);
			await user.keyboard("{Escape}");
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
			expenseId: "expense-1",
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

	it("shows the ledger in order, naming entries without a note by their type", async () => {
		const user = userEvent.setup();
		queryValues({ ...account, currentBalance: 65 });
		mocks.paginated.mockReturnValue({
			loadMore: mocks.loadMore,
			results,
			status: "Exhausted",
		});
		await renderPage();
		expect(screen.getByRole("heading", { name: "Activity" })).toBeVisible();
		const rows = screen.getAllByRole("row").map((row) => row.textContent);
		expect(rows.slice(1)).toEqual([
			"1Jan 3, 2026Transfer outTransfer out-$5.00$65.00",
			"2Jan 2, 2026GroceriesExpense-$10.00$70.00",
			"3Jan 1, 2026Opening balanceOpening balance+$80.00$80.00",
			"3 entries",
		]);
		await user.click(screen.getByRole("button", { name: "Amount" }));
		expect(screen.getByRole("menuitem", { name: "Hide column" })).toBeVisible();
		expect(screen.queryByRole("menuitemradio")).not.toBeInTheDocument();
	});

	it("opens only the entries that come from an expense", async () => {
		const user = userEvent.setup();
		mocks.paginated.mockReturnValue({
			loadMore: mocks.loadMore,
			results,
			status: "Exhausted",
		});
		await renderPage();
		expect(
			screen
				.getAllByRole("button", { name: OPEN_ENTRY })
				.map((button) => button.getAttribute("aria-label"))
		).toEqual(["Open Groceries, Jan 2, 2026"]);
		await user.click(screen.getByText("-$5.00"));
		expect(mocks.queryOnce).not.toHaveBeenCalled();
		await user.click(screen.getByText("Groceries"));
		await waitFor(() =>
			expect(mocks.push).toHaveBeenCalledWith("/expenses/expense-1")
		);
	});

	it.each([
		{ deleted: true, error: new ConvexError("NOT_FOUND") },
		{ deleted: false, error: new Error("offline") },
	])(
		"stays on the page when an expense cannot open, deleted=$deleted",
		async ({ deleted, error }) => {
			const user = userEvent.setup();
			mocks.queryOnce.mockRejectedValueOnce(error);
			mocks.paginated.mockReturnValue({
				loadMore: mocks.loadMore,
				results,
				status: "Exhausted",
			});
			await renderPage();
			await user.click(screen.getByText("Groceries"));
			if (deleted) {
				await waitFor(() =>
					expect(mocks.info).toHaveBeenCalledWith("This expense was deleted")
				);
				expect(mocks.report).not.toHaveBeenCalled();
			} else {
				await waitFor(() =>
					expect(mocks.error).toHaveBeenCalledWith("Failed to open the expense")
				);
				expect(mocks.report).toHaveBeenCalledWith(error, {
					feature: "accounts",
					operation: "open",
				});
			}
			expect(mocks.push).not.toHaveBeenCalled();
		}
	);

	it("lists the ledger on phones without a sort menu", async () => {
		vi.stubGlobal("innerWidth", 390);
		try {
			queryValues({ ...account, currentBalance: 65 });
			mocks.paginated.mockReturnValue({
				loadMore: mocks.loadMore,
				results,
				status: "Exhausted",
			});
			await renderPage();
			const items = screen
				.getAllByRole("listitem")
				.map((item) => item.textContent);
			expect(items).toEqual([
				"Transfer out-$5.00Jan 3, 2026$65.00 balance",
				"Groceries-$10.00Expense · Jan 2, 2026$70.00 balanceOpen Groceries, Jan 2, 2026",
				"Opening balance+$80.00Jan 1, 2026$80.00 balance",
			]);
			expect(
				screen.queryByRole("button", { name: "Sort by" })
			).not.toBeInTheDocument();
		} finally {
			vi.stubGlobal("innerWidth", 1024);
		}
	});

	it("pages through the ledger, fetching older entries before they are needed", async () => {
		const user = userEvent.setup();
		const many = (count: number) =>
			Array.from({ length: count }, (_, index) => ({
				...results[1],
				_id: `expense-${index}`,
				note: `Entry ${index + 1}`,
			}));
		const show = (count: number, status: string) =>
			mocks.paginated.mockReturnValue({
				loadMore: mocks.loadMore,
				results: many(count),
				status,
			});
		show(50, "CanLoadMore");
		const { rerender } = await renderPage();
		expect(mocks.paginated).toHaveBeenCalledWith(
			expect.anything(),
			{ accountId: account._id },
			{ initialNumItems: 50 }
		);
		expect(screen.getByText("Entry 10")).toBeVisible();
		expect(screen.queryByText("Entry 11")).not.toBeInTheDocument();
		expect(screen.getByText("50+ entries")).toBeVisible();
		expect(screen.getByText("Page 1")).toBeVisible();
		const next = screen.getByRole("button", { name: "Next" });
		await user.click(next);
		await user.click(next);
		await user.click(next);
		expect(mocks.loadMore).not.toHaveBeenCalled();
		await user.click(next);
		expect(screen.getByText("Page 5")).toBeVisible();
		expect(mocks.loadMore).toHaveBeenCalledExactlyOnceWith(50);
		expect(next).toBeDisabled();
		// The entries that arrive leave the reader where they are.
		show(55, "Exhausted");
		rerender(page());
		expect(screen.getByText("Page 5 of 6")).toBeVisible();
		expect(screen.getByText("Entry 41")).toBeVisible();
		expect(screen.getByText("55 entries")).toBeVisible();
		await user.click(next);
		expect(screen.getByText("Entry 55")).toBeVisible();
	});

	const showLedger = (
		transactions: Record<string, unknown>[] = results,
		status = "Exhausted"
	) =>
		mocks.paginated.mockReturnValue({
			loadMore: mocks.loadMore,
			results: transactions,
			status,
		});
	const entries = () =>
		screen
			.getAllByRole("row")
			.slice(1, -1)
			.map((row) => row.textContent);
	const searchBox = () =>
		screen.getByRole("searchbox", { name: "Search activity..." });

	it.each([
		["grocer", "Groceries"],
		["TRANSFER", "Transfer out"],
		["Jan 3", "Transfer out"],
		["80", "Opening balance"],
	])("finds entries by note, type, date or amount: %s", async (text, match) => {
		const user = userEvent.setup();
		showLedger();
		await renderPage();
		await user.type(searchBox(), text);
		expect(entries()).toEqual([expect.stringContaining(match)]);
		expect(screen.getByText("1 entry")).toBeVisible();
	});

	it.each([1024, 390])(
		"stresses only the current balance at %dpx, also while filtered",
		async (width) => {
			vi.stubGlobal("innerWidth", width);
			try {
				queryValues({ ...account, currentBalance: 65 });
				showLedger();
				const { unmount } = await renderPage();
				const balance = (text: string) =>
					screen.getAllByText(new RegExp(`^\\${text}( balance)?$`)).at(-1);
				expect(balance("$65.00")).toHaveClass("font-semibold");
				expect(balance("$70.00")).not.toHaveClass("font-semibold");
				unmount();
				await renderPage("?type=expense");
				expect(balance("$70.00")).not.toHaveClass("font-semibold");
			} finally {
				vi.stubGlobal("innerWidth", 1024);
			}
		}
	);

	it("adds balances up by date when an entry was added later for an earlier day", async () => {
		queryValues({ ...account, currentBalance: 60 });
		const backdated = {
			...results[1],
			_id: "backdated",
			amount: -5,
			balanceAfter: 60,
			note: "Parking",
		};
		showLedger([results[0], backdated, results[1], results[2]]);
		const { unmount } = await renderPage();
		expect(entries()).toEqual([
			"1Jan 3, 2026Transfer outTransfer out-$5.00$60.00",
			"2Jan 2, 2026ParkingExpense-$5.00$65.00",
			"3Jan 2, 2026GroceriesExpense-$10.00$70.00",
			"4Jan 1, 2026Opening balanceOpening balance+$80.00$80.00",
		]);
		expect(screen.getAllByText("$60.00").at(-1)).toHaveClass("font-semibold");
		expect(screen.getByText("$65.00")).not.toHaveClass("font-semibold");
		unmount();
		await renderPage("?type=expense");
		expect(entries()).toEqual([
			expect.stringContaining("$65.00"),
			expect.stringContaining("$70.00"),
		]);
	});

	const transfers = [
		{
			...results[0],
			note: "Emergency fund",
			otherAccount: { _id: "account-2", name: "Savings" },
		},
		{
			...results[0],
			_id: "transfer-in",
			amount: 5,
			otherAccount: { _id: "account-3", name: "Wallet" },
			type: "transfer_in",
		},
		results[2],
	];

	it("names the other account of a transfer and opens it", async () => {
		const user = userEvent.setup();
		queryValues({ ...account, currentBalance: 80 });
		showLedger(transfers);
		await renderPage();
		expect(entries()).toEqual([
			"1Jan 3, 2026Emergency fund · to SavingsTransfer out-$5.00$80.00",
			"2Jan 3, 2026Transfer from WalletTransfer in+$5.00$85.00",
			"3Jan 1, 2026Opening balanceOpening balance+$80.00$80.00",
		]);
		await user.click(
			screen.getByRole("button", {
				name: "Open Emergency fund · to Savings, Jan 3, 2026",
			})
		);
		expect(mocks.push).toHaveBeenLastCalledWith("/accounts/account-2");
		await user.click(screen.getByText("Transfer from Wallet"));
		expect(mocks.push).toHaveBeenLastCalledWith("/accounts/account-3");
		expect(mocks.queryOnce).not.toHaveBeenCalled();
		await user.type(searchBox(), "savings");
		expect(entries()).toEqual([expect.stringContaining("Emergency fund")]);
	});

	it("names the other account under a transfer's note on phones", async () => {
		vi.stubGlobal("innerWidth", 390);
		try {
			queryValues({ ...account, currentBalance: 80 });
			showLedger(transfers);
			await renderPage();
			expect(
				screen.getAllByRole("listitem").map((item) => item.textContent)
			).toEqual([
				"Emergency fund-$5.00to Savings · Jan 3, 2026$80.00 balanceOpen Emergency fund · to Savings, Jan 3, 2026",
				"Transfer from Wallet+$5.00Jan 3, 2026$85.00 balanceOpen Transfer from Wallet, Jan 3, 2026",
				"Opening balance+$80.00Jan 1, 2026$80.00 balance",
			]);
		} finally {
			vi.stubGlobal("innerWidth", 1024);
		}
	});

	it("offers a way back when nothing matches", async () => {
		const user = userEvent.setup();
		showLedger();
		await renderPage("?type=expense");
		await user.type(searchBox(), "rent");
		expect(screen.getByText("No matching entries")).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Clear filters" }));
		expect(entries()).toHaveLength(3);
		expect(searchBox()).toHaveValue("");
	});

	it("filters by type and by date, one removable at a time", async () => {
		const user = userEvent.setup();
		showLedger();
		await renderPage("?from=2026-01-02&to=2026-01-03");
		expect(entries()).toHaveLength(2);
		await user.click(screen.getByRole("combobox", { name: "Type" }));
		await user.click(screen.getByRole("option", { name: "Expense" }));
		expect(entries()).toEqual([expect.stringContaining("Groceries")]);
		await user.click(
			screen.getByRole("button", { name: "Remove date filter" })
		);
		expect(entries()).toEqual([expect.stringContaining("Groceries")]);
		await user.click(
			screen.getByRole("button", { name: "Remove type filter" })
		);
		expect(entries()).toHaveLength(3);
		expect(
			screen.queryByRole("button", { name: "Clear all" })
		).not.toBeInTheDocument();
	});

	it("explains an impossible date range instead of loading for it", async () => {
		showLedger(results, "CanLoadMore");
		await renderPage("?from=2026-02-01&to=2026-01-01");
		expect(screen.getByText("Through must be on or after From.")).toBeVisible();
		expect(mocks.loadMore).not.toHaveBeenCalled();
	});

	it("looks through older entries until a search finds enough", async () => {
		const user = userEvent.setup();
		showLedger(results, "CanLoadMore");
		const { rerender } = await renderPage();
		mocks.loadMore.mockClear();
		await user.type(searchBox(), "rent");
		expect(mocks.loadMore).toHaveBeenCalledWith(100);
		expect(screen.getByRole("status")).toHaveTextContent(
			"Looking through older entries…"
		);
		expect(screen.queryByText("No matching entries")).not.toBeInTheDocument();
		showLedger(
			[...results, { ...results[1], _id: "rent", note: "Rent" }],
			"Exhausted"
		);
		rerender(page());
		expect(entries()).toEqual([expect.stringContaining("Rent")]);
		expect(screen.queryByRole("status")).not.toBeInTheDocument();
	});

	it("stops looking once it is past the start of the date range", async () => {
		showLedger(results, "CanLoadMore");
		await renderPage("?from=2026-01-02");
		expect(entries()).toHaveLength(2);
		expect(mocks.loadMore).not.toHaveBeenCalled();
	});

	it("goes back to the first page when the filters change", async () => {
		const user = userEvent.setup();
		showLedger(
			Array.from({ length: 70 }, (_, index) => ({
				...results[1],
				_id: `expense-${index}`,
				note: `Entry ${index + 1}`,
			}))
		);
		await renderPage();
		await user.click(screen.getByRole("button", { name: "Next" }));
		expect(screen.getByText("Page 2 of 7")).toBeVisible();
		await user.type(searchBox(), "Entry");
		expect(screen.getByText("Page 1 of 7")).toBeVisible();
		expect(entries()).toHaveLength(10);
		expect(mocks.loadMore).not.toHaveBeenCalled();
	});

	it("keeps the reader's place while an expense is open over the page", async () => {
		const user = userEvent.setup();
		showLedger([
			...Array.from({ length: 15 }, (_, index) => ({
				...results[1],
				_id: `expense-${index}`,
			})),
			...results,
		]);
		const { rerender } = await renderPage("?type=expense");
		await user.click(screen.getByRole("button", { name: "Next" }));
		expect(screen.getByText("Page 2 of 2")).toBeVisible();
		mocks.location = { pathname: "/expenses/expense-1", search: "" };
		rerender(page(""));
		expect(screen.getByText("Page 2 of 2")).toBeVisible();
		expect(screen.getByText("16 entries")).toBeVisible();
		// Back on the page, the filters take a moment to follow the URL.
		mocks.location = {
			pathname: "/accounts/account-1",
			search: "?type=expense",
		};
		rerender(page(""));
		expect(screen.getByText("Page 2 of 2")).toBeVisible();
		rerender(page("?type=expense"));
		expect(screen.getByText("Page 2 of 2")).toBeVisible();
		expect(screen.getByText("16 entries")).toBeVisible();
	});
});
