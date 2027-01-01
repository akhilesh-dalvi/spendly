import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { resolvePreferredCurrency } from "../domain/currencies";
import { type McpCredential, requireAccess } from "./access";
import {
	HIGH_IMPACT_SCOPE,
	highImpactEnabled,
	READ_SCOPE,
	requireMcpConfig,
	validScopeGrant,
	WRITE_SCOPE,
} from "./config";
import {
	assertHighImpactBudget,
	recoverHighImpactReceipt,
} from "./highImpactBudgetHelpers";
import {
	type HighImpactErrorCode,
	highImpactApprovalViewSchema,
	highImpactOperationIdSchema,
	highImpactProposalSchema,
	highImpactSnapshotHashSchema,
} from "./highImpactContracts";
import { resolveHighImpact } from "./highImpactResolutionHelpers";
import {
	type HighImpactContext,
	knownHighImpactFailure,
	parseHighImpactCommand,
	rejectHighImpact,
} from "./highImpactValidationHelpers";
import { requireCommandPermission } from "./permissions";
import { tagFingerprint } from "./tagWriteHelpers";
export const HIGH_IMPACT_PREPARATION_MS = 10 * 60_000;
export const HIGH_IMPACT_APPROVAL_MS = 5 * 60_000;
export const MAX_PENDING_HIGH_IMPACT_OPERATIONS = 20;
export type HighImpactOperation = Doc<"mcp_high_impact_operations">;
export const requireHighImpactEnabled = () => {
	if (!highImpactEnabled()) {
		rejectHighImpact("FEATURE_NOT_ENABLED");
	}
};
export const requireHighImpactId = (value: string) => {
	if (!highImpactOperationIdSchema.safeParse(value).success) {
		rejectHighImpact("INVALID_INPUT");
	}
};
export const requireHighImpactAccess = async (
	ctx: HighImpactContext,
	credential: McpCredential
) => {
	requireHighImpactEnabled();
	const access = await requireAccess(ctx, credential, HIGH_IMPACT_SCOPE);
	// Defend even against legacy/corrupt grants, not merely W or H in isolation.
	if (
		!([READ_SCOPE, WRITE_SCOPE, HIGH_IMPACT_SCOPE] as const).every(
			(scope) =>
				access.token.scopes.includes(scope) &&
				access.connection.scopes.includes(scope)
		)
	) {
		rejectHighImpact("HIGH_IMPACT_PERMISSION_REQUIRED");
	}
	return access;
};
export const assertHighImpactCapacity = async (
	ctx: HighImpactContext,
	userId: Id<"users">
) => {
	const pending = await ctx.db
		.query("mcp_high_impact_operations")
		.withIndex("by_userId_state_preparedExpiresAt", (q) =>
			q
				.eq("userId", userId)
				.eq("state", "prepared")
				.gt("preparedExpiresAt", Date.now())
		)
		.take(MAX_PENDING_HIGH_IMPACT_OPERATIONS);
	if (pending.length === MAX_PENDING_HIGH_IMPACT_OPERATIONS) {
		rejectHighImpact("RESOURCE_LIMIT_EXCEEDED");
	}
};
export const findHighImpactOperation = async (
	ctx: HighImpactContext,
	userId: Id<"users">,
	operationId: string
) => {
	requireHighImpactId(operationId);
	const operation = await ctx.db
		.query("mcp_high_impact_operations")
		.withIndex("by_operationId", (q) => q.eq("operationId", operationId))
		.unique();
	if (
		!operation ||
		operation.userId !== userId ||
		operation.expiresAt <= Date.now()
	) {
		return rejectHighImpact("RESOURCE_NOT_FOUND");
	}
	return operation;
};
export const highImpactPreparedStamp = (
	record: Pick<
		HighImpactOperation,
		| "operationId"
		| "operation"
		| "userId"
		| "connectionId"
		| "input"
		| "proposal"
		| "snapshotHash"
		| "createdAt"
		| "preparedExpiresAt"
		| "preparedCurrency"
		| "expiresAt"
		| "approvalMode"
		| "permissionsRevision"
	>
) =>
	tagFingerprint({
		connectionId: record.connectionId,
		createdAt: record.createdAt,
		expiresAt: record.expiresAt,
		input: record.input,
		operation: record.operation,
		operationId: record.operationId,
		preparedExpiresAt: record.preparedExpiresAt,
		...(record.preparedCurrency === undefined
			? {}
			: { preparedCurrency: record.preparedCurrency }),
		proposal: record.proposal,
		snapshotHash: record.snapshotHash,
		userId: record.userId,
		...(record.approvalMode === undefined
			? {}
			: {
					approvalMode: record.approvalMode,
					permissionsRevision: record.permissionsRevision,
				}),
	});
export const highImpactSnapshot = (
	userId: Id<"users">,
	connectionId: Id<"mcp_connections">,
	fingerprint: string
) => tagFingerprint({ connectionId, fingerprint, userId });
export const highImpactReceiptData = (operation: HighImpactOperation) => {
	const expired =
		operation.state === "prepared" &&
		(operation.preparedExpiresAt <= Date.now() ||
			(operation.approvalExpiresAt !== undefined &&
				operation.approvalExpiresAt <= Date.now()));
	const expiryCode =
		operation.preparedExpiresAt <= Date.now()
			? "OPERATION_EXPIRED"
			: "APPROVAL_EXPIRED";
	return {
		...(operation.approvalMode === undefined
			? {}
			: { approvalMode: operation.approvalMode }),
		approvalExpiresAt: operation.approvalExpiresAt ?? null,
		committedAt: operation.committedAt ?? null,
		createdAt: operation.createdAt,
		errorCode: operation.errorCode ?? (expired ? expiryCode : null),
		expiresAt: operation.expiresAt,
		failedAt: operation.failedAt ?? null,
		operation: operation.operation,
		operationId: operation.operationId,
		preparedExpiresAt: operation.preparedExpiresAt,
		proposal: operation.proposal,
		result: operation.result,
		state: expired ? ("expired" as const) : operation.state,
	};
};
export const auditHighImpact = async (
	ctx: MutationCtx,
	operation: Pick<
		HighImpactOperation,
		"userId" | "connectionId" | "operationId"
	>,
	outcome: "prepared" | "committed" | "failed",
	now: number
) => {
	await ctx.db.insert("mcp_audit", {
		connectionId: operation.connectionId,
		createdAt: now,
		operation: "high_impact",
		operationId: operation.operationId,
		outcome,
		source: "mcp",
		userId: operation.userId,
	});
};
export const failHighImpactOperation = async (
	ctx: MutationCtx,
	operation: HighImpactOperation,
	code: HighImpactErrorCode,
	now: number
) => {
	const update = { errorCode: code, failedAt: now, state: "failed" as const };
	await ctx.db.patch(operation._id, update);
	await auditHighImpact(ctx, operation, "failed", now);
	return recoverHighImpactReceipt(
		highImpactReceiptData({ ...operation, ...update })
	);
};
/** Revalidation is read-only: a query never depends on a thrown error persisting state. */
export const revalidateHighImpact = async (
	ctx: HighImpactContext,
	user: Doc<"users">,
	operation: HighImpactOperation
) => {
	const now = Date.now();
	if (operation.preparedCurrency !== resolvePreferredCurrency(user.currency)) {
		rejectHighImpact("PREFERRED_CURRENCY_CHANGED");
	}
	if (operation.preparedExpiresAt <= now) {
		rejectHighImpact("OPERATION_EXPIRED");
	}
	if (
		operation.approvalExpiresAt !== undefined &&
		operation.approvalExpiresAt <= now
	) {
		rejectHighImpact("APPROVAL_EXPIRED");
	}
	if (
		operation.result !== null ||
		operation.errorCode !== undefined ||
		operation.committedAt !== undefined ||
		operation.failedAt !== undefined ||
		operation.approvalUsedAt !== undefined
	) {
		rejectHighImpact("DATA_INTEGRITY_ERROR");
	}
	if (
		!highImpactSnapshotHashSchema.safeParse(operation.snapshotHash).success ||
		(await highImpactPreparedStamp(operation)) !== operation.preparedFingerprint
	) {
		rejectHighImpact("REVISION_CONFLICT");
	}
	const stored = highImpactProposalSchema.safeParse(operation.proposal);
	if (!stored.success) {
		return rejectHighImpact("DATA_INTEGRITY_ERROR");
	}
	assertHighImpactBudget(stored.data, operation.createdAt);
	let resolved: Awaited<ReturnType<typeof resolveHighImpact>>;
	try {
		resolved = await resolveHighImpact(
			ctx,
			user,
			parseHighImpactCommand(operation.input),
			operation.createdAt,
			{
				// Reproduce old disclosure text only; the full fresh snapshot must still match.
				legacyTransferCopy:
					stored.data.operation === "transfer" &&
					stored.data.effects.length === 1,
			}
		);
	} catch (error) {
		if (knownHighImpactFailure(error)) {
			return rejectHighImpact("REVISION_CONFLICT");
		}
		throw error;
	}
	assertHighImpactBudget(resolved.proposal, operation.createdAt);
	if (
		(await highImpactSnapshot(
			user._id,
			operation.connectionId,
			resolved.fingerprint
		)) !== operation.snapshotHash
	) {
		rejectHighImpact("REVISION_CONFLICT");
	}
	return resolved;
};
const requireOriginalBrowserConnection = async (
	ctx: HighImpactContext,
	userId: Id<"users">,
	operation: HighImpactOperation
) => {
	requireHighImpactEnabled();
	const connection = await ctx.db.get(operation.connectionId);
	if (
		!connection ||
		connection.userId !== userId ||
		connection.revokedAt !== undefined ||
		connection.expiresAt <= Date.now() ||
		connection.resource !== requireMcpConfig().resource ||
		!validScopeGrant(connection.scopes) ||
		!([READ_SCOPE, WRITE_SCOPE, HIGH_IMPACT_SCOPE] as const).every((scope) =>
			connection.scopes.includes(scope)
		)
	) {
		return rejectHighImpact("HIGH_IMPACT_PERMISSION_REQUIRED");
	}
	const mode = requireCommandPermission(connection, operation.operation);
	if (
		operation.state === "prepared" &&
		(mode !== (operation.approvalMode ?? "review") ||
			(operation.permissionsRevision ?? 1) !==
				(connection.permissionsRevision ?? 1))
	) {
		return rejectHighImpact("REVISION_CONFLICT");
	}
	const user = await ctx.db.get(userId);
	const client = await ctx.db.get(connection.clientId);
	if (!(user && client?.name.trim()) || client.name.length > 200) {
		return rejectHighImpact("RESOURCE_NOT_FOUND");
	}
	return { connectionName: client.name, user };
};
/** INTERNAL helper: callers must first authenticate the existing Clerk browser user. Not an RPC. */
export const highImpactApprovalView = async (
	ctx: HighImpactContext,
	userId: Id<"users">,
	operationId: string
) => {
	const operation = await findHighImpactOperation(ctx, userId, operationId);
	const { user, connectionName } = await requireOriginalBrowserConnection(
		ctx,
		userId,
		operation
	);
	if (operation.state === "prepared") {
		await revalidateHighImpact(ctx, user, operation);
	} else if (operation.errorCode === "PREFERRED_CURRENCY_CHANGED") {
		rejectHighImpact("PREFERRED_CURRENCY_CHANGED");
	}
	return highImpactApprovalViewSchema.parse({
		approvalExpiresAt: operation.approvalExpiresAt ?? null,
		connectionName,
		operationId,
		preparedCurrency: operation.preparedCurrency,
		preparedExpiresAt: operation.preparedExpiresAt,
		proposal: operation.proposal,
		snapshotHash: operation.snapshotHash,
		state: operation.state,
	});
};
/** INTERNAL helper: browser adapter alone supplies authenticated userId; MCP cannot call it. */
export const highImpactApprovalDecision = async (
	ctx: MutationCtx,
	userId: Id<"users">,
	operationId: string,
	snapshotHash: string,
	decision: "approve" | "deny"
) => {
	const operation = await findHighImpactOperation(ctx, userId, operationId);
	const { user } = await requireOriginalBrowserConnection(
		ctx,
		userId,
		operation
	);
	if (operation.state !== "prepared") {
		return recoverHighImpactReceipt(highImpactReceiptData(operation));
	}
	const now = Date.now();
	try {
		if (operation.preparedExpiresAt <= now) {
			rejectHighImpact("OPERATION_EXPIRED");
		}
		if (
			operation.approvalExpiresAt !== undefined &&
			operation.approvalExpiresAt <= now
		) {
			rejectHighImpact("APPROVAL_EXPIRED");
		}
		if (
			!highImpactSnapshotHashSchema.safeParse(snapshotHash).success ||
			snapshotHash !== operation.snapshotHash
		) {
			rejectHighImpact("REVISION_CONFLICT");
		}
		if (decision !== "approve" && decision !== "deny") {
			rejectHighImpact("INVALID_INPUT");
		}
		// A decline is always no-effect; only an approval needs fresh entity resolution.
		if (decision === "approve") {
			await revalidateHighImpact(ctx, user, operation);
		}
	} catch (error) {
		const code = knownHighImpactFailure(error);
		if (!code) {
			throw error;
		}
		return await failHighImpactOperation(ctx, operation, code, now);
	}
	if (decision === "deny") {
		return await failHighImpactOperation(
			ctx,
			operation,
			"APPROVAL_DENIED",
			now
		);
	}
	if (operation.approvedAt !== undefined) {
		return recoverHighImpactReceipt(highImpactReceiptData(operation));
	}
	const update = {
		approvalExpiresAt: Math.min(
			now + HIGH_IMPACT_APPROVAL_MS,
			operation.preparedExpiresAt
		),
		approvedAt: now,
		approvedSnapshotHash: snapshotHash,
	};
	await ctx.db.patch(operation._id, update);
	return recoverHighImpactReceipt(
		highImpactReceiptData({ ...operation, ...update })
	);
};
