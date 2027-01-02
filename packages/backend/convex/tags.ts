import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { nextRevision } from "./domain/revisions";
import { tagNameKey } from "./domain/tagNames";
import { hasOwnedTagNameKey, insertOwnedTag } from "./domain/tagOperations";
import { getCurrentUser } from "./helpers";
import { forEachSequential } from "./lib/async";

export const list = query({
	args: {},
	handler: async (ctx) => {
		const user = await getCurrentUser(ctx);
		return await ctx.db
			.query("tags")
			.withIndex("by_userId", (q) => q.eq("userId", user._id))
			.collect();
	},
});

export const listWithUsage = query({
	args: {},
	handler: async (ctx) => {
		const user = await getCurrentUser(ctx);
		const tags = await ctx.db
			.query("tags")
			.withIndex("by_userId", (q) => q.eq("userId", user._id))
			.collect();

		const expenses = await ctx.db
			.query("expenses")
			.withIndex("by_userId_date", (q) => q.eq("userId", user._id))
			.collect();

		const tagUsage = new Map<Id<"tags">, number>();
		for (const expense of expenses) {
			if (expense.tagIds) {
				for (const tagId of expense.tagIds) {
					tagUsage.set(tagId, (tagUsage.get(tagId) || 0) + 1);
				}
			}
		}

		return tags.map((tag) => ({
			...tag,
			usageCount: tagUsage.get(tag._id) || 0,
		}));
	},
});

export const create = mutation({
	args: {
		name: v.string(),
	},
	handler: async (ctx, args) => {
		const user = await getCurrentUser(ctx);

		if (await hasOwnedTagNameKey(ctx, user._id, tagNameKey(args.name))) {
			throw new ConvexError("TAG_NAME_CONFLICT");
		}

		return await insertOwnedTag(ctx, user._id, args.name);
	},
});

export const update = mutation({
	args: {
		name: v.string(),
		tagId: v.id("tags"),
	},
	handler: async (ctx, args) => {
		const user = await getCurrentUser(ctx);
		const tag = await ctx.db.get(args.tagId);

		if (!tag || tag.userId !== user._id) {
			throw new Error("Tag not found");
		}

		if (args.name === tag.name) {
			return tag;
		}

		const key = tagNameKey(args.name);
		if (
			key !== tagNameKey(tag.name) &&
			(await hasOwnedTagNameKey(ctx, user._id, key))
		) {
			throw new ConvexError("TAG_NAME_CONFLICT");
		}

		await ctx.db.patch(args.tagId, { name: args.name });
		return await ctx.db.get(args.tagId);
	},
});

export const remove = mutation({
	args: { tagId: v.id("tags") },
	handler: async (ctx, args) => {
		const user = await getCurrentUser(ctx);
		const tag = await ctx.db.get(args.tagId);

		if (!tag || tag.userId !== user._id) {
			throw new Error("Tag not found");
		}

		const expenses = await ctx.db
			.query("expenses")
			.withIndex("by_userId_date", (q) => q.eq("userId", user._id))
			.collect();

		await forEachSequential(expenses, async (exp) => {
			if (exp.tagIds?.includes(args.tagId)) {
				await ctx.db.patch(exp._id, {
					lastModifiedSource: "web",
					revision: nextRevision(exp.revision),
					tagIds: exp.tagIds.filter((id) => id !== args.tagId),
				});
			}
		});

		await ctx.db.delete(args.tagId);
		return { success: true };
	},
});
