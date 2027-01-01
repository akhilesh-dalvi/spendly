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
import { requireMcpConfig, WRITE_SCOPE } from "./config";
import { matchingCyclesForDate, resolveDate, validateTimezone } from "./dates";
import { fail } from "./errors";
import { SENSITIVE_ACTIONS } from "./permissionContracts";
import { requirePermission, tokenPermissions } from "./permissions";

export const OPERATION_RETENTION_MS = 30 * 24 * 60 * 60_000;
const TIMEZONE_PREPARATION_MS = 10 * 60_000;
// expiresAt retains the receipt; createdAt independently bounds preparation.
const preparationExpired = (operation: {
	createdAt: number;
	expiresAt: number;
}) =>
	Math.min(
		operation.expiresAt,
		operation.createdAt + TIMEZONE_PREPARATION_MS
	) <= Date.now();
const OPERATION_ID = /^[A-Za-z0-9_-]{43}$/u;
const credentialArgs = { resource: v.string(), tokenHash: v.string() };
const receiptValidator = v.object({
	errorCode: v.union(v.string(), v.null()),
	expectedRevision: v.number(),
	expiresAt: v.number(),
	operation: v.literal("set_timezone"),
	operationId: v.string(),
	revision: v.union(v.number(), v.null()),
	state: v.union(
		v.literal("prepared"),
		v.literal("committed"),
		v.literal("failed"),
		v.literal("expired")
	),
	timezone: v.string(),
});

export const context = internalQuery({
	args: { ...credentialArgs, date: v.optional(v.string()) },
	handler: async (ctx, args) => {
		const { user, token, connection } = await requireAccess(ctx, args);
		const permissions = tokenPermissions(connection, token.scopes);
		const config = requireMcpConfig();
		const date =
			args.date !== undefined || user.timezone
				? resolveDate(args.date, user.timezone)
				: null;
		const cycleMatches = date
			? await matchingCyclesForDate(ctx, user._id, date)
			: [];
		const currentCycle = cycleMatches.length === 1 ? cycleMatches[0] : null;
		const account = user.defaultAccountId
			? await ctx.db.get(user.defaultAccountId)
			: null;
		const defaultAccountId =
			account?.userId === user._id && !account.isArchived ? account._id : null;
		const hasCycles = !!(await ctx.db
			.query("expense_cycles")
			.withIndex("by_userId", (q) => q.eq("userId", user._id))
			.first());
		const warnings: string[] = [];
		if (user.defaultAccountId && !defaultAccountId) {
			warnings.push("DEFAULT_ACCOUNT_UNAVAILABLE");
		}
		if (cycleMatches.length > 1) {
			warnings.push("CYCLE_AMBIGUOUS");
		}
		let dateSource = "unresolved";
		if (date !== null) {
			dateSource = args.date === undefined ? "user_timezone" : "explicit";
		}
		return {
			currency: resolvePreferredCurrency(user.currency),
			dateSource,
			effectiveDate: date,
			permissions: {
				...permissions,
				createAndEdit: permissions.createRecords && permissions.editRecords,
				highImpact: SENSITIVE_ACTIONS.some(
					({ key }) => permissions[key] !== "blocked"
				),
				read: true,
			},
			preferencesRevision: user.mcpPreferencesRevision ?? 1,
			resourceIds: {
				currentCycleId: currentCycle?._id ?? null,
				defaultAccountId,
			},
			setup: {
				accountStatus: user.accountsOnboardingStatus ?? "pending",
				hasCycles,
				webSetupUrl: `${config.webOrigin}/onboarding`,
			},
			timezone: user.timezone ?? null,
			timezoneRequiredForRelativeDates: !user.timezone,
			userId: user._id,
			warnings,
		};
	},
});

export const prepareTimezone = internalMutation({
	args: {
		...credentialArgs,
		expectedRevision: v.number(),
		operationId: v.string(),
		timezone: v.string(),
	},
	handler: async (ctx, args) => {
		const { user, connection } = await requireAccess(
			ctx,
			args,
			WRITE_SCOPE,
			"editRecords"
		);
		const timezone = validateTimezone(args.timezone);
		if (
			!(
				OPERATION_ID.test(args.operationId) &&
				Number.isSafeInteger(args.expectedRevision)
			) ||
			args.expectedRevision < 1
		) {
			return fail("INVALID_INPUT");
		}
		if ((user.mcpPreferencesRevision ?? 1) !== args.expectedRevision) {
			return fail("REVISION_CONFLICT");
		}
		if (
			await ctx.db
				.query("mcp_operations")
				.withIndex("by_operationId", (q) =>
					q.eq("operationId", args.operationId)
				)
				.unique()
		) {
			return fail("INVALID_INPUT");
		}
		const now = Date.now();
		await ctx.db.insert("mcp_operations", {
			connectionId: connection._id,
			createdAt: now,
			expectedRevision: args.expectedRevision,
			expiresAt: now + OPERATION_RETENTION_MS,
			operation: "set_timezone",
			operationId: args.operationId,
			state: "prepared",
			timezone,
			userId: user._id,
		});
		await ctx.db.insert("mcp_audit", {
			connectionId: connection._id,
			createdAt: now,
			operation: "set_timezone",
			operationId: args.operationId,
			outcome: "prepared",
			source: "mcp",
			userId: user._id,
		});
		return {
			errorCode: null,
			expectedRevision: args.expectedRevision,
			expiresAt: now + OPERATION_RETENTION_MS,
			operation: "set_timezone" as const,
			operationId: args.operationId,
			revision: null,
			state: "prepared" as const,
			timezone,
		};
	},
	returns: receiptValidator,
});

export const commit = internalMutation({
	args: { ...credentialArgs, operationId: v.string() },
	handler: async (ctx, args) => {
		const { user, connection } = await requireAccess(ctx, args, WRITE_SCOPE);
		const operation = await ctx.db
			.query("mcp_operations")
			.withIndex("by_operationId", (q) => q.eq("operationId", args.operationId))
			.unique();
		if (
			!operation ||
			operation.userId !== user._id ||
			operation.expiresAt <= Date.now()
		) {
			return fail("RESOURCE_NOT_FOUND");
		}
		if (operation.state !== "prepared") {
			return presentReceipt(operation);
		}
		requirePermission(connection, "editRecords");
		let errorCode: string | null = null;
		if (preparationExpired(operation)) {
			errorCode = "OPERATION_EXPIRED";
		} else if (
			(user.mcpPreferencesRevision ?? 1) !== operation.expectedRevision
		) {
			errorCode = "REVISION_CONFLICT";
		}
		if (errorCode) {
			await ctx.db.patch(operation._id, { errorCode, state: "failed" });
			await ctx.db.insert("mcp_audit", {
				connectionId: connection._id,
				createdAt: Date.now(),
				operation: operation.operation,
				operationId: operation.operationId,
				outcome: "failed",
				source: "mcp",
				userId: user._id,
			});
			return {
				...presentReceipt(operation),
				errorCode,
				state: "failed" as const,
			};
		}
		const revision = operation.expectedRevision + 1;
		await ctx.db.patch(user._id, {
			mcpPreferencesRevision: revision,
			timezone: operation.timezone,
		});
		await ctx.db.patch(operation._id, {
			committedAt: Date.now(),
			resultRevision: revision,
			state: "committed",
		});
		await ctx.db.insert("mcp_audit", {
			connectionId: connection._id,
			createdAt: Date.now(),
			operation: operation.operation,
			operationId: operation.operationId,
			outcome: "committed",
			source: "mcp",
			userId: user._id,
		});
		return {
			...presentReceipt(operation),
			revision,
			state: "committed" as const,
		};
	},
	returns: receiptValidator,
});

export const receipt = internalQuery({
	args: { ...credentialArgs, operationId: v.string() },
	handler: async (ctx, args) => {
		const { user } = await requireAccess(ctx, args);
		const operation = await ctx.db
			.query("mcp_operations")
			.withIndex("by_operationId", (q) => q.eq("operationId", args.operationId))
			.unique();
		if (
			!operation ||
			operation.userId !== user._id ||
			operation.expiresAt <= Date.now()
		) {
			return fail("RESOURCE_NOT_FOUND");
		}
		return presentReceipt(operation);
	},
	returns: receiptValidator,
});

const presentReceipt = (operation: {
	operationId: string;
	operation: "set_timezone";
	state: "prepared" | "committed" | "failed";
	timezone: string;
	expectedRevision: number;
	createdAt: number;
	resultRevision?: number;
	errorCode?: string;
	expiresAt: number;
}) => ({
	errorCode: operation.errorCode ?? null,
	expectedRevision: operation.expectedRevision,
	expiresAt: operation.expiresAt,
	operation: operation.operation,
	operationId: operation.operationId,
	revision: operation.resultRevision ?? null,
	state:
		operation.state === "prepared" && preparationExpired(operation)
			? ("expired" as const)
			: operation.state,
	timezone: operation.timezone,
});

type FoundationApi = ApiFromModules<{
	foundation: {
		context: typeof context;
		prepareTimezone: typeof prepareTimezone;
		commit: typeof commit;
		receipt: typeof receipt;
	};
}>["foundation"];
export const foundationRefs = {
	commit: makeFunctionReference<
		"mutation",
		FunctionArgs<FoundationApi["commit"]>,
		FunctionReturnType<FoundationApi["commit"]>
	>("mcp/foundation:commit"),
	context: makeFunctionReference<
		"query",
		FunctionArgs<FoundationApi["context"]>,
		FunctionReturnType<FoundationApi["context"]>
	>("mcp/foundation:context"),
	prepareTimezone: makeFunctionReference<
		"mutation",
		FunctionArgs<FoundationApi["prepareTimezone"]>,
		FunctionReturnType<FoundationApi["prepareTimezone"]>
	>("mcp/foundation:prepareTimezone"),
	receipt: makeFunctionReference<
		"query",
		FunctionArgs<FoundationApi["receipt"]>,
		FunctionReturnType<FoundationApi["receipt"]>
	>("mcp/foundation:receipt"),
};
