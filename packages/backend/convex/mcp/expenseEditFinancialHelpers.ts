import type { Doc, Id } from "../_generated/dataModel";
import type { SupportedCurrency } from "../domain/currencies";
import {
	assertCompatibleCurrency,
	sumDerivedAmounts,
	verifyCurrency,
	verifyMoney,
} from "../domain/money";
import { forEachSequential } from "../lib/async";
import { cycleDateSchema } from "./cycleContracts";
import {
	type ExpenseEditProposal,
	MAX_DATED_EXPENSE_ENTRIES,
} from "./expenseEditContracts";
import {
	type ExpenseEditContext,
	editReference,
	editRevision,
	nextEditRevision,
	ownedEditReference,
	rejectExpenseEdit,
} from "./expenseEditValidationHelpers";

export const MAX_EXPENSE_EDIT_LEDGER_ROWS = 1000;
type AmountsByDay = Map<string, number[]>;
interface DatedCharge {
	amount: number;
	date: string;
}

/** Validate the entire source range, never assume an assigned legacy expense was debited. */
const verifiedLedgerByAccount = async (
	ctx: ExpenseEditContext,
	expense: Doc<"expenses">,
	currency: SupportedCurrency,
	deps: unknown[]
) => {
	const rows = await ctx.db
		.query("account_transactions")
		.withIndex("by_expenseId", (q) => q.eq("expenseId", expense._id))
		.take(MAX_EXPENSE_EDIT_LEDGER_ROWS + 1);
	if (rows.length > MAX_EXPENSE_EDIT_LEDGER_ROWS) {
		return rejectExpenseEdit("RESOURCE_LIMIT_EXCEEDED");
	}
	deps.push(rows);
	const records = new Map<Id<"accounts">, AmountsByDay>();
	await forEachSequential(rows, async (row) => {
		if (
			row.userId !== expense.userId ||
			row.type !== "expense" ||
			row.transferId !== undefined ||
			!cycleDateSchema.safeParse(row.date).success
		) {
			return rejectExpenseEdit("DATA_INTEGRITY_ERROR");
		}
		assertCompatibleCurrency(currency, row.currencySnapshot);
		let days = records.get(row.accountId);
		if (!days) {
			const account = await ownedEditReference(
				ctx,
				"accounts",
				row.accountId,
				expense.userId,
				deps
			);
			editReference(account);
			const accountType = await ownedEditReference(
				ctx,
				"account_types",
				account.accountTypeId,
				expense.userId,
				deps
			);
			editReference(accountType);
			assertCompatibleCurrency(currency, account.currency);
			days = new Map();
			records.set(row.accountId, days);
		}
		verifyMoney({ amount: row.amount, currency });
		const amounts = days.get(row.date) ?? [];
		amounts.push(row.amount);
		days.set(row.date, amounts);
	});
	for (const [accountId, days] of records) {
		const expected = accountId === expense.accountId ? -expense.amount : 0;
		if (
			sumDerivedAmounts(Array.from(days.values()).flat(), currency) !== expected
		) {
			return rejectExpenseEdit("DATA_INTEGRITY_ERROR");
		}
	}
	if (expense.accountId && !records.has(expense.accountId)) {
		return rejectExpenseEdit("DATA_INTEGRITY_ERROR");
	}
	return records;
};

/** As in native expense corrections, neutralize old days before charging the target day. */
const datedAdjustments = (
	recorded: AmountsByDay | undefined,
	charge: DatedCharge | null,
	currency: SupportedCurrency
) => {
	const dates = Array.from(recorded?.keys() ?? [])
		.filter((date) => date !== charge?.date)
		.sort();
	if (charge) {
		dates.push(charge.date);
	}
	const ledgerEntries: DatedCharge[] = [];
	for (const date of dates) {
		const prior = sumDerivedAmounts(recorded?.get(date) ?? [], currency);
		const target = charge?.date === date ? -charge.amount : 0;
		const amount = sumDerivedAmounts([target, -prior], currency);
		if (amount !== 0) {
			ledgerEntries.push({ amount, date });
		}
	}
	if (ledgerEntries.length > MAX_DATED_EXPENSE_ENTRIES) {
		return rejectExpenseEdit("RESOURCE_LIMIT_EXCEEDED");
	}
	return ledgerEntries;
};

export const resolveExpenseEditBalances = async (
	ctx: ExpenseEditContext,
	expense: Doc<"expenses">,
	charge: DatedCharge | null,
	beforeAccount: Doc<"accounts"> | null,
	afterAccount: Doc<"accounts"> | null,
	deps: unknown[]
): Promise<ExpenseEditProposal["balances"]> => {
	const currency = verifyCurrency(expense.currencySnapshot);
	if (expense.amount <= 0 || (charge && charge.amount <= 0)) {
		return rejectExpenseEdit("MONEY_AMOUNT_INVALID");
	}
	verifyMoney({ amount: expense.amount, currency });
	if (charge) {
		verifyMoney({ amount: charge.amount, currency });
	}
	const accounts = new Map<Id<"accounts">, Doc<"accounts">>();
	for (const account of [beforeAccount, afterAccount]) {
		if (account) {
			assertCompatibleCurrency(currency, account.currency);
			accounts.set(account._id, account);
		}
	}
	const recorded = await verifiedLedgerByAccount(ctx, expense, currency, deps);
	for (const [accountId, days] of recorded) {
		// A zero lifetime net may still contain a debit/credit on different days.
		// Never silently fix or leave those effects on an account outside the review.
		if (
			!accounts.has(accountId) &&
			Array.from(days.values()).some(
				(amounts) => sumDerivedAmounts(amounts, currency) !== 0
			)
		) {
			return rejectExpenseEdit("DATA_INTEGRITY_ERROR");
		}
	}
	const balances: ExpenseEditProposal["balances"] = [];
	for (const account of accounts.values()) {
		const ledgerEntries = datedAdjustments(
			recorded.get(account._id),
			account._id === afterAccount?._id ? charge : null,
			currency
		);
		if (ledgerEntries.length === 0) {
			continue;
		}
		const delta = sumDerivedAmounts(
			ledgerEntries.map(({ amount }) => amount),
			currency
		);
		const before = verifyMoney({
			amount: account.currentBalance,
			currency,
		}).amount;
		const after = ledgerEntries.reduce(
			(balance, { amount }) => sumDerivedAmounts([balance, amount], currency),
			before
		);
		const revision = editRevision(account.revision);
		balances.push({
			accountId: account._id,
			after,
			before,
			currency,
			delta,
			expectedRevision: revision,
			ledgerEntries,
			resultingRevision: nextEditRevision(revision),
		});
	}
	return balances;
};
