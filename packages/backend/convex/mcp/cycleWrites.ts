import {
	type ApiFromModules,
	type FunctionArgs,
	type FunctionReturnType,
	makeFunctionReference,
} from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import {
	internalMutation,
	internalQuery,
	type MutationCtx,
	type QueryCtx,
} from "../_generated/server";
import { resolvePreferredCurrency } from "../domain/currencies";
import { recordCycleCreation } from "../domain/cycleOperations";
import { getRevision, INITIAL_REVISION } from "../domain/revisions";
import { requireAccess } from "./access";
import { cycleWritesEnabled, WRITE_SCOPE } from "./config";
import { cycleDateSchema } from "./cycleContracts";
import {
	type CycleWriteCommand,
	type CycleWriteErrorCode,
	type CycleWriteReceipt,
	cycleWriteCommandSchema,
	cycleWriteOperationIdSchema,
	cycleWriteReceiptSchema,
	cycleWriteResultSchema,
} from "./cycleWriteContracts";
import {
	cycleWriteCommandValidator,
	cycleWriteReceiptValidator,
} from "./cycleWriteSchema";
import { fail } from "./errors";
import { OPERATION_RETENTION_MS } from "./foundation";
import { sha256 } from "./oauth";
import { requireCommandPermission } from "./permissions";

export const MAX_PENDING_CYCLE_OPERATIONS = 20;
export const MAX_CYCLE_WRITE_SCAN = 10_000;
export const MAX_CYCLE_CATEGORY_SCAN = 500;
const credentials = { resource: v.string(), tokenHash: v.string() };
const operationArgs = { ...credentials, operationId: v.string() };
type ReadContext = QueryCtx | MutationCtx;

/** Only this private error is converted into a durable failure, before entity writes.
 * Unexpected database/runtime exceptions must escape to roll back the whole mutation.
 */
class CycleWriteFailure extends Error {
	readonly code: CycleWriteErrorCode;
	constructor(code: CycleWriteErrorCode) {
		super(code);
		this.code = code;
	}
}
const reject = (code: CycleWriteErrorCode): never => {
	throw new CycleWriteFailure(code);
};
const throwSafeFailure = (error: unknown): never => {
	if (error instanceof CycleWriteFailure) {
		throw new ConvexError({ code: error.code, retryable: false });
	}
	throw error;
};
const requireEnabled = () => {
	if (!cycleWritesEnabled()) {
		fail("FEATURE_NOT_ENABLED");
	}
};
const requireOperationId = (value: string) => {
	if (!cycleWriteOperationIdSchema.safeParse(value).success) {
		fail("INVALID_INPUT");
	}
};
const parseCommand = (raw: CycleWriteCommand): CycleWriteCommand => {
	const parsed = cycleWriteCommandSchema.safeParse(raw);
	if (parsed.success) {
		return parsed.data;
	}
	if (
		raw.operation !== "rename" &&
		cycleDateSchema.safeParse(raw.startDate).success &&
		cycleDateSchema.safeParse(raw.endDate).success &&
		raw.startDate >= raw.endDate
	) {
		return reject("INVALID_DATE_RANGE");
	}
	return reject("INVALID_INPUT");
};
const cycleFingerprint = async (
	cycle: Doc<"expense_cycles"> | null
): Promise<string> =>
	await sha256(
		JSON.stringify(
			cycle === null
				? null
				: Object.fromEntries(
						Object.entries(cycle).sort(([left], [right]) =>
							left.localeCompare(right)
						)
					)
		)
	);

const validateStoredCycle = (cycle: Doc<"expense_cycles">) => {
	if (
		!(
			cycleDateSchema.safeParse(cycle.startDate).success &&
			cycleDateSchema.safeParse(cycle.endDate).success
		) ||
		cycle.startDate >= cycle.endDate ||
		!cycle.name.trim() ||
		!Number.isSafeInteger(getRevision(cycle.revision)) ||
		getRevision(cycle.revision) < INITIAL_REVISION
	) {
		return reject("DATA_INTEGRITY_ERROR");
	}
	if (cycle.name.length > 200) {
		return reject("RESOURCE_LIMIT_EXCEEDED");
	}
};
const ownedCycle = async (
	ctx: ReadContext,
	userId: Id<"users">,
	value: string
) => {
	const id = ctx.db.normalizeId("expense_cycles", value);
	const cycle = id ? await ctx.db.get(id) : null;
	if (!cycle || cycle.userId !== userId) {
		return reject("RESOURCE_NOT_FOUND");
	}
	validateStoredCycle(cycle);
	return cycle;
};

/** Bound the indexed predecessor range BEFORE filtering so corrupt stored ranges
 * cannot disappear behind an endDate filter. More than 10,000 predecessors blocks
 * create/date writes, not reads or renames. Never scan another user's cycles.
 */
const assertNoOverlap = async (
	ctx: ReadContext,
	userId: Id<"users">,
	startDate: string,
	endDate: string,
	excludeId?: Id<"expense_cycles">
) => {
	const candidates = await ctx.db
		.query("expense_cycles")
		.withIndex("by_userId_dates", (q) =>
			q.eq("userId", userId).lt("startDate", endDate)
		)
		.take(MAX_CYCLE_WRITE_SCAN + 1);
	if (candidates.length > MAX_CYCLE_WRITE_SCAN) {
		return reject("RESOURCE_LIMIT_EXCEEDED");
	}
	for (const cycle of candidates) {
		validateStoredCycle(cycle);
	}
	if (
		candidates.some(
			(cycle) => cycle._id !== excludeId && cycle.endDate > startDate
		)
	) {
		return reject("CYCLE_OVERLAP");
	}
};

/** No owner/visibility filters: inconsistent foreign or hidden category references
 * are still blockers. No expense reassignment, category mutation or money effects.
 */
const assertNoExpenses = async (
	ctx: ReadContext,
	cycle: Doc<"expense_cycles">
) => {
	if (
		await ctx.db
			.query("expenses")
			.withIndex("by_cycleId", (q) => q.eq("cycleId", cycle._id))
			.first()
	) {
		return reject("CYCLE_HAS_EXPENSES");
	}
	const categories = await ctx.db
		.query("categories")
		.withIndex("by_cycleId", (q) => q.eq("cycleId", cycle._id))
		.take(MAX_CYCLE_CATEGORY_SCAN + 1);
	if (categories.length > MAX_CYCLE_CATEGORY_SCAN) {
		return reject("RESOURCE_LIMIT_EXCEEDED");
	}
	for (const category of categories) {
		if (
			// biome-ignore lint/performance/noAwaitInLoops: Stop at the first linked expense rather than starting every indexed lookup.
			await ctx.db
				.query("expenses")
				.withIndex("by_categoryId", (q) => q.eq("categoryId", category._id))
				.first()
		) {
			return reject("CYCLE_HAS_EXPENSES");
		}
	}
	if (categories.some((category) => category.userId !== cycle.userId)) {
		return reject("DATA_INTEGRITY_ERROR");
	}
};
const validateLiveCommand = async (
	ctx: ReadContext,
	userId: Id<"users">,
	command: CycleWriteCommand
): Promise<Doc<"expense_cycles"> | null> => {
	if (command.operation === "create") {
		await assertNoOverlap(ctx, userId, command.startDate, command.endDate);
		return null;
	}
	const cycle = await ownedCycle(ctx, userId, command.cycleId);
	if (getRevision(cycle.revision) !== command.expectedRevision) {
		return reject("REVISION_CONFLICT");
	}
	if (command.operation === "change_dates") {
		await assertNoExpenses(ctx, cycle);
		await assertNoOverlap(
			ctx,
			userId,
			command.startDate,
			command.endDate,
			cycle._id
		);
	}
	const changes =
		command.operation === "rename"
			? cycle.name !== command.name
			: cycle.startDate !== command.startDate ||
				cycle.endDate !== command.endDate;
	if (changes && getRevision(cycle.revision) === Number.MAX_SAFE_INTEGER) {
		return reject("RESOURCE_LIMIT_EXCEEDED");
	}
	return cycle;
};
const assertCapacity = async (ctx: ReadContext, userId: Id<"users">) => {
	const pending = await ctx.db
		.query("mcp_cycle_operations")
		.withIndex("by_userId_state_expiresAt", (q) =>
			q.eq("userId", userId).eq("state", "prepared").gt("expiresAt", Date.now())
		)
		.take(MAX_PENDING_CYCLE_OPERATIONS);
	if (pending.length === MAX_PENDING_CYCLE_OPERATIONS) {
		return reject("RESOURCE_LIMIT_EXCEEDED");
	}
};
const findOperation = async (
	ctx: ReadContext,
	userId: Id<"users">,
	operationId: string
) => {
	const operation = await ctx.db
		.query("mcp_cycle_operations")
		.withIndex("by_operationId", (q) => q.eq("operationId", operationId))
		.unique();
	// A reconnect for the same verified user is allowed; connectionId is provenance,
	// never a way around requireAccess or a reason to strand a durable receipt.
	if (
		!operation ||
		operation.userId !== userId ||
		operation.expiresAt <= Date.now()
	) {
		return fail("RESOURCE_NOT_FOUND");
	}
	return operation;
};
const presentReceipt = (
	operation: Doc<"mcp_cycle_operations">
): CycleWriteReceipt => {
	const expired =
		operation.state === "prepared" && operation.expiresAt <= Date.now();
	return cycleWriteReceiptSchema.parse({
		committedAt: operation.committedAt ?? null,
		createdAt: operation.createdAt,
		cycleId:
			operation.result?.id ??
			(operation.command.operation === "create"
				? null
				: operation.command.cycleId),
		errorCode: operation.errorCode ?? (expired ? "OPERATION_EXPIRED" : null),
		expectedRevision: operation.expectedRevision,
		expiresAt: operation.expiresAt,
		failedAt: operation.failedAt ?? null,
		noOp: operation.noOp,
		operation: operation.command.operation,
		operationId: operation.operationId,
		result: operation.result,
		state: expired ? "expired" : operation.state,
	});
};
const audit = async (
	ctx: MutationCtx,
	userId: Id<"users">,
	connectionId: Id<"mcp_connections">,
	operationId: string,
	command: CycleWriteCommand,
	outcome: "prepared" | "committed" | "failed",
	now: number
) => {
	await ctx.db.insert("mcp_audit", {
		connectionId,
		createdAt: now,
		operation: `cycle_${command.operation}`,
		operationId,
		outcome,
		source: "mcp",
		userId,
	});
};

/** Validate permission/intention before the HTTP facade generates entropy. */
export const preflight = internalQuery({
	args: { ...credentials, command: cycleWriteCommandValidator },
	handler: async (ctx, args) => {
		requireEnabled();
		const { user, connection } = await requireAccess(ctx, args, WRITE_SCOPE);
		requireCommandPermission(connection, args.command.operation);
		try {
			const command = parseCommand(args.command);
			await assertCapacity(ctx, user._id);
			await validateLiveCommand(ctx, user._id, command);
			return { command };
		} catch (error) {
			return throwSafeFailure(error);
		}
	},
});
export const prepare = internalMutation({
	args: { ...operationArgs, command: cycleWriteCommandValidator },
	handler: async (ctx, args) => {
		requireEnabled();
		const { user, connection } = await requireAccess(ctx, args, WRITE_SCOPE);
		requireCommandPermission(connection, args.command.operation);
		requireOperationId(args.operationId);
		let command: CycleWriteCommand;
		let before: Doc<"expense_cycles"> | null;
		try {
			command = parseCommand(args.command);
			await assertCapacity(ctx, user._id);
			before = await validateLiveCommand(ctx, user._id, command);
		} catch (error) {
			return throwSafeFailure(error);
		}
		if (
			await ctx.db
				.query("mcp_cycle_operations")
				.withIndex("by_operationId", (q) =>
					q.eq("operationId", args.operationId)
				)
				.unique()
		) {
			return fail("INVALID_INPUT");
		}
		const now = Date.now();
		const id = await ctx.db.insert("mcp_cycle_operations", {
			beforeFingerprint: await cycleFingerprint(before),
			command,
			connectionId: connection._id,
			createdAt: now,
			expectedRevision:
				command.operation === "create" ? null : command.expectedRevision,
			expiresAt: now + OPERATION_RETENTION_MS,
			noOp: null,
			operationId: args.operationId,
			preparedCurrency: resolvePreferredCurrency(user.currency),
			result: null,
			state: "prepared",
			userId: user._id,
		});
		await audit(
			ctx,
			user._id,
			connection._id,
			args.operationId,
			command,
			"prepared",
			now
		);
		const operation = await ctx.db.get(id);
		if (!operation) {
			throw new Error("Prepared cycle operation was not found");
		}
		return presentReceipt(operation);
	},
	returns: cycleWriteReceiptValidator,
});
const writeEntity = async (
	ctx: MutationCtx,
	userId: Id<"users">,
	command: CycleWriteCommand,
	before: Doc<"expense_cycles"> | null,
	now: number
) => {
	if (command.operation === "create") {
		const id = await ctx.db.insert("expense_cycles", {
			createdAt: now,
			createdSource: "mcp",
			endDate: command.endDate,
			lastModifiedSource: "mcp",
			name: command.name,
			revision: INITIAL_REVISION,
			startDate: command.startDate,
			userId,
		});
		await recordCycleCreation(ctx, { cycleId: id, source: "mcp", userId });
		return {
			noOp: false,
			result: {
				endDate: command.endDate,
				id,
				name: command.name,
				revision: INITIAL_REVISION,
				source: "mcp" as const,
				startDate: command.startDate,
			},
		};
	}
	if (!before) {
		throw new Error("Validated cycle was not found");
	}
	const name = command.operation === "rename" ? command.name : before.name;
	const startDate =
		command.operation === "change_dates" ? command.startDate : before.startDate;
	const endDate =
		command.operation === "change_dates" ? command.endDate : before.endDate;
	const noOp =
		name === before.name &&
		startDate === before.startDate &&
		endDate === before.endDate;
	const revision = getRevision(before.revision) + (noOp ? 0 : 1);
	const source = noOp
		? (before.lastModifiedSource ?? before.createdSource ?? null)
		: "mcp";
	const result = { endDate, id: before._id, name, revision, source, startDate };
	// Validate the entire immutable result BEFORE patching the entity.
	cycleWriteResultSchema.parse(result);
	if (!noOp) {
		const fields =
			command.operation === "rename" ? { name } : { endDate, startDate };
		await ctx.db.patch(before._id, {
			...fields,
			lastModifiedSource: "mcp",
			revision,
		});
	}
	return { noOp, result };
};
export const commit = internalMutation({
	args: operationArgs,
	handler: async (ctx, args) => {
		requireEnabled();
		const { user, connection } = await requireAccess(ctx, args, WRITE_SCOPE);
		requireOperationId(args.operationId);
		const operation = await findOperation(ctx, user._id, args.operationId);
		if (operation.state === "prepared") {
			requireCommandPermission(connection, operation.command.operation);
		}
		if (operation.state !== "prepared") {
			return presentReceipt(operation);
		}
		const now = Date.now();
		let before: Doc<"expense_cycles"> | null;
		let command: CycleWriteCommand;
		try {
			if (operation.expiresAt <= now) {
				reject("OPERATION_EXPIRED");
			}
			if (
				operation.preparedCurrency !== resolvePreferredCurrency(user.currency)
			) {
				reject("PREFERRED_CURRENCY_CHANGED");
			}
			command = parseCommand(operation.command);
			before = await validateLiveCommand(ctx, user._id, command);
			// Ordinary web edits may not advance an MCP revision. Missing legacy
			// snapshots fail closed; terminal receipts remain independently recoverable.
			if (
				command.operation !== "create" &&
				operation.beforeFingerprint !== (await cycleFingerprint(before))
			) {
				reject("REVISION_CONFLICT");
			}
		} catch (error) {
			if (!(error instanceof CycleWriteFailure)) {
				throw error;
			}
			const failure = {
				errorCode: error.code,
				failedAt: now,
				state: "failed" as const,
			};
			await ctx.db.patch(operation._id, failure);
			await audit(
				ctx,
				user._id,
				connection._id,
				operation.operationId,
				operation.command,
				"failed",
				now
			);
			return presentReceipt({ ...operation, ...failure });
		}
		// No catch after the first entity write. Audit/receipt/storage exceptions roll back.
		const outcome = await writeEntity(ctx, user._id, command, before, now);
		const success = {
			committedAt: now,
			state: "committed" as const,
			...outcome,
		};
		await ctx.db.patch(operation._id, success);
		await audit(
			ctx,
			user._id,
			connection._id,
			operation.operationId,
			command,
			"committed",
			now
		);
		return presentReceipt({ ...operation, ...success });
	},
	returns: cycleWriteReceiptValidator,
});
export const receipt = internalQuery({
	args: operationArgs,
	handler: async (ctx, args) => {
		requireEnabled();
		const { user } = await requireAccess(ctx, args);
		requireOperationId(args.operationId);
		return presentReceipt(await findOperation(ctx, user._id, args.operationId));
	},
	returns: cycleWriteReceiptValidator,
});

type CycleWriteApi = ApiFromModules<{
	cycleWrites: {
		preflight: typeof preflight;
		prepare: typeof prepare;
		commit: typeof commit;
		receipt: typeof receipt;
	};
}>["cycleWrites"];
export const cycleWriteRefs = {
	commit: makeFunctionReference<
		"mutation",
		FunctionArgs<CycleWriteApi["commit"]>,
		FunctionReturnType<CycleWriteApi["commit"]>
	>("mcp/cycleWrites:commit"),
	preflight: makeFunctionReference<
		"query",
		FunctionArgs<CycleWriteApi["preflight"]>,
		FunctionReturnType<CycleWriteApi["preflight"]>
	>("mcp/cycleWrites:preflight"),
	prepare: makeFunctionReference<
		"mutation",
		FunctionArgs<CycleWriteApi["prepare"]>,
		FunctionReturnType<CycleWriteApi["prepare"]>
	>("mcp/cycleWrites:prepare"),
	receipt: makeFunctionReference<
		"query",
		FunctionArgs<CycleWriteApi["receipt"]>,
		FunctionReturnType<CycleWriteApi["receipt"]>
	>("mcp/cycleWrites:receipt"),
};
