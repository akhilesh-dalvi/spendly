import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { validateLocalDate } from "../domain/dates";
import { sumMoneyByCurrency, verifyMoney } from "../domain/money";
import { getRevision } from "../domain/revisions";
import {
	type CategoryActual,
	type CategoryMetadata,
	type CategoryTypeMetadata,
	categoryCycleContextSchema,
	categoryMetadataSchema,
	categoryTypeMetadataSchema,
} from "./categoryReadContracts";
import { fail } from "./errors";
import {
	boundExpenseResult,
	boundedText,
	currencyContext,
	namedRef,
	ownedExpenseEntity,
	verifyExpenseMoney,
} from "./expenseReadHelpers";

export const CATEGORY_CONTEXT_LIMIT = 500;
/** Aggregate work is bounded too: no 50 x 500 unbounded fan-out per page. */
export const categoryReadBudget = () => {
	let consumed = 0;
	return (count: number) => {
		consumed += count;
		if (consumed > 2000 || count > CATEGORY_CONTEXT_LIMIT) {
			return fail("RESOURCE_LIMIT_EXCEEDED");
		}
	};
};
export type CategoryReadBudget = ReturnType<typeof categoryReadBudget>;
export const normalizeCategoryName = (value: string) =>
	value.trim().toLowerCase();
export const categoryNameMatches = (
	name: string,
	input: { query?: string; mode: "exact" | "partial" }
) => {
	if (input.query === undefined) {
		return true;
	}
	const candidate = normalizeCategoryName(name);
	const query = normalizeCategoryName(input.query);
	return input.mode === "exact"
		? candidate === query
		: candidate.includes(query);
};
export const categoryMatching = (input: {
	query?: string;
	mode: "exact" | "partial";
}) => ({
	matchingMode: input.mode,
	normalizedQuery:
		input.query === undefined ? null : normalizeCategoryName(input.query),
});
interface AuditFields {
	createdAt: number;
	createdSource?: "web" | "cli" | "cli_agent" | "mcp";
	lastModifiedSource?: "web" | "cli" | "cli_agent" | "mcp";
	revision?: number;
	updatedAt?: number;
}
const audit = (row: AuditFields) => ({
	createdAt: row.createdAt,
	createdSource: row.createdSource ?? null,
	lastModifiedSource: row.lastModifiedSource ?? null,
	revision: getRevision(row.revision),
	updatedAt: row.updatedAt ?? null,
});
export const categoryCycleContext = (cycle: Doc<"expense_cycles">) =>
	boundExpenseResult(categoryCycleContextSchema, {
		...namedRef(cycle),
		endDate: cycle.endDate,
		startDate: cycle.startDate,
	});
export const categoryJoins = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	row: Doc<"categories">
) => {
	if (row.userId !== userId) {
		return fail("DATA_INTEGRITY_ERROR");
	}
	const cycle = await ownedExpenseEntity(
		ctx,
		userId,
		"expense_cycles",
		row.cycleId,
		true
	);
	const categoryType = row.categoryTypeId
		? await ownedExpenseEntity(
				ctx,
				userId,
				"category_types",
				row.categoryTypeId,
				true
			)
		: null;
	return {
		categoryType: categoryType
			? {
					...namedRef(categoryType),
					color:
						categoryType.color === undefined
							? null
							: boundedText(categoryType.color, 200),
				}
			: null,
		cycle: categoryCycleContext(cycle),
	};
};
export const categoryPlan = (row: Doc<"categories">) => {
	const amount = row.plannedAmount ?? null;
	if (amount !== null && (!Number.isFinite(amount) || amount < 0)) {
		return fail("DATA_INTEGRITY_ERROR");
	}
	const context = currencyContext(row.planCurrencySnapshot);
	if (amount !== null && context.currency !== null) {
		try {
			verifyMoney({ amount, currency: context.currency });
		} catch {
			return fail("MONEY_AMOUNT_UNSAFE");
		}
	}
	return {
		amount,
		available: amount !== null && context.currency !== null,
		currency: context.currency,
		currencySource:
			context.currency === null
				? ("unknown" as const)
				: ("plan_snapshot" as const),
		moneyStatus: amount === null ? ("unset" as const) : context.moneyStatus,
	};
};
const actualFailure = (
	expenseCount: number,
	error: CategoryActual["error"]
): CategoryActual => ({
	available: false,
	complete: true,
	error,
	expenseCount,
	scope: "category_all_expenses",
	totals: null,
});
export const categoryActual = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	category: Doc<"categories">,
	budget: CategoryReadBudget
): Promise<CategoryActual> => {
	const expenses = await ctx.db
		.query("expenses")
		.withIndex("by_categoryId", (q) => q.eq("categoryId", category._id))
		.take(CATEGORY_CONTEXT_LIMIT + 1);
	budget(expenses.length);
	if (expenses.length === 0) {
		return actualFailure(0, "NO_EXPENSES");
	}
	let unknown = false;
	let unsupported = false;
	for (const expense of expenses) {
		// This index is deliberately NOT user-scoped: never count foreign corrupt links.
		if (
			expense.userId !== userId ||
			expense.categoryId !== category._id ||
			expense.cycleId !== category.cycleId
		) {
			return fail("DATA_INTEGRITY_ERROR");
		}
		try {
			validateLocalDate(expense.date);
		} catch {
			return fail("DATA_INTEGRITY_ERROR");
		}
		const context = verifyExpenseMoney(
			expense.amount,
			expense.currencySnapshot
		);
		unknown ||= context.moneyStatus === "unknown";
		unsupported ||= context.moneyStatus === "unsupported";
	}
	if (unknown || unsupported) {
		return actualFailure(
			expenses.length,
			unknown ? "MONEY_CURRENCY_UNKNOWN" : "MONEY_CURRENCY_UNSUPPORTED"
		);
	}
	try {
		const totals = sumMoneyByCurrency(
			expenses.map((expense) => ({
				amount: expense.amount,
				currency: expense.currencySnapshot,
			}))
		);
		return {
			available: true,
			complete: true,
			error: null,
			expenseCount: expenses.length,
			scope: "category_all_expenses",
			totals,
		};
	} catch {
		return actualFailure(expenses.length, "MONEY_AMOUNT_UNSAFE");
	}
};
export const presentCategory = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	row: Doc<"categories">,
	budget: CategoryReadBudget
): Promise<CategoryMetadata> => {
	const joins = await categoryJoins(ctx, userId, row);
	return boundExpenseResult(categoryMetadataSchema, {
		...namedRef(row),
		...joins,
		icon: row.icon === undefined ? null : boundedText(row.icon, 200),
		isHidden: row.isHidden ?? false,
		order: row.order,
		plan: categoryPlan(row),
		planCurrencySnapshot:
			row.planCurrencySnapshot === undefined
				? null
				: boundedText(row.planCurrencySnapshot, 200),
		plannedAmount: row.plannedAmount ?? null,
		usage: await categoryActual(ctx, userId, row, budget),
		...audit(row),
	});
};
export const currentCategoryNames = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	cycleId: Id<"expense_cycles">,
	budget: CategoryReadBudget
) => {
	const rows = await ctx.db
		.query("categories")
		.withIndex("by_cycleId_order", (q) => q.eq("cycleId", cycleId))
		.take(CATEGORY_CONTEXT_LIMIT + 1);
	budget(rows.length);
	const names = new Set<string>();
	for (const row of rows) {
		// biome-ignore lint/performance/noAwaitInLoops: Validate each owned row before accepting its normalized name.
		await categoryJoins(ctx, userId, row);
		names.add(normalizeCategoryName(namedRef(row).name));
	}
	return { count: rows.length, names };
};
export const nearestPriorCycle = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	current: Doc<"expense_cycles">
) => {
	const rows = await ctx.db
		.query("expense_cycles")
		.withIndex("by_userId_dates", (q) =>
			q.eq("userId", userId).lt("startDate", current.startDate)
		)
		.order("desc")
		.take(2);
	for (const row of rows) {
		if (row.userId !== userId) {
			return fail("DATA_INTEGRITY_ERROR");
		}
		categoryCycleContext(row);
	}
	if (rows.length === 2 && rows[0].startDate === rows[1].startDate) {
		return fail("CYCLE_AMBIGUOUS");
	}
	return rows[0] ?? null;
};
export const presentCategoryType = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	row: Doc<"category_types">,
	budget: CategoryReadBudget
): Promise<CategoryTypeMetadata> => {
	if (row.userId !== userId) {
		return fail("DATA_INTEGRITY_ERROR");
	}
	const categories = await ctx.db
		.query("categories")
		.withIndex("by_categoryTypeId", (q) => q.eq("categoryTypeId", row._id))
		.take(CATEGORY_CONTEXT_LIMIT + 1);
	budget(categories.length);
	const cycles = new Set<string>();
	let hidden = 0;
	for (const category of categories) {
		// biome-ignore lint/performance/noAwaitInLoops: Validate each category and cycle before accumulating usage.
		const joins = await categoryJoins(ctx, userId, category);
		if (category.categoryTypeId !== row._id) {
			return fail("DATA_INTEGRITY_ERROR");
		}
		cycles.add(joins.cycle.id);
		if (category.isHidden) {
			hidden += 1;
		}
	}
	return boundExpenseResult(categoryTypeMetadataSchema, {
		...namedRef(row),
		color: row.color === undefined ? null : boundedText(row.color, 200),
		order: row.order ?? null,
		usage: {
			categoryCount: categories.length,
			complete: true,
			cycleCount: cycles.size,
			hiddenCategoryCount: hidden,
			scope: "all_cycles",
		},
		...audit(row),
	});
};
export const stripCategoryCredentials = (args: {
	tokenHash: string;
	resource: string;
}) => {
	const { tokenHash: _tokenHash, resource: _resource, ...raw } = args;
	return raw;
};
