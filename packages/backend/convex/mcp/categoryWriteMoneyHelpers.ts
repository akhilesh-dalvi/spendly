import type { Doc } from "../_generated/dataModel";
import { sumMoney, verifyCurrency, verifyMoney } from "../domain/money";
import type {
	CategoryEntitySnapshot,
	CategoryWriteCommand,
} from "./categoryWriteContracts";
import {
	type CategoryWriteContext,
	categoryCycleReference,
	categoryReference,
	normalizeCategoryName,
	ownedCategoryDependency,
	rejectCategoryWrite,
	validateCategoryCycle,
} from "./categoryWriteReferences";
import { cycleDateSchema } from "./cycleContracts";

export const MAX_CATEGORY_ACTUAL_EXPENSES = 1000;
/** Entire source category history is bounded before summation; never sample an autoplan. */
export const resolveCategoryActual = async (
	ctx: CategoryWriteContext,
	user: Doc<"users">,
	input: Extract<CategoryWriteCommand, { operation: "plan_from_actual" }>,
	destination: Extract<CategoryEntitySnapshot, { kind: "category" }>,
	cycle: Doc<"expense_cycles">,
	dependencies: unknown[]
) => {
	const source = await ownedCategoryDependency(
		ctx,
		"categories",
		input.sourceCategoryId,
		user._id
	);
	const sourceCycle = await ownedCategoryDependency(
		ctx,
		"expense_cycles",
		input.sourceCycleId,
		user._id
	);
	validateCategoryCycle(sourceCycle);
	if (
		source.cycleId !== sourceCycle._id ||
		normalizeCategoryName(source.name) !==
			normalizeCategoryName(destination.name)
	) {
		return rejectCategoryWrite("CATEGORY_CYCLE_MISMATCH");
	}
	// Indexed nearest predecessor, with a second row to detect equal-start ambiguity.
	const previous = await ctx.db
		.query("expense_cycles")
		.withIndex("by_userId_dates", (q) =>
			q.eq("userId", user._id).lt("startDate", cycle.startDate)
		)
		.order("desc")
		.take(2);
	if (previous.length > 1 && previous[0].startDate === previous[1].startDate) {
		return rejectCategoryWrite("CYCLE_AMBIGUOUS");
	}
	if (
		previous[0]?._id !== sourceCycle._id ||
		sourceCycle.endDate > cycle.startDate
	) {
		return rejectCategoryWrite("CATEGORY_CYCLE_MISMATCH");
	}
	const sourceType = source.categoryTypeId
		? await ownedCategoryDependency(
				ctx,
				"category_types",
				source.categoryTypeId,
				user._id
			)
		: null;
	const expenses = await ctx.db
		.query("expenses")
		.withIndex("by_categoryId", (q) => q.eq("categoryId", source._id))
		.take(MAX_CATEGORY_ACTUAL_EXPENSES + 1);
	if (expenses.length > MAX_CATEGORY_ACTUAL_EXPENSES) {
		return rejectCategoryWrite("RESOURCE_LIMIT_EXCEEDED");
	}
	for (const expense of expenses) {
		if (
			expense.userId !== user._id ||
			expense.categoryId !== source._id ||
			expense.cycleId !== sourceCycle._id ||
			!cycleDateSchema.safeParse(expense.date).success ||
			expense.date < sourceCycle.startDate ||
			expense.date >= sourceCycle.endDate
		) {
			return rejectCategoryWrite("DATA_INTEGRITY_ERROR");
		}
		if (expense.amount < 0) {
			return rejectCategoryWrite("MONEY_AMOUNT_INVALID");
		}
	}
	const actual = sumMoney(
		expenses.map((expense) => ({
			amount: expense.amount,
			currency: expense.currencySnapshot,
		}))
	);
	// An empty history cannot establish a unit, including when an old plan exists.
	if (!actual) {
		return rejectCategoryWrite("MONEY_CURRENCY_UNKNOWN");
	}
	const destinationCurrency =
		destination.plannedAmount === null
			? verifyCurrency(input.currency ?? user.currency)
			: verifyCurrency(destination.planCurrencySnapshot);
	if (
		actual.currency !== destinationCurrency ||
		(input.currency !== undefined && input.currency !== destinationCurrency)
	) {
		return rejectCategoryWrite("MONEY_CURRENCY_MISMATCH");
	}
	verifyMoney({ amount: actual.amount, currency: actual.currency });
	dependencies.push(source, sourceCycle, sourceType, previous, expenses);
	return {
		amount: actual.amount,
		category: categoryReference(source),
		currency: actual.currency,
		cycle: categoryCycleReference(sourceCycle),
	};
};
