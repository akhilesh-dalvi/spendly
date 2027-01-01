// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { applyAccountBalanceChange } from "../helpers";
import { forEachSequential } from "../lib/async";
import type { ActionSource } from "./actionSource";
import { sumNativeAmounts } from "./money";

type Expense = Doc<"expenses">;

const getRefundNote = (before: Expense, after: Expense | null): string => {
	if (!after) {
		return "Expense deleted";
	}
	return before.accountId === after.accountId
		? "Expense date changed"
		: "Expense moved from account";
};

/** What the ledger holds for an expense on one account, by day. */
const getRecordedByDate = async (
	ctx: MutationCtx,
	expense: Expense,
	accountId: Id<"accounts">
): Promise<Map<string, number>> => {
	const entries = await ctx.db
		.query("account_transactions")
		.withIndex("by_expenseId", (q) => q.eq("expenseId", expense._id))
		.collect();
	const recorded = new Map<string, number>();
	const amounts: number[] = [];
	for (const entry of entries) {
		if (entry.accountId === accountId) {
			recorded.set(
				entry.date,
				sumNativeAmounts([recorded.get(entry.date) ?? 0, entry.amount])
			);
			amounts.push(entry.amount);
		}
	}
	const expected = expense.accountId === accountId ? -expense.amount : 0;
	// Trust the expense over a ledger that does not match it, so that correcting
	// the days never changes the current balance by more than the edit does.
	return sumNativeAmounts([...amounts, -expected]) === 0
		? recorded
		: new Map([[expense.date, expected]]);
};

/**
 * Brings the ledger in line with an edited or, without `after`, deleted expense.
 * Entries are only ever added: each day gets the difference between what it
 * holds for the expense and what it should. Looking at the days themselves also
 * corrects expenses whose date changed before the ledger followed it.
 */
export const applyExpenseLedgerChange = async (
	ctx: MutationCtx,
	options: { after: Expense | null; before: Expense; source: ActionSource }
): Promise<void> => {
	const { after, before, source } = options;
	if (
		after &&
		after.accountId === before.accountId &&
		after.amount === before.amount &&
		after.date === before.date
	) {
		return;
	}
	const accountIds = new Set(
		[before.accountId, after?.accountId].filter((id) => id !== undefined)
	);
	await forEachSequential(accountIds, async (accountId) => {
		const recorded = await getRecordedByDate(ctx, before, accountId);
		const chargeDate = after?.accountId === accountId ? after.date : undefined;
		const days = [...recorded.keys()]
			.filter((date) => date !== chargeDate)
			.sort();
		// The charge comes last, so that a day's refund never follows it.
		if (chargeDate) {
			days.push(chargeDate);
		}
		await forEachSequential(days, async (date) => {
			const isCharge = date === chargeDate;
			const target = isCharge && after ? -after.amount : 0;
			const amount = sumNativeAmounts([target, -(recorded.get(date) ?? 0)]);
			if (amount === 0) {
				return;
			}
			await applyAccountBalanceChange(ctx, {
				accountId,
				// An expense can still change on the account it was already on.
				allowArchived: accountId === before.accountId,
				amount,
				date,
				expenseId: before._id,
				note: isCharge ? after?.spentOn : getRefundNote(before, after),
				source,
				type: "expense",
				userId: before.userId,
			});
		});
	});
};
