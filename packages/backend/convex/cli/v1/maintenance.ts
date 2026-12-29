import { v } from "convex/values";
import type { Id } from "../../_generated/dataModel";
import { internalMutation } from "../../_generated/server";
import { withoutStoredAccountCurrency } from "../../domain/accountOperations";
import { getNextLocalDate } from "../../domain/dates";
import { normalizeSpentOnForSearch } from "../../domain/expenseOperations";
import { nextRevision } from "../../domain/revisions";
import { checkCycleOverlap } from "../../helpers";
import { forEachSequential } from "../../lib/async";

const MAXIMUM_CLEANUP_BATCH_SIZE = 500;
const MIGRATION_PAGE_SIZE = 100;

const migrationResultValidator = v.object({
	continueCursor: v.union(v.string(), v.null()),
	isDone: v.boolean(),
	updated: v.number(),
});

export const initializeExpenseRevisions = internalMutation({
	args: { cursor: v.optional(v.string()) },
	handler: async (ctx, args) => {
		const page = await ctx.db.query("expenses").paginate({
			cursor: args.cursor ?? null,
			numItems: MIGRATION_PAGE_SIZE,
		});
		let updated = 0;
		await forEachSequential(page.page, async (expense) => {
			if (expense.revision === undefined) {
				await ctx.db.patch(expense._id, { revision: 1 });
				updated += 1;
			}
		});
		return {
			continueCursor: page.isDone ? null : page.continueCursor,
			isDone: page.isDone,
			updated,
		};
	},
	returns: migrationResultValidator,
});

export const initializeExpenseSearchFields = internalMutation({
	args: { cursor: v.optional(v.string()) },
	handler: async (ctx, args) => {
		const page = await ctx.db.query("expenses").paginate({
			cursor: args.cursor ?? null,
			numItems: MIGRATION_PAGE_SIZE,
		});
		let updated = 0;
		await forEachSequential(page.page, async (expense) => {
			const normalizedSpentOn = normalizeSpentOnForSearch(expense.spentOn);
			if (expense.normalizedSpentOn !== normalizedSpentOn) {
				await ctx.db.patch(expense._id, { normalizedSpentOn });
				updated += 1;
			}
		});
		return {
			continueCursor: page.isDone ? null : page.continueCursor,
			isDone: page.isDone,
			updated,
		};
	},
	returns: migrationResultValidator,
});

export const removeAccountCurrencies = internalMutation({
	args: { cursor: v.optional(v.string()) },
	handler: async (ctx, args) => {
		const page = await ctx.db.query("accounts").paginate({
			cursor: args.cursor ?? null,
			numItems: MIGRATION_PAGE_SIZE,
		});
		let updated = 0;
		await forEachSequential(page.page, async (account) => {
			if ("currency" in account) {
				const { _creationTime, _id, ...fields } =
					withoutStoredAccountCurrency(account);
				await ctx.db.replace(_id, fields);
				updated += 1;
			}
		});
		return {
			continueCursor: page.isDone ? null : page.continueCursor,
			isDone: page.isDone,
			updated,
		};
	},
	returns: migrationResultValidator,
});

export const initializeAccountRevisions = internalMutation({
	args: { cursor: v.optional(v.string()) },
	handler: async (ctx, args) => {
		const page = await ctx.db.query("accounts").paginate({
			cursor: args.cursor ?? null,
			numItems: MIGRATION_PAGE_SIZE,
		});
		let updated = 0;
		await forEachSequential(page.page, async (account) => {
			if (account.revision === undefined) {
				await ctx.db.patch(account._id, { revision: 1 });
				updated += 1;
			}
		});
		return {
			continueCursor: page.isDone ? null : page.continueCursor,
			isDone: page.isDone,
			updated,
		};
	},
	returns: migrationResultValidator,
});

/**
 * The web form used to save a cycle's last day as its exclusive end, leaving
 * that day out. Adds the day back where it is clearly missing, and assigns the
 * expenses that fell on it. With `apply: false` it only lists the changes.
 *
 * Run once, soon after the web form is fixed: a cycle meant to stop a day
 * before the end of the month looks the same as an old one.
 */
export const restoreCycleLastDays = internalMutation({
	args: { apply: v.boolean(), cursor: v.optional(v.string()) },
	handler: async (ctx, args) => {
		const page = await ctx.db.query("expense_cycles").paginate({
			cursor: args.cursor ?? null,
			numItems: MIGRATION_PAGE_SIZE,
		});
		const changes: {
			cycleId: Id<"expense_cycles">;
			endDate: string;
			expenses: number;
			newEndDate: string;
			startDate: string;
		}[] = [];
		const needsReview: Id<"expense_cycles">[] = [];
		await forEachSequential(page.page, async (cycle) => {
			const { endDate, startDate, userId } = cycle;
			// The CLI has always asked for an exclusive end.
			if (
				[cycle.createdSource, cycle.lastModifiedSource].some(
					(source) => source !== undefined && source !== "web"
				)
			) {
				return;
			}
			const newEndDate = getNextLocalDate(endDate);
			if (
				await checkCycleOverlap(ctx, userId, startDate, newEndDate, cycle._id)
			) {
				return;
			}
			const orphans = await ctx.db
				.query("expenses")
				.withIndex("by_userId_date", (q) =>
					q.eq("userId", userId).eq("date", endDate)
				)
				.filter((q) => q.eq(q.field("cycleId"), undefined))
				.collect();
			const isWholeMonths =
				startDate.endsWith("-01") && newEndDate.endsWith("-01");
			const nextCycle = await ctx.db
				.query("expense_cycles")
				.withIndex("by_userId_dates", (q) =>
					q.eq("userId", userId).eq("startDate", newEndDate)
				)
				.first();
			if (!(isWholeMonths || nextCycle)) {
				if (orphans.length > 0) {
					needsReview.push(cycle._id);
				}
				return;
			}
			changes.push({
				cycleId: cycle._id,
				endDate,
				expenses: orphans.length,
				newEndDate,
				startDate,
			});
			if (!args.apply) {
				return;
			}
			await ctx.db.patch(cycle._id, {
				endDate: newEndDate,
				revision: nextRevision(cycle.revision),
			});
			await forEachSequential(orphans, async (expense) => {
				await ctx.db.patch(expense._id, {
					cycleId: cycle._id,
					revision: nextRevision(expense.revision),
				});
			});
		});
		return {
			changes,
			continueCursor: page.isDone ? null : page.continueCursor,
			isDone: page.isDone,
			needsReview,
		};
	},
	returns: v.object({
		changes: v.array(
			v.object({
				cycleId: v.id("expense_cycles"),
				endDate: v.string(),
				expenses: v.number(),
				newEndDate: v.string(),
				startDate: v.string(),
			})
		),
		continueCursor: v.union(v.string(), v.null()),
		isDone: v.boolean(),
		/** Not clear whether these miss a day, but an expense sits on it. */
		needsReview: v.array(v.id("expense_cycles")),
	}),
});

export const cleanupExpired = internalMutation({
	args: { now: v.optional(v.number()) },
	handler: async (ctx, args) => {
		const now = args.now ?? Date.now();
		const [
			idempotencyRecords,
			deletionConfirmations,
			cycleDeletionConfirmations,
			categoryDeletionConfirmations,
			categoryTypeDeletionConfirmations,
			accountTypeDeletionConfirmations,
			tagDeletionConfirmations,
		] = await Promise.all([
			ctx.db
				.query("cli_idempotency")
				.withIndex("by_expiresAt", (queryBuilder) =>
					queryBuilder.lt("expiresAt", now)
				)
				.take(MAXIMUM_CLEANUP_BATCH_SIZE),
			ctx.db
				.query("cli_deletion_confirmations")
				.withIndex("by_expiresAt", (queryBuilder) =>
					queryBuilder.lt("expiresAt", now)
				)
				.take(MAXIMUM_CLEANUP_BATCH_SIZE),
			ctx.db
				.query("cli_cycle_deletion_confirmations")
				.withIndex("by_expiresAt", (queryBuilder) =>
					queryBuilder.lt("expiresAt", now)
				)
				.take(MAXIMUM_CLEANUP_BATCH_SIZE),
			ctx.db
				.query("cli_category_deletion_confirmations")
				.withIndex("by_expiresAt", (q) => q.lt("expiresAt", now))
				.take(MAXIMUM_CLEANUP_BATCH_SIZE),
			ctx.db
				.query("cli_category_type_deletion_confirmations")
				.withIndex("by_expiresAt", (q) => q.lt("expiresAt", now))
				.take(MAXIMUM_CLEANUP_BATCH_SIZE),
			ctx.db
				.query("cli_account_type_deletion_confirmations")
				.withIndex("by_expiresAt", (q) => q.lt("expiresAt", now))
				.take(MAXIMUM_CLEANUP_BATCH_SIZE),
			ctx.db
				.query("cli_tag_deletion_confirmations")
				.withIndex("by_expiresAt", (q) => q.lt("expiresAt", now))
				.take(MAXIMUM_CLEANUP_BATCH_SIZE),
		]);
		await forEachSequential(
			[
				...idempotencyRecords,
				...deletionConfirmations,
				...cycleDeletionConfirmations,
				...categoryDeletionConfirmations,
				...categoryTypeDeletionConfirmations,
				...accountTypeDeletionConfirmations,
				...tagDeletionConfirmations,
			],
			async (record) => {
				await ctx.db.delete(record._id);
			}
		);
		return {
			deletionConfirmations:
				deletionConfirmations.length +
				cycleDeletionConfirmations.length +
				categoryDeletionConfirmations.length +
				categoryTypeDeletionConfirmations.length +
				accountTypeDeletionConfirmations.length +
				tagDeletionConfirmations.length,
			idempotencyRecords: idempotencyRecords.length,
		};
	},
	returns: v.object({
		deletionConfirmations: v.number(),
		idempotencyRecords: v.number(),
	}),
});
