import { convexTest } from "convex-test";
import { Webhook } from "standardwebhooks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";

const NOW = Date.UTC(2026, 0, 15, 12);
// Synthetic test-only signing key, never a deployment credential.
const SECRET = "whsec_dGVzdC1vbmx5LXNpZ25pbmcta2V5";
const PAYLOAD = JSON.stringify({
	data: { id: "user_alice" },
	type: "user.deleted",
});
const createTest = () => convexTest(schema, modules);
type BackendTest = ReturnType<typeof createTest>;

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(NOW);
	vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", SECRET);
	vi.stubGlobal(
		"fetch",
		vi.fn<typeof fetch>().mockRejectedValue(new Error("No network allowed"))
	);
});
afterEach(() => {
	vi.clearAllTimers();
	vi.useRealTimers();
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});
function headers(payload = PAYLOAD, timestamp = NOW) {
	const id = "msg_test_deletion";
	const date = new Date(timestamp);
	return {
		"Content-Type": "application/json",
		"svix-id": id,
		"svix-signature": new Webhook(SECRET).sign(id, date, payload),
		"svix-timestamp": String(Math.floor(timestamp / 1000)),
	};
}
async function post(
	t: BackendTest,
	body = PAYLOAD,
	signedHeaders: Record<string, string> = headers(body)
) {
	return await t.fetch("/clerk-webhook", {
		body,
		headers: signedHeaders,
		method: "POST",
	});
}

describe("signature-verified Clerk account deletion webhook", () => {
	it("accepts a signed deletion, marks the user immediately, and treats a replay idempotently", async () => {
		const t = createTest();
		const client = t.withIdentity({ subject: "user_alice" });
		const userId = await client.mutation(api.users.create, {
			email: "alice@example.test",
		});
		expect((await post(t)).status).toBe(204);
		expect(await t.run(async (ctx) => await ctx.db.get(userId))).toMatchObject({
			analyticsDeletionAt: NOW,
			deletedAt: NOW,
		});
		expect((await post(t)).status).toBe(204);
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("analytics_deletions").collect()
			)
		).toHaveLength(1);
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("account_deletion_guards").collect()
			)
		).toHaveLength(1);
		await expect(
			client.mutation(api.users.create, { email: "replay@example.test" })
		).rejects.toThrow("USER_DELETED");
	});
	it.each([
		"body",
		"signature",
		"id",
		"timestamp",
		"missing-signature",
		"missing-id",
		"missing-timestamp",
		"old",
		"future",
	])("rejects %s tampering before any deletion mutation", async (tampering) => {
		const t = createTest();
		let body = PAYLOAD;
		const signed = headers(PAYLOAD, tampering === "old" ? NOW - 301_000 : NOW);
		if (tampering === "body") {
			body = PAYLOAD.replace("user_alice", "user_bob");
		} else if (tampering === "signature") {
			signed["svix-signature"] = "v1,invalid";
		} else if (tampering === "id") {
			signed["svix-id"] = "msg_changed";
		} else if (tampering === "timestamp") {
			signed["svix-timestamp"] = String(NOW / 1000 - 1);
		} else if (tampering === "missing-signature") {
			signed["svix-signature"] = "";
		} else if (tampering === "missing-id") {
			signed["svix-id"] = "";
		} else if (tampering === "missing-timestamp") {
			signed["svix-timestamp"] = "";
		} else if (tampering === "future") {
			Object.assign(signed, headers(PAYLOAD, NOW + 301_000));
		}
		expect((await post(t, body, signed)).status).toBe(400);
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("account_deletion_guards").collect()
			)
		).toEqual([]);
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("analytics_deletions").collect()
			)
		).toEqual([]);
	});
	it("ignores a signed non-deletion event", async () => {
		const t = createTest();
		const body = JSON.stringify({
			data: { id: "user_alice" },
			type: "user.updated",
		});
		expect((await post(t, body)).status).toBe(204);
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("account_deletion_guards").collect()
			)
		).toEqual([]);
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("analytics_deletions").collect()
			)
		).toEqual([]);
	});
	it.each([
		{},
		{ id: "not-clerk" },
		{ id: "user_" },
		{ id: "user_a/../../b" },
		{ id: 123 },
		{ id: `user_${"a".repeat(191)}` },
	])("rejects signed deletion with malformed subject %j", async (data) => {
		const t = createTest();
		const body = JSON.stringify({ data, type: "user.deleted" });
		expect((await post(t, body)).status).toBe(400);
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("account_deletion_guards").collect()
			)
		).toEqual([]);
	});
	it("rejects a correctly signed oversized body", async () => {
		const t = createTest();
		const body = JSON.stringify({
			data: { id: "user_alice" },
			padding: "x".repeat(65_536),
			type: "user.deleted",
		});
		expect((await post(t, body)).status).toBe(400);
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("analytics_deletions").collect()
			)
		).toEqual([]);
	});
	it("returns unavailable with no signing secret rather than processing an unverified event", async () => {
		const t = createTest();
		vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", "");
		expect((await post(t)).status).toBe(503);
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("account_deletion_guards").collect()
			)
		).toEqual([]);
	});
	it("rejects correctly signed non-JSON input", async () => {
		const t = createTest();
		expect((await post(t, "not json")).status).toBe(400);
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("analytics_deletions").collect()
			)
		).toEqual([]);
	});
});
