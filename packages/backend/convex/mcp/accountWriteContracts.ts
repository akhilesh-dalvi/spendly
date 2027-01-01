import { z } from "zod";
import { cycleDateSchema } from "./cycleContracts";
import { expenseCurrencySchema } from "./expenseWriteContracts";

const inputId = z.string().min(1).max(200);
// Convex IDs, bounded independently of names so ten compact receipts fit 32 KiB.
const id = z
	.string()
	.min(1)
	.max(64)
	.regex(/^[A-Za-z0-9_-]+$/u);
const revision = z.number().int().positive().safe();
const name = z.string().trim().min(1).max(200);
const storedName = z
	.string()
	.min(1)
	.max(200)
	.refine((value) => value.trim().length > 0);
const icon = z
	.string()
	.trim()
	.toLowerCase()
	.pipe(
		z.enum([
			"banknote",
			"building-2",
			"circle-dollar-sign",
			"coins",
			"credit-card",
			"hand-coins",
			"landmark",
			"piggy-bank",
			"vault",
			"wallet",
		])
	);
const color = z
	.string()
	.trim()
	.regex(/^#[\dA-Fa-f]{6}$/u)
	.transform((value) => value.toUpperCase());
const balanceNature = z.enum(["asset", "liability"]);
const typeFields = {
	balanceNature: balanceNature.optional(),
	color: color.nullable().optional(),
	icon: icon.nullable().optional(),
	name: name.optional(),
};
export const accountOperationSchema = z.enum([
	"create_account",
	"update_account",
	"set_default_account",
	"create_type",
	"update_type",
	"restore_default_types",
]);
export const accountWriteCommandSchema = z
	.discriminatedUnion("operation", [
		z.strictObject({
			accountTypeId: inputId,
			currency: expenseCurrencySchema
				.optional()
				.describe(
					"Optional check: this must match the user's current Spendly currency."
				),
			date: cycleDateSchema
				.optional()
				.describe(
					"Explicit opening date, or saved IANA local today frozen at preparation."
				),
			makeDefault: z.boolean().default(false),
			name,
			operation: z.literal("create_account"),
			startingBalance: z.number().finite(),
		}),
		z.strictObject({
			accountId: inputId,
			accountTypeId: inputId.optional(),
			expectedRevision: revision,
			name: name.optional(),
			operation: z.literal("update_account"),
		}),
		z.strictObject({
			accountId: inputId,
			expectedRevision: revision,
			operation: z.literal("set_default_account"),
		}),
		z.strictObject({
			operation: z.literal("create_type"),
			...typeFields,
			balanceNature,
			name,
		}),
		z.strictObject({
			accountTypeId: inputId,
			expectedRevision: revision,
			operation: z.literal("update_type"),
			...typeFields,
		}),
		z.strictObject({ operation: z.literal("restore_default_types") }),
	])
	.superRefine((command, ctx) => {
		if (
			command.operation === "update_account" &&
			command.name === undefined &&
			command.accountTypeId === undefined
		) {
			ctx.addIssue({ code: "custom", message: "Supply a name or type change" });
		}
		if (
			command.operation === "update_type" &&
			[command.name, command.icon, command.color, command.balanceNature].every(
				(value) => value === undefined
			)
		) {
			ctx.addIssue({ code: "custom", message: "Supply a type change" });
		}
	});
export type AccountWriteCommand = z.output<typeof accountWriteCommandSchema>;
export const accountOperationIdSchema = z
	.string()
	.regex(/^[A-Za-z0-9_-]{43}$/u);
export const accountWriteErrorCodeSchema = z.enum([
	"INVALID_INPUT",
	"RESOURCE_NOT_FOUND",
	"REVISION_CONFLICT",
	"DATA_INTEGRITY_ERROR",
	"RESOURCE_LIMIT_EXCEEDED",
	"OPERATION_EXPIRED",
	"PREFERRED_CURRENCY_CHANGED",
	"ACCOUNT_ARCHIVED",
	"TIMEZONE_REQUIRED",
	// Retained for recovery of receipts issued under the previous currency rule.
	"MONEY_CURRENCY_UNKNOWN",
	"MONEY_CURRENCY_UNSUPPORTED",
	"MONEY_CURRENCY_MISMATCH",
	"MONEY_AMOUNT_INVALID",
	"MONEY_AMOUNT_UNSAFE",
	"MONEY_PRECISION_INVALID",
]);
export type AccountWriteErrorCode = z.output<
	typeof accountWriteErrorCodeSchema
>;
const accountSnapshot = z.strictObject({
	accountTypeId: id,
	currency: z.string().max(200).nullable(),
	currentBalance: z.number().finite(),
	id: id.nullable(),
	isArchived: z.boolean(),
	kind: z.literal("account"),
	name: storedName,
	revision,
	startingBalance: z.number().finite(),
});
export const accountTypeSnapshotSchema = z.strictObject({
	balanceNature,
	color: z.string().max(200).nullable(),
	icon: z.string().max(200).nullable(),
	id: id.nullable(),
	isArchived: z.boolean(),
	kind: z.literal("type"),
	name: storedName,
	normalizedName: z.string().max(400),
	order: z.number().finite(),
	revision,
});
export const accountEntitySnapshotSchema = z.discriminatedUnion("kind", [
	accountSnapshot,
	accountTypeSnapshotSchema,
]);
export type AccountEntitySnapshot = z.output<
	typeof accountEntitySnapshotSchema
>;
export type AccountTypeSnapshot = z.output<typeof accountTypeSnapshotSchema>;
export const ACCOUNT_WRITE_NOTICE =
	"Opening balance is signed as supplied, including zero/negative; no liability sign conversion. Metadata/type changes never reinterpret balances or rewrite opening entries. Defaults affect future expenses only; default targets require an active owned type. Restore retains edited and archived normalized-name matches without reactivation.";
export const accountWriteProposalSchema = z.strictObject({
	after: accountEntitySnapshotSchema.nullable(),
	before: accountEntitySnapshotSchema.nullable(),
	changed: z.boolean(),
	currencySource: z.enum(["explicit", "user_default", "unchanged", "none"]),
	dateSource: z.enum(["explicit", "saved_timezone", "none"]),
	defaultWillChange: z.boolean(),
	notice: z.literal(ACCOUNT_WRITE_NOTICE),
	openingEntry: z
		.strictObject({
			amount: z.number().finite(),
			balanceAfter: z.number().finite(),
			currency: expenseCurrencySchema,
			date: cycleDateSchema,
			type: z.literal("opening_balance"),
		})
		.nullable(),
	operation: accountOperationSchema,
	previousDefaultAccountId: id.nullable(),
	retainedTypeIds: z.array(id).max(6),
	typesToCreate: z.array(accountTypeSnapshotSchema).max(6),
});
export type AccountWriteProposal = z.output<typeof accountWriteProposalSchema>;
export const accountWriteResultSchema = z.strictObject({
	changed: z.boolean(),
	createdTypeIds: z.array(id).max(6),
	defaultAccountId: id.nullable(),
	defaultChanged: z.boolean(),
	entityId: id.nullable(),
	entityKind: z.enum(["account", "type", "default_types"]),
	openingLedgerId: id.nullable(),
	previousDefaultAccountId: id.nullable(),
	retainedTypeIds: z.array(id).max(6),
	revision: revision.nullable(),
	source: z.literal("mcp"),
});
export const accountWriteReceiptSchema = z.strictObject({
	committedAt: z.number().finite().nonnegative().nullable(),
	createdAt: z.number().finite().nonnegative(),
	errorCode: accountWriteErrorCodeSchema.nullable(),
	expiresAt: z.number().finite().nonnegative(),
	failedAt: z.number().finite().nonnegative().nullable(),
	operation: accountOperationSchema,
	operationId: accountOperationIdSchema,
	proposal: accountWriteProposalSchema,
	result: accountWriteResultSchema.nullable(),
	state: z.enum(["prepared", "committed", "failed", "expired"]),
});
export type AccountWriteReceipt = z.output<typeof accountWriteReceiptSchema>;
export const accountCompactReceiptSchema = accountWriteReceiptSchema
	.omit({ proposal: true })
	.extend({ proposalOmitted: z.literal(true) });
const metadataSchema = accountWriteReceiptSchema
	.omit({ proposal: true })
	.strip();
/** Terminal recovery does not re-admit an old proposal under today's command rules. */
export const compactAccountReceipt = (full: unknown) => {
	const compact = accountCompactReceiptSchema.safeParse(full);
	return compact.success
		? compact.data
		: accountCompactReceiptSchema.parse({
				...metadataSchema.parse(full),
				proposalOmitted: true,
			});
};
export const accountStatusReceiptSchema = z.union([
	accountWriteReceiptSchema,
	accountCompactReceiptSchema,
]);
export type AccountStatusReceipt = z.output<typeof accountStatusReceiptSchema>;
export const accountWriteBatchInputSchema = z.strictObject({
	operationIds: z
		.array(accountOperationIdSchema)
		.min(1)
		.max(10)
		.refine(
			(ids) => new Set(ids).size === ids.length,
			"Operation IDs must be unique"
		),
});
export const accountWriteBatchResultSchema = z.strictObject({
	results: z
		.array(
			z.union([
				accountStatusReceiptSchema,
				z.strictObject({
					errorCode: z.string().max(200),
					operationId: accountOperationIdSchema,
					state: z.enum(["failed", "unknown", "not_attempted"]),
				}),
			])
		)
		.max(10),
});
