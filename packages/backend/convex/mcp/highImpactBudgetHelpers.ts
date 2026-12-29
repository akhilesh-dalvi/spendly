import { OPERATION_RETENTION_MS } from "./foundation";
import {
	compactHighImpactReceipt,
	type HighImpactProposal,
	highImpactReceiptSchema,
} from "./highImpactContracts";
import { rejectHighImpact } from "./highImpactValidationHelpers";
export const MAX_HIGH_IMPACT_RECEIPT_BYTES = 32_768;
export const highImpactJsonBytes = (value: unknown) =>
	new TextEncoder().encode(JSON.stringify(value)).byteLength;
/** Budget worst-case new IDs, terminal metadata and timestamps before entropy or effects. */
export const assertHighImpactBudget = (
	proposal: HighImpactProposal,
	now: number
) => {
	const largestId = "\u0000".repeat(200);
	const terminal = {
		approvalExpiresAt: now + 300_000,
		approvalMode: "review",
		committedAt: now,
		createdAt: now,
		errorCode: "HIGH_IMPACT_PERMISSION_REQUIRED",
		expiresAt: now + OPERATION_RETENTION_MS,
		failedAt: now,
		operation: proposal.operation,
		operationId: "a".repeat(43),
		preparedExpiresAt: now + 600_000,
		proposal,
		result: {
			affectedCategories: 1000,
			affectedExpenses: 1000,
			changed: true,
			deletedCategories: 1000,
			ledgerTransactionIds: proposal.balances.flatMap(({ ledgerEntries }) =>
				Array.from({ length: ledgerEntries?.length ?? 1 }, () => largestId)
			),
			source: "mcp",
			transferId: largestId,
		},
		state: "committed",
	};
	// All six timestamps may be represented by up to 32 JSON bytes in a recovered receipt.
	if (highImpactJsonBytes(terminal) + 6 * 32 > MAX_HIGH_IMPACT_RECEIPT_BYTES) {
		rejectHighImpact("RESOURCE_LIMIT_EXCEEDED");
	}
};
export const recoverHighImpactReceipt = (full: unknown) => {
	const parsed = highImpactReceiptSchema.safeParse(full);
	return parsed.success &&
		highImpactJsonBytes(parsed.data) <= MAX_HIGH_IMPACT_RECEIPT_BYTES
		? parsed.data
		: compactHighImpactReceipt(full);
};
