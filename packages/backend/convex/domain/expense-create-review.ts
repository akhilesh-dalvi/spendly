import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
	validateAccountOwnership,
	validateCategoryOwnership,
} from "../helpers";
import type { PreparedExpenseCreate } from "./expenseOperations";
import { fingerprintRequest } from "./idempotency";

const MAX_REVIEW_CATEGORY_EXPENSES = 5000;

async function projectCategory(
	ctx: QueryCtx | MutationCtx,
	user: Doc<"users">,
	prepared: PreparedExpenseCreate
) {
	if (!prepared.categoryId) {
		return null;
	}
	const category = await validateCategoryOwnership(
		ctx,
		prepared.categoryId,
		user._id
	);
	const expenses = await ctx.db
		.query("expenses")
		.withIndex("by_categoryId", (q) => q.eq("categoryId", category._id))
		.take(MAX_REVIEW_CATEGORY_EXPENSES + 1);
	// Never present a capped sum as the category total. Quick save doesn't need
	// this projection and remains available.
	if (expenses.length > MAX_REVIEW_CATEGORY_EXPENSES) {
		throw new ConvexError("RESOURCE_LIMIT_EXCEEDED");
	}
	const spentBefore = expenses.reduce(
		(sum, expense) =>
			expense.userId === user._id && expense.cycleId === prepared.cycleId
				? sum + expense.amount
				: sum,
		0
	);
	return {
		name: category.name,
		plannedAmount: category.plannedAmount,
		spentAfter: spentBefore + prepared.amount,
		spentBefore,
	};
}

export async function projectExpenseCreateReview(
	ctx: QueryCtx | MutationCtx,
	user: Doc<"users">,
	prepared: PreparedExpenseCreate
) {
	const [account, category, cycle, tags] = await Promise.all([
		prepared.accountId
			? validateAccountOwnership(ctx, prepared.accountId, user._id)
			: null,
		projectCategory(ctx, user, prepared),
		prepared.cycleId ? ctx.db.get(prepared.cycleId) : null,
		Promise.all(prepared.tagIds.map((id) => ctx.db.get(id))),
	]);
	const review = {
		account: account && {
			balanceAfter: account.currentBalance - prepared.amount,
			balanceBefore: account.currentBalance,
			name: account.name,
		},
		amount: prepared.amount,
		category,
		categorySource: prepared.categorySource,
		currency: prepared.currency,
		cycleName: cycle?.name,
		date: prepared.date,
		preferredCurrency: user.currency?.trim().toUpperCase() || "USD",
		spentOn: prepared.spentOn,
		tagNames: tags.flatMap((tag) => (tag ? [tag.name] : [])),
	};
	return {
		...review,
		snapshot: await fingerprintRequest({
			accountRevision: account?.revision,
			cycleRevision: cycle?.revision,
			defaultAccountId: user.defaultAccountId,
			prepared,
			review,
		}),
	};
}
