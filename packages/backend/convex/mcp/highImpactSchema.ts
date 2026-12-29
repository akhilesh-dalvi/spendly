import { defineTable } from "convex/server";
import { v } from "convex/values";
import {
	HIGH_IMPACT_NOTICE,
	LEGACY_HIGH_IMPACT_NOTICE,
} from "./highImpactContracts";

const nullableString = v.union(v.string(), v.null());
const nullableNumber = v.union(v.number(), v.null());
const revision = { expectedRevision: v.number() };
const dated = {
	date: v.optional(v.string()),
	note: v.optional(nullableString),
};
export const highImpactInputValidator = v.union(
	v.object({
		expenseId: v.string(),
		operation: v.literal("delete_expense"),
		...revision,
	}),
	v.object({
		cycleId: v.string(),
		operation: v.literal("delete_cycle"),
		...revision,
	}),
	v.object({
		categoryId: v.string(),
		operation: v.literal("delete_category"),
		...revision,
	}),
	v.object({
		categoryTypeId: v.string(),
		operation: v.literal("delete_category_type"),
		...revision,
	}),
	v.object({
		operation: v.literal("delete_tag"),
		tagId: v.string(),
		...revision,
	}),
	v.object({
		accountTypeId: v.string(),
		operation: v.literal("delete_account_type"),
		...revision,
	}),
	v.object({
		accountId: v.string(),
		operation: v.literal("set_account_archived"),
		...revision,
		isArchived: v.boolean(),
	}),
	v.object({
		accountTypeId: v.string(),
		operation: v.literal("set_account_type_archived"),
		...revision,
		isArchived: v.boolean(),
	}),
	v.object({
		accountId: v.string(),
		operation: v.literal("reconcile_account"),
		...revision,
		actualBalance: v.number(),
		...dated,
	}),
	v.object({
		amount: v.number(),
		expectedFromRevision: v.number(),
		expectedToRevision: v.number(),
		fromAccountId: v.string(),
		operation: v.literal("transfer"),
		toAccountId: v.string(),
		...dated,
	})
);
const reference = v.object({
	id: v.string(),
	name: v.string(),
	revision: v.number(),
});
export const highImpactOperationValidator = v.union(
	v.literal("delete_expense"),
	v.literal("delete_cycle"),
	v.literal("delete_category"),
	v.literal("delete_category_type"),
	v.literal("delete_tag"),
	v.literal("delete_account_type"),
	v.literal("set_account_archived"),
	v.literal("set_account_type_archived"),
	v.literal("reconcile_account"),
	v.literal("transfer")
);
const counts = {
	affectedCategories: v.number(),
	affectedExpenses: v.number(),
	deletedCategories: v.number(),
};
export const highImpactProposalValidator = v.object({
	archive: v.union(
		v.object({ after: v.boolean(), before: v.boolean() }),
		v.null()
	),
	balances: v.array(
		v.object({
			accountId: v.string(),
			after: v.number(),
			before: v.number(),
			currency: v.union(
				v.literal("USD"),
				v.literal("EUR"),
				v.literal("GBP"),
				v.literal("INR"),
				v.literal("CAD"),
				v.literal("AUD"),
				v.literal("JPY"),
				v.literal("AED")
			),
			delta: v.number(),
			expectedRevision: v.number(),
			ledgerEntries: v.optional(
				v.array(v.object({ amount: v.number(), date: v.string() }))
			),
			resultingRevision: v.number(),
		})
	),
	changed: v.boolean(),
	counts: v.object({ ...counts, ledgerEvidenceRows: v.number() }),
	date: nullableString,
	defaultAccount: v.object({
		after: v.union(reference, v.null()),
		before: v.union(reference, v.null()),
		cleared: v.boolean(),
	}),
	effects: v.array(v.string()),
	expense: v.union(
		v.object({
			amount: v.number(),
			currency: nullableString,
			date: v.string(),
			expenseId: v.string(),
			note: nullableString,
		}),
		v.null()
	),
	note: nullableString,
	notice: v.union(
		v.literal(HIGH_IMPACT_NOTICE),
		v.literal(LEGACY_HIGH_IMPACT_NOTICE)
	),
	operation: highImpactOperationValidator,
	targets: v.array(
		v.object({
			...reference.fields,
			kind: v.union(
				v.literal("expense"),
				v.literal("cycle"),
				v.literal("category"),
				v.literal("category_type"),
				v.literal("tag"),
				v.literal("account"),
				v.literal("account_type")
			),
		})
	),
	warnings: v.array(
		v.object({ code: v.literal("NEGATIVE_BALANCE"), message: v.string() })
	),
});
export const highImpactResultValidator = v.object({
	changed: v.boolean(),
	...counts,
	ledgerTransactionIds: v.array(v.string()),
	source: v.literal("mcp"),
	transferId: nullableString,
});
export const highImpactReceiptValidator = v.object({
	approvalExpiresAt: nullableNumber,
	approvalMode: v.optional(v.union(v.literal("allow"), v.literal("review"))),
	committedAt: nullableNumber,
	createdAt: v.number(),
	errorCode: nullableString,
	expiresAt: v.number(),
	failedAt: nullableNumber,
	operation: highImpactOperationValidator,
	operationId: v.string(),
	preparedExpiresAt: v.number(),
	proposal: highImpactProposalValidator,
	result: v.union(highImpactResultValidator, v.null()),
	state: v.union(
		v.literal("prepared"),
		v.literal("committed"),
		v.literal("failed"),
		v.literal("expired")
	),
});
const { proposal: _proposal, ...metadata } = highImpactReceiptValidator.fields;
export const highImpactStatusValidator = v.union(
	highImpactReceiptValidator,
	v.object({ ...metadata, proposalOmitted: v.literal(true) })
);
export const highImpactTables = {
	mcp_high_impact_operations: defineTable({
		approvalExpiresAt: v.optional(v.number()),
		approvalMode: v.optional(v.union(v.literal("allow"), v.literal("review"))),
		approvalUsedAt: v.optional(v.number()),
		approvedAt: v.optional(v.number()),
		approvedSnapshotHash: v.optional(v.string()),
		committedAt: v.optional(v.number()),
		connectionId: v.id("mcp_connections"),
		createdAt: v.number(),
		errorCode: v.optional(v.string()),
		expiresAt: v.number(),
		failedAt: v.optional(v.number()),
		input: highImpactInputValidator,
		operation: highImpactOperationValidator,
		operationId: v.string(),
		permissionsRevision: v.optional(v.number()),
		preparedExpiresAt: v.number(),
		preparedFingerprint: v.string(),
		proposal: highImpactProposalValidator,
		result: v.union(highImpactResultValidator, v.null()),
		snapshotHash: v.string(),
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
		.index("by_userId_state_preparedExpiresAt", [
			"userId",
			"state",
			"preparedExpiresAt",
		]),
};
