import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { fail } from "./errors";
import {
	type ExpenseChoice,
	expenseChoiceSchema,
} from "./expenseReadContracts";
import {
	boundExpenseResult,
	boundedText,
	checkedAccount,
	checkedCategory,
	currencyContext,
	namedRef,
} from "./expenseReadHelpers";

type ChoiceRow =
	| Doc<"accounts">
	| Doc<"categories">
	| Doc<"account_types">
	| Doc<"category_types">
	| Doc<"tags">;
const style = (value: string | undefined) =>
	value === undefined ? null : boundedText(value, 200);
const presentAccountChoice = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	row: Doc<"accounts">
): Promise<ExpenseChoice> => {
	const { accountType } = await checkedAccount(ctx, userId, row._id);
	const money = currencyContext(row.currency);
	return boundExpenseResult(expenseChoiceSchema, {
		...namedRef(row),
		accountType: {
			...namedRef(accountType),
			balanceNature: accountType.balanceNature,
		},
		accountTypeArchived: accountType.isArchived ?? false,
		allowedForCreate:
			!(row.isArchived || accountType.isArchived) && money.currency !== null,
		currency: row.currency === undefined ? null : boundedText(row.currency, 20),
		isArchived: row.isArchived ?? false,
		kind: "accounts",
		revision: row.revision ?? null,
		warnings: money.warnings,
	});
};
export const presentExpenseChoice = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	row: ChoiceRow,
	kind: ExpenseChoice["kind"]
): Promise<ExpenseChoice> => {
	if (row.userId !== userId) {
		return fail("DATA_INTEGRITY_ERROR");
	}
	const base = {
		...namedRef(row),
		kind,
		revision: null,
	};
	if (kind === "accounts" && "accountTypeId" in row) {
		return await presentAccountChoice(ctx, userId, row);
	}
	if (kind === "categories" && "cycleId" in row) {
		const { categoryType } = await checkedCategory(ctx, userId, row._id);
		return boundExpenseResult(expenseChoiceSchema, {
			...base,
			allowedForCreate: !row.isHidden,
			categoryType: categoryType ? namedRef(categoryType) : null,
			cycleId: row.cycleId,
			icon: style(row.icon),
			isHidden: row.isHidden ?? false,
			kind,
		});
	}
	if (kind === "account_types" && "balanceNature" in row) {
		return boundExpenseResult(expenseChoiceSchema, {
			...base,
			allowedForCreate: !row.isArchived,
			balanceNature: row.balanceNature,
			color: style(row.color),
			icon: style(row.icon),
			isArchived: row.isArchived ?? false,
			kind,
		});
	}
	if (kind === "category_types" && "color" in row) {
		return boundExpenseResult(expenseChoiceSchema, {
			...base,
			allowedForCreate: true,
			color: style(row.color),
			kind,
		});
	}
	// Optional color may not exist at all on a legacy category type.
	if (kind === "category_types") {
		return boundExpenseResult(expenseChoiceSchema, {
			...base,
			allowedForCreate: true,
			color: null,
			kind,
		});
	}
	if (kind === "tags") {
		return boundExpenseResult(expenseChoiceSchema, {
			...base,
			allowedForCreate: true,
			kind,
		});
	}
	return fail("DATA_INTEGRITY_ERROR");
};
export const scanExpenseChoices = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	kind: ExpenseChoice["kind"],
	cycleId: Id<"expense_cycles"> | null,
	cursor: string | null,
	limit: number
) => {
	const pagination = { cursor, numItems: limit };
	switch (kind) {
		case "accounts":
			return await ctx.db
				.query("accounts")
				.withIndex("by_userId", (q) => q.eq("userId", userId))
				.paginate(pagination);
		case "categories":
			if (cycleId === null) {
				return fail("INVALID_INPUT");
			}
			return await ctx.db
				.query("categories")
				.withIndex("by_cycleId", (q) => q.eq("cycleId", cycleId))
				.paginate(pagination);
		case "account_types":
			return await ctx.db
				.query("account_types")
				.withIndex("by_userId", (q) => q.eq("userId", userId))
				.paginate(pagination);
		case "category_types":
			return await ctx.db
				.query("category_types")
				.withIndex("by_userId", (q) => q.eq("userId", userId))
				.paginate(pagination);
		case "tags":
			return await ctx.db
				.query("tags")
				.withIndex("by_userId", (q) => q.eq("userId", userId))
				.paginate(pagination);
		default:
			return fail("INVALID_INPUT");
	}
};
