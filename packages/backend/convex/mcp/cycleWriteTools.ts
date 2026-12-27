import type { McpServer } from "@modelcontextprotocol/server";
import { ConvexError } from "convex/values";
import { z } from "zod";
import { commitIndividually } from "./batches";
import {
	cycleWriteBatchSchema,
	cycleWriteOperationIdSchema,
	cycleWriteReceiptSchema,
	prepareCycleCreateSchema,
	prepareCycleDatesSchema,
	prepareCycleRenameSchema,
} from "./cycleWriteContracts";
import { safeErrorCode } from "./errors";

export interface CycleWriteBackend {
	commit: (operationId: string) => Promise<unknown>;
	prepareCreate: (
		input: z.output<typeof prepareCycleCreateSchema>
	) => Promise<unknown>;
	prepareDates: (
		input: z.output<typeof prepareCycleDatesSchema>
	) => Promise<unknown>;
	prepareRename: (
		input: z.output<typeof prepareCycleRenameSchema>
	) => Promise<unknown>;
	receipt: (operationId: string) => Promise<unknown>;
}
const writeAnnotations = {
	destructiveHint: false,
	idempotentHint: true,
	openWorldHint: false,
	readOnlyHint: false,
} as const;
const MAX_RESULT_BYTES = 32_768;
const result = (value: Record<string, unknown>) => {
	const text = JSON.stringify(value);
	if (new TextEncoder().encode(text).byteLength > MAX_RESULT_BYTES) {
		throw new ConvexError({ code: "RESOURCE_LIMIT_EXCEEDED" });
	}
	return {
		content: [{ text, type: "text" as const }],
		structuredContent: value,
	};
};
const failure = (error: unknown, helpUrl: string) => {
	const code = safeErrorCode(error);
	return {
		...result({
			code,
			helpUrl,
			recoverUsingSameOperationId: code === "OUTCOME_UNKNOWN",
			retryable: false,
		}),
		isError: true,
	};
};

export function registerCycleWriteTools(
	server: McpServer,
	backend: CycleWriteBackend,
	helpUrl: string,
	signal?: AbortSignal
): void {
	server.registerTool(
		"spendly_prepare_cycle_create",
		{
			annotations: { ...writeAnnotations, idempotentHint: false },
			description:
				"Prepare an explicitly requested or conversationally approved ordinary cycle creation. Requires create/edit permission. Supply name and explicit calendar dates: startDate is inclusive, endDate exclusive (March 1–31 ends April 1). Validates ownership-domain overlap and returns a durable server-issued operation ID without creating the cycle. No categories are copied or created, and no expenses or money are moved. Preparation is not idempotent: do not prepare a fresh identity to retry an uncertain commit.",
			inputSchema: prepareCycleCreateSchema,
			outputSchema: cycleWriteReceiptSchema,
			title: "Prepare expense cycle creation",
		},
		async (input) => {
			try {
				return result(
					cycleWriteReceiptSchema.parse(await backend.prepareCreate(input))
				);
			} catch (error) {
				return failure(error, helpUrl);
			}
		}
	);
	server.registerTool(
		"spendly_prepare_cycle_rename",
		{
			annotations: { ...writeAnnotations, idempotentHint: false },
			description:
				"Prepare an explicitly approved rename by owned stable cycle ID and current expectedRevision. Legacy unknown revisions use 1; never guess a changed revision. Confirm a partial/fuzzy-selected cycle before this later write; disambiguate duplicate names/date matches. No model confirmed:true flag proves approval. Renaming does not alter dates, categories, expenses or money. Commit the returned server-issued ID; never mint a replacement for an uncertain write.",
			inputSchema: prepareCycleRenameSchema,
			outputSchema: cycleWriteReceiptSchema,
			title: "Prepare expense cycle rename",
		},
		async (input) => {
			try {
				return result(
					cycleWriteReceiptSchema.parse(await backend.prepareRename(input))
				);
			} catch (error) {
				return failure(error, helpUrl);
			}
		}
	);
	server.registerTool(
		"spendly_prepare_cycle_dates",
		{
			annotations: { ...writeAnnotations, idempotentHint: false },
			description:
				"Prepare explicitly approved inclusive startDate/exclusive endDate changes by owned ID and expectedRevision. Confirm partial/fuzzy selections first. Real changes are blocked when ANY expense references the cycle directly or any of its categories, including category-only references. Overlap, ownership, revisions and references are checked again transactionally at commit; model prechecks are not sufficient. Never move expenses, copy categories, change money or fall back to another write when blocked.",
			inputSchema: prepareCycleDatesSchema,
			outputSchema: cycleWriteReceiptSchema,
			title: "Prepare safe cycle date changes",
		},
		async (input) => {
			try {
				return result(
					cycleWriteReceiptSchema.parse(await backend.prepareDates(input))
				);
			} catch (error) {
				return failure(error, helpUrl);
			}
		}
	);
	server.registerTool(
		"spendly_commit_cycle_operations",
		{
			annotations: writeAnnotations,
			description:
				"Commit 1–10 server-prepared cycle operation IDs individually. Each revalidates ownership, revisions, overlap and linked expenses in its transaction. Same-ID retries return the durable original receipt/result, not a second write. Batches may partially succeed; unknown outcomes stop later attempts. Never claim rollback of earlier successes. On lost response use spendly_cycle_operation_status or retry these SAME IDs. Do not use the timezone operation namespace or prepare fresh IDs for uncertain commits. Receipts are retained for 30 days; an expired/missing receipt does not prove a write never occurred.",
			inputSchema: z.strictObject({
				operationIds: z.array(cycleWriteOperationIdSchema).min(1).max(10),
			}),
			outputSchema: cycleWriteBatchSchema,
			title: "Commit approved cycle operations",
		},
		async ({ operationIds }) => {
			if (new Set(operationIds).size !== operationIds.length) {
				return failure(new ConvexError({ code: "INVALID_INPUT" }), helpUrl);
			}
			const results = await commitIndividually(
				operationIds,
				async (id) => cycleWriteReceiptSchema.parse(await backend.commit(id)),
				signal
			);
			return result(cycleWriteBatchSchema.parse({ results }));
		}
	);
	server.registerTool(
		"spendly_cycle_operation_status",
		{
			annotations: { ...writeAnnotations, readOnlyHint: true },
			description:
				"Read your durable cycle receipt after a lost response; accepts read-only grants and never retries or creates an operation. Only cycle-operation IDs belong here. Receipts last 30 days; missing/expired receipts do not prove a write never committed. Inspect saved cycle state or ask before establishing a new intention. A known failed receipt stays failed even if its blocker later disappears.",
			inputSchema: z.strictObject({ operationId: cycleWriteOperationIdSchema }),
			outputSchema: cycleWriteReceiptSchema,
			title: "Recover cycle operation status",
		},
		async ({ operationId }) => {
			try {
				return result(
					cycleWriteReceiptSchema.parse(await backend.receipt(operationId))
				);
			} catch (error) {
				return failure(error, helpUrl);
			}
		}
	);
}
