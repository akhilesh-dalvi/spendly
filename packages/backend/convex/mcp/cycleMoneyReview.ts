import { v } from "convex/values";
import type { QueryCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";
import { fingerprintRequest } from "../domain/idempotency";
import { reportsEnabled } from "./config";
import {
	cycleMoneyGaps,
	cycleMoneySnapshot,
	savedCycleConfirmation,
	withCycleCurrency,
} from "./cycleMoneyEvidence";
import {
	CYCLE_MONEY_REVIEW_LIMIT,
	cycleMoneyCurrencySchema,
	cycleMoneyHashSchema,
	cycleMoneyReviewSchema,
} from "./cycleMoneyReviewContracts";
import { fail } from "./errors";
import { boundExpenseResult, parseExpenseInput } from "./expenseReadHelpers";
import { requireExistingWebUser } from "./oauth";
import { reportMetrics } from "./reportMoneyHelpers";
import {
	cycleSources,
	loadReportSource,
	ownedSourceCycle,
} from "./reportSourceHelpers";

const reviewState = async (ctx: QueryCtx, cycleId: string) => {
	if (!reportsEnabled()) {
		return fail("FEATURE_NOT_ENABLED");
	}
	const user = await requireExistingWebUser(ctx);
	if (cycleId.length === 0 || cycleId.length > 200) {
		return fail("INVALID_INPUT");
	}
	const source = await loadReportSource(ctx, user._id);
	const cycle = ownedSourceCycle(source, cycleId);
	const selected = cycleSources(source, cycle._id);
	const gaps = cycleMoneyGaps(selected.expenses, selected.categories);
	if (
		gaps.missingExpenses.length + gaps.missingPlans.length >
		CYCLE_MONEY_REVIEW_LIMIT
	) {
		return fail("RESOURCE_LIMIT_EXCEEDED");
	}
	const sourceHash = await cycleMoneySnapshot(source, cycle);
	const saved = await savedCycleConfirmation(ctx, user._id, cycle._id);
	// Bind corrections too: a second open page cannot overwrite a newer declaration.
	const snapshotHash = await fingerprintRequest({
		previous: saved,
		sourceHash,
	});
	const known = reportMetrics(
		selected.expenses.filter((row) => row.currencySnapshot !== undefined),
		selected.categories.filter((row) => row.planCurrencySnapshot !== undefined)
	);
	const view = boundExpenseResult(cycleMoneyReviewSchema, {
		confirmation:
			saved?.snapshotHash === sourceHash
				? {
						confirmedAt: saved.confirmedAt,
						currency: saved.currency,
						expenseCount: gaps.missingExpenses.length,
						planCount: gaps.missingPlans.length,
					}
				: null,
		cycle: {
			endDate: cycle.endDate,
			id: cycle._id,
			name: cycle.name,
			startDate: cycle.startDate,
		},
		recordedCurrencies: known.groups.map((group) => group.currency),
		rows: [
			...gaps.missingExpenses.map((row) => ({
				amount: row.amount,
				categoryName: row.categoryId
					? (source.categoryMap.get(row.categoryId)?.name ?? null)
					: null,
				date: row.date,
				id: row._id,
				kind: "expense",
				label: row.spentOn ?? "Expense",
			})),
			...gaps.missingPlans.map((row) => ({
				amount: row.plannedAmount,
				categoryName: row.name,
				date: null,
				id: row._id,
				kind: "plan",
				label: row.name,
			})),
		],
		snapshotHash,
	});
	if (view.rows.length > 0) {
		// Reserve worst-case declaration bytes before offering an eligible review.
		// This sizing-only object is never returned, stored or used as money evidence.
		boundExpenseResult(cycleMoneyReviewSchema, {
			...view,
			confirmation: {
				confirmedAt: Number.MAX_SAFE_INTEGER,
				currency: "USD",
				expenseCount: CYCLE_MONEY_REVIEW_LIMIT,
				planCount: CYCLE_MONEY_REVIEW_LIMIT,
			},
		});
	}
	return { cycle, gaps, saved, source, sourceHash, user, view };
};

/** No opaque MCP or CLI credential may declare historical currency. */
export const get = query({
	args: { cycleId: v.string() },
	handler: async (ctx, args) => (await reviewState(ctx, args.cycleId)).view,
});
export const confirm = mutation({
	args: { currency: v.string(), cycleId: v.string(), snapshotHash: v.string() },
	handler: async (ctx, args) => {
		const currency = parseExpenseInput(cycleMoneyCurrencySchema, args.currency);
		parseExpenseInput(cycleMoneyHashSchema, args.snapshotHash);
		const state = await reviewState(ctx, args.cycleId);
		if (
			state.gaps.missingExpenses.length + state.gaps.missingPlans.length ===
			0
		) {
			return fail("INVALID_INPUT");
		}
		if (
			state.saved?.snapshotHash === state.sourceHash &&
			state.saved.reviewedHash === args.snapshotHash &&
			state.saved.currency === currency
		) {
			return { confirmedAt: state.saved.confirmedAt, currency };
		}
		if (state.view.snapshotHash !== args.snapshotHash) {
			return fail("REVISION_CONFLICT");
		}
		const resolved = cycleSources(
			withCycleCurrency(state.source, state.cycle._id, currency),
			state.cycle._id
		);
		reportMetrics(resolved.expenses, resolved.categories);
		const confirmation = {
			confirmedAt: Date.now(),
			currency,
			cycleId: state.cycle._id,
			reviewedHash: args.snapshotHash,
			snapshotHash: state.sourceHash,
			userId: state.user._id,
		};
		if (state.saved) {
			await ctx.db.patch(state.saved._id, confirmation);
		} else {
			await ctx.db.insert("mcp_cycle_money_confirmations", confirmation);
		}
		return { confirmedAt: confirmation.confirmedAt, currency };
	},
	returns: v.object({ confirmedAt: v.number(), currency: v.string() }),
});
