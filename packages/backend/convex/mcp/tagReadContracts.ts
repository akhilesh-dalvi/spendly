import { z } from "zod";
import {
	MAX_OWNED_TAGS,
	TAG_USAGE_EXPENSE_LIMIT,
} from "../domain/tagOperations";

const id = z.string().min(1).max(200);
// Stored names are read-compatible, not rewritten to write-time normalization.
export const tagReferenceSchema = z.strictObject({
	id,
	name: z
		.string()
		.min(1)
		.max(200)
		.refine((value) => value.trim().length > 0),
});
export const tagListInputSchema = z.strictObject({
	cursor: z.string().min(1).max(8192).nullable().optional(),
	limit: z
		.number()
		.int()
		.min(1)
		.max(50)
		.default(20)
		.describe(
			"Tag rows scanned before name filtering; empty continuation pages are valid."
		),
	mode: z.enum(["exact", "partial"]).default("exact"),
	query: z.string().max(200).trim().min(1).optional(),
	sort: z.enum(["created_asc", "created_desc"]).default("created_asc"),
});
export const tagGetInputSchema = z.strictObject({ tagId: id });
const source = z.enum(["web", "cli", "cli_agent", "mcp"]).nullable();
export const tagUsageSchema = z
	.strictObject({
		complete: z
			.boolean()
			.describe(
				"Only true when the user-wide expense index is exhausted. Includes cycleless expenses and archived-account expenses."
			),
		countKind: z.enum(["exact", "verified_lower_bound"]),
		expenseCount: z
			.number()
			.int()
			.min(0)
			.max(1000)
			.describe(
				"Distinct owned expenses referencing this tag in the verified prefix, never a monetary total."
			),
		order: z.literal("date_created_asc"),
		scanLimit: z.literal(1000),
		scannedExpenseCount: z.number().int().min(0).max(1000),
		scope: z.literal("all_owned_expenses"),
	})
	.describe(
		"One shared user-wide scan per query: first 1000 expenses plus an uncounted overflow sentinel. All tag links in the counted prefix are verified; unscanned links are not verified."
	);
export const tagMetadataSchema = z.strictObject({
	...tagReferenceSchema.shape,
	createdAt: z.number().finite().nonnegative(),
	createdSource: source,
	lastModifiedSource: source,
	revision: z
		.number()
		.int()
		.positive()
		.safe()
		.describe("Absent legacy revisions are 1."),
	updatedAt: z.number().finite().nonnegative().nullable(),
	usage: tagUsageSchema,
});
export const tagPageSchema = z.strictObject({
	complete: z
		.boolean()
		.describe(
			"Tag index exhausted, independent of expense usage completeness."
		),
	globalFilteredCount: z
		.number()
		.int()
		.min(0)
		.max(50)
		.nullable()
		.describe(
			"Exact number of matching TAGS only when the first tag page exhausts the index; otherwise null. Not an expense count, and does not imply complete usage."
		),
	isDone: z.boolean(),
	matchingMode: z.enum(["exact", "partial"]),
	nextCursor: z
		.string()
		.min(1)
		.max(8192)
		.nullable()
		.describe(
			"User/token/filter/sort-bound; restart after credential refresh. Concurrent edits are not snapshot isolated."
		),
	normalizedQuery: z.string().max(400).nullable(),
	pageMatchedCount: z.number().int().min(0).max(50),
	scanIncomplete: z.boolean(),
	scanned: z.number().int().min(0).max(50),
	tags: z.array(tagMetadataSchema).max(50),
});
export const tagDetailSchema = z.strictObject({ tag: tagMetadataSchema });

const tagUsageFilter = z.enum(["all", "in_use", "unused"]);
const tagUsageSort = z.enum(["most_used", "least_used"]);
export const tagUsageInputSchema = z.strictObject({
	cursor: tagListInputSchema.shape.cursor,
	limit: z.number().int().min(1).max(50).default(20),
	sort: tagUsageSort.default("most_used"),
	usage: tagUsageFilter.default("all"),
});
const expenseCount = z.number().int().min(0).max(TAG_USAGE_EXPENSE_LIMIT);
const tagCount = z.number().int().min(0).max(MAX_OWNED_TAGS);
export const tagUsagePageSchema = z
	.strictObject({
		expenseLimit: z
			.literal(TAG_USAGE_EXPENSE_LIMIT)
			.describe(
				"Expense scan ceiling, not a total; large records can stop the scan sooner."
			),
		expensesCounted: expenseCount.nullable(),
		inUseCount: tagCount.nullable(),
		isDone: z
			.boolean()
			.describe("True when the complete ranking has no more pages."),
		matchedCount: tagCount.nullable(),
		nextCursor: z.string().min(1).max(8192).nullable(),
		scope: z.literal("all_owned_expenses"),
		sort: tagUsageSort,
		status: z.enum(["complete", "expense_limit_reached"]),
		tagCount,
		tags: z
			.array(tagReferenceSchema.extend({ expenseCount }))
			.max(50)
			.nullable(),
		unusedCount: tagCount.nullable(),
		usage: tagUsageFilter,
	})
	.refine((page) => {
		const incomplete = page.status === "expense_limit_reached";
		const usage = [
			page.expensesCounted,
			page.inUseCount,
			page.matchedCount,
			page.tags,
			page.unusedCount,
		];
		return (
			usage.every((value) => (value === null) === incomplete) &&
			(incomplete
				? !page.isDone && page.nextCursor === null
				: page.isDone === (page.nextCursor === null))
		);
	}, "Usage requires a complete expense scan and a consistent continuation.");

export type TagUsageInput = z.input<typeof tagUsageInputSchema>;
export type TagUsagePage = z.output<typeof tagUsagePageSchema>;
export type TagListInput = z.input<typeof tagListInputSchema>;
export type TagGetInput = z.input<typeof tagGetInputSchema>;
export type TagUsage = z.output<typeof tagUsageSchema>;
export type TagMetadata = z.output<typeof tagMetadataSchema>;
export type TagPage = z.output<typeof tagPageSchema>;
export type TagDetail = z.output<typeof tagDetailSchema>;
export interface TagReadBackend {
	getTag: (input: TagGetInput) => Promise<TagDetail>;
	listTags: (input: TagListInput) => Promise<TagPage>;
	usage: (input: TagUsageInput) => Promise<TagUsagePage>;
}
