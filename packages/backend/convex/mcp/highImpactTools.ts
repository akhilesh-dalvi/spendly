import type { McpServer } from "@modelcontextprotocol/server";
import { ConvexError } from "convex/values";
import { z } from "zod";
import { commitIndividually } from "./batches";
import { moneyWriteMessages } from "./currencyWrite";
import { safeErrorCode } from "./errors";
import {
	type HighImpactCommand,
	highImpactBatchInputSchema,
	highImpactBatchResultSchema,
	highImpactCommandSchema,
	highImpactOperationIdSchema,
	highImpactReceiptSchema,
	highImpactStatusReceiptSchema,
} from "./highImpactContracts";
export interface HighImpactBackend {
	commit: (operationId: string) => Promise<unknown>;
	prepare: (input: HighImpactCommand) => Promise<unknown>;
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
	destructiveHint: true,
	readOnlyHint: false,
} as const;
const MAX_HIGH_IMPACT_RESULT_BYTES = 32_768;
const result = (value: Record<string, unknown>) => {
	const text = JSON.stringify(value);
	if (
		new TextEncoder().encode(text).byteLength > MAX_HIGH_IMPACT_RESULT_BYTES
	) {
		throw new ConvexError({ code: "RESOURCE_LIMIT_EXCEEDED" });
	}
	return {
		content: [{ text, type: "text" as const }, ...moneyWriteMessages(value)],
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
const preparedSchema = z.strictObject({
	approvalUrl: z.string().url().optional(),
	receipt: highImpactReceiptSchema,
});
export function registerHighImpactTools(
	server: McpServer,
	backend: HighImpactBackend,
	webOrigin: string,
	signal?: AbortSignal
): void {
	const helpUrl = `${webOrigin}/mcp`;
	server.registerTool(
		"spendly_prepare_high_impact_operation",
		{
			annotations: { ...writeAnnotations, idempotentHint: false },
			description:
				"Prepare a deletion, archive/reactivation, account reconciliation or internal bookkeeping transfer. Requires the separate grouped high-impact OAuth grant in addition to read/create-edit scope and an operator rollout gate. Broad ordinary write consent is NOT sufficient. Preparation changes no entities; review exact targets, affected counts, balances/currency, warnings and backdating notices. The receipt approvalMode comes from the account owner's saved per-app permissions: allow permits commit in chat after reviewing the exact effects with the user; review requires opening the returned Spendly approval URL and obtaining account-owner approval there. Blocked actions cannot be prepared. A model-supplied confirmed:true, warning code or conversational statement NEVER changes the saved policy or replaces required browser approval. Browser approval is short-lived, bound to this operation, its owner, connection and reviewed effects, and single-use on commit. Changed/stale targets invalidate it; approval failure/expiry cannot downgrade to ordinary writes. Deleting an expense adds the listed refund entries, even for an archived account. Existing ledger rows are never deleted. Cycle deletion requires no direct/category-linked expenses; category/type/tag deletion detaches only stated associations. Type deletion includes archived-account usage. Archiving preserves history/balances and clears affected defaults without guessing replacements; reactivation never silently restores defaults. Reconciliation uses exact current-balance differences; internal transfers are paired ledger bookkeeping, not bank payments, FX or reversals. Preparation allocates an identity without effects; uncertain commits must retain SAME ID.",
			inputSchema: highImpactCommandSchema,
			outputSchema: preparedSchema,
			title: "Preview a separately authorized high-impact operation",
		},
		async (input) => {
			try {
				const receipt = highImpactReceiptSchema.parse(
					await backend.prepare(input)
				);
				return result(
					preparedSchema.parse({
						receipt,
						...(receipt.approvalMode === "allow"
							? {}
							: {
									approvalUrl: `${webOrigin}/mcp/approve/${receipt.operationId}`,
								}),
					})
				);
			} catch (error) {
				return failure(error, helpUrl);
			}
		}
	);
	server.registerTool(
		"spendly_commit_high_impact_operations",
		{
			annotations: writeAnnotations,
			description:
				"Commit 1–10 server-issued high-impact IDs individually under the account owner's saved permissions. A receipt approvalMode of allow permits committing in chat after reviewing effects with the user; review requires trusted signed-in Spendly browser approval. This tool accepts NO model approval flags. Every commit revalidates current read/write/high-impact grants, saved action permissions and policy revision, original connection, any required approval expiry/use, the reviewed targets and effects, ownership, revisions and preferred currency before effects. Single-use approval consumption and all entity/financial/receipt/audit effects are atomic per operation; batches are not atomic. Missing approval leaves preparation pending; expired/denied/stale approval cannot fall back to ordinary writes. Partial successes persist and unknown outcomes stop later attempts. Same-ID terminal replay returns original outcomes without new entity effects; after lost responses query status or retry SAME IDs, never replacement preparation. Compact outcomes omit large details explicitly; status recovers saved detail. Backdating records current balance effects at the approved date, not historical balance reconstruction. Receipts last 30 days; absence does not prove no write occurred. No bank payments, FX conversion or transfer reversal.",
			inputSchema: highImpactBatchInputSchema,
			outputSchema: highImpactBatchResultSchema,
			title: "Commit authorized high-impact operations",
		},
		async ({ operationIds }) => {
			const results = await commitIndividually(
				operationIds,
				async (id) =>
					highImpactStatusReceiptSchema.parse(await backend.commit(id)),
				signal
			);
			return result(
				highImpactBatchResultSchema.parse({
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
		"spendly_high_impact_operation_status",
		{
			annotations: readonlyAnnotations,
			description:
				"Read your saved high-impact operation state/proposal/result after lost responses or reconnect with current read access. Never grants approval, retries effects or revives expired/denied operations. Browser approval binds the original connection; a new connection cannot consume an old nonterminal approval. Validated terminal metadata remains recoverable even when legacy/oversized proposal detail is explicitly omitted. Receipts last 30 days; missing/expired status is not proof no effect occurred. Uses its own high-impact receipt namespace.",
			inputSchema: z.strictObject({ operationId: highImpactOperationIdSchema }),
			outputSchema: highImpactStatusReceiptSchema,
			title: "Recover a high-impact operation receipt",
		},
		async ({ operationId }) => {
			try {
				return result(
					highImpactStatusReceiptSchema.parse(
						await backend.receipt(operationId)
					)
				);
			} catch (error) {
				return failure(error, helpUrl);
			}
		}
	);
}
