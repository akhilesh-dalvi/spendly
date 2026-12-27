import { defineTable } from "convex/server";
import { v } from "convex/values";
import { TAG_WRITE_NOTICE } from "./tagWriteContracts";

const nullableString = v.union(v.string(), v.null());
const nullableNumber = v.union(v.number(), v.null());
export const tagOperationValidator = v.union(
	v.literal("create_tag"),
	v.literal("rename_tag"),
	v.literal("update_expense_tags")
);
export const tagWriteCommandValidator = v.union(
	v.object({
		name: v.string(),
		onDuplicate: v.optional(v.union(v.literal("reuse"), v.literal("error"))),
		operation: v.literal("create_tag"),
	}),
	v.object({
		expectedRevision: v.number(),
		name: v.string(),
		operation: v.literal("rename_tag"),
		tagId: v.string(),
	}),
	v.object({
		expectedRevision: v.number(),
		expenseId: v.string(),
		mode: v.union(
			v.literal("add"),
			v.literal("remove"),
			v.literal("replace"),
			v.literal("clear")
		),
		operation: v.literal("update_expense_tags"),
		tagIds: v.optional(v.array(v.string())),
	})
);
export const tagSnapshotValidator = v.object({
	id: nullableString,
	name: v.string(),
	revision: v.number(),
});
export const tagWriteProposalValidator = v.object({
	after: v.array(tagSnapshotValidator),
	afterRevision: v.number(),
	before: v.array(tagSnapshotValidator),
	beforeRevision: nullableNumber,
	changed: v.boolean(),
	created: v.boolean(),
	expenseId: nullableString,
	notice: v.literal(TAG_WRITE_NOTICE),
	operation: tagOperationValidator,
	reused: v.boolean(),
	tagId: nullableString,
});
export const tagWriteResultValidator = v.object({
	changed: v.boolean(),
	created: v.boolean(),
	entityId: v.string(),
	entityKind: v.union(v.literal("tag"), v.literal("expense")),
	reused: v.boolean(),
	revision: v.number(),
	source: v.literal("mcp"),
});
export const tagWriteReceiptValidator = v.object({
	committedAt: nullableNumber,
	createdAt: v.number(),
	errorCode: nullableString,
	expiresAt: v.number(),
	failedAt: nullableNumber,
	operation: tagOperationValidator,
	operationId: v.string(),
	proposal: tagWriteProposalValidator,
	result: v.union(tagWriteResultValidator, v.null()),
	state: v.union(
		v.literal("prepared"),
		v.literal("committed"),
		v.literal("failed"),
		v.literal("expired")
	),
});
const { proposal: _proposal, ...metadata } = tagWriteReceiptValidator.fields;
export const tagWriteStatusValidator = v.union(
	tagWriteReceiptValidator,
	v.object({ ...metadata, proposalOmitted: v.literal(true) })
);
export const tagWriteTables = {
	mcp_tag_operations: defineTable({
		committedAt: v.optional(v.number()),
		connectionId: v.id("mcp_connections"),
		createdAt: v.number(),
		errorCode: v.optional(v.string()),
		expiresAt: v.number(),
		failedAt: v.optional(v.number()),
		fingerprint: v.string(),
		input: tagWriteCommandValidator,
		operationId: v.string(),
		preparedFingerprint: v.string(),
		profileFingerprint: v.string(),
		proposal: tagWriteProposalValidator,
		result: v.union(tagWriteResultValidator, v.null()),
		state: v.union(
			v.literal("prepared"),
			v.literal("committed"),
			v.literal("failed")
		),
		userId: v.id("users"),
	})
		.index("by_operationId", ["operationId"])
		.index("by_expiresAt", ["expiresAt"])
		.index("by_userId_createdAt", ["userId", "createdAt"])
		.index("by_userId_state_expiresAt", ["userId", "state", "expiresAt"]),
};
