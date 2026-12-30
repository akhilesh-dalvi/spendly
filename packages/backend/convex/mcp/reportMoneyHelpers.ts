import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { CURRENCY_DECIMALS, isSupportedCurrency } from "../domain/currencies";
import {
	type MoneyInput,
	sumMoney,
	sumMoneyByCurrency,
	verifyMoney,
} from "../domain/money";
import { fail, type McpErrorCode } from "./errors";
import type { ReportMetrics } from "./reportContracts";

const MONEY_ERRORS = new Set<McpErrorCode>([
	"MONEY_CURRENCY_UNKNOWN",
	"MONEY_CURRENCY_UNSUPPORTED",
	"MONEY_CURRENCY_MISMATCH",
	"MONEY_AMOUNT_INVALID",
	"MONEY_AMOUNT_UNSAFE",
	"MONEY_PRECISION_INVALID",
]);
const checkedMoney = <T>(operation: () => T): T => {
	try {
		return operation();
	} catch (error) {
		if (
			error instanceof ConvexError &&
			typeof error.data === "string" &&
			MONEY_ERRORS.has(error.data as McpErrorCode)
		) {
			return fail(error.data as McpErrorCode);
		}
		throw error;
	}
};
const verifyNonnegative = (input: MoneyInput) => {
	if (!Number.isFinite(input.amount) || input.amount < 0) {
		return fail("MONEY_AMOUNT_INVALID");
	}
	return checkedMoney(() => verifyMoney(input));
};
type MoneyGroup = ReportMetrics["groups"][number];
const planState = (
	plans: number,
	categories: number
): ReportMetrics["planState"] => {
	if (plans === 0) {
		return "none";
	}
	return plans === categories ? "complete" : "partial";
};
const budgetStatus = (
	actual: number,
	plan: number | null
): MoneyGroup["budgetStatus"] => {
	if (plan === null) {
		return "no_plan";
	}
	if (actual > plan) {
		return "overspent";
	}
	return actual === plan ? "at_budget" : "under_budget";
};
// Totals have already passed domain minor-unit verification. Supported units use
// two decimal places or none. Convert their canonical decimal representation,
// not a binary amount*100 or toFixed rounding, before computing a percentage.
const percentage = (
	actual: number,
	plan: number | null,
	currency: string
): number | null => {
	if (plan === null || plan === 0) {
		return null;
	}
	const units = (amount: number) => {
		if (isSupportedCurrency(currency) && CURRENCY_DECIMALS[currency] === 0) {
			return amount;
		}
		const [whole, fraction = ""] = amount.toString().split(".");
		return Number(`${whole}${fraction.padEnd(2, "0")}`);
	};
	return (units(actual) / units(plan)) * 100;
};
const progressState = (
	actual: number,
	plan: number | null
): MoneyGroup["progressState"] => {
	if (plan === null) {
		return "no_plan";
	}
	if (plan > 0) {
		return "percentage";
	}
	return actual > 0 ? "unbounded" : "zero_plan";
};
/** All sources are verified before grouping. Unknown money fails the ENTIRE report,
 * never a known-only sum. No preference is accepted by this module. */
export const reportMetrics = (
	expenses: readonly Doc<"expenses">[],
	categories: readonly Doc<"categories">[] = []
): ReportMetrics => {
	const actuals = expenses.map((row) =>
		verifyNonnegative({ amount: row.amount, currency: row.currencySnapshot })
	);
	const plans = categories.flatMap((row) =>
		row.plannedAmount === undefined
			? []
			: [
					verifyNonnegative({
						amount: row.plannedAmount,
						currency: row.planCurrencySnapshot,
					}),
				]
	);
	const spent = checkedMoney(() => sumMoneyByCurrency(actuals));
	const planned = checkedMoney(() => sumMoneyByCurrency(plans));
	const units = [
		...new Set([...spent, ...planned].map((item) => item.currency)),
	].sort();
	return {
		categoryCount: categories.length,
		expenseCount: expenses.length,
		groups: units.map((currency) => {
			const actual =
				spent.find((item) => item.currency === currency)?.amount ?? 0;
			const plan =
				planned.find((item) => item.currency === currency)?.amount ?? null;
			const remaining =
				plan === null
					? null
					: (checkedMoney(() =>
							sumMoney([
								{ amount: plan, currency },
								{ amount: -actual, currency },
							])
						)?.amount ?? null);
			return {
				budgetStatus: budgetStatus(actual, plan),
				currency,
				over: remaining === null ? null : Math.max(-remaining, 0),
				planCount: plans.filter((item) => item.currency === currency).length,
				planned: plan,
				progressPercent: percentage(actual, plan, currency),
				progressState: progressState(actual, plan),
				remaining,
				spent: actual,
			};
		}),
		plannedCategoryCount: plans.length,
		planState: planState(plans.length, categories.length),
		unplannedCategoryCount: categories.length - plans.length,
	};
};
export const reportMoneyText = (metrics: ReportMetrics): string => {
	if (metrics.groups.length === 0) {
		return "No monetary sources; currency and monetary zero are not inferred.";
	}
	return metrics.groups
		.map(
			(group) =>
				`${group.currency}: spent ${group.spent}; planned ${group.planned ?? "not set"}; remaining ${group.remaining ?? "not available"}; over ${group.over ?? "not available"}; progress ${group.progressPercent === null ? group.progressState : `${group.progressPercent}%`}; ${group.budgetStatus}.`
		)
		.join(" ");
};
