// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.

import { ConvexError } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { forEachSequential } from "../lib/async";
import { fingerprintRequest } from "./idempotency";
import { MAX_INLINE_TAG_NAMES, tagNameIssue, tagNameKey } from "./tagNames";

export const MAX_OWNED_TAGS = 1000;
export const TAG_USAGE_EXPENSE_LIMIT = 10_000;
const TAG_USAGE_EXPENSE_BYTES = 4_000_000;

/** Exhaust the expense index in one snapshot or provide no rows to count. */
export const scanTagUsageExpenses = async (
	ctx: QueryCtx,
	userId: Id<"users">
) => {
	const scan = await ctx.db
		.query("expenses")
		.withIndex("by_userId_date", (q) => q.eq("userId", userId))
		.paginate({
			cursor: null,
			maximumBytesRead: TAG_USAGE_EXPENSE_BYTES,
			numItems: TAG_USAGE_EXPENSE_LIMIT + 1,
		});
	if (
		!scan.isDone ||
		scan.pageStatus === "SplitRequired" ||
		scan.page.length > TAG_USAGE_EXPENSE_LIMIT
	) {
		return "incomplete";
	}
	return scan.page;
};

export const hasOwnedTagNameKey = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	key: string
): Promise<boolean> => {
	for await (const tag of ctx.db
		.query("tags")
		.withIndex("by_userId", (q) => q.eq("userId", userId))) {
		if (tagNameKey(tag.name) === key) {
			return true;
		}
	}
	return false;
};

export const loadOwnedTagRange = async (ctx: QueryCtx, userId: Id<"users">) =>
	await ctx.db
		.query("tags")
		.withIndex("by_userId", (q) => q.eq("userId", userId))
		.take(MAX_OWNED_TAGS + 1);

export const listCliTags = async (ctx: QueryCtx, userId: Id<"users">) => {
	const tags = await loadOwnedTagRange(ctx, userId);
	if (tags.length > MAX_OWNED_TAGS) {
		throw new ConvexError("RESOURCE_LIMIT_EXCEEDED");
	}
	return tags;
};

const normalizeTagName = (raw: string): string => {
	if (tagNameIssue(raw)) {
		throw new ConvexError("INVALID_TAG_NAME");
	}
	return raw.trim();
};

const checkNewTagNames = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	normalized: readonly string[]
): Promise<void> => {
	const existing = await listCliTags(ctx, userId);
	const usedNames = new Set(existing.map((tag) => tagNameKey(tag.name)));
	for (const name of normalized) {
		const key = tagNameKey(name);
		if (usedNames.has(key)) {
			throw new ConvexError("TAG_NAME_CONFLICT");
		}
		usedNames.add(key);
	}
	if (existing.length + normalized.length > MAX_OWNED_TAGS) {
		throw new ConvexError("RESOURCE_LIMIT_EXCEEDED");
	}
};

export const planStandaloneTag = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	raw: string
): Promise<string> => {
	const name = normalizeTagName(raw);
	await checkNewTagNames(ctx, userId, [name]);
	return name;
};

export const planTagRename = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	input: { name: string; tagId: string },
	expectedEditSnapshot?: string
) => {
	const tagId = ctx.db.normalizeId("tags", input.tagId);
	const tag = tagId ? await ctx.db.get(tagId) : null;
	if (tag?.userId !== userId) {
		throw new ConvexError("TAG_NOT_FOUND");
	}

	const name = normalizeTagName(input.name);
	const beforeName = tag.name;
	const editSnapshot = await fingerprintRequest({ beforeName, input });
	if (
		expectedEditSnapshot !== undefined &&
		expectedEditSnapshot !== editSnapshot
	) {
		throw new ConvexError("TAG_RENAME_CONFLICT");
	}
	if (name === beforeName) {
		throw new ConvexError("TAG_RENAME_NO_CHANGE");
	}

	const tags = await listCliTags(ctx, userId);
	const key = tagNameKey(name);
	if (
		tags.some(
			(other) => other._id !== tag._id && tagNameKey(other.name) === key
		)
	) {
		throw new ConvexError("TAG_NAME_CONFLICT");
	}
	return { beforeName, editSnapshot, id: tag._id, name };
};

export const planInlineTags = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	names: readonly string[] | undefined
): Promise<string[]> => {
	if (!names?.length) {
		return [];
	}
	if (names.length > MAX_INLINE_TAG_NAMES) {
		throw new ConvexError("INVALID_TAG_NAME");
	}
	const normalized = names.map(normalizeTagName);
	await checkNewTagNames(ctx, userId, normalized);
	return normalized;
};

export const insertOwnedTag = async (
	ctx: MutationCtx,
	userId: Id<"users">,
	name: string
): Promise<Id<"tags">> =>
	await ctx.db.insert("tags", { createdAt: Date.now(), name, userId });

export const appendInlineTags = async (
	ctx: MutationCtx,
	userId: Id<"users">,
	existingIds: readonly Id<"tags">[],
	names: readonly string[] | undefined
): Promise<Id<"tags">[]> => {
	const planned = await planInlineTags(ctx, userId, names);
	const tagIds = [...existingIds];
	await forEachSequential(planned, async (name) => {
		tagIds.push(await insertOwnedTag(ctx, userId, name));
	});
	return tagIds;
};
