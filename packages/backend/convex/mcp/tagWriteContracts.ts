import { z } from "zod";

const inputId = z.string().min(1).max(200);
const id = z
	.string()
	.min(1)
	.max(64)
	.regex(/^[A-Za-z0-9_-]+$/u);
const revision = z.number().int().positive().safe();
const storedName = z
	.string()
	.min(1)
	.max(200)
	.refine((value) => value.trim().length > 0);
const tagIds = z
	.array(inputId)
	.max(20)
	.refine((ids) => new Set(ids).size === ids.length, "Tag IDs must be unique");
export const tagOperationSchema = z.enum([
	"create_tag",
	"rename_tag",
	"update_expense_tags",
]);
export const tagWriteCommandSchema = z
	.discriminatedUnion("operation", [
		z.strictObject({
			name: z.string().trim().min(1).max(200),
			onDuplicate: z.enum(["reuse", "error"]).default("reuse"),
			operation: z.literal("create_tag"),
		}),
		z.strictObject({
			expectedRevision: revision,
			name: z.string().trim().min(1).max(200),
			operation: z.literal("rename_tag"),
			tagId: inputId,
		}),
		z.strictObject({
			expectedRevision: revision,
			expenseId: inputId,
			mode: z.enum(["add", "remove", "replace", "clear"]),
			operation: z.literal("update_expense_tags"),
			tagIds: tagIds.optional(),
		}),
	])
	.superRefine((command, ctx) => {
		if (command.operation !== "update_expense_tags") {
			return;
		}
		const ids = command.tagIds;
		if (
			(command.mode === "clear" && ids !== undefined && ids.length > 0) ||
			(command.mode !== "clear" && ids === undefined) ||
			((command.mode === "add" || command.mode === "remove") &&
				ids?.length === 0)
		) {
			ctx.addIssue({
				code: "custom",
				message:
					"Supply unique IDs for add/remove/replace; clear accepts no nonempty IDs",
			});
		}
	});
export type TagWriteCommand = z.output<typeof tagWriteCommandSchema>;
export const tagOperationIdSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);
export const tagWriteErrorCodeSchema = z.enum([
	"INVALID_INPUT",
	"RESOURCE_NOT_FOUND",
	"REVISION_CONFLICT",
	"DATA_INTEGRITY_ERROR",
	"RESOURCE_LIMIT_EXCEEDED",
	"OPERATION_EXPIRED",
]);
export type TagWriteErrorCode = z.output<typeof tagWriteErrorCodeSchema>;
export const tagSnapshotSchema = z.strictObject({
	id: id.nullable(),
	name: storedName,
	revision,
});
export type TagSnapshot = z.output<typeof tagSnapshotSchema>;
export const TAG_WRITE_NOTICE =
	"Metadata only: no financial effects or expense creation. Create matches trimmed case-insensitive names: reuse returns a unique existing tag unchanged; error rejects any match; ambiguous matches are rejected. Rename never merges tags or changes associations. Assignment uses existing owned IDs only. Create/reuse persists separately from any later expense creation; failure or cancellation of that expense does not undo this tag.";
export const tagWriteProposalSchema = z.strictObject({
	after: z.array(tagSnapshotSchema).max(20),
	afterRevision: revision,
	before: z.array(tagSnapshotSchema).max(20),
	beforeRevision: revision.nullable(),
	changed: z.boolean(),
	created: z.boolean(),
	expenseId: id.nullable(),
	notice: z.literal(TAG_WRITE_NOTICE),
	operation: tagOperationSchema,
	reused: z.boolean(),
	tagId: id.nullable(),
});
export type TagWriteProposal = z.output<typeof tagWriteProposalSchema>;
export const tagWriteResultSchema = z.strictObject({
	changed: z.boolean(),
	created: z.boolean(),
	entityId: id,
	entityKind: z.enum(["tag", "expense"]),
	reused: z.boolean(),
	revision,
	source: z.literal("mcp"),
});
export const tagWriteReceiptSchema = z.strictObject({
	committedAt: z.number().finite().nonnegative().nullable(),
	createdAt: z.number().finite().nonnegative(),
	errorCode: tagWriteErrorCodeSchema.nullable(),
	expiresAt: z.number().finite().nonnegative(),
	failedAt: z.number().finite().nonnegative().nullable(),
	operation: tagOperationSchema,
	operationId: tagOperationIdSchema,
	proposal: tagWriteProposalSchema,
	result: tagWriteResultSchema.nullable(),
	state: z.enum(["prepared", "committed", "failed", "expired"]),
});
export type TagWriteReceipt = z.output<typeof tagWriteReceiptSchema>;
export const tagCompactReceiptSchema = tagWriteReceiptSchema
	.omit({ proposal: true })
	.extend({ proposalOmitted: z.literal(true) });
const metadataSchema = tagWriteReceiptSchema.omit({ proposal: true }).strip();
/** Recovery validates only immutable outcome metadata, never old proposal admission. */
export const compactTagReceipt = (full: unknown) => {
	const compact = tagCompactReceiptSchema.safeParse(full);
	return compact.success
		? compact.data
		: tagCompactReceiptSchema.parse({
				...metadataSchema.parse(full),
				proposalOmitted: true,
			});
};
export const tagStatusReceiptSchema = z.union([
	tagWriteReceiptSchema,
	tagCompactReceiptSchema,
]);
export type TagStatusReceipt = z.output<typeof tagStatusReceiptSchema>;
export const tagWriteBatchInputSchema = z.strictObject({
	operationIds: z
		.array(tagOperationIdSchema)
		.min(1)
		.max(10)
		.refine(
			(ids) => new Set(ids).size === ids.length,
			"Operation IDs must be unique"
		),
});
export const tagWriteBatchResultSchema = z.strictObject({
	results: z
		.array(
			z.union([
				tagStatusReceiptSchema,
				z.strictObject({
					errorCode: z.string().max(200),
					operationId: tagOperationIdSchema,
					state: z.enum(["failed", "unknown", "not_attempted"]),
				}),
			])
		)
		.max(10),
});
