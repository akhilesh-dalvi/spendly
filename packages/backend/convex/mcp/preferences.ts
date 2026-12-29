import {
	type ApiFromModules,
	type FunctionArgs,
	type FunctionReturnType,
	makeFunctionReference,
} from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import {
	internalMutation,
	internalQuery,
	type MutationCtx,
	type QueryCtx,
} from "../_generated/server";
import { requireAccess } from "./access";
import { preferencesWritesEnabled, WRITE_SCOPE } from "./config";
import { fail } from "./errors";
import { OPERATION_RETENTION_MS } from "./foundation";
import { requirePermission } from "./permissions";
import {
	assertPreferenceProposalBudget,
	recoverPreferenceReceipt,
} from "./preferenceBudgetHelpers";
import {
	PREFERENCE_PREPARATION_MS,
	preferenceOperationIdSchema,
	preferenceProposalSchema,
	preferenceReceiptSchema,
	preferenceResultSchema,
} from "./preferenceContracts";
import {
	preferenceInputValidator,
	preferenceProposalValidator,
	preferenceReceiptValidator,
	preferenceStatusValidator,
} from "./preferenceSchema";
import {
	auditPreference as audit,
	knownPreferenceFailure,
	parsePreferenceInput,
	preferenceFingerprint,
	rejectPreference,
	resolvePreferences,
} from "./preferenceWriteHelpers";

export const MAX_PENDING_PREFERENCE_OPERATIONS = 20;
const credentials = { resource: v.string(), tokenHash: v.string() };
const operationArgs = { ...credentials, operationId: v.string() };
const requireEnabled = () => {
	if (!preferencesWritesEnabled()) {
		fail("FEATURE_NOT_ENABLED");
	}
};
const requireOperationId = (value: string) => {
	if (!preferenceOperationIdSchema.safeParse(value).success) {
		fail("INVALID_INPUT");
	}
};
const throwSafeFailure = (error: unknown): never => {
	const failure = knownPreferenceFailure(error);
	if (failure) {
		return fail(failure.code);
	}
	throw error;
};
type PreferenceContext = QueryCtx | MutationCtx;
const assertCapacity = async (ctx: PreferenceContext, userId: Id<"users">) => {
	const pending = await ctx.db
		.query("mcp_preference_operations")
		.withIndex("by_userId_state_createdAt", (q) =>
			q
				.eq("userId", userId)
				.eq("state", "prepared")
				.gt("createdAt", Date.now() - PREFERENCE_PREPARATION_MS)
		)
		.take(MAX_PENDING_PREFERENCE_OPERATIONS);
	if (pending.length === MAX_PENDING_PREFERENCE_OPERATIONS) {
		rejectPreference("RESOURCE_LIMIT_EXCEEDED");
	}
};
const findOperation = async (
	ctx: PreferenceContext,
	userId: Id<"users">,
	operationId: string
) => {
	const operation = await ctx.db
		.query("mcp_preference_operations")
		.withIndex("by_operationId", (q) => q.eq("operationId", operationId))
		.unique();
	if (
		!operation ||
		operation.userId !== userId ||
		operation.expiresAt <= Date.now()
	) {
		return fail("RESOURCE_NOT_FOUND");
	}
	return operation;
};
type Operation = Doc<"mcp_preference_operations">;
const preparedStamp = (
	record: Pick<
		Operation,
		| "operationId"
		| "userId"
		| "connectionId"
		| "input"
		| "proposal"
		| "profileFingerprint"
		| "createdAt"
		| "expiresAt"
	>
) =>
	preferenceFingerprint({
		connectionId: record.connectionId,
		createdAt: record.createdAt,
		expiresAt: record.expiresAt,
		input: record.input,
		operationId: record.operationId,
		profileFingerprint: record.profileFingerprint,
		proposal: record.proposal,
		userId: record.userId,
	});
const preparationDeadline = (operation: Operation): number =>
	Math.min(
		operation.expiresAt,
		operation.createdAt + PREFERENCE_PREPARATION_MS
	);
const receiptData = (operation: Operation) => {
	const expired =
		operation.state === "prepared" &&
		preparationDeadline(operation) <= Date.now();
	return {
		committedAt: operation.committedAt ?? null,
		createdAt: operation.createdAt,
		errorCode: operation.errorCode ?? (expired ? "OPERATION_EXPIRED" : null),
		expiresAt: operation.expiresAt,
		failedAt: operation.failedAt ?? null,
		operation: "update_preferences" as const,
		operationId: operation.operationId,
		preparedExpiresAt: preparationDeadline(operation),
		proposal: operation.proposal,
		result: operation.result,
		state: expired ? ("expired" as const) : operation.state,
	};
};
/** Read-only admission; the trusted facade mints an ID only after this succeeds. */
export const preflight = internalQuery({
	args: { ...credentials, input: preferenceInputValidator },
	handler: async (ctx, args) => {
		requireEnabled();
		const { user } = await requireAccess(ctx, args, WRITE_SCOPE, "editRecords");
		try {
			const input = parsePreferenceInput(args.input);
			await assertCapacity(ctx, user._id);
			const proposal = resolvePreferences(user, input);
			assertPreferenceProposalBudget(proposal, Date.now());
			return { input, proposal };
		} catch (error) {
			return throwSafeFailure(error);
		}
	},
	returns: v.object({
		input: preferenceInputValidator,
		proposal: preferenceProposalValidator,
	}),
});
export const prepare = internalMutation({
	args: { ...operationArgs, input: preferenceInputValidator },
	handler: async (ctx, args) => {
		requireEnabled();
		const { user, connection } = await requireAccess(
			ctx,
			args,
			WRITE_SCOPE,
			"editRecords"
		);
		requireOperationId(args.operationId);
		const now = Date.now();
		let input: ReturnType<typeof parsePreferenceInput>;
		let proposal: ReturnType<typeof resolvePreferences>;
		try {
			input = parsePreferenceInput(args.input);
			await assertCapacity(ctx, user._id);
			proposal = resolvePreferences(user, input);
			assertPreferenceProposalBudget(proposal, now);
		} catch (error) {
			return throwSafeFailure(error);
		}
		if (
			await ctx.db
				.query("mcp_preference_operations")
				.withIndex("by_operationId", (q) =>
					q.eq("operationId", args.operationId)
				)
				.unique()
		) {
			return fail("INVALID_INPUT");
		}
		const record = {
			connectionId: connection._id,
			createdAt: now,
			expiresAt: now + OPERATION_RETENTION_MS,
			input,
			operationId: args.operationId,
			profileFingerprint: await preferenceFingerprint(user),
			proposal,
			userId: user._id,
		};
		const id = await ctx.db.insert("mcp_preference_operations", {
			...record,
			preparedFingerprint: await preparedStamp(record),
			result: null,
			state: "prepared",
		});
		await audit(
			ctx,
			user._id,
			connection._id,
			args.operationId,
			"prepared",
			now
		);
		const operation = await ctx.db.get(id);
		if (!operation) {
			throw new Error("Prepared preference operation was not found");
		}
		return preferenceReceiptSchema.parse(receiptData(operation));
	},
	returns: preferenceReceiptValidator,
});
export const commit = internalMutation({
	args: operationArgs,
	handler: async (ctx, args) => {
		requireEnabled();
		const { user, connection } = await requireAccess(ctx, args, WRITE_SCOPE);
		requireOperationId(args.operationId);
		const operation = await findOperation(ctx, user._id, args.operationId);
		if (operation.state !== "prepared") {
			return recoverPreferenceReceipt(receiptData(operation));
		}
		requirePermission(connection, "editRecords");
		const now = Date.now();
		let proposal: ReturnType<typeof resolvePreferences>;
		try {
			if (preparationDeadline(operation) <= now) {
				rejectPreference("OPERATION_EXPIRED");
			}
			if (
				operation.result !== null ||
				operation.errorCode !== undefined ||
				operation.committedAt !== undefined ||
				operation.failedAt !== undefined
			) {
				rejectPreference("DATA_INTEGRITY_ERROR");
			}
			if (
				(await preparedStamp(operation)) !== operation.preparedFingerprint ||
				(await preferenceFingerprint(user)) !== operation.profileFingerprint
			) {
				rejectPreference("REVISION_CONFLICT");
			}
			const stored = preferenceProposalSchema.safeParse(operation.proposal);
			if (!stored.success) {
				return rejectPreference("DATA_INTEGRITY_ERROR");
			}
			assertPreferenceProposalBudget(stored.data, operation.createdAt);
			proposal = resolvePreferences(
				user,
				parsePreferenceInput(operation.input)
			);
			assertPreferenceProposalBudget(proposal, operation.createdAt);
			if (
				(await preferenceFingerprint(proposal)) !==
				(await preferenceFingerprint(stored.data))
			) {
				rejectPreference("REVISION_CONFLICT");
			}
		} catch (error) {
			const failure = knownPreferenceFailure(error);
			if (!failure) {
				throw error;
			}
			const update = {
				errorCode: failure.code,
				failedAt: now,
				state: "failed" as const,
			};
			await ctx.db.patch(operation._id, update);
			await audit(
				ctx,
				user._id,
				connection._id,
				args.operationId,
				"failed",
				now
			);
			return recoverPreferenceReceipt(receiptData({ ...operation, ...update }));
		}
		// No catch after first entity effect: output, receipt or audit faults roll back all writes.
		if (proposal.changed) {
			const patch: Partial<
				Pick<Doc<"users">, "currency" | "timezone" | "mcpPreferencesRevision">
			> = {
				mcpPreferencesRevision: proposal.afterRevision,
			};
			if (proposal.before.currency !== proposal.after.currency) {
				if (proposal.after.currency === null) {
					throw new Error("Currency cannot be cleared");
				}
				patch.currency = proposal.after.currency;
			}
			if (proposal.before.timezone !== proposal.after.timezone) {
				patch.timezone = proposal.after.timezone ?? undefined;
			}
			await ctx.db.patch(user._id, patch);
		}
		const result = preferenceResultSchema.parse({
			changed: proposal.changed,
			notice: proposal.notice,
			revision: proposal.afterRevision,
			settingsUrl: proposal.settingsUrl,
			source: "mcp",
		});
		const success = { committedAt: now, result, state: "committed" as const };
		await ctx.db.patch(operation._id, success);
		await audit(
			ctx,
			user._id,
			connection._id,
			args.operationId,
			"committed",
			now
		);
		return recoverPreferenceReceipt(receiptData({ ...operation, ...success }));
	},
	returns: preferenceStatusValidator,
});
export const receipt = internalQuery({
	args: operationArgs,
	handler: async (ctx, args) => {
		requireEnabled();
		const { user } = await requireAccess(ctx, args);
		requireOperationId(args.operationId);
		return recoverPreferenceReceipt(
			receiptData(await findOperation(ctx, user._id, args.operationId))
		);
	},
	returns: preferenceStatusValidator,
});
type PreferenceApi = ApiFromModules<{
	preferences: {
		preflight: typeof preflight;
		prepare: typeof prepare;
		commit: typeof commit;
		receipt: typeof receipt;
	};
}>["preferences"];
export const preferenceRefs = {
	commit: makeFunctionReference<
		"mutation",
		FunctionArgs<PreferenceApi["commit"]>,
		FunctionReturnType<PreferenceApi["commit"]>
	>("mcp/preferences:commit"),
	preflight: makeFunctionReference<
		"query",
		FunctionArgs<PreferenceApi["preflight"]>,
		FunctionReturnType<PreferenceApi["preflight"]>
	>("mcp/preferences:preflight"),
	prepare: makeFunctionReference<
		"mutation",
		FunctionArgs<PreferenceApi["prepare"]>,
		FunctionReturnType<PreferenceApi["prepare"]>
	>("mcp/preferences:prepare"),
	receipt: makeFunctionReference<
		"query",
		FunctionArgs<PreferenceApi["receipt"]>,
		FunctionReturnType<PreferenceApi["receipt"]>
	>("mcp/preferences:receipt"),
};
