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
import { recordCycleCreation } from "../domain/cycleOperations";
import { requireAccess } from "./access";
import { categoryFingerprint } from "./categoryWriteHelpers";
import { cycleCopyEnabled, WRITE_SCOPE } from "./config";
import {
	assertCycleCopyProposalBudget,
	recoverCycleCopyReceipt,
} from "./cycleCopyBudgetHelpers";
import {
	type CycleCopyProposal,
	cycleCopyOperationIdSchema,
	cycleCopyProposalSchema,
	cycleCopyReceiptSchema,
	cycleCopyResultSchema,
} from "./cycleCopyContracts";
import {
	assertCycleCopyCapacity,
	type CycleCopyContext,
	knownCycleCopyFailure,
	parseCycleCopyInput,
	rejectCycleCopy,
	resolveCycleCopy,
} from "./cycleCopyHelpers";
import {
	cycleCopyInputValidator,
	cycleCopyProposalValidator,
	cycleCopyReceiptValidator,
	cycleCopyStatusValidator,
} from "./cycleCopySchema";
import { fail } from "./errors";
import { OPERATION_RETENTION_MS } from "./foundation";
import { requirePermission } from "./permissions";

const credentials = { resource: v.string(), tokenHash: v.string() };
const operationArgs = { ...credentials, operationId: v.string() };
type Operation = Doc<"mcp_cycle_copy_operations">;
const requireEnabled = () => {
	if (!cycleCopyEnabled()) {
		fail("FEATURE_NOT_ENABLED");
	}
};
const requireOperationId = (value: string) => {
	if (!cycleCopyOperationIdSchema.safeParse(value).success) {
		fail("INVALID_INPUT");
	}
};
const throwSafeFailure = (error: unknown): never => {
	const failure = knownCycleCopyFailure(error);
	if (failure) {
		return fail(failure.code);
	}
	throw error;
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
	categoryFingerprint({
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
const findOperation = async (
	ctx: CycleCopyContext,
	userId: Id<"users">,
	operationId: string
) => {
	const operation = await ctx.db
		.query("mcp_cycle_copy_operations")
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
const receiptData = (operation: Operation) => {
	const expired =
		operation.state === "prepared" && operation.expiresAt <= Date.now();
	return {
		committedAt: operation.committedAt ?? null,
		createdAt: operation.createdAt,
		errorCode: operation.errorCode ?? (expired ? "OPERATION_EXPIRED" : null),
		expiresAt: operation.expiresAt,
		failedAt: operation.failedAt ?? null,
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
		operation: "cycle_copy",
		operationId,
		outcome,
		source: "mcp",
		userId,
	});
};
/** Revalidate all authority, bounded dependencies and terminal budget before facade entropy. */
export const preflight = internalQuery({
	args: { ...credentials, input: cycleCopyInputValidator },
	handler: async (ctx, args) => {
		requireEnabled();
		const { user } = await requireAccess(
			ctx,
			args,
			WRITE_SCOPE,
			"createRecords"
		);
		try {
			const input = parseCycleCopyInput(args.input);
			await assertCycleCopyCapacity(ctx, user._id);
			const { proposal } = await resolveCycleCopy(ctx, user, input);
			assertCycleCopyProposalBudget(proposal, Date.now());
			return { input, proposal };
		} catch (error) {
			return throwSafeFailure(error);
		}
	},
	returns: v.object({
		input: cycleCopyInputValidator,
		proposal: cycleCopyProposalValidator,
	}),
});
export const prepare = internalMutation({
	args: { ...operationArgs, input: cycleCopyInputValidator },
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
		let input: ReturnType<typeof parseCycleCopyInput>;
		let resolved: Awaited<ReturnType<typeof resolveCycleCopy>>;
		try {
			input = parseCycleCopyInput(args.input);
			await assertCycleCopyCapacity(ctx, user._id);
			resolved = await resolveCycleCopy(ctx, user, input);
			assertCycleCopyProposalBudget(resolved.proposal, now);
		} catch (error) {
			return throwSafeFailure(error);
		}
		if (
			await ctx.db
				.query("mcp_cycle_copy_operations")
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
		const id = await ctx.db.insert("mcp_cycle_copy_operations", {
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
			throw new Error("Prepared cycle copy was not found");
		}
		return cycleCopyReceiptSchema.parse(receiptData(operation));
	},
	returns: cycleCopyReceiptValidator,
});
const NEW_ENTITY_ID = /^[A-Za-z0-9_-]{1,64}$/u;
const assertNewId = (id: string) => {
	if (!NEW_ENTITY_ID.test(id)) {
		throw new Error("New entity ID exceeds admitted receipt budget");
	}
};
/** No catch after the first entity write: every insert, receipt and audit is atomic. */
const writeEntities = async (
	ctx: MutationCtx,
	userId: Id<"users">,
	proposal: CycleCopyProposal,
	now: number
) => {
	const cycleId = await ctx.db.insert("expense_cycles", {
		userId,
		...proposal.destination,
		createdAt: now,
		createdSource: "mcp",
		lastModifiedSource: "mcp",
		revision: 1,
	});
	assertNewId(cycleId);
	await recordCycleCreation(ctx, { cycleId, source: "mcp", userId });
	const categoryMappings: { sourceCategoryId: string; categoryId: string }[] =
		[];
	for (const category of proposal.categories) {
		const categoryTypeId = category.type
			? ctx.db.normalizeId("category_types", category.type.id)
			: undefined;
		if (categoryTypeId === null) {
			throw new Error("Validated category type ID is invalid");
		}
		// biome-ignore lint/performance/noAwaitInLoops: Insert copied categories in reviewed order inside the cycle transaction.
		const categoryId = await ctx.db.insert("categories", {
			categoryTypeId,
			createdAt: now,
			createdSource: "mcp",
			cycleId,
			icon: category.icon ?? undefined,
			isHidden: category.isHidden,
			lastModifiedSource: "mcp",
			name: category.name,
			order: category.order,
			planCurrencySnapshot: category.planCurrencySnapshot ?? undefined,
			plannedAmount: category.plannedAmount ?? undefined,
			revision: 1,
			updatedAt: now,
			userId,
		});
		assertNewId(categoryId);
		categoryMappings.push({
			categoryId,
			sourceCategoryId: category.sourceCategoryId,
		});
	}
	return cycleCopyResultSchema.parse({
		categoryMappings,
		copiedCount: categoryMappings.length,
		cycleId,
		revision: 1,
		source: "mcp",
	});
};
export const commit = internalMutation({
	args: operationArgs,
	handler: async (ctx, args) => {
		requireEnabled();
		const { user, connection } = await requireAccess(ctx, args, WRITE_SCOPE);
		requireOperationId(args.operationId);
		const operation = await findOperation(ctx, user._id, args.operationId);
		if (operation.state !== "prepared") {
			return recoverCycleCopyReceipt(receiptData(operation));
		}
		requirePermission(connection, "createRecords");
		const now = Date.now();
		let resolved: Awaited<ReturnType<typeof resolveCycleCopy>>;
		try {
			if (operation.expiresAt <= now) {
				rejectCycleCopy("OPERATION_EXPIRED");
			}
			if (
				operation.preparedCurrency !== resolvePreferredCurrency(user.currency)
			) {
				rejectCycleCopy("PREFERRED_CURRENCY_CHANGED");
			}
			if (
				operation.result !== null ||
				operation.errorCode !== undefined ||
				operation.committedAt !== undefined ||
				operation.failedAt !== undefined
			) {
				rejectCycleCopy("DATA_INTEGRITY_ERROR");
			}
			if ((await preparedStamp(operation)) !== operation.preparedFingerprint) {
				rejectCycleCopy("REVISION_CONFLICT");
			}
			const stored = cycleCopyProposalSchema.safeParse(operation.proposal);
			if (!stored.success) {
				return rejectCycleCopy("DATA_INTEGRITY_ERROR");
			}
			assertCycleCopyProposalBudget(stored.data, operation.createdAt);
			await assertCycleCopyCapacity(ctx, user._id, operation.operationId);
			resolved = await resolveCycleCopy(
				ctx,
				user,
				parseCycleCopyInput(operation.input)
			);
			assertCycleCopyProposalBudget(resolved.proposal, operation.createdAt);
			if (
				resolved.fingerprint !== operation.fingerprint ||
				(await categoryFingerprint(resolved.proposal)) !==
					(await categoryFingerprint(stored.data))
			) {
				rejectCycleCopy("REVISION_CONFLICT");
			}
		} catch (error) {
			const failure = knownCycleCopyFailure(error);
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
			return recoverCycleCopyReceipt(receiptData({ ...operation, ...update }));
		}
		const result = await writeEntities(ctx, user._id, resolved.proposal, now);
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
		return recoverCycleCopyReceipt(receiptData({ ...operation, ...success }));
	},
	returns: cycleCopyStatusValidator,
});
export const receipt = internalQuery({
	args: operationArgs,
	handler: async (ctx, args) => {
		requireEnabled();
		const { user } = await requireAccess(ctx, args);
		requireOperationId(args.operationId);
		return recoverCycleCopyReceipt(
			receiptData(await findOperation(ctx, user._id, args.operationId))
		);
	},
	returns: cycleCopyStatusValidator,
});
type CycleCopyApi = ApiFromModules<{
	cycleCopies: {
		preflight: typeof preflight;
		prepare: typeof prepare;
		commit: typeof commit;
		receipt: typeof receipt;
	};
}>["cycleCopies"];
export const cycleCopyRefs = {
	commit: makeFunctionReference<
		"mutation",
		FunctionArgs<CycleCopyApi["commit"]>,
		FunctionReturnType<CycleCopyApi["commit"]>
	>("mcp/cycleCopies:commit"),
	preflight: makeFunctionReference<
		"query",
		FunctionArgs<CycleCopyApi["preflight"]>,
		FunctionReturnType<CycleCopyApi["preflight"]>
	>("mcp/cycleCopies:preflight"),
	prepare: makeFunctionReference<
		"mutation",
		FunctionArgs<CycleCopyApi["prepare"]>,
		FunctionReturnType<CycleCopyApi["prepare"]>
	>("mcp/cycleCopies:prepare"),
	receipt: makeFunctionReference<
		"query",
		FunctionArgs<CycleCopyApi["receipt"]>,
		FunctionReturnType<CycleCopyApi["receipt"]>
	>("mcp/cycleCopies:receipt"),
};
