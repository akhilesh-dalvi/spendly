import { z } from "zod";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { getRevision } from "../domain/revisions";
import {
	loadOwnedTagRange,
	MAX_OWNED_TAGS,
	scanTagUsageExpenses,
	TAG_USAGE_EXPENSE_LIMIT,
} from "../domain/tagOperations";
import type { McpCredential } from "./access";
import { fail } from "./errors";
import {
	boundExpenseResult,
	decodeExpenseCursor,
	encodeExpenseCursor,
	expenseCursorBinding,
	namedRef,
	ownedExpenseEntity,
	parseExpenseInput,
} from "./expenseReadHelpers";
import {
	type TagMetadata,
	type TagUsage,
	type TagUsagePage,
	tagMetadataSchema,
	tagReferenceSchema,
	tagUsageInputSchema,
	tagUsagePageSchema,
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
const continuationSchema = z.strictObject({
	offset: z.number().int().positive().max(MAX_OWNED_TAGS),
	snapshot: z.string().regex(/^[a-f0-9]{64}$/u),
});
const readContinuation = (cursor: string) => {
	try {
		return continuationSchema.parse(JSON.parse(cursor));
	} catch {
		return fail("INVALID_INPUT");
	}
};

type UsageInput = z.output<typeof tagUsageInputSchema>;
type RankedTag = NonNullable<TagUsagePage["tags"]>[number];
const rankTagUsage = (
	expenses: Doc<"expenses">[],
	tags: RankedTag[],
	userId: Id<"users">,
	sort: UsageInput["sort"]
) => {
	const byId = new Map(tags.map((tag) => [tag.id, tag]));
	for (const expense of expenses) {
		if (expense.userId !== userId) {
			return fail("DATA_INTEGRITY_ERROR");
		}
		for (const id of storedTagIds(expense.tagIds)) {
			const tag = byId.get(id);
			if (!tag) {
				return fail("DATA_INTEGRITY_ERROR");
			}
			tag.expenseCount += 1;
		}
	}
	const direction = sort === "most_used" ? -1 : 1;
	return tags.sort(
		(a, b) =>
			direction * (a.expenseCount - b.expenseCount) ||
			a.name.localeCompare(b.name, "en") ||
			a.id.localeCompare(b.id, "en")
	);
};

const matchesUsage = (tag: RankedTag, usage: UsageInput["usage"]) =>
	usage === "all" ||
	(usage === "in_use" ? tag.expenseCount > 0 : tag.expenseCount === 0);

const encoder = new TextEncoder();
const MAX_RESULT_BYTES = 32_768;
const fitsTagPage = (page: TagUsagePage) =>
	encoder.encode(JSON.stringify(page)).byteLength <= MAX_RESULT_BYTES;

const pageRankedTags = async (
	matched: RankedTag[],
	offset: number,
	limit: number,
	cursorAt: (offset: number) => Promise<string>,
	summary: Omit<TagUsagePage, "tags" | "nextCursor" | "isDone">
) => {
	const tags = matched.slice(offset, offset + limit);
	const end = offset + tags.length;
	const isDone = end === matched.length;
	const page = {
		...summary,
		isDone,
		nextCursor: isDone ? null : await cursorAt(end),
		tags,
	};
	if (fitsTagPage(page)) {
		return page;
	}
	// Reserve cursor space before trimming; only sign again at the final offset.
	page.isDone = false;
	page.nextCursor ??= await cursorAt(end);
	while (!fitsTagPage(page)) {
		if (tags.length <= 1) {
			return fail("RESOURCE_LIMIT_EXCEEDED");
		}
		tags.pop();
	}
	page.nextCursor = await cursorAt(offset + tags.length);
	return page;
};

export const readRankedTagUsage = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	credential: McpCredential,
	raw: unknown
) => {
	const input = parseExpenseInput(tagUsageInputSchema, raw);
	const { cursor, limit, sort, usage } = input;
	const binding = await expenseCursorBinding(["tags.usage", usage, sort]);
	const decoded = await decodeExpenseCursor(
		cursor,
		binding,
		credential,
		userId
	);
	const previous = decoded === null ? null : readContinuation(decoded);
	const rows = await loadOwnedTagRange(ctx, userId);
	if (rows.length > MAX_OWNED_TAGS) {
		return fail("RESOURCE_LIMIT_EXCEEDED");
	}
	const tags = rows.map((row) => ({
		...checkedTagReference(row, userId),
		expenseCount: 0,
	}));
	const summary = {
		expenseLimit: TAG_USAGE_EXPENSE_LIMIT,
		scope: "all_owned_expenses",
		sort,
		tagCount: tags.length,
		usage,
	} satisfies Partial<TagUsagePage>;
	const expenses = await scanTagUsageExpenses(ctx, userId);
	if (expenses === "incomplete") {
		return boundExpenseResult(tagUsagePageSchema, {
			...summary,
			expensesCounted: null,
			inUseCount: null,
			isDone: false,
			matchedCount: null,
			nextCursor: null,
			status: "expense_limit_reached",
			tags: null,
			unusedCount: null,
		});
	}
	const ranked = rankTagUsage(expenses, tags, userId, sort);
	const snapshot = await expenseCursorBinding([expenses.length, ranked]);
	if (previous && previous.snapshot !== snapshot) {
		return fail("REVISION_CONFLICT");
	}
	const inUseCount = ranked.filter((tag) => tag.expenseCount > 0).length;
	const matched = ranked.filter((tag) => matchesUsage(tag, usage));
	if (previous && previous.offset >= matched.length) {
		return fail("INVALID_INPUT");
	}
	const page = await pageRankedTags(
		matched,
		previous?.offset ?? 0,
		limit,
		async (offset) =>
			await encodeExpenseCursor(
				JSON.stringify({ offset, snapshot }),
				binding,
				credential,
				userId
			),
		{
			...summary,
			expensesCounted: expenses.length,
			inUseCount,
			matchedCount: matched.length,
			status: "complete",
			unusedCount: ranked.length - inUseCount,
		}
	);
	return boundExpenseResult(tagUsagePageSchema, page);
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
