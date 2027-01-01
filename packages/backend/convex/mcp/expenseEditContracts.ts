import { z } from "zod";
import { CURRENCY_CODES } from "../domain/currencies";
import { cycleDateSchema } from "./cycleContracts";
import {
	expenseCreatedTagIdsSchema,
	expenseInlineTagInputSchema,
	expenseNewTagNamesSchema,
} from "./expenseInlineTagContracts";
import { expenseWriteErrorCodeSchema } from "./expenseWriteContracts";

const id = z.string().min(1).max(200);
const revision = z.number().int().positive().safe();
const unique = (values: string[]) => new Set(values).size === values.length;
export const prepareExpenseEditSchema = z.strictObject({
	accountId: id.nullable().optional(),
	amount: z.number().finite().positive().optional(),
	categoryId: id.nullable().optional(),
	cycleId: id.nullable().optional(),
	date: cycleDateSchema.optional(),
	expectedRevision: revision,
	expenseId: id,
	newTagNames: expenseInlineTagInputSchema,
	note: z.string().trim().min(1).max(1000).nullable().optional(),
	tagIds: z
		.array(id)
		.max(20)
		.refine(unique, "Tag IDs must be unique")
		.optional(),
});
export type ExpenseEditInput = z.output<typeof prepareExpenseEditSchema>;
export const expenseEditOperationIdSchema = z
	.string()
	.regex(/^[A-Za-z0-9_-]{43}$/u);
export const expenseEditFieldSchema = z.enum([
	"amount",
	"date",
	"accountId",
	"categoryId",
	"note",
	"tagIds",
	"cycleId",
]);
export const expenseEditReferenceSchema = z.strictObject({
	id,
	name: z
		.string()
		.min(1)
		.max(200)
		.refine((name) => name.trim().length > 0),
	revision,
});
const accountType = expenseEditReferenceSchema.extend({
	balanceNature: z.enum(["asset", "liability"]),
	isArchived: z.boolean(),
});
const account = expenseEditReferenceSchema.extend({
	accountType,
	currency: z.string().nullable(),
	isArchived: z.boolean(),
});
const category = expenseEditReferenceSchema.extend({
	categoryType: expenseEditReferenceSchema.nullable(),
	cycleId: id,
});
const cycle = expenseEditReferenceSchema.extend({
	endDate: cycleDateSchema,
	startDate: cycleDateSchema,
});
export const expenseEditSnapshotSchema = z.strictObject({
	account: account.nullable(),
	amount: z.number().finite().positive(),
	category: category.nullable(),
	// Raw persisted identity, including unsupported legacy spelling. Never a preference fallback.
	currencySnapshot: z.string().nullable(),
	cycle: cycle.nullable(),
	date: cycleDateSchema,
	expenseId: id,
	// Reads admit legacy notes through 2,000 chars; snapshots must preserve/clear
	// them even though newly supplied note input remains capped at 1,000.
	note: z.string().max(2000).nullable(),
	revision,
	tags: z.array(expenseEditReferenceSchema).max(20),
});
export type ExpenseEditSnapshot = z.output<typeof expenseEditSnapshotSchema>;
export const LEGACY_EXPENSE_EDIT_NOTICE =
	"Only listed changed fields are updated. Currency is not editable. No default inference, FX, liability sign conversion, cycle creation or category copying. Financial corrections append compensating ledger effects at the approved expense date using current balances; prior ledger dates and balance-after values are not rewritten or reconstructed. Warning acknowledgment relies on host conversation, not independently verified human intent.";
export const EXPENSE_EDIT_NOTICE =
	"Only listed changed fields are updated. No default inference, FX, liability sign conversion, cycle creation or category copying. Corrections append the listed dated ledger entries; prior entries remain unchanged. Current balance changes are separate from the dates used for activity history. Warning acknowledgment relies on host conversation, not independently verified human intent.";
export const MAX_DATED_EXPENSE_ENTRIES = 12;
export const expenseEditBalanceSchema = z.strictObject({
	accountId: id,
	after: z.number().finite(),
	before: z.number().finite(),
	currency: z.enum(CURRENCY_CODES),
	delta: z.number().finite(),
	expectedRevision: revision,
	ledgerEntries: z
		.array(
			z.strictObject({
				amount: z.number().finite(),
				date: cycleDateSchema,
			})
		)
		.min(1)
		.max(MAX_DATED_EXPENSE_ENTRIES)
		.optional(),
	resultingRevision: revision,
});
export const expenseEditProposalSchema = z.strictObject({
	after: expenseEditSnapshotSchema,
	balances: z.array(expenseEditBalanceSchema).max(2),
	before: expenseEditSnapshotSchema,
	changed: z.boolean(),
	changedFields: z.array(expenseEditFieldSchema).max(7),
	financial: z.boolean(),
	newTagNames: expenseNewTagNamesSchema,
	notice: z.enum([EXPENSE_EDIT_NOTICE, LEGACY_EXPENSE_EDIT_NOTICE]),
	warnings: z
		.array(
			z.strictObject({
				code: z.literal("NEGATIVE_BALANCE"),
				message: z.string().max(1000),
			})
		)
		.max(1),
});
export type ExpenseEditProposal = z.output<typeof expenseEditProposalSchema>;
export const expenseEditResultSchema = z.strictObject({
	changed: z.boolean(),
	createdTagIds: expenseCreatedTagIdsSchema,
	expenseId: id,
	ledgerTransactionIds: z.array(id).max(2 * MAX_DATED_EXPENSE_ENTRIES),
	revision,
	source: z.literal("mcp"),
});
export const expenseEditReceiptSchema = z.strictObject({
	committedAt: z.number().finite().nonnegative().nullable(),
	createdAt: z.number().finite().nonnegative(),
	errorCode: expenseWriteErrorCodeSchema.nullable(),
	expiresAt: z.number().finite().nonnegative(),
	failedAt: z.number().finite().nonnegative().nullable(),
	operation: z.literal("edit_expense"),
	operationId: expenseEditOperationIdSchema,
	proposal: expenseEditProposalSchema,
	result: expenseEditResultSchema.nullable(),
	state: z.enum(["prepared", "committed", "failed", "expired"]),
});
export type ExpenseEditReceipt = z.output<typeof expenseEditReceiptSchema>;
export const expenseEditCompactReceiptSchema = expenseEditReceiptSchema
	.omit({ proposal: true })
	.extend({ proposalOmitted: z.literal(true) });
const metadata = expenseEditReceiptSchema.omit({ proposal: true }).strip();
/** Recover immutable outcome metadata without admitting an obsolete/invalid proposal. */
export const compactExpenseEditReceipt = (full: unknown) =>
	expenseEditCompactReceiptSchema.parse({
		...metadata.parse(full),
		proposalOmitted: true,
	});
export const expenseEditStatusReceiptSchema = z.union([
	expenseEditReceiptSchema,
	expenseEditCompactReceiptSchema,
]);
export const expenseEditCommitRequestSchema = z.strictObject({
	acknowledgedWarnings: z
		.array(z.literal("NEGATIVE_BALANCE"))
		.max(1)
		.refine(unique)
		.optional(),
	operationId: expenseEditOperationIdSchema,
});
export const expenseEditBatchInputSchema = z.strictObject({
	operations: z
		.array(expenseEditCommitRequestSchema)
		.min(1)
		.max(10)
		.refine(
			(operations) =>
				unique(operations.map((operation) => operation.operationId)),
			"Operation IDs must be unique"
		),
});
/** Batch summaries deliberately exclude expense and financial payloads. */
export const expenseEditBatchResultSchema = z.strictObject({
	results: z
		.array(
			z.strictObject({
				errorCode: z.string().max(200).nullable(),
				operationId: expenseEditOperationIdSchema,
				state: z.enum([
					"prepared",
					"committed",
					"failed",
					"expired",
					"unknown",
					"not_attempted",
				]),
			})
		)
		.max(10),
});
