// biome-ignore-all lint/performance/noAwaitInLoops: Consent transitions and ownership assertions are intentionally sequential.
import { convexTest } from "convex-test";
import { describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import {
	ANALYTICS_NOTICE_VERSION,
	shiftUtcMonths,
} from "./domain/analyticsPolicy";
import schema from "./schema";
import { modules } from "./test.setup";

const createTest = () => convexTest(schema, modules);

async function createUser(t: ReturnType<typeof createTest>, subject: string) {
	const client = t.withIdentity({ subject });
	const userId = await client.mutation(api.users.create, {
		email: `${subject}@example.com`,
	});
	return { client, userId };
}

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

describe("analytics consent", () => {
	it("does not accept a delayed grant after another device withdraws", async () => {
		const t = createTest();
		const { client } = await createUser(t, "alice");
		await recordConsent(client, grant);
		const state = await client.query(api.consent.get, {});
		const delayed = {
			...grant,
			expectedGeneration: state.generation ?? 0,
			expectedSubject: "alice",
		};
		await client.mutation(api.consent.withdraw, {});
		await expect(client.mutation(api.consent.record, delayed)).rejects.toThrow(
			"ANALYTICS_CONSENT_CHANGED"
		);
		expect(await client.query(api.consent.get, {})).toMatchObject({
			allowed: false,
			decision: "withdrawn",
		});
		await recordConsent(client, grant);
		expect(await client.query(api.consent.get, {})).toMatchObject({
			allowed: true,
		});
	});

	it("binds queued grants and withdrawals to the expected signed-in subject", async () => {
		const t = createTest();
		const alice = await createUser(t, "alice");
		const bob = await createUser(t, "bob");
		await expect(
			bob.client.mutation(api.consent.record, {
				...grant,
				expectedGeneration: 0,
				expectedSubject: "alice",
			})
		).rejects.toThrow("ANALYTICS_SUBJECT_CHANGED");
		await expect(
			bob.client.mutation(api.consent.withdraw, { expectedSubject: "alice" })
		).rejects.toThrow("ANALYTICS_SUBJECT_CHANGED");
		await expect(
			alice.client.mutation(api.consent.record, grant)
		).rejects.toThrow("ANALYTICS_CONSENT_CHANGED");
		expect(await bob.client.query(api.consent.get, {})).toMatchObject({
			allowed: false,
			decision: "unknown",
		});
	});

	it("defaults to no collection for anonymous and existing users", async () => {
		const t = createTest();
		const { client } = await createUser(t, "alice");
		for (const reader of [t, client]) {
			expect(await reader.query(api.consent.get, {})).toMatchObject({
				allowed: false,
				decision: "unknown",
				stale: false,
			});
		}
	});

	it("requires authentication for recording and withdrawal", async () => {
		const t = createTest();
		await expect(recordConsent(t, grant)).rejects.toThrow();
		await expect(t.mutation(api.consent.withdraw, {})).rejects.toThrow();
	});

	it("isolates preferences by authenticated user", async () => {
		const t = createTest();
		const alice = await createUser(t, "alice");
		const bob = await createUser(t, "bob");
		await recordConsent(alice.client, grant);
		expect(await alice.client.query(api.consent.get, {})).toMatchObject({
			allowed: true,
		});
		expect(await bob.client.query(api.consent.get, {})).toMatchObject({
			allowed: false,
		});
		await bob.client.mutation(api.consent.withdraw, {});
		expect(await alice.client.query(api.consent.get, {})).toMatchObject({
			allowed: true,
		});
	});

	it("rejects grants from an outdated notice without changing state", async () => {
		const t = createTest();
		const { client } = await createUser(t, "alice");
		await expect(
			client.mutation(api.consent.record, { ...grant, noticeVersion: "old" })
		).rejects.toThrow("ANALYTICS_NOTICE_STALE");
		expect(await client.query(api.consent.get, {})).toMatchObject({
			allowed: false,
			decision: "unknown",
		});
	});

	it("fails closed on stale saved grants and permits withdrawal without a notice", async () => {
		const t = createTest();
		const { client, userId } = await createUser(t, "alice");
		await t.run(async (ctx) => {
			await ctx.db.insert("analytics_consent", {
				decision: "granted",
				noticeVersion: "old",
				updatedAt: Date.now(),
				userId,
			});
		});
		expect(await client.query(api.consent.get, {})).toMatchObject({
			allowed: false,
			stale: true,
		});
		await client.mutation(api.consent.withdraw, {});
		expect(await client.query(api.consent.get, {})).toMatchObject({
			allowed: false,
			decision: "withdrawn",
			stale: false,
		});
	});

	it("records minimal server-timestamped history only when the choice changes", async () => {
		const now = Date.UTC(2026, 0, 15, 12);
		vi.useFakeTimers();
		vi.setSystemTime(now);
		const t = createTest();
		const { client } = await createUser(t, "alice");
		try {
			await recordConsent(client, grant);
			await recordConsent(client, grant);
			await client.mutation(api.consent.record, {
				...grant,
				decision: "denied",
			});
			await client.mutation(api.consent.withdraw, {});
			await client.mutation(api.consent.withdraw, {});
			const history = await t.run(
				async (ctx) => await ctx.db.query("analytics_consent_history").collect()
			);
			expect(history.map((entry) => entry.decision)).toEqual([
				"granted",
				"denied",
				"withdrawn",
			]);
			for (const entry of history) {
				expect(entry.createdAt).toBeGreaterThanOrEqual(now);
				expect(entry.createdAt).toBeLessThan(now + 10);
				expect(entry.expiresAt).toBe(shiftUtcMonths(entry.createdAt, 12));
				expect(Object.keys(entry).sort()).toEqual(
					[
						"_id",
						"_creationTime",
						"userId",
						"purpose",
						"decision",
						"noticeVersion",
						"createdAt",
						"expiresAt",
					].sort()
				);
			}
			await recordConsent(client, grant);
			expect(await client.query(api.consent.get, {})).toMatchObject({
				allowed: true,
			});
		} finally {
			vi.clearAllTimers();
			vi.useRealTimers();
		}
	});

	it("prunes expired history but preserves the effective preference", async () => {
		const t = createTest();
		const { client } = await createUser(t, "alice");
		await recordConsent(client, grant);
		await t.run(async (ctx) => {
			const history = await ctx.db.query("analytics_consent_history").collect();
			await ctx.db.patch(history[0]._id, { expiresAt: Date.now() - 1 });
		});
		expect(await t.mutation(internal.consent.pruneHistory, {})).toBe(1);
		expect(await client.query(api.consent.get, {})).toMatchObject({
			allowed: true,
		});
	});
});
