import { ConvexError } from "convex/values";
import type { Doc, Id, TableNames } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { verifyCurrency, verifyMoney } from "../domain/money";
import { getRevision } from "../domain/revisions";
import { categoryFingerprint } from "./categoryWriteHelpers";
import { cycleDateSchema } from "./cycleContracts";
import {
	type CycleCopyErrorCode,
	type CycleCopyProposal,
	cycleCopyErrorCodeSchema,
	cycleCopyProposalSchema,
	prepareCycleCopySchema,
	type ResolvedCycleCopyInput,
} from "./cycleCopyContracts";

export const MAX_CYCLE_COPY_CATEGORIES = 100;
export const MAX_CYCLE_COPY_SCAN = 10_000;
export const MAX_PENDING_CYCLE_COPIES = 20;
export type CycleCopyContext = QueryCtx | MutationCtx;
class CycleCopyFailure extends Error {
	readonly code: CycleCopyErrorCode;
	constructor(code: CycleCopyErrorCode) {
		super(code);
		this.code = code;
	}
}
export const rejectCycleCopy = (code: CycleCopyErrorCode): never => {
	throw new CycleCopyFailure(code);
};
export const knownCycleCopyFailure = (
	error: unknown
): CycleCopyFailure | null => {
	if (error instanceof CycleCopyFailure) {
		return error;
	}
	if (!(error instanceof ConvexError)) {
		return null;
	}
	const data: unknown = error.data;
	const code =
		data && typeof data === "object" && "code" in data ? data.code : data;
	const parsed = cycleCopyErrorCodeSchema.safeParse(code);
	return parsed.success ? new CycleCopyFailure(parsed.data) : null;
};
export const parseCycleCopyInput = (raw: unknown): ResolvedCycleCopyInput => {
	const parsed = prepareCycleCopySchema.safeParse(raw);
	return parsed.success ? parsed.data : rejectCycleCopy("INVALID_INPUT");
};
const owned = async <T extends TableNames>(
	ctx: CycleCopyContext,
	table: T,
	value: string,
	userId: Id<"users">
): Promise<Doc<T>> => {
	const id = ctx.db.normalizeId(table, value);
	const doc = id ? await ctx.db.get(id) : null;
	if (!(doc && "userId" in doc) || doc.userId !== userId) {
		return rejectCycleCopy("RESOURCE_NOT_FOUND");
	}
	return doc;
};
const validName = (name: string) => {
	if (!name.trim()) {
		rejectCycleCopy("DATA_INTEGRITY_ERROR");
	}
	if (name.length > 200) {
		rejectCycleCopy("RESOURCE_LIMIT_EXCEEDED");
	}
};
const validRevision = (value: number | undefined) => {
	const revision = getRevision(value);
	if (!Number.isSafeInteger(revision) || revision < 1) {
		rejectCycleCopy("DATA_INTEGRITY_ERROR");
	}
};
const validCycle = (cycle: Doc<"expense_cycles">) => {
	validName(cycle.name);
	validRevision(cycle.revision);
	if (
		!(
			cycleDateSchema.safeParse(cycle.startDate).success &&
			cycleDateSchema.safeParse(cycle.endDate).success
		) ||
		cycle.startDate >= cycle.endDate
	) {
		rejectCycleCopy("DATA_INTEGRITY_ERROR");
	}
};
const overlapDependencies = async (
	ctx: CycleCopyContext,
	userId: Id<"users">,
	input: ResolvedCycleCopyInput
) => {
	const cycles = await ctx.db
		.query("expense_cycles")
		.withIndex("by_userId_dates", (q) =>
			q.eq("userId", userId).lt("startDate", input.endDate)
		)
		.take(MAX_CYCLE_COPY_SCAN + 1);
	if (cycles.length > MAX_CYCLE_COPY_SCAN) {
		return rejectCycleCopy("RESOURCE_LIMIT_EXCEEDED");
	}
	for (const cycle of cycles) {
		validCycle(cycle);
	}
	if (cycles.some((cycle) => cycle.endDate > input.startDate)) {
		return rejectCycleCopy("CYCLE_OVERLAP");
	}
	return cycles;
};
export const assertCycleCopyCapacity = async (
	ctx: CycleCopyContext,
	userId: Id<"users">,
	except?: string
) => {
	const pending = await ctx.db
		.query("mcp_cycle_copy_operations")
		.withIndex("by_userId_state_expiresAt", (q) =>
			q.eq("userId", userId).eq("state", "prepared").gt("expiresAt", Date.now())
		)
		.take(MAX_PENDING_CYCLE_COPIES + 1);
	if (
		pending.filter((operation) => operation.operationId !== except).length >=
		MAX_PENDING_CYCLE_COPIES
	) {
		rejectCycleCopy("RESOURCE_LIMIT_EXCEEDED");
	}
};
const selectedCategories = async (
	ctx: CycleCopyContext,
	userId: Id<"users">,
	sourceCycle: Doc<"expense_cycles">,
	input: ResolvedCycleCopyInput
) => {
	if (input.selection.mode === "none") {
		return [];
	}
	if (input.selection.mode === "all") {
		const categories = await ctx.db
			.query("categories")
			.withIndex("by_cycleId", (q) => q.eq("cycleId", sourceCycle._id))
			.take(MAX_CYCLE_COPY_CATEGORIES + 1);
		if (categories.length > MAX_CYCLE_COPY_CATEGORIES) {
			return rejectCycleCopy("RESOURCE_LIMIT_EXCEEDED");
		}
		if (categories.some((category) => category.userId !== userId)) {
			return rejectCycleCopy("RESOURCE_NOT_FOUND");
		}
		return categories;
	}
	const categories: Doc<"categories">[] = [];
	for (const categoryId of input.selection.categoryIds) {
		// biome-ignore lint/performance/noAwaitInLoops: Resolve the explicitly ordered selection and stop on the first invalid category.
		const category = await owned(ctx, "categories", categoryId, userId);
		if (category.cycleId !== sourceCycle._id) {
			return rejectCycleCopy("CATEGORY_CYCLE_MISMATCH");
		}
		categories.push(category);
	}
	return categories;
};
const ownedType = async (
	ctx: CycleCopyContext,
	userId: Id<"users">,
	id: string | null | undefined
) => {
	if (!id) {
		return null;
	}
	const type = await owned(ctx, "category_types", id, userId);
	validName(type.name);
	validRevision(type.revision);
	return type;
};
type CopyOverride = ResolvedCycleCopyInput["overrides"][number];
const hasMoney = (
	categories: Doc<"categories">[],
	input: ResolvedCycleCopyInput
) =>
	(input.copyPlans &&
		categories.some((category) => category.plannedAmount !== undefined)) ||
	input.overrides.some(
		(item) => item.plannedAmount !== null && item.plannedAmount !== undefined
	);
const resolvePlan = (
	category: Doc<"categories">,
	override: CopyOverride | undefined,
	input: ResolvedCycleCopyInput,
	currency: ReturnType<typeof verifyCurrency> | null
) => {
	let plannedAmount: number | null = null;
	// Validate every requested source plan BEFORE applying even clear/replacement overrides.
	// A replacement is not permission to relabel or migrate unknown source money.
	if (input.copyPlans && category.plannedAmount !== undefined) {
		if (category.plannedAmount < 0) {
			return rejectCycleCopy("MONEY_AMOUNT_INVALID");
		}
		const source = verifyMoney({
			amount: category.plannedAmount,
			currency: category.planCurrencySnapshot,
		});
		if (source.currency !== currency) {
			return rejectCycleCopy("MONEY_CURRENCY_MISMATCH");
		}
		plannedAmount = source.amount;
	}
	if (override?.currency !== undefined && override.currency !== currency) {
		return rejectCycleCopy("MONEY_CURRENCY_MISMATCH");
	}
	if (override?.plannedAmount !== undefined) {
		({ plannedAmount } = override);
	}
	if (plannedAmount !== null) {
		verifyMoney({ amount: plannedAmount, currency });
	}
	return {
		planCurrencySnapshot: plannedAmount === null ? null : currency,
		plannedAmount,
	};
};
const resolveCopiedCategory = async (
	ctx: CycleCopyContext,
	user: Doc<"users">,
	category: Doc<"categories">,
	input: ResolvedCycleCopyInput,
	currency: ReturnType<typeof verifyCurrency> | null,
	dependencies: unknown[]
): Promise<CycleCopyProposal["categories"][number]> => {
	validName(category.name);
	validRevision(category.revision);
	if (!Number.isSafeInteger(category.order)) {
		return rejectCycleCopy("DATA_INTEGRITY_ERROR");
	}
	const override = input.overrides.find(
		(item) => item.sourceCategoryId === category._id
	);
	const originalType = await ownedType(ctx, user._id, category.categoryTypeId);
	const type =
		override?.typeId === undefined
			? originalType
			: await ownedType(ctx, user._id, override.typeId);
	dependencies.push(originalType, type);
	return {
		icon:
			override?.icon === undefined ? (category.icon ?? null) : override.icon,
		isHidden: override?.isHidden ?? category.isHidden ?? false,
		name: override?.name ?? category.name,
		order: override?.order ?? category.order,
		sourceCategoryId: category._id,
		type: type ? { id: type._id, name: type.name } : null,
		...resolvePlan(category, override, input, currency),
		revision: 1,
	};
};
export const resolveCycleCopy = async (
	ctx: CycleCopyContext,
	user: Doc<"users">,
	input: ResolvedCycleCopyInput
) => {
	const source = await owned(
		ctx,
		"expense_cycles",
		input.sourceCycleId,
		user._id
	);
	validCycle(source);
	const overlaps = await overlapDependencies(ctx, user._id, input);
	const categories = await selectedCategories(ctx, user._id, source, input);
	const ids = new Set(categories.map((category) => String(category._id)));
	if (input.overrides.some((item) => !ids.has(item.sourceCategoryId))) {
		return rejectCycleCopy("INVALID_INPUT");
	}
	const monetary = hasMoney(categories, input);
	if (!monetary && input.currency !== undefined) {
		return rejectCycleCopy("INVALID_INPUT");
	}
	const currency = monetary
		? verifyCurrency(input.currency ?? user.currency)
		: null;
	const dependencies: unknown[] = [
		source,
		categories,
		overlaps,
		{ profileCurrency: user.currency ?? null },
	];
	const copied: CycleCopyProposal["categories"] = [];
	for (const category of categories) {
		copied.push(
			// biome-ignore lint/performance/noAwaitInLoops: Validate each selected copy and record dependencies in order.
			await resolveCopiedCategory(
				ctx,
				user,
				category,
				input,
				currency,
				dependencies
			)
		);
	}
	const requestedCurrencySource =
		input.currency === undefined ? "user_default" : "explicit";
	const proposal = cycleCopyProposalSchema.safeParse({
		categories: copied,
		copyPlans: input.copyPlans,
		currency,
		currencySource: monetary ? requestedCurrencySource : "none",
		destination: {
			endDate: input.endDate,
			name: input.name,
			startDate: input.startDate,
		},
		notice:
			"Copies configuration only, never expenses or types. Hidden categories remain included in plans and spending totals. Broad write permission and host approval are not independent proof of human intent.",
		selectionMode: input.selection.mode,
		sourceCycle: {
			endDate: source.endDate,
			id: source._id,
			name: source.name,
			startDate: source.startDate,
		},
	});
	if (!proposal.success) {
		return rejectCycleCopy("DATA_INTEGRITY_ERROR");
	}
	return {
		fingerprint: await categoryFingerprint(dependencies),
		proposal: proposal.data,
	};
};
