import { z } from "zod";
import { cycleDateSchema } from "./cycleContracts";

export const cycleWriteOperationIdSchema = z
	.string()
	.regex(/^[A-Za-z0-9_-]{43}$/u);
const nameSchema = z.string().trim().min(1).max(200);
const cycleIdSchema = z.string().min(1).max(200);
const revisionSchema = z.number().int().positive().safe();
const dates = {
	endDate: cycleDateSchema.describe(
		"Exclusive explicit YYYY-MM-DD date: March 1 through March 31 uses endDate April 1."
	),
	startDate: cycleDateSchema.describe("Inclusive explicit YYYY-MM-DD date."),
};
const validRange = (input: { startDate: string; endDate: string }) =>
	input.startDate < input.endDate;

export const prepareCycleCreateSchema = z
	.strictObject({ name: nameSchema, ...dates })
	.refine(validRange, "Exclusive endDate must follow startDate");
export const prepareCycleRenameSchema = z.strictObject({
	cycleId: cycleIdSchema,
	expectedRevision: revisionSchema.describe(
		"Current revision; legacy cycles without a revision use 1."
	),
	name: nameSchema,
});
export const prepareCycleDatesSchema = z
	.strictObject({
		cycleId: cycleIdSchema,
		...dates,
		expectedRevision: revisionSchema,
	})
	.refine(validRange, "Exclusive endDate must follow startDate");

/** Only the trusted facade adds this discriminator, after strict tool-input parsing. */
export const cycleWriteCommandSchema = z.discriminatedUnion("operation", [
	z
		.strictObject({
			name: nameSchema,
			operation: z.literal("create"),
			...dates,
		})
		.refine(validRange, "Exclusive endDate must follow startDate"),
	prepareCycleRenameSchema.extend({ operation: z.literal("rename") }),
	z
		.strictObject({
			cycleId: cycleIdSchema,
			operation: z.literal("change_dates"),
			...dates,
			expectedRevision: revisionSchema,
		})
		.refine(validRange, "Exclusive endDate must follow startDate"),
]);
export type CycleWriteCommand = z.output<typeof cycleWriteCommandSchema>;

export const cycleWriteErrorCodeSchema = z.enum([
	"INVALID_INPUT",
	"INVALID_DATE_RANGE",
	"RESOURCE_NOT_FOUND",
	"REVISION_CONFLICT",
	"CYCLE_OVERLAP",
	"CYCLE_HAS_EXPENSES",
	"DATA_INTEGRITY_ERROR",
	"RESOURCE_LIMIT_EXCEEDED",
	"OPERATION_EXPIRED",
	"PREFERRED_CURRENCY_CHANGED",
]);
export type CycleWriteErrorCode = z.output<typeof cycleWriteErrorCodeSchema>;
export const cycleWriteResultSchema = z
	.strictObject({
		id: cycleIdSchema,
		name: z
			.string()
			.min(1)
			.max(200)
			.refine((value) => !!value.trim()),
		...dates,
		revision: revisionSchema,
		source: z.enum(["web", "cli", "cli_agent", "mcp"]).nullable(),
	})
	.refine(validRange);
export const cycleWriteReceiptSchema = z.strictObject({
	committedAt: z.number().finite().nonnegative().nullable(),
	createdAt: z.number().finite().nonnegative(),
	cycleId: cycleIdSchema.nullable(),
	errorCode: cycleWriteErrorCodeSchema.nullable(),
	expectedRevision: revisionSchema.nullable(),
	expiresAt: z.number().finite().nonnegative(),
	failedAt: z.number().finite().nonnegative().nullable(),
	noOp: z.boolean().nullable(),
	operation: z.enum(["create", "rename", "change_dates"]),
	operationId: cycleWriteOperationIdSchema,
	result: cycleWriteResultSchema.nullable(),
	state: z.enum(["prepared", "committed", "failed", "expired"]),
});
export type CycleWriteReceipt = z.output<typeof cycleWriteReceiptSchema>;
export const cycleWriteBatchSchema = z.strictObject({
	results: z
		.array(
			z.union([
				cycleWriteReceiptSchema,
				z.strictObject({
					errorCode: z.string(),
					operationId: cycleWriteOperationIdSchema,
					state: z.enum(["failed", "unknown", "not_attempted"]),
				}),
			])
		)
		.max(10),
});
