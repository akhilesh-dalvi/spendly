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
} from "../_generated/server";
import { requireAccess } from "./access";
import { tagWritesEnabled, WRITE_SCOPE } from "./config";
import { fail } from "./errors";
import { OPERATION_RETENTION_MS } from "./foundation";
import { requireCommandPermission } from "./permissions";
import {
	assertTagProposalBudget,
	recoverTagReceipt,
} from "./tagWriteBudgetHelpers";
import {
	tagOperationIdSchema,
	tagWriteProposalSchema,
	tagWriteReceiptSchema,
} from "./tagWriteContracts";
import { applyTagWrite } from "./tagWriteEffectHelpers";
import {
	knownTagWriteFailure,
	parseTagCommand,
	rejectTagWrite,
	resolveTagWrite,
	type TagWriteContext,
	tagFingerprint,
} from "./tagWriteHelpers";
import {
	tagWriteCommandValidator,
	tagWriteProposalValidator,
	tagWriteReceiptValidator,
	tagWriteStatusValidator,
} from "./tagWriteSchema";

export const MAX_PENDING_TAG_OPERATIONS = 20;
const credentials = { resource: v.string(), tokenHash: v.string() };
const operationArgs = { ...credentials, operationId: v.string() };
const requireEnabled = () => {
	if (!tagWritesEnabled()) {
		fail("FEATURE_NOT_ENABLED");
	}
};
const requireOperationId = (value: string) => {
	if (!tagOperationIdSchema.safeParse(value).success) {
		fail("INVALID_INPUT");
	}
};
const throwSafeFailure = (error: unknown): never => {
	const failure = knownTagWriteFailure(error);
	if (failure) {
		return fail(failure.code);
	}
	throw error;
};
const assertCapacity = async (ctx: TagWriteContext, userId: Id<"users">) => {
	const pending = await ctx.db
		.query("mcp_tag_operations")
		.withIndex("by_userId_state_expiresAt", (q) =>
			q.eq("userId", userId).eq("state", "prepared").gt("expiresAt", Date.now())
		)
		.take(MAX_PENDING_TAG_OPERATIONS);
	if (pending.length === MAX_PENDING_TAG_OPERATIONS) {
		rejectTagWrite("RESOURCE_LIMIT_EXCEEDED");
	}
};
const findOperation = async (
	ctx: TagWriteContext,
	userId: Id<"users">,
	operationId: string
) => {
	const operation = await ctx.db
		.query("mcp_tag_operations")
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
type Operation = Doc<"mcp_tag_operations">;
const preparedStamp = (
	record: Pick<
		Operation,
		| "operationId"
		| "userId"
		| "connectionId"
		| "input"
		| "proposal"
		| "fingerprint"
		| "profileFingerprint"
		| "createdAt"
		| "expiresAt"
	>
) =>
	tagFingerprint({
		connectionId: record.connectionId,
		createdAt: record.createdAt,
		expiresAt: record.expiresAt,
		fingerprint: record.fingerprint,
		input: record.input,
		operationId: record.operationId,
		profileFingerprint: record.profileFingerprint,
		proposal: record.proposal,
		userId: record.userId,
	});
const receiptData = (operation: Operation) => {
	const expired =
		operation.state === "prepared" && operation.expiresAt <= Date.now();
	return {
		committedAt: operation.committedAt ?? null,
		createdAt: operation.createdAt,
		errorCode: operation.errorCode ?? (expired ? "OPERATION_EXPIRED" : null),
		expiresAt: operation.expiresAt,
		failedAt: operation.failedAt ?? null,
		operation: operation.input.operation,
		operationId: operation.operationId,
		proposal: operation.proposal,
		result: operation.result,
		state: expired ? ("expired" as const) : operation.state,
	};
};
const audit = async (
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
		operation: "tag_write",
		operationId,
		outcome,
		source: "mcp",
		userId,
	});
};
/** Read-only admission before the trusted facade mints server entropy. */
export const preflight = internalQuery({
	args: { ...credentials, input: tagWriteCommandValidator },
	handler: async (ctx, args) => {
		requireEnabled();
		const { user, connection } = await requireAccess(ctx, args, WRITE_SCOPE);
		requireCommandPermission(connection, args.input.operation);
		try {
			const input = parseTagCommand(args.input);
			await assertCapacity(ctx, user._id);
			const { proposal } = await resolveTagWrite(ctx, user, input);
			assertTagProposalBudget(proposal, Date.now());
			return { input, proposal };
		} catch (error) {
			return throwSafeFailure(error);
		}
	},
	returns: v.object({
		input: tagWriteCommandValidator,
		proposal: tagWriteProposalValidator,
	}),
});
export const prepare = internalMutation({
	args: { ...operationArgs, input: tagWriteCommandValidator },
	handler: async (ctx, args) => {
		requireEnabled();
		const { user, connection } = await requireAccess(ctx, args, WRITE_SCOPE);
		requireCommandPermission(connection, args.input.operation);
		requireOperationId(args.operationId);
		const now = Date.now();
		let input: ReturnType<typeof parseTagCommand>;
		let resolved: Awaited<ReturnType<typeof resolveTagWrite>>;
		try {
			input = parseTagCommand(args.input);
			await assertCapacity(ctx, user._id);
			resolved = await resolveTagWrite(ctx, user, input);
			assertTagProposalBudget(resolved.proposal, now);
		} catch (error) {
			return throwSafeFailure(error);
		}
		if (
			await ctx.db
				.query("mcp_tag_operations")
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
			fingerprint: resolved.fingerprint,
			input,
			operationId: args.operationId,
			profileFingerprint: await tagFingerprint(user),
			proposal: resolved.proposal,
			userId: user._id,
		};
		const id = await ctx.db.insert("mcp_tag_operations", {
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
			throw new Error("Prepared tag operation was not found");
		}
		return tagWriteReceiptSchema.parse(receiptData(operation));
	},
	returns: tagWriteReceiptValidator,
});
export const commit = internalMutation({
	args: operationArgs,
	handler: async (ctx, args) => {
		requireEnabled();
		const { user, connection } = await requireAccess(ctx, args, WRITE_SCOPE);
		requireOperationId(args.operationId);
		const operation = await findOperation(ctx, user._id, args.operationId);
		if (operation.state === "prepared") {
			requireCommandPermission(connection, operation.input.operation);
		}
		if (operation.state !== "prepared") {
			return recoverTagReceipt(receiptData(operation));
		}
		const now = Date.now();
		let resolved: Awaited<ReturnType<typeof resolveTagWrite>>;
		try {
			if (operation.expiresAt <= now) {
				rejectTagWrite("OPERATION_EXPIRED");
			}
			if (
				operation.result !== null ||
				operation.errorCode !== undefined ||
				operation.committedAt !== undefined ||
				operation.failedAt !== undefined
			) {
				rejectTagWrite("DATA_INTEGRITY_ERROR");
			}
			if (
				(await preparedStamp(operation)) !== operation.preparedFingerprint ||
				(await tagFingerprint(user)) !== operation.profileFingerprint
			) {
				rejectTagWrite("REVISION_CONFLICT");
			}
			const stored = tagWriteProposalSchema.safeParse(operation.proposal);
			if (!stored.success) {
				return rejectTagWrite("DATA_INTEGRITY_ERROR");
			}
			assertTagProposalBudget(stored.data, operation.createdAt);
			resolved = await resolveTagWrite(
				ctx,
				user,
				parseTagCommand(operation.input)
			);
			assertTagProposalBudget(resolved.proposal, operation.createdAt);
			if (
				resolved.fingerprint !== operation.fingerprint ||
				(await tagFingerprint(resolved.proposal)) !==
					(await tagFingerprint(stored.data))
			) {
				rejectTagWrite("REVISION_CONFLICT");
			}
		} catch (error) {
			const failure = knownTagWriteFailure(error);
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
			return recoverTagReceipt(receiptData({ ...operation, ...update }));
		}
		// Never catch after first entity effect: unexpected faults must roll back everything.
		const result = await applyTagWrite(ctx, user._id, resolved.proposal, now);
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
		return recoverTagReceipt(receiptData({ ...operation, ...success }));
	},
	returns: tagWriteStatusValidator,
});
export const receipt = internalQuery({
	args: operationArgs,
	handler: async (ctx, args) => {
		requireEnabled();
		const { user } = await requireAccess(ctx, args);
		requireOperationId(args.operationId);
		return recoverTagReceipt(
			receiptData(await findOperation(ctx, user._id, args.operationId))
		);
	},
	returns: tagWriteStatusValidator,
});
type TagWriteApi = ApiFromModules<{
	tagWrites: {
		preflight: typeof preflight;
		prepare: typeof prepare;
		commit: typeof commit;
		receipt: typeof receipt;
	};
}>["tagWrites"];
export const tagWriteRefs = {
	commit: makeFunctionReference<
		"mutation",
		FunctionArgs<TagWriteApi["commit"]>,
		FunctionReturnType<TagWriteApi["commit"]>
	>("mcp/tagWrites:commit"),
	preflight: makeFunctionReference<
		"query",
		FunctionArgs<TagWriteApi["preflight"]>,
		FunctionReturnType<TagWriteApi["preflight"]>
	>("mcp/tagWrites:preflight"),
	prepare: makeFunctionReference<
		"mutation",
		FunctionArgs<TagWriteApi["prepare"]>,
		FunctionReturnType<TagWriteApi["prepare"]>
	>("mcp/tagWrites:prepare"),
	receipt: makeFunctionReference<
		"query",
		FunctionArgs<TagWriteApi["receipt"]>,
		FunctionReturnType<TagWriteApi["receipt"]>
	>("mcp/tagWrites:receipt"),
};
