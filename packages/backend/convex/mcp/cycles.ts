import {
	type ApiFromModules,
	type FunctionArgs,
	type FunctionReturnType,
	makeFunctionReference,
	type PaginationResult,
} from "convex/server";
import { v } from "convex/values";
import { z } from "zod";
import type { Doc, Id } from "../_generated/dataModel";
import { internalQuery, type QueryCtx } from "../_generated/server";
import { validateLocalDate } from "../domain/dates";
import { type McpCredential, requireAccess } from "./access";
import { categoryReadsEnabled, cycleReadsEnabled } from "./config";
import {
	adjacentCyclesSchema,
	type CycleMetadata,
	type CyclePlanState,
	cycleAdjacentSchema,
	cycleDetailSchema,
	cycleFindPageSchema,
	cycleMetadataSchema,
	cyclePageSchema,
	findCyclesSchema,
	getCycleSchema,
	type ListCyclesInput,
	listCyclesSchema,
} from "./cycleContracts";
import { resolveDate } from "./dates";
import { fail } from "./errors";

const MAX_RESULT_BYTES = 32_768;
const MAX_CURSOR_LENGTH = 8192;
const credentialArgs = { resource: v.string(), tokenHash: v.string() };
const dateArg = { date: v.optional(v.string()) };
const pageArgs = {
	...dateArg,
	cursor: v.optional(v.union(v.string(), v.null())),
	limit: v.optional(v.number()),
	sort: v.optional(v.union(v.literal("asc"), v.literal("desc"))),
	status: v.optional(
		v.union(v.literal("current"), v.literal("upcoming"), v.literal("history"))
	),
};
const encoder = new TextEncoder();
const CURSOR_ERROR = /cursor/iu;
const WHITESPACE = /\s+/u;
const cursorEnvelopeSchema = z.strictObject({
	payload: z.string().min(1).max(7000),
	signature: z.string().regex(/^[a-f0-9]{64}$/u),
});
const cursorPayloadSchema = z.strictObject({
	binding: z.string().max(2048),
	cursor: z.string().min(1).max(4096),
	version: z.literal(1),
});

const parseInput = <T>(schema: z.ZodType<T>, input: unknown): T => {
	const result = schema.safeParse(input);
	return result.success ? result.data : fail("INVALID_INPUT");
};
const boundedResult = <T>(schema: z.ZodType<T>, result: unknown): T => {
	const parsed = schema.safeParse(result);
	if (!parsed.success) {
		return fail("DATA_INTEGRITY_ERROR");
	}
	if (
		encoder.encode(JSON.stringify(parsed.data)).byteLength > MAX_RESULT_BYTES
	) {
		return fail("RESOURCE_LIMIT_EXCEEDED");
	}
	return parsed.data;
};

const dateContext = (date: string | undefined, user: Doc<"users">) => ({
	dateSource:
		date === undefined ? ("user_timezone" as const) : ("explicit" as const),
	referenceDate: resolveDate(date, user.timezone),
	timezone: user.timezone ?? null,
});
const presentCycle = (
	cycle: Doc<"expense_cycles">,
	referenceDate: string
): CycleMetadata => {
	try {
		validateLocalDate(cycle.startDate);
		validateLocalDate(cycle.endDate);
	} catch {
		return fail("DATA_INTEGRITY_ERROR");
	}
	if (cycle.startDate >= cycle.endDate || !cycle.name.trim()) {
		return fail("DATA_INTEGRITY_ERROR");
	}
	// Valid legacy names may exceed the public bound. Never silently truncate them.
	if (cycle.name.length > 200) {
		return fail("RESOURCE_LIMIT_EXCEEDED");
	}
	let status: CycleMetadata["status"] = "current";
	if (referenceDate < cycle.startDate) {
		status = "upcoming";
	} else if (referenceDate >= cycle.endDate) {
		status = "history";
	}
	return boundedResult(cycleMetadataSchema, {
		createdAt: cycle.createdAt,
		createdSource: cycle.createdSource ?? null,
		endDate: cycle.endDate,
		id: cycle._id,
		lastModifiedSource: cycle.lastModifiedSource ?? null,
		name: cycle.name,
		revision: cycle.revision ?? null,
		startDate: cycle.startDate,
		status,
	});
};
const ownedCycle = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	value: string
) => {
	const id = ctx.db.normalizeId("expense_cycles", value);
	const cycle = id ? await ctx.db.get(id) : null;
	if (!cycle || cycle.userId !== userId) {
		return fail("RESOURCE_NOT_FOUND");
	}
	return cycle;
};

/** Credential/user-bound MAC detects changed cursor envelopes. Refresh requires a new scan.
 * This is not authorization: a credential holder can derive their own hash. The query
 * always enforces the verified user's index range, even for a reconstructed envelope.
 * No credentials appear in the public binding; Convex's opaque cursor can encode IDs.
 */
const signCursor = async (
	payload: string,
	credential: McpCredential,
	userId: Id<"users">
) => {
	const key = await crypto.subtle.importKey(
		"raw",
		encoder.encode(credential.tokenHash),
		{ hash: "SHA-256", name: "HMAC" },
		false,
		["sign"]
	);
	const signature = await crypto.subtle.sign(
		"HMAC",
		key,
		encoder.encode(JSON.stringify([userId, credential.resource, payload]))
	);
	return Array.from(new Uint8Array(signature), (byte) =>
		byte.toString(16).padStart(2, "0")
	).join("");
};
const encodeCursor = async (
	cursor: string,
	binding: string,
	credential: McpCredential,
	userId: Id<"users">
) => {
	const parsed = cursorPayloadSchema.safeParse({ binding, cursor, version: 1 });
	if (!parsed.success) {
		return fail("RESOURCE_LIMIT_EXCEEDED");
	}
	const payload = JSON.stringify(parsed.data);
	const envelope = {
		payload,
		signature: await signCursor(payload, credential, userId),
	};
	const result = JSON.stringify(envelope);
	if (
		!cursorEnvelopeSchema.safeParse(envelope).success ||
		result.length > MAX_CURSOR_LENGTH
	) {
		return fail("RESOURCE_LIMIT_EXCEEDED");
	}
	return result;
};
const decodeCursor = async (
	cursor: string | null | undefined,
	binding: string,
	credential: McpCredential,
	userId: Id<"users">
): Promise<string | null> => {
	if (cursor === null || cursor === undefined) {
		return null;
	}
	let envelope: z.output<typeof cursorEnvelopeSchema>;
	let payload: z.output<typeof cursorPayloadSchema>;
	try {
		envelope = cursorEnvelopeSchema.parse(JSON.parse(cursor));
		payload = cursorPayloadSchema.parse(JSON.parse(envelope.payload));
	} catch {
		return fail("INVALID_INPUT");
	}
	if (
		payload.binding !== binding ||
		envelope.signature !==
			(await signCursor(envelope.payload, credential, userId))
	) {
		return fail("INVALID_INPUT");
	}
	return payload.cursor;
};

interface ScanInput {
	cursor?: string | null;
	limit: number;
	sort: "asc" | "desc";
	status?: CycleMetadata["status"];
}
const scanPage = async (
	ctx: QueryCtx,
	user: Doc<"users">,
	credential: McpCredential,
	input: ScanInput,
	referenceDate: string,
	binding: string,
	matches: (cycle: CycleMetadata) => boolean = () => true
) => {
	const cursor = await decodeCursor(
		input.cursor,
		binding,
		credential,
		user._id
	);
	let page: PaginationResult<Doc<"expense_cycles">>;
	try {
		// Index ties use endDate, then Convex's creation-time/ID order. No in-memory resort.
		// Scan <= result limit BEFORE filtering: no matches are dropped on continuation.
		page = await ctx.db
			.query("expense_cycles")
			.withIndex("by_userId_dates", (q) => q.eq("userId", user._id))
			.order(input.sort)
			.paginate({ cursor, numItems: input.limit });
	} catch (error) {
		if (
			cursor !== null &&
			error instanceof Error &&
			CURSOR_ERROR.test(error.message)
		) {
			return fail("INVALID_INPUT");
		}
		throw error;
	}
	const cycles: CycleMetadata[] = [];
	for (const stored of page.page) {
		// Validate scanned records even if a filter would otherwise hide corruption.
		const cycle = presentCycle(stored, referenceDate);
		if ((!input.status || cycle.status === input.status) && matches(cycle)) {
			cycles.push(cycle);
		}
	}
	return {
		complete: page.isDone,
		cycles,
		isDone: page.isDone,
		nextCursor: page.isDone
			? null
			: await encodeCursor(page.continueCursor, binding, credential, user._id),
		scanIncomplete: !page.isDone,
		scanned: page.page.length,
	};
};
const normalizeName = (name: string) => name.trim().toLowerCase();

/** Deterministic Levenshtein; 200 raw UTF-16 units can expand to 400 on lowercasing. */
const editDistance = (left: string, right: string): number => {
	let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
	for (let row = 1; row <= left.length; row += 1) {
		const current = [row];
		for (let col = 1; col <= right.length; col += 1) {
			current.push(
				Math.min(
					current[col - 1] + 1,
					previous[col] + 1,
					previous[col - 1] + (left[row - 1] === right[col - 1] ? 0 : 1)
				)
			);
		}
		previous = current;
	}
	return previous[right.length];
};
const matchesName = (
	name: string,
	query: string,
	mode: "exact" | "partial" | "fuzzy"
) => {
	const normalized = normalizeName(name);
	if (mode === "exact") {
		return normalized === query;
	}
	if (mode === "partial" || normalized.includes(query)) {
		return normalized.includes(query);
	}
	return (
		query.split(WHITESPACE).every((token) => normalized.includes(token)) ||
		editDistance(normalized, query) <=
			Math.min(3, Math.max(1, Math.floor(query.length / 4)))
	);
};
const selectionState = (
	count: number,
	complete: boolean,
	cursor: string | null | undefined,
	exact: boolean
) => {
	if (count > 1) {
		return { ambiguous: true, selection: "ambiguous" as const };
	}
	if (!complete || (cursor !== null && cursor !== undefined)) {
		return { ambiguous: null, selection: "unresolved" as const };
	}
	if (count === 0) {
		return { ambiguous: false, selection: "not_found" as const };
	}
	return {
		ambiguous: false,
		selection: exact ? ("resolved" as const) : ("unresolved" as const),
	};
};

const MAX_PLAN_CATEGORIES = 2000;

const classifyPlan = (
	categories: Doc<"categories">[],
	userId: Id<"users">
): CyclePlanState => {
	let state: CyclePlanState = "no_plan";
	for (const { userId: owner, plannedAmount } of categories) {
		if (owner !== userId) {
			return fail("DATA_INTEGRITY_ERROR");
		}
		if (plannedAmount !== undefined) {
			if (!Number.isFinite(plannedAmount) || plannedAmount < 0) {
				return fail("MONEY_AMOUNT_INVALID");
			}
			if (plannedAmount > 0) {
				state = "planned";
			} else if (state === "no_plan") {
				state = "planned_at_zero";
			}
		}
	}
	return state;
};

const filterCyclesByPlan = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	cycles: CycleMetadata[],
	plan: NonNullable<ListCyclesInput["plan"]>
) => {
	let remaining = MAX_PLAN_CATEGORIES;
	const matches: (CycleMetadata & { planState: CyclePlanState })[] = [];
	for (const cycle of cycles) {
		const cycleId = ctx.db.normalizeId("expense_cycles", cycle.id);
		if (!cycleId) {
			return fail("DATA_INTEGRITY_ERROR");
		}
		// biome-ignore lint/performance/noAwaitInLoops: Each read uses the page's remaining row budget plus a sentinel.
		const categories = await ctx.db
			.query("categories")
			.withIndex("by_cycleId", (q) => q.eq("cycleId", cycleId))
			.take(remaining + 1);
		if (categories.length > remaining) {
			return fail("RESOURCE_LIMIT_EXCEEDED");
		}
		remaining -= categories.length;
		const planState = classifyPlan(categories, userId);
		if ((planState !== "no_plan") === (plan === "with_plan")) {
			matches.push({ ...cycle, planState });
		}
	}
	return matches;
};

export const list = internalQuery({
	args: {
		...credentialArgs,
		...pageArgs,
		plan: v.optional(
			v.union(v.literal("with_plan"), v.literal("without_plan"))
		),
	},
	handler: async (ctx, args) => {
		if (!cycleReadsEnabled()) {
			return fail("FEATURE_NOT_ENABLED");
		}
		const { user } = await requireAccess(ctx, args);
		const { tokenHash: _tokenHash, resource: _resource, ...raw } = args;
		const input = parseInput(listCyclesSchema, raw);
		if (input.plan !== undefined && !categoryReadsEnabled()) {
			return fail("FEATURE_NOT_ENABLED");
		}
		const date = dateContext(input.date, user);
		const binding = JSON.stringify([
			"list",
			date.referenceDate,
			input.status ?? null,
			input.sort,
			...(input.plan === undefined ? [] : [input.plan]),
		]);
		const page = await scanPage(
			ctx,
			user,
			args,
			input,
			date.referenceDate,
			binding
		);
		return boundedResult(cyclePageSchema, {
			...date,
			...page,
			cycles:
				input.plan === undefined
					? page.cycles
					: await filterCyclesByPlan(ctx, user._id, page.cycles, input.plan),
		});
	},
});
export const get = internalQuery({
	args: { ...credentialArgs, ...dateArg, cycleId: v.string() },
	handler: async (ctx, args) => {
		if (!cycleReadsEnabled()) {
			return fail("FEATURE_NOT_ENABLED");
		}
		const { user } = await requireAccess(ctx, args);
		const { tokenHash: _tokenHash, resource: _resource, ...raw } = args;
		const input = parseInput(getCycleSchema, raw);
		const cycle = await ownedCycle(ctx, user._id, input.cycleId);
		const date = dateContext(input.date, user);
		return boundedResult(cycleDetailSchema, {
			...date,
			cycle: presentCycle(cycle, date.referenceDate),
		});
	},
});
export const find = internalQuery({
	args: {
		...credentialArgs,
		...pageArgs,
		containingDate: v.optional(v.string()),
		mode: v.optional(
			v.union(v.literal("exact"), v.literal("partial"), v.literal("fuzzy"))
		),
		query: v.optional(v.string()),
	},
	handler: async (ctx, args) => {
		if (!cycleReadsEnabled()) {
			return fail("FEATURE_NOT_ENABLED");
		}
		const { user } = await requireAccess(ctx, args);
		const { tokenHash: _tokenHash, resource: _resource, ...raw } = args;
		const input = parseInput(findCyclesSchema, raw);
		// An explicit containment date also serves as reference date unless overridden.
		const explicitContaining =
			input.containingDate === "today" ? undefined : input.containingDate;
		const date = dateContext(input.date ?? explicitContaining, user);
		const containingDate =
			input.containingDate === undefined
				? null
				: resolveDate(explicitContaining, user.timezone);
		const normalizedQuery =
			input.query === undefined ? null : normalizeName(input.query);
		const matchingMode =
			containingDate === null ? input.mode : ("containing_date" as const);
		const binding = JSON.stringify([
			"find",
			date.referenceDate,
			normalizedQuery,
			containingDate,
			matchingMode,
			input.status ?? null,
			input.sort,
		]);
		const page = await scanPage(
			ctx,
			user,
			args,
			input,
			date.referenceDate,
			binding,
			(cycle) =>
				containingDate === null
					? matchesName(cycle.name, normalizedQuery ?? "", input.mode)
					: cycle.startDate <= containingDate && containingDate < cycle.endDate
		);
		return boundedResult(cycleFindPageSchema, {
			...date,
			...page,
			containingDate,
			matchingMode,
			normalizedQuery,
			...selectionState(
				page.cycles.length,
				page.complete,
				input.cursor,
				input.mode === "exact"
			),
			requiresConfirmationBeforeWrite: input.mode !== "exact",
		});
	},
});
export const adjacent = internalQuery({
	args: {
		...credentialArgs,
		...dateArg,
		cycleId: v.string(),
		direction: v.union(v.literal("previous"), v.literal("next")),
	},
	handler: async (ctx, args) => {
		if (!cycleReadsEnabled()) {
			return fail("FEATURE_NOT_ENABLED");
		}
		const { user } = await requireAccess(ctx, args);
		const { tokenHash: _tokenHash, resource: _resource, ...raw } = args;
		const input = parseInput(adjacentCyclesSchema, raw);
		const storedAnchor = await ownedCycle(ctx, user._id, input.cycleId);
		const date = dateContext(input.date, user);
		const anchor = presentCycle(storedAnchor, date.referenceDate);
		// Equal starts are not temporally previous/next. Remaining ties follow the index.
		const cycle = await ctx.db
			.query("expense_cycles")
			.withIndex("by_userId_dates", (q) =>
				input.direction === "previous"
					? q.eq("userId", user._id).lt("startDate", anchor.startDate)
					: q.eq("userId", user._id).gt("startDate", anchor.startDate)
			)
			.order(input.direction === "previous" ? "desc" : "asc")
			.first();
		return boundedResult(cycleAdjacentSchema, {
			...date,
			anchor,
			comparison: "strict_start_date",
			cycle: cycle ? presentCycle(cycle, date.referenceDate) : null,
			direction: input.direction,
		});
	},
});

type CycleApi = ApiFromModules<{
	cycles: {
		list: typeof list;
		get: typeof get;
		find: typeof find;
		adjacent: typeof adjacent;
	};
}>["cycles"];
export const cycleRefs = {
	adjacent: makeFunctionReference<
		"query",
		FunctionArgs<CycleApi["adjacent"]>,
		FunctionReturnType<CycleApi["adjacent"]>
	>("mcp/cycles:adjacent"),
	find: makeFunctionReference<
		"query",
		FunctionArgs<CycleApi["find"]>,
		FunctionReturnType<CycleApi["find"]>
	>("mcp/cycles:find"),
	get: makeFunctionReference<
		"query",
		FunctionArgs<CycleApi["get"]>,
		FunctionReturnType<CycleApi["get"]>
	>("mcp/cycles:get"),
	list: makeFunctionReference<
		"query",
		FunctionArgs<CycleApi["list"]>,
		FunctionReturnType<CycleApi["list"]>
	>("mcp/cycles:list"),
};
