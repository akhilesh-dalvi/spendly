import { defineTable } from "convex/server";
import { v } from "convex/values";
import { optionalInlineTagStrings } from "./expenseInlineTagContracts";

const nullableString = v.union(v.string(), v.null());
const reference = v.object({ id: v.string(), name: v.string() });
export const expenseCreateInputValidator = v.object({
	accountId: v.optional(nullableString),
	amount: v.number(),
	categoryId: v.optional(nullableString),
	currency: v.optional(v.string()),
	cycleId: v.optional(nullableString),
	date: v.optional(v.string()),
	newTagNames: optionalInlineTagStrings,
	note: v.optional(nullableString),
	tagIds: v.optional(v.array(v.string())),
});
export const expenseCreateProposalValidator = v.object({
	account: v.union(reference, v.null()),
	accountType: v.union(
		v.object({
			...reference.fields,
			balanceNature: v.union(v.literal("asset"), v.literal("liability")),
		}),
		v.null()
	),
	amount: v.number(),
	balance: v.union(
		v.object({
			after: v.number(),
			before: v.number(),
			delta: v.number(),
			expectedRevision: v.number(),
			resultingRevision: v.number(),
		}),
		v.null()
	),
	category: v.union(reference, v.null()),
	currency: v.string(),
	cycle: v.union(
		v.object({
			...reference.fields,
			endDate: v.string(),
			startDate: v.string(),
		}),
		v.null()
	),
	date: v.string(),
	newTagNames: optionalInlineTagStrings,
	note: nullableString,
	sources: v.object({
		account: v.union(
			v.literal("explicit"),
			v.literal("user_default"),
			v.literal("none")
		),
		category: v.union(
			v.literal("explicit"),
			v.literal("history"),
			v.literal("none")
		),
		currency: v.union(
			v.literal("account"),
			v.literal("explicit"),
			v.literal("user_default")
		),
		cycle: v.union(v.literal("explicit"), v.literal("date"), v.literal("none")),
		date: v.union(v.literal("explicit"), v.literal("user_timezone")),
	}),
	tags: v.array(reference),
	warnings: v.array(
		v.object({ code: v.literal("NEGATIVE_BALANCE"), message: v.string() })
	),
});
const result = v.object({
	createdTagIds: v.optional(v.array(v.id("tags"))),
	expenseId: v.id("expenses"),
	ledgerTransactionId: v.union(v.id("account_transactions"), v.null()),
	revision: v.literal(1),
	source: v.literal("mcp"),
});
export const expenseWriteReceiptValidator = v.object({
	committedAt: v.union(v.number(), v.null()),
	createdAt: v.number(),
	errorCode: nullableString,
	expiresAt: v.number(),
	failedAt: v.union(v.number(), v.null()),
	operation: v.literal("create"),
	operationId: v.string(),
	proposal: expenseCreateProposalValidator,
	result: v.union(
		v.object({
			...result.fields,
			createdTagIds: optionalInlineTagStrings,
			expenseId: v.string(),
			ledgerTransactionId: nullableString,
		}),
		v.null()
	),
	state: v.union(
		v.literal("prepared"),
		v.literal("committed"),
		v.literal("failed"),
		v.literal("expired")
	),
});
const { proposal: _proposal, ...compactReceiptFields } =
	expenseWriteReceiptValidator.fields;
/** Only recovery status may omit the proposal; prepare and commit remain full. */
export const expenseWriteStatusValidator = v.union(
	expenseWriteReceiptValidator,
	v.object({ ...compactReceiptFields, proposalOmitted: v.literal(true) })
);
/** Thirty-day immutable intent/result namespace. No financial payloads enter mcp_audit. */
export const expenseWriteTables = {
	mcp_expense_operations: defineTable({
		committedAt: v.optional(v.number()),
		connectionId: v.id("mcp_connections"),
		createdAt: v.number(),
		errorCode: v.optional(v.string()),
		expiresAt: v.number(),
		failedAt: v.optional(v.number()),
		fingerprint: v.string(),
		input: expenseCreateInputValidator,
		operationId: v.string(),
		preparedCurrency: v.optional(v.string()),
		profileFingerprint: v.string(),
		proposal: expenseCreateProposalValidator,
		result: v.union(result, v.null()),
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
