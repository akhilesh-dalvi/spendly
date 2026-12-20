import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import {
	type MutationCtx,
	mutation,
	type QueryCtx,
	query,
} from "../../_generated/server";
import {
	actionSourceValidator,
	resolveCliActionSource,
} from "../../domain/actionSource";
import { validateLocalDate } from "../../domain/dates";
import {
	commitExpenseCreate,
	commitExpenseDelete,
	commitExpenseUpdate,
	type PreparedExpenseUpdate,
	prepareExpenseCreate,
	prepareExpenseUpdate,
} from "../../domain/expenseOperations";
import {
	DELETION_CONFIRMATION_LIFETIME_MS,
	executeIdempotentMutation,
	findIdempotencyRecord,
	fingerprintRequest,
} from "../../domain/idempotency";
import { assertRevision, getRevision } from "../../domain/revisions";
import { insertOwnedTag, planInlineTags } from "../../domain/tagOperations";
import {
	getCurrentUser,
	validateAccountOwnership,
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
	presentAccount,
	presentExpense,
	presentExpenseProposal,
	requireOwnedExpense,
} from "./presenters";
import {
	accountBalanceEffectValidator,
	expenseCreateInputValidator,
	expenseCreateResultValidator,
	expenseMutationResultValidator,
	expenseProposalValidator,
	expenseSummaryValidator,
	expenseUpdateInputValidator,
} from "./validators";

const DEFAULT_PAGE_SIZE = 50;
const MAXIMUM_PAGE_SIZE = 100;
const MAXIMUM_TAG_FILTERS = 100;
const MAXIMUM_TOTAL_CANDIDATES = 500;
const MAXIMUM_TOTAL_SCAN_BYTES = 1_000_000;
const SEARCH_SCAN_BYTES = 2_000_000;
const SEARCH_CURSOR_PREFIX = "expense-search-v1:";
const MAXIMUM_SEARCH_LENGTH = 200;

interface AccountBalanceDelta {
	accountId: Id<"accounts">;
	delta: number;
}

const getUpdateBalanceDeltas = (
	prepared: PreparedExpenseUpdate
): AccountBalanceDelta[] => {
	const deltas = new Map<Id<"accounts">, number>();
	if (prepared.before.accountId) {
		deltas.set(prepared.before.accountId, prepared.before.amount);
	}
	if (prepared.after.accountId) {
		deltas.set(
			prepared.after.accountId,
			(deltas.get(prepared.after.accountId) ?? 0) - prepared.after.amount
		);
	}
	return Array.from(deltas, ([accountId, delta]) => ({
		accountId,
		delta,
	})).filter((effect) => effect.delta !== 0);
};

const presentAccountEffects = async (
	ctx: Parameters<typeof validateAccountOwnership>[0],
	user: Doc<"users">,
	deltas: readonly AccountBalanceDelta[]
) =>
	await Promise.all(
		deltas.map(async ({ accountId, delta }) => {
			const account = await validateAccountOwnership(ctx, accountId, user._id);
			const presented = await presentAccount(ctx, account, user);
			return {
				accountId,
				accountName: account.name,
				balanceAfter: account.currentBalance + delta,
				balanceBefore: account.currentBalance,
				currency: presented.currency,
				delta,
			};
		})
	);

interface ExpenseListFilters {
	accountId?: Id<"accounts">;
	categoryId?: Id<"categories">;
	cycleId?: Id<"expense_cycles">;
	tagIds?: Id<"tags">[];
	unassigned?: boolean;
	uncategorized?: boolean;
}

const normalizeLimit = (limit: number | undefined): number => {
	const resolved = limit ?? DEFAULT_PAGE_SIZE;
	if (
		!(
			Number.isInteger(resolved) &&
			resolved > 0 &&
			resolved <= MAXIMUM_PAGE_SIZE
		)
	) {
		throw new ConvexError("INVALID_LIMIT");
	}
	return resolved;
};

const validateListFilters = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	args: ExpenseListFilters
): Promise<void> => {
	if (args.accountId) {
		await validateAccountOwnership(ctx, args.accountId, userId);
	}
	if (args.categoryId) {
		await validateCategoryOwnership(ctx, args.categoryId, userId);
	}
	if (args.cycleId) {
		await validateCycleOwnership(ctx, args.cycleId, userId);
	}
	await forEachSequential(args.tagIds ?? [], async (tagId) => {
		const tag = await ctx.db.get(tagId);
		if (!tag || tag.userId !== userId) {
			throw new ConvexError("TAG_NOT_FOUND");
		}
	});
};

const validateListOptions = (args: {
	accountId?: Id<"accounts">;
	categoryId?: Id<"categories">;
	from?: string;
	tagIds?: Id<"tags">[];
	to?: string;
	unassigned?: boolean;
	uncategorized?: boolean;
}): void => {
	if ((args.tagIds?.length ?? 0) > MAXIMUM_TAG_FILTERS) {
		throw new ConvexError("INVALID_TAG_FILTERS");
	}
	if (
		(args.categoryId && args.uncategorized) ||
		(args.accountId && args.unassigned)
	) {
		throw new ConvexError("INVALID_FILTERS");
	}
	if (args.from) {
		validateLocalDate(args.from);
	}
	if (args.to) {
		validateLocalDate(args.to);
	}
	if (args.from && args.to && args.from > args.to) {
		throw new ConvexError("INVALID_FILTERS");
	}
};

const matchesListFilters = (
	expense: Doc<"expenses">,
	filters: ExpenseListFilters
): boolean => {
	if (filters.cycleId && expense.cycleId !== filters.cycleId) {
		return false;
	}
	if (filters.categoryId && expense.categoryId !== filters.categoryId) {
		return false;
	}
	if (filters.uncategorized && expense.categoryId !== undefined) {
		return false;
	}
	if (filters.accountId && expense.accountId !== filters.accountId) {
		return false;
	}
	if (filters.unassigned && expense.accountId !== undefined) {
		return false;
	}
	return (filters.tagIds ?? []).every((tagId) =>
		expense.tagIds?.includes(tagId)
	);
};

const presentExpenseActionSource = (expense: Doc<"expenses">) => {
	if (expense.lastModifiedSource !== undefined) {
		return {
			basis: "last_modified",
			origin: expense.lastModifiedSource,
		} as const;
	}
	if (expense.createdSource !== undefined) {
		return {
			basis: "creation_fallback",
			origin: expense.createdSource,
		} as const;
	}
	return null;
};

export const get = query({
	args: {
		expenseId: v.id("expenses"),
		withSource: v.optional(v.boolean()),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const expense = await requireOwnedExpense(ctx, args.expenseId, user._id);
			return {
				...(await presentExpense(ctx, expense, user)),
				...(args.withSource
					? { actionSource: presentExpenseActionSource(expense) }
					: {}),
				preferredCurrency: getEffectivePreferredCurrency(user.currency),
			};
		}),
	returns: v.object({
		...expenseSummaryValidator.fields,
		actionSource: v.optional(
			v.union(
				v.null(),
				v.object({
					basis: v.union(
						v.literal("last_modified"),
						v.literal("creation_fallback")
					),
					origin: actionSourceValidator,
				})
			)
		),
		preferredCurrency: v.string(),
	}),
});

const expenseFilterArgs = {
	accountId: v.optional(v.id("accounts")),
	categoryId: v.optional(v.id("categories")),
	cycleId: v.optional(v.id("expense_cycles")),
	from: v.optional(v.string()),
	tagIds: v.optional(v.array(v.id("tags"))),
	to: v.optional(v.string()),
	unassigned: v.optional(v.boolean()),
	uncategorized: v.optional(v.boolean()),
};

const scanExpenses = (
	ctx: QueryCtx,
	userId: Id<"users">,
	{ from, to }: { from?: string; to?: string }
) =>
	ctx.db
		.query("expenses")
		.withIndex("by_userId_date_createdAt", (queryBuilder) => {
			const userExpenses = queryBuilder.eq("userId", userId);
			if (from && to) {
				return userExpenses.gte("date", from).lte("date", to);
			}
			if (from) {
				return userExpenses.gte("date", from);
			}
			if (to) {
				return userExpenses.lte("date", to);
			}
			return userExpenses;
		})
		.order("desc");

export const list = query({
	args: {
		...expenseFilterArgs,
		cursor: v.optional(v.string()),
		limit: v.optional(v.number()),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			validateListOptions(args);
			await validateListFilters(ctx, user._id, args);
			if (args.cursor?.startsWith(SEARCH_CURSOR_PREFIX)) {
				throw new ConvexError("EXPENSE_SEARCH_CURSOR_MISMATCH");
			}
			const page = await scanExpenses(ctx, user._id, args).paginate({
				cursor: args.cursor ?? null,
				numItems: normalizeLimit(args.limit),
			});
			const visible = page.page.filter((expense) =>
				matchesListFilters(expense, args)
			);
			return {
				hasMore: !page.isDone,
				items: await Promise.all(
					visible.map((expense) => presentExpense(ctx, expense, user))
				),
				nextCursor: page.isDone ? null : page.continueCursor,
			};
		}),
	returns: v.object({
		hasMore: v.boolean(),
		items: v.array(expenseSummaryValidator),
		nextCursor: v.union(v.string(), v.null()),
	}),
});

const createExpenseSearchMatcher = (
	ctx: QueryCtx,
	userId: Id<"users">,
	term: string
) => {
	const names = new Map<string, Promise<string | undefined>>();
	const ownedName = (id: Id<"accounts"> | Id<"categories"> | undefined) => {
		if (!id) {
			return;
		}
		const cached = names.get(id);
		if (cached) {
			return cached;
		}
		const name = ctx.db
			.get(id)
			.then((doc) =>
				doc?.userId === userId ? doc.name.toLowerCase() : undefined
			);
		names.set(id, name);
		return name;
	};

	return async (expense: Doc<"expenses">): Promise<boolean> => {
		if (
			expense.date.includes(term) ||
			expense.spentOn?.toLowerCase().includes(term)
		) {
			return true;
		}
		const [category, account] = await Promise.all([
			ownedName(expense.categoryId),
			ownedName(expense.accountId),
		]);
		return Boolean(category?.includes(term) || account?.includes(term));
	};
};

const searchCursorState = (
	cursor: string | undefined,
	prefix: string,
	limit: number
): { position: string | null; window: number } => {
	if (cursor === undefined) {
		return { position: null, window: limit };
	}
	if (!cursor.startsWith(prefix)) {
		throw new ConvexError("EXPENSE_SEARCH_CURSOR_MISMATCH");
	}
	const state = cursor.slice(prefix.length);
	const separator = state.indexOf(":");
	const window = Number(state.slice(0, separator));
	if (
		separator < 1 ||
		!Number.isInteger(window) ||
		window < 1 ||
		window > limit
	) {
		throw new ConvexError("EXPENSE_SEARCH_CURSOR_MISMATCH");
	}
	return { position: state.slice(separator + 1) || null, window };
};

export const search = query({
	args: {
		...expenseFilterArgs,
		cursor: v.optional(v.string()),
		limit: v.optional(v.number()),
		search: v.string(),
	},
	handler: async (ctx, { cursor, limit, search: input, ...filters }) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const trimmed = input.trim();
			if (!trimmed || trimmed.length > MAXIMUM_SEARCH_LENGTH) {
				throw new ConvexError("INVALID_EXPENSE_SEARCH");
			}
			const term = trimmed.toLowerCase();
			const pageSize = normalizeLimit(limit);
			validateListOptions(filters);
			await validateListFilters(ctx, user._id, filters);
			// The fingerprint binds normal continuation inputs; the user index and
			// ownership checks are the authorization boundary, not the cursor.
			const scope = await fingerprintRequest({
				...filters,
				pageSize,
				tagIds: Array.from(new Set(filters.tagIds)).sort(),
				term,
				unassigned: filters.unassigned === true,
				uncategorized: filters.uncategorized === true,
				userId: user._id,
			});
			const prefix = `${SEARCH_CURSOR_PREFIX}${scope}:`;
			const { position, window } = searchCursorState(cursor, prefix, pageSize);
			const page = await scanExpenses(ctx, user._id, filters).paginate({
				cursor: position,
				maximumBytesRead: SEARCH_SCAN_BYTES,
				numItems: window,
			});
			if (page.pageStatus === "SplitRequired") {
				// Never advance past a possibly incomplete window. Retry the same
				// position with fewer candidates rather than dropping unseen rows.
				if (window === 1) {
					throw new ConvexError("EXPENSE_SEARCH_SCAN_LIMIT");
				}
				return {
					hasMore: true,
					items: [],
					nextCursor: `${prefix}${Math.floor(window / 2)}:${position ?? ""}`,
				};
			}
			const matches = createExpenseSearchMatcher(ctx, user._id, term);
			const candidates = page.page.filter((expense) =>
				matchesListFilters(expense, filters)
			);
			const matching = await Promise.all(candidates.map(matches));
			return {
				hasMore: !page.isDone,
				items: await Promise.all(
					candidates
						.filter((_, index) => matching[index])
						.map((expense) => presentExpense(ctx, expense, user))
				),
				nextCursor: page.isDone
					? null
					: `${prefix}${window}:${page.continueCursor}`,
			};
		}),
	returns: v.object({
		hasMore: v.boolean(),
		items: v.array(expenseSummaryValidator),
		nextCursor: v.union(v.string(), v.null()),
	}),
});

const createExpenseCurrencyResolver = (ctx: QueryCtx, user: Doc<"users">) => {
	const accounts = new Map<Id<"accounts">, string>();
	return async (accountId: Id<"accounts"> | undefined): Promise<string> => {
		if (!accountId) {
			return getEffectivePreferredCurrency(user.currency);
		}
		const cached = accounts.get(accountId);
		if (cached !== undefined) {
			return cached;
		}
		const account = await ctx.db.get(accountId);
		if (account && account.userId !== user._id) {
			throw new ConvexError("EXPENSE_ACCOUNT_OWNERSHIP_INVALID");
		}
		const currency = getEffectivePreferredCurrency(
			account?.currency ?? user.currency
		);
		accounts.set(accountId, currency);
		return currency;
	};
};

export const totals = query({
	args: expenseFilterArgs,
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			validateListOptions(args);
			await validateListFilters(ctx, user._id, args);
			const page = await scanExpenses(ctx, user._id, args).paginate({
				cursor: null,
				maximumBytesRead: MAXIMUM_TOTAL_SCAN_BYTES,
				numItems: MAXIMUM_TOTAL_CANDIDATES + 1,
			});
			if (
				!page.isDone ||
				page.pageStatus === "SplitRequired" ||
				page.page.length > MAXIMUM_TOTAL_CANDIDATES
			) {
				throw new ConvexError("EXPENSE_TOTAL_SCAN_LIMIT");
			}
			const resolveCurrency = createExpenseCurrencyResolver(ctx, user);
			let currency: string | null = null;
			let matchedCount = 0;
			let amount = 0;
			let roundingError = 0;
			await forEachSequential(page.page, async (expense) => {
				if (!matchesListFilters(expense, args)) {
					return;
				}
				const effectiveCurrency = await resolveCurrency(expense.accountId);
				if (currency !== null && currency !== effectiveCurrency) {
					throw new ConvexError("EXPENSE_TOTAL_CURRENCY_MISMATCH");
				}
				currency = effectiveCurrency;
				matchedCount += 1;
				// Compensate for floating-point accumulation without rounding individual expenses.
				const adjusted = expense.amount - roundingError;
				const next = amount + adjusted;
				roundingError = next - amount - adjusted;
				amount = next;
			});
			if (!Number.isFinite(amount)) {
				throw new ConvexError("EXPENSE_TOTAL_OUT_OF_RANGE");
			}
			return { amount, currency, matchedCount };
		}),
	returns: v.object({
		amount: v.number(),
		currency: v.union(v.string(), v.null()),
		matchedCount: v.number(),
	}),
});

const appendInlineTags = async (
	ctx: MutationCtx,
	userId: Id<"users">,
	existingIds: readonly Id<"tags">[],
	names: readonly string[] | undefined
): Promise<Id<"tags">[]> => {
	const planned = await planInlineTags(ctx, userId, names);
	const tagIds = [...existingIds];
	await forEachSequential(planned, async (name) => {
		tagIds.push(await insertOwnedTag(ctx, userId, name));
	});
	return tagIds;
};

export const saveStatus = query({
	args: { idempotencyKey: v.string() },
	handler: async (ctx, { idempotencyKey }) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const record = await findIdempotencyRecord(ctx, user._id, idempotencyKey);
			if (
				!record ||
				record.expiresAt <= Date.now() ||
				(record.operation !== "expenses.create" &&
					record.operation !== "expenses.update")
			) {
				return { status: "not_recorded" as const };
			}
			const result: unknown = record.result;
			if (
				typeof result !== "object" ||
				result === null ||
				!("id" in result) ||
				typeof result.id !== "string" ||
				!("revision" in result) ||
				typeof result.revision !== "number" ||
				!Number.isSafeInteger(result.revision) ||
				result.revision < 1
			) {
				throw new ConvexError("INTERNAL_ERROR");
			}
			const expenseId = ctx.db.normalizeId("expenses", result.id);
			if (!expenseId) {
				throw new ConvexError("INTERNAL_ERROR");
			}
			return {
				expenseId,
				operation:
					record.operation === "expenses.create"
						? ("add" as const)
						: ("edit" as const),
				revision: result.revision,
				status: "saved" as const,
			};
		}),
	returns: v.union(
		v.object({ status: v.literal("not_recorded") }),
		v.object({
			expenseId: v.id("expenses"),
			operation: v.union(v.literal("add"), v.literal("edit")),
			revision: v.number(),
			status: v.literal("saved"),
		})
	),
});

export const previewCreate = query({
	args: expenseCreateInputValidator,
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const prepared = await prepareExpenseCreate(ctx, { input: args, user });
			const accountEffects = await presentAccountEffects(
				ctx,
				user,
				prepared.accountId
					? [{ accountId: prepared.accountId, delta: -prepared.amount }]
					: []
			);
			const newTagNames = await planInlineTags(ctx, user._id, args.newTagNames);
			return {
				...presentExpenseProposal(prepared),
				accountEffects,
				...(newTagNames.length > 0 ? { newTagNames } : {}),
				preferredCurrency: getEffectivePreferredCurrency(user.currency),
			};
		}),
	returns: expenseProposalValidator,
});

export const create = mutation({
	args: {
		...expenseCreateInputValidator,
		agent: v.optional(v.boolean()),
		expectedPreferredCurrency: v.optional(v.string()),
		idempotencyKey: v.string(),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const { agent, expectedPreferredCurrency, idempotencyKey, ...input } =
				args;
			const source = resolveCliActionSource(agent);
			return await executeIdempotentMutation(ctx, {
				execute: async () => {
					assertExpectedPreferredCurrency(
						user.currency,
						expectedPreferredCurrency
					);
					const prepared = await prepareExpenseCreate(ctx, { input, user });
					const accountEffects = await presentAccountEffects(
						ctx,
						user,
						prepared.accountId
							? [{ accountId: prepared.accountId, delta: -prepared.amount }]
							: []
					);
					const tagIds = await appendInlineTags(
						ctx,
						user._id,
						prepared.tagIds,
						input.newTagNames
					);
					const expense = await commitExpenseCreate(ctx, {
						prepared: { ...prepared, tagIds },
						source,
						userId: user._id,
					});
					return {
						...(await presentExpense(ctx, expense, user)),
						accountEffects,
						accountSource: prepared.accountSource,
						categorySource: prepared.categorySource,
					};
				},
				key: idempotencyKey,
				operation: "expenses.create",
				request: { ...input, expectedPreferredCurrency, source },
				userId: user._id,
			});
		}),
	returns: expenseCreateResultValidator,
});

export const previewUpdate = query({
	args: {
		...expenseUpdateInputValidator,
		expenseId: v.id("expenses"),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const { expenseId, ...input } = args;
			const prepared = await prepareExpenseUpdate(ctx, {
				expenseId,
				input,
				user,
			});
			const newTagNames = await planInlineTags(
				ctx,
				user._id,
				input.newTagNames
			);
			return {
				accountEffects: await presentAccountEffects(
					ctx,
					user,
					getUpdateBalanceDeltas(prepared)
				),
				after: await presentExpense(ctx, prepared.after, user),
				before: await presentExpense(ctx, prepared.before, user),
				...(newTagNames.length > 0 ? { newTagNames } : {}),
				preferredCurrency: getEffectivePreferredCurrency(user.currency),
			};
		}),
	returns: v.object({
		accountEffects: v.array(accountBalanceEffectValidator),
		after: expenseSummaryValidator,
		before: expenseSummaryValidator,
		newTagNames: v.optional(v.array(v.string())),
		preferredCurrency: v.string(),
	}),
});

export const update = mutation({
	args: {
		...expenseUpdateInputValidator,
		agent: v.optional(v.boolean()),
		expectedPreferredCurrency: v.optional(v.string()),
		expectedRevision: v.number(),
		expenseId: v.id("expenses"),
		idempotencyKey: v.string(),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const {
				agent,
				expectedPreferredCurrency,
				expenseId,
				idempotencyKey,
				...input
			} = args;
			const source = resolveCliActionSource(agent);
			return await executeIdempotentMutation(ctx, {
				execute: async () => {
					assertExpectedPreferredCurrency(
						user.currency,
						expectedPreferredCurrency
					);
					const prepared = await prepareExpenseUpdate(ctx, {
						expenseId,
						input,
						user,
					});
					const accountEffects = await presentAccountEffects(
						ctx,
						user,
						getUpdateBalanceDeltas(prepared)
					);
					if (input.newTagNames?.length) {
						prepared.after.tagIds = await appendInlineTags(
							ctx,
							user._id,
							prepared.after.tagIds ?? [],
							input.newTagNames
						);
					}
					const expense = await commitExpenseUpdate(ctx, prepared, source);
					return {
						...(await presentExpense(ctx, expense, user)),
						accountEffects,
					};
				},
				key: idempotencyKey,
				operation: "expenses.update",
				request: { expenseId, ...input, expectedPreferredCurrency, source },
				userId: user._id,
			});
		}),
	returns: expenseMutationResultValidator,
});

export const previewDelete = mutation({
	args: { expenseId: v.id("expenses") },
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const expense = await requireOwnedExpense(ctx, args.expenseId, user._id);
			const now = Date.now();
			const revision = getRevision(expense.revision);
			const expiresAt = now + DELETION_CONFIRMATION_LIFETIME_MS;
			const accountEffects = await presentAccountEffects(
				ctx,
				user,
				expense.accountId
					? [{ accountId: expense.accountId, delta: expense.amount }]
					: []
			);
			const confirmationToken = await ctx.db.insert(
				"cli_deletion_confirmations",
				{
					createdAt: now,
					expenseId: expense._id,
					expiresAt,
					revision,
					userId: user._id,
				}
			);
			return {
				accountEffects,
				confirmationToken,
				expense: await presentExpense(ctx, expense, user),
				expiresAt: new Date(expiresAt).toISOString(),
				preferredCurrency: getEffectivePreferredCurrency(user.currency),
				revision,
			};
		}),
	returns: v.object({
		accountEffects: v.array(accountBalanceEffectValidator),
		confirmationToken: v.id("cli_deletion_confirmations"),
		expense: expenseSummaryValidator,
		expiresAt: v.string(),
		preferredCurrency: v.string(),
		revision: v.number(),
	}),
});

export const remove = mutation({
	args: {
		agent: v.optional(v.boolean()),
		confirmationToken: v.id("cli_deletion_confirmations"),
		expectedPreferredCurrency: v.optional(v.string()),
		expectedRevision: v.number(),
		expenseId: v.id("expenses"),
		idempotencyKey: v.string(),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const source = resolveCliActionSource(args.agent);
			return await executeIdempotentMutation(ctx, {
				execute: async () => {
					assertExpectedPreferredCurrency(
						user.currency,
						args.expectedPreferredCurrency
					);
					const confirmation = await ctx.db.get(args.confirmationToken);
					if (
						!confirmation ||
						confirmation.userId !== user._id ||
						confirmation.expenseId !== args.expenseId ||
						confirmation.revision !== args.expectedRevision ||
						confirmation.usedAt !== undefined
					) {
						throw new ConvexError("DELETION_CONFIRMATION_INVALID");
					}
					const now = Date.now();
					if (confirmation.expiresAt <= now) {
						throw new ConvexError("DELETION_CONFIRMATION_EXPIRED");
					}
					const expense = await requireOwnedExpense(
						ctx,
						args.expenseId,
						user._id
					);
					assertRevision(
						expense.revision,
						args.expectedRevision,
						"EXPENSE_REVISION_CONFLICT"
					);
					const accountEffects = await presentAccountEffects(
						ctx,
						user,
						expense.accountId
							? [{ accountId: expense.accountId, delta: expense.amount }]
							: []
					);
					const presented = await presentExpense(ctx, expense, user);
					await commitExpenseDelete(ctx, {
						expectedRevision: args.expectedRevision,
						expenseId: args.expenseId,
						source,
						userId: user._id,
					});
					await ctx.db.patch(confirmation._id, { usedAt: now });
					return {
						accountEffects,
						deleted: true as const,
						expense: presented,
					};
				},
				key: args.idempotencyKey,
				operation: "expenses.delete",
				request: {
					confirmationToken: args.confirmationToken,
					expectedPreferredCurrency: args.expectedPreferredCurrency,
					expectedRevision: args.expectedRevision,
					expenseId: args.expenseId,
					source,
				},
				userId: user._id,
			});
		}),
	returns: v.object({
		accountEffects: v.array(accountBalanceEffectValidator),
		deleted: v.literal(true),
		expense: expenseSummaryValidator,
	}),
});
