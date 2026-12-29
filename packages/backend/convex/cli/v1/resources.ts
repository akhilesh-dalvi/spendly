import { ConvexError, getDocumentSize, type Infer, v } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import { mutation, type QueryCtx, query } from "../../_generated/server";
import { resolveCliActionSource } from "../../domain/actionSource";
import { validateLocalDate } from "../../domain/dates";
import {
	DELETION_CONFIRMATION_LIFETIME_MS,
	executeIdempotentMutation,
	fingerprintRequest,
} from "../../domain/idempotency";
import { nextRevision } from "../../domain/revisions";
import {
	insertOwnedTag,
	listCliTags,
	planStandaloneTag,
	planTagRename,
} from "../../domain/tagOperations";
import {
	findCycleForDate,
	getCurrentUser,
	getVerifiedCurrencySnapshot,
	validateCategoryOwnership,
	validateCycleOwnership,
} from "../../helpers";
import { forEachSequential } from "../../lib/async";
import { withCliErrors } from "./errors";
import {
	assertExpectedPreferredCurrency,
	getEffectivePreferredCurrency,
} from "./financialCurrency";
import {
	categorySummaryValidator,
	cycleSummaryValidator,
	tagSummaryValidator,
} from "./validators";

const MAXIMUM_CYCLES = 1000;
const MAXIMUM_CATEGORIES = 1000;
const MAXIMUM_CATEGORY_TYPES = 1000;
const MAXIMUM_CATEGORY_TYPE_USAGE_ROWS = 10_000;
const MAXIMUM_CATEGORY_TYPE_USAGE_BYTES = 4_000_000;
const MAXIMUM_SUMMARY_EXPENSES = 10_000;
const MAXIMUM_TAG_USAGE_ROWS = 10_000;
const MAXIMUM_TAG_USAGE_BYTES = 4_000_000;

const toIsoTimestamp = (timestamp: number): string =>
	new Date(timestamp).toISOString();

const presentCycle = (cycle: Doc<"expense_cycles">) => ({
	createdAt: toIsoTimestamp(cycle.createdAt),
	endDateExclusive: cycle.endDate,
	id: cycle._id,
	name: cycle.name,
	startDate: cycle.startDate,
});

export const listCycles = query({
	args: {},
	handler: async (ctx) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const cycles = await ctx.db
				.query("expense_cycles")
				.withIndex("by_userId_dates", (queryBuilder) =>
					queryBuilder.eq("userId", user._id)
				)
				.order("desc")
				.take(MAXIMUM_CYCLES + 1);
			if (cycles.length > MAXIMUM_CYCLES) {
				throw new ConvexError("RESOURCE_LIMIT_EXCEEDED");
			}
			return cycles.map(presentCycle);
		}),
	returns: v.array(cycleSummaryValidator),
});

export const getCurrentCycle = query({
	args: { date: v.string() },
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const cycle = await findCycleForDate(
				ctx,
				user._id,
				validateLocalDate(args.date)
			);
			return cycle ? presentCycle(cycle) : null;
		}),
	returns: v.union(cycleSummaryValidator, v.null()),
});

const presentCategoryType = (type: Doc<"category_types"> | null | undefined) =>
	type ? { color: type.color ?? null, id: type._id, name: type.name } : null;

export const listCategoryTypes = query({
	args: {},
	handler: async (ctx) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const types = await ctx.db
				.query("category_types")
				.withIndex("by_userId", (q) => q.eq("userId", user._id))
				.take(MAXIMUM_CATEGORY_TYPES + 1);
			if (types.length > MAXIMUM_CATEGORY_TYPES) {
				throw new ConvexError("CATEGORY_TYPE_USAGE_LIMIT");
			}
			if (types.length === 0) {
				return [];
			}

			// Count category records, including hidden ones, in one snapshot.
			const scan = await ctx.db
				.query("categories")
				.withIndex("by_userId", (q) => q.eq("userId", user._id))
				.paginate({
					cursor: null,
					maximumBytesRead: MAXIMUM_CATEGORY_TYPE_USAGE_BYTES,
					numItems: MAXIMUM_CATEGORY_TYPE_USAGE_ROWS + 1,
				});
			if (
				!scan.isDone ||
				scan.pageStatus === "SplitRequired" ||
				scan.page.length > MAXIMUM_CATEGORY_TYPE_USAGE_ROWS
			) {
				throw new ConvexError("CATEGORY_TYPE_USAGE_LIMIT");
			}

			const counts = new Map<Id<"category_types">, number>();
			for (const { categoryTypeId } of scan.page) {
				if (categoryTypeId !== undefined) {
					counts.set(categoryTypeId, (counts.get(categoryTypeId) ?? 0) + 1);
				}
			}
			return types
				.sort(
					(left, right) =>
						left.name.localeCompare(right.name, "en") ||
						left._id.localeCompare(right._id, "en")
				)
				.map((type) => ({
					color: type.color ?? null,
					id: type._id,
					name: type.name,
					usageCount: counts.get(type._id) ?? 0,
				}));
		}),
	returns: v.array(
		v.object({
			color: v.union(v.string(), v.null()),
			id: v.id("category_types"),
			name: v.string(),
			usageCount: v.number(),
		})
	),
});

const presentCategory = (
	category: Omit<Doc<"categories">, "_creationTime">,
	type: Doc<"category_types"> | null | undefined
) => ({
	categoryType: presentCategoryType(type),
	createdAt: toIsoTimestamp(category.createdAt),
	cycleId: category.cycleId,
	icon: category.icon ?? null,
	id: category._id,
	isHidden: category.isHidden ?? false,
	name: category.name,
	order: category.order,
	plannedAmount: category.plannedAmount ?? null,
	...(category.planCurrencySnapshot === undefined
		? {}
		: { planCurrencySnapshot: category.planCurrencySnapshot }),
});

export const listCategories = query({
	args: { cycleId: v.id("expense_cycles") },
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			await validateCycleOwnership(ctx, args.cycleId, user._id);
			const [categories, categoryTypes] = await Promise.all([
				ctx.db
					.query("categories")
					.withIndex("by_cycleId", (queryBuilder) =>
						queryBuilder.eq("cycleId", args.cycleId)
					)
					.take(MAXIMUM_CATEGORIES + 1),
				ctx.db
					.query("category_types")
					.withIndex("by_userId", (queryBuilder) =>
						queryBuilder.eq("userId", user._id)
					)
					.take(MAXIMUM_CATEGORY_TYPES + 1),
			]);
			if (
				categories.length > MAXIMUM_CATEGORIES ||
				categoryTypes.length > MAXIMUM_CATEGORY_TYPES
			) {
				throw new ConvexError("RESOURCE_LIMIT_EXCEEDED");
			}
			const categoryTypesById = new Map(
				categoryTypes.map((categoryType) => [categoryType._id, categoryType])
			);
			return categories
				.sort((left, right) => left.order - right.order)
				.map((category) => {
					const categoryType = category.categoryTypeId
						? categoryTypesById.get(category.categoryTypeId)
						: undefined;
					return presentCategory(category, categoryType);
				});
		}),
	returns: v.array(categorySummaryValidator),
});

const categoryCreateInput = v.object({
	categoryTypeId: v.optional(v.string()),
	cycleId: v.string(),
	icon: v.optional(v.string()),
	name: v.string(),
	plannedAmount: v.optional(v.number()),
});

const categoryCreatePreviewValidator = v.object({
	categoryType: categorySummaryValidator.fields.categoryType,
	cycleId: categorySummaryValidator.fields.cycleId,
	cycleName: v.string(),
	icon: categorySummaryValidator.fields.icon,
	name: categorySummaryValidator.fields.name,
	plannedAmount: categorySummaryValidator.fields.plannedAmount,
	preferredCurrency: v.optional(v.string()),
});

const unsafeTerminalText = /[\p{Cc}\p{Zl}\p{Zp}]/u;

const categoryText = (value: string, maxLength: number): string => {
	const trimmed = value.trim();
	if (
		!trimmed ||
		trimmed.length > maxLength ||
		unsafeTerminalText.test(value)
	) {
		throw new ConvexError("INVALID_INPUT");
	}
	return trimmed;
};

const categoryTypeCreateInput = v.object({
	color: v.optional(v.string()),
	name: v.string(),
});
const categoryTypePreviewValidator = v.object({
	color: v.string(),
	name: v.string(),
});
const hexColor = /^#[\da-f]{6}$/iu;

const prepareCategoryTypeCreate = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	input: Infer<typeof categoryTypeCreateInput>
) => {
	const name = categoryText(input.name, 100);
	const color = input.color ?? "#3b82f6";
	if (color.length !== 7 || !hexColor.test(color)) {
		throw new ConvexError("INVALID_INPUT");
	}
	const types = await ctx.db
		.query("category_types")
		.withIndex("by_userId_order", (q) => q.eq("userId", userId))
		.order("desc")
		.take(MAXIMUM_CATEGORY_TYPES);
	if (types.some((type) => type.name === name)) {
		throw new ConvexError("CATEGORY_TYPE_NAME_CONFLICT");
	}
	if (types.length >= MAXIMUM_CATEGORY_TYPES) {
		throw new ConvexError("CATEGORY_TYPE_LIMIT_REACHED");
	}
	const previousOrder = types[0]?.order ?? -1;
	const order = previousOrder + 1;
	if (!Number.isFinite(order) || order <= previousOrder) {
		throw new ConvexError("INVALID_INPUT");
	}
	return { color, name, order };
};

export const previewCategoryTypeCreate = query({
	args: categoryTypeCreateInput.fields,
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const { color, name } = await prepareCategoryTypeCreate(
				ctx,
				user._id,
				args
			);
			return { color, name };
		}),
	returns: categoryTypePreviewValidator,
});

export const createCategoryType = mutation({
	args: {
		...categoryTypeCreateInput.fields,
		agent: v.optional(v.boolean()),
		idempotencyKey: v.string(),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const { idempotencyKey, ...input } = args;
			return await executeIdempotentMutation(ctx, {
				execute: async () => {
					const prepared = await prepareCategoryTypeCreate(
						ctx,
						user._id,
						input
					);
					const id = await ctx.db.insert("category_types", {
						...prepared,
						createdAt: Date.now(),
						userId: user._id,
					});
					return { color: prepared.color, id, name: prepared.name };
				},
				key: idempotencyKey,
				operation: "categoryTypes.create",
				request: input,
				userId: user._id,
			});
		}),
	returns: v.object({
		...categoryTypePreviewValidator.fields,
		id: v.id("category_types"),
	}),
});

const validateCategoryPlan = (plannedAmount: number): void => {
	const cents = Math.round(plannedAmount * 100);
	// Beyond this bound, adjacent decimal-cent amounts can map to the same float.
	if (
		!Number.isSafeInteger(cents) ||
		plannedAmount < 0 ||
		plannedAmount >= 2 ** 46 ||
		cents / 100 !== plannedAmount
	) {
		throw new ConvexError("INVALID_INPUT");
	}
};

const getOwnedCategoryType = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	id: string
) => {
	const typeId = ctx.db.normalizeId("category_types", id);
	const type = typeId ? await ctx.db.get(typeId) : null;
	if (type?.userId !== userId) {
		throw new ConvexError("NOT_FOUND");
	}
	return type;
};

const categoryTypeEditInput = v.object({
	categoryTypeId: v.string(),
	color: v.optional(v.string()),
	name: v.optional(v.string()),
});
const categoryTypeEditView = v.object({
	color: v.union(v.string(), v.null()),
	id: v.id("category_types"),
	name: v.string(),
});

const MAX_CATEGORY_TYPE_DELETE_LINKS = 500;
const MAX_CATEGORY_TYPE_DELETE_BYTES = 1024 * 1024;
const linkedCategoryView = v.object({
	cycleId: v.id("expense_cycles"),
	id: v.id("categories"),
	isHidden: v.boolean(),
	name: v.string(),
});

const prepareCategoryTypeDelete = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	categoryTypeId: string
) => {
	const type = await getOwnedCategoryType(ctx, userId, categoryTypeId);
	const categoryType = {
		color: type.color ?? null,
		id: type._id,
		name: type.name,
	};
	const categories: Infer<typeof linkedCategoryView>[] = [];
	let bytes = 0;
	// Read at most one extra row; refuse oversized previews and commits alike.
	for await (const category of ctx.db
		.query("categories")
		.withIndex("by_categoryTypeId", (q) => q.eq("categoryTypeId", type._id))) {
		if (category.userId !== userId) {
			throw new ConvexError("NOT_FOUND");
		}
		bytes += getDocumentSize(category);
		if (
			categories.length >= MAX_CATEGORY_TYPE_DELETE_LINKS ||
			bytes > MAX_CATEGORY_TYPE_DELETE_BYTES
		) {
			throw new ConvexError("CATEGORY_TYPE_DELETE_LIMIT");
		}
		categories.push({
			cycleId: category.cycleId,
			id: category._id,
			isHidden: category.isHidden ?? false,
			name: category.name,
		});
	}
	categories.sort((left, right) => left.id.localeCompare(right.id, "en"));
	// Bind approval to the exact reviewed categories, not to unrelated plan edits.
	const snapshot = await fingerprintRequest({ categories, categoryType });
	return { categories, categoryType, snapshot };
};

export const previewCategoryTypeDelete = mutation({
	args: {
		categoryTypeId: v.string(),
		includeCategories: v.optional(v.boolean()),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const { categories, categoryType, snapshot } =
				await prepareCategoryTypeDelete(ctx, user._id, args.categoryTypeId);
			const expiresAt = Date.now() + DELETION_CONFIRMATION_LIFETIME_MS;
			const confirmationToken = await ctx.db.insert(
				"cli_category_type_deletion_confirmations",
				{
					categoryTypeId: categoryType.id,
					expiresAt,
					snapshot,
					userId: user._id,
				}
			);
			return {
				affectedCategoryCount: categories.length,
				categories: args.includeCategories ? categories : undefined,
				categoryType,
				confirmationToken,
				expiresAt: toIsoTimestamp(expiresAt),
			};
		}),
	returns: v.object({
		affectedCategoryCount: v.number(),
		categories: v.optional(v.array(linkedCategoryView)),
		categoryType: categoryTypeEditView,
		confirmationToken: v.id("cli_category_type_deletion_confirmations"),
		expiresAt: v.string(),
	}),
});

export const deleteCategoryType = mutation({
	args: {
		agent: v.optional(v.boolean()),
		categoryTypeId: v.string(),
		confirmationToken: v.string(),
		idempotencyKey: v.string(),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const { agent, idempotencyKey, ...request } = args;
			const source = resolveCliActionSource(agent);
			return await executeIdempotentMutation(ctx, {
				execute: async () => {
					const tokenId = ctx.db.normalizeId(
						"cli_category_type_deletion_confirmations",
						request.confirmationToken
					);
					const token = tokenId ? await ctx.db.get(tokenId) : null;
					if (
						!token ||
						token.userId !== user._id ||
						token.categoryTypeId !== request.categoryTypeId ||
						token.usedAt !== undefined
					) {
						throw new ConvexError("DELETION_CONFIRMATION_INVALID");
					}
					const now = Date.now();
					if (token.expiresAt <= now) {
						throw new ConvexError("DELETION_CONFIRMATION_EXPIRED");
					}
					const { categories, categoryType, snapshot } =
						await prepareCategoryTypeDelete(
							ctx,
							user._id,
							request.categoryTypeId
						);
					if (snapshot !== token.snapshot) {
						throw new ConvexError("CATEGORY_TYPE_DELETE_IMPACT_CHANGED");
					}
					await forEachSequential(categories, async ({ id }) => {
						await ctx.db.patch(id, { categoryTypeId: undefined });
					});
					await ctx.db.delete(categoryType.id);
					await ctx.db.patch(token._id, { usedAt: now });
					return {
						categoryType,
						deleted: true as const,
						unlinkedCategoryCount: categories.length,
					};
				},
				key: idempotencyKey,
				operation: "categoryTypes.delete",
				request: { ...request, source },
				userId: user._id,
			});
		}),
	returns: v.object({
		categoryType: categoryTypeEditView,
		deleted: v.literal(true),
		unlinkedCategoryCount: v.number(),
	}),
});

const prepareCategoryTypeEdit = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	input: Infer<typeof categoryTypeEditInput>
) => {
	const { categoryTypeId, color, name } = input;
	if (
		(name === undefined && color === undefined) ||
		(color !== undefined && (color.length !== 7 || !hexColor.test(color)))
	) {
		throw new ConvexError("INVALID_INPUT");
	}
	const type = await getOwnedCategoryType(ctx, userId, categoryTypeId);
	const before = { color: type.color ?? null, id: type._id, name: type.name };
	const patch = {
		...(color === undefined ? {} : { color }),
		...(name === undefined ? {} : { name: categoryText(name, 100) }),
	};
	const after = { ...before, ...patch };
	const editSnapshot = await fingerprintRequest({
		before,
		operation: "categoryTypes.edit",
		patch,
	});
	return { after, before, editSnapshot, patch };
};

const assertCategoryTypeNameAvailable = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	before: Infer<typeof categoryTypeEditView>,
	after: Infer<typeof categoryTypeEditView>
) => {
	if (before.name === after.name) {
		return;
	}
	const duplicate = await ctx.db
		.query("category_types")
		.withIndex("by_userId", (q) => q.eq("userId", userId))
		.filter((q) => q.eq(q.field("name"), after.name))
		.first();
	if (duplicate) {
		throw new ConvexError("CATEGORY_TYPE_NAME_CONFLICT");
	}
};

export const previewCategoryTypeEdit = query({
	args: categoryTypeEditInput.fields,
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const { after, before, editSnapshot } = await prepareCategoryTypeEdit(
				ctx,
				user._id,
				args
			);
			await assertCategoryTypeNameAvailable(ctx, user._id, before, after);
			return { after, before, editSnapshot };
		}),
	returns: v.object({
		after: categoryTypeEditView,
		before: categoryTypeEditView,
		editSnapshot: v.string(),
	}),
});

export const editCategoryType = mutation({
	args: {
		...categoryTypeEditInput.fields,
		agent: v.optional(v.boolean()),
		expectedEditSnapshot: v.string(),
		idempotencyKey: v.string(),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const { agent, expectedEditSnapshot, idempotencyKey, ...input } = args;
			if (!editSnapshotPattern.test(expectedEditSnapshot)) {
				throw new ConvexError("INVALID_INPUT");
			}
			return await executeIdempotentMutation(ctx, {
				execute: async () => {
					const { after, before, editSnapshot, patch } =
						await prepareCategoryTypeEdit(ctx, user._id, input);
					if (editSnapshot !== expectedEditSnapshot) {
						throw new ConvexError("CATEGORY_TYPE_EDIT_CONFLICT");
					}
					await assertCategoryTypeNameAvailable(ctx, user._id, before, after);
					if (before.name !== after.name || before.color !== after.color) {
						await ctx.db.patch(before.id, patch);
					}
					return after;
				},
				key: idempotencyKey,
				operation: "categoryTypes.edit",
				request: { ...input, agent, expectedEditSnapshot },
				userId: user._id,
			});
		}),
	returns: categoryTypeEditView,
});

const prepareCategoryCreate = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	input: Infer<typeof categoryCreateInput>
) => {
	const cycleId = ctx.db.normalizeId("expense_cycles", input.cycleId);
	if (!cycleId) {
		throw new ConvexError("NOT_FOUND");
	}
	const cycle = await validateCycleOwnership(ctx, cycleId, userId);
	const type =
		input.categoryTypeId === undefined
			? null
			: await getOwnedCategoryType(ctx, userId, input.categoryTypeId);
	const name = categoryText(input.name, 100);
	const icon =
		input.icon === undefined ? undefined : categoryText(input.icon, 32);
	const { plannedAmount } = input;
	if (plannedAmount !== undefined) {
		validateCategoryPlan(plannedAmount);
	}
	const categories = await ctx.db
		.query("categories")
		.withIndex("by_cycleId", (q) => q.eq("cycleId", cycleId))
		.take(MAXIMUM_CATEGORIES);
	if (categories.length >= MAXIMUM_CATEGORIES) {
		throw new ConvexError("RESOURCE_LIMIT_EXCEEDED");
	}
	const previousOrder = categories.reduce(
		(max, category) => Math.max(max, category.order),
		-1
	);
	const order = previousOrder + 1;
	if (!Number.isFinite(order) || order <= previousOrder) {
		throw new ConvexError("INVALID_INPUT");
	}
	return { cycle, icon, name, order, plannedAmount, type };
};

export const previewCategoryCreate = query({
	args: categoryCreateInput.fields,
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const prepared = await prepareCategoryCreate(ctx, user._id, args);
			return {
				categoryType: presentCategoryType(prepared.type),
				cycleId: prepared.cycle._id,
				cycleName: prepared.cycle.name,
				icon: prepared.icon ?? null,
				name: prepared.name,
				plannedAmount: prepared.plannedAmount ?? null,
				preferredCurrency:
					prepared.plannedAmount === undefined
						? undefined
						: getEffectivePreferredCurrency(user.currency),
			};
		}),
	returns: categoryCreatePreviewValidator,
});

export const createCategory = mutation({
	args: {
		...categoryCreateInput.fields,
		agent: v.optional(v.boolean()),
		expectedPreferredCurrency: v.optional(v.string()),
		idempotencyKey: v.string(),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const { expectedPreferredCurrency, idempotencyKey, ...input } = args;
			return await executeIdempotentMutation(ctx, {
				execute: async () => {
					assertExpectedPreferredCurrency(
						user.currency,
						expectedPreferredCurrency
					);
					const prepared = await prepareCategoryCreate(ctx, user._id, input);
					const category = {
						categoryTypeId: prepared.type?._id,
						createdAt: Date.now(),
						cycleId: prepared.cycle._id,
						icon: prepared.icon,
						isHidden: false,
						name: prepared.name,
						order: prepared.order,
						planCurrencySnapshot:
							prepared.plannedAmount === undefined
								? undefined
								: getVerifiedCurrencySnapshot(user.currency, [
										prepared.plannedAmount,
									]),
						plannedAmount: prepared.plannedAmount,
						userId: user._id,
					};
					const id = await ctx.db.insert("categories", category);
					return presentCategory({ ...category, _id: id }, prepared.type);
				},
				key: idempotencyKey,
				operation: "categories.create",
				request: { ...input, expectedPreferredCurrency },
				userId: user._id,
			});
		}),
	returns: categorySummaryValidator,
});

const categoryEditInput = v.object({
	categoryId: v.string(),
	categoryTypeId: v.optional(v.union(v.string(), v.null())),
	icon: v.optional(v.string()),
	name: v.optional(v.string()),
	plannedAmount: v.optional(v.union(v.number(), v.null())),
});

const editSnapshotPattern = /^[a-f0-9]{64}$/u;

const storedCategoryPlanValidator = v.union(
	categorySummaryValidator.fields.plannedAmount,
	v.literal("NaN"),
	v.literal("Infinity"),
	v.literal("-Infinity")
);

const presentStoredPlan = (
	amount: number | undefined
): Infer<typeof storedCategoryPlanValidator> => {
	if (amount === undefined || Number.isFinite(amount)) {
		return amount ?? null;
	}
	if (Number.isNaN(amount)) {
		return "NaN";
	}
	return amount > 0 ? "Infinity" : "-Infinity";
};

const resolveCategoryEditPatch = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	input: Omit<Infer<typeof categoryEditInput>, "categoryId">
) => {
	const patch: Partial<
		Pick<
			Doc<"categories">,
			| "categoryTypeId"
			| "icon"
			| "name"
			| "plannedAmount"
			| "planCurrencySnapshot"
		>
	> = {};
	if (input.name !== undefined) {
		patch.name = categoryText(input.name, 100);
	}
	if (input.icon !== undefined) {
		patch.icon = categoryText(input.icon, 32);
	}
	if (input.categoryTypeId !== undefined) {
		patch.categoryTypeId =
			input.categoryTypeId === null
				? undefined
				: (await getOwnedCategoryType(ctx, userId, input.categoryTypeId))._id;
	}
	if (input.plannedAmount !== undefined) {
		if (input.plannedAmount !== null) {
			validateCategoryPlan(input.plannedAmount);
		}
		patch.plannedAmount = input.plannedAmount ?? undefined;
	}
	if (Object.keys(patch).length === 0) {
		throw new ConvexError("INVALID_INPUT");
	}
	return patch;
};

const prepareCategoryEdit = async (
	ctx: QueryCtx,
	user: Doc<"users">,
	input: Infer<typeof categoryEditInput>
) => {
	const userId = user._id;
	const categoryId = ctx.db.normalizeId("categories", input.categoryId);
	if (!categoryId) {
		throw new ConvexError("NOT_FOUND");
	}
	const category = await validateCategoryOwnership(ctx, categoryId, userId);
	const cycle = await validateCycleOwnership(ctx, category.cycleId, userId);
	const storedPlan = presentStoredPlan(category.plannedAmount);
	if (typeof storedPlan === "string" && input.plannedAmount === undefined) {
		throw new ConvexError("CATEGORY_PLAN_REPAIR_REQUIRED");
	}
	const patch = await resolveCategoryEditPatch(ctx, userId, input);
	if (
		input.plannedAmount !== undefined &&
		(input.plannedAmount === null ||
			patch.plannedAmount !== category.plannedAmount)
	) {
		patch.planCurrencySnapshot =
			patch.plannedAmount === undefined
				? undefined
				: getVerifiedCurrencySnapshot(user.currency, [patch.plannedAmount]);
	}
	const edited = { ...category, ...patch };
	const [oldType, newType] = await Promise.all([
		category.categoryTypeId ? ctx.db.get(category.categoryTypeId) : null,
		edited.categoryTypeId ? ctx.db.get(edited.categoryTypeId) : null,
	]);
	const before = {
		...presentCategory(category, oldType?.userId === userId ? oldType : null),
		plannedAmount: storedPlan,
	};
	const after = presentCategory(
		edited,
		newType?.userId === userId ? newType : null
	);
	const preferredCurrency =
		typeof before.plannedAmount === "number" ||
		typeof after.plannedAmount === "number"
			? getEffectivePreferredCurrency(user.currency)
			: undefined;
	// Bind the effective currency only when writing a numeric budget. A clear
	// or an unrelated edit can still apply after a preference change.
	// Compare actual stored values so changes from any writer, including Web,
	// invalidate a stale preview without requiring a category revision migration.
	const editSnapshot = await fingerprintRequest({
		afterType: after.categoryType,
		before: {
			categoryType: before.categoryType,
			categoryTypeId: category.categoryTypeId,
			cycleId: category.cycleId,
			icon: category.icon,
			name: category.name,
			planCurrencySnapshot: category.planCurrencySnapshot,
			plannedAmount: storedPlan,
		},
		cycleName: cycle.name,
		input,
		preferredCurrency:
			typeof input.plannedAmount === "number" ? preferredCurrency : undefined,
	});
	return {
		after,
		before,
		categoryId,
		cycleName: cycle.name,
		editSnapshot,
		patch,
		preferredCurrency,
	};
};

const MAX_CATEGORY_DELETE_EXPENSES = 100;
// Budget for full documents, not just the patched fields. The iterator reads
// at most one extra document before refusing the operation.
const MAX_CATEGORY_DELETE_BYTES = 1024 * 1024;

const prepareCategoryDelete = async (
	ctx: QueryCtx,
	user: Doc<"users">,
	categoryId: Id<"categories">
) => {
	const category = await validateCategoryOwnership(ctx, categoryId, user._id);
	const cycle = await validateCycleOwnership(ctx, category.cycleId, user._id);
	const expenses: Doc<"expenses">[] = [];
	let bytes = 0;
	for await (const expense of ctx.db
		.query("expenses")
		.withIndex("by_categoryId", (q) => q.eq("categoryId", categoryId))) {
		bytes += getDocumentSize(expense);
		if (
			expenses.length >= MAX_CATEGORY_DELETE_EXPENSES ||
			bytes > MAX_CATEGORY_DELETE_BYTES
		) {
			throw new ConvexError("CATEGORY_DELETE_LIMIT");
		}
		if (expense.userId !== user._id) {
			throw new ConvexError("NOT_FOUND");
		}
		expenses.push(expense);
	}
	const preferredCurrency = getEffectivePreferredCurrency(user.currency);
	const plannedAmount = presentStoredPlan(category.plannedAmount);
	const snapshot = await fingerprintRequest({
		category: { ...category, plannedAmount },
		cycleName: cycle.name,
		expenses: expenses.map((expense) => [
			expense._id,
			expense.revision ?? null,
		]),
		preferredCurrency,
	});
	return {
		category,
		cycle,
		expenses,
		plannedAmount,
		preferredCurrency,
		snapshot,
	};
};

export const previewCategoryDelete = mutation({
	args: {
		categoryId: v.id("categories"),
		includeExpenses: v.optional(v.boolean()),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const {
				category,
				cycle,
				expenses,
				plannedAmount,
				preferredCurrency,
				snapshot,
			} = await prepareCategoryDelete(ctx, user, args.categoryId);
			const now = Date.now();
			const expiresAt = now + DELETION_CONFIRMATION_LIFETIME_MS;
			const confirmationToken = await ctx.db.insert(
				"cli_category_deletion_confirmations",
				{
					categoryId: category._id,
					expiresAt,
					snapshot,
					userId: user._id,
				}
			);
			return {
				affectedExpenseCount: expenses.length,
				category: {
					cycleId: cycle._id,
					cycleName: cycle.name,
					id: category._id,
					isHidden: category.isHidden ?? false,
					name: category.name,
					plannedAmount,
				},
				confirmationToken,
				expenses: args.includeExpenses
					? expenses.map((expense) => ({
							amount: presentStoredPlan(expense.amount),
							date: expense.date,
							description: expense.spentOn?.slice(0, 160) ?? "",
							id: expense._id,
						}))
					: undefined,
				expiresAt: toIsoTimestamp(expiresAt),
				preferredCurrency,
			};
		}),
	returns: v.object({
		affectedExpenseCount: v.number(),
		category: v.object({
			cycleId: v.id("expense_cycles"),
			cycleName: v.string(),
			id: v.id("categories"),
			isHidden: v.boolean(),
			name: v.string(),
			plannedAmount: storedCategoryPlanValidator,
		}),
		confirmationToken: v.id("cli_category_deletion_confirmations"),
		expenses: v.optional(
			v.array(
				v.object({
					amount: storedCategoryPlanValidator,
					date: v.string(),
					description: v.string(),
					id: v.id("expenses"),
				})
			)
		),
		expiresAt: v.string(),
		preferredCurrency: v.string(),
	}),
});

export const deleteCategory = mutation({
	args: {
		agent: v.optional(v.boolean()),
		categoryId: v.id("categories"),
		confirmationToken: v.string(),
		idempotencyKey: v.string(),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const { agent, idempotencyKey, ...request } = args;
			const source = resolveCliActionSource(agent);
			return await executeIdempotentMutation(ctx, {
				execute: async () => {
					const tokenId = ctx.db.normalizeId(
						"cli_category_deletion_confirmations",
						args.confirmationToken
					);
					const token = tokenId ? await ctx.db.get(tokenId) : null;
					if (
						!token ||
						token.userId !== user._id ||
						token.categoryId !== args.categoryId ||
						token.usedAt !== undefined
					) {
						throw new ConvexError("DELETION_CONFIRMATION_INVALID");
					}
					const now = Date.now();
					if (token.expiresAt <= now) {
						throw new ConvexError("DELETION_CONFIRMATION_EXPIRED");
					}
					const { category, expenses, snapshot } = await prepareCategoryDelete(
						ctx,
						user,
						args.categoryId
					);
					if (snapshot !== token.snapshot) {
						throw new ConvexError("CATEGORY_DELETE_IMPACT_CHANGED");
					}
					await forEachSequential(expenses, async (expense) => {
						await ctx.db.patch(expense._id, {
							categoryId: undefined,
							lastModifiedSource: source,
							revision: nextRevision(expense.revision),
						});
					});
					await ctx.db.delete(category._id);
					await ctx.db.patch(token._id, { usedAt: now });
					return {
						categoryId: category._id,
						cycleId: category.cycleId,
						deleted: true as const,
						uncategorizedExpenseCount: expenses.length,
					};
				},
				key: idempotencyKey,
				operation: "categories.delete",
				request: { ...request, source },
				userId: user._id,
			});
		}),
	returns: v.object({
		categoryId: v.id("categories"),
		cycleId: v.id("expense_cycles"),
		deleted: v.literal(true),
		uncategorizedExpenseCount: v.number(),
	}),
});

export const previewCategoryEdit = query({
	args: categoryEditInput.fields,
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const { after, before, cycleName, editSnapshot, preferredCurrency } =
				await prepareCategoryEdit(ctx, user, args);
			return { after, before, cycleName, editSnapshot, preferredCurrency };
		}),
	returns: v.object({
		after: categorySummaryValidator,
		before: v.object({
			...categorySummaryValidator.fields,
			plannedAmount: storedCategoryPlanValidator,
		}),
		cycleName: v.string(),
		editSnapshot: v.string(),
		preferredCurrency: v.optional(v.string()),
	}),
});

export const editCategory = mutation({
	args: {
		...categoryEditInput.fields,
		agent: v.optional(v.boolean()),
		expectedEditSnapshot: v.string(),
		idempotencyKey: v.string(),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const { agent, expectedEditSnapshot, idempotencyKey, ...input } = args;
			if (!editSnapshotPattern.test(expectedEditSnapshot)) {
				throw new ConvexError("INVALID_INPUT");
			}
			return await executeIdempotentMutation(ctx, {
				execute: async () => {
					const { after, categoryId, editSnapshot, patch } =
						await prepareCategoryEdit(ctx, user, input);
					if (editSnapshot !== expectedEditSnapshot) {
						throw new ConvexError("CATEGORY_EDIT_CONFLICT");
					}
					await ctx.db.patch(categoryId, patch);
					return after;
				},
				key: idempotencyKey,
				operation: "categories.edit",
				request: { ...input, agent, expectedEditSnapshot },
				userId: user._id,
			});
		}),
	returns: categorySummaryValidator,
});

const categoryVisibilityInput = v.object({
	categoryId: v.string(),
	isHidden: v.boolean(),
});

const categoryVisibilityState = v.object({ isHidden: v.boolean() });
const categoryVisibilityResult = v.object({
	after: categoryVisibilityState,
	before: categoryVisibilityState,
	changed: v.boolean(),
	cycleId: v.id("expense_cycles"),
	cycleName: v.string(),
	id: v.id("categories"),
	name: v.string(),
});

const prepareCategoryVisibility = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	input: Infer<typeof categoryVisibilityInput>
) => {
	const id = ctx.db.normalizeId("categories", input.categoryId);
	if (!id) {
		throw new ConvexError("NOT_FOUND");
	}
	const category = await validateCategoryOwnership(ctx, id, userId);
	const cycle = await validateCycleOwnership(ctx, category.cycleId, userId);
	const before = { isHidden: category.isHidden ?? false };
	const after = { isHidden: input.isHidden };
	const result = {
		after,
		before,
		changed: before.isHidden !== after.isHidden,
		cycleId: cycle._id,
		cycleName: cycle.name,
		id,
		name: category.name,
	};
	const editSnapshot = await fingerprintRequest({
		operation: "categories.setVisibility",
		result,
	});
	return { editSnapshot, result };
};

export const previewCategoryVisibility = query({
	args: categoryVisibilityInput.fields,
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const { editSnapshot, result } = await prepareCategoryVisibility(
				ctx,
				user._id,
				args
			);
			return { ...result, editSnapshot };
		}),
	returns: v.object({
		...categoryVisibilityResult.fields,
		editSnapshot: v.string(),
	}),
});

export const setCategoryVisibility = mutation({
	args: {
		...categoryVisibilityInput.fields,
		agent: v.optional(v.boolean()),
		expectedEditSnapshot: v.string(),
		idempotencyKey: v.string(),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const { agent, expectedEditSnapshot, idempotencyKey, ...input } = args;
			if (!editSnapshotPattern.test(expectedEditSnapshot)) {
				throw new ConvexError("INVALID_INPUT");
			}
			return await executeIdempotentMutation(ctx, {
				execute: async () => {
					const { editSnapshot, result } = await prepareCategoryVisibility(
						ctx,
						user._id,
						input
					);
					if (editSnapshot !== expectedEditSnapshot) {
						throw new ConvexError("CATEGORY_EDIT_CONFLICT");
					}
					if (result.changed) {
						await ctx.db.patch(result.id, { isHidden: input.isHidden });
					}
					return result;
				},
				key: idempotencyKey,
				operation: "categories.setVisibility",
				request: { ...input, agent, expectedEditSnapshot },
				userId: user._id,
			});
		}),
	returns: categoryVisibilityResult,
});

const listTagSummaries = async (ctx: QueryCtx, userId: Id<"users">) =>
	(await listCliTags(ctx, userId))
		.sort((left, right) => left.name.localeCompare(right.name))
		.map((tag) => ({
			createdAt: toIsoTimestamp(tag.createdAt),
			id: tag._id,
			name: tag.name,
		}));

export const listTags = query({
	args: {},
	handler: async (ctx) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			return await listTagSummaries(ctx, user._id);
		}),
	returns: v.array(tagSummaryValidator),
});

export const listTagsWithUsage = query({
	args: {},
	handler: async (ctx) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const tags = await listTagSummaries(ctx, user._id);
			if (tags.length === 0) {
				return { complete: true as const, tags: [] };
			}

			const scan = await ctx.db
				.query("expenses")
				.withIndex("by_userId_date", (q) => q.eq("userId", user._id))
				.paginate({
					cursor: null,
					maximumBytesRead: MAXIMUM_TAG_USAGE_BYTES,
					numItems: MAXIMUM_TAG_USAGE_ROWS + 1,
				});
			if (
				!scan.isDone ||
				scan.pageStatus === "SplitRequired" ||
				scan.page.length > MAXIMUM_TAG_USAGE_ROWS
			) {
				return {
					complete: false,
					tags: tags.map((tag) => ({ ...tag, usageCount: null })),
				} as const;
			}

			const counts = new Map(tags.map((tag) => [tag.id, 0]));
			for (const { tagIds } of scan.page) {
				for (const tagId of new Set(tagIds)) {
					const count = counts.get(tagId);
					if (count !== undefined) {
						counts.set(tagId, count + 1);
					}
				}
			}
			return {
				complete: true,
				tags: tags.map((tag) => ({
					...tag,
					usageCount: counts.get(tag.id) ?? 0,
				})),
			} as const;
		}),
	returns: v.union(
		v.object({
			complete: v.literal(true),
			tags: v.array(
				v.object({ ...tagSummaryValidator.fields, usageCount: v.number() })
			),
		}),
		v.object({
			complete: v.literal(false),
			tags: v.array(
				v.object({ ...tagSummaryValidator.fields, usageCount: v.null() })
			),
		})
	),
});

const tagCreateFields = { name: v.string() };
const tagWriteValidator = v.object({ ...tagCreateFields, id: v.id("tags") });

export const previewTagCreate = query({
	args: tagCreateFields,
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const name = await planStandaloneTag(ctx, user._id, args.name);
			return { name };
		}),
	returns: v.object(tagCreateFields),
});

export const createTag = mutation({
	args: {
		...tagCreateFields,
		agent: v.optional(v.boolean()),
		idempotencyKey: v.string(),
	},
	handler: async (ctx, { idempotencyKey, agent, ...input }) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			return await executeIdempotentMutation(ctx, {
				execute: async () => {
					const name = await planStandaloneTag(ctx, user._id, input.name);
					return { id: await insertOwnedTag(ctx, user._id, name), name };
				},
				key: idempotencyKey,
				operation: "tags.create",
				request: { ...input, agent },
				userId: user._id,
			});
		}),
	returns: tagWriteValidator,
});

const tagRenameFields = { ...tagCreateFields, tagId: v.string() };

export const previewTagRename = query({
	args: tagRenameFields,
	handler: async (ctx, input) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			return await planTagRename(ctx, user._id, input);
		}),
	returns: v.object({
		...tagWriteValidator.fields,
		beforeName: v.string(),
		editSnapshot: v.string(),
	}),
});

export const renameTag = mutation({
	args: {
		...tagRenameFields,
		agent: v.optional(v.boolean()),
		expectedEditSnapshot: v.string(),
		idempotencyKey: v.string(),
	},
	handler: async (
		ctx,
		{ agent, expectedEditSnapshot, idempotencyKey, ...input }
	) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			if (!editSnapshotPattern.test(expectedEditSnapshot)) {
				throw new ConvexError("INVALID_INPUT");
			}
			return await executeIdempotentMutation(ctx, {
				execute: async () => {
					const { id, name } = await planTagRename(
						ctx,
						user._id,
						input,
						expectedEditSnapshot
					);
					await ctx.db.patch(id, { name });
					return { id, name };
				},
				key: idempotencyKey,
				operation: "tags.rename",
				request: { ...input, agent, expectedEditSnapshot },
				userId: user._id,
			});
		}),
	returns: tagWriteValidator,
});

const MAX_TAG_DELETE_SCAN_ROWS = 10_000;
const MAX_TAG_DELETE_SCAN_BYTES = 4_000_000;
const MAX_TAG_DELETE_EXPENSES = 100;
const MAX_TAG_DELETE_WRITE_BYTES = 1024 * 1024;

const prepareTagDelete = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	rawId: string
) => {
	const id = ctx.db.normalizeId("tags", rawId);
	const tag = id ? await ctx.db.get(id) : null;
	if (tag?.userId !== userId) {
		throw new ConvexError("TAG_NOT_FOUND");
	}

	// Exhaust the owned range, even when there are zero matches. A partial
	// scan cannot authorize a delete, and the range read participates in OCC.
	const expenses: Doc<"expenses">[] = [];
	let rows = 0;
	let readBytes = 0;
	let writeBytes = 0;
	for await (const expense of ctx.db
		.query("expenses")
		.withIndex("by_userId_date", (q) => q.eq("userId", userId))) {
		const size = getDocumentSize(expense);
		rows += 1;
		readBytes += size;
		if (
			rows > MAX_TAG_DELETE_SCAN_ROWS ||
			readBytes > MAX_TAG_DELETE_SCAN_BYTES
		) {
			throw new ConvexError("TAG_DELETE_LIMIT");
		}
		if (expense.tagIds?.includes(tag._id)) {
			writeBytes += size;
			if (
				expenses.length >= MAX_TAG_DELETE_EXPENSES ||
				writeBytes > MAX_TAG_DELETE_WRITE_BYTES
			) {
				throw new ConvexError("TAG_DELETE_LIMIT");
			}
			expenses.push(expense);
		}
	}
	const snapshot = await fingerprintRequest({
		expenses: expenses.map((expense) => [
			expense._id,
			expense.revision ?? null,
		]),
		name: tag.name,
		tagId: tag._id,
	});
	return { expenses, snapshot, tag };
};

export const previewTagDelete = mutation({
	args: { tagId: v.string() },
	handler: async (ctx, { tagId }) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const { expenses, snapshot, tag } = await prepareTagDelete(
				ctx,
				user._id,
				tagId
			);
			const expiresAt = Date.now() + DELETION_CONFIRMATION_LIFETIME_MS;
			const confirmationToken = await ctx.db.insert(
				"cli_tag_deletion_confirmations",
				{
					expiresAt,
					snapshot,
					tagId: tag._id,
					userId: user._id,
				}
			);
			return {
				affectedExpenseCount: expenses.length,
				confirmationToken,
				expiresAt: toIsoTimestamp(expiresAt),
				tag: { id: tag._id, name: tag.name },
			};
		}),
	returns: v.object({
		affectedExpenseCount: v.number(),
		confirmationToken: v.id("cli_tag_deletion_confirmations"),
		expiresAt: v.string(),
		tag: tagWriteValidator,
	}),
});

export const deleteTag = mutation({
	args: {
		agent: v.optional(v.boolean()),
		confirmationToken: v.string(),
		idempotencyKey: v.string(),
		tagId: v.string(),
	},
	handler: async (ctx, { agent, idempotencyKey, ...request }) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const source = resolveCliActionSource(agent);
			return await executeIdempotentMutation(ctx, {
				execute: async () => {
					const tokenId = ctx.db.normalizeId(
						"cli_tag_deletion_confirmations",
						request.confirmationToken
					);
					const token = tokenId ? await ctx.db.get(tokenId) : null;
					if (
						!token ||
						token.userId !== user._id ||
						token.tagId !== request.tagId ||
						token.usedAt !== undefined
					) {
						throw new ConvexError("DELETION_CONFIRMATION_INVALID");
					}
					const now = Date.now();
					if (token.expiresAt <= now) {
						throw new ConvexError("DELETION_CONFIRMATION_EXPIRED");
					}
					const { expenses, snapshot, tag } = await prepareTagDelete(
						ctx,
						user._id,
						request.tagId
					);
					if (snapshot !== token.snapshot) {
						throw new ConvexError("TAG_DELETE_IMPACT_CHANGED");
					}
					await forEachSequential(expenses, async (expense) => {
						await ctx.db.patch(expense._id, {
							lastModifiedSource: source,
							revision: nextRevision(expense.revision),
							tagIds: expense.tagIds?.filter((id) => id !== tag._id),
						});
					});
					await ctx.db.delete(tag._id);
					await ctx.db.patch(token._id, { usedAt: now });
					return {
						deleted: true as const,
						detachedExpenseCount: expenses.length,
						tagId: tag._id,
					};
				},
				key: idempotencyKey,
				operation: "tags.delete",
				request: { ...request, source },
				userId: user._id,
			});
		}),
	returns: v.object({
		deleted: v.literal(true),
		detachedExpenseCount: v.number(),
		tagId: v.id("tags"),
	}),
});

const categoryStatValidator = v.object({
	categoryId: v.union(v.id("categories"), v.null()),
	difference: v.union(v.number(), v.null()),
	icon: v.union(v.string(), v.null()),
	name: v.string(),
	planned: v.union(v.number(), v.null()),
	progressPercent: v.union(v.number(), v.null()),
	spent: v.number(),
	typeId: v.union(v.id("category_types"), v.null()),
	typeName: v.union(v.string(), v.null()),
});

const typeStatValidator = v.object({
	categories: v.array(categoryStatValidator),
	totalPlanned: v.number(),
	totalSpent: v.number(),
	typeId: v.union(v.id("category_types"), v.null()),
	typeName: v.string(),
});

const summaryValidator = v.object({
	categories: v.array(categoryStatValidator),
	cycle: cycleSummaryValidator,
	daysRemaining: v.union(v.number(), v.null()),
	remaining: v.number(),
	totalPlanned: v.number(),
	totalSpent: v.number(),
	types: v.array(typeStatValidator),
});

interface CategoryStat {
	categoryId: Id<"categories"> | null;
	difference: number | null;
	icon: string | null;
	name: string;
	planned: number | null;
	progressPercent: number | null;
	spent: number;
	typeId: Id<"category_types"> | null;
	typeName: string | null;
}

interface TypeStat {
	categories: CategoryStat[];
	totalPlanned: number;
	totalSpent: number;
	typeId: Id<"category_types"> | null;
	typeName: string;
}

const getDaysRemaining = (
	endDateExclusive: string,
	today: string
): number | null => {
	if (endDateExclusive <= today) {
		return null;
	}
	return Math.ceil(
		(new Date(`${endDateExclusive}T00:00:00.000Z`).getTime() -
			new Date(`${today}T00:00:00.000Z`).getTime()) /
			(24 * 60 * 60 * 1000)
	);
};

export const getSummary = query({
	args: { cycleId: v.id("expense_cycles"), today: v.string() },
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const today = validateLocalDate(args.today);
			const cycle = await validateCycleOwnership(ctx, args.cycleId, user._id);
			const [expenses, categories, categoryTypes] = await Promise.all([
				ctx.db
					.query("expenses")
					.withIndex("by_cycleId", (queryBuilder) =>
						queryBuilder.eq("cycleId", cycle._id)
					)
					.take(MAXIMUM_SUMMARY_EXPENSES + 1),
				ctx.db
					.query("categories")
					.withIndex("by_cycleId", (queryBuilder) =>
						queryBuilder.eq("cycleId", cycle._id)
					)
					.take(MAXIMUM_CATEGORIES + 1),
				ctx.db
					.query("category_types")
					.withIndex("by_userId", (queryBuilder) =>
						queryBuilder.eq("userId", user._id)
					)
					.take(MAXIMUM_CATEGORY_TYPES + 1),
			]);
			if (
				expenses.length > MAXIMUM_SUMMARY_EXPENSES ||
				categories.length > MAXIMUM_CATEGORIES ||
				categoryTypes.length > MAXIMUM_CATEGORY_TYPES
			) {
				throw new ConvexError("RESOURCE_LIMIT_EXCEEDED");
			}
			const spentByCategory = new Map<Id<"categories">, number>();
			let uncategorizedSpent = 0;
			for (const expense of expenses) {
				if (expense.categoryId) {
					spentByCategory.set(
						expense.categoryId,
						(spentByCategory.get(expense.categoryId) ?? 0) + expense.amount
					);
				} else {
					uncategorizedSpent += expense.amount;
				}
			}
			const categoryTypesById = new Map(
				categoryTypes.map((categoryType) => [categoryType._id, categoryType])
			);
			const categoryStats: CategoryStat[] = categories.map((category) => {
				const spent = spentByCategory.get(category._id) ?? 0;
				const planned = category.plannedAmount ?? null;
				const categoryType = category.categoryTypeId
					? categoryTypesById.get(category.categoryTypeId)
					: undefined;
				return {
					categoryId: category._id,
					difference: planned === null ? null : planned - spent,
					icon: category.icon ?? null,
					name: category.name,
					planned,
					progressPercent:
						planned !== null && planned > 0 ? (spent / planned) * 100 : null,
					spent,
					typeId: categoryType?._id ?? null,
					typeName: categoryType?.name ?? null,
				};
			});
			if (uncategorizedSpent > 0) {
				categoryStats.push({
					categoryId: null,
					difference: null,
					icon: null,
					name: "Uncategorized",
					planned: null,
					progressPercent: null,
					spent: uncategorizedSpent,
					typeId: null,
					typeName: null,
				});
			}
			const typeStats: TypeStat[] = categoryTypes.map((categoryType) => {
				const typeCategories = categoryStats.filter(
					(category) => category.typeId === categoryType._id
				);
				return {
					categories: typeCategories,
					totalPlanned: typeCategories.reduce(
						(total, category) => total + (category.planned ?? 0),
						0
					),
					totalSpent: typeCategories.reduce(
						(total, category) => total + category.spent,
						0
					),
					typeId: categoryType._id,
					typeName: categoryType.name,
				};
			});
			const uncategorizedCategories = categoryStats.filter(
				(category) => category.typeId === null
			);
			if (uncategorizedCategories.length > 0) {
				typeStats.push({
					categories: uncategorizedCategories,
					totalPlanned: uncategorizedCategories.reduce(
						(total, category) => total + (category.planned ?? 0),
						0
					),
					totalSpent: uncategorizedCategories.reduce(
						(total, category) => total + category.spent,
						0
					),
					typeId: null,
					typeName: "Uncategorized",
				});
			}
			const totalSpent = expenses.reduce(
				(total, expense) => total + expense.amount,
				0
			);
			const totalPlanned = categories.reduce(
				(total, category) => total + (category.plannedAmount ?? 0),
				0
			);
			return {
				categories: categoryStats,
				cycle: presentCycle(cycle),
				daysRemaining: getDaysRemaining(cycle.endDate, today),
				remaining: totalPlanned - totalSpent,
				totalPlanned,
				totalSpent,
				types: typeStats,
			};
		}),
	returns: summaryValidator,
});
