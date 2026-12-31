// @vitest-environment jsdom

import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { format, subDays } from "date-fns";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ResolvedAccount } from "@/lib/accounts";
import { AccountActionDialogs } from "./account-actions";

const mocks = vi.hoisted(() => ({
	adjust: vi.fn(),
	adjustmentContext: vi.fn(),
	error: vi.fn(),
	info: vi.fn(),
	push: vi.fn(),
	report: vi.fn(),
	success: vi.fn(),
	transfer: vi.fn(),
}));
vi.mock("convex/react", () => ({
	useMutation: (reference: Parameters<typeof getFunctionName>[0]) =>
		getFunctionName(reference) === "accounts:updateBalance"
			? mocks.adjust
			: mocks.transfer,
	useQuery: (reference: Parameters<typeof getFunctionName>[0]) => {
		if (getFunctionName(reference) === "accounts:getBalanceAdjustmentContext") {
			return mocks.adjustmentContext();
		}
		throw new Error("Unexpected query");
	},
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("sonner", () => ({
	toast: { error: mocks.error, info: mocks.info, success: mocks.success },
}));
vi.mock("@/lib/report-error", () => ({ reportError: mocks.report }));

const source: ResolvedAccount = {
	_creationTime: 1,
	_id: "checking" as Id<"accounts">,
	accountTypeBalanceNature: "asset",
	accountTypeColor: null,
	accountTypeIcon: "landmark",
	accountTypeId: "type-1" as Id<"account_types">,
	accountTypeName: "Bank",
	createdAt: 1,
	currentBalance: 100,
	isArchived: false,
	name: "Checking",
	startingBalance: 100,
	userId: "user-1" as Id<"users">,
};
const savings: ResolvedAccount = {
	...source,
	_id: "savings" as Id<"accounts">,
	accountTypeColor: "#14B8A6",
	accountTypeIcon: null,
	currentBalance: 40,
	name: "Savings",
};
const card: ResolvedAccount = {
	...source,
	_id: "card" as Id<"accounts">,
	accountTypeBalanceNature: "liability",
	accountTypeName: "Credit card",
	currentBalance: -192.14,
	name: "Card",
};
const wallet: ResolvedAccount = {
	...savings,
	_id: "wallet" as Id<"accounts">,
	name: "Wallet",
};
const archived: ResolvedAccount = {
	...savings,
	_id: "old" as Id<"accounts">,
	isArchived: true,
	name: "Old savings",
};
const accounts = [source, savings, wallet, archived];
const CURRENT_BALANCE = /^Spendly has/;
const DATE_FIELD = /^Date:/;
const YESTERDAY = format(subDays(new Date(), 1), "yyyy-MM-dd");
const RESULTING_BALANCE = /The resulting balance will be/;
const INELIGIBLE_DESTINATIONS = /Checking|Old savings/;
const renderActions = (
	account = source,
	candidates = accounts,
	currency = "USD"
) =>
	render(
		<AccountActionDialogs
			account={account}
			accounts={candidates}
			defaultCurrency={currency}
		/>
	);

beforeEach(() => {
	vi.clearAllMocks();
	mocks.adjust.mockResolvedValue(undefined);
	mocks.adjustmentContext.mockReturnValue({ status: "legacy" });
	mocks.transfer.mockResolvedValue(undefined);
});

describe("AccountActionDialogs", () => {
	it("does not expose money-changing actions on archived accounts", () => {
		renderActions(archived);
		expect(screen.queryByRole("button")).not.toBeInTheDocument();
		expect(mocks.adjust).not.toHaveBeenCalled();
		expect(mocks.transfer).not.toHaveBeenCalled();
	});

	it("cancels adjustments and transfers without mutations", async () => {
		const user = userEvent.setup();
		renderActions();
		await user.click(screen.getByRole("button", { name: "Adjust balance" }));
		expect(
			screen.getByRole("dialog", { name: "Adjust Checking" })
		).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Cancel" }));
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "Transfer" }));
		await user.keyboard("{Escape}");
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		expect(mocks.adjust).not.toHaveBeenCalled();
		expect(mocks.transfer).not.toHaveBeenCalled();
	});

	it("validates an empty balance, shows projected adjustments and records negative balances with trimmed notes", async () => {
		const user = userEvent.setup();
		renderActions();
		await user.click(screen.getByRole("button", { name: "Adjust balance" }));
		const balance = screen.getByLabelText("Actual balance (USD)");
		expect(balance).toHaveValue(100);
		await user.clear(balance);
		await user.click(screen.getByRole("button", { name: "Update balance" }));
		expect(screen.getByText("Enter a valid account balance.")).toBeVisible();
		expect(balance).toHaveAttribute("aria-invalid", "true");
		expect(mocks.adjust).not.toHaveBeenCalled();
		await user.type(balance, "150");
		expect(screen.getByText(CURRENT_BALANCE)).toHaveTextContent(
			"Spendly has $100.00. This adds $50.00."
		);
		await user.clear(balance);
		await user.type(balance, "-20.25");
		expect(
			screen.getByText("This account will have a negative balance")
		).toBeVisible();
		expect(screen.getByText(RESULTING_BALANCE)).toHaveTextContent("-$20.25");
		await user.click(screen.getByRole("button", { name: DATE_FIELD }));
		await user.click(screen.getByRole("button", { name: "Yesterday" }));
		await user.type(
			screen.getByLabelText("Note (optional)"),
			"  Bank correction  "
		);
		await user.click(screen.getByRole("button", { name: "Update balance" }));
		await waitFor(() =>
			expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
		);
		expect(mocks.adjust).toHaveBeenCalledWith({
			accountId: source._id,
			date: YESTERDAY,
			newBalance: -20.25,
			note: "Bank correction",
		});
		expect(mocks.success).toHaveBeenCalledWith("Balance updated", {
			description: "Checking now matches -$20.25.",
		});
	});

	it("shows and submits the saved currency, not the current preference", async () => {
		const user = userEvent.setup();
		mocks.adjustmentContext.mockReturnValue({
			amount: 100,
			currency: "USD",
			status: "recorded",
		});
		renderActions(source, accounts, "EUR");
		await user.click(screen.getByRole("button", { name: "Adjust balance" }));
		const balance = screen.getByLabelText("Actual balance (USD)");
		expect(balance).toHaveValue(100);
		expect(screen.getByRole("dialog")).toHaveAccessibleDescription(
			"Enter the balance your bank or wallet shows. Spendly records the difference. This account is in USD."
		);
		expect(
			screen.queryByLabelText("Actual balance (EUR)")
		).not.toBeInTheDocument();
		await user.clear(balance);
		await user.type(balance, "75");
		await user.click(screen.getByRole("button", { name: "Update balance" }));
		expect(mocks.adjust).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({
				expectedRecordedCurrency: "USD",
				newBalance: 75,
			})
		);
		expect(mocks.success).toHaveBeenCalledWith("Balance updated", {
			description: "Checking now matches $75.00.",
		});
	});

	it("discards the draft if the recorded unit changes and reports a stale save", async () => {
		const user = userEvent.setup();
		mocks.adjustmentContext.mockReturnValue({
			amount: 100,
			currency: "USD",
			status: "recorded",
		});
		const { rerender } = renderActions();
		await user.click(screen.getByRole("button", { name: "Adjust balance" }));
		const usd = screen.getByLabelText("Actual balance (USD)");
		await user.clear(usd);
		await user.type(usd, "75");
		mocks.adjustmentContext.mockReturnValue({
			amount: 150,
			currency: "JPY",
			status: "recorded",
		});
		rerender(
			<AccountActionDialogs
				account={source}
				accounts={accounts}
				defaultCurrency="USD"
			/>
		);
		const jpy = screen.getByLabelText("Actual balance (JPY)");
		expect(jpy).toHaveValue(150);
		expect(jpy).toHaveAttribute("step", "1");
		await user.clear(jpy);
		await user.type(jpy, "140");
		mocks.adjust.mockRejectedValueOnce(
			new ConvexError("BALANCE_ADJUSTMENT_CURRENCY_CHANGED")
		);
		await user.click(screen.getByRole("button", { name: "Update balance" }));
		await waitFor(() =>
			expect(mocks.error).toHaveBeenCalledWith(
				"This account’s currency changed. Open Adjust balance again before saving."
			)
		);
		expect(mocks.success).not.toHaveBeenCalled();
	});

	it("does not show a preferred-currency form while saved evidence is loading or unusable", async () => {
		const user = userEvent.setup();
		mocks.adjustmentContext.mockReturnValue(undefined);
		const { rerender } = renderActions();
		await user.click(screen.getByRole("button", { name: "Adjust balance" }));
		expect(screen.getByRole("status")).toHaveTextContent(
			"Checking saved balance"
		);
		expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
		mocks.adjustmentContext.mockReturnValue({ status: "blocked" });
		rerender(
			<AccountActionDialogs
				account={source}
				accounts={accounts}
				defaultCurrency="USD"
			/>
		);
		expect(screen.getByRole("alert")).toHaveTextContent(
			"This balance can’t be adjusted"
		);
		expect(
			screen.queryByRole("button", { name: "Update balance" })
		).not.toBeInTheDocument();
	});

	it.each([
		{ change: "adds $2.86 to", entered: "195", newBalance: -195 },
		{ change: "takes $92.14 off", entered: "100", newBalance: -100 },
		{ change: "takes $192.14 off", entered: "0", newBalance: 0 },
		// Paid more than was owed, so the bank owes the difference.
		{ change: "takes $212.14 off", entered: "-20", newBalance: 20 },
	])(
		"takes $entered owed on a card as it is on the statement",
		async ({ change, entered, newBalance }) => {
			const user = userEvent.setup();
			renderActions(card, [...accounts, card]);
			await user.click(screen.getByRole("button", { name: "Adjust balance" }));
			const owed = screen.getByLabelText("Amount owed (USD)");
			expect(owed).toHaveValue(192.14);
			// Typing replaces what is filled in.
			await user.keyboard(entered);
			expect(owed).toHaveAccessibleDescription(
				`Spendly has $192.14 owed. This ${change} what you owe.`
			);
			expect(
				screen.queryByText("This account will have a negative balance")
			).toBeNull();
			await user.click(screen.getByRole("button", { name: "Update balance" }));
			await waitFor(() =>
				expect(mocks.adjust).toHaveBeenCalledWith(
					expect.objectContaining({ newBalance })
				)
			);
		}
	);

	it("does not take a rounding error for a difference", async () => {
		const user = userEvent.setup();
		renderActions({ ...card, currentBalance: -0.1 - 0.2 });
		await user.click(screen.getByRole("button", { name: "Adjust balance" }));
		expect(screen.getByLabelText("Amount owed (USD)")).toHaveValue(0.3);
		await user.click(screen.getByRole("button", { name: "Update balance" }));
		expect(mocks.info).toHaveBeenCalled();
		expect(mocks.adjust).not.toHaveBeenCalled();
	});

	it("says what a card owes when transferring, without warning about it", async () => {
		const user = userEvent.setup();
		renderActions(card, [...accounts, card]);
		await user.click(screen.getByRole("button", { name: "Transfer" }));
		await user.type(screen.getByLabelText("Amount (USD)"), "10");
		expect(screen.getByText("In Card: $192.14 owed")).toBeVisible();
		expect(screen.queryByText(RESULTING_BALANCE)).toBeNull();
	});

	it("pays what a card owes from another account", async () => {
		const user = userEvent.setup();
		renderActions(card, [...accounts, card]);
		await user.click(screen.getByRole("button", { name: "Pay bill" }));
		expect(screen.getByRole("dialog", { name: "Pay Card" })).toBeVisible();
		const amount = screen.getByLabelText("Amount (USD)");
		expect(amount).toHaveValue(192.14);
		expect(amount).toHaveAccessibleDescription(
			"You owe $192.14. This pays it off."
		);

		await user.click(screen.getByRole("button", { name: "Record payment" }));
		expect(screen.getByText("Choose the account you pay from.")).toBeVisible();
		expect(mocks.transfer).not.toHaveBeenCalled();

		await user.click(screen.getByRole("combobox", { name: "Pay from" }));
		await user.click(
			screen.getByRole("option", { name: "Checking · Bank · $100.00" })
		);
		expect(
			screen.getByText("Checking will have a negative balance")
		).toBeVisible();

		await user.clear(amount);
		await user.type(amount, "92.14");
		expect(amount).toHaveAccessibleDescription(
			"You owe $192.14. This leaves $100.00 owed."
		);
		expect(screen.queryByText(RESULTING_BALANCE)).toBeNull();
		await user.click(screen.getByRole("button", { name: "Record payment" }));
		await waitFor(() =>
			expect(mocks.transfer).toHaveBeenCalledWith(
				expect.objectContaining({
					amount: 92.14,
					fromAccountId: source._id,
					toAccountId: card._id,
				})
			)
		);
		expect(mocks.success).toHaveBeenCalledWith(
			"Payment recorded",
			expect.objectContaining({
				description: "$92.14 moved from Checking to Card (Credit card).",
			})
		);
	});

	it.each([
		{ after: "$10.00", balance: 0, now: "Nothing is owed right now." },
		{ after: "$30.00", balance: 20, now: "$20.00 in credit." },
	])(
		"fills in no payment when nothing is owed: $now",
		async ({ after, balance, now }) => {
			const user = userEvent.setup();
			renderActions({ ...card, currentBalance: balance });
			await user.click(screen.getByRole("button", { name: "Pay bill" }));
			const amount = screen.getByLabelText("Amount (USD)");
			expect(amount).toHaveValue(null);
			expect(amount).toHaveAccessibleDescription(now);
			await user.type(amount, "10");
			expect(amount).toHaveAccessibleDescription(
				`${now} This leaves ${after} in credit.`
			);
		}
	);

	it("offers to pay a bill only where money is owed", () => {
		renderActions();
		expect(screen.getByRole("button", { name: "Transfer" })).toBeVisible();
		expect(screen.queryByRole("button", { name: "Pay bill" })).toBeNull();
	});

	it("closes unchanged balances with an informational toast instead of a ledger write", async () => {
		const user = userEvent.setup();
		renderActions();
		await user.click(screen.getByRole("button", { name: "Adjust balance" }));
		await user.click(screen.getByRole("button", { name: "Update balance" }));
		expect(mocks.info).toHaveBeenCalledWith(
			"The account balance already matches"
		);
		expect(mocks.adjust).not.toHaveBeenCalled();
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
	});

	it("disables adjustment actions while pending and recovers after an actionable failure", async () => {
		const user = userEvent.setup();
		let reject: (error: Error) => void = () => undefined;
		mocks.adjust.mockReturnValueOnce(
			new Promise((_, rejectPromise) => {
				reject = rejectPromise;
			})
		);
		renderActions();
		await user.click(screen.getByRole("button", { name: "Adjust balance" }));
		await user.clear(screen.getByLabelText("Actual balance (USD)"));
		await user.type(screen.getByLabelText("Actual balance (USD)"), "0");
		await user.click(screen.getByRole("button", { name: "Update balance" }));
		expect(mocks.adjust).toHaveBeenCalledWith(
			expect.objectContaining({ newBalance: 0, note: undefined })
		);
		expect(
			screen.getByRole("button", { name: "Update balance" })
		).toBeDisabled();
		expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
		const error = new Error("ACCOUNT_ARCHIVED");
		reject(error);
		await waitFor(() =>
			expect(mocks.error).toHaveBeenCalledWith(
				"This account is archived. Reactivate it before changing its balance."
			)
		);
		expect(mocks.report).toHaveBeenCalledWith(error, {
			feature: "accounts",
			operation: "adjust-balance",
		});
		expect(
			screen.getByRole("button", { name: "Update balance" })
		).toBeEnabled();
		expect(screen.getByRole("dialog")).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Update balance" }));
		await waitFor(() =>
			expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
		);
	});

	it("requires a positive amount and eligible destination, warns about overdrafts and records a transfer", async () => {
		const user = userEvent.setup();
		renderActions();
		await user.click(screen.getByRole("button", { name: "Transfer" }));
		await user.click(screen.getByRole("button", { name: "Record transfer" }));
		expect(
			screen.getByText("Enter an amount greater than zero.")
		).toBeVisible();
		expect(screen.getByText("Choose a destination account.")).toBeVisible();
		expect(mocks.transfer).not.toHaveBeenCalled();
		await user.click(screen.getByLabelText("Destination account"));
		expect(screen.getAllByRole("option")).toHaveLength(2);
		expect(
			screen.getByRole("option", { name: "Wallet · Bank · $40.00" })
		).toBeVisible();
		expect(
			screen.getByRole("option", { name: "Savings · Bank · $40.00" })
		).toBeVisible();
		expect(
			screen.queryByRole("option", { name: INELIGIBLE_DESTINATIONS })
		).not.toBeInTheDocument();
		await user.click(
			screen.getByRole("option", { name: "Savings · Bank · $40.00" })
		);
		expect(
			screen.queryByText("Choose a destination account.")
		).not.toBeInTheDocument();
		await user.type(screen.getByLabelText("Amount (USD)"), "125.50");
		expect(
			screen.queryByText("Enter an amount greater than zero.")
		).not.toBeInTheDocument();
		expect(screen.getByText(RESULTING_BALANCE)).toHaveTextContent("-$25.50");
		await user.click(screen.getByRole("button", { name: DATE_FIELD }));
		await user.click(screen.getByRole("button", { name: "Yesterday" }));
		await user.type(
			screen.getByLabelText("Note (optional)"),
			"  Emergency fund  "
		);
		await user.click(screen.getByRole("button", { name: "Record transfer" }));
		await waitFor(() =>
			expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
		);
		expect(mocks.transfer).toHaveBeenCalledWith({
			amount: 125.5,
			date: YESTERDAY,
			fromAccountId: source._id,
			note: "Emergency fund",
			toAccountId: savings._id,
		});
		expect(mocks.success).toHaveBeenCalledWith(
			"Transfer recorded",
			expect.objectContaining({
				action: { label: "View Savings", onClick: expect.any(Function) },
				description: "$125.50 moved from Checking to Savings (Bank).",
			})
		);
		const toastOptions = mocks.success.mock.calls[0][1] as {
			action: { onClick: () => void };
		};
		toastOptions.action.onClick();
		expect(mocks.push).toHaveBeenCalledWith("/accounts/savings");
	});

	it("explains unavailable destinations when only the source and archived accounts exist", async () => {
		const user = userEvent.setup();
		renderActions(source, [source, archived]);
		await user.click(screen.getByRole("button", { name: "Transfer" }));
		expect(
			screen.getByText("Create another active account before transferring.")
		).toBeVisible();
		expect(
			screen.getByRole("button", { name: "Record transfer" })
		).toBeDisabled();
		expect(screen.getByLabelText("Amount (USD)")).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Cancel" }));
		expect(mocks.transfer).not.toHaveBeenCalled();
	});

	it("disables transfer actions while pending, omits blank notes and preserves fields after failure", async () => {
		const user = userEvent.setup();
		let reject: (error: Error) => void = () => undefined;
		mocks.transfer.mockReturnValueOnce(
			new Promise((_, rejectPromise) => {
				reject = rejectPromise;
			})
		);
		renderActions();
		await user.click(screen.getByRole("button", { name: "Transfer" }));
		await user.click(screen.getByLabelText("Destination account"));
		await user.click(
			screen.getByRole("option", { name: "Savings · Bank · $40.00" })
		);
		await user.type(screen.getByLabelText("Amount (USD)"), "10");
		await user.click(screen.getByRole("button", { name: "Record transfer" }));
		expect(mocks.transfer).toHaveBeenCalledWith(
			expect.objectContaining({ amount: 10, note: undefined })
		);
		expect(
			screen.getByRole("button", { name: "Record transfer" })
		).toBeDisabled();
		expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
		const error = new Error("offline");
		reject(error);
		await waitFor(() =>
			expect(mocks.error).toHaveBeenCalledWith("Failed to record the transfer")
		);
		expect(mocks.report).toHaveBeenCalledWith(error, {
			feature: "accounts",
			operation: "transfer",
		});
		expect(
			screen.getByRole("button", { name: "Record transfer" })
		).toBeEnabled();
		expect(screen.getByLabelText("Amount (USD)")).toHaveValue(10);
		await user.click(screen.getByRole("button", { name: "Record transfer" }));
		await waitFor(() =>
			expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
		);
	});
});
