import {
	type ApiFromModules,
	type FunctionArgs,
	type FunctionReturnType,
	makeFunctionReference,
} from "convex/server";
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { internalQuery, type QueryCtx } from "../_generated/server";
import { type McpCredential, requireAccess } from "./access";
import { READ_SCOPE, tagReadsEnabled } from "./config";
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
import {
	tagDetailSchema,
	tagGetInputSchema,
	tagListInputSchema,
	tagPageSchema,
} from "./tagReadContracts";
import {
	checkedTagReference,
	presentTag,
	readRankedTagUsage,
	readTagUsage,
	stripTagCredentials,
	tagMatching,
	tagNameMatches,
} from "./tagReadHelpers";

const credentials = { resource: v.string(), tokenHash: v.string() };
const authorize = async (ctx: QueryCtx, credential: McpCredential) => {
	if (!tagReadsEnabled()) {
		return fail("FEATURE_NOT_ENABLED");
	}
	return await requireAccess(ctx, credential, READ_SCOPE);
};
export const list = internalQuery({
	args: {
		...credentials,
		cursor: v.optional(v.union(v.string(), v.null())),
		limit: v.optional(v.number()),
		mode: v.optional(v.union(v.literal("exact"), v.literal("partial"))),
		query: v.optional(v.string()),
		sort: v.optional(
			v.union(v.literal("created_asc"), v.literal("created_desc"))
		),
	},
	handler: async (ctx, args) => {
		const { user } = await authorize(ctx, args);
		const input = parseExpenseInput(
			tagListInputSchema,
			stripTagCredentials(args)
		);
		const matching = tagMatching(input);
		const binding = await expenseCursorBinding([
			"tags.list",
			matching,
			input.sort,
		]);
		const cursor = await decodeExpenseCursor(
			input.cursor,
			binding,
			args,
			user._id
		);
		const page = await (async () => {
			try {
				return await ctx.db
					.query("tags")
					.withIndex("by_userId_createdAt", (q) => q.eq("userId", user._id))
					.order(input.sort === "created_desc" ? "desc" : "asc")
					.paginate({ cursor, numItems: input.limit });
			} catch (error) {
				return expenseCursorFailure(error, cursor);
			}
		})();
		const selected: Doc<"tags">[] = [];
		for (const row of page.page) {
			const ref = checkedTagReference(row, user._id);
			if (tagNameMatches(ref.name, matching)) {
				selected.push(row);
			}
		}
		const usage = await readTagUsage(ctx, user._id, selected);
		return boundExpenseResult(tagPageSchema, {
			tags: selected.map((row) => presentTag(row, user._id, usage)),
			...matching,
			...(await expenseScanCoverage(
				page,
				selected.length,
				cursor === null,
				binding,
				args,
				user._id
			)),
		});
	},
});
export const get = internalQuery({
	args: { ...credentials, tagId: v.string() },
	handler: async (ctx, args) => {
		const { user } = await authorize(ctx, args);
		const input = parseExpenseInput(
			tagGetInputSchema,
			stripTagCredentials(args)
		);
		const tag = await ownedExpenseEntity(ctx, user._id, "tags", input.tagId);
		const usage = await readTagUsage(ctx, user._id, [tag]);
		return boundExpenseResult(tagDetailSchema, {
			tag: presentTag(tag, user._id, usage),
		});
	},
});
export const usage = internalQuery({
	args: {
		...credentials,
		cursor: v.optional(v.union(v.string(), v.null())),
		limit: v.optional(v.number()),
		sort: v.optional(v.union(v.literal("most_used"), v.literal("least_used"))),
		usage: v.optional(
			v.union(v.literal("all"), v.literal("in_use"), v.literal("unused"))
		),
	},
	handler: async (ctx, args) => {
		const { user } = await authorize(ctx, args);
		return await readRankedTagUsage(
			ctx,
			user._id,
			args,
			stripTagCredentials(args)
		);
	},
});
type TagApi = ApiFromModules<{
	tags: { list: typeof list; get: typeof get; usage: typeof usage };
}>["tags"];
export const tagReadRefs = {
	get: makeFunctionReference<
		"query",
		FunctionArgs<TagApi["get"]>,
		FunctionReturnType<TagApi["get"]>
	>("mcp/tagReads:get"),
	list: makeFunctionReference<
		"query",
		FunctionArgs<TagApi["list"]>,
		FunctionReturnType<TagApi["list"]>
	>("mcp/tagReads:list"),
	usage: makeFunctionReference<
		"query",
		FunctionArgs<TagApi["usage"]>,
		FunctionReturnType<TagApi["usage"]>
	>("mcp/tagReads:usage"),
};
