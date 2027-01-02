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
import { resolvePreferredCurrency } from "../domain/currencies";
import {
	normalizeSpentOnForSearch,
	recordExpenseCreation,
} from "../domain/expenseOperations";
import { INITIAL_REVISION } from "../domain/revisions";
import { requireAccess } from "./access";
import { expenseWritesEnabled, WRITE_SCOPE } from "./config";
import { fail } from "./errors";
import {
	createExpenseTags,
	requireInlineTagWrite,
} from "./expenseInlineTagHelpers";
import {
	assertExpenseProposalBudget,
	recoverExpenseReceipt,
} from "./expenseWriteBudget";
import {
	type ExpenseWriteReceipt,
	expenseCreateProposalSchema,
	expenseOperationIdSchema,
	expenseWriteReceiptSchema,
} from "./expenseWriteContracts";
import {
	expenseProfileFingerprint,
	knownExpenseWriteFailure,
	parseExpenseInput,
	rejectExpenseWrite,
	resolveExpenseCreate,
} from "./expenseWriteResolutionHelpers";
import {
	expenseCreateInputValidator,
	expenseWriteReceiptValidator,
	expenseWriteStatusValidator,
} from "./expenseWriteSchema";
import { OPERATION_RETENTION_MS } from "./foundation";
import { requirePermission } from "./permissions";

export const MAX_PENDING_EXPENSE_OPERATIONS = 20;
const credentials = { resource: v.string(), tokenHash: v.string() };
const operationArgs = { ...credentials, operationId: v.string() };
type Context = QueryCtx | MutationCtx;
const requireEnabled = () => {
	if (!expenseWritesEnabled()) {
		fail("FEATURE_NOT_ENABLED");
	}
};
const requireOperationId = (value: string) => {
	if (!expenseOperationIdSchema.safeParse(value).success) {
		fail("INVALID_INPUT");
	}
};
const throwSafeFailure = (error: unknown): never => {
	const failure = knownExpenseWriteFailure(error);
	if (failure) {
		return fail(failure.code);
	}
	throw error;
};
const assertCapacity = async (ctx: Context, userId: Id<"users">) => {
	const pending = await ctx.db
		.query("mcp_expense_operations")
		.withIndex("by_userId_state_expiresAt", (q) =>
			q.eq("userId", userId).eq("state", "prepared").gt("expiresAt", Date.now())
		)
		.take(MAX_PENDING_EXPENSE_OPERATIONS);
	if (pending.length === MAX_PENDING_EXPENSE_OPERATIONS) {
		rejectExpenseWrite("RESOURCE_LIMIT_EXCEEDED");
	}
};
const findOperation = async (
	ctx: Context,
	userId: Id<"users">,
	operationId: string
) => {
	const operation = await ctx.db
		.query("mcp_expense_operations")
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
const receiptData = (operation: Doc<"mcp_expense_operations">) => {
	const expired =
		operation.state === "prepared" && operation.expiresAt <= Date.now();
	return {
		committedAt: operation.committedAt ?? null,
		createdAt: operation.createdAt,
		errorCode: operation.errorCode ?? (expired ? "OPERATION_EXPIRED" : null),
		expiresAt: operation.expiresAt,
		failedAt: operation.failedAt ?? null,
		operation: "create" as const,
		operationId: operation.operationId,
		proposal: operation.proposal,
		result: operation.result,
		state: expired ? ("expired" as const) : operation.state,
	};
};
const presentReceipt = (
	operation: Doc<"mcp_expense_operations">
): ExpenseWriteReceipt =>
	expenseWriteReceiptSchema.parse(receiptData(operation));
const presentRecoverableReceipt = (operation: Doc<"mcp_expense_operations">) =>
	recoverExpenseReceipt(receiptData(operation));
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
		operation: "expense_create",
		operationId,
		outcome,
		source: "mcp",
		userId,
	});
};

/** The trusted HTTP facade mints operation entropy only AFTER this read-only validation. */
export const preflight = internalQuery({
	args: { ...credentials, input: expenseCreateInputValidator },
	handler: async (ctx, args) => {
		requireEnabled();
		const { user, connection } = await requireAccess(
			ctx,
			args,
			WRITE_SCOPE,
			"createRecords"
		);
		try {
			const input = parseExpenseInput(args.input);
			requireInlineTagWrite(connection, input);
			await assertCapacity(ctx, user._id);
			const now = Date.now();
			const { proposal } = await resolveExpenseCreate(ctx, user, input, now);
			assertExpenseProposalBudget(proposal, now);
			return { input, proposal };
		} catch (error) {
			return throwSafeFailure(error);
		}
	},
});
export const prepare = internalMutation({
	args: { ...operationArgs, input: expenseCreateInputValidator },
	handler: async (ctx, args) => {
		requireEnabled();
		const { user, connection } = await requireAccess(
			ctx,
			args,
			WRITE_SCOPE,
			"createRecords"
		);
		requireOperationId(args.operationId);
		const now = Date.now();
		let resolved: Awaited<ReturnType<typeof resolveExpenseCreate>>;
		let input: ReturnType<typeof parseExpenseInput>;
		try {
			input = parseExpenseInput(args.input);
			requireInlineTagWrite(connection, input);
			await assertCapacity(ctx, user._id);
			resolved = await resolveExpenseCreate(ctx, user, input, now);
			assertExpenseProposalBudget(resolved.proposal, now);
		} catch (error) {
			return throwSafeFailure(error);
		}
		if (
			await ctx.db
				.query("mcp_expense_operations")
				.withIndex("by_operationId", (q) =>
					q.eq("operationId", args.operationId)
				)
				.unique()
		) {
			return fail("INVALID_INPUT");
		}
		const id = await ctx.db.insert("mcp_expense_operations", {
			connectionId: connection._id,
			createdAt: now,
			expiresAt: now + OPERATION_RETENTION_MS,
			fingerprint: resolved.fingerprint,
			input,
			operationId: args.operationId,
			preparedCurrency: resolvePreferredCurrency(user.currency),
			profileFingerprint: expenseProfileFingerprint(user),
			proposal: resolved.proposal,
			result: null,
			state: "prepared",
			userId: user._id,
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
			throw new Error("Prepared expense operation was not found");
		}
		return presentReceipt(operation);
	},
	returns: expenseWriteReceiptValidator,
});

/** Focused create: shared legacy create uses unsafe float arithmetic and currency fallback.
 * No catch after the first entity write: any storage/runtime failure rolls everything back.
 */
const writeExpense = async (
	ctx: MutationCtx,
	userId: Id<"users">,
	resolved: Awaited<ReturnType<typeof resolveExpenseCreate>>,
	now: number
): Promise<NonNullable<Doc<"mcp_expense_operations">["result"]>> => {
	const { proposal, account, category, cycle, tags } = resolved;
	const createdTagIds = await createExpenseTags(
		ctx,
		userId,
		proposal.newTagNames,
		now
	);
	const tagIds = [...tags.map((tag) => tag._id), ...createdTagIds];
	const expenseId = await ctx.db.insert("expenses", {
		accountId: account?._id,
		amount: proposal.amount,
		categoryId: category?._id,
		createdAt: now,
		createdSource: "mcp",
		currencySnapshot: proposal.currency,
		cycleId: cycle?._id,
		date: proposal.date,
		lastModifiedSource: "mcp",
		normalizedSpentOn: normalizeSpentOnForSearch(proposal.note ?? undefined),
		revision: INITIAL_REVISION,
		spentOn: proposal.note ?? undefined,
		tagIds: tagIds.length ? tagIds : undefined,
		userId,
	});
	let ledgerTransactionId: Id<"account_transactions"> | null = null;
	if (account && proposal.balance) {
		await ctx.db.patch(account._id, {
			currentBalance: proposal.balance.after,
			lastModifiedSource: "mcp",
			revision: proposal.balance.resultingRevision,
			updatedAt: now,
		});
		ledgerTransactionId = await ctx.db.insert("account_transactions", {
			accountId: account._id,
			amount: proposal.balance.delta,
			balanceAfter: proposal.balance.after,
			createdAt: now,
			currencySnapshot: proposal.currency,
			date: proposal.date,
			expenseId,
			note: proposal.note ?? undefined,
			source: "mcp",
			type: "expense",
			userId,
		});
	}
	const expense = await ctx.db.get(expenseId);
	if (!expense) {
		throw new Error("Created expense was not found");
	}
	await recordExpenseCreation(ctx, { expense, now, source: "mcp", userId });
	return {
		...(createdTagIds.length ? { createdTagIds } : {}),
		expenseId,
		ledgerTransactionId,
		revision: INITIAL_REVISION,
		source: "mcp" as const,
	};
};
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
		if (operation.state !== "prepared") {
			return presentRecoverableReceipt(operation);
		}
		requirePermission(connection, "createRecords");
		requireInlineTagWrite(connection, operation.input);
		const now = Date.now();
		let resolved: Awaited<ReturnType<typeof resolveExpenseCreate>>;
		try {
			if (operation.expiresAt <= now) {
				rejectExpenseWrite("OPERATION_EXPIRED");
			}
			if (
				operation.preparedCurrency !== resolvePreferredCurrency(user.currency)
			) {
				rejectExpenseWrite("PREFERRED_CURRENCY_CHANGED");
			}
			if (expenseProfileFingerprint(user) !== operation.profileFingerprint) {
				rejectExpenseWrite("REVISION_CONFLICT");
			}
			// Legacy preparations may predate the terminal budget. Fail before entity effects.
			const storedProposal = expenseCreateProposalSchema.safeParse(
				operation.proposal
			);
			if (!storedProposal.success) {
				return rejectExpenseWrite("DATA_INTEGRITY_ERROR");
			}
			assertExpenseProposalBudget(storedProposal.data, operation.createdAt);
			// Freeze the local date at preparedAt, but recheck saved timezone and all other dependencies.
			resolved = await resolveExpenseCreate(
				ctx,
				user,
				parseExpenseInput(operation.input),
				operation.createdAt,
				operation.input.newTagNames?.length
					? (storedProposal.data.newTagNames ?? [])
					: undefined
			);
			assertExpenseProposalBudget(resolved.proposal, operation.createdAt);
			if (resolved.fingerprint !== operation.fingerprint) {
				rejectExpenseWrite("REVISION_CONFLICT");
			}
		} catch (error) {
			const failure = knownExpenseWriteFailure(error);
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
			return presentRecoverableReceipt({ ...operation, ...update });
		}
		const acknowledgments = args.acknowledgedWarnings ?? [];
		const activeCodes = resolved.proposal.warnings.map(
			(warning) => warning.code
		);
		if (
			acknowledgments.length !== activeCodes.length ||
			new Set(acknowledgments).size !== acknowledgments.length ||
			activeCodes.some((code) => !acknowledgments.includes(code))
		) {
			// Transient, not persisted: same ID can retry after the host shows the full proposal.
			return {
				...presentRecoverableReceipt(operation),
				errorCode: "WARNING_REVIEW_REQUIRED" as const,
			};
		}
		const result = await writeExpense(ctx, user._id, resolved, now);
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
		return presentRecoverableReceipt({ ...operation, ...success });
	},
	returns: expenseWriteStatusValidator,
});
export const receipt = internalQuery({
	args: operationArgs,
	handler: async (ctx, args) => {
		requireEnabled();
		const { user } = await requireAccess(ctx, args);
		requireOperationId(args.operationId);
		return presentRecoverableReceipt(
			await findOperation(ctx, user._id, args.operationId)
		);
	},
	returns: expenseWriteStatusValidator,
});
type ExpenseWriteApi = ApiFromModules<{
	expenseWrites: {
		preflight: typeof preflight;
		prepare: typeof prepare;
		commit: typeof commit;
		receipt: typeof receipt;
	};
}>["expenseWrites"];
export const expenseWriteRefs = {
	commit: makeFunctionReference<
		"mutation",
		FunctionArgs<ExpenseWriteApi["commit"]>,
		FunctionReturnType<ExpenseWriteApi["commit"]>
	>("mcp/expenseWrites:commit"),
	preflight: makeFunctionReference<
		"query",
		FunctionArgs<ExpenseWriteApi["preflight"]>,
		FunctionReturnType<ExpenseWriteApi["preflight"]>
	>("mcp/expenseWrites:preflight"),
	prepare: makeFunctionReference<
		"mutation",
		FunctionArgs<ExpenseWriteApi["prepare"]>,
		FunctionReturnType<ExpenseWriteApi["prepare"]>
	>("mcp/expenseWrites:prepare"),
	receipt: makeFunctionReference<
		"query",
		FunctionArgs<ExpenseWriteApi["receipt"]>,
		FunctionReturnType<ExpenseWriteApi["receipt"]>
	>("mcp/expenseWrites:receipt"),
};
