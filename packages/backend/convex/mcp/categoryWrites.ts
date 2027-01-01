import {
	type ApiFromModules,
	type FunctionArgs,
	type FunctionReturnType,
	makeFunctionReference,
} from "convex/server";
import { v } from "convex/values";
import type { Doc, Id, TableNames } from "../_generated/dataModel";
import {
	internalMutation,
	internalQuery,
	type MutationCtx,
} from "../_generated/server";
import { resolvePreferredCurrency } from "../domain/currencies";
import { requireAccess } from "./access";
import {
	assertCategoryProposalBudget,
	recoverCategoryReceipt,
} from "./categoryWriteBudgetHelpers";
import {
	type CategoryEntitySnapshot,
	categoryOperationIdSchema,
	categoryWriteProposalSchema,
	categoryWriteReceiptSchema,
} from "./categoryWriteContracts";
import {
	categoryFingerprint,
	resolveCategoryWrite,
} from "./categoryWriteHelpers";
import {
	type CategoryWriteContext,
	knownCategoryWriteFailure,
	parseCategoryCommand,
	rejectCategoryWrite,
} from "./categoryWriteReferences";
import {
	categoryWriteCommandValidator,
	categoryWriteProposalValidator,
	categoryWriteReceiptValidator,
	categoryWriteStatusValidator,
} from "./categoryWriteSchema";
import { categoryWritesEnabled, WRITE_SCOPE } from "./config";
import { financialProfile } from "./currencyWrite";
import { fail } from "./errors";
import { OPERATION_RETENTION_MS } from "./foundation";
import { requireCommandPermission } from "./permissions";

export const MAX_PENDING_CATEGORY_OPERATIONS = 20;
const credentials = { resource: v.string(), tokenHash: v.string() };
const operationArgs = { ...credentials, operationId: v.string() };
const requireEnabled = () => {
	if (!categoryWritesEnabled()) {
		fail("FEATURE_NOT_ENABLED");
	}
};
const requireOperationId = (id: string) => {
	if (!categoryOperationIdSchema.safeParse(id).success) {
		fail("INVALID_INPUT");
	}
};
const throwSafeFailure = (error: unknown): never => {
	const failure = knownCategoryWriteFailure(error);
	if (failure) {
		return fail(failure.code);
	}
	throw error;
};
const assertCapacity = async (
	ctx: CategoryWriteContext,
	userId: Id<"users">
) => {
	const pending = await ctx.db
		.query("mcp_category_operations")
		.withIndex("by_userId_state_expiresAt", (q) =>
			q.eq("userId", userId).eq("state", "prepared").gt("expiresAt", Date.now())
		)
		.take(MAX_PENDING_CATEGORY_OPERATIONS);
	if (pending.length === MAX_PENDING_CATEGORY_OPERATIONS) {
		rejectCategoryWrite("RESOURCE_LIMIT_EXCEEDED");
	}
};
const findOperation = async (
	ctx: CategoryWriteContext,
	userId: Id<"users">,
	operationId: string
) => {
	const operation = await ctx.db
		.query("mcp_category_operations")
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
type Operation = Doc<"mcp_category_operations">;
/** This stamp protects the prepared DB record as well as re-resolved entity dependencies. */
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
	categoryFingerprint({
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
		operation: "category_write",
		operationId,
		outcome,
		source: "mcp",
		userId,
	});
};
export const preflight = internalQuery({
	args: { ...credentials, input: categoryWriteCommandValidator },
	handler: async (ctx, args) => {
		requireEnabled();
		const { user, connection } = await requireAccess(ctx, args, WRITE_SCOPE);
		requireCommandPermission(connection, args.input.operation);
		try {
			const input = parseCategoryCommand(args.input);
			await assertCapacity(ctx, user._id);
			const { proposal } = await resolveCategoryWrite(ctx, user, input);
			assertCategoryProposalBudget(proposal, Date.now());
			return { input, proposal };
		} catch (error) {
			return throwSafeFailure(error);
		}
	},
	returns: v.object({
		input: categoryWriteCommandValidator,
		proposal: categoryWriteProposalValidator,
	}),
});
export const prepare = internalMutation({
	args: { ...operationArgs, input: categoryWriteCommandValidator },
	handler: async (ctx, args) => {
		requireEnabled();
		const { user, connection } = await requireAccess(ctx, args, WRITE_SCOPE);
		requireCommandPermission(connection, args.input.operation);
		requireOperationId(args.operationId);
		const now = Date.now();
		let input: ReturnType<typeof parseCategoryCommand>;
		let resolved: Awaited<ReturnType<typeof resolveCategoryWrite>>;
		try {
			input = parseCategoryCommand(args.input);
			await assertCapacity(ctx, user._id);
			resolved = await resolveCategoryWrite(ctx, user, input);
			assertCategoryProposalBudget(resolved.proposal, now);
		} catch (error) {
			return throwSafeFailure(error);
		}
		if (
			await ctx.db
				.query("mcp_category_operations")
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
			profileFingerprint: await categoryFingerprint(financialProfile(user)),
			proposal: resolved.proposal,
			userId: user._id,
		};
		const id = await ctx.db.insert("mcp_category_operations", {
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
			throw new Error("Prepared category operation was not found");
		}
		return categoryWriteReceiptSchema.parse(receiptData(operation));
	},
	returns: categoryWriteReceiptValidator,
});
const resolvedId = <T extends TableNames>(
	ctx: MutationCtx,
	table: T,
	value: string
): Id<T> => {
	const id = ctx.db.normalizeId(table, value);
	if (!id) {
		throw new Error("Resolved entity ID is invalid");
	}
	return id;
};
const writeCategory = async (
	ctx: MutationCtx,
	userId: Id<"users">,
	after: Extract<CategoryEntitySnapshot, { kind: "category" }>,
	now: number
): Promise<string> => {
	const values = {
		categoryTypeId:
			after.categoryTypeId === null
				? undefined
				: resolvedId(ctx, "category_types", after.categoryTypeId),
		cycleId: resolvedId(ctx, "expense_cycles", after.cycleId),
		icon: after.icon ?? undefined,
		isHidden: after.isHidden,
		lastModifiedSource: "mcp" as const,
		name: after.name,
		order: after.order,
		planCurrencySnapshot: after.planCurrencySnapshot ?? undefined,
		plannedAmount: after.plannedAmount ?? undefined,
		revision: after.revision,
		updatedAt: now,
	};
	if (after.id !== null) {
		const id = resolvedId(ctx, "categories", after.id);
		await ctx.db.patch(id, values);
		return id;
	}
	return await ctx.db.insert("categories", {
		...values,
		createdAt: now,
		createdSource: "mcp",
		userId,
	});
};
const writeType = async (
	ctx: MutationCtx,
	userId: Id<"users">,
	after: Extract<CategoryEntitySnapshot, { kind: "type" }>,
	now: number
): Promise<string> => {
	const values = {
		color: after.color ?? undefined,
		lastModifiedSource: "mcp" as const,
		name: after.name,
		order: after.order ?? undefined,
		revision: after.revision,
		updatedAt: now,
	};
	if (after.id !== null) {
		const id = resolvedId(ctx, "category_types", after.id);
		await ctx.db.patch(id, values);
		return id;
	}
	return await ctx.db.insert("category_types", {
		...values,
		createdAt: now,
		createdSource: "mcp",
		userId,
	});
};
/** No catch after the first entity effect: storage/audit/receipt exceptions roll back. */
const writeEntity = async (
	ctx: MutationCtx,
	userId: Id<"users">,
	resolved: Awaited<ReturnType<typeof resolveCategoryWrite>>,
	now: number
): Promise<NonNullable<Operation["result"]>> => {
	const { proposal } = resolved;
	const { after } = proposal;
	let entityId = after.id;
	if (proposal.changed) {
		entityId =
			after.kind === "category"
				? await writeCategory(ctx, userId, after, now)
				: await writeType(ctx, userId, after, now);
	}
	if (!entityId) {
		throw new Error("Resolved entity ID is missing");
	}
	return {
		actual: proposal.actual,
		changed: proposal.changed,
		entityId,
		entityKind: after.kind,
		revision: after.revision,
		source: "mcp",
	};
};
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
			return recoverCategoryReceipt(receiptData(operation));
		}
		const now = Date.now();
		let resolved: Awaited<ReturnType<typeof resolveCategoryWrite>>;
		try {
			if (operation.expiresAt <= now) {
				rejectCategoryWrite("OPERATION_EXPIRED");
			}
			if (
				operation.preparedCurrency !== resolvePreferredCurrency(user.currency)
			) {
				rejectCategoryWrite("PREFERRED_CURRENCY_CHANGED");
			}
			if (
				operation.result !== null ||
				operation.errorCode !== undefined ||
				operation.committedAt !== undefined ||
				operation.failedAt !== undefined
			) {
				rejectCategoryWrite("DATA_INTEGRITY_ERROR");
			}
			if (
				(await preparedStamp(operation)) !== operation.preparedFingerprint ||
				(await categoryFingerprint(financialProfile(user))) !==
					operation.profileFingerprint
			) {
				rejectCategoryWrite("REVISION_CONFLICT");
			}
			const stored = categoryWriteProposalSchema.safeParse(operation.proposal);
			if (!stored.success) {
				return rejectCategoryWrite("DATA_INTEGRITY_ERROR");
			}
			assertCategoryProposalBudget(stored.data, operation.createdAt);
			resolved = await resolveCategoryWrite(
				ctx,
				user,
				parseCategoryCommand(operation.input)
			);
			assertCategoryProposalBudget(resolved.proposal, operation.createdAt);
			if (
				resolved.fingerprint !== operation.fingerprint ||
				(await categoryFingerprint(resolved.proposal)) !==
					(await categoryFingerprint(stored.data))
			) {
				rejectCategoryWrite("REVISION_CONFLICT");
			}
		} catch (error) {
			const failure = knownCategoryWriteFailure(error);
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
			return recoverCategoryReceipt(receiptData({ ...operation, ...update }));
		}
		const result = await writeEntity(ctx, user._id, resolved, now);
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
		return recoverCategoryReceipt(receiptData({ ...operation, ...success }));
	},
	returns: categoryWriteStatusValidator,
});
export const receipt = internalQuery({
	args: operationArgs,
	handler: async (ctx, args) => {
		requireEnabled();
		const { user } = await requireAccess(ctx, args);
		requireOperationId(args.operationId);
		return recoverCategoryReceipt(
			receiptData(await findOperation(ctx, user._id, args.operationId))
		);
	},
	returns: categoryWriteStatusValidator,
});
type CategoryWriteApi = ApiFromModules<{
	categoryWrites: {
		preflight: typeof preflight;
		prepare: typeof prepare;
		commit: typeof commit;
		receipt: typeof receipt;
	};
}>["categoryWrites"];
export const categoryWriteRefs = {
	commit: makeFunctionReference<
		"mutation",
		FunctionArgs<CategoryWriteApi["commit"]>,
		FunctionReturnType<CategoryWriteApi["commit"]>
	>("mcp/categoryWrites:commit"),
	preflight: makeFunctionReference<
		"query",
		FunctionArgs<CategoryWriteApi["preflight"]>,
		FunctionReturnType<CategoryWriteApi["preflight"]>
	>("mcp/categoryWrites:preflight"),
	prepare: makeFunctionReference<
		"mutation",
		FunctionArgs<CategoryWriteApi["prepare"]>,
		FunctionReturnType<CategoryWriteApi["prepare"]>
	>("mcp/categoryWrites:prepare"),
	receipt: makeFunctionReference<
		"query",
		FunctionArgs<CategoryWriteApi["receipt"]>,
		FunctionReturnType<CategoryWriteApi["receipt"]>
	>("mcp/categoryWrites:receipt"),
};
