import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { verifyCurrency } from "../domain/money";
import { requireMcpConfig } from "./config";
import { validateTimezone } from "./dates";
import {
	PREFERENCE_NOTICE,
	type PreferenceErrorCode,
	type PreferenceInput,
	type PreferenceProposal,
	preferenceErrorCodeSchema,
	preferenceProposalSchema,
	preparePreferencesSchema,
} from "./preferenceContracts";

export const auditPreference = async (
	ctx: MutationCtx,
	userId: Id<"users">,
	connectionId: Id<"mcp_connections">,
	operationId: string,
	outcome: "prepared" | "committed" | "failed",
	now: number
) => {
	await ctx.db.insert("mcp_audit", {
		connectionId,
		createdAt: now,
		operation: "update_preferences",
		operationId,
		outcome,
		source: "mcp",
		userId,
	});
};

export class PreferenceFailure extends Error {
	readonly code: PreferenceErrorCode;
	constructor(code: PreferenceErrorCode) {
		super(code);
		this.code = code;
	}
}
export const rejectPreference = (code: PreferenceErrorCode): never => {
	throw new PreferenceFailure(code);
};
export const knownPreferenceFailure = (
	error: unknown
): PreferenceFailure | null => {
	if (error instanceof PreferenceFailure) {
		return error;
	}
	if (!(error instanceof ConvexError)) {
		return null;
	}
	const data: unknown = error.data;
	const parsed = preferenceErrorCodeSchema.safeParse(
		data && typeof data === "object" && "code" in data ? data.code : data
	);
	return parsed.success ? new PreferenceFailure(parsed.data) : null;
};
export const parsePreferenceInput = (raw: unknown): PreferenceInput => {
	const parsed = preparePreferencesSchema.safeParse(raw);
	return parsed.success ? parsed.data : rejectPreference("INVALID_INPUT");
};
const canonicalValue = (value: unknown): unknown => {
	if (Array.isArray(value)) {
		return value.map(canonicalValue);
	}
	if (value && typeof value === "object") {
		return Object.fromEntries(
			Object.entries(value)
				.sort(([left], [right]) => left.localeCompare(right))
				.map(([key, entry]) => [key, canonicalValue(entry)])
		);
	}
	return typeof value === "number" && !Number.isFinite(value)
		? String(value)
		: value;
};
/** All raw user fields: legacy web writers need not increment the MCP revision. Never disclosed. */
export const preferenceFingerprint = async (
	value: unknown
): Promise<string> => {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(JSON.stringify(canonicalValue(value)))
	);
	return Array.from(new Uint8Array(digest), (byte) =>
		byte.toString(16).padStart(2, "0")
	).join("");
};
const sameTimezone = (raw: string | undefined, canonical: string): boolean => {
	if (!raw) {
		return false;
	}
	try {
		return validateTimezone(raw) === canonical;
	} catch {
		// Invalid legacy timezone can be replaced without trusting or returning a fallback.
		return false;
	}
};
export const resolvePreferences = (
	user: Doc<"users">,
	input: PreferenceInput
): PreferenceProposal => {
	const revision = user.mcpPreferencesRevision ?? 1;
	if (!Number.isSafeInteger(revision) || revision < 1) {
		return rejectPreference("DATA_INTEGRITY_ERROR");
	}
	if (revision !== input.expectedRevision) {
		return rejectPreference("REVISION_CONFLICT");
	}
	const before = {
		currency: user.currency ?? null,
		timezone: user.timezone ?? null,
	};
	const after = { ...before };
	if (input.currency !== undefined) {
		after.currency = verifyCurrency(input.currency);
	}
	if (input.timezone === null) {
		after.timezone = null;
	} else if (input.timezone !== undefined) {
		const timezone = validateTimezone(input.timezone);
		after.timezone = sameTimezone(user.timezone, timezone)
			? before.timezone
			: timezone;
	}
	const changed =
		before.currency !== after.currency || before.timezone !== after.timezone;
	if (changed && revision === Number.MAX_SAFE_INTEGER) {
		return rejectPreference("RESOURCE_LIMIT_EXCEEDED");
	}
	const parsed = preferenceProposalSchema.safeParse({
		after,
		afterRevision: changed ? revision + 1 : revision,
		before,
		beforeRevision: revision,
		changed,
		notice: PREFERENCE_NOTICE,
		operation: "update_preferences",
		settingsUrl: `${requireMcpConfig().webOrigin}/settings`,
	});
	return parsed.success
		? parsed.data
		: rejectPreference("DATA_INTEGRITY_ERROR");
};
