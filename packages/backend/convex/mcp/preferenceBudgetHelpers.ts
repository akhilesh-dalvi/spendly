import { OPERATION_RETENTION_MS } from "./foundation";
import {
	compactPreferenceReceipt,
	PREFERENCE_PREPARATION_MS,
	type PreferenceProposal,
	type PreferenceReceipt,
	preferenceReceiptSchema,
} from "./preferenceContracts";
import { rejectPreference } from "./preferenceWriteHelpers";

export const MAX_PREFERENCE_RECEIPT_BYTES = 32_768;
export const preferenceJsonBytes = (value: unknown): number =>
	new TextEncoder().encode(JSON.stringify(value)).byteLength;
/** Before entropy/effects: reserve the full worst terminal result, escapes and timestamps. */
export const assertPreferenceProposalBudget = (
	proposal: PreferenceProposal,
	now: number
): void => {
	const terminal: PreferenceReceipt = {
		committedAt: now,
		createdAt: now,
		errorCode: "RESOURCE_LIMIT_EXCEEDED",
		expiresAt: now + OPERATION_RETENTION_MS,
		failedAt: now,
		operation: "update_preferences",
		operationId: "a".repeat(43),
		preparedExpiresAt: now + PREFERENCE_PREPARATION_MS,
		proposal,
		result: {
			changed: true,
			notice: proposal.notice,
			revision: Number.MAX_SAFE_INTEGER,
			settingsUrl: proposal.settingsUrl,
			source: "mcp",
		},
		state: "committed",
	};
	if (preferenceJsonBytes(terminal) + 128 > MAX_PREFERENCE_RECEIPT_BYTES) {
		rejectPreference("RESOURCE_LIMIT_EXCEEDED");
	}
};
export const recoverPreferenceReceipt = (full: unknown) => {
	const parsed = preferenceReceiptSchema.safeParse(full);
	return parsed.success &&
		preferenceJsonBytes(parsed.data) <= MAX_PREFERENCE_RECEIPT_BYTES
		? parsed.data
		: compactPreferenceReceipt(full);
};
