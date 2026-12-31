import { ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { ActionSource } from "./domain/actionSource";
import type { SupportedCurrency } from "./domain/currencies";
import { sumDerivedAmounts, verifyCurrency, verifyMoney } from "./domain/money";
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

/** Remove report-only evidence in the same transaction as an owned cycle deletion. */
export async function deleteCycleMoneyConfirmation(
	ctx: MutationCtx,
	cycle: Doc<"expense_cycles">
) {
	const confirmation = await ctx.db
		.query("mcp_cycle_money_confirmations")
		.withIndex("by_userId_cycleId", (q) =>
			q.eq("userId", cycle.userId).eq("cycleId", cycle._id)
		)
		.unique();
	if (confirmation) {
		await ctx.db.delete(confirmation._id);
	}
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

/** Optional evidence for legacy writers: unsupported/unknown money stays unknown. */
export function getVerifiedCurrencySnapshot(
	currency: string | undefined,
	amounts: readonly number[]
): SupportedCurrency | undefined {
	try {
		const verified = verifyCurrency(
			currency?.trim().toUpperCase() || undefined
		);
		for (const amount of amounts) {
			verifyMoney({ amount, currency: verified });
		}
		return verified;
	} catch (error) {
		if (error instanceof ConvexError) {
			return undefined;
		}
		throw error;
	}
}

interface AccountBalanceEntry {
	amount: number;
	date: string;
	expenseId?: Id<"expenses">;
	note?: string;
	source: ActionSource;
	transferId?: Id<"account_transfers">;
	type: Doc<"account_transactions">["type"];
}

export async function applyAccountBalanceChange(
	ctx: MutationCtx,
	args: AccountBalanceEntry & {
		userId: Id<"users">;
		accountId: Id<"accounts">;
		allowArchived?: boolean;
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

	let balanceAfter = account.currentBalance + args.amount;
	let currencySnapshot: SupportedCurrency | undefined;
	if (account.currency !== undefined) {
		const user = await ctx.db.get(args.userId);
		const expense = args.expenseId ? await ctx.db.get(args.expenseId) : null;
		const recordedCurrency = getVerifiedCurrencySnapshot(account.currency, [
			account.currentBalance,
			args.amount,
		]);
		const preferredCurrency = getVerifiedCurrencySnapshot(user?.currency, [
			args.amount,
		]);
		// Use exact cents only when both inputs already carry compatible evidence.
		// Otherwise keep native arithmetic without relabeling an unknown balance.
		if (
			recordedCurrency !== undefined &&
			account.currency === recordedCurrency &&
			recordedCurrency === preferredCurrency &&
			(!args.expenseId ||
				(expense?.userId === args.userId &&
					expense.currencySnapshot === recordedCurrency))
		) {
			try {
				balanceAfter = sumDerivedAmounts(
					[account.currentBalance, args.amount],
					recordedCurrency
				);
				currencySnapshot = recordedCurrency;
			} catch (error) {
				if (!(error instanceof ConvexError)) {
					throw error;
				}
				// Native writes still allow legacy precision and amounts outside
				// the MCP safe-money range; such results have no verified unit.
			}
		}
	}
	return await recordAccountBalanceChange(ctx, account, args, {
		balanceAfter,
		currencySnapshot,
	});
}

/** Persist both sides of a balance change already checked in this mutation. */
export async function recordAccountBalanceChange(
	ctx: MutationCtx,
	account: Doc<"accounts">,
	args: AccountBalanceEntry,
	change: { balanceAfter: number; currencySnapshot?: SupportedCurrency }
) {
	const { balanceAfter, currencySnapshot } = change;
	await ctx.db.patch(account._id, {
		currency: currencySnapshot,
		currentBalance: balanceAfter,
		lastModifiedSource: args.source,
		revision: nextRevision(account.revision),
		updatedAt: Date.now(),
	});

	return await ctx.db.insert("account_transactions", {
		accountId: account._id,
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
		userId: account.userId,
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
