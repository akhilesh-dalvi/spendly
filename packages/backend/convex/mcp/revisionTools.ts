import type { McpServer } from "@modelcontextprotocol/server";
import { ConvexError } from "convex/values";
import { z } from "zod";
import { commitIndividually } from "./batches";
import { moneyWriteMessages } from "./currencyWrite";
import {
	type CycleCopyInput,
	compactCycleCopyReceipt,
	cycleCopyBatchInputSchema,
	cycleCopyBatchResultSchema,
	cycleCopyOperationIdSchema,
	cycleCopyReceiptSchema,
	cycleCopyStatusReceiptSchema,
	prepareCycleCopySchema,
} from "./cycleCopyContracts";
import { safeErrorCode } from "./errors";
import {
	type ExpenseEditInput,
	expenseEditBatchInputSchema,
	expenseEditBatchResultSchema,
	type expenseEditCommitRequestSchema,
	expenseEditOperationIdSchema,
	expenseEditReceiptSchema,
	expenseEditStatusReceiptSchema,
	prepareExpenseEditSchema,
} from "./expenseEditContracts";
export interface ExpenseEditBackend {
	commit: (
		input: z.output<typeof expenseEditCommitRequestSchema>
	) => Promise<unknown>;
	prepare: (input: ExpenseEditInput) => Promise<unknown>;
	receipt: (operationId: string) => Promise<unknown>;
}
export interface CycleCopyBackend {
	commit: (operationId: string) => Promise<unknown>;
	prepare: (input: CycleCopyInput) => Promise<unknown>;
	receipt: (operationId: string) => Promise<unknown>;
}
const readonlyAnnotations = {
	destructiveHint: false,
	idempotentHint: true,
	openWorldHint: false,
	readOnlyHint: true,
} as const;
const writeAnnotations = {
	...readonlyAnnotations,
	readOnlyHint: false,
} as const;
const MAX_REVISION_RESULT_BYTES = 32_768;
const size = (value: unknown) =>
	new TextEncoder().encode(JSON.stringify(value)).byteLength;
const result = (value: Record<string, unknown>) => {
	if (size(value) > MAX_REVISION_RESULT_BYTES) {
		throw new ConvexError({ code: "RESOURCE_LIMIT_EXCEEDED" });
	}
	return {
		content: [
			{ text: JSON.stringify(value), type: "text" as const },
			...moneyWriteMessages(value),
		],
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
export function registerExpenseEditTools(
	server: McpServer,
	backend: ExpenseEditBackend,
	helpUrl: string,
	signal?: AbortSignal
): void {
	server.registerTool(
		"spendly_prepare_expense_edit",
		{
			annotations: { ...writeAnnotations, idempotentHint: false },
			description:
				"Prepare an explicit edit of amount/date/account/category/note/tags with the current expense revision. Omitted fields remain unchanged; null clears account/category/note/cycle where supported and tagIds=[] clears existing tags. Prefer newTagNames for a new tag on this expense; omit tagIds to add to current tags. Show new versus existing tags before commit. No new defaults or silent category inference. A date change resolves a unique compatible cycle and must not discard incompatible retained category intent: ask or explicitly clear/reassign. No silent date movement, cycle creation or expense migration. Financial changes use the preferred currency. The original debit must be present before a refund can be made. Detaching an account refunds its prior effect; moving accounts refunds/debits atomically. Retaining an owned archived account/type is supported; newly assigning archived accounts/types is not. No FX or liability sign conversion. Review exact balance effects and obtain host conversational acceptance of negative-balance warnings before acknowledging them on SAME-ID commit. Changing a linked expense date can append compensating entries on the original and new dates without changing its current balance. Review every listed dated entry. Metadata-only edits do not change money, and existing ledger rows are never rewritten. Preparation allocates a durable identity without changing entities. Retry uncertain writes with the SAME ID, never a new preparation.",
			inputSchema: prepareExpenseEditSchema,
			outputSchema: expenseEditReceiptSchema,
			title: "Prepare approved expense correction",
		},
		async (input) => {
			try {
				return result(
					expenseEditReceiptSchema.parse(await backend.prepare(input))
				);
			} catch (error) {
				return failure(error, helpUrl);
			}
		}
	);
	server.registerTool(
		"spendly_commit_expense_edits",
		{
			annotations: writeAnnotations,
			description:
				"Commit 1–10 prepared expense edit operations individually with their IDs and reviewed warning codes. Rechecks ownership, revisions, the linked records and the preferred currency before effects. New tags, expense and all exact account/compensating-ledger effects are atomic per operation, not per batch. Known failed receipts remain failed; unknown outcomes stop later attempts and earlier successes persist. Warning review leaves the SAME operation prepared. No model-supplied code independently proves human intent. Same-ID replay returns original result IDs, not a recomputation. Batch summaries contain only operation ID, state and error; use status for the original result including created tag and ledger IDs and reviewed proposal. This bounded summary never discards an operation's recoverable outcome. After lost responses recover status or retry SAME IDs. Missing/expired 30-day receipts do not prove no write occurred. Never delete, transfer funds or rewrite old ledger history.",
			inputSchema: expenseEditBatchInputSchema,
			outputSchema: expenseEditBatchResultSchema,
			title: "Commit approved expense corrections",
		},
		async ({ operations }) => {
			const requests = new Map(
				operations.map((operation) => [operation.operationId, operation])
			);
			const results = await commitIndividually(
				operations.map((operation) => operation.operationId),
				async (id) => {
					const request = requests.get(id);
					if (!request) {
						throw new ConvexError({ code: "INVALID_INPUT" });
					}
					return expenseEditStatusReceiptSchema.parse(
						await backend.commit(request)
					);
				},
				signal
			);
			return result(
				expenseEditBatchResultSchema.parse({
					results: results.map((receipt) => ({
						errorCode: receipt.errorCode,
						operationId: receipt.operationId,
						state: receipt.state,
					})),
				})
			);
		}
	);
	server.registerTool(
		"spendly_expense_edit_status",
		{
			annotations: readonlyAnnotations,
			description:
				"Read your original prepared/terminal expense-edit result after a lost response or reconnect, including with read-only scope. Never creates or retries an edit. Legacy invalid/oversized proposals may be explicitly omitted without losing validated outcome metadata. Receipts last 30 days; absence does not prove no write happened. Expense edit identities use their own namespace, separate from expense creation and tag-only edits.",
			inputSchema: z.strictObject({
				operationId: expenseEditOperationIdSchema,
			}),
			outputSchema: expenseEditStatusReceiptSchema,
			title: "Recover expense correction receipt",
		},
		async ({ operationId }) => {
			try {
				return result(
					expenseEditStatusReceiptSchema.parse(
						await backend.receipt(operationId)
					)
				);
			} catch (error) {
				return failure(error, helpUrl);
			}
		}
	);
}
export function registerCycleCopyTools(
	server: McpServer,
	backend: CycleCopyBackend,
	helpUrl: string,
	signal?: AbortSignal
): void {
	server.registerTool(
		"spendly_prepare_cycle_copy",
		{
			annotations: { ...writeAnnotations, idempotentHint: false },
			description:
				"Prepare a NEW cycle with explicit name/inclusive start/exclusive end dates and an owned source cycle. Selection must explicitly distinguish all, none and a subset of category IDs; never interpret deselect-all as copy-all. Review the saved source/category/type configuration and overrides before commit. Preserve selected type/icon/visibility/order; optional copied plans retain their amounts under the preferred currency. If supplied, currency must match that preference. copyPlans=false does not copy amounts; explicit zero/null plan overrides are meaningful. Never copy expenses, create duplicate category types, move dates to fit, or mutate the source. Source changes—including ordinary web edits without revision increments—are revalidated. Capacity/output limits fail closed, never partially sample a copy-all. Preparation changes no cycle/category but allocates a server identity; after uncertain commit query status or retry SAME ID.",
			inputSchema: prepareCycleCopySchema,
			outputSchema: cycleCopyReceiptSchema,
			title: "Prepare approved cycle configuration copy",
		},
		async (input) => {
			try {
				return result(
					cycleCopyReceiptSchema.parse(await backend.prepare(input))
				);
			} catch (error) {
				return failure(error, helpUrl);
			}
		}
	);
	server.registerTool(
		"spendly_commit_cycle_copies",
		{
			annotations: writeAnnotations,
			description:
				"Commit 1–10 server-prepared copy IDs individually. New cycle and selected new categories are one transaction per operation; no expenses/types/source entities are modified. Ownership, the source records, selected configuration, preferred currency and overlap are checked again before effects. Same-ID replay returns original cycle/mapping IDs; distinct IDs are separate intentions subject to overlap limits. Batches preserve partial success and stop after unknown outcomes. Large outcomes omit proposal/mapping details explicitly, retaining cycle identity/counts for status recovery rather than losing committed outcomes. Recover a lost response with status or SAME-ID retry, never replacement preparation. Receipts last 30 days; absent/expired is not proof no copy committed.",
			inputSchema: cycleCopyBatchInputSchema,
			outputSchema: cycleCopyBatchResultSchema,
			title: "Commit approved cycle copies",
		},
		async ({ operationIds }) => {
			const results = await commitIndividually(
				operationIds,
				async (id) =>
					cycleCopyStatusReceiptSchema.parse(await backend.commit(id)),
				signal
			);
			return result(
				cycleCopyBatchResultSchema.parse({
					results: results.map((receipt) =>
						"proposal" in receipt ? compactCycleCopyReceipt(receipt) : receipt
					),
				})
			);
		}
	);
	server.registerTool(
		"spendly_cycle_copy_status",
		{
			annotations: readonlyAnnotations,
			description:
				"Read your saved cycle-copy proposal and original cycle/category mapping after a lost response or reconnect, including with read-only scope. No creation/retry occurs. Omitted legacy/oversized details are explicit; never establish a new intention merely because a 30-day receipt is missing. Cycle-copy identities use a separate namespace from ordinary cycle metadata operations.",
			inputSchema: z.strictObject({ operationId: cycleCopyOperationIdSchema }),
			outputSchema: cycleCopyStatusReceiptSchema,
			title: "Recover cycle copy receipt",
		},
		async ({ operationId }) => {
			try {
				return result(
					cycleCopyStatusReceiptSchema.parse(await backend.receipt(operationId))
				);
			} catch (error) {
				return failure(error, helpUrl);
			}
		}
	);
}
