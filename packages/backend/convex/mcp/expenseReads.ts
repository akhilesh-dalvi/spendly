import {
	type ApiFromModules,
	type FunctionArgs,
	type FunctionReturnType,
	makeFunctionReference,
	type PaginationResult,
} from "convex/server";
import { v } from "convex/values";
import type { z } from "zod";
import type { Doc, Id } from "../_generated/dataModel";
import { internalQuery, type QueryCtx } from "../_generated/server";
import { resolvePreferredCurrency } from "../domain/currencies";
import { requireAccess } from "./access";
import { expenseReadsEnabled, READ_SCOPE } from "./config";
import { fail } from "./errors";
import {
	presentExpenseChoice,
	scanExpenseChoices,
} from "./expenseReadChoiceHelpers";
import {
	type ExpenseChoice,
	type ExpenseMetadata,
	expenseChoicesPageSchema,
	expenseChoicesSchema,
	expenseDetailSchema,
	expensePageSchema,
	getExpenseSchema,
	listExpensesSchema,
} from "./expenseReadContracts";
import {
	boundExpenseResult,
	checkedAccount,
	checkedCategory,
	decodeExpenseCursor,
	expenseCursorBinding,
	expenseCursorFailure,
	expensePageTotal,
	expenseScanCoverage,
	ownedExpenseEntity,
	parseExpenseInput,
	presentExpense,
} from "./expenseReadHelpers";

const credentials = { resource: v.string(), tokenHash: v.string() };
const pagination = {
	cursor: v.optional(v.union(v.string(), v.null())),
	limit: v.optional(v.number()),
};
const optionalRef = v.optional(v.union(v.string(), v.null()));
type ListInput = z.output<typeof listExpensesSchema>;
const normalizedTags = (tags?: string[]) => [...new Set(tags ?? [])].sort();
const normalizeQuery = (query?: string) =>
	query === undefined ? null : query.trim().toLowerCase();
const validateFilters = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	input: ListInput
) => {
	if (input.cycleId !== null && input.cycleId !== undefined) {
		await ownedExpenseEntity(ctx, userId, "expense_cycles", input.cycleId);
	}
	if (input.categoryId !== null && input.categoryId !== undefined) {
		await checkedCategory(ctx, userId, input.categoryId, false);
	}
	if (input.accountId !== null && input.accountId !== undefined) {
		await checkedAccount(ctx, userId, input.accountId, false);
	}
	for (const tag of normalizedTags(input.tagIds)) {
		// biome-ignore lint/performance/noAwaitInLoops: Validate selectors in order and stop at the first invalid tag.
		await ownedExpenseEntity(ctx, userId, "tags", tag);
	}
};
const matchesSelectors = (row: Doc<"expenses">, input: ListInput) =>
	(input.cycleId === undefined || (row.cycleId ?? null) === input.cycleId) &&
	(input.categoryId === undefined ||
		(row.categoryId ?? null) === input.categoryId) &&
	(input.accountId === undefined ||
		(row.accountId ?? null) === input.accountId) &&
	(input.fromDate === undefined || row.date >= input.fromDate) &&
	(input.toDate === undefined || row.date < input.toDate) &&
	(input.tagIds ?? []).every((tag) =>
		row.tagIds?.some((stored) => stored === tag)
	);
const matchesSearch = (expense: ExpenseMetadata, query: string | null) =>
	query === null ||
	[
		expense.date,
		expense.note,
		expense.category?.name,
		expense.account?.name,
	].some((field) => field?.toLowerCase().includes(query));

const scanExpenses = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	input: ListInput,
	cursor: string | null
): Promise<PaginationResult<Doc<"expenses">>> => {
	const order = input.sort.endsWith("asc") ? "asc" : "desc";
	try {
		if (input.sort.startsWith("amount_")) {
			return await ctx.db
				.query("expenses")
				.withIndex("by_userId_amount", (q) => q.eq("userId", userId))
				.order(order)
				.paginate({ cursor, numItems: input.limit });
		}
		const { fromDate, toDate } = input;
		return await ctx.db
			.query("expenses")
			.withIndex("by_userId_date_createdAt", (q) => {
				const owned = q.eq("userId", userId);
				if (fromDate !== undefined && toDate !== undefined) {
					return owned.gte("date", fromDate).lt("date", toDate);
				}
				if (fromDate !== undefined) {
					return owned.gte("date", fromDate);
				}
				return toDate === undefined ? owned : owned.lt("date", toDate);
			})
			.order(order)
			.paginate({ cursor, numItems: input.limit });
	} catch (error) {
		return expenseCursorFailure(error, cursor);
	}
};
export const list = internalQuery({
	args: {
		...credentials,
		...pagination,
		accountId: optionalRef,
		categoryId: optionalRef,
		cycleId: optionalRef,
		fromDate: v.optional(v.string()),
		query: v.optional(v.string()),
		sort: v.optional(
			v.union(
				v.literal("date_asc"),
				v.literal("date_desc"),
				v.literal("amount_asc"),
				v.literal("amount_desc")
			)
		),
		tagIds: v.optional(v.array(v.string())),
		toDate: v.optional(v.string()),
	},
	handler: async (ctx, args) => {
		if (!expenseReadsEnabled()) {
			return fail("FEATURE_NOT_ENABLED");
		}
		const { user } = await requireAccess(ctx, args, READ_SCOPE);
		const { tokenHash: _tokenHash, resource: _resource, ...raw } = args;
		const input = parseExpenseInput(listExpensesSchema, raw);
		const query = normalizeQuery(input.query);
		await validateFilters(ctx, user._id, input);
		const currency = resolvePreferredCurrency(user.currency);
		const dateBounded =
			input.sort.startsWith("date_") &&
			(input.fromDate !== undefined || input.toDate !== undefined);
		// Restart old cursors only when the text predicate or index range changed.
		const binding = await expenseCursorBinding([
			query !== null || dateBounded ? "expenses.list.v4" : "expenses.list.v3",
			currency,
			{
				accountId: input.accountId,
				categoryId: input.categoryId,
				cycleId: input.cycleId,
				fromDate: input.fromDate,
				query,
				sort: input.sort,
				tagIds: normalizedTags(input.tagIds),
				toDate: input.toDate,
			},
		]);
		const cursor = await decodeExpenseCursor(
			input.cursor,
			binding,
			args,
			user._id
		);
		const page = await scanExpenses(ctx, user._id, input, cursor);
		const expenses: ExpenseMetadata[] = [];
		const matchedAmounts: number[] = [];
		for (const row of page.page) {
			// Validate ALL scanned amounts, dates and stored joins before filtering.
			// biome-ignore lint/performance/noAwaitInLoops: Validate the bounded scan in order before admitting filtered expense rows.
			const expense = await presentExpense(ctx, user._id, row, currency);
			if (matchesSelectors(row, input) && matchesSearch(expense, query)) {
				expenses.push(expense);
				matchedAmounts.push(row.amount);
			}
		}
		return boundExpenseResult(expensePageSchema, {
			expenses,
			totalsScope: "page",
			...expensePageTotal(matchedAmounts, currency),
			...(await expenseScanCoverage(
				page,
				expenses.length,
				cursor === null,
				binding,
				args,
				user._id
			)),
		});
	},
});
export const get = internalQuery({
	args: { ...credentials, expenseId: v.string() },
	handler: async (ctx, args) => {
		if (!expenseReadsEnabled()) {
			return fail("FEATURE_NOT_ENABLED");
		}
		const { user } = await requireAccess(ctx, args, READ_SCOPE);
		const input = parseExpenseInput(getExpenseSchema, {
			expenseId: args.expenseId,
		});
		const row = await ownedExpenseEntity(
			ctx,
			user._id,
			"expenses",
			input.expenseId
		);
		return boundExpenseResult(expenseDetailSchema, {
			expense: await presentExpense(
				ctx,
				user._id,
				row,
				resolvePreferredCurrency(user.currency)
			),
		});
	},
});
export const choices = internalQuery({
	args: {
		...credentials,
		...pagination,
		cycleId: v.optional(v.string()),
		includeArchived: v.optional(v.boolean()),
		includeHidden: v.optional(v.boolean()),
		kind: v.union(
			v.literal("accounts"),
			v.literal("categories"),
			v.literal("category_types"),
			v.literal("account_types"),
			v.literal("tags")
		),
		mode: v.optional(v.union(v.literal("exact"), v.literal("partial"))),
		query: v.optional(v.string()),
	},
	handler: async (ctx, args) => {
		if (!expenseReadsEnabled()) {
			return fail("FEATURE_NOT_ENABLED");
		}
		const { user } = await requireAccess(ctx, args, READ_SCOPE);
		const { tokenHash: _tokenHash, resource: _resource, ...raw } = args;
		const input = parseExpenseInput(expenseChoicesSchema, raw);
		const cycle =
			input.cycleId === undefined
				? null
				: await ownedExpenseEntity(
						ctx,
						user._id,
						"expense_cycles",
						input.cycleId
					);
		const query = normalizeQuery(input.query);
		const binding = await expenseCursorBinding([
			"expenses.choices",
			resolvePreferredCurrency(user.currency),
			input.kind,
			input.cycleId ?? null,
			query,
			input.mode,
			input.includeArchived,
			input.includeHidden,
		]);
		const cursor = await decodeExpenseCursor(
			input.cursor,
			binding,
			args,
			user._id
		);
		let page: Awaited<ReturnType<typeof scanExpenseChoices>>;
		try {
			page = await scanExpenseChoices(
				ctx,
				user._id,
				input.kind,
				cycle?._id ?? null,
				cursor,
				input.limit
			);
		} catch (error) {
			return expenseCursorFailure(error, cursor);
		}
		const result: ExpenseChoice[] = [];
		const currency = resolvePreferredCurrency(user.currency);
		for (const row of page.page) {
			// biome-ignore lint/performance/noAwaitInLoops: Validate each owned choice in order before applying filters.
			const choice = await presentExpenseChoice(
				ctx,
				user._id,
				row,
				input.kind,
				currency
			);
			const name = choice.name.trim().toLowerCase();
			const nameMatches =
				query === null ||
				(input.mode === "exact" ? name === query : name.includes(query));
			const archived =
				("isArchived" in choice && choice.isArchived) ||
				("accountTypeArchived" in choice && choice.accountTypeArchived);
			const hidden = "isHidden" in choice && choice.isHidden;
			if (
				nameMatches &&
				(input.includeArchived || !archived) &&
				(input.includeHidden || !hidden)
			) {
				result.push(choice);
			}
		}
		return boundExpenseResult(expenseChoicesPageSchema, {
			choices: result,
			includeArchived: input.includeArchived,
			includeHidden: input.includeHidden,
			kind: input.kind,
			matchingMode: input.mode,
			normalizedQuery: query,
			...(await expenseScanCoverage(
				page,
				result.length,
				cursor === null,
				binding,
				args,
				user._id
			)),
		});
	},
});
type ExpenseApi = ApiFromModules<{
	expenses: { list: typeof list; get: typeof get; choices: typeof choices };
}>["expenses"];
export const expenseReadRefs = {
	choices: makeFunctionReference<
		"query",
		FunctionArgs<ExpenseApi["choices"]>,
		FunctionReturnType<ExpenseApi["choices"]>
	>("mcp/expenseReads:choices"),
	get: makeFunctionReference<
		"query",
		FunctionArgs<ExpenseApi["get"]>,
		FunctionReturnType<ExpenseApi["get"]>
	>("mcp/expenseReads:get"),
	list: makeFunctionReference<
		"query",
		FunctionArgs<ExpenseApi["list"]>,
		FunctionReturnType<ExpenseApi["list"]>
	>("mcp/expenseReads:list"),
};
