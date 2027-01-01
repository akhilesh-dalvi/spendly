// biome-ignore-all lint/performance/noAwaitInLoops: Bounded erasure and lease recovery must process database changes in order.
// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
	internalMutation,
	type MutationCtx,
	mutation,
	query,
} from "./_generated/server";
import { createAnalyticsEventId } from "./domain/analyticsEvents";
import { ANALYTICS_NOTICE_VERSION } from "./domain/analyticsPolicy";
import {
	DELETION_BATCH_SIZE,
	DELETION_GRACE_MS,
	DELETION_LEASE_MS,
	DELETION_RETRY_MS,
	deletionSubjectHash,
} from "./domain/deletionPolicy";
import { getCurrentUser } from "./helpers";
import { authorizationQuotaKey } from "./mcp/oauthSchema";

const idArgs = { id: v.id("analytics_deletions") };
const statusValidator = v.union(
	v.literal("pending"),
	v.literal("blocked"),
	v.literal("complete")
);

export const get = query({
	args: {},
	handler: async (ctx) => {
		const identity = await ctx.auth.getUserIdentity();
		if (!identity) {
			throw new ConvexError("Not authenticated");
		}
		const hash = await deletionSubjectHash(identity.subject);
		const job = await ctx.db
			.query("analytics_deletions")
			.withIndex("by_subjectHash", (q) => q.eq("subjectHash", hash))
			.unique();
		return {
			completedAt: job?.completedAt ?? null,
			requestedAt: job?.requestedAt ?? null,
			status: job?.status ?? ("none" as const),
		};
	},
	returns: v.object({
		completedAt: v.union(v.number(), v.null()),
		requestedAt: v.union(v.number(), v.null()),
		status: v.union(statusValidator, v.literal("none")),
	}),
});

/**
 * Whether the account certainly never agreed: it made no choice, or its only one
 * was not a yes. Anything less clear still goes through PostHog's own check.
 */
function hasNeverShared(preference: Doc<"analytics_consent"> | null): boolean {
	return (
		preference === null ||
		(preference.decision !== "granted" && preference.generation === 1)
	);
}

/** Returns whether the account never agreed, read before its choice is replaced. */
async function withdrawForDeletion(
	ctx: MutationCtx,
	user: Doc<"users">
): Promise<boolean> {
	const preference = await ctx.db
		.query("analytics_consent")
		.withIndex("by_userId", (q) => q.eq("userId", user._id))
		.unique();
	const state = {
		decision: "withdrawn" as const,
		generation: (preference?.generation ?? 0) + 1,
		noticeVersion: ANALYTICS_NOTICE_VERSION,
		updatedAt: Date.now(),
		userId: user._id,
	};
	if (preference) {
		await ctx.db.patch(preference._id, state);
	} else {
		await ctx.db.insert("analytics_consent", state);
	}
	return hasNeverShared(preference);
}

async function scheduleCleanup(
	ctx: MutationCtx,
	id: Id<"analytics_deletions">
): Promise<void> {
	try {
		await ctx.scheduler.runAfter(0, internal.analyticsDeletion.cleanup, { id });
	} catch {
		/* The minute sweeper recovers the committed request. */
	}
}

async function startJob(
	ctx: MutationCtx,
	subject: string,
	user: Doc<"users"> | null,
	mode: "account" | "analytics",
	neverShared: boolean
): Promise<void> {
	const subjectHash = await deletionSubjectHash(subject);
	const existing = await ctx.db
		.query("analytics_deletions")
		.withIndex("by_subjectHash", (q) => q.eq("subjectHash", subjectHash))
		.unique();
	if (existing && existing.status !== "complete") {
		if (mode === "account") {
			await ctx.db.patch(existing._id, {
				cleanupTable: 0,
				localComplete: false,
				mode,
			});
		}
		await scheduleCleanup(ctx, existing._id);
		return;
	}
	const now = Date.now();
	const state = {
		attempts: 0,
		blockedReason: undefined,
		cleanupTable: 0,
		completedAt: undefined,
		distinctId: user?.analyticsIdentity ?? subject,
		leaseUntil: undefined,
		localComplete: !user,
		mode,
		neverShared,
		nextAttemptAt: now + DELETION_GRACE_MS,
		personIds: [],
		phase: "lookup" as const,
		requestedAt: now,
		status: "pending" as const,
		subjectHash,
		userId: user?._id,
		vendorQueuedAt: undefined,
		verificationMethod: undefined,
	};
	let id: Id<"analytics_deletions">;
	if (existing) {
		await ctx.db.patch(existing._id, state);
		id = existing._id;
	} else {
		id = await ctx.db.insert("analytics_deletions", state);
	}
	await scheduleCleanup(ctx, id);
}

/** Financial records and the Clerk account are deliberately unaffected. */
export const request = mutation({
	args: { expectedSubject: v.string() },
	handler: async (ctx, args) => {
		const user = await getCurrentUser(ctx);
		if (args.expectedSubject !== user.clerkId) {
			throw new ConvexError("ANALYTICS_SUBJECT_CHANGED");
		}
		let neverShared = false;
		if (user.analyticsDeletionAt === undefined) {
			await ctx.db.patch(user._id, { analyticsDeletionAt: Date.now() });
			neverShared = await withdrawForDeletion(ctx, user);
		}
		await startJob(ctx, user.clerkId, user, "analytics", neverShared);
		return null;
	},
	returns: v.null(),
});

/** Only the signature-verified Clerk webhook can call this internal mutation. */
export const accountDeleted = internalMutation({
	args: { subject: v.string() },
	handler: async (ctx, args) => {
		const subjectHash = await deletionSubjectHash(args.subject);
		const guard = await ctx.db
			.query("account_deletion_guards")
			.withIndex("by_subjectHash", (q) => q.eq("subjectHash", subjectHash))
			.unique();
		if (guard) {
			return null;
		}
		await ctx.db.insert("account_deletion_guards", {
			createdAt: Date.now(),
			subjectHash,
		});
		const user = await ctx.db
			.query("users")
			.withIndex("by_clerkId", (q) => q.eq("clerkId", args.subject))
			.unique();
		let neverShared = false;
		if (user) {
			await ctx.db.patch(user._id, {
				analyticsDeletionAt: Date.now(),
				deletedAt: Date.now(),
			});
			neverShared = await withdrawForDeletion(ctx, user);
		}
		await startJob(ctx, args.subject, user, "account", neverShared);
		return null;
	},
	returns: v.null(),
});

const analyticsTables = [
	"analytics_attribution",
	"analytics_attribution_observations",
	"analytics_outbox",
	"analytics_consent_history",
] as const;
const accountTables = [
	...analyticsTables,
	"analytics_consent",
	"expenses",
	"expense_cycles",
	"categories",
	"category_types",
	"tags",
	"accounts",
	"account_types",
	"account_transfers",
	"account_transactions",
	"cli_idempotency",
	"cli_deletion_confirmations",
	"cli_cycle_deletion_confirmations",
	"cli_account_type_deletion_confirmations",
	"cli_category_deletion_confirmations",
	"cli_category_type_deletion_confirmations",
	"cli_tag_deletion_confirmations",
	// Append to preserve the meaning of cleanupTable for in-flight jobs.
	"mcp_audit",
	"mcp_operations",
	"mcp_account_operations",
	"mcp_category_operations",
	"mcp_cycle_operations",
	"mcp_cycle_copy_operations",
	"mcp_expense_operations",
	"mcp_expense_edit_operations",
	"mcp_high_impact_operations",
	"mcp_preference_operations",
	"mcp_tag_operations",
	"mcp_cycle_money_confirmations",
	"mcp_oauth_requests",
	"mcp_connections",
] as const;

async function deletionRows(
	ctx: MutationCtx,
	table: (typeof accountTables)[number],
	userId: Id<"users">
) {
	if (table === "analytics_attribution_observations") {
		return await ctx.db
			.query(table)
			.withIndex("by_userId_generation_observationId", (q) =>
				q.eq("userId", userId)
			)
			.take(DELETION_BATCH_SIZE);
	}
	if (table === "analytics_outbox") {
		return await ctx.db
			.query(table)
			.withIndex("by_userId_consentGeneration", (q) => q.eq("userId", userId))
			.take(DELETION_BATCH_SIZE);
	}
	if (
		table === "expenses" ||
		table === "account_transfers" ||
		table === "account_transactions"
	) {
		return await ctx.db
			.query(table)
			.withIndex("by_userId_date", (q) => q.eq("userId", userId))
			.take(DELETION_BATCH_SIZE);
	}
	if (table === "cli_idempotency") {
		return await ctx.db
			.query(table)
			.withIndex("by_userId_key", (q) => q.eq("userId", userId))
			.take(DELETION_BATCH_SIZE);
	}
	if (table === "cli_cycle_deletion_confirmations") {
		return await ctx.db
			.query(table)
			.withIndex("by_userId_cycleId", (q) => q.eq("userId", userId))
			.take(DELETION_BATCH_SIZE);
	}
	if (table === "cli_deletion_confirmations") {
		return await ctx.db
			.query(table)
			.withIndex("by_userId_expenseId", (q) => q.eq("userId", userId))
			.take(DELETION_BATCH_SIZE);
	}
	if (table === "mcp_connections") {
		return await connectionDeletionRows(ctx, userId);
	}
	if (table === "mcp_cycle_money_confirmations") {
		return await ctx.db
			.query(table)
			.withIndex("by_userId_cycleId", (q) => q.eq("userId", userId))
			.take(DELETION_BATCH_SIZE);
	}
	if (
		table === "mcp_audit" ||
		table === "mcp_operations" ||
		table === "mcp_account_operations" ||
		table === "mcp_category_operations" ||
		table === "mcp_cycle_operations" ||
		table === "mcp_cycle_copy_operations" ||
		table === "mcp_expense_operations" ||
		table === "mcp_expense_edit_operations" ||
		table === "mcp_high_impact_operations" ||
		table === "mcp_preference_operations" ||
		table === "mcp_tag_operations"
	) {
		return await ctx.db
			.query(table)
			.withIndex("by_userId_createdAt", (q) => q.eq("userId", userId))
			.take(DELETION_BATCH_SIZE);
	}
	return await ctx.db
		.query(table)
		.withIndex("by_userId", (q) => q.eq("userId", userId))
		.take(DELETION_BATCH_SIZE);
}

/** Drain children before removing the owner link needed for indexed erasure. */
async function connectionDeletionRows(ctx: MutationCtx, userId: Id<"users">) {
	const connection = await ctx.db
		.query("mcp_connections")
		.withIndex("by_userId", (q) => q.eq("userId", userId))
		.first();
	if (!connection) {
		return [];
	}
	for (const table of ["mcp_oauth_codes", "mcp_oauth_tokens"] as const) {
		const rows = await ctx.db
			.query(table)
			.withIndex("by_connectionId", (q) => q.eq("connectionId", connection._id))
			.take(DELETION_BATCH_SIZE);
		if (rows.length > 0) {
			return rows;
		}
	}
	return [connection];
}

/** Erases at most ten documents per transaction; never loads an entire account. */
export const cleanup = internalMutation({
	args: idArgs,
	handler: async (ctx, args) => {
		const job = await ctx.db.get(args.id);
		if (!job || job.status === "complete" || job.localComplete) {
			return null;
		}
		const tables = job.mode === "account" ? accountTables : analyticsTables;
		const table = tables[job.cleanupTable];
		if (table && job.userId) {
			const { userId } = job;
			const rows = await deletionRows(ctx, table, userId);
			for (const row of rows) {
				await ctx.db.delete(row._id);
			}
			// A short batch can be just one connection or its remaining children.
			if (
				table === "mcp_connections"
					? rows.length === 0
					: rows.length < DELETION_BATCH_SIZE
			) {
				await ctx.db.patch(job._id, { cleanupTable: job.cleanupTable + 1 });
			}
			await scheduleCleanup(ctx, job._id);
			return null;
		}
		if (
			job.mode === "account" &&
			job.userId &&
			(await ctx.db.get(job.userId))
		) {
			const quotaKey = authorizationQuotaKey(job.userId);
			const quota = await ctx.db
				.query("mcp_oauth_limits")
				.withIndex("by_key", (q) => q.eq("key", quotaKey))
				.unique();
			if (quota) {
				await ctx.db.delete(quota._id);
			}
			await ctx.db.delete(job.userId);
		}
		await ctx.db.patch(job._id, {
			localComplete: true,
			userId: job.mode === "account" ? undefined : job.userId,
		});
		if (job.neverShared) {
			// PostHog never had this identity, so there is nothing to ask it to erase.
			await finishDeletion(ctx, job, "never_shared");
		}
		return null;
	},
	returns: v.null(),
});

export const claim = internalMutation({
	args: idArgs,
	handler: async (ctx, args) => {
		const job = await ctx.db.get(args.id);
		const now = Date.now();
		if (
			!job ||
			job.status === "complete" ||
			!job.localComplete ||
			job.nextAttemptAt > now ||
			(job.leaseUntil ?? 0) > now
		) {
			return null;
		}
		const leaseUntil = now + DELETION_LEASE_MS;
		await ctx.db.patch(job._id, {
			attempts: job.attempts + 1,
			leaseUntil,
			nextAttemptAt: leaseUntil,
		});
		return { ...job, leaseUntil };
	},
});

/** Persist UUIDs before DELETE: a timeout/crash must never lose the event-deletion receipt. */
export const foundPersons = internalMutation({
	args: { ...idArgs, leaseUntil: v.number(), personIds: v.array(v.string()) },
	handler: async (ctx, args) => {
		const job = await ctx.db.get(args.id);
		if (
			!job ||
			job.leaseUntil !== args.leaseUntil ||
			job.status === "complete"
		) {
			return null;
		}
		if (args.personIds.length !== 1) {
			throw new ConvexError("INVALID_DELETION_RECEIPT");
		}
		await ctx.db.patch(job._id, {
			blockedReason: undefined,
			personIds: args.personIds,
			phase: "delete",
			status: "pending",
		});
		return null;
	},
	returns: v.null(),
});

async function finishDeletion(
	ctx: MutationCtx,
	job: Doc<"analytics_deletions">,
	verificationMethod: "never_shared" | "operator" | "vendor"
): Promise<void> {
	const now = Date.now();
	if (job.mode === "analytics" && job.userId) {
		const user = await ctx.db.get(job.userId);
		if (user && user.deletedAt === undefined) {
			// PostHog tombstones erased distinct IDs. Future opt-in uses a fresh identity.
			await ctx.db.patch(user._id, {
				analyticsDeletionAt: undefined,
				// Keep signed IDs outside the anonymous-UUID handoff namespace.
				analyticsIdentity: `spendly_user_${createAnalyticsEventId()}`,
			});
		}
	}
	await ctx.db.patch(job._id, {
		blockedReason: undefined,
		completedAt: now,
		distinctId: undefined,
		leaseUntil: undefined,
		personIds: [],
		status: "complete",
		userId: undefined,
		verificationMethod,
	});
}

export const outcome = internalMutation({
	args: {
		...idArgs,
		leaseUntil: v.number(),
		result: v.union(
			v.literal("queued"),
			v.literal("pending"),
			v.literal("complete"),
			v.literal("configuration"),
			v.literal("vendor"),
			v.literal("verification")
		),
	},
	handler: async (ctx, args) => {
		const job = await ctx.db.get(args.id);
		if (
			!job ||
			job.leaseUntil !== args.leaseUntil ||
			job.status === "complete"
		) {
			return null;
		}
		const now = Date.now();
		if (args.result === "complete") {
			if (!job.localComplete) {
				await ctx.db.patch(job._id, {
					leaseUntil: undefined,
					nextAttemptAt: now + DELETION_RETRY_MS,
					phase: "verify",
				});
				return null;
			}
			await finishDeletion(ctx, job, "vendor");
			return null;
		}
		let blockedReason: Doc<"analytics_deletions">["blockedReason"];
		if (
			args.result === "configuration" ||
			args.result === "vendor" ||
			args.result === "verification"
		) {
			blockedReason = args.result;
		}
		await ctx.db.patch(job._id, {
			blockedReason,
			leaseUntil: undefined,
			nextAttemptAt: now + DELETION_RETRY_MS,
			phase: args.result === "queued" ? "verify" : job.phase,
			status: blockedReason ? "blocked" : "pending",
			vendorQueuedAt: args.result === "queued" ? now : job.vendorQueuedAt,
		});
		return null;
	},
	returns: v.null(),
});

/** Administrative escape hatch only after independent vendor confirmation. No public client access. */
export const confirmNoLinkedData = internalMutation({
	args: {
		...idArgs,
		expectedRequestedAt: v.number(),
		verification: v.literal("vendor-confirmed-no-linked-data"),
	},
	handler: async (ctx, args) => {
		const job = await ctx.db.get(args.id);
		if (
			!job ||
			job.requestedAt !== args.expectedRequestedAt ||
			!job.localComplete ||
			job.status !== "blocked" ||
			job.blockedReason !== "verification" ||
			job.phase !== "lookup" ||
			job.personIds.length !== 0 ||
			(job.leaseUntil ?? 0) > Date.now()
		) {
			throw new ConvexError("DELETION_REVIEW_CHANGED");
		}
		await finishDeletion(ctx, job, "operator");
		return null;
	},
	returns: v.null(),
});

/** Erasure retries never expire or silently abandon a blocked privacy request. */
export const sweep = internalMutation({
	args: {},
	handler: async (ctx) => {
		for (const status of ["pending", "blocked"] as const) {
			const jobs = await ctx.db
				.query("analytics_deletions")
				.withIndex("by_status_nextAttemptAt", (q) =>
					q.eq("status", status).lte("nextAttemptAt", Date.now())
				)
				.take(20);
			for (const job of jobs) {
				if (job.localComplete) {
					await ctx.scheduler.runAfter(0, internal.analyticsErasure.process, {
						id: job._id,
					});
				} else {
					await scheduleCleanup(ctx, job._id);
				}
			}
		}
		return null;
	},
	returns: v.null(),
});
