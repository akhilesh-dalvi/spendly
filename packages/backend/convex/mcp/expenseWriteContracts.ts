import { z } from "zod";
import { CURRENCY_CODES } from "../domain/currencies";
import { cycleDateSchema } from "./cycleContracts";
import {
	expenseCreatedTagIdsSchema,
	expenseInlineTagInputSchema,
	expenseNewTagNamesSchema,
} from "./expenseInlineTagContracts";

export const expenseOperationIdSchema = z
	.string()
	.regex(/^[A-Za-z0-9_-]{43}$/u);
const idSchema = z.string().min(1).max(200);
export const expenseCurrencySchema = z.enum(CURRENCY_CODES);
const uniqueStrings = (values: string[]) =>
	new Set(values).size === values.length;
export const prepareExpenseCreateSchema = z.strictObject({
	accountId: idSchema
		.nullable()
		.optional()
		.describe(
			"Omitted requires a valid owned active default account and active owned account type; null explicitly means no account debit."
		),
	amount: z.number().finite().min(0.01),
	categoryId: idSchema
		.nullable()
		.optional()
		.describe(
			"Null disables category inference. Omitted may use three exact normalized notes from the preceding year and a unique visible category name in the resolved cycle, otherwise uncategorized. Ambiguous defaults require clarification. Inference fails closed beyond 1,000 current-cycle categories."
		),
	currency: expenseCurrencySchema
		.optional()
		.describe(
			"Optional check: this must match the user's current Spendly currency. No currency conversion."
		),
	cycleId: idSchema
		.nullable()
		.optional()
		.describe(
			"Omitted resolves the sole containing owned cycle, or allows cycleless creation without a category if none matches. Overlaps require clarification. Null explicitly allows cycleless creation without a category; never creates a cycle or changes the date. Resolution fails closed beyond 10,000 owned indexed cycle predecessors."
		),
	date: cycleDateSchema
		.optional()
		.describe(
			"Omission uses the saved IANA timezone's local today; preparation freezes that date."
		),
	newTagNames: expenseInlineTagInputSchema,
	note: z.string().trim().min(1).max(1000).nullable().optional(),
	tagIds: z
		.array(idSchema)
		.max(20)
		.refine(uniqueStrings, "Tag IDs must be unique")
		.optional(),
});
export type ExpenseCreateInput = z.output<typeof prepareExpenseCreateSchema>;
export const expenseWriteErrorCodeSchema = z.enum([
	"INVALID_INPUT",
	"RESOURCE_NOT_FOUND",
	"REVISION_CONFLICT",
	"DATA_INTEGRITY_ERROR",
	"RESOURCE_LIMIT_EXCEEDED",
	"OPERATION_EXPIRED",
	"PREFERRED_CURRENCY_CHANGED",
	"TIMEZONE_REQUIRED",
	// Retained for recovery of receipts issued under the previous currency rule.
	"MONEY_CURRENCY_UNKNOWN",
	"MONEY_CURRENCY_UNSUPPORTED",
	"MONEY_CURRENCY_MISMATCH",
	"MONEY_AMOUNT_INVALID",
	"MONEY_AMOUNT_UNSAFE",
	"MONEY_PRECISION_INVALID",
	"DEFAULT_REQUIRED",
	"CYCLE_AMBIGUOUS",
	"CATEGORY_CYCLE_MISMATCH",
	"ACCOUNT_ARCHIVED",
	"WARNING_REVIEW_REQUIRED",
	"SETUP_REQUIRED",
]);
export type ExpenseWriteErrorCode = z.output<
	typeof expenseWriteErrorCodeSchema
>;
export const expenseWarningCodeSchema = z.enum(["NEGATIVE_BALANCE"]);
const referenceSchema = z.strictObject({
	id: idSchema,
	name: z
		.string()
		.min(1)
		.max(200)
		.refine((value) => value.trim().length > 0),
});
const revisionSchema = z.number().int().positive().safe();
export const expenseCreateProposalSchema = z.strictObject({
	account: referenceSchema.nullable(),
	accountType: referenceSchema
		.extend({ balanceNature: z.enum(["asset", "liability"]) })
		.nullable(),
	amount: z.number().finite().min(0.01),
	balance: z
		.strictObject({
			after: z.number().finite(),
			before: z.number().finite(),
			delta: z.number().finite(),
			expectedRevision: revisionSchema,
			resultingRevision: revisionSchema,
		})
		.nullable(),
	category: referenceSchema.nullable(),
	currency: expenseCurrencySchema,
	cycle: referenceSchema
		.extend({ endDate: cycleDateSchema, startDate: cycleDateSchema })
		.nullable(),
	date: cycleDateSchema,
	newTagNames: expenseNewTagNamesSchema,
	note: z.string().min(1).max(1000).nullable(),
	sources: z.strictObject({
		account: z.enum(["explicit", "user_default", "none"]),
		category: z.enum(["explicit", "history", "none"]),
		currency: z.enum(["account", "explicit", "user_default"]),
		cycle: z.enum(["explicit", "date", "none"]),
		date: z.enum(["explicit", "user_timezone"]),
	}),
	tags: z.array(referenceSchema).max(20),
	warnings: z
		.array(
			z.strictObject({ code: expenseWarningCodeSchema, message: z.string() })
		)
		.max(1),
});
export type ExpenseCreateProposal = z.output<
	typeof expenseCreateProposalSchema
>;
export const expenseWriteResultSchema = z.strictObject({
	createdTagIds: expenseCreatedTagIdsSchema,
	expenseId: idSchema,
	ledgerTransactionId: idSchema.nullable(),
	revision: z.literal(1),
	source: z.literal("mcp"),
});
export const expenseWriteReceiptSchema = z.strictObject({
	committedAt: z.number().finite().nonnegative().nullable(),
	createdAt: z.number().finite().nonnegative(),
	errorCode: expenseWriteErrorCodeSchema.nullable(),
	expiresAt: z.number().finite().nonnegative(),
	failedAt: z.number().finite().nonnegative().nullable(),
	operation: z.literal("create"),
	operationId: expenseOperationIdSchema,
	proposal: expenseCreateProposalSchema,
	result: expenseWriteResultSchema.nullable(),
	state: z.enum(["prepared", "committed", "failed", "expired"]),
});
export type ExpenseWriteReceipt = z.output<typeof expenseWriteReceiptSchema>;
/** Recovery only: omitted intent is explicit, never a substitute for proposal review. */
export const expenseCompactReceiptSchema = expenseWriteReceiptSchema
	.omit({ proposal: true })
	.extend({ proposalOmitted: z.literal(true) });
export type ExpenseCompactReceipt = z.output<
	typeof expenseCompactReceiptSchema
>;
export const expenseStatusReceiptSchema = z.union([
	expenseWriteReceiptSchema,
	expenseCompactReceiptSchema,
]);
export type ExpenseStatusReceipt = z.output<typeof expenseStatusReceiptSchema>;
export const expenseWriteCommitRequestSchema = z.strictObject({
	acknowledgedWarnings: z
		.array(expenseWarningCodeSchema)
		.max(1)
		.refine(uniqueStrings)
		.optional(),
	operationId: expenseOperationIdSchema,
});
/** Host acknowledgment is not independent proof of human approval. The host must show proposal first. */
export const expenseWriteBatchSchema = z.strictObject({
	operations: z
		.array(expenseWriteCommitRequestSchema)
		.min(1)
		.max(10)
		.refine(
			(values) =>
				new Set(values.map((value) => value.operationId)).size ===
				values.length,
			"Operation IDs must be unique"
		),
});
export const expenseWriteBatchResultSchema = z.strictObject({
	results: z
		.array(
			z.union([
				expenseStatusReceiptSchema,
				z.strictObject({
					errorCode: z.string(),
					operationId: expenseOperationIdSchema,
					state: z.enum(["failed", "unknown", "not_attempted"]),
				}),
			])
		)
		.max(10),
});
