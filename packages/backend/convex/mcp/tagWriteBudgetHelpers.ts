import { OPERATION_RETENTION_MS } from "./foundation";
import {
	compactTagReceipt,
	type TagWriteProposal,
	type TagWriteReceipt,
	tagWriteReceiptSchema,
} from "./tagWriteContracts";
import { rejectTagWrite } from "./tagWriteHelpers";

export const MAX_TAG_RECEIPT_BYTES = 32_768;
export const tagJsonBytes = (value: unknown): number =>
	new TextEncoder().encode(JSON.stringify(value)).byteLength;
/** Full actual before/after names (including JSON escapes/Unicode), worst terminal metadata. */
export const assertTagProposalBudget = (
	proposal: TagWriteProposal,
	now: number
): void => {
	const terminal: TagWriteReceipt = {
		committedAt: now,
		createdAt: now,
		errorCode: "RESOURCE_LIMIT_EXCEEDED",
		expiresAt: now + OPERATION_RETENTION_MS,
		failedAt: now,
		operation: proposal.operation,
		operationId: "a".repeat(43),
		proposal,
		result: {
			changed: false,
			created: false,
			entityId: "z".repeat(64),
			entityKind: "expense",
			reused: false,
			revision: Number.MAX_SAFE_INTEGER,
			source: "mcp",
		},
		state: "committed",
	};
	// Reserve future finite numeric timestamp encodings, not only today's date length.
	if (tagJsonBytes(terminal) + 128 > MAX_TAG_RECEIPT_BYTES) {
		rejectTagWrite("RESOURCE_LIMIT_EXCEEDED");
	}
};
export const recoverTagReceipt = (full: unknown) => {
	const parsed = tagWriteReceiptSchema.safeParse(full);
	return parsed.success && tagJsonBytes(parsed.data) <= MAX_TAG_RECEIPT_BYTES
		? parsed.data
		: compactTagReceipt(full);
};
