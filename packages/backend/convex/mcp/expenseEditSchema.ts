import { defineTable } from "convex/server";
import { v } from "convex/values";
import { supportedCurrencyValidator } from "../domain/currencies";
import {
	EXPENSE_EDIT_NOTICE,
	LEGACY_EXPENSE_EDIT_NOTICE,
} from "./expenseEditContracts";
import { optionalInlineTagStrings } from "./expenseInlineTagContracts";

const nullableString = v.union(v.string(), v.null());
const nullableNumber = v.union(v.number(), v.null());
export const expenseEditInputValidator = v.object({
	accountId: v.optional(nullableString),
	amount: v.optional(v.number()),
	categoryId: v.optional(nullableString),
	cycleId: v.optional(nullableString),
	date: v.optional(v.string()),
	expectedRevision: v.number(),
	expenseId: v.string(),
	newTagNames: optionalInlineTagStrings,
	note: v.optional(nullableString),
	tagIds: v.optional(v.array(v.string())),
});
const reference = v.object({
	id: v.string(),
	name: v.string(),
	revision: v.number(),
});
const accountType = v.object({
	...reference.fields,
	balanceNature: v.union(v.literal("asset"), v.literal("liability")),
	isArchived: v.boolean(),
});
const account = v.object({
	...reference.fields,
	accountType,
	currency: nullableString,
	isArchived: v.boolean(),
});
const category = v.object({
	...reference.fields,
	categoryType: v.union(reference, v.null()),
	cycleId: v.string(),
});
const cycle = v.object({
	...reference.fields,
	endDate: v.string(),
	startDate: v.string(),
});
const snapshot = v.object({
	account: v.union(account, v.null()),
	amount: v.number(),
	category: v.union(category, v.null()),
	currencySnapshot: nullableString,
	cycle: v.union(cycle, v.null()),
	date: v.string(),
	expenseId: v.string(),
	note: nullableString,
	revision: v.number(),
	tags: v.array(reference),
});
export const expenseEditProposalValidator = v.object({
	after: snapshot,
	balances: v.array(
		v.object({
			accountId: v.string(),
			after: v.number(),
			before: v.number(),
			currency: supportedCurrencyValidator,
			delta: v.number(),
			expectedRevision: v.number(),
			ledgerEntries: v.optional(
				v.array(v.object({ amount: v.number(), date: v.string() }))
			),
			resultingRevision: v.number(),
		})
	),
	before: snapshot,
	changed: v.boolean(),
	changedFields: v.array(
		v.union(
			v.literal("amount"),
			v.literal("date"),
			v.literal("accountId"),
			v.literal("categoryId"),
			v.literal("note"),
			v.literal("tagIds"),
			v.literal("cycleId")
		)
	),
	financial: v.boolean(),
	newTagNames: optionalInlineTagStrings,
	notice: v.union(
		v.literal(EXPENSE_EDIT_NOTICE),
		v.literal(LEGACY_EXPENSE_EDIT_NOTICE)
	),
	warnings: v.array(
		v.object({ code: v.literal("NEGATIVE_BALANCE"), message: v.string() })
	),
});
export const expenseEditResultValidator = v.object({
	changed: v.boolean(),
	createdTagIds: optionalInlineTagStrings,
	expenseId: v.string(),
	ledgerTransactionIds: v.array(v.string()),
	revision: v.number(),
	source: v.literal("mcp"),
});
export const expenseEditReceiptValidator = v.object({
	committedAt: nullableNumber,
	createdAt: v.number(),
	errorCode: nullableString,
	expiresAt: v.number(),
	failedAt: nullableNumber,
	operation: v.literal("edit_expense"),
	operationId: v.string(),
	proposal: expenseEditProposalValidator,
	result: v.union(expenseEditResultValidator, v.null()),
	state: v.union(
		v.literal("prepared"),
		v.literal("committed"),
		v.literal("failed"),
		v.literal("expired")
	),
});
const { proposal: _proposal, ...metadata } = expenseEditReceiptValidator.fields;
export const expenseEditStatusValidator = v.union(
	expenseEditReceiptValidator,
	v.object({ ...metadata, proposalOmitted: v.literal(true) })
);
export const expenseEditTables = {
	mcp_expense_edit_operations: defineTable({
		committedAt: v.optional(v.number()),
		connectionId: v.id("mcp_connections"),
		createdAt: v.number(),
		errorCode: v.optional(v.string()),
		expiresAt: v.number(),
		failedAt: v.optional(v.number()),
		fingerprint: v.string(),
		input: expenseEditInputValidator,
		operationId: v.string(),
		preparedCurrency: v.optional(v.string()),
		preparedFingerprint: v.string(),
		proposal: expenseEditProposalValidator,
		result: v.union(expenseEditResultValidator, v.null()),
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
