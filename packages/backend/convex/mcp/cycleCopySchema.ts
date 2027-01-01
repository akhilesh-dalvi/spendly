import { defineTable } from "convex/server";
import { v } from "convex/values";

const nullableString = v.union(v.string(), v.null());
const nullableNumber = v.union(v.number(), v.null());
export const cycleCopyInputValidator = v.object({
	copyPlans: v.optional(v.boolean()),
	currency: v.optional(v.string()),
	endDate: v.string(),
	name: v.string(),
	overrides: v.optional(
		v.array(
			v.object({
				currency: v.optional(v.string()),
				icon: v.optional(nullableString),
				isHidden: v.optional(v.boolean()),
				name: v.optional(v.string()),
				order: v.optional(v.number()),
				plannedAmount: v.optional(nullableNumber),
				sourceCategoryId: v.string(),
				typeId: v.optional(nullableString),
			})
		)
	),
	selection: v.union(
		v.object({
			categoryIds: v.optional(v.array(v.string())),
			mode: v.literal("all"),
		}),
		v.object({
			categoryIds: v.optional(v.array(v.string())),
			mode: v.literal("none"),
		}),
		v.object({ categoryIds: v.array(v.string()), mode: v.literal("subset") })
	),
	sourceCycleId: v.string(),
	startDate: v.string(),
});
const reference = v.object({ id: v.string(), name: v.string() });
export const cycleCopyCategoryValidator = v.object({
	icon: nullableString,
	isHidden: v.boolean(),
	name: v.string(),
	order: v.number(),
	planCurrencySnapshot: nullableString,
	plannedAmount: nullableNumber,
	revision: v.literal(1),
	sourceCategoryId: v.string(),
	type: v.union(reference, v.null()),
});
export const cycleCopyProposalValidator = v.object({
	categories: v.array(cycleCopyCategoryValidator),
	copyPlans: v.boolean(),
	currency: nullableString,
	currencySource: v.union(
		v.literal("explicit"),
		v.literal("user_default"),
		v.literal("none")
	),
	destination: v.object({
		endDate: v.string(),
		name: v.string(),
		startDate: v.string(),
	}),
	notice: v.literal(
		"Copies configuration only, never expenses or types. Hidden categories remain included in plans and spending totals. Broad write permission and host approval are not independent proof of human intent."
	),
	selectionMode: v.union(
		v.literal("all"),
		v.literal("none"),
		v.literal("subset")
	),
	sourceCycle: v.object({
		...reference.fields,
		endDate: v.string(),
		startDate: v.string(),
	}),
});
const resultMetadata = {
	copiedCount: v.number(),
	cycleId: v.string(),
	revision: v.literal(1),
	source: v.literal("mcp"),
};
export const cycleCopyResultValidator = v.object({
	...resultMetadata,
	categoryMappings: v.array(
		v.object({ categoryId: v.string(), sourceCategoryId: v.string() })
	),
});
const receiptMetadata = {
	committedAt: nullableNumber,
	createdAt: v.number(),
	errorCode: nullableString,
	expiresAt: v.number(),
	failedAt: nullableNumber,
	operationId: v.string(),
	state: v.union(
		v.literal("prepared"),
		v.literal("committed"),
		v.literal("failed"),
		v.literal("expired")
	),
};
export const cycleCopyReceiptValidator = v.object({
	...receiptMetadata,
	proposal: cycleCopyProposalValidator,
	result: v.union(cycleCopyResultValidator, v.null()),
});
export const cycleCopyStatusValidator = v.union(
	cycleCopyReceiptValidator,
	v.object({
		...receiptMetadata,
		detailsOmitted: v.literal(true),
		result: v.union(v.object(resultMetadata), v.null()),
	})
);
export const cycleCopyTables = {
	mcp_cycle_copy_operations: defineTable({
		committedAt: v.optional(v.number()),
		connectionId: v.id("mcp_connections"),
		createdAt: v.number(),
		errorCode: v.optional(v.string()),
		expiresAt: v.number(),
		failedAt: v.optional(v.number()),
		fingerprint: v.string(),
		input: cycleCopyInputValidator,
		operationId: v.string(),
		preparedCurrency: v.optional(v.string()),
		preparedFingerprint: v.string(),
		proposal: cycleCopyProposalValidator,
		result: v.union(cycleCopyResultValidator, v.null()),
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
