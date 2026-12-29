import { makeFunctionReference } from "convex/server";
import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { forEachSequential } from "../lib/async";
import { OPERATION_RETENTION_MS } from "./foundation";

// One transaction-wide budget: even legacy rows near Convex's 1 MiB document
// limit must fit within the transaction's read and write budgets.
const MAX_EXPIRED_ROWS = 6;
const QUOTA_RETENTION_MS = 2 * 60 * 60_000;
const RETENTION_TABLES = [
	"mcp_oauth_admissions",
	"mcp_oauth_requests",
	"mcp_oauth_codes",
	"mcp_oauth_tokens",
	"mcp_connections",
	"mcp_operations",
	"mcp_cycle_operations",
	"mcp_expense_operations",
	"mcp_category_operations",
	"mcp_account_operations",
	"mcp_tag_operations",
	"mcp_expense_edit_operations",
	"mcp_cycle_copy_operations",
	"mcp_high_impact_operations",
	"mcp_preference_operations",
	"mcp_audit",
	"mcp_oauth_limits",
] as const;

const expiredRows = async (
	ctx: MutationCtx,
	table: (typeof RETENTION_TABLES)[number],
	now: number,
	remaining: number
) => {
	if (table === "mcp_audit") {
		return await ctx.db
			.query(table)
			.withIndex("by_createdAt", (q) =>
				q.lte("createdAt", now - OPERATION_RETENTION_MS)
			)
			.take(remaining);
	}
	if (table === "mcp_oauth_limits") {
		return await ctx.db
			.query(table)
			.withIndex("by_windowStart", (q) =>
				q.lte("windowStart", now - QUOTA_RETENTION_MS)
			)
			.take(remaining);
	}
	return await ctx.db
		.query(table)
		.withIndex("by_expiresAt", (q) => q.lte("expiresAt", now))
		.take(remaining);
};

/** Bounded indexed cleanup; never scans or changes Spendly financial records. */
export const cleanupExpired = internalMutation({
	args: { startAt: v.optional(v.number()) },
	handler: async (
		ctx,
		{ startAt = 0 }
	): Promise<{ deleted: number; continuationScheduled: boolean }> => {
		const now = Date.now();
		const count = RETENTION_TABLES.length;
		const start =
			Number.isInteger(startAt) && startAt >= 0 && startAt < count
				? startAt
				: 0;
		let deleted = 0;
		for (let offset = 0; offset < count; offset += 1) {
			const index = (start + offset) % count;
			// biome-ignore lint/performance/noAwaitInLoops: Share the remaining document budget across retention tables.
			const rows = await expiredRows(
				ctx,
				RETENTION_TABLES[index],
				now,
				MAX_EXPIRED_ROWS - deleted
			);
			await forEachSequential<{ _id: Id<(typeof RETENTION_TABLES)[number]> }>(
				rows,
				(row) => ctx.db.delete(row._id)
			);
			deleted += rows.length;
			if (deleted === MAX_EXPIRED_ROWS) {
				// Resume at the next table so a hot backlog cannot starve other tables.
				await ctx.scheduler.runAfter(0, cleanupExpiredRef, {
					startAt: (index + 1) % count,
				});
				return { continuationScheduled: true, deleted };
			}
		}
		// Registered public-client metadata remains valid for later reconnects.
		return { continuationScheduled: false, deleted };
	},
});

export const cleanupExpiredRef = makeFunctionReference<
	"mutation",
	{ startAt?: number },
	{ deleted: number; continuationScheduled: boolean }
>("mcp/maintenance:cleanupExpired");
