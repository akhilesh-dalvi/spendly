// biome-ignore-all lint/performance/noAwaitInLoops: Erasure fixtures and lease transitions require ordered transactions.
// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.
import { createHash } from "node:crypto";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { ANALYTICS_NOTICE_VERSION } from "./domain/analyticsPolicy";
import {
	DELETION_GRACE_MS,
	DELETION_LEASE_MS,
	DELETION_RETRY_MS,
} from "./domain/deletionPolicy";
import { authorizationQuotaKey } from "./mcp/oauthSchema";
import schema from "./schema";
import { modules } from "./test.setup";

const createTest = () => convexTest(schema, modules);
type BackendTest = ReturnType<typeof createTest>;
const NOW = Date.UTC(2026, 0, 15, 12);
const MCP_RESOURCE = "https://spendly.convex.site/mcp";
const WEB_ORIGIN = "https://spendly.example.test";
const ISSUER = "https://clerk.example.test";
const PERSON = "00000000-0000-4000-8000-000000000001";
const OTHER_PERSON = "00000000-0000-4000-8000-000000000002";
const UUID =
	/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const fetchMock = vi.fn<typeof fetch>();
const ownedTables = [
	"analytics_attribution",
	"analytics_attribution_observations",
	"analytics_outbox",
	"analytics_consent",
	"analytics_consent_history",
	"expenses",
	"expense_cycles",
	"category_types",
	"categories",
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
	"mcp_account_operations",
	"mcp_audit",
	"mcp_category_operations",
	"mcp_connections",
	"mcp_cycle_copy_operations",
	"mcp_cycle_money_confirmations",
	"mcp_cycle_operations",
	"mcp_expense_edit_operations",
	"mcp_expense_operations",
	"mcp_high_impact_operations",
	"mcp_oauth_requests",
	"mcp_operations",
	"mcp_preference_operations",
	"mcp_tag_operations",
] as const;
const analyticsTables = [
	"analytics_attribution",
	"analytics_attribution_observations",
	"analytics_outbox",
	"analytics_consent_history",
] as const;

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(NOW);
	vi.stubEnv("POSTHOG_ENABLED", "true");
	vi.stubEnv("POSTHOG_PROJECT_TOKEN", "fake-ingestion-token");
	vi.stubEnv("POSTHOG_PERSONAL_API_KEY", " fake-admin-key ");
	vi.stubEnv("POSTHOG_PROJECT_ID", "123");
	fetchMock.mockReset();
	fetchMock.mockRejectedValue(new Error("Unexpected vendor request"));
	vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
	vi.clearAllTimers();
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

async function createOwner(t: BackendTest, subject = "user_alice") {
	const client = t.withIdentity({ subject });
	const userId = await client.mutation(api.users.create, {
		email: `${subject}@example.test`,
	});
	await client.mutation(api.consent.record, {
		decision: "granted",
		expectedGeneration: 0,
		expectedSubject: subject,
		noticeVersion: ANALYTICS_NOTICE_VERSION,
	});
	return { client, subject, userId };
}
type Owner = Awaited<ReturnType<typeof createOwner>>;
async function deletion(t: BackendTest) {
	const job = await t.run(
		async (ctx) => await ctx.db.query("analytics_deletions").unique()
	);
	if (!job) {
		throw new Error("Missing deletion job");
	}
	return job;
}
async function drain(t: BackendTest) {
	await t.finishAllScheduledFunctions(() => vi.runAllTimers());
}
async function readyJob(t: BackendTest) {
	const owner = await createOwner(t);
	await owner.client.mutation(api.analyticsDeletion.request, {
		expectedSubject: owner.subject,
	});
	await drain(t);
	const job = await deletion(t);
	vi.setSystemTime(job.nextAttemptAt);
	return { id: job._id, owner };
}
async function snapshot(t: BackendTest, userId: Id<"users">) {
	return await t.run(async (ctx) => {
		const result: Record<string, unknown[]> = {};
		for (const table of ownedTables) {
			result[table] = (await ctx.db.query(table).collect()).filter(
				(row) => row.userId === userId
			);
		}
		return result;
	});
}
async function seedAll(t: BackendTest, owner: Owner) {
	await t.run(async (ctx) => {
		const { userId } = owner;
		const common = { createdAt: NOW, userId };
		const cycleId = await ctx.db.insert("expense_cycles", {
			...common,
			endDate: "2026-02-01",
			name: "Cycle",
			startDate: "2026-01-01",
		});
		const categoryTypeId = await ctx.db.insert("category_types", {
			...common,
			name: "Custom",
		});
		const categoryId = await ctx.db.insert("categories", {
			...common,
			categoryTypeId,
			cycleId,
			name: "Category",
			order: 0,
		});
		const tagId = await ctx.db.insert("tags", { ...common, name: "Tag" });
		const accountTypeId = await ctx.db.insert("account_types", {
			...common,
			balanceNature: "asset",
			name: "Custom",
			normalizedName: "custom",
			order: 0,
		});
		const accountId = await ctx.db.insert("accounts", {
			...common,
			accountTypeId,
			currentBalance: 90,
			name: "Bank",
			startingBalance: 100,
		});
		const expenseId = await ctx.db.insert("expenses", {
			...common,
			accountId,
			amount: 10,
			categoryId,
			cycleId,
			date: "2026-01-15",
			tagIds: [tagId],
		});
		const transferId = await ctx.db.insert("account_transfers", {
			...common,
			amount: 1,
			date: "2026-01-15",
			fromAccountId: accountId,
			toAccountId: accountId,
		});
		await ctx.db.insert("account_transactions", {
			...common,
			accountId,
			amount: -10,
			balanceAfter: 90,
			date: "2026-01-15",
			expenseId,
			transferId,
			type: "expense",
		});
		await ctx.db.insert("cli_idempotency", {
			...common,
			expiresAt: NOW + 100_000,
			key: "key",
			operation: "create",
			requestFingerprint: "fingerprint",
			result: { expenseId },
		});
		await ctx.db.insert("cli_deletion_confirmations", {
			...common,
			expenseId,
			expiresAt: NOW + 100_000,
			revision: 1,
		});
		await ctx.db.insert("cli_cycle_deletion_confirmations", {
			...common,
			categorySnapshot: "snapshot",
			cycleId,
			expiresAt: NOW + 100_000,
			revision: 1,
		});
		const confirmation = {
			expiresAt: NOW + 100_000,
			snapshot: "snapshot",
			userId,
		};
		await ctx.db.insert("cli_account_type_deletion_confirmations", {
			...confirmation,
			accountTypeId,
		});
		await ctx.db.insert("cli_category_deletion_confirmations", {
			...confirmation,
			categoryId,
		});
		await ctx.db.insert("cli_category_type_deletion_confirmations", {
			...confirmation,
			categoryTypeId,
		});
		await ctx.db.insert("cli_tag_deletion_confirmations", {
			...confirmation,
			tagId,
		});
		const campaign = { campaign: "bio", medium: "profile", source: "github" };
		await ctx.db.insert("analytics_attribution", {
			expiresAt: NOW + 100_000,
			first: campaign,
			firstAcceptedAt: NOW,
			latest: campaign,
			latestAcceptedAt: NOW,
			latestObservationId: PERSON,
			userId,
		});
		for (let index = 0; index < 23; index += 1) {
			await ctx.db.insert("analytics_attribution_observations", {
				consentGeneration: 1,
				expiresAt: NOW + 100_000,
				observationId: String(index),
				userId,
			});
			await ctx.db.insert("analytics_outbox", {
				attempts: 0,
				consentGeneration: 1,
				deduplicationKey: String(index),
				event: "expense_created",
				eventId: PERSON,
				existingUser: false,
				expiresAt: NOW + 100_000,
				flags: {},
				nextAttemptAt: NOW,
				occurredAt: NOW,
				source: "web",
				status: "pending",
				userId,
			});
		}
	});
}
async function seedMcpConnection(
	t: BackendTest,
	owner: Owner,
	accessHash: string
) {
	return await t.run(async (ctx) => {
		const { userId } = owner;
		const expiresAt = Date.now() + 100_000;
		const scopes = ["spendly:read" as const];
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: accessHash,
			createdAt: NOW,
			name: "Synthetic app",
			redirectUris: ["https://app.example.test/return"],
		});
		const connectionId = await ctx.db.insert("mcp_connections", {
			clientId,
			createdAt: NOW,
			expiresAt,
			rateCount: 0,
			rateWindowStart: NOW,
			resource: MCP_RESOURCE,
			scopes,
			userId,
		});
		const codeId = await ctx.db.insert("mcp_oauth_codes", {
			challenge: "challenge",
			codeHash: accessHash,
			connectionId,
			expiresAt,
			redirectUri: "https://app.example.test/return",
		});
		await ctx.db.insert("mcp_oauth_requests", {
			challenge: "challenge",
			clientId,
			expiresAt,
			redirectUri: "https://app.example.test/return",
			requestHash: accessHash,
			resource: MCP_RESOURCE,
			scopes,
			state: "fixture-state",
			userId,
		});
		const tokenIds: Id<"mcp_oauth_tokens">[] = [];
		for (let index = 0; index < 12; index += 1) {
			tokenIds.push(
				await ctx.db.insert("mcp_oauth_tokens", {
					connectionId,
					expiresAt,
					kind: index === 0 ? "access" : "refresh",
					scopes,
					tokenHash: index === 0 ? accessHash : `${accessHash}:${index}`,
				})
			);
		}
		const cycle = await ctx.db
			.query("expense_cycles")
			.withIndex("by_userId", (q) => q.eq("userId", userId))
			.first();
		if (!cycle) {
			throw new Error("Missing cycle fixture");
		}
		await ctx.db.insert("mcp_cycle_money_confirmations", {
			confirmedAt: NOW,
			currency: "INR",
			cycleId: cycle._id,
			reviewedHash: "review",
			snapshotHash: "snapshot",
			userId,
		});
		await ctx.db.insert("mcp_audit", {
			connectionId,
			createdAt: NOW,
			operation: "set_timezone",
			outcome: "prepared",
			source: "mcp",
			userId,
		});
		const quotaId = await ctx.db.insert("mcp_oauth_limits", {
			count: 1,
			key: authorizationQuotaKey(userId),
			windowStart: NOW,
		});
		return { clientId, codeId, connectionId, quotaId, tokenIds };
	});
}
const enqueue = async (t: BackendTest, userId: Id<"users">, generation = 1) =>
	await t.mutation(internal.analytics.enqueue, {
		consentGeneration: generation,
		deduplicationKey: `generation:${generation}`,
		event: "expense_created",
		flags: {},
		occurredAt: Date.now(),
		source: "web",
		userId,
	});
function reply(data: unknown, status = 200) {
	return new Response(JSON.stringify(data), { status });
}
function completedReceipt(overrides: Record<string, unknown> = {}) {
	return {
		created_at: new Date(NOW + DELETION_GRACE_MS).toISOString(),
		delete_verified_at: new Date(NOW + DELETION_GRACE_MS).toISOString(),
		person_uuid: PERSON,
		status: "completed",
		...overrides,
	};
}
async function queueVendor(t: BackendTest, id: Id<"analytics_deletions">) {
	fetchMock.mockResolvedValueOnce(reply({ results: [{ id: PERSON }] }));
	fetchMock.mockResolvedValueOnce(reply(null, 202));
	await t.action(internal.analyticsErasure.process, { id });
	vi.setSystemTime((await deletion(t)).nextAttemptAt);
}

describe("analytics deletion ownership and local erasure", () => {
	it("requires authentication and an exact authenticated subject without creating another user's request", async () => {
		const t = createTest();
		const alice = await createOwner(t);
		const bob = await createOwner(t, "user_bob");
		expect(await alice.client.query(api.analyticsDeletion.get, {})).toEqual({
			completedAt: null,
			requestedAt: null,
			status: "none",
		});
		await expect(t.query(api.analyticsDeletion.get, {})).rejects.toThrow(
			"Not authenticated"
		);
		await expect(
			t.mutation(api.analyticsDeletion.request, {
				expectedSubject: alice.subject,
			})
		).rejects.toThrow();
		await expect(
			alice.client.mutation(api.analyticsDeletion.request, {
				expectedSubject: bob.subject,
			})
		).rejects.toThrow("ANALYTICS_SUBJECT_CHANGED");
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("analytics_deletions").collect()
			)
		).toEqual([]);
		await alice.client.mutation(api.analyticsDeletion.request, {
			expectedSubject: alice.subject,
		});
		expect(await alice.client.query(api.analyticsDeletion.get, {})).toEqual({
			completedAt: null,
			requestedAt: (await deletion(t)).requestedAt,
			status: "pending",
		});
		expect(await bob.client.query(api.analyticsDeletion.get, {})).toMatchObject(
			{ status: "none" }
		);
	});
	it("withdraws monotonically once, holds grants and already claimed capture, but permits financial writes", async () => {
		const t = createTest();
		const owner = await createOwner(t);
		const outboxId = await enqueue(t, owner.userId);
		if (!outboxId) {
			throw new Error("Missing capture fixture");
		}
		await t.mutation(internal.analytics.claim, { id: outboxId });
		await owner.client.mutation(api.analyticsDeletion.request, {
			expectedSubject: owner.subject,
		});
		const initial = await deletion(t);
		vi.setSystemTime(NOW + 1);
		await owner.client.mutation(api.analyticsDeletion.request, {
			expectedSubject: owner.subject,
		});
		expect((await deletion(t))._id).toBe(initial._id);
		expect(await owner.client.query(api.consent.get, {})).toMatchObject({
			allowed: false,
			decision: "withdrawn",
			generation: 2,
			updatedAt: initial.requestedAt,
		});
		await expect(
			owner.client.mutation(api.consent.record, {
				decision: "granted",
				expectedGeneration: 2,
				expectedSubject: owner.subject,
				noticeVersion: ANALYTICS_NOTICE_VERSION,
			})
		).rejects.toThrow("ANALYTICS_DELETION_PENDING");
		expect(
			await t.query(internal.analytics.mayDispatch, {
				attempt: 1,
				id: outboxId,
			})
		).toBe(false);
		expect(await enqueue(t, owner.userId, 2)).toBeNull();
		await owner.client.mutation(api.analytics.recordAttribution, {
			consentGeneration: 1,
			expectedSubject: owner.subject,
			first: { campaign: "bio", medium: "profile", source: "github" },
			latest: { campaign: "bio", medium: "profile", source: "github" },
			observationId: PERSON,
		});
		const expense = await owner.client.mutation(api.expenses.create, {
			amount: 12,
			date: "2026-01-15",
		});
		expect(expense.amount).toBe(12);
		await drain(t);
		expect(fetchMock).not.toHaveBeenCalled();
	});
	it("erases all analytics rows in bounded batches while preserving every financial table and another user's data", async () => {
		const t = createTest();
		const alice = await createOwner(t);
		const bob = await createOwner(t, "user_bob");
		await seedAll(t, alice);
		await seedAll(t, bob);
		const beforeAlice = await snapshot(t, alice.userId);
		const beforeBob = await snapshot(t, bob.userId);
		await alice.client.mutation(api.analyticsDeletion.request, {
			expectedSubject: alice.subject,
		});
		const job = await deletion(t);
		await t.mutation(internal.analyticsDeletion.cleanup, { id: job._id });
		await t.mutation(internal.analyticsDeletion.cleanup, { id: job._id });
		expect(
			(await snapshot(t, alice.userId)).analytics_attribution_observations
		).toHaveLength(13);
		expect(
			await t.mutation(internal.analyticsDeletion.claim, { id: job._id })
		).toBeNull();
		await drain(t);
		const after = await snapshot(t, alice.userId);
		for (const table of analyticsTables) {
			expect(after[table], table).toEqual([]);
		}
		for (const table of ownedTables.filter(
			(candidate) => !candidate.startsWith("analytics_")
		)) {
			expect(after[table], table).toEqual(beforeAlice[table]);
		}
		expect(after.analytics_consent).toMatchObject([
			{ decision: "withdrawn", generation: 2 },
		]);
		expect(await snapshot(t, bob.userId)).toEqual(beforeBob);
		expect(await alice.client.query(api.users.get, {})).toMatchObject({
			analyticsDeletionAt: (await deletion(t)).requestedAt,
		});
		expect(await deletion(t)).toMatchObject({
			distinctId: alice.subject,
			localComplete: true,
			status: "pending",
		});
	});
	it("covers every schema table that stores a user ID", () => {
		const userTables = Object.entries(schema.tables)
			.filter(([, table]) => "userId" in table.validator.fields)
			.map(([name]) => name)
			// The erasure job itself drops its user ID on local completion.
			.filter((name) => name !== "analytics_deletions");
		expect(userTables.sort()).toEqual([...ownedTables].sort());
	});
	it("blocks deleted accounts immediately, purges every user-owned schema table, and prevents bootstrap and webhook replay", async () => {
		const t = createTest();
		const alice = await createOwner(t);
		const bob = await createOwner(t, "user_bob");
		await seedAll(t, alice);
		await seedAll(t, bob);
		const beforeBob = await snapshot(t, bob.userId);
		await t.mutation(internal.analyticsDeletion.accountDeleted, {
			subject: alice.subject,
		});
		expect(
			await t.run(async (ctx) => await ctx.db.get(alice.userId))
		).toMatchObject({
			analyticsDeletionAt: (await deletion(t)).requestedAt,
			deletedAt: (await deletion(t)).requestedAt,
		});
		await expect(alice.client.query(api.users.get, {})).rejects.toThrow(
			"User not found"
		);
		await expect(
			alice.client.mutation(api.expenses.create, {
				amount: 1,
				date: "2026-01-15",
			})
		).rejects.toThrow();
		await expect(
			alice.client.mutation(api.users.create, { email: "new@example.test" })
		).rejects.toThrow("USER_DELETED");
		await t.mutation(internal.analyticsDeletion.accountDeleted, {
			subject: alice.subject,
		});
		const guard = await t.run(
			async (ctx) => await ctx.db.query("account_deletion_guards").unique()
		);
		expect(guard?.subjectHash).toBe(
			createHash("sha256")
				.update("spendly-account-deletion-v1:user_alice")
				.digest("hex")
		);
		expect(JSON.stringify(guard)).not.toContain(alice.subject);
		await drain(t);
		expect(
			await t.run(async (ctx) => await ctx.db.get(alice.userId))
		).toBeNull();
		const after = await snapshot(t, alice.userId);
		for (const table of ownedTables) {
			expect.soft(after[table], table).toEqual([]);
		}
		expect(await snapshot(t, bob.userId)).toEqual(beforeBob);
		const job = await deletion(t);
		vi.setSystemTime(job.nextAttemptAt);
		const claim = await t.mutation(internal.analyticsDeletion.claim, {
			id: job._id,
		});
		if (!claim) {
			throw new Error("Missing deletion lease");
		}
		await t.mutation(internal.analyticsDeletion.outcome, {
			id: job._id,
			leaseUntil: claim.leaseUntil,
			result: "complete",
		});
		await t.mutation(internal.analyticsDeletion.accountDeleted, {
			subject: alice.subject,
		});
		expect(await deletion(t)).toMatchObject({
			attempts: 1,
			status: "complete",
		});
		await expect(
			alice.client.mutation(api.users.create, { email: "new@example.test" })
		).rejects.toThrow("USER_DELETED");
	});
	it.each([
		["no choice", undefined],
		["a no", "denied"],
	] as const)(
		"finishes without PostHog for an account with %s",
		async (_name, decision) => {
			const t = createTest();
			const subject = "user_quiet";
			const client = t.withIdentity({ subject });
			const userId = await client.mutation(api.users.create, {
				email: "quiet@example.test",
			});
			if (decision) {
				await client.mutation(api.consent.record, {
					decision,
					noticeVersion: ANALYTICS_NOTICE_VERSION,
				});
			}
			await t.mutation(internal.analyticsDeletion.accountDeleted, { subject });
			await drain(t);
			expect(await t.run(async (ctx) => await ctx.db.get(userId))).toBeNull();
			const job = await deletion(t);
			expect(job).toMatchObject({
				attempts: 0,
				localComplete: true,
				status: "complete",
				verificationMethod: "never_shared",
			});
			expect(job.distinctId).toBeUndefined();
			expect(job.userId).toBeUndefined();
			expect(fetchMock).not.toHaveBeenCalled();
		}
	);
	it("still asks PostHog to erase an account that agreed and later withdrew", async () => {
		const t = createTest();
		const owner = await createOwner(t);
		await owner.client.mutation(api.consent.withdraw, {
			expectedSubject: owner.subject,
		});
		await t.mutation(internal.analyticsDeletion.accountDeleted, {
			subject: owner.subject,
		});
		await drain(t);
		expect(await deletion(t)).toMatchObject({
			distinctId: owner.subject,
			localComplete: true,
			neverShared: false,
			status: "pending",
		});
	});
	it("blocks MCP sessions before cleanup and erases only the deleted owner's connection state", async () => {
		vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", ISSUER);
		vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", MCP_RESOURCE);
		vi.stubEnv("SPENDLY_WEB_URL", WEB_ORIGIN);
		const t = createTest();
		const alice = await createOwner(t);
		const bob = await createOwner(t, "user_bob");
		await seedAll(t, alice);
		await seedAll(t, bob);
		const credential = { resource: MCP_RESOURCE, tokenHash: "a".repeat(64) };
		const state = await seedMcpConnection(t, alice, credential.tokenHash);
		const bobState = await seedMcpConnection(t, bob, "b".repeat(64));
		const web = t.withIdentity({
			azp: WEB_ORIGIN,
			issuer: ISSUER,
			subject: alice.subject,
		});
		const saved = await snapshot(t, bob.userId);
		const context = () => t.query(internal.mcp.foundation.context, credential);
		const verify = () =>
			t.mutation(internal.mcp.oauth.verifyAccess, credential);
		const list = () => web.query(api.mcp.connections.list, {});
		expect(await verify()).toMatchObject({ connectionId: state.connectionId });
		expect(await context()).toMatchObject({ userId: alice.userId });
		await expect(list()).resolves.toBeDefined();

		await alice.client.mutation(api.analyticsDeletion.request, {
			expectedSubject: alice.subject,
		});
		await drain(t);
		expect(await context()).toMatchObject({ userId: alice.userId });
		await t.mutation(internal.analyticsDeletion.accountDeleted, {
			subject: alice.subject,
		});
		expect(await verify()).toBeNull();
		await expect(context()).rejects.toThrow("AUTHENTICATION_REQUIRED");
		await expect(list()).rejects.toThrow("USER_NOT_FOUND");

		await drain(t);
		const after = await snapshot(t, alice.userId);
		for (const table of ownedTables) {
			expect(after[table], table).toEqual([]);
		}
		expect(await snapshot(t, bob.userId)).toEqual(saved);
		const { client, credentials } = await t.run(async (ctx) => ({
			client: await ctx.db.get(state.clientId),
			credentials: await Promise.all(
				[state.codeId, ...state.tokenIds].map((id) => ctx.db.get(id))
			),
		}));
		expect(client).not.toBeNull();
		expect(credentials).toEqual(Array.from({ length: 13 }, () => null));
		expect(
			await t.run(async (ctx) => await ctx.db.get(state.quotaId))
		).toBeNull();
		expect(
			await t.run(async (ctx) => await ctx.db.get(bobState.quotaId))
		).not.toBeNull();
	});
	it("guards a subject deleted before local bootstrap without storing raw identity in the permanent guard", async () => {
		const t = createTest();
		await t.mutation(internal.analyticsDeletion.accountDeleted, {
			subject: "user_missing",
		});
		await t.mutation(internal.analyticsDeletion.accountDeleted, {
			subject: "user_missing",
		});
		expect(await deletion(t)).toMatchObject({
			distinctId: "user_missing",
			localComplete: true,
			mode: "account",
		});
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("account_deletion_guards").collect()
			)
		).toHaveLength(1);
		await expect(
			t
				.withIdentity({ subject: "user_missing" })
				.mutation(api.users.create, { email: "missing@example.test" })
		).rejects.toThrow("USER_DELETED");
	});
	it("upgrades an analytics-only request to account erasure without losing the vendor receipt", async () => {
		const t = createTest();
		const { owner, id } = await readyJob(t);
		await queueVendor(t, id);
		await t.mutation(internal.analyticsDeletion.accountDeleted, {
			subject: owner.subject,
		});
		expect(await deletion(t)).toMatchObject({
			_id: id,
			localComplete: false,
			mode: "account",
			personIds: [PERSON],
			phase: "verify",
		});
		await drain(t);
		expect(
			await t.run(async (ctx) => await ctx.db.get(owner.userId))
		).toBeNull();
	});
});

describe("deletion runtime markers", () => {
	it.each(["analytics", "account"] as const)(
		"blocks capture with a %s marker even if consent is still granted",
		async (mode) => {
			const t = createTest();
			const owner = await createOwner(t);
			const id = await enqueue(t, owner.userId);
			if (!id) {
				throw new Error("Missing capture fixture");
			}
			await t.mutation(internal.analytics.claim, { id });
			await t.run(async (ctx) => {
				await ctx.db.patch(
					owner.userId,
					mode === "account" ? { deletedAt: NOW } : { analyticsDeletionAt: NOW }
				);
			});
			expect(await owner.client.query(api.consent.get, {})).toMatchObject({
				allowed: false,
			});
			expect(
				await t.query(internal.analytics.mayDispatch, { attempt: 1, id })
			).toBe(false);
			expect(await enqueue(t, owner.userId)).toBeNull();
			await t.action(internal.analyticsDelivery.deliver, { id });
			if (mode === "analytics") {
				await owner.client.mutation(api.analytics.recordAttribution, {
					consentGeneration: 1,
					expectedSubject: owner.subject,
					first: { campaign: "bio", medium: "profile", source: "github" },
					latest: { campaign: "bio", medium: "profile", source: "github" },
					observationId: PERSON,
				});
				expect((await snapshot(t, owner.userId)).analytics_attribution).toEqual(
					[]
				);
			}
			expect(fetchMock).not.toHaveBeenCalled();
		}
	);
});

describe("vendor erasure receipts and recovery", () => {
	it.each([200, 204, 401, 429, 500])(
		"retains the persisted receipt when DELETE returns HTTP %s",
		async (status) => {
			const t = createTest();
			const { id } = await readyJob(t);
			fetchMock.mockResolvedValueOnce(reply([{ id: PERSON }]));
			fetchMock.mockResolvedValueOnce(new Response(null, { status }));
			await t.action(internal.analyticsErasure.process, { id });
			expect(await deletion(t)).toMatchObject({
				blockedReason: "vendor",
				distinctId: "user_alice",
				personIds: [PERSON],
				phase: "delete",
				status: "blocked",
			});
		}
	);
	it("retains verification state when the deletion status endpoint is unavailable", async () => {
		const t = createTest();
		const { id } = await readyJob(t);
		await queueVendor(t, id);
		fetchMock.mockResolvedValueOnce(reply(null, 503));
		await t.action(internal.analyticsErasure.process, { id });
		expect(await deletion(t)).toMatchObject({
			blockedReason: "vendor",
			personIds: [PERSON],
			phase: "verify",
			status: "blocked",
		});
	});
	it("persists the single UUID before DELETE, uses EU admin APIs even with capture disabled, and assigns a fresh future opt-in identity only after verification", async () => {
		const t = createTest();
		const { owner, id } = await readyJob(t);
		vi.stubEnv("POSTHOG_ENABLED", "false");
		vi.stubEnv("POSTHOG_PROJECT_TOKEN", "");
		fetchMock.mockResolvedValueOnce(
			reply({ next: null, results: [{ id: PERSON }] })
		);
		let persistedAtDelete: unknown;
		fetchMock.mockImplementationOnce(async () => {
			persistedAtDelete = await deletion(t);
			return reply(null, 202);
		});
		await t.action(internal.analyticsErasure.process, { id });
		expect(persistedAtDelete).toMatchObject({
			distinctId: owner.subject,
			personIds: [PERSON],
			phase: "delete",
		});
		expect(fetchMock.mock.calls[0][0]).toBe(
			"https://eu.posthog.com/api/projects/123/persons/?distinct_id=user_alice"
		);
		expect(fetchMock.mock.calls[1][0]).toBe(
			`https://eu.posthog.com/api/projects/123/persons/${PERSON}/?delete_events=true&delete_recordings=true`
		);
		expect(fetchMock.mock.calls[1][1]).toMatchObject({
			headers: { Authorization: "Bearer fake-admin-key" },
			method: "DELETE",
			redirect: "error",
		});
		const queued = await deletion(t);
		expect(queued).toMatchObject({ phase: "verify", status: "pending" });
		expect(queued.vendorQueuedAt).toBeGreaterThanOrEqual(
			queued.requestedAt + DELETION_GRACE_MS
		);
		expect(queued.nextAttemptAt).toBe(
			(queued.vendorQueuedAt ?? 0) + DELETION_RETRY_MS
		);
		expect(await owner.client.query(api.users.get, {})).not.toHaveProperty(
			"analyticsIdentity"
		);
		vi.setSystemTime((await deletion(t)).nextAttemptAt);
		fetchMock.mockResolvedValueOnce(reply({ results: [completedReceipt()] }));
		fetchMock.mockResolvedValueOnce(reply(null, 404));
		fetchMock.mockResolvedValueOnce(reply({ results: [] }));
		await t.action(internal.analyticsErasure.process, { id });
		expect(fetchMock.mock.calls[2][0]).toBe(
			`https://eu.posthog.com/api/projects/123/persons/deletion_status/?person_uuid=${PERSON}&status=all`
		);
		expect(fetchMock.mock.calls[3][0]).toBe(
			`https://eu.posthog.com/api/projects/123/persons/${PERSON}/`
		);
		const completed = await deletion(t);
		expect(completed).toMatchObject({
			completedAt: Date.now(),
			personIds: [],
			status: "complete",
		});
		expect(completed.distinctId).toBeUndefined();
		expect(completed.userId).toBeUndefined();
		const user = await owner.client.query(api.users.get, {});
		expect(user.analyticsDeletionAt).toBeUndefined();
		expect(user.analyticsIdentity?.startsWith("spendly_user_")).toBe(true);
		expect(user.analyticsIdentity?.slice("spendly_user_".length)).toMatch(UUID);
		expect(user.analyticsIdentity).not.toBe(owner.subject);
		expect(await owner.client.query(api.consent.get, {})).toMatchObject({
			allowed: false,
			analyticsSubject: user.analyticsIdentity,
			decision: "withdrawn",
			generation: 2,
		});
		vi.stubEnv("POSTHOG_ENABLED", "true");
		vi.stubEnv("POSTHOG_PROJECT_TOKEN", "fake-token");
		await owner.client.mutation(api.consent.record, {
			decision: "granted",
			expectedGeneration: 2,
			expectedSubject: owner.subject,
			noticeVersion: ANALYTICS_NOTICE_VERSION,
		});
		expect(await enqueue(t, owner.userId, 1)).toBeNull();
		const outbox = await enqueue(t, owner.userId, 3);
		if (!outbox) {
			throw new Error("Missing future opt-in capture");
		}
		expect(
			await t.mutation(internal.analytics.claim, { id: outbox })
		).toMatchObject({ distinctId: user.analyticsIdentity });
		await t.action(internal.analyticsErasure.process, { id });
		expect(fetchMock).toHaveBeenCalledTimes(5);
		await owner.client.mutation(api.analyticsDeletion.request, {
			expectedSubject: owner.subject,
		});
		expect(await deletion(t)).toMatchObject({
			_id: id,
			distinctId: user.analyticsIdentity,
			personIds: [],
			phase: "lookup",
			requestedAt: (await deletion(t)).requestedAt,
			status: "pending",
		});
		expect((await deletion(t)).requestedAt).toBeGreaterThan(
			completed.requestedAt
		);
	});
	it("continues erasure if delayed ingestion or merging remaps the owned distinct ID", async () => {
		const t = createTest();
		const { id } = await readyJob(t);
		fetchMock.mockResolvedValueOnce(reply({ results: [{ id: PERSON }] }));
		fetchMock.mockResolvedValueOnce(reply(null, 202));
		await t.action(internal.analyticsErasure.process, { id });
		vi.setSystemTime((await deletion(t)).nextAttemptAt);
		fetchMock.mockResolvedValueOnce(reply({ results: [completedReceipt()] }));
		fetchMock.mockResolvedValueOnce(reply(null, 404));
		fetchMock.mockResolvedValueOnce(reply({ results: [{ id: OTHER_PERSON }] }));
		fetchMock.mockResolvedValueOnce(reply(null, 202));
		await t.action(internal.analyticsErasure.process, { id });
		expect(await deletion(t)).toMatchObject({
			personIds: [OTHER_PERSON],
			phase: "verify",
			status: "pending",
		});
		expect(fetchMock.mock.calls[5]?.[0]).toContain(`/persons/${OTHER_PERSON}/`);
	});

	it("accepts the vendor's numeric person ID plus UUID representation", async () => {
		const t = createTest();
		const { id } = await readyJob(t);
		fetchMock.mockResolvedValueOnce(
			reply({ results: [{ id: 41, uuid: PERSON }] })
		);
		fetchMock.mockResolvedValueOnce(reply(null, 202));
		await t.action(internal.analyticsErasure.process, { id });
		expect(await deletion(t)).toMatchObject({
			personIds: [PERSON],
			phase: "verify",
			status: "pending",
		});
		expect(fetchMock.mock.calls[1]?.[0]).toContain(`/persons/${PERSON}/`);
	});

	it.each(
		[
			[],
			[{ id: PERSON }, { id: OTHER_PERSON }],
			[{ id: "not-a-uuid" }],
			[{ uuid: PERSON }],
			{ next: "another-page", results: [{ id: PERSON }] },
			{ unexpected: [] },
		].map((data) => ({ data }))
	)(
		"blocks ambiguous or absent lookup for manual verification: %j",
		async ({ data }) => {
			const t = createTest();
			const { id } = await readyJob(t);
			fetchMock.mockResolvedValueOnce(reply(data));
			await t.action(internal.analyticsErasure.process, { id });
			expect(await deletion(t)).toMatchObject({
				blockedReason: "verification",
				distinctId: "user_alice",
				personIds: [],
				phase: "lookup",
				status: "blocked",
			});
			expect(fetchMock).toHaveBeenCalledTimes(1);
		}
	);
	it.each(["", " ", "0", "-1", "1/../../persons", "1234567890", "abc"])(
		"blocks invalid project configuration %j without a network request",
		async (project) => {
			const t = createTest();
			const { id } = await readyJob(t);
			vi.stubEnv("POSTHOG_PROJECT_ID", project);
			await t.action(internal.analyticsErasure.process, { id });
			expect(await deletion(t)).toMatchObject({
				blockedReason: "configuration",
				distinctId: "user_alice",
				status: "blocked",
			});
			expect(fetchMock).not.toHaveBeenCalled();
		}
	);
	it("recovers missing credentials through the sweeper without abandoning blocked jobs", async () => {
		const t = createTest();
		const { id } = await readyJob(t);
		vi.stubEnv("POSTHOG_PERSONAL_API_KEY", " ");
		await t.action(internal.analyticsErasure.process, { id });
		expect(await deletion(t)).toMatchObject({
			attempts: 1,
			blockedReason: "configuration",
			status: "blocked",
		});
		await t.mutation(internal.analyticsDeletion.sweep, {});
		await drain(t);
		expect(fetchMock).not.toHaveBeenCalled();
		vi.stubEnv("POSTHOG_PERSONAL_API_KEY", "fake-admin-key");
		vi.setSystemTime((await deletion(t)).nextAttemptAt);
		fetchMock.mockResolvedValueOnce(reply([{ id: PERSON }]));
		fetchMock.mockResolvedValueOnce(reply(null, 202));
		await t.mutation(internal.analyticsDeletion.sweep, {});
		await drain(t);
		expect(await deletion(t)).toMatchObject({
			attempts: 2,
			phase: "verify",
			status: "pending",
		});
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});
	it.each([401, 403, 429, 500, "network", "json"] as const)(
		"retains the identity and retries lookup failure %s",
		async (failure) => {
			const t = createTest();
			const { id } = await readyJob(t);
			if (typeof failure === "number") {
				fetchMock.mockResolvedValueOnce(reply(null, failure));
			} else if (failure === "json") {
				fetchMock.mockResolvedValueOnce(new Response("not json"));
			} else {
				fetchMock.mockRejectedValueOnce(new Error("connection lost"));
			}
			await t.action(internal.analyticsErasure.process, { id });
			expect(await deletion(t)).toMatchObject({
				blockedReason: "vendor",
				distinctId: "user_alice",
				nextAttemptAt: Date.now() + DELETION_RETRY_MS,
				phase: "lookup",
				status: "blocked",
			});
			await t.action(internal.analyticsErasure.process, { id });
			expect(fetchMock).toHaveBeenCalledTimes(1);
		}
	);
	it("retains a persisted UUID after a failed DELETE and retries it without repeating lookup", async () => {
		const t = createTest();
		const { id } = await readyJob(t);
		fetchMock.mockResolvedValueOnce(reply([{ id: PERSON }]));
		fetchMock.mockRejectedValueOnce(new Error("DELETE connection lost"));
		await t.action(internal.analyticsErasure.process, { id });
		expect(await deletion(t)).toMatchObject({
			blockedReason: "vendor",
			personIds: [PERSON],
			phase: "delete",
			status: "blocked",
		});
		vi.setSystemTime((await deletion(t)).nextAttemptAt);
		fetchMock.mockResolvedValueOnce(reply(null, 404));
		await t.action(internal.analyticsErasure.process, { id });
		expect(fetchMock.mock.calls[2][1]?.method).toBe("DELETE");
		expect(await deletion(t)).toMatchObject({
			phase: "verify",
			status: "pending",
		});
	});
	it.each(
		[
			[],
			[completedReceipt({ person_uuid: OTHER_PERSON })],
			[completedReceipt({ created_at: new Date(NOW - 1).toISOString() })],
			[
				completedReceipt({
					delete_verified_at: new Date(NOW - 1).toISOString(),
				}),
			],
			[completedReceipt({ status: "pending" })],
			[completedReceipt({ delete_verified_at: null })],
			[
				completedReceipt(),
				completedReceipt({
					created_at: new Date(NOW + DELETION_GRACE_MS + 1).toISOString(),
					status: "pending",
				}),
			],
		].map((receipts) => ({ receipts }))
	)(
		"does not accept absent, unrelated, stale or superseded event deletion receipts: %j",
		async ({ receipts }) => {
			const t = createTest();
			const { id } = await readyJob(t);
			await queueVendor(t, id);
			fetchMock.mockResolvedValueOnce(reply(receipts));
			await t.action(internal.analyticsErasure.process, { id });
			expect(await deletion(t)).toMatchObject({
				distinctId: "user_alice",
				phase: "verify",
				status: "pending",
			});
			expect(fetchMock).toHaveBeenCalledTimes(3);
		}
	);
	it.each([200, 503])(
		"requires profile absence after a completed receipt (profile HTTP %s)",
		async (status) => {
			const t = createTest();
			const { id } = await readyJob(t);
			await queueVendor(t, id);
			fetchMock.mockResolvedValueOnce(reply([completedReceipt()]));
			fetchMock.mockResolvedValueOnce(reply({}, status));
			await t.action(internal.analyticsErasure.process, { id });
			expect(await deletion(t)).toMatchObject({
				distinctId: "user_alice",
				status: status === 200 ? "pending" : "blocked",
			});
		}
	);
	it("blocks malformed deletion status rather than treating it as confirmed", async () => {
		const t = createTest();
		const { id } = await readyJob(t);
		await queueVendor(t, id);
		fetchMock.mockResolvedValueOnce(reply({ unexpected: true }));
		await t.action(internal.analyticsErasure.process, { id });
		expect(await deletion(t)).toMatchObject({
			blockedReason: "verification",
			status: "blocked",
		});
	});
	it("aborts a stalled vendor request after ten seconds and retains retry state", async () => {
		const t = createTest();
		const { id } = await readyJob(t);
		let started: () => void = () => {
			throw new Error("Missing fetch barrier");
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
		const action = t.action(internal.analyticsErasure.process, { id });
		await ready;
		const signal = fetchMock.mock.calls[0][1]?.signal;
		expect(signal?.aborted).toBe(false);
		await vi.advanceTimersByTimeAsync(10_000);
		await action;
		expect(signal?.aborted).toBe(true);
		expect(await deletion(t)).toMatchObject({
			blockedReason: "vendor",
			distinctId: "user_alice",
			status: "blocked",
		});
	});
	it("enforces grace and lease boundaries and ignores stale workers' receipts and outcomes", async () => {
		const t = createTest();
		const owner = await createOwner(t);
		await owner.client.mutation(api.analyticsDeletion.request, {
			expectedSubject: owner.subject,
		});
		await drain(t);
		const { _id: id, nextAttemptAt } = await deletion(t);
		vi.setSystemTime(nextAttemptAt - 1);
		expect(
			await t.mutation(internal.analyticsDeletion.claim, { id })
		).toBeNull();
		vi.setSystemTime(nextAttemptAt);
		const first = await t.mutation(internal.analyticsDeletion.claim, { id });
		if (!first) {
			throw new Error("Missing first lease");
		}
		expect(
			await t.mutation(internal.analyticsDeletion.claim, { id })
		).toBeNull();
		vi.setSystemTime(first.leaseUntil - 1);
		expect(
			await t.mutation(internal.analyticsDeletion.claim, { id })
		).toBeNull();
		vi.setSystemTime(first.leaseUntil);
		const second = await t.mutation(internal.analyticsDeletion.claim, { id });
		if (!second) {
			throw new Error("Missing recovery lease");
		}
		expect(second.leaseUntil).toBe(first.leaseUntil + DELETION_LEASE_MS);
		await t.mutation(internal.analyticsDeletion.foundPersons, {
			id,
			leaseUntil: first.leaseUntil,
			personIds: [PERSON],
		});
		await t.mutation(internal.analyticsDeletion.outcome, {
			id,
			leaseUntil: first.leaseUntil,
			result: "complete",
		});
		expect(await deletion(t)).toMatchObject({
			attempts: 2,
			personIds: [],
			phase: "lookup",
			status: "pending",
		});
		for (const personIds of [[], [PERSON, OTHER_PERSON]]) {
			await expect(
				t.mutation(internal.analyticsDeletion.foundPersons, {
					id,
					leaseUntil: second.leaseUntil,
					personIds,
				})
			).rejects.toThrow("INVALID_DELETION_RECEIPT");
		}
		await t.mutation(internal.analyticsDeletion.foundPersons, {
			id,
			leaseUntil: second.leaseUntil,
			personIds: [PERSON],
		});
		expect(await deletion(t)).toMatchObject({
			personIds: [PERSON],
			phase: "delete",
		});
	});
	it("never completes vendor erasure before local cleanup is finished", async () => {
		const t = createTest();
		const { id, owner } = await readyJob(t);
		const claim = await t.mutation(internal.analyticsDeletion.claim, { id });
		if (!claim) {
			throw new Error("Missing lease");
		}
		await t.run(
			async (ctx) => await ctx.db.patch(id, { localComplete: false })
		);
		await t.mutation(internal.analyticsDeletion.outcome, {
			id,
			leaseUntil: claim.leaseUntil,
			result: "complete",
		});
		expect(await deletion(t)).toMatchObject({
			distinctId: owner.subject,
			phase: "verify",
			status: "pending",
		});
		expect(await owner.client.query(api.users.get, {})).toMatchObject({
			analyticsDeletionAt: (await deletion(t)).requestedAt,
		});
	});
});
