import {
	type ApiFromModules,
	type FunctionArgs,
	type FunctionReturnType,
	makeFunctionReference,
	type PaginationResult,
} from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internalQuery, type QueryCtx } from "../_generated/server";
import { resolvePreferredCurrency } from "../domain/currencies";
import { requireAccess } from "./access";
import {
	type CategoryMetadata,
	type CategoryTypeMetadata,
	categoryDetailSchema,
	categoryGetInputSchema,
	categoryListInputSchema,
	categoryPageSchema,
	categoryPreviousInputSchema,
	categoryPreviousPageSchema,
	categoryTypeDetailSchema,
	categoryTypeGetInputSchema,
	categoryTypeListInputSchema,
	categoryTypePageSchema,
} from "./categoryReadContracts";
import {
	categoryCycleContext,
	categoryMatching,
	categoryNameMatches,
	categoryReadBudget,
	currentCategoryNames,
	nearestPriorCycle,
	presentCategory,
	presentCategoryType,
	stripCategoryCredentials,
} from "./categoryReadHelpers";
import { categoryReadsEnabled, READ_SCOPE } from "./config";
import { fail } from "./errors";
import {
	boundExpenseResult,
	decodeExpenseCursor,
	expenseCursorBinding,
	expenseCursorFailure,
	expenseScanCoverage,
	ownedExpenseEntity,
	parseExpenseInput,
} from "./expenseReadHelpers";

const credentials = { resource: v.string(), tokenHash: v.string() };
const pageArgs = {
	cursor: v.optional(v.union(v.string(), v.null())),
	limit: v.optional(v.number()),
	mode: v.optional(v.union(v.literal("exact"), v.literal("partial"))),
	query: v.optional(v.string()),
	sort: v.optional(v.union(v.literal("order_asc"), v.literal("order_desc"))),
};
const scanCategories = async (
	ctx: QueryCtx,
	cycleId: Id<"expense_cycles">,
	input: { limit: number; sort: string },
	cursor: string | null
) => {
	try {
		return await ctx.db
			.query("categories")
			.withIndex("by_cycleId_order", (q) => q.eq("cycleId", cycleId))
			.order(input.sort === "order_desc" ? "desc" : "asc")
			.paginate({ cursor, numItems: input.limit });
	} catch (error) {
		return expenseCursorFailure(error, cursor);
	}
};
export const list = internalQuery({
	args: {
		...credentials,
		...pageArgs,
		categoryTypeId: v.optional(v.union(v.string(), v.null())),
		cycleId: v.string(),
		includeHidden: v.optional(v.boolean()),
	},
	handler: async (ctx, args) => {
		if (!categoryReadsEnabled()) {
			return fail("FEATURE_NOT_ENABLED");
		}
		const { user } = await requireAccess(ctx, args, READ_SCOPE);
		const input = parseExpenseInput(
			categoryListInputSchema,
			stripCategoryCredentials(args)
		);
		const cycle = await ownedExpenseEntity(
			ctx,
			user._id,
			"expense_cycles",
			input.cycleId
		);
		if (input.categoryTypeId !== null && input.categoryTypeId !== undefined) {
			await ownedExpenseEntity(
				ctx,
				user._id,
				"category_types",
				input.categoryTypeId
			);
		}
		const matching = categoryMatching(input);
		const binding = await expenseCursorBinding([
			"categories.list",
			resolvePreferredCurrency(user.currency),
			cycle._id,
			{ categoryTypeId: input.categoryTypeId },
			matching,
			input.includeHidden,
			input.sort,
		]);
		const cursor = await decodeExpenseCursor(
			input.cursor,
			binding,
			args,
			user._id
		);
		const page = await scanCategories(ctx, cycle._id, input, cursor);
		const budget = categoryReadBudget();
		budget(page.page.length);
		const categories: CategoryMetadata[] = [];
		for (const row of page.page) {
			// biome-ignore lint/performance/noAwaitInLoops: Charge the shared page budget before reading the next category.
			const category = await presentCategory(ctx, user, row, budget);
			if (row.cycleId !== cycle._id) {
				return fail("DATA_INTEGRITY_ERROR");
			}
			if (
				categoryNameMatches(category.name, input) &&
				(input.includeHidden || !category.isHidden) &&
				(input.categoryTypeId === undefined ||
					(row.categoryTypeId ?? null) === input.categoryTypeId)
			) {
				categories.push(category);
			}
		}
		return boundExpenseResult(categoryPageSchema, {
			categories,
			cycle: categoryCycleContext(cycle),
			includeHidden: input.includeHidden,
			...matching,
			...(await expenseScanCoverage(
				page,
				categories.length,
				cursor === null,
				binding,
				args,
				user._id
			)),
		});
	},
});
export const get = internalQuery({
	args: { ...credentials, categoryId: v.string() },
	handler: async (ctx, args) => {
		if (!categoryReadsEnabled()) {
			return fail("FEATURE_NOT_ENABLED");
		}
		const { user } = await requireAccess(ctx, args, READ_SCOPE);
		const input = parseExpenseInput(
			categoryGetInputSchema,
			stripCategoryCredentials(args)
		);
		const category = await ownedExpenseEntity(
			ctx,
			user._id,
			"categories",
			input.categoryId
		);
		return boundExpenseResult(categoryDetailSchema, {
			category: await presentCategory(
				ctx,
				user,
				category,
				categoryReadBudget()
			),
		});
	},
});
export const previous = internalQuery({
	args: {
		...credentials,
		...pageArgs,
		currentCycleId: v.string(),
		includeHidden: v.optional(v.boolean()),
	},
	handler: async (ctx, args) => {
		if (!categoryReadsEnabled()) {
			return fail("FEATURE_NOT_ENABLED");
		}
		const { user } = await requireAccess(ctx, args, READ_SCOPE);
		const input = parseExpenseInput(
			categoryPreviousInputSchema,
			stripCategoryCredentials(args)
		);
		const current = await ownedExpenseEntity(
			ctx,
			user._id,
			"expense_cycles",
			input.currentCycleId
		);
		categoryCycleContext(current);
		const prior = await nearestPriorCycle(ctx, user._id, current);
		const matching = categoryMatching(input);
		const binding = await expenseCursorBinding([
			"categories.previous",
			resolvePreferredCurrency(user.currency),
			current._id,
			prior?._id ?? null,
			matching,
			input.includeHidden,
			input.sort,
		]);
		const cursor = await decodeExpenseCursor(
			input.cursor,
			binding,
			args,
			user._id
		);
		const budget = categoryReadBudget();
		const currentNames = await currentCategoryNames(
			ctx,
			user._id,
			current._id,
			budget
		);
		if (!prior && cursor !== null) {
			return fail("INVALID_INPUT");
		}
		const page = prior
			? await scanCategories(ctx, prior._id, input, cursor)
			: { continueCursor: "", isDone: true, page: [] };
		budget(page.page.length);
		const suggestions: {
			category: CategoryMetadata;
			priorPlanned: CategoryMetadata["plan"];
			priorActual: CategoryMetadata["usage"];
		}[] = [];
		for (const row of page.page) {
			// biome-ignore lint/performance/noAwaitInLoops: Charge the shared page budget before reading the next prior category.
			const category = await presentCategory(ctx, user, row, budget);
			if (row.cycleId !== prior?._id) {
				return fail("DATA_INTEGRITY_ERROR");
			}
			if (
				!currentNames.names.has(category.name.trim().toLowerCase()) &&
				categoryNameMatches(category.name, input) &&
				(input.includeHidden || !category.isHidden)
			) {
				suggestions.push({
					category,
					priorActual: category.usage,
					priorPlanned: category.plan,
				});
			}
		}
		return boundExpenseResult(categoryPreviousPageSchema, {
			comparison: "trim_case_insensitive_name",
			currentCategoryCount: currentNames.count,
			currentCycle: categoryCycleContext(current),
			currentNamesComplete: true,
			includeHidden: input.includeHidden,
			sourceCycle: prior ? categoryCycleContext(prior) : null,
			suggestions,
			...matching,
			...(await expenseScanCoverage(
				page,
				suggestions.length,
				cursor === null,
				binding,
				args,
				user._id
			)),
		});
	},
});
export const types = internalQuery({
	args: { ...credentials, ...pageArgs },
	handler: async (ctx, args) => {
		if (!categoryReadsEnabled()) {
			return fail("FEATURE_NOT_ENABLED");
		}
		const { user } = await requireAccess(ctx, args, READ_SCOPE);
		const input = parseExpenseInput(
			categoryTypeListInputSchema,
			stripCategoryCredentials(args)
		);
		const matching = categoryMatching(input);
		const binding = await expenseCursorBinding([
			"categories.types",
			matching,
			input.sort,
		]);
		const cursor = await decodeExpenseCursor(
			input.cursor,
			binding,
			args,
			user._id
		);
		let page: PaginationResult<Doc<"category_types">>;
		try {
			page = await ctx.db
				.query("category_types")
				.withIndex("by_userId_order", (q) => q.eq("userId", user._id))
				.order(input.sort === "order_desc" ? "desc" : "asc")
				.paginate({ cursor, numItems: input.limit });
		} catch (error) {
			return expenseCursorFailure(error, cursor);
		}
		const budget = categoryReadBudget();
		budget(page.page.length);
		const result: CategoryTypeMetadata[] = [];
		for (const row of page.page) {
			// biome-ignore lint/performance/noAwaitInLoops: Charge the shared page budget before reading the next type.
			const categoryType = await presentCategoryType(
				ctx,
				user._id,
				row,
				budget
			);
			if (categoryNameMatches(categoryType.name, input)) {
				result.push(categoryType);
			}
		}
		return boundExpenseResult(categoryTypePageSchema, {
			types: result,
			...matching,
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
export const type = internalQuery({
	args: { ...credentials, categoryTypeId: v.string() },
	handler: async (ctx, args) => {
		if (!categoryReadsEnabled()) {
			return fail("FEATURE_NOT_ENABLED");
		}
		const { user } = await requireAccess(ctx, args, READ_SCOPE);
		const input = parseExpenseInput(
			categoryTypeGetInputSchema,
			stripCategoryCredentials(args)
		);
		const categoryType = await ownedExpenseEntity(
			ctx,
			user._id,
			"category_types",
			input.categoryTypeId
		);
		return boundExpenseResult(categoryTypeDetailSchema, {
			categoryType: await presentCategoryType(
				ctx,
				user._id,
				categoryType,
				categoryReadBudget()
			),
		});
	},
});
type CategoryApi = ApiFromModules<{
	categories: {
		list: typeof list;
		get: typeof get;
		previous: typeof previous;
		types: typeof types;
		type: typeof type;
	};
}>["categories"];
export const categoryReadRefs = {
	get: makeFunctionReference<
		"query",
		FunctionArgs<CategoryApi["get"]>,
		FunctionReturnType<CategoryApi["get"]>
	>("mcp/categoryReads:get"),
	list: makeFunctionReference<
		"query",
		FunctionArgs<CategoryApi["list"]>,
		FunctionReturnType<CategoryApi["list"]>
	>("mcp/categoryReads:list"),
	previous: makeFunctionReference<
		"query",
		FunctionArgs<CategoryApi["previous"]>,
		FunctionReturnType<CategoryApi["previous"]>
	>("mcp/categoryReads:previous"),
	type: makeFunctionReference<
		"query",
		FunctionArgs<CategoryApi["type"]>,
		FunctionReturnType<CategoryApi["type"]>
	>("mcp/categoryReads:type"),
	types: makeFunctionReference<
		"query",
		FunctionArgs<CategoryApi["types"]>,
		FunctionReturnType<CategoryApi["types"]>
	>("mcp/categoryReads:types"),
};
