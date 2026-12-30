// biome-ignore-all lint/performance/noAwaitInLoops: Stateful transaction, retry and cleanup scenarios require ordered steps.
import { getFunctionName } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import {
	ANALYTICS_LEASE_MS,
	ANALYTICS_MAX_ATTEMPTS,
	ANALYTICS_QUEUE_TTL_MS,
} from "./domain/analyticsEvents";
import {
	ANALYTICS_NOTICE_VERSION,
	shiftUtcMonths,
} from "./domain/analyticsPolicy";
import { commitExpenseCreate } from "./domain/expenseOperations";
import schema from "./schema";
import { modules } from "./test.setup";

const createTest = () => convexTest(schema, modules);
type BackendTest = ReturnType<typeof createTest>;
const NOW = Date.UTC(2026, 0, 15, 12);
const FIRST = { campaign: "bio", medium: "profile", source: "github" };
const LATEST = { campaign: "launch", medium: "social", source: "x" };
const UUID_LOW = "00000000-0000-4000-8000-000000000001";
const UUID_MID = "00000000-0000-4000-8000-000000000002";
const UUID_HIGH = "00000000-0000-4000-8000-000000000003";
const UUID_V4 =
	/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
async function recordConsent(
	client: Pick<ReturnType<typeof createTest>, "query" | "mutation">,
	args: typeof grant
) {
	const state = await client.query(api.consent.get, {});
	return await client.mutation(api.consent.record, {
		...args,
		expectedGeneration: state.generation ?? 0,
		expectedSubject: state.subject ?? "",
	});
}

const grant = {
	decision: "granted",
	noticeVersion: ANALYTICS_NOTICE_VERSION,
} as const;
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(NOW);
	vi.stubEnv("POSTHOG_ENABLED", "true");
	vi.stubEnv("POSTHOG_PROJECT_TOKEN", " test-project-token ");
	fetchMock.mockReset();
	fetchMock.mockImplementation(
		async () => new Response('{"status":1}', { status: 200 })
	);
	vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
	vi.clearAllTimers();
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

async function createUser(t: BackendTest, subject = "alice", allowed = true) {
	const client = t.withIdentity({ subject });
	const userId = await client.mutation(api.users.create, {
		email: `${subject}@example.com`,
		name: "Private real name",
	});
	if (allowed) {
		await recordConsent(client, grant);
	}
	return { client, subject, userId };
}

type Owner = Awaited<ReturnType<typeof createUser>>;

async function observe(
	owner: Owner,
	observationId = UUID_MID,
	first = FIRST,
	latest = LATEST,
	consentGeneration?: number
) {
	const consent = await owner.client.query(api.consent.get, {});
	return await owner.client.mutation(api.analytics.recordAttribution, {
		consentGeneration: consentGeneration ?? consent.generation ?? 0,
		expectedSubject: owner.subject,
		first,
		latest,
		observationId,
	});
}

async function attribution(t: BackendTest, userId: Id<"users">) {
	return await t.run(
		async (ctx) =>
			await ctx.db
				.query("analytics_attribution")
				.withIndex("by_userId", (q) => q.eq("userId", userId))
				.unique()
	);
}

async function enqueue(
	t: BackendTest,
	userId: Id<"users">,
	overrides: Partial<{
		deduplicationKey: string;
		consentGeneration: number;
		occurredAt: number;
	}> = {}
) {
	return await t.mutation(internal.analytics.enqueue, {
		consentGeneration: 1,
		deduplicationKey: "expense:create:one",
		event: "expense_created",
		flags: { has_account: true, is_activation: true, path: "plan" },
		occurredAt: NOW,
		source: "web",
		userId,
		...overrides,
	});
}

async function queuedJob(t: BackendTest, userId: Id<"users">) {
	const id = await enqueue(t, userId);
	if (!id) {
		throw new Error("Expected an authorized outbox job");
	}
	return id;
}

async function drain(t: BackendTest) {
	await t.finishAllScheduledFunctions(() => vi.runAllTimers());
}

async function jobs(t: BackendTest) {
	return await t.run(
		async (ctx) => await ctx.db.query("analytics_outbox").collect()
	);
}

describe("authenticated attribution", () => {
	it.each(["unknown", "denied", "withdrawn", "stale"] as const)(
		"does not accept attribution with %s consent",
		async (state) => {
			const t = createTest();
			const owner = await createUser(t, "alice", false);
			if (state === "denied") {
				await owner.client.mutation(api.consent.record, {
					...grant,
					decision: "denied",
				});
			} else if (state === "withdrawn") {
				await owner.client.mutation(api.consent.withdraw, {});
			} else if (state === "stale") {
				await t.run(async (ctx) => {
					await ctx.db.insert("analytics_consent", {
						decision: "granted",
						noticeVersion: "old",
						updatedAt: NOW,
						userId: owner.userId,
					});
				});
			}
			// Even malformed input cannot create records when consent is absent.
			await observe(owner, "not-a-uuid", { ...FIRST, source: "private-name" });
			expect(await attribution(t, owner.userId)).toBeNull();
			expect(
				await t.run(
					async (ctx) =>
						await ctx.db.query("analytics_attribution_observations").collect()
				)
			).toEqual([]);
		}
	);

	it("requires authentication and rejects subject mismatch before linking", async () => {
		const t = createTest();
		const owner = await createUser(t);
		const input = {
			consentGeneration: 1,
			expectedSubject: "bob",
			first: FIRST,
			latest: LATEST,
			observationId: UUID_MID,
		};
		await expect(
			t.mutation(api.analytics.recordAttribution, input)
		).rejects.toThrow();
		await expect(
			owner.client.mutation(api.analytics.recordAttribution, input)
		).rejects.toThrow("ANALYTICS_SUBJECT_CHANGED");
		expect(await attribution(t, owner.userId)).toBeNull();
	});

	it.each([
		{ first: FIRST, latest: LATEST, observationId: "not-a-uuid" },
		{
			first: FIRST,
			latest: LATEST,
			observationId: "00000000-0000-4000-0000-000000000002",
		},
		{
			first: { ...FIRST, medium: "social" },
			latest: LATEST,
			observationId: UUID_MID,
		},
		{
			first: FIRST,
			latest: { ...LATEST, campaign: "private-note" },
			observationId: UUID_MID,
		},
		{
			first: { ...FIRST, source: "Github" },
			latest: LATEST,
			observationId: UUID_MID,
		},
	])(
		"rejects invalid UUID or non-allowlisted campaign atomically: %j",
		async (input) => {
			const t = createTest();
			const owner = await createUser(t);
			await expect(
				owner.client.mutation(api.analytics.recordAttribution, {
					consentGeneration: 1,
					expectedSubject: owner.subject,
					...input,
				})
			).rejects.toThrow("INVALID_ANALYTICS_ATTRIBUTION");
			expect(await attribution(t, owner.userId)).toBeNull();
			expect(
				await t.run(
					async (ctx) =>
						await ctx.db.query("analytics_attribution_observations").collect()
				)
			).toEqual([]);
		}
	);

	it("uses server timestamps, preserves first touch, and ignores duplicate observation IDs", async () => {
		const t = createTest();
		const owner = await createUser(t);
		await observe(owner, UUID_LOW, FIRST, FIRST);
		const initial = await attribution(t, owner.userId);
		expect(initial).toMatchObject({
			expiresAt: shiftUtcMonths(initial?.firstAcceptedAt ?? 0, 12),
			first: FIRST,
			firstAcceptedAt: initial?.firstAcceptedAt,
			latest: FIRST,
			latestAcceptedAt: initial?.firstAcceptedAt,
		});
		vi.setSystemTime(NOW + 1000);
		await observe(owner, UUID_HIGH, LATEST, LATEST);
		const updated = await attribution(t, owner.userId);
		expect(updated).toMatchObject({
			first: FIRST,
			firstAcceptedAt: initial?.firstAcceptedAt,
			latest: LATEST,
			latestAcceptedAt: NOW + 1000,
			latestObservationId: UUID_HIGH,
		});
		vi.setSystemTime(NOW + 2000);
		await observe(owner, UUID_HIGH, FIRST, FIRST);
		expect(await attribution(t, owner.userId)).toEqual(updated);
		expect(
			await t.run(
				async (ctx) =>
					await ctx.db.query("analytics_attribution_observations").collect()
			)
		).toHaveLength(2);
	});

	it("orders equal timestamps by UUID and never moves latest backwards", async () => {
		const t = createTest();
		const owner = await createUser(t);
		await owner.client.run(async (ctx) => {
			const record = async (observationId: string, campaign: typeof FIRST) =>
				await ctx.runMutation(api.analytics.recordAttribution, {
					consentGeneration: 1,
					expectedSubject: owner.subject,
					first: campaign,
					latest: campaign,
					observationId,
				});
			await record(UUID_MID, FIRST);
			await record(UUID_LOW, LATEST);
			const initial = await ctx.db.query("analytics_attribution").unique();
			expect(initial).toMatchObject({
				latest: FIRST,
				latestObservationId: UUID_MID,
			});
			await record(UUID_HIGH, LATEST);
			const latest = await ctx.db.query("analytics_attribution").unique();
			expect(latest).toMatchObject({
				first: FIRST,
				latest: LATEST,
				latestObservationId: UUID_HIGH,
			});
			if (!latest) {
				throw new Error("Missing attribution fixture");
			}
			// Keep a newer accepted observation while this transaction observes an older time.
			await ctx.db.patch(latest._id, { latestAcceptedAt: Date.now() + 1000 });
			await record("00000000-0000-4000-8000-000000000004", FIRST);
			expect(await ctx.db.get(latest._id)).toMatchObject({
				latest: LATEST,
				latestAcceptedAt: Date.now() + 1000,
			});
		});
	});

	it("isolates owners using the same UUID and clears withdrawal before regrant", async () => {
		const t = createTest();
		const alice = await createUser(t);
		const bob = await createUser(t, "bob");
		await observe(alice, UUID_MID, FIRST, FIRST);
		await observe(bob, UUID_MID, LATEST, LATEST);
		await alice.client.mutation(api.consent.withdraw, {});
		expect(await attribution(t, alice.userId)).toBeNull();
		expect(await attribution(t, bob.userId)).toMatchObject({ first: LATEST });
		await drain(t);
		const observations = await t.run(
			async (ctx) =>
				await ctx.db.query("analytics_attribution_observations").collect()
		);
		expect(observations.map((row) => row.userId)).toEqual([bob.userId]);
		await recordConsent(alice.client, grant);
		await observe(alice, UUID_MID, LATEST, LATEST);
		expect(await attribution(t, alice.userId)).toMatchObject({ first: LATEST });
	});

	it("rejects stale browser generation after withdrawal and regrant at the same timestamp", async () => {
		const t = createTest();
		const owner = await createUser(t);
		await observe(owner);
		await owner.client.run(async (ctx) => {
			await ctx.runMutation(api.consent.withdraw, {});
			await ctx.runMutation(api.consent.record, {
				...grant,
				expectedGeneration: 2,
				expectedSubject: owner.subject,
			});
			const input = {
				expectedSubject: owner.subject,
				first: LATEST,
				latest: LATEST,
				observationId: UUID_HIGH,
			};
			await ctx.runMutation(api.analytics.recordAttribution, {
				...input,
				consentGeneration: 1,
			});
			expect(await ctx.db.query("analytics_attribution").unique()).toBeNull();
			await ctx.runMutation(api.analytics.recordAttribution, {
				...input,
				consentGeneration: 3,
			});
			expect(
				await ctx.db.query("analytics_attribution").unique()
			).toMatchObject({
				first: LATEST,
				firstAcceptedAt: Date.now(),
			});
		});
	});

	it("does not persist browser attribution when the backend kill switch is disabled", async () => {
		const t = createTest();
		const owner = await createUser(t);
		vi.stubEnv("POSTHOG_ENABLED", "false");
		await observe(owner);
		expect(await attribution(t, owner.userId)).toBeNull();
	});

	it("starts fresh at expiry and does not attach expired campaigns to jobs", async () => {
		const t = createTest();
		const owner = await createUser(t);
		await observe(owner, UUID_MID, FIRST, FIRST);
		await t.run(async (ctx) => {
			const saved = await ctx.db.query("analytics_attribution").unique();
			const seen = await ctx.db
				.query("analytics_attribution_observations")
				.unique();
			if (!(saved && seen)) {
				throw new Error("Missing attribution fixture");
			}
			await ctx.db.patch(saved._id, { expiresAt: NOW });
			await ctx.db.patch(seen._id, { expiresAt: NOW });
		});
		const id = await queuedJob(t, owner.userId);
		expect(await t.run(async (ctx) => await ctx.db.get(id))).not.toHaveProperty(
			"attribution"
		);
		await observe(owner, UUID_MID, LATEST, LATEST);
		expect(await attribution(t, owner.userId)).toMatchObject({
			first: LATEST,
			firstAcceptedAt: (await attribution(t, owner.userId))?.latestAcceptedAt,
			latest: LATEST,
		});
	});
});

describe("outbox authorization and leases", () => {
	it.each([
		"unknown",
		"denied",
		"withdrawn",
		"stale",
		"deleted",
		"generation",
		"expired",
		"disabled",
		"missing-token",
	] as const)("refuses enqueue for %s", async (reason) => {
		const t = createTest();
		const owner = await createUser(t, "alice", reason !== "unknown");
		if (reason === "denied") {
			await owner.client.mutation(api.consent.record, {
				...grant,
				decision: "denied",
			});
		} else if (reason === "withdrawn") {
			await owner.client.mutation(api.consent.withdraw, {});
		} else if (reason === "stale") {
			await t.run(async (ctx) => {
				const consent = await ctx.db.query("analytics_consent").unique();
				if (!consent) {
					throw new Error("Missing consent fixture");
				}
				await ctx.db.patch(consent._id, { noticeVersion: "old" });
			});
		} else if (reason === "deleted") {
			await t.run(async (ctx) => await ctx.db.delete(owner.userId));
		} else if (reason === "disabled") {
			vi.stubEnv("POSTHOG_ENABLED", "false");
		} else if (reason === "missing-token") {
			vi.stubEnv("POSTHOG_PROJECT_TOKEN", " ");
		}
		expect(
			await enqueue(t, owner.userId, {
				consentGeneration: reason === "generation" ? 0 : 1,
				occurredAt: reason === "expired" ? NOW - ANALYTICS_QUEUE_TTL_MS : NOW,
			})
		).toBeNull();
		expect(await jobs(t)).toEqual([]);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("deduplicates per owner with one persisted UUID and snapshots attribution", async () => {
		const t = createTest();
		const alice = await createUser(t);
		const bob = await createUser(t, "bob");
		await observe(alice, UUID_LOW, FIRST, FIRST);
		const id = await queuedJob(t, alice.userId);
		const initial = await t.run(async (ctx) => await ctx.db.get(id));
		await observe(alice, UUID_HIGH, LATEST, LATEST);
		expect(await enqueue(t, alice.userId)).toBe(id);
		expect(await t.run(async (ctx) => await ctx.db.get(id))).toEqual(initial);
		expect(initial?.eventId).toMatch(UUID_V4);
		expect(initial?.attribution).toEqual({ first: FIRST, latest: FIRST });
		const bobId = await queuedJob(t, bob.userId);
		expect(bobId).not.toBe(id);
		expect(await jobs(t)).toHaveLength(2);
	});

	it("prevents overlapping claims and rejects stale attempt reads and finishes", async () => {
		const t = createTest();
		const owner = await createUser(t);
		const id = await queuedJob(t, owner.userId);
		const first = await t.mutation(internal.analytics.claim, { id });
		expect(first).toMatchObject({ attempt: 1, distinctId: owner.subject });
		expect(await t.mutation(internal.analytics.claim, { id })).toBeNull();
		expect(
			await t.query(internal.analytics.mayDispatch, { attempt: 1, id })
		).toBe(true);
		const claimedJob = await t.run(async (ctx) => await ctx.db.get(id));
		vi.setSystemTime(claimedJob?.leaseUntil ?? 0);
		expect(
			await t.query(internal.analytics.mayDispatch, { attempt: 1, id })
		).toBe(false);
		const second = await t.mutation(internal.analytics.claim, { id });
		expect(second).toMatchObject({ attempt: 2, eventId: first?.eventId });
		expect(
			await t.query(internal.analytics.mayDispatch, { attempt: 1, id })
		).toBe(false);
		await t.mutation(internal.analytics.finish, {
			attempt: 1,
			id,
			result: "sent",
		});
		expect(await t.run(async (ctx) => await ctx.db.get(id))).toMatchObject({
			attempts: 2,
			status: "sending",
		});
		await t.mutation(internal.analytics.finish, {
			attempt: 2,
			id,
			result: "sent",
		});
		expect(await t.mutation(internal.analytics.claim, { id })).toBeNull();
	});

	it.each(["withdraw-regrant", "deleted", "disabled", "expired"] as const)(
		"blocks already claimed dispatch after %s",
		async (reason) => {
			const t = createTest();
			const owner = await createUser(t);
			const id = await queuedJob(t, owner.userId);
			await t.mutation(internal.analytics.claim, { id });
			if (reason === "withdraw-regrant") {
				// Nested calls share the same pinned Convex transaction millisecond.
				await owner.client.run(async (ctx) => {
					await ctx.runMutation(api.consent.withdraw, {});
					await ctx.runMutation(api.consent.record, {
						...grant,
						expectedGeneration: 2,
						expectedSubject: owner.subject,
					});
				});
				expect(await owner.client.query(api.consent.get, {})).toMatchObject({
					allowed: true,
					generation: 3,
				});
				expect(await enqueue(t, owner.userId)).toBeNull();
			} else if (reason === "deleted") {
				await t.run(async (ctx) => await ctx.db.delete(owner.userId));
			} else if (reason === "disabled") {
				vi.stubEnv("POSTHOG_ENABLED", "false");
			} else {
				vi.setSystemTime(NOW + ANALYTICS_QUEUE_TTL_MS);
			}
			expect(
				await t.query(internal.analytics.mayDispatch, { attempt: 1, id })
			).toBe(false);
			await t.mutation(internal.analytics.finish, {
				attempt: 1,
				id,
				result: "retry",
			});
			expect(await t.run(async (ctx) => await ctx.db.get(id))).toMatchObject({
				status: "discarded",
			});
			await t.action(internal.analyticsDelivery.deliver, { id });
			expect(fetchMock).not.toHaveBeenCalled();
		}
	);

	it.each(["withdrawn", "stale", "deleted", "disabled"] as const)(
		"drops pending work before fetching when authorization becomes %s",
		async (reason) => {
			const t = createTest();
			const owner = await createUser(t);
			const id = await queuedJob(t, owner.userId);
			if (reason === "withdrawn") {
				await owner.client.mutation(api.consent.withdraw, {});
			} else if (reason === "deleted") {
				await t.run(async (ctx) => await ctx.db.delete(owner.userId));
			} else if (reason === "disabled") {
				vi.stubEnv("POSTHOG_ENABLED", "false");
			} else {
				await t.run(async (ctx) => {
					const consent = await ctx.db.query("analytics_consent").unique();
					if (!consent) {
						throw new Error("Missing consent fixture");
					}
					await ctx.db.patch(consent._id, { noticeVersion: "old" });
				});
			}
			await t.action(internal.analyticsDelivery.deliver, { id });
			expect(await t.run(async (ctx) => await ctx.db.get(id))).toMatchObject({
				attempts: 0,
				status: "discarded",
			});
			expect(fetchMock).not.toHaveBeenCalled();
		}
	);

	it("does not let old-generation cleanup delete regranted work", async () => {
		const t = createTest();
		const owner = await createUser(t);
		const oldId = await queuedJob(t, owner.userId);
		await owner.client.mutation(api.consent.withdraw, {});
		await recordConsent(owner.client, grant);
		const newId = await enqueue(t, owner.userId, {
			consentGeneration: 3,
			deduplicationKey: "new",
		});
		await t.mutation(internal.analytics.cleanupConsent, {
			maximumGeneration: 2,
			userId: owner.userId,
		});
		expect(await t.run(async (ctx) => await ctx.db.get(oldId))).toBeNull();
		expect(newId).not.toBeNull();
		expect(await jobs(t)).toMatchObject([{ _id: newId, consentGeneration: 3 }]);
	});
});

describe("delivery", () => {
	it("sends only the minimal allowlisted JSON and accepts successful HTTP responses", async () => {
		const t = createTest();
		const owner = await createUser(t);
		await observe(owner);
		const id = await queuedJob(t, owner.userId);
		const persisted = await t.run(async (ctx) => await ctx.db.get(id));
		await t.action(internal.analyticsDelivery.deliver, { id });
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [url, request] = fetchMock.mock.calls[0];
		expect(url).toBe("https://eu.i.posthog.com/i/v0/e/");
		expect(request).toMatchObject({
			cache: "no-store",
			credentials: "omit",
			headers: { "Content-Type": "application/json" },
			method: "POST",
			redirect: "error",
		});
		expect(request?.signal).toBeInstanceOf(AbortSignal);
		expect(JSON.parse(String(request?.body))).toEqual({
			api_key: "test-project-token",
			distinct_id: owner.subject,
			event: "expense_created",
			properties: {
				$geoip_disable: true,
				$ip: "0.0.0.0",
				existing_user: false,
				first_utm_campaign: "bio",
				first_utm_medium: "profile",
				first_utm_source: "github",
				has_account: true,
				is_activation: true,
				latest_utm_campaign: "launch",
				latest_utm_medium: "social",
				latest_utm_source: "x",
				schema_version: 1,
				source: "web",
			},
			timestamp: "2026-01-15T12:00:00.000Z",
			uuid: persisted?.eventId,
		});
		expect(await t.run(async (ctx) => await ctx.db.get(id))).toMatchObject({
			attempts: 1,
			status: "sent",
		});
		await t.action(internal.analyticsDelivery.deliver, { id });
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it.each([408, 429, 500, 503, "network"] as const)(
		"retries transient or ambiguous response %s with unchanged UUID",
		async (response) => {
			const t = createTest();
			const owner = await createUser(t);
			const id = await queuedJob(t, owner.userId);
			if (typeof response === "number") {
				fetchMock.mockResolvedValueOnce(
					new Response("private server error", { status: response })
				);
			} else {
				fetchMock.mockRejectedValueOnce(new Error("connection lost"));
			}
			await t.action(internal.analyticsDelivery.deliver, { id });
			expect(await t.run(async (ctx) => await ctx.db.get(id))).toMatchObject({
				attempts: 1,
				nextAttemptAt: expect.any(Number),
				status: "pending",
			});
			await t.action(internal.analyticsDelivery.deliver, { id });
			expect(fetchMock).toHaveBeenCalledTimes(1);
			const pending = await t.run(async (ctx) => await ctx.db.get(id));
			expect(pending?.nextAttemptAt).toBeGreaterThanOrEqual(NOW + 2000);
			vi.setSystemTime(pending?.nextAttemptAt ?? 0);
			await t.action(internal.analyticsDelivery.deliver, { id });
			expect(fetchMock).toHaveBeenCalledTimes(2);
			expect(fetchMock.mock.calls[1][1]?.body).toBe(
				fetchMock.mock.calls[0][1]?.body
			);
			expect(await t.run(async (ctx) => await ctx.db.get(id))).toMatchObject({
				attempts: 2,
				status: "sent",
			});
		}
	);

	it.each([400, 401, 403, 404, 422])(
		"drops permanent HTTP %s failures",
		async (status) => {
			const t = createTest();
			const owner = await createUser(t);
			const id = await queuedJob(t, owner.userId);
			fetchMock.mockResolvedValueOnce(
				new Response("private error", { status })
			);
			await t.action(internal.analyticsDelivery.deliver, { id });
			expect(await t.run(async (ctx) => await ctx.db.get(id))).toMatchObject({
				attempts: 1,
				status: "discarded",
			});
			vi.setSystemTime(NOW + 100_000);
			await t.action(internal.analyticsDelivery.deliver, { id });
			expect(fetchMock).toHaveBeenCalledTimes(1);
		}
	);

	it("aborts a stalled request after ten seconds and retries without failing the action", async () => {
		const t = createTest();
		const owner = await createUser(t);
		const id = await queuedJob(t, owner.userId);
		let started: () => void = () => {
			throw new Error("Fetch started before its test barrier was installed");
		};
		const ready = new Promise<void>((resolve) => {
			started = resolve;
		});
		fetchMock.mockImplementation(
			(_url, request) =>
				new Promise((_resolve, reject) => {
					request?.signal?.addEventListener(
						"abort",
						() => reject(new Error("aborted")),
						{ once: true }
					);
					started();
				})
		);
		const delivery = t.action(internal.analyticsDelivery.deliver, { id });
		await ready;
		const signal = fetchMock.mock.calls[0]?.[1]?.signal;
		expect(signal?.aborted).toBe(false);
		await vi.advanceTimersByTimeAsync(10_000);
		await delivery;
		expect(signal?.aborted).toBe(true);
		expect(await t.run(async (ctx) => await ctx.db.get(id))).toMatchObject({
			attempts: 1,
			status: "pending",
		});
	});

	it("discards at the maximum attempts without another request", async () => {
		const t = createTest();
		const owner = await createUser(t);
		const id = await queuedJob(t, owner.userId);
		fetchMock.mockImplementation(
			async () => new Response("retry", { status: 503 })
		);
		for (let attempt = 1; attempt <= ANALYTICS_MAX_ATTEMPTS; attempt += 1) {
			await t.action(internal.analyticsDelivery.deliver, { id });
			const job = await t.run(async (ctx) => await ctx.db.get(id));
			expect(job).toMatchObject({
				attempts: attempt,
				status: attempt === ANALYTICS_MAX_ATTEMPTS ? "discarded" : "pending",
			});
			vi.setSystemTime(job?.nextAttemptAt ?? NOW);
		}
		await t.action(internal.analyticsDelivery.deliver, { id });
		expect(fetchMock).toHaveBeenCalledTimes(ANALYTICS_MAX_ATTEMPTS);
		const bodies = fetchMock.mock.calls.map((call) => call[1]?.body);
		expect(new Set(bodies).size).toBe(1);
	});

	it.each(['{"status":"Ok"}', "{}", "not json", ""])(
		"accepts HTTP success without depending on JSON shape: %s",
		async (body) => {
			const t = createTest();
			const owner = await createUser(t);
			const id = await queuedJob(t, owner.userId);
			fetchMock.mockResolvedValueOnce(new Response(body, { status: 200 }));
			await t.action(internal.analyticsDelivery.deliver, { id });
			expect(await t.run(async (ctx) => await ctx.db.get(id))).toMatchObject({
				attempts: 1,
				status: "sent",
			});
			expect(fetchMock).toHaveBeenCalledTimes(1);
		}
	);

	it("does not cancel the last allowed attempt while its lease is active", async () => {
		const t = createTest();
		const owner = await createUser(t);
		const id = await queuedJob(t, owner.userId);
		await t.run(
			async (ctx) =>
				await ctx.db.patch(id, {
					attempts: ANALYTICS_MAX_ATTEMPTS,
					leaseUntil: NOW + ANALYTICS_LEASE_MS,
					status: "sending",
				})
		);
		expect(await t.mutation(internal.analytics.claim, { id })).toBeNull();
		expect(
			await t.query(internal.analytics.mayDispatch, {
				attempt: ANALYTICS_MAX_ATTEMPTS,
				id,
			})
		).toBe(true);
		await t.mutation(internal.analytics.finish, {
			attempt: ANALYTICS_MAX_ATTEMPTS,
			id,
			result: "sent",
		});
		expect(await t.run(async (ctx) => await ctx.db.get(id))).toMatchObject({
			attempts: ANALYTICS_MAX_ATTEMPTS,
			status: "sent",
		});
	});

	it("discards exhausted abandoned leases at claim time", async () => {
		const t = createTest();
		const owner = await createUser(t);
		const id = await queuedJob(t, owner.userId);
		await t.run(
			async (ctx) =>
				await ctx.db.patch(id, {
					attempts: ANALYTICS_MAX_ATTEMPTS,
					leaseUntil: NOW,
					status: "sending",
				})
		);
		await t.action(internal.analyticsDelivery.deliver, { id });
		expect(await t.run(async (ctx) => await ctx.db.get(id))).toMatchObject({
			status: "discarded",
		});
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe("maintenance", () => {
	it("continues bounded consent cleanup until all old-generation records are removed", async () => {
		const t = createTest();
		const owner = await createUser(t);
		await t.run(async (ctx) => {
			for (let index = 0; index < 105; index += 1) {
				await ctx.db.insert("analytics_attribution_observations", {
					consentGeneration: 1,
					expiresAt: NOW + 100_000,
					observationId: String(index),
					userId: owner.userId,
				});
				await ctx.db.insert("analytics_outbox", {
					attempts: 0,
					consentGeneration: 1,
					deduplicationKey: String(index),
					event: "expense_created",
					eventId: UUID_MID,
					existingUser: false,
					expiresAt: NOW + 100_000,
					flags: {},
					nextAttemptAt: NOW,
					occurredAt: NOW,
					source: "web",
					status: "pending",
					userId: owner.userId,
				});
			}
		});
		await t.mutation(internal.analytics.cleanupConsent, {
			maximumGeneration: 1,
			userId: owner.userId,
		});
		expect(await jobs(t)).toHaveLength(5);
		await drain(t);
		expect(await jobs(t)).toHaveLength(0);
		expect(
			await t.run(
				async (ctx) =>
					await ctx.db.query("analytics_attribution_observations").collect()
			)
		).toHaveLength(0);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("recovers expired leases and due retries but not active leases or future retries", async () => {
		const t = createTest();
		const owner = await createUser(t);
		const expired = await queuedJob(t, owner.userId);
		const active = await enqueue(t, owner.userId, {
			deduplicationKey: "active",
		});
		const future = await enqueue(t, owner.userId, {
			deduplicationKey: "future",
		});
		const pending = await enqueue(t, owner.userId, {
			deduplicationKey: "pending",
		});
		if (!(active && future && pending)) {
			throw new Error("Missing jobs");
		}
		// Consume initial scheduling while blocked, so only the sweeper can recover them.
		await t.run(async (ctx) => {
			for (const id of [expired, active, future, pending]) {
				await ctx.db.patch(id, { nextAttemptAt: NOW + 1000 });
			}
		});
		await drain(t);
		expect(fetchMock).not.toHaveBeenCalled();
		await t.run(async (ctx) => {
			await ctx.db.patch(expired, {
				attempts: 1,
				leaseUntil: NOW,
				nextAttemptAt: NOW,
				status: "sending",
			});
			await ctx.db.patch(active, {
				attempts: 1,
				leaseUntil: NOW + ANALYTICS_LEASE_MS,
				nextAttemptAt: NOW,
				status: "sending",
			});
			await ctx.db.patch(pending, { nextAttemptAt: NOW });
		});
		await t.mutation(internal.analytics.maintenance, {});
		await drain(t);
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(await t.run(async (ctx) => await ctx.db.get(expired))).toMatchObject(
			{ attempts: 2, status: "sent" }
		);
		expect(await t.run(async (ctx) => await ctx.db.get(pending))).toMatchObject(
			{ attempts: 1, status: "sent" }
		);
		expect(await t.run(async (ctx) => await ctx.db.get(active))).toMatchObject({
			attempts: 1,
			status: "sending",
		});
		expect(await t.run(async (ctx) => await ctx.db.get(future))).toMatchObject({
			attempts: 0,
			status: "pending",
		});
	});

	it("prunes at most 100 expired rows per table per sweep and preserves live rows", async () => {
		const t = createTest();
		const owner = await createUser(t);
		await t.run(async (ctx) => {
			for (let index = 0; index < 102; index += 1) {
				const expiresAt = index === 101 ? NOW + 1000 : NOW;
				await ctx.db.insert("analytics_attribution", {
					expiresAt,
					first: FIRST,
					firstAcceptedAt: NOW,
					latest: FIRST,
					latestAcceptedAt: NOW,
					latestObservationId: UUID_MID,
					userId: owner.userId,
				});
				await ctx.db.insert("analytics_attribution_observations", {
					consentGeneration: 1,
					expiresAt,
					observationId: String(index),
					userId: owner.userId,
				});
				await ctx.db.insert("analytics_outbox", {
					attempts: 1,
					consentGeneration: 1,
					deduplicationKey: String(index),
					event: "expense_deleted",
					eventId: UUID_MID,
					existingUser: false,
					expiresAt,
					flags: {},
					nextAttemptAt: NOW,
					occurredAt: NOW,
					source: "web",
					status: "sent",
					userId: owner.userId,
				});
			}
		});
		await t.mutation(internal.analytics.maintenance, {});
		const remaining = await t.run(async (ctx) => ({
			attribution: await ctx.db.query("analytics_attribution").collect(),
			observations: await ctx.db
				.query("analytics_attribution_observations")
				.collect(),
			outbox: await ctx.db.query("analytics_outbox").collect(),
		}));
		for (const rows of Object.values(remaining)) {
			expect(rows).toHaveLength(2);
			expect(rows.filter((row) => row.expiresAt > NOW)).toHaveLength(1);
		}
		await t.mutation(internal.analytics.maintenance, {});
		expect(await jobs(t)).toHaveLength(1);
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

it("does not replay the cycle milestone when an existing onboarding cycle is edited after deduplication expires", async () => {
	const t = createTest();
	const owner = await createUser(t);
	await owner.client.mutation(api.users.beginOnboarding, {
		currency: "USD",
		path: "free",
	});
	const input = {
		endDate: "2026-02-01",
		name: "Cycle",
		startDate: "2026-01-01",
	};
	const cycleId = await owner.client.mutation(
		api.cycles.saveOnboardingCycle,
		input
	);
	await drain(t);
	expect(await jobs(t)).toMatchObject([
		{ event: "cycle_created", flags: { is_repeat: false } },
		{ event: "onboarding_step_completed", flags: { step: "cycle" } },
	]);
	vi.setSystemTime(NOW + ANALYTICS_QUEUE_TTL_MS + 1000);
	await t.mutation(internal.analytics.maintenance, {});
	await drain(t);
	expect(await jobs(t)).toEqual([]);
	fetchMock.mockClear();
	await owner.client.mutation(api.cycles.saveOnboardingCycle, {
		...input,
		cycleId,
		name: "Updated cycle",
	});
	await drain(t);
	expect(await jobs(t)).toEqual([]);
	expect(fetchMock).not.toHaveBeenCalled();
});

describe("cycle creation", () => {
	it("tells a first cycle from a later one without sending its details", async () => {
		const t = createTest();
		const owner = await createUser(t);
		for (const month of ["01", "02"]) {
			await owner.client.mutation(api.cycles.create, {
				endDate: `2026-${month}-20`,
				name: "Private cycle name",
				startDate: `2026-${month}-01`,
			});
			vi.setSystemTime(Date.now() + 1000);
		}
		await drain(t);
		const created = (await jobs(t))
			.filter((job) => job.event === "cycle_created")
			.sort((a, b) => a.occurredAt - b.occurredAt);
		expect(created.map((job) => job.flags)).toEqual([
			{ is_repeat: false },
			{ is_repeat: true },
		]);
		expect(JSON.stringify(created)).not.toContain("Private");
	});
});

describe("durable expense activation", () => {
	it("marks only the first committed expense and survives deletion and recreation", async () => {
		const t = createTest();
		const owner = await createUser(t);
		expect(await owner.client.query(api.users.get, {})).toMatchObject({
			expenseRecordingVersion: 1,
		});
		const first = await owner.client.mutation(api.expenses.create, {
			amount: 12.34,
			date: "2026-01-15",
			spentOn: "Private merchant note",
		});
		await owner.client.mutation(api.expenses.remove, { id: first._id });
		vi.setSystemTime(NOW + 1000);
		await owner.client.mutation(api.expenses.create, {
			amount: 99.87,
			date: "2026-01-15",
		});
		await drain(t);
		const created = (await jobs(t))
			.filter((job) => job.event === "expense_created")
			.sort((a, b) => a.occurredAt - b.occurredAt);
		expect(created.map((job) => job.flags.time_to_first_expense)).toEqual([
			"under_10_minutes",
			undefined,
		]);
		expect(created.map((job) => job.flags.is_activation)).toEqual([
			true,
			false,
		]);
		expect(created.every((job) => !job.existingUser)).toBe(true);
		expect(await owner.client.query(api.users.get, {})).toMatchObject({
			firstExpenseCreatedAt: first.createdAt,
		});
		for (const [, request] of fetchMock.mock.calls) {
			expect(String(request?.body)).not.toContain("Private merchant note");
			expect(String(request?.body)).not.toContain("Private real name");
			expect(String(request?.body)).not.toContain("12.34");
			expect(String(request?.body)).not.toContain("99.87");
		}
	});

	it.each(["unknown", "denied"] as const)(
		"does not backfill a first expense recorded with %s consent after grant",
		async (state) => {
			const t = createTest();
			const owner = await createUser(t, "alice", false);
			if (state === "denied") {
				await owner.client.mutation(api.consent.record, {
					...grant,
					decision: "denied",
				});
			}
			const firstExpense = await owner.client.mutation(api.expenses.create, {
				amount: 10,
				date: "2026-01-15",
			});
			await drain(t);
			expect(await jobs(t)).toEqual([]);
			expect(fetchMock).not.toHaveBeenCalled();
			expect(await owner.client.query(api.users.get, {})).toMatchObject({
				firstExpenseCreatedAt: firstExpense.createdAt,
			});
			await recordConsent(owner.client, grant);
			await drain(t);
			expect(await jobs(t)).toEqual([]);
			await owner.client.mutation(api.expenses.create, {
				amount: 20,
				date: "2026-01-15",
			});
			await drain(t);
			expect(await jobs(t)).toMatchObject([
				{ event: "expense_created", flags: { is_activation: false } },
			]);
		}
	);

	it("treats legacy users without recording version as existing and never new activations", async () => {
		const t = createTest();
		const userId = await t.run(
			async (ctx) =>
				await ctx.db.insert("users", {
					clerkId: "legacy",
					createdAt: NOW - 1000,
					email: "legacy@example.com",
				})
		);
		const client = t.withIdentity({ subject: "legacy" });
		await recordConsent(client, grant);
		await client.mutation(api.expenses.create, {
			amount: 10,
			date: "2026-01-15",
		});
		await drain(t);
		expect(await jobs(t)).toMatchObject([
			{ existingUser: true, flags: { is_activation: false }, userId },
		]);
		const payload = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
		expect(payload.properties).toMatchObject({
			existing_user: true,
			is_activation: false,
		});
		expect(await client.query(api.users.get, {})).not.toHaveProperty(
			"expenseRecordingVersion"
		);
		expect(await client.query(api.users.get, {})).not.toHaveProperty(
			"firstExpenseCreatedAt"
		);
	});

	it("failed business validation emits nothing and does not consume activation", async () => {
		const t = createTest();
		const owner = await createUser(t);
		await expect(
			owner.client.mutation(api.expenses.create, {
				amount: -1,
				date: "2026-01-15",
			})
		).rejects.toThrow("INVALID_EXPENSE_AMOUNT");
		await drain(t);
		expect(await jobs(t)).toEqual([]);
		expect(await owner.client.query(api.users.get, {})).not.toHaveProperty(
			"firstExpenseCreatedAt"
		);
		expect(
			await t.run(async (ctx) => await ctx.db.query("expenses").collect())
		).toEqual([]);
		expect(fetchMock).not.toHaveBeenCalled();
		await owner.client.mutation(api.expenses.create, {
			amount: 1,
			date: "2026-01-15",
		});
		await drain(t);
		expect(await jobs(t)).toMatchObject([{ flags: { is_activation: true } }]);
	});

	it("rolls back an inserted expense when the financial commit fails", async () => {
		const t = createTest();
		const owner = await createUser(t);
		const other = await createUser(t, "other");
		const [accountType] = await other.client.query(api.accountTypes.list, {});
		if (!accountType) {
			throw new Error("Missing account type");
		}
		const accountId = await t.run(
			async (ctx) =>
				await ctx.db.insert("accounts", {
					accountTypeId: accountType._id,
					createdAt: NOW,
					currentBalance: 100,
					name: "Other owner bank",
					startingBalance: 100,
					userId: other.userId,
				})
		);
		// Bypass preparation to force failure after the expense insert, inside the transaction.
		await expect(
			t.run(
				async (ctx) =>
					await commitExpenseCreate(ctx, {
						prepared: {
							accountId,
							accountSource: "explicit",
							amount: 25,
							categorySource: "none",
							currency: "USD",
							date: "2026-01-15",
							tagIds: [],
						},
						source: "web",
						userId: owner.userId,
					})
			)
		).rejects.toThrow();
		await drain(t);
		expect(
			await t.run(async (ctx) => await ctx.db.query("expenses").collect())
		).toEqual([]);
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("account_transactions").collect()
			)
		).toEqual([]);
		expect(
			await t.run(async (ctx) => await ctx.db.get(accountId))
		).toMatchObject({ currentBalance: 100 });
		expect(await owner.client.query(api.users.get, {})).not.toHaveProperty(
			"firstExpenseCreatedAt"
		);
		expect(await jobs(t)).toEqual([]);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("CLI idempotent replay schedules one outcome and retains the same financial result", async () => {
		const t = createTest();
		const owner = await createUser(t);
		const input = {
			agent: true,
			amount: 10,
			date: "2026-01-15",
			idempotencyKey: "analytics-cli-create",
		};
		const first = await owner.client.mutation(
			api.cli.v1.expenses.create,
			input
		);
		const replay = await owner.client.mutation(
			api.cli.v1.expenses.create,
			input
		);
		expect(replay).toEqual(first);
		await drain(t);
		expect(await jobs(t)).toMatchObject([
			{ flags: { is_activation: true }, source: "cli_agent" },
		]);
		expect(
			await t.run(async (ctx) => await ctx.db.query("expenses").collect())
		).toHaveLength(1);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it("commits financial state even when advisory analytics scheduling throws", async () => {
		const t = createTest();
		const owner = await createUser(t);
		const [accountType] = await owner.client.query(api.accountTypes.list, {});
		if (!accountType) {
			throw new Error("Missing seeded account type");
		}
		const accountId = await t.run(
			async (ctx) =>
				await ctx.db.insert("accounts", {
					accountTypeId: accountType._id,
					createdAt: NOW,
					currentBalance: 100,
					name: "Private bank",
					startingBalance: 100,
					userId: owner.userId,
				})
		);
		const runAfter = vi.fn<
			(delay: number, name: string, args: unknown) => Promise<never>
		>(() => Promise.reject(new Error("scheduler unavailable")));
		let transactionTime = 0;
		const expense = await t.run(async (ctx) => {
			transactionTime = Date.now();
			const wrapped: MutationCtx = {
				...ctx,
				scheduler: {
					...ctx.scheduler,
					runAfter: async (delay, reference, ...args) =>
						await runAfter(delay, getFunctionName(reference), args[0]),
				},
			};
			return await commitExpenseCreate(wrapped, {
				now: NOW,
				prepared: {
					accountId,
					accountSource: "explicit",
					amount: 25,
					categorySource: "none",
					currency: "USD",
					date: "2026-01-15",
					spentOn: "Private note",
					tagIds: [],
				},
				source: "web",
				userId: owner.userId,
			});
		});
		expect(runAfter).toHaveBeenCalledTimes(1);
		expect(runAfter.mock.calls[0]?.[0]).toBe(0);
		expect(runAfter.mock.calls[0]?.[1]).toBe("analytics:enqueue");
		expect(runAfter.mock.calls[0]?.[2]).toEqual({
			consentGeneration: 1,
			deduplicationKey: `expense:created:${expense._id}`,
			event: "expense_created",
			flags: {
				has_account: true,
				has_category: false,
				has_tags: false,
				is_activation: true,
				time_to_first_expense: "under_10_minutes",
			},
			occurredAt: transactionTime,
			source: "web",
			userId: owner.userId,
		});
		expect(
			await t.run(async (ctx) => await ctx.db.get(expense._id))
		).toMatchObject({ accountId, amount: 25 });
		expect(
			await t.run(async (ctx) => await ctx.db.get(accountId))
		).toMatchObject({ currentBalance: 75 });
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("account_transactions").collect()
			)
		).toMatchObject([{ amount: -25, expenseId: expense._id }]);
		expect(await owner.client.query(api.users.get, {})).toMatchObject({
			firstExpenseCreatedAt: NOW,
		});
		expect(await jobs(t)).toEqual([]);
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
