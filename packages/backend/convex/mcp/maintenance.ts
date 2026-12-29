import { makeFunctionReference } from "convex/server";
import { internalMutation } from "../_generated/server";
import { OPERATION_RETENTION_MS } from "./foundation";

const CLEANUP_BATCH_SIZE = 500;
const QUOTA_RETENTION_MS = 2 * 60 * 60_000;
const EXPIRING_TABLES = [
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
] as const;

/** Bounded indexed cleanup; never scans or changes Spendly financial records. */
export const cleanupExpired = internalMutation({
	args: {},
	handler: async (
		ctx
	): Promise<{ deleted: number; continuationScheduled: boolean }> => {
		const now = Date.now();
		let deleted = 0;
		let fullBatch = false;
		for (const table of EXPIRING_TABLES) {
			// biome-ignore lint/performance/noAwaitInLoops: Limit work to one bounded expiry batch per table at a time.
			const records = await ctx.db
				.query(table)
				.withIndex("by_expiresAt", (q) => q.lte("expiresAt", now))
				.take(CLEANUP_BATCH_SIZE);
			for (const record of records) {
				// biome-ignore lint/performance/noAwaitInLoops: Complete each indexed deletion before counting the batch.
				await ctx.db.delete(record._id);
			}
			deleted += records.length;
			fullBatch ||= records.length === CLEANUP_BATCH_SIZE;
		}
		const oldAudit = await ctx.db
			.query("mcp_audit")
			.withIndex("by_createdAt", (q) =>
				q.lte("createdAt", now - OPERATION_RETENTION_MS)
			)
			.take(CLEANUP_BATCH_SIZE);
		const oldLimits = await ctx.db
			.query("mcp_oauth_limits")
			.withIndex("by_windowStart", (q) =>
				q.lte("windowStart", now - QUOTA_RETENTION_MS)
			)
			.take(CLEANUP_BATCH_SIZE);
		for (const record of [...oldAudit, ...oldLimits]) {
			// biome-ignore lint/performance/noAwaitInLoops: Prune metadata in order so a failure aborts the transaction.
			await ctx.db.delete(record._id);
		}
		deleted += oldAudit.length + oldLimits.length;
		fullBatch ||=
			oldAudit.length === CLEANUP_BATCH_SIZE ||
			oldLimits.length === CLEANUP_BATCH_SIZE;
		if (fullBatch) {
			await ctx.scheduler.runAfter(0, cleanupExpiredRef, {});
		}
		// Registered public-client metadata remains valid for later reconnects.
		return { continuationScheduled: fullBatch, deleted };
	},
});

export const cleanupExpiredRef = makeFunctionReference<
	"mutation",
	Record<string, never>,
	{ deleted: number; continuationScheduled: boolean }
>("mcp/maintenance:cleanupExpired");
