import { defineTable } from "convex/server";
import { v } from "convex/values";

export const foundationTables = {
	mcp_audit: defineTable({
		connectionId: v.id("mcp_connections"),
		createdAt: v.number(),
		operation: v.string(),
		operationId: v.optional(v.string()),
		outcome: v.union(
			v.literal("prepared"),
			v.literal("committed"),
			v.literal("failed")
		),
		source: v.literal("mcp"),
		userId: v.id("users"),
	})
		.index("by_createdAt", ["createdAt"])
		.index("by_userId_createdAt", ["userId", "createdAt"]),
	mcp_operations: defineTable({
		committedAt: v.optional(v.number()),
		connectionId: v.id("mcp_connections"),
		createdAt: v.number(),
		errorCode: v.optional(v.string()),
		expectedRevision: v.number(),
		expiresAt: v.number(),
		operation: v.literal("set_timezone"),
		operationId: v.string(),
		resultRevision: v.optional(v.number()),
		state: v.union(
			v.literal("prepared"),
			v.literal("committed"),
			v.literal("failed")
		),
		timezone: v.string(),
		userId: v.id("users"),
	})
		.index("by_expiresAt", ["expiresAt"])
		.index("by_operationId", ["operationId"])
		.index("by_userId_createdAt", ["userId", "createdAt"]),
};
