import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { getRevision } from "../domain/revisions";
import { fail } from "./errors";
import {
	boundExpenseResult,
	namedRef,
	ownedExpenseEntity,
} from "./expenseReadHelpers";
import {
	type TagMetadata,
	type TagUsage,
	tagMetadataSchema,
	tagReferenceSchema,
} from "./tagReadContracts";

const USAGE_LIMIT = 1000;
export const stripTagCredentials = (args: {
	tokenHash: string;
	resource: string;
}) => {
	const { tokenHash: _tokenHash, resource: _resource, ...input } = args;
	return input;
};
export const tagMatching = (input: {
	query?: string;
	mode: "exact" | "partial";
}) => ({
	matchingMode: input.mode,
	normalizedQuery: input.query?.trim().toLowerCase() ?? null,
});
export const tagNameMatches = (
	name: string,
	matching: ReturnType<typeof tagMatching>
) => {
	if (matching.normalizedQuery === null) {
		return true;
	}
	const candidate = name.trim().toLowerCase();
	return matching.matchingMode === "exact"
		? candidate === matching.normalizedQuery
		: candidate.includes(matching.normalizedQuery);
};
export const checkedTagReference = (row: Doc<"tags">, userId: Id<"users">) => {
	if (row.userId !== userId) {
		return fail("DATA_INTEGRITY_ERROR");
	}
	return boundExpenseResult(tagReferenceSchema, namedRef(row));
};
const storedTagIds = (value: unknown): string[] => {
	// Legacy null/absent links mean untagged; other malformed shapes fail closed.
	if (value === null || value === undefined) {
		return [];
	}
	if (!Array.isArray(value)) {
		return fail("DATA_INTEGRITY_ERROR");
	}
	if (value.length > 20) {
		return fail("RESOURCE_LIMIT_EXCEEDED");
	}
	if (
		new Set(value).size !== value.length ||
		!value.every((id): id is string => typeof id === "string")
	) {
		return fail("DATA_INTEGRITY_ERROR");
	}
	return value;
};
/** No expense/cycle/account joins or money interpretation: tag usage is user-wide.
 * Cache ownership checks across the prefix, and count only selected output tags.
 * The overflow sentinel establishes incompleteness, not verified usage.
 */
export const readTagUsage = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	selected: Doc<"tags">[]
): Promise<Map<string, TagUsage>> => {
	const verified = new Set<string>();
	const counts = new Map<string, number>();
	for (const row of selected) {
		checkedTagReference(row, userId);
		verified.add(row._id);
		counts.set(row._id, 0);
	}
	const expenses = await ctx.db
		.query("expenses")
		.withIndex("by_userId_date_createdAt", (q) => q.eq("userId", userId))
		.order("asc")
		.take(USAGE_LIMIT + 1);
	const prefix = expenses.slice(0, USAGE_LIMIT);
	for (const expense of prefix) {
		if (expense.userId !== userId) {
			return fail("DATA_INTEGRITY_ERROR");
		}
		const tagIds = storedTagIds(expense.tagIds);
		// Verify every link before counting any link from this expense.
		for (const tagId of tagIds) {
			if (!verified.has(tagId)) {
				checkedTagReference(
					// biome-ignore lint/performance/noAwaitInLoops: Finish each ownership check before marking the tag ID verified.
					await ownedExpenseEntity(ctx, userId, "tags", tagId, true),
					userId
				);
				verified.add(tagId);
			}
		}
		for (const tagId of tagIds) {
			const count = counts.get(tagId);
			if (count !== undefined) {
				counts.set(tagId, count + 1);
			}
		}
	}
	const complete = expenses.length <= USAGE_LIMIT;
	const result = new Map<string, TagUsage>();
	for (const [id, expenseCount] of counts) {
		result.set(id, {
			complete,
			countKind: complete ? "exact" : "verified_lower_bound",
			expenseCount,
			order: "date_created_asc",
			scanLimit: USAGE_LIMIT,
			scannedExpenseCount: prefix.length,
			scope: "all_owned_expenses",
		});
	}
	return result;
};
export const presentTag = (
	row: Doc<"tags">,
	userId: Id<"users">,
	usage: Map<string, TagUsage>
): TagMetadata =>
	boundExpenseResult(tagMetadataSchema, {
		...checkedTagReference(row, userId),
		createdAt: row.createdAt,
		createdSource: row.createdSource ?? null,
		lastModifiedSource: row.lastModifiedSource ?? null,
		revision: getRevision(row.revision),
		updatedAt: row.updatedAt ?? null,
		usage: usage.get(row._id),
	});
