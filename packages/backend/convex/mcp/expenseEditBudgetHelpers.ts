import {
	compactExpenseEditReceipt,
	type ExpenseEditProposal,
	type ExpenseEditReceipt,
	expenseEditReceiptSchema,
} from "./expenseEditContracts";
import { rejectExpenseEdit } from "./expenseEditValidationHelpers";
import { expenseWriteErrorCodeSchema } from "./expenseWriteContracts";
import { OPERATION_RETENTION_MS } from "./foundation";

export const MAX_EXPENSE_EDIT_RECEIPT_BYTES = 32_768;
const encoder = new TextEncoder();
export const expenseEditJsonBytes = (value: unknown) =>
	encoder.encode(JSON.stringify(value)).byteLength;
const MAX_ESCAPED_ID = "\u0000".repeat(200);
const longestError = expenseWriteErrorCodeSchema.options.reduce(
	(longest, code) =>
		expenseEditJsonBytes(code) > expenseEditJsonBytes(longest) ? code : longest
);
/** Admit the worst terminal receipt BEFORE entropy/effects, not just today's prepared response. */
export const assertExpenseEditProposalBudget = (
	proposal: ExpenseEditProposal,
	now: number
) => {
	const expiresAt = now + OPERATION_RETENTION_MS;
	const terminal: ExpenseEditReceipt = {
		committedAt: now,
		createdAt: now,
		errorCode: longestError,
		expiresAt,
		failedAt: now,
		operation: "edit_expense",
		operationId: "a".repeat(43),
		proposal,
		result: {
			changed: proposal.changed,
			...(proposal.newTagNames?.length
				? { createdTagIds: proposal.newTagNames.map(() => MAX_ESCAPED_ID) }
				: {}),
			expenseId: MAX_ESCAPED_ID,
			ledgerTransactionIds: proposal.balances.flatMap(({ ledgerEntries }) =>
				Array.from({ length: ledgerEntries?.length ?? 1 }, () => MAX_ESCAPED_ID)
			),
			revision: proposal.after.revision,
			source: "mcp",
		},
		state: "committed",
	};
	const timestampReserve = [now, expiresAt, now, now].reduce(
		(reserve, timestamp) => reserve + 32 - expenseEditJsonBytes(timestamp),
		0
	);
	if (
		expenseEditJsonBytes(terminal) + timestampReserve >
		MAX_EXPENSE_EDIT_RECEIPT_BYTES
	) {
		rejectExpenseEdit("RESOURCE_LIMIT_EXCEEDED");
	}
};
export const recoverExpenseEditReceipt = (full: unknown) => {
	const parsed = expenseEditReceiptSchema.safeParse(full);
	return parsed.success &&
		expenseEditJsonBytes(parsed.data) <= MAX_EXPENSE_EDIT_RECEIPT_BYTES
		? parsed.data
		: compactExpenseEditReceipt(full);
};
