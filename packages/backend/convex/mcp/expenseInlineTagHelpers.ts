import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { tagNameKey } from "../domain/tagNames";
import { loadOwnedTagRange, MAX_OWNED_TAGS } from "../domain/tagOperations";
import { forEachSequential } from "../lib/async";
import { tagWritesEnabled } from "./config";
import { fail } from "./errors";
import { requirePermission } from "./permissions";
import { insertMcpTag } from "./tagWriteEffectHelpers";

const MAX_TAGS_PER_EXPENSE = 20;

export const requireInlineTagWrite = (
	connection: Doc<"mcp_connections">,
	input: { newTagNames?: readonly string[] }
) => {
	if (input.newTagNames?.length) {
		if (!tagWritesEnabled()) {
			fail("FEATURE_NOT_ENABLED");
		}
		requirePermission(connection, "createRecords");
	}
};

export const resolveInlineExpenseTags = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	tagIds: string[],
	names: string[] | undefined,
	expectedNewNames?: readonly string[]
) => {
	const newTagNames: string[] = [];
	if (!names?.length) {
		return { newTagNames, tagIds };
	}

	// The full bounded range is needed for uniqueness and OCC, but only the
	// matched IDs and the proposed new names may affect the reviewed operation.
	const ownedTags = await loadOwnedTagRange(ctx, userId);
	if (ownedTags.length > MAX_OWNED_TAGS) {
		fail("RESOURCE_LIMIT_EXCEEDED");
	}
	const ids = new Set(tagIds);
	for (const raw of names) {
		const name = raw.trim();
		const key = tagNameKey(name);
		const matches = ownedTags.filter((tag) => tagNameKey(tag.name) === key);
		const [match] = matches;
		if (matches.length > 1) {
			fail(expectedNewNames ? "REVISION_CONFLICT" : "INVALID_INPUT");
		}
		if (match) {
			ids.add(match._id);
		} else {
			newTagNames.push(name);
		}
	}
	if (
		expectedNewNames &&
		(expectedNewNames.length !== newTagNames.length ||
			expectedNewNames.some((name, index) => name !== newTagNames[index]))
	) {
		fail("REVISION_CONFLICT");
	}
	if (ownedTags.length + newTagNames.length > MAX_OWNED_TAGS) {
		fail("RESOURCE_LIMIT_EXCEEDED");
	}
	if (ids.size + newTagNames.length > MAX_TAGS_PER_EXPENSE) {
		fail("RESOURCE_LIMIT_EXCEEDED");
	}
	return { newTagNames, tagIds: [...ids] };
};

export const createExpenseTags = async (
	ctx: MutationCtx,
	userId: Id<"users">,
	names: string[] | undefined,
	now: number
): Promise<Id<"tags">[]> => {
	const ids: Id<"tags">[] = [];
	await forEachSequential(names ?? [], async (name) => {
		ids.push(await insertMcpTag(ctx, userId, name, now));
	});
	return ids;
};
