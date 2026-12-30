// biome-ignore-all lint/performance/noAwaitInLoops: Bounded erasure steps must complete in order.
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { ANALYTICS_NOTICE_VERSION } from "./domain/analyticsPolicy";
import schema from "./schema";
import { modules } from "./test.setup";

const NOW = Date.UTC(2026, 1, 1);
beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(NOW);
});
afterEach(() => {
	vi.clearAllTimers();
	vi.useRealTimers();
});

async function blockedRequest() {
	const t = convexTest(schema, modules);
	const owner = t.withIdentity({ subject: "alice" });
	const userId = await owner.mutation(api.users.create, {
		email: "test@example.com",
		name: "Test",
	});
	// Agreeing first is what makes the request need PostHog's confirmation.
	await owner.mutation(api.consent.record, {
		decision: "granted",
		expectedGeneration: 0,
		expectedSubject: "alice",
		noticeVersion: ANALYTICS_NOTICE_VERSION,
	});
	await owner.mutation(api.analyticsDeletion.request, {
		expectedSubject: "alice",
	});
	const job = await t.run(
		async (ctx) => await ctx.db.query("analytics_deletions").unique()
	);
	if (!job) {
		throw new Error("Missing request");
	}
	for (const _step of Array.from({ length: 6 })) {
		await t.mutation(internal.analyticsDeletion.cleanup, { id: job._id });
	}
	await t.run(async (ctx) => {
		await ctx.db.patch(job._id, {
			blockedReason: "verification",
			status: "blocked",
		});
	});
	return { job, owner, t, userId };
}

it("does not rebuild erased consent history when a newer denial arrives during erasure", async () => {
	const { t, owner } = await blockedRequest();
	await owner.mutation(api.consent.record, {
		decision: "denied",
		noticeVersion: ANALYTICS_NOTICE_VERSION,
	});
	await owner.mutation(api.consent.withdraw, { expectedSubject: "alice" });
	expect(
		await t.run(
			async (ctx) => await ctx.db.query("analytics_consent_history").collect()
		)
	).toEqual([]);
	expect(await owner.query(api.consent.get, {})).toMatchObject({
		allowed: false,
		decision: "withdrawn",
		generation: 4,
	});
});

it("records explicit operator verification without opting in or retaining vendor identifiers", async () => {
	const { t, owner, job, userId } = await blockedRequest();
	await t.mutation(internal.analyticsDeletion.confirmNoLinkedData, {
		expectedRequestedAt: job.requestedAt,
		id: job._id,
		verification: "vendor-confirmed-no-linked-data",
	});
	const receipt = await t.run(async (ctx) => await ctx.db.get(job._id));
	expect(receipt).toMatchObject({
		personIds: [],
		status: "complete",
		verificationMethod: "operator",
	});
	expect(receipt?.distinctId).toBeUndefined();
	expect(receipt?.userId).toBeUndefined();
	const consent = await owner.query(api.consent.get, {});
	expect(consent).toMatchObject({
		allowed: false,
		decision: "withdrawn",
		generation: 2,
		subject: "alice",
	});
	expect(consent.analyticsSubject).not.toBe("alice");
	expect(await t.run(async (ctx) => await ctx.db.get(userId))).not.toBeNull();
	await owner.mutation(api.consent.record, {
		decision: "granted",
		expectedGeneration: 2,
		expectedSubject: "alice",
		noticeVersion: ANALYTICS_NOTICE_VERSION,
	});
	expect(await owner.query(api.consent.get, {})).toMatchObject({
		allowed: true,
		analyticsSubject: consent.analyticsSubject,
		generation: 3,
	});
});

it("rejects stale operator evidence bound to a different request", async () => {
	const { t, job } = await blockedRequest();
	await expect(
		t.mutation(internal.analyticsDeletion.confirmNoLinkedData, {
			expectedRequestedAt: job.requestedAt - 1,
			id: job._id,
			verification: "vendor-confirmed-no-linked-data",
		})
	).rejects.toThrow("DELETION_REVIEW_CHANGED");
});

it.each([
	{ localComplete: false },
	{ leaseUntil: NOW + 60_000 },
	{ blockedReason: "configuration" as const },
	{
		personIds: ["00000000-0000-4000-8000-000000000001"],
		phase: "verify" as const,
	},
])("cannot acknowledge incomplete or unverified work: %j", async (patch) => {
	const { t, job } = await blockedRequest();
	await t.run(async (ctx) => {
		await ctx.db.patch(job._id, patch);
	});
	await expect(
		t.mutation(internal.analyticsDeletion.confirmNoLinkedData, {
			expectedRequestedAt: job.requestedAt,
			id: job._id,
			verification: "vendor-confirmed-no-linked-data",
		})
	).rejects.toThrow("DELETION_REVIEW_CHANGED");
});
