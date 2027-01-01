import { ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { ActionSource } from "./domain/actionSource";
import { resolvePreferredCurrency } from "./domain/currencies";
import { sumNativeAmounts } from "./domain/money";
import { nextRevision } from "./domain/revisions";

export async function getCurrentUser(ctx: QueryCtx | MutationCtx) {
	const identity = await ctx.auth.getUserIdentity();
	if (!identity) {
		throw new ConvexError("UNAUTHENTICATED");
	}

	const user = await ctx.db
		.query("users")
		.withIndex("by_clerkId", (q) => q.eq("clerkId", identity.subject))
		.unique();

	if (!user || user.deletedAt !== undefined) {
		throw new ConvexError("User not found");
	}

	return user;
}

export async function getCurrentUserOrNull(ctx: QueryCtx | MutationCtx) {
	const identity = await ctx.auth.getUserIdentity();
	if (!identity) {
		return null;
	}

	const user = await ctx.db
		.query("users")
		.withIndex("by_clerkId", (q) => q.eq("clerkId", identity.subject))
		.unique();
	return user?.deletedAt === undefined ? user : null;
}

export async function findCycleForDate(
	ctx: QueryCtx | MutationCtx,
	userId: Id<"users">,
	date: string
) {
	const latestStartedCycle = await ctx.db
		.query("expense_cycles")
		.withIndex("by_userId_dates", (q) =>
			q.eq("userId", userId).lte("startDate", date)
		)
		.order("desc")
		.first();
	return latestStartedCycle && latestStartedCycle.endDate > date
		? latestStartedCycle
		: null;
}

export async function validateCycleOwnership(
	ctx: QueryCtx | MutationCtx,
	cycleId: Id<"expense_cycles">,
	userId: Id<"users">
) {
	const cycle = await ctx.db.get(cycleId);
	if (!cycle || cycle.userId !== userId) {
		throw new ConvexError("UNAUTHORIZED");
	}
	return cycle;
}

export async function validateCategoryOwnership(
	ctx: QueryCtx | MutationCtx,
	categoryId: Id<"categories">,
	userId: Id<"users">
) {
	const category = await ctx.db.get(categoryId);
	if (!category || category.userId !== userId) {
		throw new ConvexError("UNAUTHORIZED");
	}
	return category;
}

export async function validateAccountOwnership(
	ctx: QueryCtx | MutationCtx,
	accountId: Id<"accounts">,
	userId: Id<"users">
) {
	const account = await ctx.db.get(accountId);
	if (!account || account.userId !== userId) {
		throw new ConvexError("UNAUTHORIZED");
	}
	return account;
}

export async function applyAccountBalanceChange(
	ctx: MutationCtx,
	args: {
		userId: Id<"users">;
		accountId: Id<"accounts">;
		type: Doc<"account_transactions">["type"];
		amount: number;
		date: string;
		note?: string;
		resultingBalance?: number;
		expenseId?: Id<"expenses">;
		transferId?: Id<"account_transfers">;
		allowArchived?: boolean;
		source: ActionSource;
	}
) {
	const account = await validateAccountOwnership(
		ctx,
		args.accountId,
		args.userId
	);

	if (account.isArchived && !args.allowArchived) {
		throw new ConvexError("ACCOUNT_ARCHIVED");
	}

	const user = await ctx.db.get(args.userId);
	const currencySnapshot = resolvePreferredCurrency(user?.currency);
	// An adjustment sets a target balance, not a reconstructed float sum.
	const balanceAfter =
		args.resultingBalance ??
		sumNativeAmounts([account.currentBalance, args.amount]);
	await ctx.db.patch(args.accountId, {
		currentBalance: balanceAfter,
		lastModifiedSource: args.source,
		revision: nextRevision(account.revision),
		updatedAt: Date.now(),
	});

	return await ctx.db.insert("account_transactions", {
		accountId: args.accountId,
		amount: args.amount,
		balanceAfter,
		createdAt: Date.now(),
		currencySnapshot,
		date: args.date,
		expenseId: args.expenseId,
		note: args.note,
		source: args.source,
		transferId: args.transferId,
		type: args.type,
		userId: args.userId,
	});
}

export async function checkCycleOverlap(
	ctx: QueryCtx | MutationCtx,
	userId: Id<"users">,
	startDate: string,
	endDate: string,
	excludeCycleId?: Id<"expense_cycles">
) {
	const cycles = await ctx.db
		.query("expense_cycles")
		.withIndex("by_userId", (q) => q.eq("userId", userId))
		.collect();

	return (
		cycles.find((c) => {
			if (excludeCycleId && c._id === excludeCycleId) {
				return false;
			}
			return startDate < c.endDate && c.startDate < endDate;
		}) ?? null
	);
}
