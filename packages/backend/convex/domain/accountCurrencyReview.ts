// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.
import { convexToJson, type Infer, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { validateAccountOwnership } from "../helpers";
import { supportedCurrencyValidator } from "./currencies";
import { fingerprintRequest } from "./idempotency";
import { readStoredMoneyEvidence } from "./money";

const ROW_LIMIT = 50;
const reviewMoneyValidator = v.object({
	amount: v.union(v.number(), v.null()),
	currency: v.union(supportedCurrencyValidator, v.null()),
	moneyStatus: v.union(
		v.literal("known"),
		v.literal("unknown"),
		v.literal("unsupported"),
		v.literal("unavailable")
	),
});
const limitation = v.union(
	v.literal("opening_incomplete"),
	v.literal("expense_links_incomplete"),
	v.literal("transfer_counterparts_not_reviewed")
);

export const legacyCurrencyReviewValidator = v.union(
	v.object({
		status: v.union(v.literal("not_legacy"), v.literal("invalid_links")),
	}),
	v.object({ rowLimit: v.number(), status: v.literal("row_limit") }),
	v.object({
		account: v.object({
			current: reviewMoneyValidator,
			opening: reviewMoneyValidator,
		}),
		expenses: v.array(
			v.object({
				date: v.string(),
				id: v.id("expenses"),
				money: reviewMoneyValidator,
			})
		),
		ledger: v.array(
			v.object({
				amount: reviewMoneyValidator,
				balanceAfter: reviewMoneyValidator,
				date: v.string(),
				id: v.id("account_transactions"),
				type: v.string(),
			})
		),
		limitations: v.array(limitation),
		snapshot: v.string(),
		status: v.literal("preview"),
	})
);

const unavailableMoney = {
	amount: null,
	currency: null,
	moneyStatus: "unavailable",
} as const;

function previewMoney(amount: number, currency?: string) {
	const evidence = readStoredMoneyEvidence([amount], currency);
	return evidence.moneyStatus === "unavailable"
		? unavailableMoney
		: { amount, ...evidence };
}

function reviewLimitations(
	account: Doc<"accounts">,
	ledger: Doc<"account_transactions">[],
	expenses: Doc<"expenses">[]
) {
	const limitations: Infer<typeof limitation>[] = [];
	const opening = ledger.filter((row) => row.type === "opening_balance");
	const [openingRow] = opening;
	if (
		opening.length !== 1 ||
		openingRow?.amount !== account.startingBalance ||
		openingRow.balanceAfter !== account.startingBalance
	) {
		limitations.push("opening_incomplete");
	}
	const expenseIds = new Set(expenses.map((row) => row._id));
	const linkedExpenseIds = new Set(
		ledger.flatMap((row) => (row.expenseId ? [row.expenseId] : []))
	);
	if (
		ledger.some((row) => row.type === "expense" && !row.expenseId) ||
		[...linkedExpenseIds].some((id) => !expenseIds.has(id)) ||
		expenses.some((row) => !linkedExpenseIds.has(row._id))
	) {
		limitations.push("expense_links_incomplete");
	}
	if (
		ledger.some(
			(row) =>
				row.transferId ||
				row.type === "transfer_in" ||
				row.type === "transfer_out"
		)
	) {
		limitations.push("transfer_counterparts_not_reviewed");
	}
	return limitations;
}

/** A bounded preview of saved evidence, never a reconciliation or an attestation. */
export async function loadLegacyCurrencyReview(
	ctx: QueryCtx,
	userId: Id<"users">,
	accountId: Id<"accounts">
): Promise<Infer<typeof legacyCurrencyReviewValidator>> {
	const account = await validateAccountOwnership(ctx, accountId, userId);
	if (account.currency !== undefined) {
		return { status: "not_legacy" };
	}
	const ledger = await ctx.db
		.query("account_transactions")
		.withIndex("by_accountId_date_createdAt", (q) =>
			q.eq("accountId", accountId)
		)
		.take(ROW_LIMIT + 1);
	if (ledger.length > ROW_LIMIT) {
		return { rowLimit: ROW_LIMIT, status: "row_limit" };
	}
	const expenses = await ctx.db
		.query("expenses")
		.withIndex("by_accountId", (q) => q.eq("accountId", accountId))
		.take(ROW_LIMIT - ledger.length + 1);
	if (expenses.length + ledger.length > ROW_LIMIT) {
		return { rowLimit: ROW_LIMIT, status: "row_limit" };
	}
	if (
		ledger.some((row) => row.userId !== userId) ||
		expenses.some((row) => row.userId !== userId)
	) {
		return { status: "invalid_links" };
	}
	// The UI discards its local candidate when the raw records change. This
	// fingerprint is not a credential, a saved confirmation, or write evidence.
	const snapshot = await fingerprintRequest(
		convexToJson({ account, expenses, ledger })
	);
	return {
		account: {
			current: previewMoney(account.currentBalance),
			opening: previewMoney(account.startingBalance),
		},
		expenses: expenses.map((row) => ({
			date: row.date,
			id: row._id,
			money:
				row.amount < 0
					? unavailableMoney
					: previewMoney(row.amount, row.currencySnapshot),
		})),
		ledger: ledger.map((row) => ({
			amount: previewMoney(row.amount, row.currencySnapshot),
			balanceAfter: previewMoney(row.balanceAfter, row.currencySnapshot),
			date: row.date,
			id: row._id,
			type: row.type,
		})),
		limitations: reviewLimitations(account, ledger, expenses),
		snapshot,
		status: "preview",
	};
}
