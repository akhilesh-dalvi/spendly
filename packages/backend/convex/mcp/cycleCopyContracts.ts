import { z } from "zod";
import { categoryIconSchema } from "./categoryWriteContracts";
import { cycleDateSchema } from "./cycleContracts";
import { expenseCurrencySchema } from "./expenseWriteContracts";

const id = z.string().min(1).max(200);
const name = z
	.string()
	.min(1)
	.max(200)
	.refine((value) => value.trim().length > 0);
const uniqueIds = z
	.array(id)
	.min(1)
	.max(100)
	.refine((ids) => new Set(ids).size === ids.length);
const selection = z.discriminatedUnion("mode", [
	z.strictObject({
		categoryIds: z.array(id).max(0).optional(),
		mode: z.literal("all"),
	}),
	z.strictObject({
		categoryIds: z.array(id).max(0).optional(),
		mode: z.literal("none"),
	}),
	z.strictObject({ categoryIds: uniqueIds, mode: z.literal("subset") }),
]);
const override = z
	.strictObject({
		currency: expenseCurrencySchema
			.optional()
			.describe(
				"Only with an explicit non-null plannedAmount; must match the user's current Spendly currency."
			),
		icon: categoryIconSchema.nullable().optional(),
		isHidden: z.boolean().optional(),
		name: name.optional(),
		order: z.number().int().safe().optional(),
		plannedAmount: z
			.number()
			.finite()
			.nonnegative()
			.nullable()
			.optional()
			.describe(
				"Omitted follows copyPlans; null clears; zero creates a real zero plan. No currency migration."
			),
		sourceCategoryId: id,
		typeId: id
			.nullable()
			.optional()
			.describe(
				"Omitted preserves the owned source type; null clears it. Never creates a type."
			),
	})
	.refine(
		(value) =>
			value.currency === undefined ||
			(value.plannedAmount !== null && value.plannedAmount !== undefined),
		"Currency requires an explicit non-null plannedAmount"
	);
export const prepareCycleCopySchema = z
	.strictObject({
		copyPlans: z.boolean().default(false),
		currency: expenseCurrencySchema
			.optional()
			.describe(
				"Optional check: this must match the user's current Spendly currency. Copied amounts are not converted."
			),
		endDate: cycleDateSchema.describe("Exclusive destination date"),
		name,
		overrides: z.array(override).max(100).default([]),
		selection,
		sourceCycleId: id,
		startDate: cycleDateSchema.describe("Inclusive destination date"),
	})
	.superRefine((input, ctx) => {
		if (input.startDate >= input.endDate) {
			ctx.addIssue({
				code: "custom",
				message: "startDate must precede endDate",
			});
		}
		if (
			new Set(input.overrides.map((item) => item.sourceCategoryId)).size !==
			input.overrides.length
		) {
			ctx.addIssue({ code: "custom", message: "Overrides must be unique" });
		}
		if (input.selection.mode === "none" && input.overrides.length > 0) {
			ctx.addIssue({
				code: "custom",
				message: "Overrides require selected source categories",
			});
		}
	});
export type CycleCopyInput = z.input<typeof prepareCycleCopySchema>;
export type ResolvedCycleCopyInput = z.output<typeof prepareCycleCopySchema>;
export const cycleCopyOperationIdSchema = z
	.string()
	.regex(/^[A-Za-z0-9_-]{43}$/u);
export const cycleCopyErrorCodeSchema = z.enum([
	"INVALID_INPUT",
	"INVALID_DATE_RANGE",
	"RESOURCE_NOT_FOUND",
	"REVISION_CONFLICT",
	"DATA_INTEGRITY_ERROR",
	"RESOURCE_LIMIT_EXCEEDED",
	"OPERATION_EXPIRED",
	"PREFERRED_CURRENCY_CHANGED",
	"CYCLE_OVERLAP",
	"CATEGORY_CYCLE_MISMATCH",
	// Retained for recovery of receipts issued under the previous currency rule.
	"MONEY_CURRENCY_UNKNOWN",
	"MONEY_CURRENCY_UNSUPPORTED",
	"MONEY_CURRENCY_MISMATCH",
	"MONEY_AMOUNT_INVALID",
	"MONEY_AMOUNT_UNSAFE",
	"MONEY_PRECISION_INVALID",
]);
export type CycleCopyErrorCode = z.output<typeof cycleCopyErrorCodeSchema>;
const reference = z.strictObject({ id, name });
export const cycleCopyCategorySchema = z.strictObject({
	icon: z.string().max(80).nullable(),
	isHidden: z.boolean(),
	name,
	order: z.number().int().safe(),
	planCurrencySnapshot: expenseCurrencySchema.nullable(),
	plannedAmount: z.number().finite().nonnegative().nullable(),
	revision: z.literal(1),
	sourceCategoryId: id,
	type: reference.nullable(),
});
export const cycleCopyProposalSchema = z.strictObject({
	categories: z.array(cycleCopyCategorySchema).max(100),
	copyPlans: z.boolean(),
	currency: expenseCurrencySchema.nullable(),
	currencySource: z.enum(["explicit", "user_default", "none"]),
	destination: z.strictObject({
		endDate: cycleDateSchema,
		name,
		startDate: cycleDateSchema,
	}),
	notice: z.literal(
		"Copies configuration only, never expenses or types. Hidden categories remain included in plans and spending totals. Broad write permission and host approval are not independent proof of human intent."
	),
	selectionMode: z.enum(["all", "none", "subset"]),
	sourceCycle: reference.extend({
		endDate: cycleDateSchema,
		startDate: cycleDateSchema,
	}),
});
export type CycleCopyProposal = z.output<typeof cycleCopyProposalSchema>;
export const cycleCopyResultSchema = z
	.strictObject({
		categoryMappings: z
			.array(z.strictObject({ categoryId: id, sourceCategoryId: id }))
			.max(100),
		copiedCount: z.number().int().min(0).max(100),
		cycleId: id,
		revision: z.literal(1),
		source: z.literal("mcp"),
	})
	.refine((result) => result.copiedCount === result.categoryMappings.length);
export const cycleCopyReceiptSchema = z.strictObject({
	committedAt: z.number().finite().nonnegative().nullable(),
	createdAt: z.number().finite().nonnegative(),
	errorCode: cycleCopyErrorCodeSchema.nullable(),
	expiresAt: z.number().finite().nonnegative(),
	failedAt: z.number().finite().nonnegative().nullable(),
	operationId: cycleCopyOperationIdSchema,
	proposal: cycleCopyProposalSchema,
	result: cycleCopyResultSchema.nullable(),
	state: z.enum(["prepared", "committed", "failed", "expired"]),
});
export type CycleCopyReceipt = z.output<typeof cycleCopyReceiptSchema>;
// The mapping-length invariant applies only to full results; compact recovery
// deliberately omits mappings, so construct its base from the object shape.
const compactResult = z
	.strictObject(cycleCopyResultSchema.shape)
	.omit({ categoryMappings: true });
export const cycleCopyCompactReceiptSchema = cycleCopyReceiptSchema
	.omit({ proposal: true, result: true })
	.extend({
		detailsOmitted: z.literal(true),
		result: compactResult.nullable(),
	});
const metadata = cycleCopyReceiptSchema
	.omit({ proposal: true, result: true })
	.extend({ result: compactResult.strip().nullable() })
	.strip();
export const compactCycleCopyReceipt = (
	full: unknown
): z.output<typeof cycleCopyCompactReceiptSchema> => {
	const parsed = metadata.parse(full);
	return cycleCopyCompactReceiptSchema.parse({
		...parsed,
		detailsOmitted: true,
	});
};
export const cycleCopyStatusReceiptSchema = z.union([
	cycleCopyReceiptSchema,
	cycleCopyCompactReceiptSchema,
]);
export const cycleCopyBatchInputSchema = z.strictObject({
	operationIds: z
		.array(cycleCopyOperationIdSchema)
		.min(1)
		.max(10)
		.refine((ids) => new Set(ids).size === ids.length),
});
export const cycleCopyBatchResultSchema = z.strictObject({
	results: z
		.array(
			z.union([
				cycleCopyCompactReceiptSchema,
				z.strictObject({
					errorCode: z.string().max(200),
					operationId: cycleCopyOperationIdSchema,
					state: z.enum(["failed", "unknown", "not_attempted"]),
				}),
			])
		)
		.max(10),
});
