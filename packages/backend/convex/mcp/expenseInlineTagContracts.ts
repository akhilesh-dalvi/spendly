import { v } from "convex/values";
import { z } from "zod";
import {
	MAX_INLINE_TAG_NAMES,
	tagNameIssue,
	tagNameKey,
} from "../domain/tagNames";

const names = z
	.array(z.string().refine((name) => !tagNameIssue(name)))
	.max(MAX_INLINE_TAG_NAMES)
	.refine((values) => new Set(values.map(tagNameKey)).size === values.length);

export const expenseInlineTagInputSchema = names
	.optional()
	.describe(
		"Names to attach or create atomically with the expense. Supply at most 20 unique names, each 1–100 characters after trimming, without control characters. A unique existing name matches case-insensitively."
	);
export const expenseNewTagNamesSchema = names
	.min(1)
	.refine((values) => values.every((name) => name === name.trim()))
	.optional();
export const expenseCreatedTagIdsSchema = z
	.array(z.string().min(1).max(200))
	.min(1)
	.max(MAX_INLINE_TAG_NAMES)
	.optional();

// Length, uniqueness and name rules are checked by both prepare handlers.
export const optionalInlineTagStrings = v.optional(v.array(v.string()));

/** Omit the empty list rather than storing a different representation of old inputs. */
export const omitEmptyInlineTags = <T extends { newTagNames?: string[] }>({
	newTagNames,
	...rest
}: T) => (newTagNames?.length ? { ...rest, newTagNames } : rest);
