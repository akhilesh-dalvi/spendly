import { defineTable } from "convex/server";
import { v } from "convex/values";
import { supportedCurrencyValidator } from "../onboardingValidators";

export const cycleMoneyReviewTables = {
	// Reporting evidence only. Never backfills expense/plan/account/ledger units.
	mcp_cycle_money_confirmations: defineTable({
		confirmedAt: v.number(),
		currency: supportedCurrencyValidator,
		cycleId: v.id("expense_cycles"),
		reviewedHash: v.string(),
		snapshotHash: v.string(),
		userId: v.id("users"),
	}).index("by_userId_cycleId", ["userId", "cycleId"]),
};
