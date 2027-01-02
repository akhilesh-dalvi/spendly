import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { normalizeSpentOnForSearch } from "../domain/expenseOperations";
import { sumLedgerAmounts } from "../domain/money";
import { forEachSequential } from "../lib/async";
import type { ExpenseEditProposal } from "./expenseEditContracts";
import { createExpenseTags } from "./expenseInlineTagHelpers";

type ExpensePatch = Partial<
	Pick<
		Doc<"expenses">,
		| "amount"
		| "date"
		| "accountId"
		| "categoryId"
		| "cycleId"
		| "spentOn"
		| "normalizedSpentOn"
		| "tagIds"
		| "revision"
		| "lastModifiedSource"
	>
>;
const optionalId = <T extends "accounts" | "categories" | "expense_cycles">(
	ctx: MutationCtx,
	table: T,
	reference: { id: string } | null
): Id<T> | undefined => {
	if (!reference) {
		return undefined;
	}
	const id = ctx.db.normalizeId(table, reference.id);
	if (!id) {
		throw new Error("Missing resolved expense edit reference");
	}
	return id;
};
const expensePatch = (
	ctx: MutationCtx,
	proposal: ExpenseEditProposal,
	createdTagIds: Id<"tags">[]
): ExpensePatch => {
	const patch: ExpensePatch = {
		lastModifiedSource: "mcp",
		revision: proposal.after.revision,
	};
	for (const field of proposal.changedFields) {
		switch (field) {
			case "amount":
				patch.amount = proposal.after.amount;
				break;
			case "date":
				patch.date = proposal.after.date;
				break;
			case "note":
				patch.spentOn = proposal.after.note ?? undefined;
				patch.normalizedSpentOn = normalizeSpentOnForSearch(patch.spentOn);
				break;
			case "accountId":
				patch.accountId = optionalId(ctx, "accounts", proposal.after.account);
				break;
			case "categoryId":
				patch.categoryId = optionalId(
					ctx,
					"categories",
					proposal.after.category
				);
				break;
			case "cycleId":
				patch.cycleId = optionalId(ctx, "expense_cycles", proposal.after.cycle);
				break;
			case "tagIds":
				patch.tagIds = proposal.after.tags.map((tag) => {
					const id = ctx.db.normalizeId("tags", tag.id);
					if (!id) {
						throw new Error("Missing resolved edit tag ID");
					}
					return id;
				});
				patch.tagIds.push(...createdTagIds);
				break;
			default:
				throw new Error("Unknown expense edit field");
		}
	}
	return patch;
};
/** Apply the freshly revalidated plan; append, never rewrite, prior ledger entries. */
export const applyDatedExpenseEffects = async (
	ctx: MutationCtx,
	expense: Doc<"expenses">,
	balances: ExpenseEditProposal["balances"],
	now: number
) => {
	const effects = balances.map((effect) => {
		const accountId = ctx.db.normalizeId("accounts", effect.accountId);
		if (!(accountId && effect.ledgerEntries?.length)) {
			throw new Error("Dated expense effect plan is incomplete");
		}
		return { accountId, effect, ledgerEntries: effect.ledgerEntries };
	});
	const ids: Id<"account_transactions">[] = [];
	await forEachSequential(
		effects,
		async ({ accountId, effect, ledgerEntries }) => {
			let balanceAfter = effect.before;
			await forEachSequential(ledgerEntries, async ({ amount, date }) => {
				balanceAfter = sumLedgerAmounts([balanceAfter, amount]);
				ids.push(
					await ctx.db.insert("account_transactions", {
						accountId,
						amount,
						balanceAfter,
						createdAt: now,
						currencySnapshot: effect.currency,
						date,
						expenseId: expense._id,
						source: "mcp",
						type: "expense",
						userId: expense.userId,
					})
				);
			});
			if (balanceAfter !== effect.after) {
				throw new Error(
					"Dated expense effects do not match the reviewed balance"
				);
			}
			await ctx.db.patch(accountId, {
				currentBalance: balanceAfter,
				lastModifiedSource: "mcp",
				revision: effect.resultingRevision,
				updatedAt: now,
			});
		}
	);
	return ids;
};

/** No catches: expense, exact balances, appended ledger, receipt and audit must roll back together. */
export const applyExpenseEdit = async (
	ctx: MutationCtx,
	expense: Doc<"expenses">,
	proposal: ExpenseEditProposal,
	now: number
) => {
	const createdTagIds = await createExpenseTags(
		ctx,
		expense.userId,
		proposal.newTagNames,
		now
	);
	if (proposal.changed) {
		await ctx.db.patch(expense._id, expensePatch(ctx, proposal, createdTagIds));
	}
	const ledgerTransactionIds = await applyDatedExpenseEffects(
		ctx,
		expense,
		proposal.balances,
		now
	);
	return {
		changed: proposal.changed,
		...(createdTagIds.length ? { createdTagIds } : {}),
		expenseId: expense._id,
		ledgerTransactionIds,
		revision: proposal.after.revision,
		source: "mcp" as const,
	};
};
