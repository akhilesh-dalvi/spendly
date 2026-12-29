// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { findCycleForDate } from "../helpers";
import { forEachSequential } from "../lib/async";
import { nextRevision } from "./revisions";

type ReadContext = QueryCtx | MutationCtx;

interface CycleDates {
	/** Exclusive: the day after the last one. */
	endDate: string;
	startDate: string;
}

interface ExpenseMove {
	categoryId?: Id<"categories">;
	cycleId?: Id<"expense_cycles">;
	expense: Doc<"expenses">;
}

/** Expenses on these dates that no cycle holds yet. */
const findUnassignedExpenses = async (
	ctx: ReadContext,
	userId: Id<"users">,
	{ endDate, startDate }: CycleDates
) =>
	await ctx.db
		.query("expenses")
		.withIndex("by_userId_date", (q) =>
			q.eq("userId", userId).gte("date", startDate).lt("date", endDate)
		)
		.filter((q) => q.eq(q.field("cycleId"), undefined))
		.collect();

const normalizeName = (name: string) => name.trim().toLowerCase();

/**
 * Where a cycle's expenses belong once it has these dates: the cycle covering
 * their day, if any. Categories belong to one cycle, so an expense takes the
 * new cycle's category of the same name, or none.
 */
const planLeavingExpenses = async (
	ctx: ReadContext,
	cycle: Doc<"expense_cycles">,
	{ endDate, startDate }: CycleDates
): Promise<ExpenseMove[]> => {
	const expenses = await ctx.db
		.query("expenses")
		.withIndex("by_cycleId", (q) => q.eq("cycleId", cycle._id))
		.collect();
	const moves: ExpenseMove[] = [];
	await forEachSequential(
		expenses.filter(({ date }) => date < startDate || date >= endDate),
		async (expense) => {
			const covering = await findCycleForDate(ctx, cycle.userId, expense.date);
			// Its own old dates may still cover the day.
			if (!covering || covering._id === cycle._id) {
				moves.push({ expense });
				return;
			}
			const category = expense.categoryId
				? await ctx.db.get(expense.categoryId)
				: null;
			const categories = category
				? await ctx.db
						.query("categories")
						.withIndex("by_cycleId", (q) => q.eq("cycleId", covering._id))
						.collect()
				: [];
			moves.push({
				categoryId: categories.find(
					({ name }) =>
						category && normalizeName(name) === normalizeName(category.name)
				)?._id,
				cycleId: covering._id,
				expense,
			});
		}
	);
	return moves;
};

const applyWebCycleMoves = async (ctx: MutationCtx, moves: ExpenseMove[]) => {
	await forEachSequential(moves, async ({ categoryId, cycleId, expense }) => {
		await ctx.db.patch(expense._id, {
			categoryId,
			cycleId,
			lastModifiedSource: "web",
			revision: nextRevision(expense.revision),
		});
	});
};

export const haveDatesChanged = (before: CycleDates, after: CycleDates) =>
	before.startDate !== after.startDate || before.endDate !== after.endDate;

/** Adds the expenses on a cycle's dates that have no cycle yet. */
export const addUnassignedExpenses = async (
	ctx: MutationCtx,
	cycle: Doc<"expense_cycles">
) => {
	const expenses = await findUnassignedExpenses(ctx, cycle.userId, cycle);
	await applyWebCycleMoves(
		ctx,
		expenses.map((expense) => ({ cycleId: cycle._id, expense }))
	);
};

/** Moves out the expenses that the cycle's new dates no longer cover. */
export const moveOutExpenses = async (
	ctx: MutationCtx,
	cycle: Doc<"expense_cycles">,
	dates: CycleDates
) => {
	await applyWebCycleMoves(ctx, await planLeavingExpenses(ctx, cycle, dates));
};

const sumAmounts = (expenses: Doc<"expenses">[]) =>
	expenses.reduce((sum, { amount }) => sum + amount, 0);

/** What saving these dates would do to expenses, before it happens. */
export const previewCycleDates = async (
	ctx: ReadContext,
	userId: Id<"users">,
	dates: CycleDates,
	cycle?: Doc<"expense_cycles">
) => {
	const isUnchanged = cycle !== undefined && !haveDatesChanged(cycle, dates);
	const joining = isUnchanged
		? []
		: await findUnassignedExpenses(ctx, userId, dates);
	const leaving =
		cycle === undefined || isUnchanged
			? []
			: await planLeavingExpenses(ctx, cycle, dates);
	return {
		joining: { amount: sumAmounts(joining), count: joining.length },
		leaving: {
			amount: sumAmounts(leaving.map(({ expense }) => expense)),
			count: leaving.length,
			losingCategory: leaving.filter(
				({ categoryId, expense }) => expense.categoryId && !categoryId
			).length,
		},
	};
};
