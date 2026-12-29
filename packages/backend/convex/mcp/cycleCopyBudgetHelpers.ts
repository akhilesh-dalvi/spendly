import {
	type CycleCopyProposal,
	type CycleCopyReceipt,
	compactCycleCopyReceipt,
	cycleCopyErrorCodeSchema,
	cycleCopyReceiptSchema,
} from "./cycleCopyContracts";
import { rejectCycleCopy } from "./cycleCopyHelpers";
import { OPERATION_RETENTION_MS } from "./foundation";

export const MAX_CYCLE_COPY_RECEIPT_BYTES = 32_768;
export const cycleCopyJsonBytes = (value: unknown): number =>
	new TextEncoder().encode(JSON.stringify(value)).byteLength;
const longestError = cycleCopyErrorCodeSchema.options.reduce((longest, code) =>
	code.length > longest.length ? code : longest
);
// Convex-generated IDs are ASCII. Reserve 64 bytes for EACH new entity ID,
// including all 100 mapping entries, before parent operation-ID entropy/effects.
export const assertCycleCopyProposalBudget = (
	proposal: CycleCopyProposal,
	now: number
) => {
	const terminal: CycleCopyReceipt = {
		committedAt: now,
		createdAt: now,
		errorCode: longestError,
		expiresAt: now + OPERATION_RETENTION_MS,
		failedAt: now,
		operationId: "a".repeat(43),
		proposal,
		result: {
			categoryMappings: proposal.categories.map((category) => ({
				categoryId: "a".repeat(64),
				sourceCategoryId: category.sourceCategoryId,
			})),
			copiedCount: proposal.categories.length,
			cycleId: "a".repeat(64),
			revision: 1,
			source: "mcp",
		},
		state: "committed",
	};
	const timeReserve = [now, terminal.expiresAt, now, now].reduce(
		(reserve, value) => reserve + 32 - cycleCopyJsonBytes(value),
		0
	);
	if (
		cycleCopyJsonBytes(terminal) + timeReserve >
		MAX_CYCLE_COPY_RECEIPT_BYTES
	) {
		rejectCycleCopy("RESOURCE_LIMIT_EXCEEDED");
	}
};
export const recoverCycleCopyReceipt = (full: unknown) => {
	const parsed = cycleCopyReceiptSchema.safeParse(full);
	return parsed.success &&
		cycleCopyJsonBytes(parsed.data) <= MAX_CYCLE_COPY_RECEIPT_BYTES
		? parsed.data
		: compactCycleCopyReceipt(full);
};
