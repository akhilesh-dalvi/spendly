// biome-ignore-all lint/performance/noAwaitInLoops: Bounded cleanup and lease recovery require ordered database and scheduler operations.
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
	internalMutation,
	internalQuery,
	type MutationCtx,
	mutation,
	type QueryCtx,
} from "./_generated/server";
import { actionSourceValidator } from "./domain/actionSource";
import {
	ANALYTICS_LEASE_MS,
	ANALYTICS_MAX_ATTEMPTS,
	ANALYTICS_QUEUE_TTL_MS,
	attributionValidator,
	backendAnalyticsEnabled,
	backendEventValidator,
	campaignValidator,
	createAnalyticsEventId,
	outcomeFlagsValidator,
	sanitizeOutcomeFlags,
	validatedCampaign,
} from "./domain/analyticsEvents";
import {
	allowsAnalytics,
	CONSENT_HISTORY_MONTHS,
	shiftUtcMonths,
} from "./domain/analyticsPolicy";
import { userAllowsCollection } from "./domain/deletionPolicy";
import { getCurrentUser } from "./helpers";

const OBSERVATION_ID =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BATCH_SIZE = 100;

function collectionEnabledForUser(user: Doc<"users">): boolean {
	return backendAnalyticsEnabled() && userAllowsCollection(user);
}

export const recordAttribution = mutation({
	args: {
		consentGeneration: v.number(),
		expectedSubject: v.string(),
		first: campaignValidator,
		latest: campaignValidator,
		observationId: v.string(),
	},
	handler: async (ctx, args) => {
		const user = await getCurrentUser(ctx);
		if (!collectionEnabledForUser(user)) {
			return null;
		}
		if (user.clerkId !== args.expectedSubject) {
			throw new ConvexError("ANALYTICS_SUBJECT_CHANGED");
		}
		const preference = await ctx.db
			.query("analytics_consent")
			.withIndex("by_userId", (q) => q.eq("userId", user._id))
			.unique();
		// Browser linking additionally requires local permission at the caller boundary.
		if (
			!allowsAnalytics(preference) ||
			args.consentGeneration !== (preference?.generation ?? 0)
		) {
			return null;
		}
		const first = validatedCampaign(args.first);
		const latest = validatedCampaign(args.latest);
		if (!(first && latest && OBSERVATION_ID.test(args.observationId))) {
			throw new ConvexError("INVALID_ANALYTICS_ATTRIBUTION");
		}
		const consentGeneration = preference?.generation ?? 0;
		const seen = await ctx.db
			.query("analytics_attribution_observations")
			.withIndex("by_userId_generation_observationId", (q) =>
				q
					.eq("userId", user._id)
					.eq("consentGeneration", consentGeneration)
					.eq("observationId", args.observationId)
			)
			.unique();
		if (seen && seen.expiresAt > Date.now()) {
			return null;
		}
		if (seen) {
			await ctx.db.delete(seen._id);
		}
		const saved = await ctx.db
			.query("analytics_attribution")
			.withIndex("by_userId", (q) => q.eq("userId", user._id))
			.unique();
		const now = Date.now();
		const expiresAt = shiftUtcMonths(now, CONSENT_HISTORY_MONTHS);
		await ctx.db.insert("analytics_attribution_observations", {
			consentGeneration,
			expiresAt,
			observationId: args.observationId,
			userId: user._id,
		});
		if (!saved || saved.expiresAt <= now) {
			if (saved) {
				await ctx.db.delete(saved._id);
			}
			await ctx.db.insert("analytics_attribution", {
				expiresAt,
				first,
				firstAcceptedAt: now,
				latest,
				latestAcceptedAt: now,
				latestObservationId: args.observationId,
				userId: user._id,
			});
		} else {
			// Monotonic accepted timestamps; equal-ms observations use UUID ordering.
			const isNewer =
				now > saved.latestAcceptedAt ||
				(now === saved.latestAcceptedAt &&
					args.observationId > saved.latestObservationId);
			if (isNewer) {
				await ctx.db.patch(saved._id, {
					latest,
					latestAcceptedAt: now,
					latestObservationId: args.observationId,
				});
			}
		}
		return null;
	},
	returns: v.null(),
});

async function authorized(
	ctx: QueryCtx | MutationCtx,
	job: Doc<"analytics_outbox">
): Promise<boolean> {
	if (!backendAnalyticsEnabled() || job.expiresAt <= Date.now()) {
		return false;
	}
	const user = await ctx.db.get(job.userId);
	const consent = await ctx.db
		.query("analytics_consent")
		.withIndex("by_userId", (q) => q.eq("userId", job.userId))
		.unique();
	return Boolean(
		userAllowsCollection(user) &&
			allowsAnalytics(consent) &&
			(consent?.generation ?? 0) === job.consentGeneration
	);
}

export const enqueue = internalMutation({
	args: {
		consentGeneration: v.number(),
		deduplicationKey: v.string(),
		event: backendEventValidator,
		flags: outcomeFlagsValidator,
		occurredAt: v.number(),
		source: actionSourceValidator,
		userId: v.id("users"),
	},
	handler: async (ctx, args): Promise<Id<"analytics_outbox"> | null> => {
		if (
			!backendAnalyticsEnabled() ||
			Date.now() - args.occurredAt >= ANALYTICS_QUEUE_TTL_MS
		) {
			return null;
		}
		const user = await ctx.db.get(args.userId);
		const consent = await ctx.db
			.query("analytics_consent")
			.withIndex("by_userId", (q) => q.eq("userId", args.userId))
			.unique();
		if (
			!(
				user &&
				userAllowsCollection(user) &&
				allowsAnalytics(consent) &&
				(consent?.generation ?? 0) === args.consentGeneration
			)
		) {
			return null;
		}
		const previous = await ctx.db
			.query("analytics_outbox")
			.withIndex("by_userId_deduplicationKey", (q) =>
				q
					.eq("userId", args.userId)
					.eq("deduplicationKey", args.deduplicationKey)
			)
			.unique();
		if (previous) {
			return previous._id;
		}
		const attribution = await ctx.db
			.query("analytics_attribution")
			.withIndex("by_userId", (q) => q.eq("userId", args.userId))
			.unique();
		const id = await ctx.db.insert("analytics_outbox", {
			...args,
			attempts: 0,
			attribution:
				attribution && attribution.expiresAt > Date.now()
					? { first: attribution.first, latest: attribution.latest }
					: undefined,
			eventId: createAnalyticsEventId(),
			existingUser: user.expenseRecordingVersion !== 1,
			expiresAt: args.occurredAt + ANALYTICS_QUEUE_TTL_MS,
			flags: sanitizeOutcomeFlags(args.event, args.flags),
			nextAttemptAt: Date.now(),
			status: "pending",
		});
		try {
			await ctx.scheduler.runAfter(0, internal.analyticsDelivery.deliver, {
				id,
			});
		} catch {
			// The minute sweeper recovers persisted jobs if immediate scheduling fails.
		}
		return id;
	},
	returns: v.union(v.id("analytics_outbox"), v.null()),
});

const claimedJobValidator = v.object({
	attempt: v.number(),
	attribution: v.optional(attributionValidator),
	distinctId: v.string(),
	event: backendEventValidator,
	eventId: v.string(),
	existingUser: v.boolean(),
	flags: outcomeFlagsValidator,
	id: v.id("analytics_outbox"),
	occurredAt: v.number(),
	source: actionSourceValidator,
});

export const claim = internalMutation({
	args: { id: v.id("analytics_outbox") },
	handler: async (
		ctx,
		{ id }
	): Promise<typeof claimedJobValidator.type | null> => {
		const job = await ctx.db.get(id);
		if (!job || job.status === "sent" || job.status === "discarded") {
			return null;
		}
		if (!(await authorized(ctx, job))) {
			await ctx.db.patch(id, { leaseUntil: undefined, status: "discarded" });
			return null;
		}
		if (
			job.nextAttemptAt > Date.now() ||
			(job.status === "sending" && (job.leaseUntil ?? 0) > Date.now())
		) {
			return null;
		}
		if (job.attempts >= ANALYTICS_MAX_ATTEMPTS) {
			await ctx.db.patch(id, { leaseUntil: undefined, status: "discarded" });
			return null;
		}
		const user = await ctx.db.get(job.userId);
		if (!user) {
			return null;
		}
		const attempt = job.attempts + 1;
		await ctx.db.patch(id, {
			attempts: attempt,
			leaseUntil: Date.now() + ANALYTICS_LEASE_MS,
			status: "sending",
		});
		return {
			attempt,
			attribution: job.attribution,
			distinctId: user.analyticsIdentity ?? user.clerkId,
			event: job.event,
			eventId: job.eventId,
			existingUser: job.existingUser,
			flags: job.flags,
			id,
			occurredAt: job.occurredAt,
			source: job.source,
		};
	},
	returns: v.union(claimedJobValidator, v.null()),
});

/** Last read before dispatch. A withdrawal after this read cannot recall an HTTP request. */
export const mayDispatch = internalQuery({
	args: { attempt: v.number(), id: v.id("analytics_outbox") },
	handler: async (ctx, args): Promise<boolean> => {
		const job = await ctx.db.get(args.id);
		return Boolean(
			job &&
				job.status === "sending" &&
				job.attempts === args.attempt &&
				(job.leaseUntil ?? 0) > Date.now() &&
				(await authorized(ctx, job))
		);
	},
	returns: v.boolean(),
});

export const finish = internalMutation({
	args: {
		attempt: v.number(),
		id: v.id("analytics_outbox"),
		result: v.union(
			v.literal("sent"),
			v.literal("retry"),
			v.literal("discarded")
		),
	},
	handler: async (ctx, args): Promise<null> => {
		const job = await ctx.db.get(args.id);
		if (job?.status !== "sending" || job.attempts !== args.attempt) {
			return null;
		}
		const canRetry =
			args.result === "retry" &&
			job.attempts < ANALYTICS_MAX_ATTEMPTS &&
			(await authorized(ctx, job));
		let status: "pending" | "sent" | "discarded" = "discarded";
		if (canRetry) {
			status = "pending";
		} else if (args.result === "sent") {
			status = "sent";
		}
		await ctx.db.patch(args.id, {
			leaseUntil: undefined,
			nextAttemptAt: Date.now() + 1000 * 2 ** job.attempts,
			status,
		});
		return null;
	},
	returns: v.null(),
});

export const cleanupConsent = internalMutation({
	args: { maximumGeneration: v.number(), userId: v.id("users") },
	handler: async (ctx, args): Promise<null> => {
		const jobs = await ctx.db
			.query("analytics_outbox")
			.withIndex("by_userId_consentGeneration", (q) =>
				q
					.eq("userId", args.userId)
					.lte("consentGeneration", args.maximumGeneration)
			)
			.take(BATCH_SIZE);
		const observations = await ctx.db
			.query("analytics_attribution_observations")
			.withIndex("by_userId_generation_observationId", (q) =>
				q
					.eq("userId", args.userId)
					.lte("consentGeneration", args.maximumGeneration)
			)
			.take(BATCH_SIZE);
		for (const row of [...jobs, ...observations]) {
			await ctx.db.delete(row._id);
		}
		if (jobs.length === BATCH_SIZE || observations.length === BATCH_SIZE) {
			await ctx.scheduler.runAfter(0, internal.analytics.cleanupConsent, args);
		}
		return null;
	},
	returns: v.null(),
});

export const maintenance = internalMutation({
	args: {},
	handler: async (ctx): Promise<null> => {
		for (const table of [
			"analytics_outbox",
			"analytics_attribution",
			"analytics_attribution_observations",
		] as const) {
			const expired = await ctx.db
				.query(table)
				.withIndex("by_expiresAt", (q) => q.lte("expiresAt", Date.now()))
				.take(BATCH_SIZE);
			for (const row of expired) {
				await ctx.db.delete(row._id);
			}
		}
		const pending = await ctx.db
			.query("analytics_outbox")
			.withIndex("by_status_nextAttemptAt", (q) =>
				q.eq("status", "pending").lte("nextAttemptAt", Date.now())
			)
			.take(BATCH_SIZE);
		const abandoned = await ctx.db
			.query("analytics_outbox")
			.withIndex("by_status_leaseUntil", (q) =>
				q.eq("status", "sending").lte("leaseUntil", Date.now())
			)
			.take(BATCH_SIZE);
		for (const job of [...pending, ...abandoned]) {
			await ctx.scheduler.runAfter(0, internal.analyticsDelivery.deliver, {
				id: job._id,
			});
		}
		return null;
	},
	returns: v.null(),
});
