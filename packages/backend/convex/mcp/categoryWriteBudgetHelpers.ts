import {
	type CategoryWriteProposal,
	type CategoryWriteReceipt,
	categoryWriteErrorCodeSchema,
	categoryWriteReceiptSchema,
	compactCategoryReceipt,
} from "./categoryWriteContracts";
import { rejectCategoryWrite } from "./categoryWriteReferences";
import { OPERATION_RETENTION_MS } from "./foundation";

export const MAX_CATEGORY_RECEIPT_BYTES = 32_768;
const encoder = new TextEncoder();
export const categoryJsonBytes = (value: unknown): number =>
	encoder.encode(JSON.stringify(value)).byteLength;
const MAX_ESCAPED_ID = "\u0000".repeat(200);
const longestError = categoryWriteErrorCodeSchema.options.reduce(
	(longest, code) =>
		categoryJsonBytes(code) > categoryJsonBytes(longest) ? code : longest
);
export const assertCategoryProposalBudget = (
	proposal: CategoryWriteProposal,
	now: number
) => {
	const terminal: CategoryWriteReceipt = {
		committedAt: now,
		createdAt: now,
		errorCode: longestError,
		expiresAt: now + OPERATION_RETENTION_MS,
		failedAt: now,
		operation: proposal.operation,
		operationId: "a".repeat(43),
		proposal,
		result: {
			actual: proposal.actual,
			changed: true,
			entityId: MAX_ESCAPED_ID,
			entityKind: proposal.after.kind,
			revision: Number.MAX_SAFE_INTEGER,
			source: "mcp",
		},
		state: "committed",
	};
	const timeReserve = [terminal.createdAt, terminal.expiresAt, now, now].reduce(
		(reserve, value) => reserve + 32 - categoryJsonBytes(value),
		0
	);
	if (categoryJsonBytes(terminal) + timeReserve > MAX_CATEGORY_RECEIPT_BYTES) {
		rejectCategoryWrite("RESOURCE_LIMIT_EXCEEDED");
	}
};
export const recoverCategoryReceipt = (full: unknown) => {
	const parsed = categoryWriteReceiptSchema.safeParse(full);
	return parsed.success &&
		categoryJsonBytes(parsed.data) <= MAX_CATEGORY_RECEIPT_BYTES
		? parsed.data
		: compactCategoryReceipt(full);
};
