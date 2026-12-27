import type { Doc, Id } from "../_generated/dataModel";
import {
	assertCompatibleCurrency,
	sumDerivedAmounts,
	verifyCurrency,
	verifyMoney,
} from "../domain/money";
import type { ExpenseEditProposal } from "./expenseEditContracts";
import {
	type ExpenseEditContext,
	editReference,
	editRevision,
	nextEditRevision,
	ownedEditReference,
	rejectExpenseEdit,
} from "./expenseEditValidationHelpers";

export const MAX_EXPENSE_EDIT_LEDGER_ROWS = 1000;
/** Validate the whole source range, never presume that an assigned legacy expense was debited. */
const verifyOriginalDebit = async (
	ctx: ExpenseEditContext,
	expense: Doc<"expenses">,
	currency: string,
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
	const nets = new Map<Id<"accounts">, number[]>();
	const verifiedAccounts = new Set<Id<"accounts">>();
	for (const row of rows) {
		if (
			row.userId !== expense.userId ||
			row.type !== "expense" ||
			row.transferId !== undefined
		) {
			return rejectExpenseEdit("DATA_INTEGRITY_ERROR");
		}
		assertCompatibleCurrency(currency, row.currencySnapshot);
		if (!verifiedAccounts.has(row.accountId)) {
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
			verifiedAccounts.add(row.accountId);
		}
		verifyMoney({ amount: row.amount, currency: row.currencySnapshot });
		const amounts = nets.get(row.accountId) ?? [];
		amounts.push(row.amount);
		nets.set(row.accountId, amounts);
	}
	const unit = verifyCurrency(currency);
	for (const [accountId, amounts] of nets) {
		const expected = accountId === expense.accountId ? -expense.amount : 0;
		if (sumDerivedAmounts(amounts, unit) !== expected) {
			return rejectExpenseEdit("DATA_INTEGRITY_ERROR");
		}
	}
	if (expense.accountId && !nets.has(expense.accountId)) {
		return rejectExpenseEdit("DATA_INTEGRITY_ERROR");
	}
};

export const resolveExpenseEditBalances = async (
	ctx: ExpenseEditContext,
	expense: Doc<"expenses">,
	amount: number,
	beforeAccount: Doc<"accounts"> | null,
	afterAccount: Doc<"accounts"> | null,
	deps: unknown[]
): Promise<ExpenseEditProposal["balances"]> => {
	const currency = verifyCurrency(expense.currencySnapshot);
	if (!(expense.amount > 0 && amount > 0)) {
		return rejectExpenseEdit("MONEY_AMOUNT_INVALID");
	}
	verifyMoney({ amount: expense.amount, currency });
	verifyMoney({ amount, currency });
	for (const account of [beforeAccount, afterAccount]) {
		if (account) {
			assertCompatibleCurrency(currency, account.currency);
		}
	}
	await verifyOriginalDebit(ctx, expense, currency, deps);
	const balances: ExpenseEditProposal["balances"] = [];
	const accounts = new Map<Id<"accounts">, Doc<"accounts">>();
	if (beforeAccount) {
		accounts.set(beforeAccount._id, beforeAccount);
	}
	if (afterAccount) {
		accounts.set(afterAccount._id, afterAccount);
	}
	for (const account of accounts.values()) {
		const delta = sumDerivedAmounts(
			[
				account._id === beforeAccount?._id ? expense.amount : 0,
				account._id === afterAccount?._id ? -amount : 0,
			],
			currency
		);
		if (delta === 0) {
			continue;
		}
		const before = verifyMoney({
			amount: account.currentBalance,
			currency: account.currency,
		}).amount;
		const after = sumDerivedAmounts([before, delta], currency);
		const revision = editRevision(account.revision);
		balances.push({
			accountId: account._id,
			after,
			before,
			currency,
			delta,
			expectedRevision: revision,
			resultingRevision: nextEditRevision(revision),
		});
	}
	return balances;
};
