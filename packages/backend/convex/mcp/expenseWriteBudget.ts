import {
	type ExpenseCompactReceipt,
	type ExpenseCreateProposal,
	type ExpenseWriteReceipt,
	expenseCompactReceiptSchema,
	expenseWriteErrorCodeSchema,
	expenseWriteReceiptSchema,
} from "./expenseWriteContracts";
import { rejectExpenseWrite } from "./expenseWriteResolutionHelpers";
import { OPERATION_RETENTION_MS } from "./foundation";

export const MAX_EXPENSE_RECEIPT_BYTES = 32_768;
const encoder = new TextEncoder();
const jsonBytes = (value: unknown): number =>
	encoder.encode(JSON.stringify(value)).byteLength;

const receiptMetadataSchema = expenseWriteReceiptSchema
	.omit({ proposal: true })
	.strip();

/** Validate recovery metadata independently of legacy proposal admission rules. */
export const compactExpenseReceipt = (full: unknown): ExpenseCompactReceipt =>
	expenseCompactReceiptSchema.parse({
		...receiptMetadataSchema.parse(full),
		proposalOmitted: true,
	});

// An escaped UTF-16 code unit takes at most six JSON bytes, including lone surrogates.
// Reserve schema-valid IDs, not just today's shorter ASCII Convex IDs.
const MAX_ESCAPED_ID = "\u0000".repeat(200);
// JSON finite nonnegative doubles need at most 25 characters (significand/exponent
// or fixed notation). 32 is a conservative upper bound, including future times.
const MAX_JSON_NUMBER_BYTES = 32;
const longestErrorCode = expenseWriteErrorCodeSchema.options.reduce(
	(longest, code) => (jsonBytes(code) > jsonBytes(longest) ? code : longest)
);

/** Checks the full WORST terminal envelope, not merely today's prepared response.
 * Run before entropy/insert and inside commit's known-failure, pre-entity-write phase.
 * Both terminal timestamps and the largest error are reserved even alongside success
 * IDs, so expiration, warning retry, failure and all terminal states are covered.
 */
export const assertExpenseProposalBudget = (
	proposal: ExpenseCreateProposal,
	now: number
): void => {
	const expiresAt = now + OPERATION_RETENTION_MS;
	const terminal: ExpenseWriteReceipt = {
		committedAt: now,
		createdAt: now,
		errorCode: longestErrorCode,
		expiresAt,
		failedAt: now,
		operation: "create",
		operationId: "a".repeat(43),
		proposal,
		result: {
			...(proposal.newTagNames?.length
				? { createdTagIds: proposal.newTagNames.map(() => MAX_ESCAPED_ID) }
				: {}),
			expenseId: MAX_ESCAPED_ID,
			ledgerTransactionId: MAX_ESCAPED_ID,
			revision: 1,
			source: "mcp",
		},
		state: "committed",
	};
	const timestampReserve = [now, expiresAt, now, now].reduce(
		(reserve, timestamp) =>
			reserve + MAX_JSON_NUMBER_BYTES - jsonBytes(timestamp),
		0
	);
	if (jsonBytes(terminal) + timestampReserve > MAX_EXPENSE_RECEIPT_BYTES) {
		rejectExpenseWrite("RESOURCE_LIMIT_EXCEEDED");
	}
};

/** Legacy rows can predate admission budgeting. Status must remain recoverable. */
export const recoverExpenseReceipt = (full: unknown) => {
	const parsed = expenseWriteReceiptSchema.safeParse(full);
	return parsed.success && jsonBytes(parsed.data) <= MAX_EXPENSE_RECEIPT_BYTES
		? parsed.data
		: compactExpenseReceipt(full);
};
