import type { Doc } from "../_generated/dataModel";
import type { SupportedCurrency } from "../domain/currencies";
import { sumStoredAmounts } from "../domain/money";
import { fail } from "./errors";
import { isUnsafeAmount } from "./expenseReadHelpers";
import type { ReportMetrics } from "./reportContracts";

const sum = (amounts: number[]) => {
	try {
		return sumStoredAmounts(amounts);
	} catch (error) {
		if (isUnsafeAmount(error)) {
			return fail("MONEY_AMOUNT_UNSAFE");
		}
		throw error;
	}
};
const nonnegative = (amount: number) => {
	if (!Number.isFinite(amount) || amount < 0) {
		return fail("MONEY_AMOUNT_INVALID");
	}
	return amount;
};
const budgetStatus = (
	spent: number,
	plan: number | null
): ReportMetrics["budgetStatus"] => {
	if (plan === null) {
		return "no_plan";
	}
	if (spent > plan) {
		return "overspent";
	}
	return spent === plan ? "at_budget" : "under_budget";
};
const progressState = (
	spent: number,
	plan: number | null
): ReportMetrics["progressState"] => {
	if (plan === null) {
		return "no_plan";
	}
	if (plan > 0) {
		return "percentage";
	}
	return spent > 0 ? "unbounded" : "zero_plan";
};

export const reportMetrics = (
	currency: SupportedCurrency,
	expenses: readonly Doc<"expenses">[],
	categories: readonly Doc<"categories">[] = []
): ReportMetrics => {
	const spent = sum(expenses.map((row) => nonnegative(row.amount)));
	const plans = categories.flatMap(({ plannedAmount }) =>
		plannedAmount === undefined ? [] : [nonnegative(plannedAmount)]
	);
	const planned = plans.length === 0 ? null : sum(plans);
	const remaining = planned === null ? null : sum([planned, -spent]);
	const coverage = plans.length === categories.length ? "complete" : "partial";
	return {
		budgetStatus: budgetStatus(spent, planned),
		categoryCount: categories.length,
		currency,
		expenseCount: expenses.length,
		over: remaining === null ? null : Math.max(-remaining, 0),
		planned,
		plannedCategoryCount: plans.length,
		planState: planned === null ? "none" : coverage,
		progressPercent:
			planned === null || planned === 0
				? null
				: Number(((spent / planned) * 100).toFixed(6)),
		progressState: progressState(spent, planned),
		remaining,
		spent,
		unplannedCategoryCount: categories.length - plans.length,
	};
};
export const reportMoneyText = ({
	currency,
	spent,
	planned,
	remaining,
}: ReportMetrics): string =>
	`${currency}: spent ${spent}; planned ${planned ?? "not set"}; remaining ${remaining ?? "not available"}.`;
