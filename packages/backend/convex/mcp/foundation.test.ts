import { makeFunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";
import { requireAccess } from "./access";
import { commitIndividually } from "./batches";
import {
	HIGH_IMPACT_SCOPE,
	type McpScope,
	READ_SCOPE,
	WRITE_SCOPE,
} from "./config";
import { resolveDate } from "./dates";
import { foundationRefs, OPERATION_RETENTION_MS } from "./foundation";
import { sha256 } from "./oauth";

const RESOURCE = "https://test-mcp.convex.site/mcp";
const WEB = "https://spendly.test";
const ISSUER = "https://clerk.test";
const fixture = async (write = true) => {
	process.env.SPENDLY_MCP_RESOURCE_URL = RESOURCE;
	process.env.SPENDLY_WEB_URL = WEB;
	process.env.CLERK_JWT_ISSUER_DOMAIN = ISSUER;
	const t = convexTest(schema, modules);
	const web = t.withIdentity({
		azp: WEB,
		issuer: ISSUER,
		subject: "mcp-owner",
	});
	const userId = await web.mutation(api.users.create, {
		email: "fixture@example.test",
	});
	const token = "a".repeat(43);
	const tokenHash = await sha256(token);
	const ids = await t.run(async (ctx) => {
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: await sha256("client"),
			createdAt: Date.now(),
			name: "Fixture",
			redirectUris: ["https://client.test/callback"],
		});
		const scopes = write
			? ["spendly:read" as const, "spendly:write" as const]
			: ["spendly:read" as const];
		const connectionId = await ctx.db.insert("mcp_connections", {
			clientId,
			createdAt: Date.now(),
			expiresAt: Date.now() + 86_400_000,
			rateCount: 0,
			rateWindowStart: Date.now(),
			resource: RESOURCE,
			scopes,
			userId,
		});
		await ctx.db.insert("mcp_oauth_tokens", {
			connectionId,
			expiresAt: Date.now() + 600_000,
			kind: "access",
			scopes,
			tokenHash,
		});
		return { clientId, connectionId };
	});
	return {
		credential: { resource: RESOURCE, tokenHash },
		t,
		token,
		userId,
		web,
		...ids,
	};
};

afterEach(() => vi.unstubAllEnvs());

describe("MCP foundation database boundary", () => {
	it("does not grant high-impact access to read or ordinary write credentials", async () => {
		for (const write of [false, true]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			const { t, credential } = await fixture(write);
			await expect(
				t.run(
					async (ctx) => await requireAccess(ctx, credential, HIGH_IMPACT_SCOPE)
				)
			).rejects.toMatchObject({
				data: { code: "HIGH_IMPACT_PERMISSION_REQUIRED" },
			});
		}
	});
	it("reports high-impact context only for explicit high tokens AND the complete rollout", async () => {
		const { t, credential, connectionId } = await fixture(true);
		await t.run(async (ctx) => {
			const scopes: McpScope[] = [READ_SCOPE, WRITE_SCOPE, HIGH_IMPACT_SCOPE];
			await ctx.db.patch(connectionId, { scopes });
			const token = await ctx.db.query("mcp_oauth_tokens").first();
			if (!token) {
				throw new Error("Missing fixture token");
			}
			await ctx.db.patch(token._id, { scopes });
		});
		expect(
			(await t.query(foundationRefs.context, credential)).permissions.highImpact
		).toBe(false);
		for (const feature of [
			"HIGH_IMPACT",
			"CYCLE_READS",
			"CYCLE_WRITES",
			"EXPENSE_READS",
			"EXPENSE_WRITES",
			"CATEGORY_READS",
			"CATEGORY_WRITES",
			"ACCOUNT_READS",
			"ACCOUNT_WRITES",
			"TAG_READS",
			"TAG_WRITES",
			"EXPENSE_EDITS",
			"CYCLE_COPY",
		]) {
			vi.stubEnv(`SPENDLY_MCP_${feature}_ENABLED`, "true");
		}
		expect(
			(await t.query(foundationRefs.context, credential)).permissions.highImpact
		).toBe(true);
		await t.run(async (ctx) => {
			const token = await ctx.db.query("mcp_oauth_tokens").first();
			if (!token) {
				throw new Error("Missing fixture token");
			}
			await ctx.db.patch(token._id, { scopes: [READ_SCOPE, WRITE_SCOPE] });
		});
		expect(
			(await t.query(foundationRefs.context, credential)).permissions.highImpact
		).toBe(false);
	});
	it("returns explicit setup and missing timezone without changing/provisioning data", async () => {
		const { t, userId, credential } = await fixture(false);
		const context = await t.query(foundationRefs.context, credential);
		expect(context).toMatchObject({
			effectiveDate: null,
			permissions: { createAndEdit: false, highImpact: false },
			preferencesRevision: 1,
			setup: { hasCycles: false },
			timezone: null,
			userId,
		});
		expect(
			await t.run(async (ctx) => await ctx.db.query("users").collect())
		).toHaveLength(1);
		expect(
			await t.run(async (ctx) => await ctx.db.query("mcp_operations").collect())
		).toHaveLength(0);
		expect(
			(
				await t.query(foundationRefs.context, {
					...credential,
					date: "2026-10-09",
				})
			).effectiveDate
		).toBe("2026-10-09");
	});
	it("does not expose a foreign default-account ID", async () => {
		const { t, web, userId, credential } = await fixture();
		const other = t.withIdentity({ subject: "other" });
		const otherId = await other.mutation(api.users.create, {
			email: "other@example.test",
		});
		await t.run(async (ctx) => {
			const type = await ctx.db
				.query("account_types")
				.withIndex("by_userId", (q) => q.eq("userId", otherId))
				.first();
			if (!type) {
				throw new Error("Missing fixture type");
			}
			const foreignId = await ctx.db.insert("accounts", {
				accountTypeId: type._id,
				createdAt: Date.now(),
				currentBalance: 0,
				name: "Foreign",
				startingBalance: 0,
				userId: otherId,
			});
			await ctx.db.patch(userId, { defaultAccountId: foreignId });
		});
		const context = await t.query(foundationRefs.context, credential);
		expect(context.resourceIds.defaultAccountId).toBeNull();
		expect(context.warnings).toEqual(["DEFAULT_ACCOUNT_UNAVAILABLE"]);
		expect(await web.query(api.users.get, {})).toMatchObject({ _id: userId });
	});
	it("finds an older containing cycle without allowing newer ended cycles to hide it", async () => {
		const { t, userId, credential } = await fixture(false);
		const cycleId = await t.run(async (ctx) => {
			const id = await ctx.db.insert("expense_cycles", {
				createdAt: Date.now(),
				endDate: "2027-01-01",
				name: "Long cycle",
				startDate: "2026-01-01",
				userId,
			});
			await ctx.db.insert("expense_cycles", {
				createdAt: Date.now(),
				endDate: "2026-03-01",
				name: "Ended cycle",
				startDate: "2026-02-01",
				userId,
			});
			return id;
		});
		expect(
			(
				await t.query(foundationRefs.context, {
					...credential,
					date: "2026-03-01",
				})
			).resourceIds.currentCycleId
		).toBe(cycleId);
		expect(
			(
				await t.query(foundationRefs.context, {
					...credential,
					date: "2027-01-01",
				})
			).resourceIds.currentCycleId
		).toBeNull();
		await t.run(
			async (ctx) =>
				await ctx.db.insert("expense_cycles", {
					createdAt: Date.now(),
					endDate: "2026-12-01",
					name: "Overlapping cycle",
					startDate: "2026-01-15",
					userId,
				})
		);
		const ambiguous = await t.query(foundationRefs.context, {
			...credential,
			date: "2026-03-01",
		});
		expect(ambiguous.resourceIds.currentCycleId).toBeNull();
		expect(ambiguous.warnings).toContain("CYCLE_AMBIGUOUS");
	});
	it("rejects malformed stored cycle dates instead of selecting a false default", async () => {
		const { t, userId, credential } = await fixture(false);
		await t.run(
			async (ctx) =>
				await ctx.db.insert("expense_cycles", {
					createdAt: Date.now(),
					endDate: "2026-99-99",
					name: "Invalid",
					startDate: "2026-01-01",
					userId,
				})
		);
		await expect(
			t.query(foundationRefs.context, { ...credential, date: "2026-03-01" })
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
	});
	it("denies a read-only preparation before persisting any operation", async () => {
		const { t, credential } = await fixture(false);
		await expect(
			t.mutation(foundationRefs.prepareTimezone, {
				...credential,
				expectedRevision: 1,
				operationId: "p".repeat(43),
				timezone: "Asia/Kolkata",
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		expect(
			await t.run(async (ctx) => await ctx.db.query("mcp_operations").collect())
		).toEqual([]);
	});
	it("commits atomically once and recovers the original receipt after a lost response", async () => {
		const { t, userId, credential } = await fixture();
		const operationId = "p".repeat(43);
		const prepared = await t.mutation(foundationRefs.prepareTimezone, {
			...credential,
			expectedRevision: 1,
			operationId,
			timezone: "Asia/Kolkata",
		});
		expect(prepared.state).toBe("prepared");
		expect(
			(await t.run(async (ctx) => await ctx.db.get(userId)))?.timezone
		).toBeUndefined();
		const committed = await t.mutation(foundationRefs.commit, {
			...credential,
			operationId,
		});
		expect(committed).toMatchObject({ revision: 2, state: "committed" });
		expect(
			await t.mutation(foundationRefs.commit, { ...credential, operationId })
		).toEqual(committed);
		expect(
			await t.query(foundationRefs.receipt, { ...credential, operationId })
		).toEqual(committed);
		const user = await t.run(async (ctx) => await ctx.db.get(userId));
		expect(user).toMatchObject({
			mcpPreferencesRevision: 2,
			timezone: "Asia/Calcutta",
		});
		const audit = await t.run(
			async (ctx) => await ctx.db.query("mcp_audit").collect()
		);
		expect(audit.filter((row) => row.outcome === "committed")).toHaveLength(1);
		expect(JSON.stringify(audit)).not.toContain("tokenHash");
	});
	it("distinct equal-value proposals remain distinct and stale second commits fail", async () => {
		const { t, credential } = await fixture();
		for (const id of ["p", "q"]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await t.mutation(foundationRefs.prepareTimezone, {
				...credential,
				expectedRevision: 1,
				operationId: id.repeat(43),
				timezone: "UTC",
			});
		}
		expect(
			await t.run(async (ctx) => await ctx.db.query("mcp_operations").collect())
		).toHaveLength(2);
		await t.mutation(foundationRefs.commit, {
			...credential,
			operationId: "p".repeat(43),
		});
		const failed = await t.mutation(foundationRefs.commit, {
			...credential,
			operationId: "q".repeat(43),
		});
		expect(failed).toMatchObject({
			errorCode: "REVISION_CONFLICT",
			state: "failed",
		});
		expect(
			await t.mutation(foundationRefs.commit, {
				...credential,
				operationId: "q".repeat(43),
			})
		).toEqual(failed);
	});
	it("expires timezone proposals after ten minutes while retaining their receipts", async () => {
		const { t, userId, credential } = await fixture();
		const operationId = "p".repeat(43);
		await t.mutation(foundationRefs.prepareTimezone, {
			...credential,
			expectedRevision: 1,
			operationId,
			timezone: "UTC",
		});
		await t.run(async (ctx) => {
			const proposal = await ctx.db
				.query("mcp_operations")
				.withIndex("by_operationId", (q) => q.eq("operationId", operationId))
				.unique();
			if (!proposal) {
				throw new Error("Missing fixture proposal");
			}
			await ctx.db.patch(proposal._id, { createdAt: Date.now() - 600_000 });
		});
		expect(
			await t.query(foundationRefs.receipt, { ...credential, operationId })
		).toMatchObject({ state: "expired" });
		const failed = await t.mutation(foundationRefs.commit, {
			...credential,
			operationId,
		});
		expect(failed).toMatchObject({
			errorCode: "OPERATION_EXPIRED",
			state: "failed",
		});
		expect(
			await t.mutation(foundationRefs.commit, { ...credential, operationId })
		).toEqual(failed);
		expect(
			(await t.run(async (ctx) => await ctx.db.get(userId)))?.timezone
		).toBeUndefined();
		expect(
			await t.query(foundationRefs.receipt, { ...credential, operationId })
		).toEqual(failed);
		expect(failed.expiresAt).toBeGreaterThan(Date.now());
	});
	it("an expired proposal never executes even if retried", async () => {
		const { t, userId, credential } = await fixture();
		const operationId = "p".repeat(43);
		await t.mutation(foundationRefs.prepareTimezone, {
			...credential,
			expectedRevision: 1,
			operationId,
			timezone: "UTC",
		});
		await t.run(async (ctx) => {
			const proposal = await ctx.db
				.query("mcp_operations")
				.withIndex("by_operationId", (q) => q.eq("operationId", operationId))
				.unique();
			if (!proposal) {
				throw new Error("Missing fixture proposal");
			}
			await ctx.db.patch(proposal._id, {
				expiresAt: Date.now() - OPERATION_RETENTION_MS,
			});
		});
		await expect(
			t.mutation(foundationRefs.commit, { ...credential, operationId })
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(
			t.query(foundationRefs.receipt, { ...credential, operationId })
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		expect(
			(await t.run(async (ctx) => await ctx.db.get(userId)))?.timezone
		).toBeUndefined();
	});
	it("rechecks revocation inside commit after an earlier HTTP verification", async () => {
		const { t, connectionId, credential } = await fixture();
		const operationId = "p".repeat(43);
		await t.mutation(foundationRefs.prepareTimezone, {
			...credential,
			expectedRevision: 1,
			operationId,
			timezone: "UTC",
		});
		await t.run(
			async (ctx) => await ctx.db.patch(connectionId, { revokedAt: Date.now() })
		);
		await expect(
			t.mutation(foundationRefs.commit, { ...credential, operationId })
		).rejects.toThrow("AUTHENTICATION_REQUIRED");
	});
	it("cross-user receipt IDs and forged resource bindings reveal no operation", async () => {
		const { t, credential, clientId } = await fixture();
		const operationId = "p".repeat(43);
		await t.mutation(foundationRefs.prepareTimezone, {
			...credential,
			expectedRevision: 1,
			operationId,
			timezone: "UTC",
		});
		const foreignUserId = await t
			.withIdentity({ subject: "foreign" })
			.mutation(api.users.create, { email: "foreign@example.test" });
		const tokenHash = await sha256("b".repeat(43));
		await t.run(async (ctx) => {
			const connectionId = await ctx.db.insert("mcp_connections", {
				clientId,
				createdAt: Date.now(),
				expiresAt: Date.now() + 600_000,
				rateCount: 0,
				rateWindowStart: Date.now(),
				resource: RESOURCE,
				scopes: ["spendly:read"],
				userId: foreignUserId,
			});
			await ctx.db.insert("mcp_oauth_tokens", {
				connectionId,
				expiresAt: Date.now() + 600_000,
				kind: "access",
				scopes: ["spendly:read"],
				tokenHash,
			});
		});
		await expect(
			t.query(foundationRefs.receipt, {
				operationId,
				resource: RESOURCE,
				tokenHash,
			})
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(
			t.query(foundationRefs.context, {
				...credential,
				resource: "https://other.test/mcp",
			})
		).rejects.toThrow("AUTHENTICATION_REQUIRED");
	});
	it("only the authenticated web owner can revoke a connection", async () => {
		const { t, web, connectionId, credential } = await fixture();
		const ref = makeFunctionReference<
			"mutation",
			{ connectionId: typeof connectionId },
			null
		>("mcp/connections:revoke");
		const foreign = t.withIdentity({
			azp: WEB,
			issuer: ISSUER,
			subject: "foreign",
		});
		await foreign.mutation(api.users.create, { email: "foreign@example.test" });
		await expect(foreign.mutation(ref, { connectionId })).rejects.toThrow(
			"RESOURCE_NOT_FOUND"
		);
		await web.mutation(ref, { connectionId });
		await expect(t.query(foundationRefs.context, credential)).rejects.toThrow(
			"AUTHENTICATION_REQUIRED"
		);
	});
});

describe("relative dates and independent partial results", () => {
	it("requires a timezone only for relative dates and handles local midnight", () => {
		expect(() => resolveDate(undefined, undefined)).toThrow(
			"TIMEZONE_REQUIRED"
		);
		expect(resolveDate("2026-10-09", undefined)).toBe("2026-10-09");
		expect(
			resolveDate(
				undefined,
				"America/Los_Angeles",
				Date.parse("2026-10-09T01:00:00Z")
			)
		).toBe("2026-10-08");
		expect(() => resolveDate("2026-02-30", "UTC")).toThrow("INVALID_INPUT");
	});
	it("reports earlier success and stops later operations after uncertain failure", async () => {
		const seen: string[] = [];
		const results = await commitIndividually(["one", "two", "three"], (id) => {
			seen.push(id);
			return id === "two"
				? Promise.reject(new Error("connection lost"))
				: Promise.resolve({ operationId: id, state: "committed" });
		});
		expect(seen).toEqual(["one", "two"]);
		expect(results).toEqual([
			{ operationId: "one", state: "committed" },
			{ errorCode: "OUTCOME_UNKNOWN", operationId: "two", state: "unknown" },
			{
				errorCode: "OUTCOME_UNKNOWN",
				operationId: "three",
				state: "not_attempted",
			},
		]);
	});
	it("continues after a known domain failure without changing any supplied ID", async () => {
		const results = await commitIndividually(["one", "two"], (id) =>
			id === "one"
				? Promise.reject(new ConvexError({ code: "REVISION_CONFLICT" }))
				: Promise.resolve({ operationId: id, state: "committed" })
		);
		expect(results).toEqual([
			{ errorCode: "REVISION_CONFLICT", operationId: "one", state: "failed" },
			{ operationId: "two", state: "committed" },
		]);
	});
});
