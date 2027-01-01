import {
	type ApiFromModules,
	type FunctionArgs,
	type FunctionReturnType,
	makeFunctionReference,
} from "convex/server";
import { v } from "convex/values";
import { internalMutation, internalQuery } from "../_generated/server";
import { resolvePreferredCurrency } from "../domain/currencies";
import { requireAccess } from "./access";
import { OPERATION_RETENTION_MS } from "./foundation";
import {
	assertHighImpactBudget,
	recoverHighImpactReceipt,
} from "./highImpactBudgetHelpers";
import { highImpactReceiptSchema } from "./highImpactContracts";
import { applyHighImpact } from "./highImpactEffectHelpers";
import {
	highImpactApprovalDecision as approvalDecision,
	highImpactApprovalView as approvalView,
	assertHighImpactCapacity,
	auditHighImpact,
	failHighImpactOperation,
	findHighImpactOperation,
	HIGH_IMPACT_PREPARATION_MS,
	highImpactPreparedStamp,
	highImpactReceiptData,
	highImpactSnapshot,
	requireHighImpactAccess,
	requireHighImpactEnabled,
	requireHighImpactId,
	revalidateHighImpact,
} from "./highImpactOperationHelpers";
import { resolveHighImpact } from "./highImpactResolutionHelpers";
import {
	highImpactInputValidator,
	highImpactProposalValidator,
	highImpactReceiptValidator,
	highImpactStatusValidator,
} from "./highImpactSchema";
import {
	knownHighImpactFailure,
	parseHighImpactCommand,
	rejectHighImpact,
} from "./highImpactValidationHelpers";
import { requireCommandPermission } from "./permissions";

const credentials = { resource: v.string(), tokenHash: v.string() };
const operationArgs = { ...credentials, operationId: v.string() };
const throwSafe = (error: unknown): never => {
	const code = knownHighImpactFailure(error);
	if (code) {
		return rejectHighImpact(code);
	}
	throw error;
};
/** Read-only admission; only the parent facade mints an ID, after this succeeds. */
export const preflight = internalQuery({
	args: { ...credentials, input: highImpactInputValidator },
	handler: async (ctx, args) => {
		const { user, connection } = await requireHighImpactAccess(ctx, args);
		requireCommandPermission(connection, args.input.operation);
		try {
			const input = parseHighImpactCommand(args.input);
			await assertHighImpactCapacity(ctx, user._id);
			const { proposal } = await resolveHighImpact(
				ctx,
				user,
				input,
				Date.now()
			);
			assertHighImpactBudget(proposal, Date.now());
			return { input, proposal };
		} catch (error) {
			return throwSafe(error);
		}
	},
	returns: v.object({
		input: highImpactInputValidator,
		proposal: highImpactProposalValidator,
	}),
});
export const prepare = internalMutation({
	args: { ...operationArgs, input: highImpactInputValidator },
	handler: async (ctx, args) => {
		const { user, connection } = await requireHighImpactAccess(ctx, args);
		const approvalMode = requireCommandPermission(
			connection,
			args.input.operation
		);
		requireHighImpactId(args.operationId);
		const now = Date.now();
		let input: ReturnType<typeof parseHighImpactCommand>;
		let resolved: Awaited<ReturnType<typeof resolveHighImpact>>;
		try {
			input = parseHighImpactCommand(args.input);
			await assertHighImpactCapacity(ctx, user._id);
			resolved = await resolveHighImpact(ctx, user, input, now);
			assertHighImpactBudget(resolved.proposal, now);
		} catch (error) {
			return throwSafe(error);
		}
		if (
			await ctx.db
				.query("mcp_high_impact_operations")
				.withIndex("by_operationId", (q) =>
					q.eq("operationId", args.operationId)
				)
				.unique()
		) {
			return rejectHighImpact("INVALID_INPUT");
		}
		const record = {
			approvalMode,
			connectionId: connection._id,
			createdAt: now,
			expiresAt: now + OPERATION_RETENTION_MS,
			input,
			operation: input.operation,
			operationId: args.operationId,
			permissionsRevision: connection.permissionsRevision ?? 1,
			preparedCurrency: resolvePreferredCurrency(user.currency),
			preparedExpiresAt: now + HIGH_IMPACT_PREPARATION_MS,
			proposal: resolved.proposal,
			snapshotHash: await highImpactSnapshot(
				user._id,
				connection._id,
				resolved.fingerprint
			),
			userId: user._id,
		};
		const id = await ctx.db.insert("mcp_high_impact_operations", {
			...record,
			preparedFingerprint: await highImpactPreparedStamp(record),
			result: null,
			state: "prepared",
		});
		await auditHighImpact(ctx, record, "prepared", now);
		const operation = await ctx.db.get(id);
		if (!operation) {
			throw new Error("Prepared high-impact operation was not found");
		}
		return highImpactReceiptSchema.parse(highImpactReceiptData(operation));
	},
	returns: highImpactReceiptValidator,
});
export const commit = internalMutation({
	args: operationArgs,
	handler: async (ctx, args) => {
		const { user, connection } = await requireHighImpactAccess(ctx, args);
		const operation = await findHighImpactOperation(
			ctx,
			user._id,
			args.operationId
		);
		// Reconnection cannot consume approval from the prior connection, even for the same user.
		if (operation.connectionId !== connection._id) {
			return rejectHighImpact("HIGH_IMPACT_PERMISSION_REQUIRED");
		}
		// Replay before entity lookup; deleted targets must not make a lost response unrecoverable.
		if (operation.state !== "prepared") {
			return recoverHighImpactReceipt(highImpactReceiptData(operation));
		}
		const now = Date.now();
		const mode = requireCommandPermission(connection, operation.operation);
		if (
			mode !== (operation.approvalMode ?? "review") ||
			(operation.permissionsRevision ?? 1) !==
				(connection.permissionsRevision ?? 1)
		) {
			return await failHighImpactOperation(
				ctx,
				operation,
				"REVISION_CONFLICT",
				now
			);
		}
		let resolved: Awaited<ReturnType<typeof resolveHighImpact>>;
		try {
			resolved = await revalidateHighImpact(ctx, user, operation);
			if (
				operation.approvedAt !== undefined &&
				(operation.approvedSnapshotHash !== operation.snapshotHash ||
					operation.approvalExpiresAt === undefined ||
					operation.approvedAt > now)
			) {
				rejectHighImpact("REVISION_CONFLICT");
			}
		} catch (error) {
			const code = knownHighImpactFailure(error);
			if (!code) {
				throw error;
			}
			return await failHighImpactOperation(ctx, operation, code, now);
		}
		if (
			mode === "review" &&
			(operation.approvedAt === undefined ||
				operation.approvedSnapshotHash !== operation.snapshotHash ||
				operation.approvalExpiresAt === undefined)
		) {
			return {
				...recoverHighImpactReceipt(highImpactReceiptData(operation)),
				errorCode: "APPROVAL_REQUIRED" as const,
			};
		}
		// Atomic approval consumption, effects, outcome and audit. No catch after this point.
		// In-chat authorization is the saved owner policy, never a model confirmation flag.
		if (mode === "review") {
			await ctx.db.patch(operation._id, { approvalUsedAt: now });
		}
		const result = await applyHighImpact(
			ctx,
			user,
			parseHighImpactCommand(operation.input),
			resolved,
			now
		);
		const update = { committedAt: now, result, state: "committed" as const };
		await ctx.db.patch(operation._id, update);
		await auditHighImpact(ctx, operation, "committed", now);
		return recoverHighImpactReceipt(
			highImpactReceiptData({
				...operation,
				...update,
				...(mode === "review" ? { approvalUsedAt: now } : {}),
			})
		);
	},
	returns: highImpactStatusValidator,
});
export const receipt = internalQuery({
	args: operationArgs,
	handler: async (ctx, args) => {
		requireHighImpactEnabled();
		const { user } = await requireAccess(ctx, args);
		return recoverHighImpactReceipt(
			highImpactReceiptData(
				await findHighImpactOperation(ctx, user._id, args.operationId)
			)
		);
	},
	returns: highImpactStatusValidator,
});
type HighImpactApi = ApiFromModules<{
	highImpact: {
		preflight: typeof preflight;
		prepare: typeof prepare;
		commit: typeof commit;
		receipt: typeof receipt;
	};
}>["highImpact"];
export const highImpactRefs = {
	commit: makeFunctionReference<
		"mutation",
		FunctionArgs<HighImpactApi["commit"]>,
		FunctionReturnType<HighImpactApi["commit"]>
	>("mcp/highImpact:commit"),
	preflight: makeFunctionReference<
		"query",
		FunctionArgs<HighImpactApi["preflight"]>,
		FunctionReturnType<HighImpactApi["preflight"]>
	>("mcp/highImpact:preflight"),
	prepare: makeFunctionReference<
		"mutation",
		FunctionArgs<HighImpactApi["prepare"]>,
		FunctionReturnType<HighImpactApi["prepare"]>
	>("mcp/highImpact:prepare"),
	receipt: makeFunctionReference<
		"query",
		FunctionArgs<HighImpactApi["receipt"]>,
		FunctionReturnType<HighImpactApi["receipt"]>
	>("mcp/highImpact:receipt"),
};
/** Plain internal helpers, deliberately not registered as Convex RPCs. */
export const highImpactApprovalDecision = approvalDecision;
export const highImpactApprovalView = approvalView;
