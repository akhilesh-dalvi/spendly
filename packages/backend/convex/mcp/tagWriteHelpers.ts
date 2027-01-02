import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { tagNameKey } from "../domain/tagNames";
import {
	hasOwnedTagNameKey,
	loadOwnedTagRange,
	MAX_OWNED_TAGS,
} from "../domain/tagOperations";
import {
	TAG_WRITE_NOTICE,
	type TagSnapshot,
	type TagWriteCommand,
	type TagWriteErrorCode,
	type TagWriteProposal,
	tagSnapshotSchema,
	tagWriteCommandSchema,
	tagWriteErrorCodeSchema,
	tagWriteProposalSchema,
} from "./tagWriteContracts";

export type TagWriteContext = QueryCtx | MutationCtx;
export class TagWriteFailure extends Error {
	readonly code: TagWriteErrorCode;
	constructor(code: TagWriteErrorCode) {
		super(code);
		this.code = code;
	}
}
export const rejectTagWrite = (code: TagWriteErrorCode): never => {
	throw new TagWriteFailure(code);
};
export const knownTagWriteFailure = (
	error: unknown
): TagWriteFailure | null => {
	if (error instanceof TagWriteFailure) {
		return error;
	}
	if (!(error instanceof ConvexError)) {
		return null;
	}
	const data: unknown = error.data;
	const parsed = tagWriteErrorCodeSchema.safeParse(
		data && typeof data === "object" && "code" in data ? data.code : data
	);
	return parsed.success ? new TagWriteFailure(parsed.data) : null;
};
export const parseTagCommand = (raw: unknown): TagWriteCommand => {
	const parsed = tagWriteCommandSchema.safeParse(raw);
	return parsed.success ? parsed.data : rejectTagWrite("INVALID_INPUT");
};
const canonicalValue = (value: unknown): unknown => {
	if (Array.isArray(value)) {
		return value.map(canonicalValue);
	}
	if (value && typeof value === "object") {
		return Object.fromEntries(
			Object.entries(value)
				.sort(([left], [right]) => left.localeCompare(right))
				.map(([key, entry]) => [key, canonicalValue(entry)])
		);
	}
	return typeof value === "number" && !Number.isFinite(value)
		? String(value)
		: value;
};
/** Hash all raw fields, including unrelated legacy expense fields; never disclose them. */
export const tagFingerprint = async (value: unknown): Promise<string> => {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(JSON.stringify(canonicalValue(value)))
	);
	return Array.from(new Uint8Array(digest), (byte) =>
		byte.toString(16).padStart(2, "0")
	).join("");
};
const revisionOf = (value: number | undefined): number => {
	const revision = value ?? 1;
	return Number.isSafeInteger(revision) && revision > 0
		? revision
		: rejectTagWrite("DATA_INTEGRITY_ERROR");
};
const nextRevision = (revision: number) =>
	revision < Number.MAX_SAFE_INTEGER
		? revision + 1
		: rejectTagWrite("RESOURCE_LIMIT_EXCEEDED");
const assertRevision = (actual: number, expected: number) => {
	if (actual !== expected) {
		rejectTagWrite("REVISION_CONFLICT");
	}
};
const snapshot = (tag: Doc<"tags">): TagSnapshot => {
	const parsed = tagSnapshotSchema.safeParse({
		id: tag._id,
		name: tag.name,
		revision: revisionOf(tag.revision),
	});
	return parsed.success ? parsed.data : rejectTagWrite("DATA_INTEGRITY_ERROR");
};
const ownedTag = async (
	ctx: TagWriteContext,
	userId: Id<"users">,
	value: string
) => {
	const id = ctx.db.normalizeId("tags", value);
	const tag = id ? await ctx.db.get(id) : null;
	if (!tag || tag.userId !== userId) {
		return rejectTagWrite("RESOURCE_NOT_FOUND");
	}
	snapshot(tag);
	return tag;
};
const emptyProposal = (
	operation: TagWriteCommand["operation"]
): TagWriteProposal => ({
	after: [],
	afterRevision: 1,
	before: [],
	beforeRevision: null,
	changed: false,
	created: false,
	expenseId: null,
	notice: TAG_WRITE_NOTICE,
	operation,
	reused: false,
	tagId: null,
});
const resolveCreate = async (
	ctx: TagWriteContext,
	userId: Id<"users">,
	input: Extract<TagWriteCommand, { operation: "create_tag" }>,
	proposal: TagWriteProposal,
	deps: unknown[]
) => {
	// A complete bounded range participates in Convex OCC; never sample uniqueness.
	const tags = await loadOwnedTagRange(ctx, userId);
	if (tags.length > MAX_OWNED_TAGS) {
		return rejectTagWrite("RESOURCE_LIMIT_EXCEEDED");
	}
	deps.push(tags);
	const key = tagNameKey(input.name);
	const matches = tags.filter((tag) => tagNameKey(tag.name) === key);
	if (
		matches.length > 1 ||
		(matches.length === 1 && input.onDuplicate === "error")
	) {
		return rejectTagWrite("INVALID_INPUT");
	}
	const [match] = matches;
	if (match) {
		const before = snapshot(match);
		Object.assign(proposal, {
			after: [before],
			afterRevision: before.revision,
			before: [before],
			beforeRevision: before.revision,
			reused: true,
			tagId: match._id,
		});
		return;
	}
	if (tags.length === MAX_OWNED_TAGS) {
		return rejectTagWrite("RESOURCE_LIMIT_EXCEEDED");
	}
	Object.assign(proposal, {
		after: [{ id: null, name: input.name, revision: 1 }],
		changed: true,
		created: true,
	});
};
const resolveRename = async (
	ctx: TagWriteContext,
	userId: Id<"users">,
	input: Extract<TagWriteCommand, { operation: "rename_tag" }>,
	proposal: TagWriteProposal,
	deps: unknown[]
) => {
	const tag = await ownedTag(ctx, userId, input.tagId);
	deps.push(tag);
	const before = snapshot(tag);
	assertRevision(before.revision, input.expectedRevision);
	const changed = tag.name !== input.name;
	const key = tagNameKey(input.name);
	if (
		key !== tagNameKey(tag.name) &&
		(await hasOwnedTagNameKey(ctx, userId, key))
	) {
		return rejectTagWrite("INVALID_INPUT");
	}
	const revision = changed ? nextRevision(before.revision) : before.revision;
	Object.assign(proposal, {
		after: [{ ...before, name: input.name, revision }],
		afterRevision: revision,
		before: [before],
		beforeRevision: before.revision,
		changed,
		tagId: tag._id,
	});
};
const resolveExpenseTags = async (
	ctx: TagWriteContext,
	userId: Id<"users">,
	input: Extract<TagWriteCommand, { operation: "update_expense_tags" }>,
	proposal: TagWriteProposal,
	deps: unknown[]
) => {
	const id = ctx.db.normalizeId("expenses", input.expenseId);
	const expense = id ? await ctx.db.get(id) : null;
	if (!expense || expense.userId !== userId) {
		return rejectTagWrite("RESOURCE_NOT_FOUND");
	}
	deps.push(expense);
	const revision = revisionOf(expense.revision);
	assertRevision(revision, input.expectedRevision);
	const beforeIds = expense.tagIds ?? [];
	if (beforeIds.length > 20 || new Set(beforeIds).size !== beforeIds.length) {
		return rejectTagWrite("DATA_INTEGRITY_ERROR");
	}
	const requested = input.tagIds ?? [];
	const tags = new Map<string, TagSnapshot>();
	for (const tagId of new Set([...beforeIds, ...requested])) {
		// biome-ignore lint/performance/noAwaitInLoops: Verify each tag before adding it to the ordered snapshot.
		const tag = await ownedTag(ctx, userId, tagId);
		deps.push(tag);
		tags.set(tagId, snapshot(tag));
	}
	let afterIds: string[];
	switch (input.mode) {
		case "add":
			afterIds = [...new Set([...beforeIds, ...requested])];
			break;
		case "remove":
			afterIds = beforeIds.filter((tagId) => !requested.includes(tagId));
			break;
		case "replace":
			afterIds = requested;
			break;
		case "clear":
			afterIds = [];
			break;
		default:
			throw new Error("Unreachable tag mode");
	}
	if (afterIds.length > 20) {
		return rejectTagWrite("RESOURCE_LIMIT_EXCEEDED");
	}
	const changed =
		beforeIds.length !== afterIds.length ||
		beforeIds.some((tagId) => !afterIds.includes(tagId));
	// Set-equivalent operations retain ordering, undefined vs [], spelling and provenance.
	if (!changed) {
		afterIds = beforeIds;
	}
	const snapshots = (ids: readonly string[]) =>
		ids.map((tagId) => {
			const tag = tags.get(tagId);
			if (!tag) {
				throw new Error("Missing resolved tag snapshot");
			}
			return tag;
		});
	Object.assign(proposal, {
		after: snapshots(afterIds),
		afterRevision: changed ? nextRevision(revision) : revision,
		before: snapshots(beforeIds),
		beforeRevision: revision,
		changed,
		expenseId: expense._id,
	});
};
export const resolveTagWrite = async (
	ctx: TagWriteContext,
	user: Doc<"users">,
	input: TagWriteCommand
) => {
	const proposal = emptyProposal(input.operation);
	const deps: unknown[] = [];
	switch (input.operation) {
		case "create_tag":
			await resolveCreate(ctx, user._id, input, proposal, deps);
			break;
		case "rename_tag":
			await resolveRename(ctx, user._id, input, proposal, deps);
			break;
		case "update_expense_tags":
			await resolveExpenseTags(ctx, user._id, input, proposal, deps);
			break;
		default:
			throw new Error("Unreachable tag operation");
	}
	const parsed = tagWriteProposalSchema.safeParse(proposal);
	if (!parsed.success) {
		return rejectTagWrite("DATA_INTEGRITY_ERROR");
	}
	return { fingerprint: await tagFingerprint(deps), proposal: parsed.data };
};
