// biome-ignore-all lint/performance/noAwaitInLoops: Bounded consent-history pruning deletes records in transaction order.
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation, mutation, query } from "./_generated/server";
import {
	ANALYTICS_NOTICE_VERSION,
	ANALYTICS_PURPOSE,
	type AnalyticsDecision,
	allowsAnalytics,
	CONSENT_HISTORY_MONTHS,
	shiftUtcMonths,
} from "./domain/analyticsPolicy";
import { userAllowsCollection } from "./domain/deletionPolicy";
import { getCurrentUser, getCurrentUserOrNull } from "./helpers";

const stateValidator = v.object({
	allowed: v.boolean(),
	analyticsSubject: v.union(v.string(), v.null()),
	decision: v.union(
		v.literal("unknown"),
		v.literal("granted"),
		v.literal("denied"),
		v.literal("withdrawn")
	),
	generation: v.union(v.number(), v.null()),
	noticeVersion: v.union(v.string(), v.null()),
	requiredNoticeVersion: v.string(),
	stale: v.boolean(),
	subject: v.union(v.string(), v.null()),
	updatedAt: v.union(v.number(), v.null()),
});

/** A reactive user preference, separate from this browser's measurement choice. */
export const get = query({
	args: {},
	handler: async (ctx) => {
		const user = await getCurrentUserOrNull(ctx);
		const preference = user
			? await ctx.db
					.query("analytics_consent")
					.withIndex("by_userId", (q) => q.eq("userId", user._id))
					.unique()
			: null;
		return {
			allowed: userAllowsCollection(user) && allowsAnalytics(preference),
			analyticsSubject: user ? (user.analyticsIdentity ?? user.clerkId) : null,
			decision: preference?.decision ?? ("unknown" as const),
			generation: preference ? (preference.generation ?? 0) : null,
			noticeVersion: preference?.noticeVersion ?? null,
			requiredNoticeVersion: ANALYTICS_NOTICE_VERSION,
			stale:
				preference !== null &&
				preference.noticeVersion !== ANALYTICS_NOTICE_VERSION,
			subject: user?.clerkId ?? null,
			updatedAt: preference?.updatedAt ?? null,
		};
	},
	returns: stateValidator,
});

function requireGrantEligibility(
	user: Doc<"users">,
	decision: AnalyticsDecision
): void {
	if (decision === "granted" && !userAllowsCollection(user)) {
		throw new ConvexError("ANALYTICS_DELETION_PENDING");
	}
}

async function saveDecision(
	ctx: MutationCtx,
	decision: AnalyticsDecision,
	expectedSubject?: string,
	expectedGeneration?: number
) {
	const user = await getCurrentUser(ctx);
	if (expectedSubject !== undefined && expectedSubject !== user.clerkId) {
		throw new ConvexError("ANALYTICS_SUBJECT_CHANGED");
	}
	requireGrantEligibility(user, decision);
	const preference = await ctx.db
		.query("analytics_consent")
		.withIndex("by_userId", (q) => q.eq("userId", user._id))
		.unique();
	if (
		decision === "granted" &&
		(expectedSubject !== user.clerkId ||
			expectedGeneration !== (preference?.generation ?? 0))
	) {
		throw new ConvexError("ANALYTICS_CONSENT_CHANGED");
	}
	if (
		preference?.decision === decision &&
		preference.noticeVersion === ANALYTICS_NOTICE_VERSION
	) {
		return;
	}
	const now = Date.now();
	const state = {
		decision,
		generation: (preference?.generation ?? 0) + 1,
		noticeVersion: ANALYTICS_NOTICE_VERSION,
		updatedAt: now,
		userId: user._id,
	};
	if (preference) {
		await ctx.db.patch(preference._id, state);
	} else {
		await ctx.db.insert("analytics_consent", state);
	}
	if (
		decision !== "granted" ||
		preference?.noticeVersion !== ANALYTICS_NOTICE_VERSION
	) {
		const attribution = await ctx.db
			.query("analytics_attribution")
			.withIndex("by_userId", (q) => q.eq("userId", user._id))
			.unique();
		if (attribution) {
			await ctx.db.delete(attribution._id);
		}
	}
	if (preference) {
		try {
			await ctx.scheduler.runAfter(0, internal.analytics.cleanupConsent, {
				maximumGeneration: preference.generation ?? 0,
				userId: user._id,
			});
		} catch {
			// The new generation already blocks old delivery; pruning remains bounded.
		}
	}
	if (user.analyticsDeletionAt !== undefined) {
		// Remember a newer denial without rebuilding history being erased.
		return;
	}
	await ctx.db.insert("analytics_consent_history", {
		createdAt: now,
		decision,
		expiresAt: shiftUtcMonths(now, CONSENT_HISTORY_MONTHS),
		noticeVersion: ANALYTICS_NOTICE_VERSION,
		purpose: ANALYTICS_PURPOSE,
		userId: user._id,
	});
}

export const record = mutation({
	args: {
		decision: v.union(v.literal("granted"), v.literal("denied")),
		expectedGeneration: v.optional(v.number()),
		expectedSubject: v.optional(v.string()),
		noticeVersion: v.string(),
	},
	handler: async (ctx, args) => {
		if (args.noticeVersion !== ANALYTICS_NOTICE_VERSION) {
			throw new ConvexError("ANALYTICS_NOTICE_STALE");
		}
		await saveDecision(
			ctx,
			args.decision,
			args.expectedSubject,
			args.expectedGeneration
		);
		return null;
	},
	returns: v.null(),
});

/** Withdrawal does not require accepting the current notice. */
export const withdraw = mutation({
	args: { expectedSubject: v.optional(v.string()) },
	handler: async (ctx, args) => {
		await saveDecision(ctx, "withdrawn", args.expectedSubject);
		return null;
	},
	returns: v.null(),
});

/** Bounded pruning of expired audit history; current permission is preserved. */
export const pruneHistory = internalMutation({
	args: {},
	handler: async (ctx) => {
		const expired = await ctx.db
			.query("analytics_consent_history")
			.withIndex("by_expiresAt", (q) => q.lte("expiresAt", Date.now()))
			.take(500);
		for (const entry of expired) {
			await ctx.db.delete(entry._id);
		}
		return expired.length;
	},
	returns: v.number(),
});
