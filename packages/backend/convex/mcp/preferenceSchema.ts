import { defineTable } from "convex/server";
import { v } from "convex/values";
import { PREFERENCE_NOTICE } from "./preferenceContracts";

const nullableString = v.union(v.string(), v.null());
const nullableNumber = v.union(v.number(), v.null());
export const preferenceInputValidator = v.object({
	currency: v.optional(
		v.union(
			v.literal("USD"),
			v.literal("EUR"),
			v.literal("GBP"),
			v.literal("INR"),
			v.literal("CAD"),
			v.literal("AUD"),
			v.literal("JPY"),
			v.literal("AED")
		)
	),
	expectedRevision: v.number(),
	timezone: v.optional(nullableString),
});
const snapshot = v.object({
	currency: nullableString,
	timezone: nullableString,
});
export const preferenceProposalValidator = v.object({
	after: snapshot,
	afterRevision: v.number(),
	before: snapshot,
	beforeRevision: v.number(),
	changed: v.boolean(),
	notice: v.literal(PREFERENCE_NOTICE),
	operation: v.literal("update_preferences"),
	settingsUrl: v.string(),
});
export const preferenceResultValidator = v.object({
	changed: v.boolean(),
	notice: v.literal(PREFERENCE_NOTICE),
	revision: v.number(),
	settingsUrl: v.string(),
	source: v.literal("mcp"),
});
export const preferenceReceiptValidator = v.object({
	committedAt: nullableNumber,
	createdAt: v.number(),
	errorCode: nullableString,
	expiresAt: v.number(),
	failedAt: nullableNumber,
	operation: v.literal("update_preferences"),
	operationId: v.string(),
	preparedExpiresAt: v.number(),
	proposal: preferenceProposalValidator,
	result: v.union(preferenceResultValidator, v.null()),
	state: v.union(
		v.literal("prepared"),
		v.literal("committed"),
		v.literal("failed"),
		v.literal("expired")
	),
});
const { proposal: _proposal, ...metadata } = preferenceReceiptValidator.fields;
export const preferenceStatusValidator = v.union(
	preferenceReceiptValidator,
	v.object({ ...metadata, proposalOmitted: v.literal(true) })
);
export const preferenceTables = {
	mcp_preference_operations: defineTable({
		committedAt: v.optional(v.number()),
		connectionId: v.id("mcp_connections"),
		createdAt: v.number(),
		errorCode: v.optional(v.string()),
		expiresAt: v.number(),
		failedAt: v.optional(v.number()),
		input: preferenceInputValidator,
		operationId: v.string(),
		preparedFingerprint: v.string(),
		profileFingerprint: v.string(),
		proposal: preferenceProposalValidator,
		result: v.union(preferenceResultValidator, v.null()),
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
		.index("by_userId_state_createdAt", ["userId", "state", "createdAt"]),
};
