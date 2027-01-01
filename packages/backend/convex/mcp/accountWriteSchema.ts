import { defineTable } from "convex/server";
import { v } from "convex/values";
import { ACCOUNT_WRITE_NOTICE } from "./accountWriteContracts";

const nullableString = v.union(v.string(), v.null());
const nullableNumber = v.union(v.number(), v.null());
const balanceNature = v.union(v.literal("asset"), v.literal("liability"));
const typeFields = {
	balanceNature: v.optional(balanceNature),
	color: v.optional(nullableString),
	icon: v.optional(nullableString),
	name: v.optional(v.string()),
};
export const accountWriteCommandValidator = v.union(
	v.object({
		accountTypeId: v.string(),
		currency: v.optional(v.string()),
		date: v.optional(v.string()),
		makeDefault: v.optional(v.boolean()),
		name: v.string(),
		operation: v.literal("create_account"),
		startingBalance: v.number(),
	}),
	v.object({
		accountId: v.string(),
		accountTypeId: v.optional(v.string()),
		expectedRevision: v.number(),
		name: v.optional(v.string()),
		operation: v.literal("update_account"),
	}),
	v.object({
		accountId: v.string(),
		expectedRevision: v.number(),
		operation: v.literal("set_default_account"),
	}),
	v.object({
		operation: v.literal("create_type"),
		...typeFields,
		balanceNature,
		name: v.string(),
	}),
	v.object({
		operation: v.literal("update_type"),
		...typeFields,
		accountTypeId: v.string(),
		expectedRevision: v.number(),
	}),
	v.object({ operation: v.literal("restore_default_types") })
);
export const accountOperationValidator = v.union(
	v.literal("create_account"),
	v.literal("update_account"),
	v.literal("set_default_account"),
	v.literal("create_type"),
	v.literal("update_type"),
	v.literal("restore_default_types")
);
export const accountTypeSnapshotValidator = v.object({
	balanceNature,
	color: nullableString,
	icon: nullableString,
	id: nullableString,
	isArchived: v.boolean(),
	kind: v.literal("type"),
	name: v.string(),
	normalizedName: v.string(),
	order: v.number(),
	revision: v.number(),
});
const entity = v.union(
	accountTypeSnapshotValidator,
	v.object({
		accountTypeId: v.string(),
		currency: nullableString,
		currentBalance: v.number(),
		id: nullableString,
		isArchived: v.boolean(),
		kind: v.literal("account"),
		name: v.string(),
		revision: v.number(),
		startingBalance: v.number(),
	})
);
export const accountWriteProposalValidator = v.object({
	after: v.union(entity, v.null()),
	before: v.union(entity, v.null()),
	changed: v.boolean(),
	currencySource: v.union(
		v.literal("explicit"),
		v.literal("user_default"),
		v.literal("unchanged"),
		v.literal("none")
	),
	dateSource: v.union(
		v.literal("explicit"),
		v.literal("saved_timezone"),
		v.literal("none")
	),
	defaultWillChange: v.boolean(),
	notice: v.literal(ACCOUNT_WRITE_NOTICE),
	openingEntry: v.union(
		v.object({
			amount: v.number(),
			balanceAfter: v.number(),
			currency: v.string(),
			date: v.string(),
			type: v.literal("opening_balance"),
		}),
		v.null()
	),
	operation: accountOperationValidator,
	previousDefaultAccountId: nullableString,
	retainedTypeIds: v.array(v.string()),
	typesToCreate: v.array(accountTypeSnapshotValidator),
});
export const accountWriteResultValidator = v.object({
	changed: v.boolean(),
	createdTypeIds: v.array(v.string()),
	defaultAccountId: nullableString,
	defaultChanged: v.boolean(),
	entityId: nullableString,
	entityKind: v.union(
		v.literal("account"),
		v.literal("type"),
		v.literal("default_types")
	),
	openingLedgerId: nullableString,
	previousDefaultAccountId: nullableString,
	retainedTypeIds: v.array(v.string()),
	revision: nullableNumber,
	source: v.literal("mcp"),
});
export const accountWriteReceiptValidator = v.object({
	committedAt: nullableNumber,
	createdAt: v.number(),
	errorCode: nullableString,
	expiresAt: v.number(),
	failedAt: nullableNumber,
	operation: accountOperationValidator,
	operationId: v.string(),
	proposal: accountWriteProposalValidator,
	result: v.union(accountWriteResultValidator, v.null()),
	state: v.union(
		v.literal("prepared"),
		v.literal("committed"),
		v.literal("failed"),
		v.literal("expired")
	),
});
const { proposal: _proposal, ...metadata } =
	accountWriteReceiptValidator.fields;
export const accountWriteStatusValidator = v.union(
	accountWriteReceiptValidator,
	v.object({ ...metadata, proposalOmitted: v.literal(true) })
);
export const accountWriteTables = {
	mcp_account_operations: defineTable({
		committedAt: v.optional(v.number()),
		connectionId: v.id("mcp_connections"),
		createdAt: v.number(),
		errorCode: v.optional(v.string()),
		expiresAt: v.number(),
		failedAt: v.optional(v.number()),
		fingerprint: v.string(),
		input: accountWriteCommandValidator,
		operationId: v.string(),
		preparedCurrency: v.optional(v.string()),
		preparedFingerprint: v.string(),
		profileFingerprint: v.string(),
		proposal: accountWriteProposalValidator,
		result: v.union(accountWriteResultValidator, v.null()),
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
