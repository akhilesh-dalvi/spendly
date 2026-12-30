import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { SupportedCurrency } from "../domain/currencies";
import { fingerprintRequest } from "../domain/idempotency";
import { CYCLE_MONEY_REVIEW_LIMIT } from "./cycleMoneyReviewContracts";
import { fail } from "./errors";
import { reportMetrics } from "./reportMoneyHelpers";
import { cycleSources, type ReportSource } from "./reportSourceHelpers";

/** Check all known money before offering review. Missing plans aren't zero plans. */
export const cycleMoneyGaps = (
	expenses: readonly Doc<"expenses">[],
	categories: readonly Doc<"categories">[]
) => {
	reportMetrics(
		expenses.filter((row) => row.currencySnapshot !== undefined),
		categories.filter((row) => row.planCurrencySnapshot !== undefined)
	);
	const missingExpenses = expenses.filter(
		(row) => row.currencySnapshot === undefined
	);
	const missingPlans = categories.filter(
		(row) =>
			row.plannedAmount !== undefined && row.planCurrencySnapshot === undefined
	);
	if (
		missingExpenses.some(
			(row) => !Number.isFinite(row.amount) || row.amount < 0
		) ||
		missingPlans.some(
			(row) =>
				row.plannedAmount === undefined ||
				!Number.isFinite(row.plannedAmount) ||
				row.plannedAmount < 0
		)
	) {
		return fail("MONEY_AMOUNT_INVALID");
	}
	return { missingExpenses, missingPlans };
};

export const cycleMoneySnapshot = async (
	source: ReportSource,
	cycle: Doc<"expense_cycles">
) => {
	const { categories, expenses } = cycleSources(source, cycle._id);
	return await fingerprintRequest({
		categories: [...categories].sort((a, b) => a._id.localeCompare(b._id)),
		cycle,
		expenses: [...expenses].sort((a, b) => a._id.localeCompare(b._id)),
		purpose: "cycle_report_owner_currency_v1",
	});
};
export const savedCycleConfirmation = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	cycleId: Id<"expense_cycles">
) =>
	await ctx.db
		.query("mcp_cycle_money_confirmations")
		.withIndex("by_userId_cycleId", (q) =>
			q.eq("userId", userId).eq("cycleId", cycleId)
		)
		.unique();

/** A report-local copy, never persisted snapshots or permissions for financial writes. */
export const withCycleCurrency = (
	source: ReportSource,
	cycleId: string,
	currency: SupportedCurrency
): ReportSource => {
	const selected = cycleSources(source, cycleId);
	const expenseIds = new Set(selected.expenses.map((row) => row._id));
	const categories = source.categories.map((row) =>
		row.cycleId === cycleId &&
		row.plannedAmount !== undefined &&
		row.planCurrencySnapshot === undefined
			? { ...row, planCurrencySnapshot: currency }
			: row
	);
	return {
		...source,
		categories,
		categoryMap: new Map(categories.map((row) => [row._id, row])),
		expenses: source.expenses.map((row) =>
			expenseIds.has(row._id) && row.currencySnapshot === undefined
				? { ...row, currencySnapshot: currency }
				: row
		),
	};
};
export const resolveCycleMoney = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	source: ReportSource,
	cycle: Doc<"expense_cycles">
) => {
	const selected = cycleSources(source, cycle._id);
	const gaps = cycleMoneyGaps(selected.expenses, selected.categories);
	const missingCount = gaps.missingExpenses.length + gaps.missingPlans.length;
	if (missingCount === 0 || missingCount > CYCLE_MONEY_REVIEW_LIMIT) {
		return { confirmation: null, gaps, source };
	}
	const saved = await savedCycleConfirmation(ctx, userId, cycle._id);
	if (
		!saved ||
		saved.snapshotHash !== (await cycleMoneySnapshot(source, cycle))
	) {
		return { confirmation: null, gaps, source };
	}
	const resolved = withCycleCurrency(source, cycle._id, saved.currency);
	const money = cycleSources(resolved, cycle._id);
	// Confirmation cannot authorize rounding, unsafe arithmetic or unsupported money.
	reportMetrics(money.expenses, money.categories);
	return {
		confirmation: {
			confirmedAt: saved.confirmedAt,
			currency: saved.currency,
			expenseCount: gaps.missingExpenses.length,
			planCount: gaps.missingPlans.length,
		},
		gaps,
		source: resolved,
	};
};
