import { defineTable } from "convex/server";
import { v } from "convex/values";
import { actionSourceValidator } from "../domain/actionSource";

export const cycleWriteCommandValidator = v.union(
	v.object({
		endDate: v.string(),
		name: v.string(),
		operation: v.literal("create"),
		startDate: v.string(),
	}),
	v.object({
		cycleId: v.string(),
		expectedRevision: v.number(),
		name: v.string(),
		operation: v.literal("rename"),
	}),
	v.object({
		cycleId: v.string(),
		endDate: v.string(),
		expectedRevision: v.number(),
		operation: v.literal("change_dates"),
		startDate: v.string(),
	})
);
export const cycleWriteResultValidator = v.object({
	endDate: v.string(),
	id: v.id("expense_cycles"),
	name: v.string(),
	revision: v.number(),
	source: v.union(actionSourceValidator, v.null()),
	startDate: v.string(),
});
export const cycleWriteReceiptValidator = v.object({
	committedAt: v.union(v.number(), v.null()),
	createdAt: v.number(),
	cycleId: v.union(v.string(), v.null()),
	errorCode: v.union(v.string(), v.null()),
	expectedRevision: v.union(v.number(), v.null()),
	expiresAt: v.number(),
	failedAt: v.union(v.number(), v.null()),
	noOp: v.union(v.boolean(), v.null()),
	operation: v.union(
		v.literal("create"),
		v.literal("rename"),
		v.literal("change_dates")
	),
	operationId: v.string(),
	result: v.union(
		v.object({ ...cycleWriteResultValidator.fields, id: v.string() }),
		v.null()
	),
	state: v.union(
		v.literal("prepared"),
		v.literal("committed"),
		v.literal("failed"),
		v.literal("expired")
	),
});

/** Separate from foundation preference operations; purge via by_expiresAt. */
export const cycleWriteTables = {
	mcp_cycle_operations: defineTable({
		beforeFingerprint: v.optional(v.string()),
		command: cycleWriteCommandValidator,
		committedAt: v.optional(v.number()),
		connectionId: v.id("mcp_connections"),
		createdAt: v.number(),
		errorCode: v.optional(v.string()),
		expectedRevision: v.union(v.number(), v.null()),
		expiresAt: v.number(),
		failedAt: v.optional(v.number()),
		noOp: v.union(v.boolean(), v.null()),
		operationId: v.string(),
		preparedCurrency: v.optional(v.string()),
		result: v.union(cycleWriteResultValidator, v.null()),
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
