import { defineTable } from "convex/server";
import { v } from "convex/values";

const nullableString = v.union(v.string(), v.null());
const nullableNumber = v.union(v.number(), v.null());
const optionalNullableString = v.optional(nullableString);
const planFields = {
	currency: v.optional(v.string()),
	plannedAmount: v.optional(nullableNumber),
};
const categoryFields = {
	categoryTypeId: optionalNullableString,
	icon: optionalNullableString,
	name: v.optional(v.string()),
	...planFields,
};
export const categoryWriteCommandValidator = v.union(
	v.object({
		cycleId: v.string(),
		operation: v.literal("create_category"),
		...categoryFields,
		name: v.string(),
	}),
	v.object({
		categoryId: v.string(),
		expectedRevision: v.number(),
		operation: v.literal("update_category"),
		...categoryFields,
	}),
	v.object({
		categoryId: v.string(),
		expectedRevision: v.number(),
		isHidden: v.boolean(),
		operation: v.literal("set_category_hidden"),
	}),
	v.object({
		categoryId: v.string(),
		currency: v.optional(v.string()),
		expectedRevision: v.number(),
		operation: v.literal("plan_from_actual"),
		sourceCategoryId: v.string(),
		sourceCycleId: v.string(),
	}),
	v.object({
		color: optionalNullableString,
		name: v.string(),
		operation: v.literal("create_type"),
	}),
	v.object({
		categoryTypeId: v.string(),
		color: optionalNullableString,
		expectedRevision: v.number(),
		name: v.optional(v.string()),
		operation: v.literal("update_type"),
	})
);
export const categoryOperationValidator = v.union(
	v.literal("create_category"),
	v.literal("update_category"),
	v.literal("set_category_hidden"),
	v.literal("plan_from_actual"),
	v.literal("create_type"),
	v.literal("update_type")
);
const reference = v.object({ id: v.string(), name: v.string() });
const cycle = v.object({
	...reference.fields,
	endDate: v.string(),
	startDate: v.string(),
});
const actual = v.object({
	amount: v.number(),
	category: reference,
	currency: v.string(),
	cycle,
});
export const categoryEntitySnapshotValidator = v.union(
	v.object({
		categoryTypeId: nullableString,
		cycleId: v.string(),
		icon: nullableString,
		id: nullableString,
		isHidden: v.boolean(),
		kind: v.literal("category"),
		name: v.string(),
		order: v.number(),
		planCurrencySnapshot: nullableString,
		plannedAmount: nullableNumber,
		revision: v.number(),
	}),
	v.object({
		color: nullableString,
		id: nullableString,
		kind: v.literal("type"),
		name: v.string(),
		order: nullableNumber,
		revision: v.number(),
	})
);
export const categoryWriteProposalValidator = v.object({
	actual: v.union(actual, v.null()),
	after: categoryEntitySnapshotValidator,
	before: v.union(categoryEntitySnapshotValidator, v.null()),
	categoryType: v.union(reference, v.null()),
	changed: v.boolean(),
	currencySource: v.union(
		v.literal("explicit"),
		v.literal("user_default"),
		v.literal("unchanged"),
		v.literal("none")
	),
	cycle: v.union(cycle, v.null()),
	notice: v.literal(
		"Hidden categories remain included in spending and plan totals. Type and category operations are independent transactions; cancellation or category failure does not undo a saved type."
	),
	operation: categoryOperationValidator,
});
export const categoryWriteResultValidator = v.object({
	actual: v.union(actual, v.null()),
	changed: v.boolean(),
	entityId: v.string(),
	entityKind: v.union(v.literal("category"), v.literal("type")),
	revision: v.number(),
	source: v.literal("mcp"),
});
export const categoryWriteReceiptValidator = v.object({
	committedAt: nullableNumber,
	createdAt: v.number(),
	errorCode: nullableString,
	expiresAt: v.number(),
	failedAt: nullableNumber,
	operation: categoryOperationValidator,
	operationId: v.string(),
	proposal: categoryWriteProposalValidator,
	result: v.union(categoryWriteResultValidator, v.null()),
	state: v.union(
		v.literal("prepared"),
		v.literal("committed"),
		v.literal("failed"),
		v.literal("expired")
	),
});
const { proposal: _proposal, ...metadata } =
	categoryWriteReceiptValidator.fields;
const compactResult = v.object({
	...categoryWriteResultValidator.fields,
	actual: v.union(
		v.object({
			amount: v.number(),
			currency: v.string(),
			sourceCycleId: v.string(),
		}),
		v.null()
	),
});
export const categoryWriteStatusValidator = v.union(
	categoryWriteReceiptValidator,
	v.object({
		...metadata,
		proposalOmitted: v.literal(true),
		result: v.union(compactResult, v.null()),
	})
);
export const categoryWriteTables = {
	mcp_category_operations: defineTable({
		committedAt: v.optional(v.number()),
		connectionId: v.id("mcp_connections"),
		createdAt: v.number(),
		errorCode: v.optional(v.string()),
		expiresAt: v.number(),
		failedAt: v.optional(v.number()),
		fingerprint: v.string(),
		input: categoryWriteCommandValidator,
		operationId: v.string(),
		preparedCurrency: v.optional(v.string()),
		preparedFingerprint: v.string(),
		profileFingerprint: v.string(),
		proposal: categoryWriteProposalValidator,
		result: v.union(categoryWriteResultValidator, v.null()),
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
