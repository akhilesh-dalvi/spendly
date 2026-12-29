// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { ActionSource } from "./actionSource";
import {
	type BackendEvent,
	backendAnalyticsEnabled,
	type OutcomeFlags,
	sanitizeOutcomeFlags,
} from "./analyticsEvents";
import { allowsAnalytics } from "./analyticsPolicy";
import { userAllowsCollection } from "./deletionPolicy";

/** Advisory telemetry: only the minimal committed outcome crosses the scheduler boundary. */
export async function scheduleAnalyticsOutcome(
	ctx: MutationCtx,
	input: {
		userId: Id<"users">;
		event: BackendEvent;
		source: ActionSource;
		deduplicationKey: string;
		flags?: OutcomeFlags;
	}
): Promise<void> {
	if (!backendAnalyticsEnabled()) {
		return;
	}
	try {
		if (!userAllowsCollection(await ctx.db.get(input.userId))) {
			return;
		}
		const preference = await ctx.db
			.query("analytics_consent")
			.withIndex("by_userId", (q) => q.eq("userId", input.userId))
			.unique();
		if (!allowsAnalytics(preference)) {
			return;
		}
		await ctx.scheduler.runAfter(0, internal.analytics.enqueue, {
			consentGeneration: preference?.generation ?? 0,
			deduplicationKey: input.deduplicationKey,
			event: input.event,
			flags: sanitizeOutcomeFlags(input.event, input.flags ?? {}),
			occurredAt: Date.now(),
			source: input.source,
			userId: input.userId,
		});
	} catch {
		// Do not log private mutation arguments or fail the financial operation.
		// Analytics is deliberately best effort; enqueue failures can lose events.
	}
}
