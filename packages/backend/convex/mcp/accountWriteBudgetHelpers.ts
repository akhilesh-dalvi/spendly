import {
	type AccountWriteProposal,
	type AccountWriteReceipt,
	accountWriteReceiptSchema,
	compactAccountReceipt,
} from "./accountWriteContracts";
import { rejectAccountWrite } from "./accountWriteHelpers";
import { OPERATION_RETENTION_MS } from "./foundation";

export const MAX_ACCOUNT_RECEIPT_BYTES = 32_768;
export const accountJsonBytes = (value: unknown): number =>
	new TextEncoder().encode(JSON.stringify(value)).byteLength;
/** Reserve every terminal field before entropy/effects, not merely the prepared shape. */
export const assertAccountProposalBudget = (
	proposal: AccountWriteProposal,
	now: number
) => {
	const id = "z".repeat(64);
	const terminal: AccountWriteReceipt = {
		committedAt: now,
		createdAt: now,
		errorCode: "MONEY_CURRENCY_UNSUPPORTED",
		expiresAt: now + OPERATION_RETENTION_MS,
		failedAt: now,
		operation: proposal.operation,
		operationId: "a".repeat(43),
		proposal,
		result: {
			changed: true,
			createdTypeIds: new Array(6).fill(id),
			defaultAccountId: id,
			defaultChanged: true,
			entityId: id,
			entityKind: "default_types",
			openingLedgerId: id,
			previousDefaultAccountId: id,
			retainedTypeIds: new Array(6).fill(id),
			revision: Number.MAX_SAFE_INTEGER,
			source: "mcp",
		},
		state: "committed",
	};
	// Numeric timestamps can grow without invalidating admission's terminal reservation.
	if (accountJsonBytes(terminal) + 128 > MAX_ACCOUNT_RECEIPT_BYTES) {
		rejectAccountWrite("RESOURCE_LIMIT_EXCEEDED");
	}
};
export const recoverAccountReceipt = (full: unknown) => {
	const parsed = accountWriteReceiptSchema.safeParse(full);
	return parsed.success &&
		accountJsonBytes(parsed.data) <= MAX_ACCOUNT_RECEIPT_BYTES
		? parsed.data
		: compactAccountReceipt(full);
};
