import { z } from "zod";
import { cycleDateSchema } from "./cycleContracts";
import { expenseCurrencySchema } from "./expenseWriteContracts";

const id = z.string().min(1).max(200);
const revision = z.number().int().positive().safe();
const name = z.string().trim().min(1).max(200);
// Stored names must be readable without rewriting fields omitted from an edit.
const storedName = z
	.string()
	.min(1)
	.max(200)
	.refine((value) => value.trim().length > 0);
// Icons are short labels/emoji, never URLs, markup, paths or control characters.
const unsafeIcon = /[\p{Cc}\p{Cf}<>:/\\]/u;
export const categoryIconSchema = z
	.string()
	.trim()
	.min(1)
	.max(80)
	.refine((value) => !unsafeIcon.test(value));
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/u);
const planFields = {
	currency: expenseCurrencySchema
		.optional()
		.describe(
			"New/replacement plans use this verified unit or the verified saved profile currency, disclosed in the proposal. No FX. A known existing plan cannot change units; same-value unknown legacy plans are never relabeled."
		),
	plannedAmount: z.number().finite().nonnegative().nullable().optional(),
};
const categoryFields = {
	categoryTypeId: id.nullable().optional(),
	icon: categoryIconSchema.nullable().optional(),
	name: name.optional(),
	...planFields,
};
export const categoryOperationSchema = z.enum([
	"create_category",
	"update_category",
	"set_category_hidden",
	"plan_from_actual",
	"create_type",
	"update_type",
]);
export const categoryWriteCommandSchema = z
	.discriminatedUnion("operation", [
		z.strictObject({
			cycleId: id,
			operation: z.literal("create_category"),
			...categoryFields,
			name,
		}),
		z.strictObject({
			categoryId: id,
			expectedRevision: revision,
			operation: z.literal("update_category"),
			...categoryFields,
		}),
		z.strictObject({
			categoryId: id,
			expectedRevision: revision,
			isHidden: z.boolean(),
			operation: z.literal("set_category_hidden"),
		}),
		z.strictObject({
			categoryId: id,
			currency: expenseCurrencySchema.optional(),
			expectedRevision: revision,
			operation: z.literal("plan_from_actual"),
			sourceCategoryId: id,
			sourceCycleId: id,
		}),
		z.strictObject({
			color: color.nullable().optional(),
			name,
			operation: z.literal("create_type"),
		}),
		z.strictObject({
			categoryTypeId: id,
			color: color.nullable().optional(),
			expectedRevision: revision,
			name: name.optional(),
			operation: z.literal("update_type"),
		}),
	])
	.superRefine((command, ctx) => {
		if (
			(command.operation === "create_category" ||
				command.operation === "update_category") &&
			command.currency !== undefined &&
			(command.plannedAmount === null || command.plannedAmount === undefined)
		) {
			ctx.addIssue({
				code: "custom",
				message: "Currency requires an explicit non-null plannedAmount",
			});
		}
		if (
			command.operation === "update_category" &&
			[
				command.name,
				command.categoryTypeId,
				command.icon,
				command.plannedAmount,
			].every((value) => value === undefined)
		) {
			ctx.addIssue({ code: "custom", message: "Supply a category change" });
		}
		if (
			command.operation === "update_type" &&
			command.name === undefined &&
			command.color === undefined
		) {
			ctx.addIssue({ code: "custom", message: "Supply a type change" });
		}
	});
export type CategoryWriteCommand = z.output<typeof categoryWriteCommandSchema>;
export const categoryOperationIdSchema = z
	.string()
	.regex(/^[A-Za-z0-9_-]{43}$/u);
export const categoryWriteErrorCodeSchema = z.enum([
	"INVALID_INPUT",
	"RESOURCE_NOT_FOUND",
	"REVISION_CONFLICT",
	"DATA_INTEGRITY_ERROR",
	"RESOURCE_LIMIT_EXCEEDED",
	"OPERATION_EXPIRED",
	"CYCLE_AMBIGUOUS",
	"CATEGORY_CYCLE_MISMATCH",
	"MONEY_CURRENCY_UNKNOWN",
	"MONEY_CURRENCY_UNSUPPORTED",
	"MONEY_CURRENCY_MISMATCH",
	"MONEY_AMOUNT_INVALID",
	"MONEY_AMOUNT_UNSAFE",
	"MONEY_PRECISION_INVALID",
]);
export type CategoryWriteErrorCode = z.output<
	typeof categoryWriteErrorCodeSchema
>;
const reference = z.strictObject({ id, name: storedName });
export const categoryCycleReferenceSchema = reference.extend({
	endDate: cycleDateSchema,
	startDate: cycleDateSchema,
});
export const categoryActualSchema = z.strictObject({
	amount: z.number().finite().nonnegative(),
	category: reference,
	currency: expenseCurrencySchema,
	cycle: categoryCycleReferenceSchema,
});
// Legacy snapshot units are intentionally not asserted to be verified supported currencies.
export const categoryEntitySnapshotSchema = z.discriminatedUnion("kind", [
	z.strictObject({
		categoryTypeId: id.nullable(),
		cycleId: id,
		icon: z.string().max(80).nullable(),
		id: id.nullable(),
		isHidden: z.boolean(),
		kind: z.literal("category"),
		name: storedName,
		order: z.number().finite(),
		planCurrencySnapshot: z.string().max(200).nullable(),
		plannedAmount: z.number().finite().nonnegative().nullable(),
		revision,
	}),
	z.strictObject({
		color: z.string().max(200).nullable(),
		id: id.nullable(),
		kind: z.literal("type"),
		name: storedName,
		order: z.number().finite().nullable(),
		revision,
	}),
]);
export type CategoryEntitySnapshot = z.output<
	typeof categoryEntitySnapshotSchema
>;
export const categoryWriteProposalSchema = z.strictObject({
	actual: categoryActualSchema.nullable(),
	after: categoryEntitySnapshotSchema,
	before: categoryEntitySnapshotSchema.nullable(),
	categoryType: reference.nullable(),
	changed: z.boolean(),
	currencySource: z.enum(["explicit", "user_default", "unchanged", "none"]),
	cycle: categoryCycleReferenceSchema.nullable(),
	notice: z.literal(
		"Hidden categories remain included in spending and plan totals. Type and category operations are independent transactions; cancellation or category failure does not undo a saved type."
	),
	operation: categoryOperationSchema,
});
export type CategoryWriteProposal = z.output<
	typeof categoryWriteProposalSchema
>;
export const categoryWriteResultSchema = z.strictObject({
	actual: categoryActualSchema.nullable(),
	changed: z.boolean(),
	entityId: id,
	entityKind: z.enum(["category", "type"]),
	revision,
	source: z.literal("mcp"),
});
export const categoryWriteReceiptSchema = z.strictObject({
	committedAt: z.number().finite().nonnegative().nullable(),
	createdAt: z.number().finite().nonnegative(),
	errorCode: categoryWriteErrorCodeSchema.nullable(),
	expiresAt: z.number().finite().nonnegative(),
	failedAt: z.number().finite().nonnegative().nullable(),
	operation: categoryOperationSchema,
	operationId: categoryOperationIdSchema,
	proposal: categoryWriteProposalSchema,
	result: categoryWriteResultSchema.nullable(),
	state: z.enum(["prepared", "committed", "failed", "expired"]),
});
export type CategoryWriteReceipt = z.output<typeof categoryWriteReceiptSchema>;
export const categoryCompactResultSchema = categoryWriteResultSchema
	.omit({ actual: true })
	.extend({
		actual: z
			.strictObject({
				amount: z.number().finite().nonnegative(),
				currency: expenseCurrencySchema,
				sourceCycleId: id,
			})
			.nullable(),
	});
export const categoryCompactReceiptSchema = categoryWriteReceiptSchema
	.omit({ proposal: true, result: true })
	.extend({
		proposalOmitted: z.literal(true),
		result: categoryCompactResultSchema.nullable(),
	});
export const categoryReceiptMetadataSchema = categoryWriteReceiptSchema
	.omit({ proposal: true })
	.strip();
export type CategoryCompactReceipt = z.output<
	typeof categoryCompactReceiptSchema
>;
/** Recovery/batch compaction validates metadata independently of legacy proposal admission. */
export const compactCategoryReceipt = (
	full: unknown
): CategoryCompactReceipt => {
	const compact = categoryCompactReceiptSchema.safeParse(full);
	if (compact.success) {
		return compact.data;
	}
	const metadata = categoryReceiptMetadataSchema.parse(full);
	const { result } = metadata;
	return categoryCompactReceiptSchema.parse({
		...metadata,
		proposalOmitted: true,
		result: result
			? {
					...result,
					actual: result.actual
						? {
								amount: result.actual.amount,
								currency: result.actual.currency,
								sourceCycleId: result.actual.cycle.id,
							}
						: null,
				}
			: null,
	});
};
export const categoryStatusReceiptSchema = z.union([
	categoryWriteReceiptSchema,
	categoryCompactReceiptSchema,
]);
export type CategoryStatusReceipt = z.output<
	typeof categoryStatusReceiptSchema
>;
export const categoryWriteBatchInputSchema = z.strictObject({
	operationIds: z
		.array(categoryOperationIdSchema)
		.min(1)
		.max(10)
		.refine(
			(ids) => new Set(ids).size === ids.length,
			"Operation IDs must be unique"
		),
});
export const categoryWriteBatchResultSchema = z.strictObject({
	results: z
		.array(
			z.union([
				categoryStatusReceiptSchema,
				z.strictObject({
					errorCode: z.string().max(200),
					operationId: categoryOperationIdSchema,
					state: z.enum(["failed", "unknown", "not_attempted"]),
				}),
			])
		)
		.max(10),
});
