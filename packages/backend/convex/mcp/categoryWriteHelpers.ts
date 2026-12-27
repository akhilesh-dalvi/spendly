import { ConvexError } from "convex/values";
import type { Doc, Id, TableNames } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { verifyCurrency, verifyMoney } from "../domain/money";
import { getRevision } from "../domain/revisions";
import {
	type CategoryEntitySnapshot,
	type CategoryWriteCommand,
	type CategoryWriteErrorCode,
	type CategoryWriteProposal,
	categoryWriteCommandSchema,
	categoryWriteErrorCodeSchema,
	categoryWriteProposalSchema,
} from "./categoryWriteContracts";
import { resolveCategoryActual } from "./categoryWriteMoneyHelpers";
import { cycleDateSchema } from "./cycleContracts";

export const MAX_CATEGORY_TYPE_SCAN = 1000;
export type CategoryWriteContext = QueryCtx | MutationCtx;
export class CategoryWriteFailure extends Error {
	readonly code: CategoryWriteErrorCode;
	constructor(code: CategoryWriteErrorCode) {
		super(code);
		this.code = code;
	}
}
export const rejectCategoryWrite = (code: CategoryWriteErrorCode): never => {
	throw new CategoryWriteFailure(code);
};
export const knownCategoryWriteFailure = (
	error: unknown
): CategoryWriteFailure | null => {
	if (error instanceof CategoryWriteFailure) {
		return error;
	}
	if (!(error instanceof ConvexError)) {
		return null;
	}
	const data: unknown = error.data;
	const code =
		data && typeof data === "object" && "code" in data ? data.code : data;
	const parsed = categoryWriteErrorCodeSchema.safeParse(code);
	return parsed.success ? new CategoryWriteFailure(parsed.data) : null;
};
export const parseCategoryCommand = (input: unknown): CategoryWriteCommand => {
	const parsed = categoryWriteCommandSchema.safeParse(input);
	return parsed.success ? parsed.data : rejectCategoryWrite("INVALID_INPUT");
};
export const ownedCategoryDependency = async <T extends TableNames>(
	ctx: CategoryWriteContext,
	table: T,
	value: string,
	userId: Id<"users">
): Promise<Doc<T>> => {
	const id = ctx.db.normalizeId(table, value);
	const doc = id ? await ctx.db.get(id) : null;
	if (!(doc && "userId" in doc) || doc.userId !== userId) {
		return rejectCategoryWrite("RESOURCE_NOT_FOUND");
	}
	return doc;
};
export const validateCategoryCycle = (cycle: Doc<"expense_cycles">) => {
	if (
		!(
			cycleDateSchema.safeParse(cycle.startDate).success &&
			cycleDateSchema.safeParse(cycle.endDate).success
		) ||
		cycle.startDate >= cycle.endDate
	) {
		rejectCategoryWrite("DATA_INTEGRITY_ERROR");
	}
};
export const categoryReference = (doc: { _id: string; name: string }) => ({
	id: doc._id,
	name: doc.name,
});
export const categoryCycleReference = (doc: Doc<"expense_cycles">) => ({
	...categoryReference(doc),
	endDate: doc.endDate,
	startDate: doc.startDate,
});
export const normalizeCategoryName = (value: string) =>
	value.trim().toLowerCase();
const canonicalValue = (value: unknown): unknown => {
	if (Array.isArray(value)) {
		return value.map(canonicalValue);
	}
	if (value && typeof value === "object") {
		return Object.fromEntries(
			Object.entries(value)
				.sort(([left], [right]) => left.localeCompare(right))
				.map(([key, entry]) => [key, canonicalValue(entry)])
		);
	}
	return typeof value === "number" && !Number.isFinite(value)
		? String(value)
		: value;
};
/** Hash complete raw dependency snapshots, including ordinary web edits without revisions. */
export const categoryFingerprint = async (value: unknown): Promise<string> => {
	const bytes = new TextEncoder().encode(JSON.stringify(canonicalValue(value)));
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return Array.from(new Uint8Array(digest), (byte) =>
		byte.toString(16).padStart(2, "0")
	).join("");
};
export const categoryRevision = (value: number | undefined) => {
	const revision = getRevision(value);
	if (!Number.isSafeInteger(revision) || revision < 1) {
		return rejectCategoryWrite("DATA_INTEGRITY_ERROR");
	}
	return revision;
};
const nextCategoryRevision = (revision: number) => {
	if (revision === Number.MAX_SAFE_INTEGER) {
		return rejectCategoryWrite("RESOURCE_LIMIT_EXCEEDED");
	}
	return revision + 1;
};
type CategorySnapshot = Extract<CategoryEntitySnapshot, { kind: "category" }>;
type TypeSnapshot = Extract<CategoryEntitySnapshot, { kind: "type" }>;
type TypeCommand = Extract<
	CategoryWriteCommand,
	{ operation: "create_type" | "update_type" }
>;
type CategoryCommand = Exclude<CategoryWriteCommand, TypeCommand>;
type ProposalDetails = Omit<CategoryWriteProposal, "before" | "after">;
const categorySnapshot = (doc: Doc<"categories">): CategorySnapshot => ({
	categoryTypeId: doc.categoryTypeId ?? null,
	cycleId: doc.cycleId,
	icon: doc.icon ?? null,
	id: doc._id,
	isHidden: doc.isHidden ?? false,
	kind: "category",
	name: doc.name,
	order: doc.order,
	planCurrencySnapshot: doc.planCurrencySnapshot ?? null,
	plannedAmount: doc.plannedAmount ?? null,
	revision: categoryRevision(doc.revision),
});
const typeSnapshot = (doc: Doc<"category_types">): TypeSnapshot => ({
	color: doc.color ?? null,
	id: doc._id,
	kind: "type",
	name: doc.name,
	order: doc.order ?? null,
	revision: categoryRevision(doc.revision),
});
const defaultProposal = (
	operation: CategoryWriteCommand["operation"]
): Omit<CategoryWriteProposal, "before" | "after"> => ({
	actual: null,
	categoryType: null,
	changed: true,
	currencySource: "none",
	cycle: null,
	notice:
		"Hidden categories remain included in spending and plan totals. Type and category operations are independent transactions; cancellation or category failure does not undo a saved type.",
	operation,
});
const resolvePlan = (
	user: Doc<"users">,
	input: { plannedAmount?: number | null; currency?: string },
	before: Extract<CategoryEntitySnapshot, { kind: "category" }>,
	proposal: Omit<CategoryWriteProposal, "before" | "after">
) => {
	if (input.plannedAmount === undefined) {
		return {
			planCurrencySnapshot: before.planCurrencySnapshot,
			plannedAmount: before.plannedAmount,
		};
	}
	if (input.plannedAmount === null) {
		return { planCurrencySnapshot: null, plannedAmount: null };
	}
	// Same-value legacy intent is not permission to migrate/relabel its unit.
	if (
		before.plannedAmount === input.plannedAmount &&
		before.planCurrencySnapshot === null
	) {
		if (input.currency !== undefined) {
			return rejectCategoryWrite("MONEY_CURRENCY_UNKNOWN");
		}
		proposal.currencySource = "unchanged";
		return { planCurrencySnapshot: null, plannedAmount: before.plannedAmount };
	}
	if (before.plannedAmount === input.plannedAmount) {
		const currency = verifyCurrency(before.planCurrencySnapshot);
		if (input.currency !== undefined && input.currency !== currency) {
			return rejectCategoryWrite("MONEY_CURRENCY_MISMATCH");
		}
		verifyMoney({ amount: input.plannedAmount, currency });
		proposal.currencySource = "unchanged";
		return {
			planCurrencySnapshot: currency,
			plannedAmount: before.plannedAmount,
		};
	}
	const currency = verifyCurrency(input.currency ?? user.currency);
	if (
		before.plannedAmount !== null &&
		before.planCurrencySnapshot !== null &&
		verifyCurrency(before.planCurrencySnapshot) !== currency
	) {
		return rejectCategoryWrite("MONEY_CURRENCY_MISMATCH");
	}
	verifyMoney({ amount: input.plannedAmount, currency });
	proposal.currencySource =
		input.currency === undefined ? "user_default" : "explicit";
	return { planCurrencySnapshot: currency, plannedAmount: input.plannedAmount };
};
const boundedTypes = async (ctx: CategoryWriteContext, userId: Id<"users">) => {
	const types = await ctx.db
		.query("category_types")
		.withIndex("by_userId", (q) => q.eq("userId", userId))
		.take(MAX_CATEGORY_TYPE_SCAN + 1);
	if (types.length > MAX_CATEGORY_TYPE_SCAN) {
		return rejectCategoryWrite("RESOURCE_LIMIT_EXCEEDED");
	}
	return types;
};
const assertTypeNameUnique = (
	types: Doc<"category_types">[],
	name: string,
	except?: string
) => {
	if (
		types.some(
			(type) =>
				type._id !== except &&
				normalizeCategoryName(type.name) === normalizeCategoryName(name)
		)
	) {
		rejectCategoryWrite("INVALID_INPUT");
	}
};
const appendOrder = (order: number | undefined): number => {
	const next = (order ?? -1) + 1;
	if (!Number.isSafeInteger(next) || next < 0) {
		return rejectCategoryWrite("DATA_INTEGRITY_ERROR");
	}
	return next;
};
const resolveTypeEntities = async (
	ctx: CategoryWriteContext,
	user: Doc<"users">,
	input: TypeCommand,
	dependencies: unknown[]
) => {
	const types = await boundedTypes(ctx, user._id);
	const type =
		input.operation === "update_type"
			? await ownedCategoryDependency(
					ctx,
					"category_types",
					input.categoryTypeId,
					user._id
				)
			: null;
	const before = type ? typeSnapshot(type) : null;
	if (
		before &&
		input.operation === "update_type" &&
		before.revision !== input.expectedRevision
	) {
		return rejectCategoryWrite("REVISION_CONFLICT");
	}
	const resolvedName = input.name ?? type?.name ?? "";
	assertTypeNameUnique(types, resolvedName, type?._id);
	const last =
		input.operation === "create_type"
			? await ctx.db
					.query("category_types")
					.withIndex("by_userId_order", (q) => q.eq("userId", user._id))
					.order("desc")
					.first()
			: null;
	dependencies.push(types, type, last);
	const after: TypeSnapshot = {
		color: input.color === undefined ? (type?.color ?? null) : input.color,
		id: type?._id ?? null,
		kind: "type",
		name: resolvedName,
		order: type ? (type.order ?? null) : appendOrder(last?.order),
		revision: before?.revision ?? 1,
	};
	return { after, before };
};
const ownedOptionalType = async (
	ctx: CategoryWriteContext,
	userId: Id<"users">,
	id: string | null | undefined
) =>
	id ? await ownedCategoryDependency(ctx, "category_types", id, userId) : null;
const newCategorySnapshot = async (
	ctx: CategoryWriteContext,
	userId: Id<"users">,
	cycleId: Id<"expense_cycles">,
	dependencies: unknown[]
): Promise<CategorySnapshot> => {
	const last = await ctx.db
		.query("categories")
		.withIndex("by_cycleId_order", (q) => q.eq("cycleId", cycleId))
		.order("desc")
		.first();
	if (last && last.userId !== userId) {
		return rejectCategoryWrite("DATA_INTEGRITY_ERROR");
	}
	dependencies.push(last);
	return {
		categoryTypeId: null,
		cycleId,
		icon: null,
		id: null,
		isHidden: false,
		kind: "category",
		name: "",
		order: appendOrder(last?.order),
		planCurrencySnapshot: null,
		plannedAmount: null,
		revision: 1,
	};
};
const resolveCategoryBase = async (
	ctx: CategoryWriteContext,
	user: Doc<"users">,
	input: CategoryCommand,
	dependencies: unknown[]
) => {
	const category =
		input.operation === "create_category"
			? null
			: await ownedCategoryDependency(
					ctx,
					"categories",
					input.categoryId,
					user._id
				);
	const cycleId =
		input.operation === "create_category"
			? input.cycleId
			: (category?.cycleId ?? "");
	const cycle = await ownedCategoryDependency(
		ctx,
		"expense_cycles",
		cycleId,
		user._id
	);
	validateCategoryCycle(cycle);
	const existingType = await ownedOptionalType(
		ctx,
		user._id,
		category?.categoryTypeId
	);
	dependencies.push(category, cycle, existingType);
	const before = category ? categorySnapshot(category) : null;
	if (
		before &&
		input.operation !== "create_category" &&
		before.revision !== input.expectedRevision
	) {
		return rejectCategoryWrite("REVISION_CONFLICT");
	}
	const initial =
		before ??
		(await newCategorySnapshot(ctx, user._id, cycle._id, dependencies));
	return { before, cycle, initial };
};
const applyCategoryIntent = async (
	ctx: CategoryWriteContext,
	user: Doc<"users">,
	input: CategoryCommand,
	initial: CategorySnapshot,
	cycle: Doc<"expense_cycles">,
	proposal: ProposalDetails,
	dependencies: unknown[]
): Promise<CategorySnapshot> => {
	const after = { ...initial };
	if (
		input.operation === "create_category" ||
		input.operation === "update_category"
	) {
		after.name = input.name ?? initial.name;
		after.icon = input.icon === undefined ? initial.icon : input.icon;
		after.categoryTypeId =
			input.categoryTypeId === undefined
				? initial.categoryTypeId
				: input.categoryTypeId;
		Object.assign(after, resolvePlan(user, input, initial, proposal));
	} else if (input.operation === "set_category_hidden") {
		after.isHidden = input.isHidden;
	} else {
		const actual = await resolveCategoryActual(
			ctx,
			user,
			input,
			initial,
			cycle,
			dependencies
		);
		proposal.actual = actual;
		proposal.currencySource =
			input.currency === undefined ? "user_default" : "explicit";
		if (initial.plannedAmount !== null) {
			proposal.currencySource = "unchanged";
		}
		after.plannedAmount = actual.amount;
		after.planCurrencySnapshot = actual.currency;
	}
	return after;
};
const resolveCategoryEntities = async (
	ctx: CategoryWriteContext,
	user: Doc<"users">,
	input: CategoryCommand,
	proposal: ProposalDetails,
	dependencies: unknown[]
) => {
	const { before, initial, cycle } = await resolveCategoryBase(
		ctx,
		user,
		input,
		dependencies
	);
	proposal.cycle = categoryCycleReference(cycle);
	const after = await applyCategoryIntent(
		ctx,
		user,
		input,
		initial,
		cycle,
		proposal,
		dependencies
	);
	const type = await ownedOptionalType(ctx, user._id, after.categoryTypeId);
	dependencies.push(type);
	proposal.categoryType = type ? categoryReference(type) : null;
	return { after, before };
};
export const resolveCategoryWrite = async (
	ctx: CategoryWriteContext,
	user: Doc<"users">,
	input: CategoryWriteCommand
) => {
	const dependencies: unknown[] = [];
	const proposal = defaultProposal(input.operation);
	const { before, after } =
		input.operation === "create_type" || input.operation === "update_type"
			? await resolveTypeEntities(ctx, user, input, dependencies)
			: await resolveCategoryEntities(ctx, user, input, proposal, dependencies);
	proposal.changed =
		before === null || JSON.stringify(before) !== JSON.stringify(after);
	if (before && proposal.changed) {
		after.revision = nextCategoryRevision(before.revision);
	}
	const parsed = categoryWriteProposalSchema.safeParse({
		...proposal,
		after,
		before,
	});
	if (!parsed.success) {
		return rejectCategoryWrite("DATA_INTEGRITY_ERROR");
	}
	return {
		fingerprint: await categoryFingerprint(dependencies),
		proposal: parsed.data,
	};
};
