import { z } from "zod";
import { cycleDateSchema } from "./cycleContracts";
import {
	expenseEditBalanceSchema,
	expenseEditReferenceSchema,
	MAX_DATED_EXPENSE_ENTRIES,
} from "./expenseEditContracts";
import { expenseWriteErrorCodeSchema } from "./expenseWriteContracts";

const id = z.string().min(1).max(200);
const revision = z.number().int().positive().safe();
const expectedRevision = revision;
const dated = {
	date: cycleDateSchema.optional(),
	note: z
		.string()
		.min(1)
		.max(1000)
		.refine((value) => value.trim().length > 0)
		.nullable()
		.optional(),
};
export const highImpactCommandSchema = z.discriminatedUnion("operation", [
	z.strictObject({
		expectedRevision,
		expenseId: id,
		operation: z.literal("delete_expense"),
	}),
	z.strictObject({
		cycleId: id,
		expectedRevision,
		operation: z.literal("delete_cycle"),
	}),
	z.strictObject({
		categoryId: id,
		expectedRevision,
		operation: z.literal("delete_category"),
	}),
	z.strictObject({
		categoryTypeId: id,
		expectedRevision,
		operation: z.literal("delete_category_type"),
	}),
	z.strictObject({
		expectedRevision,
		operation: z.literal("delete_tag"),
		tagId: id,
	}),
	z.strictObject({
		accountTypeId: id,
		expectedRevision,
		operation: z.literal("delete_account_type"),
	}),
	z.strictObject({
		accountId: id,
		expectedRevision,
		isArchived: z.boolean(),
		operation: z.literal("set_account_archived"),
	}),
	z.strictObject({
		accountTypeId: id,
		expectedRevision,
		isArchived: z.boolean(),
		operation: z.literal("set_account_type_archived"),
	}),
	z.strictObject({
		accountId: id,
		actualBalance: z.number().finite(),
		expectedRevision,
		operation: z.literal("reconcile_account"),
		...dated,
	}),
	z.strictObject({
		amount: z.number().finite().positive(),
		expectedFromRevision: revision,
		expectedToRevision: revision,
		fromAccountId: id,
		operation: z.literal("transfer"),
		toAccountId: id,
		...dated,
	}),
]);
export type HighImpactCommand = z.output<typeof highImpactCommandSchema>;
export const highImpactOperationSchema = z.enum([
	"delete_expense",
	"delete_cycle",
	"delete_category",
	"delete_category_type",
	"delete_tag",
	"delete_account_type",
	"set_account_archived",
	"set_account_type_archived",
	"reconcile_account",
	"transfer",
]);
export const highImpactOperationIdSchema = z
	.string()
	.regex(/^[A-Za-z0-9_-]{43}$/u);
export const highImpactSnapshotHashSchema = z.string().regex(/^[a-f0-9]{64}$/u);
export const highImpactErrorCodeSchema = z.enum([
	...expenseWriteErrorCodeSchema.options,
	"APPROVAL_REQUIRED",
	"APPROVAL_EXPIRED",
	"APPROVAL_DENIED",
	"RESOURCE_IN_USE",
	"HIGH_IMPACT_PERMISSION_REQUIRED",
	"AUTHENTICATION_REQUIRED",
	"WRITE_PERMISSION_REQUIRED",
	"FEATURE_NOT_ENABLED",
	"OUTCOME_UNKNOWN",
	"INTERNAL_ERROR",
	"RATE_LIMITED",
]);
export type HighImpactErrorCode = z.output<typeof highImpactErrorCodeSchema>;
export const LEGACY_HIGH_IMPACT_NOTICE =
	"Browser approval is required for these exact effects, including negative balances. Only listed fields change. Existing ledger/history is retained. Financial effects use current balances now, including backdated entries; historical balance-after values are not reconstructed. No FX, bank payment, implicit default replacement, expense migration or transfer reversal.";
export const HIGH_IMPACT_NOTICE =
	"Review these exact effects, including negative balances. Follow the receipt approvalMode: review requires approval in Spendly; allow uses the account owner’s saved in-chat permission. Only listed fields change. Existing ledger/history is retained. Financial effects use current balances now, including backdated entries; historical balance-after values are not reconstructed. No FX, bank payment, implicit default replacement, expense migration or transfer reversal.";
const counts = z.strictObject({
	affectedCategories: z.number().int().min(0).max(1000),
	affectedExpenses: z.number().int().min(0).max(1000),
	deletedCategories: z.number().int().min(0).max(1000),
	ledgerEvidenceRows: z.number().int().min(0).max(1000),
});
export const highImpactProposalSchema = z.strictObject({
	archive: z
		.strictObject({ after: z.boolean(), before: z.boolean() })
		.nullable(),
	balances: z.array(expenseEditBalanceSchema).max(2),
	changed: z.boolean(),
	counts,
	date: cycleDateSchema.nullable(),
	defaultAccount: z.strictObject({
		after: expenseEditReferenceSchema.nullable(),
		before: expenseEditReferenceSchema.nullable(),
		cleared: z.boolean(),
	}),
	effects: z.array(z.string().min(1).max(1000)).min(1).max(10),
	expense: z
		.strictObject({
			amount: z.number().finite().positive(),
			currency: z.string().nullable(),
			date: cycleDateSchema,
			expenseId: id,
			note: z.string().max(2000).nullable(),
		})
		.nullable(),
	note: z.string().max(1000).nullable(),
	notice: z.enum([HIGH_IMPACT_NOTICE, LEGACY_HIGH_IMPACT_NOTICE]),
	operation: highImpactOperationSchema,
	targets: z
		.array(
			expenseEditReferenceSchema.extend({
				kind: z.enum([
					"expense",
					"cycle",
					"category",
					"category_type",
					"tag",
					"account",
					"account_type",
				]),
			})
		)
		.min(1)
		.max(1005),
	warnings: z
		.array(
			z.strictObject({
				code: z.literal("NEGATIVE_BALANCE"),
				message: z.string().max(1000),
			})
		)
		.max(1),
});
export type HighImpactProposal = z.output<typeof highImpactProposalSchema>;
export const highImpactResultSchema = z.strictObject({
	affectedCategories: z.number().int().min(0).max(1000),
	affectedExpenses: z.number().int().min(0).max(1000),
	changed: z.boolean(),
	deletedCategories: z.number().int().min(0).max(1000),
	ledgerTransactionIds: z.array(id).max(MAX_DATED_EXPENSE_ENTRIES),
	source: z.literal("mcp"),
	transferId: id.nullable(),
});
export type HighImpactResult = z.output<typeof highImpactResultSchema>;
const timestamp = z.number().finite().nonnegative();
export const highImpactReceiptSchema = z.strictObject({
	approvalExpiresAt: timestamp.nullable(),
	approvalMode: z.enum(["allow", "review"]).optional(),
	committedAt: timestamp.nullable(),
	createdAt: timestamp,
	errorCode: highImpactErrorCodeSchema.nullable(),
	expiresAt: timestamp,
	failedAt: timestamp.nullable(),
	operation: highImpactOperationSchema,
	operationId: highImpactOperationIdSchema,
	preparedExpiresAt: timestamp,
	proposal: highImpactProposalSchema,
	result: highImpactResultSchema.nullable(),
	state: z.enum(["prepared", "committed", "failed", "expired"]),
});
export type HighImpactReceipt = z.output<typeof highImpactReceiptSchema>;
export const highImpactCompactReceiptSchema = highImpactReceiptSchema
	.omit({ proposal: true })
	.extend({ proposalOmitted: z.literal(true) });
const metadata = highImpactReceiptSchema.omit({ proposal: true }).strip();
export const compactHighImpactReceipt = (full: unknown) =>
	highImpactCompactReceiptSchema.parse({
		...metadata.parse(full),
		proposalOmitted: true,
	});
export const highImpactStatusReceiptSchema = z.union([
	highImpactReceiptSchema,
	highImpactCompactReceiptSchema,
]);
export const highImpactBatchInputSchema = z.strictObject({
	operationIds: z
		.array(highImpactOperationIdSchema)
		.min(1)
		.max(10)
		.refine(
			(ids) => new Set(ids).size === ids.length,
			"Operation IDs must be unique"
		),
});
export const highImpactBatchResultSchema = z.strictObject({
	results: z
		.array(
			z.strictObject({
				errorCode: highImpactErrorCodeSchema.nullable(),
				operationId: highImpactOperationIdSchema,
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
/** Authoritative browser-adapter response. A view never authorizes an effect. */
export const highImpactApprovalViewSchema = z.strictObject({
	approvalExpiresAt: timestamp.nullable(),
	connectionName: z.string().min(1).max(200),
	operationId: highImpactOperationIdSchema,
	preparedCurrency: z.string().length(3).optional(),
	preparedExpiresAt: timestamp,
	proposal: highImpactProposalSchema,
	snapshotHash: highImpactSnapshotHashSchema,
	state: z.enum(["prepared", "committed", "failed", "expired"]),
});
export type HighImpactApprovalView = z.output<
	typeof highImpactApprovalViewSchema
>;
