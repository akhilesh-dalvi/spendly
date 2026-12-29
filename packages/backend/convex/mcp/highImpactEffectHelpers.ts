import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { deleteCycleMoneyConfirmation } from "../helpers";
import { forEachSequential } from "../lib/async";
import { applyDatedExpenseEffects } from "./expenseEditEffectHelpers";
import type {
	HighImpactCommand,
	HighImpactResult,
} from "./highImpactContracts";
import type { HighImpactResolution } from "./highImpactResolutionHelpers";
import { nextHighImpactRevision } from "./highImpactValidationHelpers";

const stamp = { lastModifiedSource: "mcp" as const };
const ledgerType = (
	operation: HighImpactCommand["operation"],
	delta: number
) => {
	if (operation === "reconcile_account") {
		return "manual_adjustment" as const;
	}
	return delta < 0 ? ("transfer_out" as const) : ("transfer_in" as const);
};
/** Resolve every effect ID/date before the first write; never normalize or query mid-effect. */
const ledgerEffects = (resolved: HighImpactResolution) =>
	resolved.proposal.balances
		.filter((balance) => balance.delta !== 0)
		.map((balance) => {
			const account = [resolved.account, resolved.toAccount].find(
				(candidate) => candidate?._id === balance.accountId
			);
			const { date } = resolved.proposal;
			if (!account || date === null) {
				throw new Error("High-impact effect plan is incomplete");
			}
			return { accountId: account._id, balance, date };
		});
const applyMoney = async (
	ctx: MutationCtx,
	user: Doc<"users">,
	input: HighImpactCommand,
	resolved: HighImpactResolution,
	result: HighImpactResult,
	now: number
) => {
	if (input.operation === "delete_expense") {
		if (!resolved.expense) {
			throw new Error("Missing resolved expense for deletion");
		}
		result.ledgerTransactionIds = await applyDatedExpenseEffects(
			ctx,
			resolved.expense,
			resolved.proposal.balances,
			now
		);
		return;
	}
	const effects = ledgerEffects(resolved);
	let transferId: Id<"account_transfers"> | undefined;
	if (input.operation === "transfer") {
		if (!(resolved.account && resolved.toAccount && resolved.proposal.date)) {
			throw new Error("High-impact transfer plan is incomplete");
		}
		transferId = await ctx.db.insert("account_transfers", {
			amount: input.amount,
			createdAt: now,
			date: resolved.proposal.date,
			fromAccountId: resolved.account._id,
			note: resolved.proposal.note ?? undefined,
			source: "mcp",
			toAccountId: resolved.toAccount._id,
			userId: user._id,
		});
		result.transferId = transferId;
	}
	await forEachSequential(effects, async ({ balance, accountId, date }) => {
		await ctx.db.patch(accountId, {
			currentBalance: balance.after,
			revision: balance.resultingRevision,
			...stamp,
			updatedAt: now,
		});
		result.ledgerTransactionIds.push(
			await ctx.db.insert("account_transactions", {
				accountId,
				amount: balance.delta,
				balanceAfter: balance.after,
				createdAt: now,
				currencySnapshot: balance.currency,
				date,
				expenseId: resolved.expense?._id,
				note: resolved.proposal.note ?? undefined,
				source: "mcp",
				transferId,
				type: ledgerType(input.operation, balance.delta),
				userId: user._id,
			})
		);
	});
};
const applyExpenseAssignments = async (
	ctx: MutationCtx,
	input: HighImpactCommand,
	resolved: HighImpactResolution
) => {
	await forEachSequential(resolved.expenses, async (expense) => {
		const revision = nextHighImpactRevision(expense.revision);
		if (input.operation === "delete_category") {
			await ctx.db.patch(expense._id, {
				categoryId: undefined,
				revision,
				...stamp,
			});
		}
		if (input.operation === "delete_tag") {
			await ctx.db.patch(expense._id, {
				revision,
				tagIds: expense.tagIds?.filter((tagId) => tagId !== resolved.tag?._id),
				...stamp,
			});
		}
	});
};
const applyCategoryAssignments = async (
	ctx: MutationCtx,
	input: HighImpactCommand,
	resolved: HighImpactResolution
) => {
	await forEachSequential(resolved.categories, async (category) => {
		if (input.operation === "delete_cycle") {
			await ctx.db.delete(category._id);
		}
		if (input.operation === "delete_category_type") {
			await ctx.db.patch(category._id, {
				categoryTypeId: undefined,
				revision: nextHighImpactRevision(category.revision),
				...stamp,
			});
		}
	});
};
const deleteTarget = async (
	ctx: MutationCtx,
	operation: HighImpactCommand["operation"],
	resolved: HighImpactResolution
) => {
	switch (operation) {
		case "delete_expense":
			if (resolved.expense) {
				await ctx.db.delete(resolved.expense._id);
			}
			break;
		case "delete_cycle":
			if (resolved.cycle) {
				await ctx.db.delete(resolved.cycle._id);
			}
			break;
		case "delete_category":
			if (resolved.category) {
				await ctx.db.delete(resolved.category._id);
			}
			break;
		case "delete_category_type":
			if (resolved.categoryType) {
				await ctx.db.delete(resolved.categoryType._id);
			}
			break;
		case "delete_tag":
			if (resolved.tag) {
				await ctx.db.delete(resolved.tag._id);
			}
			break;
		case "delete_account_type":
			if (resolved.accountType) {
				await ctx.db.delete(resolved.accountType._id);
			}
			break;
		default:
			break;
	}
};
const applyArchive = async (
	ctx: MutationCtx,
	input: HighImpactCommand,
	resolved: HighImpactResolution,
	now: number
) => {
	if (resolved.proposal.archive?.before === resolved.proposal.archive?.after) {
		return;
	}
	if (input.operation === "set_account_archived" && resolved.account) {
		await ctx.db.patch(resolved.account._id, {
			isArchived: input.isArchived,
			revision: nextHighImpactRevision(resolved.account.revision),
			...stamp,
			updatedAt: now,
		});
	}
	if (input.operation === "set_account_type_archived" && resolved.accountType) {
		await ctx.db.patch(resolved.accountType._id, {
			isArchived: input.isArchived,
			revision: nextHighImpactRevision(resolved.accountType.revision),
			...stamp,
			updatedAt: now,
		});
	}
};
/** Called only after complete validation and approval; never catch an exception after effects. */
export const applyHighImpact = async (
	ctx: MutationCtx,
	user: Doc<"users">,
	input: HighImpactCommand,
	resolved: HighImpactResolution,
	now: number
): Promise<HighImpactResult> => {
	const { proposal } = resolved;
	const result: HighImpactResult = {
		affectedCategories: proposal.counts.affectedCategories,
		affectedExpenses: proposal.counts.affectedExpenses,
		changed: proposal.changed,
		deletedCategories: proposal.counts.deletedCategories,
		ledgerTransactionIds: [],
		source: "mcp",
		transferId: null,
	};
	if (!proposal.changed) {
		return result;
	}
	if (input.operation === "delete_cycle" && resolved.cycle) {
		await deleteCycleMoneyConfirmation(ctx, resolved.cycle);
	}
	await applyMoney(ctx, user, input, resolved, result, now);
	if (proposal.defaultAccount.cleared) {
		await ctx.db.patch(user._id, {
			defaultAccountId: undefined,
			mcpPreferencesRevision: nextHighImpactRevision(
				user.mcpPreferencesRevision
			),
		});
	}
	await applyExpenseAssignments(ctx, input, resolved);
	await applyCategoryAssignments(ctx, input, resolved);
	await deleteTarget(ctx, input.operation, resolved);
	await applyArchive(ctx, input, resolved, now);
	return result;
};
