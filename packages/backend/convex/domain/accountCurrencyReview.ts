// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.
import { ConvexError, convexToJson, type Infer, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { validateAccountOwnership } from "../helpers";
import { compareAccountCurrency } from "./accountCurrencyComparison";
import {
	type SupportedCurrency,
	supportedCurrencyValidator,
} from "./currencies";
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

const reviewUnavailableValidator = v.union(
	v.object({
		status: v.union(v.literal("not_legacy"), v.literal("invalid_links")),
	}),
	v.object({ rowLimit: v.number(), status: v.literal("row_limit") })
);
const evidenceValidator = v.object({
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
});
const legacyCurrencyEvidenceValidator = v.union(
	reviewUnavailableValidator,
	evidenceValidator
);
const confirmationValidator = v.union(
	v.null(),
	v.object({ status: v.literal("stale") }),
	v.object({
		confirmedAt: v.number(),
		currency: supportedCurrencyValidator,
		status: v.literal("current"),
	})
);
export const legacyCurrencyReviewValidator = v.union(
	reviewUnavailableValidator,
	evidenceValidator.extend({
		confirmation: confirmationValidator,
		reviewVersion: v.string(),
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
async function loadLegacyCurrencyEvidence(
	ctx: QueryCtx,
	userId: Id<"users">,
	accountId: Id<"accounts">
): Promise<Infer<typeof legacyCurrencyEvidenceValidator>> {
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

async function reviewState(
	ctx: QueryCtx,
	userId: Id<"users">,
	accountId: Id<"accounts">
) {
	const evidence = await loadLegacyCurrencyEvidence(ctx, userId, accountId);
	if (evidence.status !== "preview") {
		return { previous: null, view: evidence };
	}
	const previous = await ctx.db
		.query("account_currency_confirmations")
		.withIndex("by_userId_accountId", (q) =>
			q.eq("userId", userId).eq("accountId", accountId)
		)
		.unique();
	let confirmation: Infer<typeof confirmationValidator> = null;
	if (previous) {
		confirmation =
			previous.snapshot === evidence.snapshot &&
			compareAccountCurrency(evidence, previous.currency).canConfirm
				? {
						confirmedAt: previous.confirmedAt,
						currency: previous.currency,
						status: "current",
					}
				: { status: "stale" };
	}
	// Include the previous declaration so an older view cannot overwrite a newer one.
	const reviewVersion = await fingerprintRequest({
		previous,
		purpose: "account_currency_display_v1",
		snapshot: evidence.snapshot,
	});
	return { previous, view: { ...evidence, confirmation, reviewVersion } };
}

export async function loadLegacyCurrencyReview(
	ctx: QueryCtx,
	userId: Id<"users">,
	accountId: Id<"accounts">
): Promise<Infer<typeof legacyCurrencyReviewValidator>> {
	return (await reviewState(ctx, userId, accountId)).view;
}

export async function saveLegacyCurrencyConfirmation(
	ctx: MutationCtx,
	userId: Id<"users">,
	{
		accountId,
		currency,
		reviewVersion,
	}: {
		accountId: Id<"accounts">;
		currency: SupportedCurrency;
		reviewVersion: string;
	}
): Promise<null> {
	const { previous, view } = await reviewState(ctx, userId, accountId);
	if (view.status !== "preview" || view.reviewVersion !== reviewVersion) {
		throw new ConvexError("LEGACY_CURRENCY_REVIEW_STALE");
	}
	if (!compareAccountCurrency(view, currency).canConfirm) {
		throw new ConvexError("LEGACY_CURRENCY_CONFIRMATION_BLOCKED");
	}
	if (
		view.confirmation?.status === "current" &&
		view.confirmation.currency === currency
	) {
		return null;
	}
	const saved = {
		accountId,
		confirmedAt: Date.now(),
		currency,
		snapshot: view.snapshot,
		userId,
	};
	if (previous) {
		await ctx.db.patch(previous._id, saved);
	} else {
		await ctx.db.insert("account_currency_confirmations", saved);
	}
	return null;
}
