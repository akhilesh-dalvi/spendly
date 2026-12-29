import { defineTable } from "convex/server";
import { v } from "convex/values";
import { connectionPermissionsValidator } from "./permissions";

export const scopeValidator = v.union(
	v.literal("spendly:read"),
	v.literal("spendly:write"),
	v.literal("spendly:high-impact")
);
export const principalValidator = v.object({
	connectionId: v.id("mcp_connections"),
	expiresAt: v.number(),
	scopes: v.array(scopeValidator),
	userId: v.id("users"),
});

export const rateLimitedValidator = v.object({
	rateLimited: v.literal(true),
	retryAfterSeconds: v.number(),
});

/** The account-erasure job uses the same owner-scoped key as authorization. */
export const authorizationQuotaKey = (userId: string) =>
	`authorization-user:${userId}`;

/** Spread into the root schema. No bearer credential is stored in plaintext. */
export const oauthTables = {
	mcp_connections: defineTable({
		clientId: v.id("mcp_oauth_clients"),
		createdAt: v.number(),
		expiresAt: v.number(),
		permissions: v.optional(connectionPermissionsValidator),
		permissionsRevision: v.optional(v.number()),
		rateCount: v.number(),
		rateWindowStart: v.number(),
		resource: v.string(),
		revokedAt: v.optional(v.number()),
		scopes: v.array(scopeValidator),
		timezone: v.optional(v.string()),
		userId: v.id("users"),
	})
		.index("by_expiresAt", ["expiresAt"])
		.index("by_userId", ["userId"])
		.index("by_userId_revokedAt_expiresAt", [
			"userId",
			"revokedAt",
			"expiresAt",
		]),
	// Internal, one-use quota reservations. IDs are never sent to OAuth clients.
	mcp_oauth_admissions: defineTable({
		binding: v.string(),
		expiresAt: v.number(),
	}).index("by_expiresAt", ["expiresAt"]),
	mcp_oauth_clients: defineTable({
		clientHash: v.string(),
		createdAt: v.number(),
		name: v.string(),
		redirectUris: v.array(v.string()),
	}).index("by_hash", ["clientHash"]),
	mcp_oauth_codes: defineTable({
		challenge: v.string(),
		codeHash: v.string(),
		connectionId: v.id("mcp_connections"),
		consumedAt: v.optional(v.number()),
		expiresAt: v.number(),
		redirectUri: v.string(),
	})
		.index("by_hash", ["codeHash"])
		.index("by_expiresAt", ["expiresAt"])
		.index("by_connectionId", ["connectionId"]),
	// Fixed-bucket, indexed authority quotas; never scan token/session tables.
	mcp_oauth_limits: defineTable({
		count: v.number(),
		key: v.string(),
		windowStart: v.number(),
	})
		.index("by_key", ["key"])
		.index("by_windowStart", ["windowStart"]),
	mcp_oauth_requests: defineTable({
		challenge: v.string(),
		clientId: v.id("mcp_oauth_clients"),
		completedAt: v.optional(v.number()),
		expiresAt: v.number(),
		redirectUri: v.string(),
		requestHash: v.string(),
		resource: v.string(),
		scopes: v.array(scopeValidator),
		state: v.string(),
		userId: v.optional(v.id("users")),
	})
		.index("by_hash", ["requestHash"])
		.index("by_expiresAt", ["expiresAt"])
		.index("by_userId", ["userId"]),
	mcp_oauth_tokens: defineTable({
		connectionId: v.id("mcp_connections"),
		consumedAt: v.optional(v.number()),
		expiresAt: v.number(),
		kind: v.union(v.literal("access"), v.literal("refresh")),
		scopes: v.array(scopeValidator),
		tokenHash: v.string(),
	})
		.index("by_hash", ["tokenHash"])
		.index("by_expiresAt", ["expiresAt"])
		.index("by_connectionId", ["connectionId"]),
};
