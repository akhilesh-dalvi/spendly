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
import { expenseEditsEnabled, WRITE_SCOPE } from "./config";
import { fail } from "./errors";
import {
	assertExpenseEditProposalBudget,
	recoverExpenseEditReceipt,
} from "./expenseEditBudgetHelpers";
import {
	expenseEditOperationIdSchema,
	expenseEditProposalSchema,
	expenseEditReceiptSchema,
} from "./expenseEditContracts";
import { applyExpenseEdit } from "./expenseEditEffectHelpers";
import { resolveExpenseEdit } from "./expenseEditResolutionHelpers";
import {
	expenseEditInputValidator,
	expenseEditProposalValidator,
	expenseEditReceiptValidator,
	expenseEditStatusValidator,
} from "./expenseEditSchema";
import {
	type ExpenseEditContext,
	knownExpenseEditFailure,
	parseExpenseEditInput,
	rejectExpenseEdit,
} from "./expenseEditValidationHelpers";
import { requireInlineTagWrite } from "./expenseInlineTagHelpers";
import { OPERATION_RETENTION_MS } from "./foundation";
import { requirePermission } from "./permissions";
import { tagFingerprint } from "./tagWriteHelpers";

export const MAX_PENDING_EXPENSE_EDIT_OPERATIONS = 20;
const credentials = { resource: v.string(), tokenHash: v.string() };
const operationArgs = { ...credentials, operationId: v.string() };
const requireEnabled = () => {
	if (!expenseEditsEnabled()) {
		fail("FEATURE_NOT_ENABLED");
	}
};
const requireOperationId = (value: string) => {
	if (!expenseEditOperationIdSchema.safeParse(value).success) {
		fail("INVALID_INPUT");
	}
};
const throwSafeFailure = (error: unknown): never => {
	const failure = knownExpenseEditFailure(error);
	if (failure) {
		return fail(failure.code);
	}
	throw error;
};
const assertCapacity = async (ctx: ExpenseEditContext, userId: Id<"users">) => {
	const pending = await ctx.db
		.query("mcp_expense_edit_operations")
		.withIndex("by_userId_state_expiresAt", (q) =>
			q.eq("userId", userId).eq("state", "prepared").gt("expiresAt", Date.now())
		)
		.take(MAX_PENDING_EXPENSE_EDIT_OPERATIONS);
	if (pending.length === MAX_PENDING_EXPENSE_EDIT_OPERATIONS) {
		rejectExpenseEdit("RESOURCE_LIMIT_EXCEEDED");
	}
};
type Operation = Doc<"mcp_expense_edit_operations">;
const findOperation = async (
	ctx: ExpenseEditContext,
	userId: Id<"users">,
	operationId: string
) => {
	const operation = await ctx.db
		.query("mcp_expense_edit_operations")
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
const preparedStamp = (
	record: Pick<
		Operation,
		| "operationId"
		| "userId"
		| "connectionId"
		| "input"
		| "proposal"
		| "fingerprint"
		| "createdAt"
		| "preparedCurrency"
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
		operation: "edit_expense" as const,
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
		operation: "expense_edit",
		operationId,
		outcome,
		source: "mcp",
		userId,
	});
};
/** Read-only admission; the parent HTTP facade mints a server 43-character ID only afterwards. */
export const preflight = internalQuery({
	args: { ...credentials, input: expenseEditInputValidator },
	handler: async (ctx, args) => {
		requireEnabled();
		const { user, connection } = await requireAccess(
			ctx,
			args,
			WRITE_SCOPE,
			"editRecords"
		);
		try {
			const input = parseExpenseEditInput(args.input);
			requireInlineTagWrite(connection, input);
			await assertCapacity(ctx, user._id);
			const { proposal } = await resolveExpenseEdit(ctx, user, input);
			assertExpenseEditProposalBudget(proposal, Date.now());
			return { input, proposal };
		} catch (error) {
			return throwSafeFailure(error);
		}
	},
	returns: v.object({
		input: expenseEditInputValidator,
		proposal: expenseEditProposalValidator,
	}),
});
export const prepare = internalMutation({
	args: { ...operationArgs, input: expenseEditInputValidator },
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
		let input: ReturnType<typeof parseExpenseEditInput>;
		let resolved: Awaited<ReturnType<typeof resolveExpenseEdit>>;
		try {
			input = parseExpenseEditInput(args.input);
			requireInlineTagWrite(connection, input);
			await assertCapacity(ctx, user._id);
			resolved = await resolveExpenseEdit(ctx, user, input);
			assertExpenseEditProposalBudget(resolved.proposal, now);
		} catch (error) {
			return throwSafeFailure(error);
		}
		if (
			await ctx.db
				.query("mcp_expense_edit_operations")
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
			proposal: resolved.proposal,
			userId: user._id,
		};
		const id = await ctx.db.insert("mcp_expense_edit_operations", {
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
			throw new Error("Prepared expense edit was not found");
		}
		return expenseEditReceiptSchema.parse(receiptData(operation));
	},
	returns: expenseEditReceiptValidator,
});
export const commit = internalMutation({
	args: {
		...operationArgs,
		acknowledgedWarnings: v.optional(v.array(v.string())),
	},
	handler: async (ctx, args) => {
		requireEnabled();
		const { user, connection } = await requireAccess(ctx, args, WRITE_SCOPE);
		requireOperationId(args.operationId);
		const operation = await findOperation(ctx, user._id, args.operationId);
		// Replay before any live entity/dependency lookup, including deleted source entities.
		if (operation.state !== "prepared") {
			return recoverExpenseEditReceipt(receiptData(operation));
		}
		requirePermission(connection, "editRecords");
		requireInlineTagWrite(connection, operation.input);
		const now = Date.now();
		let resolved: Awaited<ReturnType<typeof resolveExpenseEdit>>;
		try {
			if (operation.expiresAt <= now) {
				rejectExpenseEdit("OPERATION_EXPIRED");
			}
			if (
				operation.preparedCurrency !== resolvePreferredCurrency(user.currency)
			) {
				rejectExpenseEdit("PREFERRED_CURRENCY_CHANGED");
			}
			if (
				operation.result !== null ||
				operation.errorCode !== undefined ||
				operation.committedAt !== undefined ||
				operation.failedAt !== undefined
			) {
				rejectExpenseEdit("DATA_INTEGRITY_ERROR");
			}
			const stored = expenseEditProposalSchema.safeParse(operation.proposal);
			if (!stored.success) {
				return rejectExpenseEdit("DATA_INTEGRITY_ERROR");
			}
			assertExpenseEditProposalBudget(stored.data, operation.createdAt);
			if ((await preparedStamp(operation)) !== operation.preparedFingerprint) {
				rejectExpenseEdit("REVISION_CONFLICT");
			}
			resolved = await resolveExpenseEdit(
				ctx,
				user,
				parseExpenseEditInput(operation.input),
				operation.input.newTagNames?.length
					? (stored.data.newTagNames ?? [])
					: undefined
			);
			assertExpenseEditProposalBudget(resolved.proposal, operation.createdAt);
			if (
				resolved.fingerprint !== operation.fingerprint ||
				(await tagFingerprint(resolved.proposal)) !==
					(await tagFingerprint(stored.data))
			) {
				rejectExpenseEdit("REVISION_CONFLICT");
			}
		} catch (error) {
			const failure = knownExpenseEditFailure(error);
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
			return recoverExpenseEditReceipt(
				receiptData({ ...operation, ...update })
			);
		}
		const acknowledgments = args.acknowledgedWarnings ?? [];
		const codes = resolved.proposal.warnings.map((warning) => warning.code);
		if (
			acknowledgments.length !== codes.length ||
			new Set(acknowledgments).size !== acknowledgments.length ||
			codes.some((code) => !acknowledgments.includes(code))
		) {
			// Transient review failure: the same immutable operation stays prepared for retry.
			return {
				...recoverExpenseEditReceipt(receiptData(operation)),
				errorCode: "WARNING_REVIEW_REQUIRED" as const,
			};
		}
		// No catch after the first entity effect. Unexpected failures roll back money, outcome and audit.
		const result = await applyExpenseEdit(
			ctx,
			resolved.expense,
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
		return recoverExpenseEditReceipt(receiptData({ ...operation, ...success }));
	},
	returns: expenseEditStatusValidator,
});
export const receipt = internalQuery({
	args: operationArgs,
	handler: async (ctx, args) => {
		requireEnabled();
		const { user } = await requireAccess(ctx, args);
		requireOperationId(args.operationId);
		return recoverExpenseEditReceipt(
			receiptData(await findOperation(ctx, user._id, args.operationId))
		);
	},
	returns: expenseEditStatusValidator,
});
type ExpenseEditApi = ApiFromModules<{
	expenseEdits: {
		preflight: typeof preflight;
		prepare: typeof prepare;
		commit: typeof commit;
		receipt: typeof receipt;
	};
}>["expenseEdits"];
export const expenseEditRefs = {
	commit: makeFunctionReference<
		"mutation",
		FunctionArgs<ExpenseEditApi["commit"]>,
		FunctionReturnType<ExpenseEditApi["commit"]>
	>("mcp/expenseEdits:commit"),
	preflight: makeFunctionReference<
		"query",
		FunctionArgs<ExpenseEditApi["preflight"]>,
		FunctionReturnType<ExpenseEditApi["preflight"]>
	>("mcp/expenseEdits:preflight"),
	prepare: makeFunctionReference<
		"mutation",
		FunctionArgs<ExpenseEditApi["prepare"]>,
		FunctionReturnType<ExpenseEditApi["prepare"]>
	>("mcp/expenseEdits:prepare"),
	receipt: makeFunctionReference<
		"query",
		FunctionArgs<ExpenseEditApi["receipt"]>,
		FunctionReturnType<ExpenseEditApi["receipt"]>
	>("mcp/expenseEdits:receipt"),
};
