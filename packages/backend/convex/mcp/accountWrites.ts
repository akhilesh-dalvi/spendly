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
import { resolvePreferredCurrency } from "../domain/currencies";
import { requireAccess } from "./access";
import {
	assertAccountProposalBudget,
	recoverAccountReceipt,
} from "./accountWriteBudgetHelpers";
import {
	accountOperationIdSchema,
	accountWriteProposalSchema,
	accountWriteReceiptSchema,
} from "./accountWriteContracts";
import { applyAccountWrite } from "./accountWriteEffectHelpers";
import {
	type AccountWriteContext,
	accountFingerprint,
	knownAccountWriteFailure,
	parseAccountCommand,
	rejectAccountWrite,
	resolveAccountWrite,
} from "./accountWriteHelpers";
import {
	accountWriteCommandValidator,
	accountWriteProposalValidator,
	accountWriteReceiptValidator,
	accountWriteStatusValidator,
} from "./accountWriteSchema";
import { accountWritesEnabled, WRITE_SCOPE } from "./config";
import { financialProfile } from "./currencyWrite";
import { fail } from "./errors";
import { OPERATION_RETENTION_MS } from "./foundation";
import { requireCommandPermission, requirePermission } from "./permissions";

const requireAccountPermissions = (
	connection: Pick<Doc<"mcp_connections">, "scopes" | "permissions">,
	input: { operation: string; makeDefault?: boolean }
) => {
	requireCommandPermission(connection, input.operation);
	// Creating an account does not authorize the optional edit to an existing default.
	if (input.operation === "create_account" && input.makeDefault) {
		requirePermission(connection, "editRecords");
	}
};

export const MAX_PENDING_ACCOUNT_OPERATIONS = 20;
const credentials = { resource: v.string(), tokenHash: v.string() };
const operationArgs = { ...credentials, operationId: v.string() };
const requireEnabled = () => {
	if (!accountWritesEnabled()) {
		fail("FEATURE_NOT_ENABLED");
	}
};
const requireOperationId = (value: string) => {
	if (!accountOperationIdSchema.safeParse(value).success) {
		fail("INVALID_INPUT");
	}
};
const throwSafeFailure = (error: unknown): never => {
	const failure = knownAccountWriteFailure(error);
	if (failure) {
		return fail(failure.code);
	}
	throw error;
};
const assertCapacity = async (
	ctx: AccountWriteContext,
	userId: Id<"users">
) => {
	const pending = await ctx.db
		.query("mcp_account_operations")
		.withIndex("by_userId_state_expiresAt", (q) =>
			q.eq("userId", userId).eq("state", "prepared").gt("expiresAt", Date.now())
		)
		.take(MAX_PENDING_ACCOUNT_OPERATIONS);
	if (pending.length === MAX_PENDING_ACCOUNT_OPERATIONS) {
		rejectAccountWrite("RESOURCE_LIMIT_EXCEEDED");
	}
};
const findOperation = async (
	ctx: AccountWriteContext,
	userId: Id<"users">,
	operationId: string
) => {
	const operation = await ctx.db
		.query("mcp_account_operations")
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
type Operation = Doc<"mcp_account_operations">;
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
		| "preparedCurrency"
		| "expiresAt"
	>
) =>
	accountFingerprint({
		connectionId: record.connectionId,
		createdAt: record.createdAt,
		expiresAt: record.expiresAt,
		fingerprint: record.fingerprint,
		input: record.input,
		operationId: record.operationId,
		profileFingerprint: record.profileFingerprint,
		proposal: record.proposal,
		...(record.preparedCurrency === undefined
			? {}
			: { preparedCurrency: record.preparedCurrency }),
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
		operation: "account_write",
		operationId,
		outcome,
		source: "mcp",
		userId,
	});
};
/** The trusted facade mints entropy only after this read-only admission succeeds. */
export const preflight = internalQuery({
	args: { ...credentials, input: accountWriteCommandValidator },
	handler: async (ctx, args) => {
		requireEnabled();
		const { user, connection } = await requireAccess(ctx, args, WRITE_SCOPE);
		requireAccountPermissions(connection, args.input);
		try {
			const input = parseAccountCommand(args.input);
			await assertCapacity(ctx, user._id);
			const now = Date.now();
			const { proposal } = await resolveAccountWrite(ctx, user, input, now);
			assertAccountProposalBudget(proposal, now);
			return { input, proposal };
		} catch (error) {
			return throwSafeFailure(error);
		}
	},
	returns: v.object({
		input: accountWriteCommandValidator,
		proposal: accountWriteProposalValidator,
	}),
});
export const prepare = internalMutation({
	args: { ...operationArgs, input: accountWriteCommandValidator },
	handler: async (ctx, args) => {
		requireEnabled();
		const { user, connection } = await requireAccess(ctx, args, WRITE_SCOPE);
		requireAccountPermissions(connection, args.input);
		requireOperationId(args.operationId);
		const now = Date.now();
		let input: ReturnType<typeof parseAccountCommand>;
		let resolved: Awaited<ReturnType<typeof resolveAccountWrite>>;
		try {
			input = parseAccountCommand(args.input);
			await assertCapacity(ctx, user._id);
			resolved = await resolveAccountWrite(ctx, user, input, now);
			assertAccountProposalBudget(resolved.proposal, now);
		} catch (error) {
			return throwSafeFailure(error);
		}
		if (
			await ctx.db
				.query("mcp_account_operations")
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
			preparedCurrency: resolvePreferredCurrency(user.currency),
			profileFingerprint: await accountFingerprint(financialProfile(user)),
			proposal: resolved.proposal,
			userId: user._id,
		};
		const id = await ctx.db.insert("mcp_account_operations", {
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
			throw new Error("Prepared account operation was not found");
		}
		return accountWriteReceiptSchema.parse(receiptData(operation));
	},
	returns: accountWriteReceiptValidator,
});
export const commit = internalMutation({
	args: operationArgs,
	handler: async (ctx, args) => {
		requireEnabled();
		const { user, connection } = await requireAccess(ctx, args, WRITE_SCOPE);
		requireOperationId(args.operationId);
		const operation = await findOperation(ctx, user._id, args.operationId);
		if (operation.state === "prepared") {
			requireAccountPermissions(connection, operation.input);
		}
		if (operation.state !== "prepared") {
			return recoverAccountReceipt(receiptData(operation));
		}
		const now = Date.now();
		let resolved: Awaited<ReturnType<typeof resolveAccountWrite>>;
		try {
			if (operation.expiresAt <= now) {
				rejectAccountWrite("OPERATION_EXPIRED");
			}
			if (
				operation.preparedCurrency !== resolvePreferredCurrency(user.currency)
			) {
				rejectAccountWrite("PREFERRED_CURRENCY_CHANGED");
			}
			if (
				operation.result !== null ||
				operation.errorCode !== undefined ||
				operation.committedAt !== undefined ||
				operation.failedAt !== undefined
			) {
				rejectAccountWrite("DATA_INTEGRITY_ERROR");
			}
			if (
				(await preparedStamp(operation)) !== operation.preparedFingerprint ||
				(await accountFingerprint(financialProfile(user))) !==
					operation.profileFingerprint
			) {
				rejectAccountWrite("REVISION_CONFLICT");
			}
			const stored = accountWriteProposalSchema.safeParse(operation.proposal);
			if (!stored.success) {
				return rejectAccountWrite("DATA_INTEGRITY_ERROR");
			}
			assertAccountProposalBudget(stored.data, operation.createdAt);
			// Local today is deliberately anchored to preparation, not the commit's timezone midnight.
			resolved = await resolveAccountWrite(
				ctx,
				user,
				parseAccountCommand(operation.input),
				operation.createdAt
			);
			assertAccountProposalBudget(resolved.proposal, operation.createdAt);
			if (
				resolved.fingerprint !== operation.fingerprint ||
				(await accountFingerprint(resolved.proposal)) !==
					(await accountFingerprint(stored.data))
			) {
				rejectAccountWrite("REVISION_CONFLICT");
			}
		} catch (error) {
			const failure = knownAccountWriteFailure(error);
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
			return recoverAccountReceipt(receiptData({ ...operation, ...update }));
		}
		// Never catch after first entity write: Convex must roll back unexpected faults.
		const result = await applyAccountWrite(
			ctx,
			user._id,
			resolved.proposal,
			now
		);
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
		return recoverAccountReceipt(receiptData({ ...operation, ...success }));
	},
	returns: accountWriteStatusValidator,
});
export const receipt = internalQuery({
	args: operationArgs,
	handler: async (ctx, args) => {
		requireEnabled();
		const { user } = await requireAccess(ctx, args);
		requireOperationId(args.operationId);
		return recoverAccountReceipt(
			receiptData(await findOperation(ctx, user._id, args.operationId))
		);
	},
	returns: accountWriteStatusValidator,
});
type AccountWriteApi = ApiFromModules<{
	accountWrites: {
		preflight: typeof preflight;
		prepare: typeof prepare;
		commit: typeof commit;
		receipt: typeof receipt;
	};
}>["accountWrites"];
export const accountWriteRefs = {
	commit: makeFunctionReference<
		"mutation",
		FunctionArgs<AccountWriteApi["commit"]>,
		FunctionReturnType<AccountWriteApi["commit"]>
	>("mcp/accountWrites:commit"),
	preflight: makeFunctionReference<
		"query",
		FunctionArgs<AccountWriteApi["preflight"]>,
		FunctionReturnType<AccountWriteApi["preflight"]>
	>("mcp/accountWrites:preflight"),
	prepare: makeFunctionReference<
		"mutation",
		FunctionArgs<AccountWriteApi["prepare"]>,
		FunctionReturnType<AccountWriteApi["prepare"]>
	>("mcp/accountWrites:prepare"),
	receipt: makeFunctionReference<
		"query",
		FunctionArgs<AccountWriteApi["receipt"]>,
		FunctionReturnType<AccountWriteApi["receipt"]>
	>("mcp/accountWrites:receipt"),
};
