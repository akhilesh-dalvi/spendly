import { randomBytes } from "node:crypto";
import {
	defineSchema,
	httpActionGeneric,
	httpRouter,
	internalActionGeneric,
	makeFunctionReference,
} from "convex/server";
import { v } from "convex/values";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import rootSchema from "../schema";
import { modules } from "../test.setup";
import { HIGH_IMPACT_SCOPE, READ_SCOPE, WRITE_SCOPE } from "./config";
import {
	ACCESS_TTL_MS,
	AUTHORIZATIONS_PER_USER,
	CODE_TTL_MS,
	MAX_ACTIVE_CONNECTIONS,
	mintRef,
	oauthRefs,
	pkceChallenge,
	preflight,
	REFRESH_TTL_MS,
	REQUEST_TTL_MS,
	REQUESTS_PER_MINUTE,
	sha256,
} from "./oauth";
import { registerOAuthRoutes } from "./oauthHttp";
import { oauthTables } from "./oauthSchema";

it("exports an object argument validator accepted by Convex deployment", () => {
	if (
		!("exportArgs" in preflight) ||
		typeof preflight.exportArgs !== "function"
	) {
		throw new Error("Convex argument-validator export is unavailable");
	}
	expect(JSON.parse(preflight.exportArgs()).type).toBe("object");
});

vi.mock("node:crypto", async (importOriginal) => {
	const actual = await importOriginal<typeof import("node:crypto")>();
	return { ...actual, randomBytes: vi.fn(actual.randomBytes) };
});

const RESOURCE = "https://spendly.convex.site/mcp";
const ISSUER = "https://clerk.example";
const REDIRECT = "https://client.example/callback?original=1";
const VERIFIER = "a".repeat(43);
const CLOCK = 1_800_000_000_000;
const SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/;
// Node's Request requires duplex for streamed request bodies.
const STREAM_INIT = { duplex: "half", method: "POST" } as const;
const schema = defineSchema({ ...rootSchema.tables, ...oauthTables });
const router = httpRouter();
registerOAuthRoutes(router);
// Test-only envelope probe, NOT a production route or ordinary JWT RPC.
router.route({
	handler: httpActionGeneric(async (ctx, request) => {
		const opaque = request.headers.get("X-Spendly-Mcp-Token") ?? "";
		const principal = await ctx.runMutation(oauthRefs.verifyAccess, {
			resource: RESOURCE,
			tokenHash: await sha256(opaque),
		});
		let status = principal ? 200 : 401;
		if (principal && "rateLimited" in principal) {
			status = 429;
		}
		return new Response(JSON.stringify(principal), {
			headers: { "Content-Type": "application/json" },
			status,
		});
	}),
	method: "POST",
	path: "/credential-probe",
});
const createTest = (overrides: typeof modules = {}) =>
	convexTest(schema, {
		...modules,
		"./http.ts": async () => ({ default: router }),
		...overrides,
	});
type Test = ReturnType<typeof createTest>;
const inspect = makeFunctionReference<
	"action",
	{ request: string },
	{
		request: string;
		resource: string;
		clientName: string;
		redirectUri: string;
		requestedScopes: string[];
		expiresAt: number;
	}
>("mcp/oauth:getAuthorizationRequest");
const approve = makeFunctionReference<
	"action",
	{
		request: string;
		allowWrite: boolean;
		allowHighImpact?: boolean;
		timezone?: string;
	},
	{ redirectUrl: string }
>("mcp/oauth:approveAuthorization");
const deny = makeFunctionReference<
	"action",
	{ request: string },
	{ redirectUrl: string }
>("mcp/oauth:denyAuthorization");
const credential = async (label: string) => ({
	hash: await sha256(label.padEnd(43, "_")),
	secret: label.padEnd(43, "_"),
});

async function user(t: Test, subject = "alice") {
	const userId = await t.run(
		async (ctx) =>
			await ctx.db.insert("users", {
				clerkId: subject,
				createdAt: Date.now(),
				email: `${subject}@example.com`,
			})
	);
	return {
		client: t.withIdentity({
			azp: "https://web.example",
			issuer: ISSUER,
			subject,
		}),
		userId,
	};
}
async function pending(t: Test, scope?: string, label = "request") {
	const client = await credential("client");
	const request = await credential(label);
	const registered = await t.run(
		async (ctx) => await ctx.db.query("mcp_oauth_clients").first()
	);
	if (!registered) {
		await t.mutation(oauthRefs.registerClient, {
			clientHash: client.hash,
			name: "Example agent",
			redirectUris: [REDIRECT],
		});
	}
	await t.mutation(oauthRefs.beginAuthorization, {
		challenge: await pkceChallenge(VERIFIER),
		clientHash: client.hash,
		redirectUri: REDIRECT,
		requestHash: request.hash,
		resource: RESOURCE,
		scope,
		state: "opaque-state+with spaces",
	});
	return { client, request };
}
async function initial(
	t: Test,
	scope = "spendly:read",
	label = "initial-client"
) {
	const client = await credential(label);
	await t.mutation(oauthRefs.registerClient, {
		clientHash: client.hash,
		name: "Initial agent <unverified>",
		redirectUris: [REDIRECT],
	});
	const params = {
		client_id: client.secret,
		code_challenge: await pkceChallenge(VERIFIER),
		code_challenge_method: "S256",
		redirect_uri: REDIRECT,
		resource: RESOURCE,
		response_type: "code",
		scope,
		state: "opaque-state+with spaces",
	};
	return { client, params, request: JSON.stringify(params) };
}
async function grant(
	t: Test,
	scope?: string,
	allowWrite = false,
	label = "request",
	allowHighImpact = false
) {
	const owner = await user(t);
	const values = await pending(t, scope, label);
	await owner.client.action(inspect, { request: values.request.secret });
	const result = await owner.client.action(approve, {
		allowHighImpact,
		allowWrite,
		request: values.request.secret,
		timezone: "Asia/Kolkata",
	});
	const code = new URL(result.redirectUrl).searchParams.get("code");
	if (!code) {
		throw new Error("missing code");
	}
	return {
		...values,
		code,
		redirectUrl: result.redirectUrl,
		userId: owner.userId,
		webClient: owner.client,
	};
}
async function exchange(
	t: Test,
	clientHash: string,
	code: string,
	label = "tokens"
) {
	const access = await credential(`${label}-access`);
	const refresh = await credential(`${label}-refresh`);
	const args = {
		accessHash: access.hash,
		challenge: await pkceChallenge(VERIFIER),
		clientHash,
		credentialHash: await sha256(code),
		grantType: "authorization_code" as const,
		redirectUri: REDIRECT,
		refreshHash: refresh.hash,
		resource: RESOURCE,
	};
	return {
		access,
		args,
		refresh,
		result: await t.mutation(oauthRefs.exchangeToken, args),
	};
}
const verify = async (t: Test, tokenHash: string) =>
	await t.mutation(oauthRefs.verifyAccess, { resource: RESOURCE, tokenHash });
const storedToken = async (t: Test, tokenHash: string) => {
	const token = await t.run(
		async (ctx) =>
			await ctx.db
				.query("mcp_oauth_tokens")
				.withIndex("by_hash", (q) => q.eq("tokenHash", tokenHash))
				.unique()
	);
	if (!token) {
		throw new Error("missing token");
	}
	return token;
};
async function setLimit(t: Test, key: string, count: number) {
	await t.run(async (ctx) => {
		const row = await ctx.db
			.query("mcp_oauth_limits")
			.withIndex("by_key", (q) => q.eq("key", key))
			.unique();
		if (row) {
			await ctx.db.patch(row._id, { count, windowStart: CLOCK });
		} else {
			await ctx.db.insert("mcp_oauth_limits", {
				count,
				key,
				windowStart: CLOCK,
			});
		}
	});
}
async function limitCount(t: Test, key: string) {
	return await t.run(
		async (ctx) =>
			(
				await ctx.db
					.query("mcp_oauth_limits")
					.withIndex("by_key", (q) => q.eq("key", key))
					.unique()
			)?.count ?? 0
	);
}
async function clientId(t: Test, hash: string) {
	const row = await t.run(
		async (ctx) =>
			await ctx.db
				.query("mcp_oauth_clients")
				.withIndex("by_hash", (q) => q.eq("clientHash", hash))
				.unique()
	);
	if (!row) {
		throw new Error("missing client");
	}
	return row._id;
}
const postForm = async (
	t: Test,
	path: string,
	fields: Record<string, string>
) =>
	await t.fetch(path, {
		body: new URLSearchParams(fields).toString(),
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		method: "POST",
	});

function enableHighImpact() {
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
}
const HIGH_SCOPES = `${READ_SCOPE} ${WRITE_SCOPE} ${HIGH_IMPACT_SCOPE}`;

beforeEach(() => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://web.example");
	vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", ISSUER);
	// Install before fixtures: Convex pins Date per transaction and commits monotonically.
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(CLOCK);
});
afterEach(() => {
	vi.useRealTimers();
	vi.mocked(randomBytes).mockClear();
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

describe("grouped high-impact OAuth consent", () => {
	it("recognizes canonical grouped scope in discovery and registration but fails closed before authorization when disabled", async () => {
		const t = createTest();
		for (const path of [
			"/.well-known/oauth-authorization-server",
			"/.well-known/oauth-protected-resource/mcp",
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			expect(await (await t.fetch(path)).json()).toMatchObject({
				scopes_supported: [READ_SCOPE, WRITE_SCOPE, HIGH_IMPACT_SCOPE],
			});
		}
		const registration = await t.fetch("/oauth/register", {
			body: JSON.stringify({
				client_name: "High impact client",
				redirect_uris: [REDIRECT],
				scope: `${HIGH_IMPACT_SCOPE} ${WRITE_SCOPE} ${READ_SCOPE}`,
			}),
			headers: { "Content-Type": "application/json" },
			method: "POST",
		});
		expect(registration.status).toBe(201);
		expect(await registration.json()).toMatchObject({ scope: HIGH_SCOPES });
		const values = await initial(t, HIGH_SCOPES, "disabled-high-client");
		vi.mocked(randomBytes).mockClear();
		const response = await t.fetch(
			`/oauth/authorize?${new URLSearchParams(values.params)}`
		);
		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({ error: "temporarily_unavailable" });
		expect(response.headers.get("Location")).toBeNull();
		expect(randomBytes).not.toHaveBeenCalled();
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("mcp_oauth_requests").collect()
			)
		).toHaveLength(0);
	});
	it("requires requested high-impact access AND explicit create/edit and grouped consent", async () => {
		enableHighImpact();
		const t = createTest();
		const owner = await user(t);
		for (const [scope, allowWrite] of [
			[READ_SCOPE, true],
			[`${READ_SCOPE} ${WRITE_SCOPE}`, true],
			[HIGH_SCOPES, false],
		] as const) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			const values = await pending(
				t,
				scope,
				`invalid-${allowWrite}-${scope.length}`
			);
			await expect(
				owner.client.action(approve, {
					allowHighImpact: true,
					allowWrite,
					request: values.request.secret,
				})
			).rejects.toThrow("invalid_scope");
		}
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("mcp_connections").collect()
			)
		).toHaveLength(0);
	});
	it("ordinary write consent on a high-impact request does not grant high-impact access", async () => {
		enableHighImpact();
		const t = createTest();
		const authorized = await grant(t, HIGH_SCOPES, true);
		const tokens = await exchange(t, authorized.client.hash, authorized.code);
		expect(tokens.result).toMatchObject({ scopes: [READ_SCOPE, WRITE_SCOPE] });
		const next = await credential("no-escalation");
		expect(
			await t.mutation(oauthRefs.exchangeToken, {
				accessHash: next.hash,
				clientHash: authorized.client.hash,
				credentialHash: tokens.refresh.hash,
				grantType: "refresh_token",
				refreshHash: (await credential("no-refresh")).hash,
				resource: RESOURCE,
				scope: HIGH_SCOPES,
			})
		).toEqual({ error: "invalid_scope" });
		expect(await verify(t, tokens.access.hash)).toMatchObject({
			scopes: [READ_SCOPE, WRITE_SCOPE],
		});
	});
	it("fails closed on unavailable high-impact requests and consent without removing older reads", async () => {
		const t = createTest();
		const old = await grant(t);
		const tokens = await exchange(t, old.client.hash, old.code);
		const values = await initial(t, HIGH_SCOPES, "high-client");
		vi.mocked(randomBytes).mockClear();
		await expect(
			old.webClient.action(inspect, { request: values.request })
		).rejects.toThrow("temporarily_unavailable");
		expect(randomBytes).not.toHaveBeenCalled();
		enableHighImpact();
		const upgrade = await pending(t, HIGH_SCOPES, "high-upgrade");
		vi.stubEnv("SPENDLY_MCP_HIGH_IMPACT_ENABLED", "false");
		await expect(
			old.webClient.action(approve, {
				allowHighImpact: true,
				allowWrite: true,
				request: upgrade.request.secret,
			})
		).rejects.toThrow("temporarily_unavailable");
		expect(await verify(t, tokens.access.hash)).toMatchObject({
			scopes: [READ_SCOPE],
		});
		await old.webClient.action(deny, { request: upgrade.request.secret });
		expect(await verify(t, tokens.access.hash)).toMatchObject({
			scopes: [READ_SCOPE],
		});
	});
	it("rotates explicitly consented high grants, cannot regain narrowed high scope, and revokes on replay", async () => {
		enableHighImpact();
		const t = createTest();
		const authorized = await grant(t, HIGH_SCOPES, true, "request", true);
		const tokens = await exchange(t, authorized.client.hash, authorized.code);
		expect(tokens.result).toMatchObject({
			scopes: [READ_SCOPE, WRITE_SCOPE, HIGH_IMPACT_SCOPE],
		});
		const access = await credential("high-rotated-access");
		const refresh = await credential("high-rotated-refresh");
		const args = {
			accessHash: access.hash,
			clientHash: authorized.client.hash,
			credentialHash: tokens.refresh.hash,
			grantType: "refresh_token" as const,
			refreshHash: refresh.hash,
			resource: RESOURCE,
			scope: `${READ_SCOPE} ${WRITE_SCOPE}`,
		};
		expect(await t.mutation(oauthRefs.exchangeToken, args)).toMatchObject({
			scopes: [READ_SCOPE, WRITE_SCOPE],
		});
		expect(
			await t.mutation(oauthRefs.exchangeToken, {
				...args,
				credentialHash: refresh.hash,
				scope: HIGH_SCOPES,
			})
		).toEqual({ error: "invalid_scope" });
		expect(await verify(t, access.hash)).not.toBeNull();
		expect(await t.mutation(oauthRefs.exchangeToken, args)).toEqual({
			error: "invalid_grant",
		});
		expect(await verify(t, access.hash)).toBeNull();
		expect(await verify(t, tokens.access.hash)).toBeNull();
	});
	it("revokes a high-impact family and prevents its refresh", async () => {
		enableHighImpact();
		const t = createTest();
		const authorized = await grant(t, HIGH_SCOPES, true, "request", true);
		const tokens = await exchange(t, authorized.client.hash, authorized.code);
		await t.mutation(oauthRefs.revokeToken, {
			clientHash: authorized.client.hash,
			resource: RESOURCE,
			tokenHash: tokens.access.hash,
		});
		expect(await verify(t, tokens.access.hash)).toBeNull();
		expect(
			await t.mutation(oauthRefs.exchangeToken, {
				accessHash: (await credential("revoked-access")).hash,
				clientHash: authorized.client.hash,
				credentialHash: tokens.refresh.hash,
				grantType: "refresh_token",
				refreshHash: (await credential("revoked-refresh")).hash,
				resource: RESOURCE,
			})
		).toEqual({ error: "invalid_grant" });
	});
});

describe("Spendly opaque OAuth authority", () => {
	it("uses secure 32-byte action credentials and the RFC 7636 S256 fixture", async () => {
		const t = createTest();
		const pair = await t.action(mintRef, { count: 2 });
		expect(pair).toHaveLength(2);
		expect(pair[0].secret).toMatch(SECRET_PATTERN);
		expect(pair[0].secret).not.toBe(pair[1].secret);
		expect(pair[0].hash).toBe(await sha256(pair[0].secret));
		await expect(t.action(mintRef, { count: 3 })).rejects.toThrow(
			"invalid_request"
		);
		expect(
			await pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")
		).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
		await expect(pkceChallenge("short")).rejects.toThrow("invalid_grant");
	});
	it("issues read by default, preserves validated state, stores only credential hashes", async () => {
		const t = createTest();
		const authorized = await grant(t, "spendly:read spendly:write");
		const tokens = await exchange(t, authorized.client.hash, authorized.code);
		expect(tokens.result).toEqual({ expiresIn: 600, scopes: ["spendly:read"] });
		expect(new URL(authorized.redirectUrl).searchParams.get("state")).toBe(
			"opaque-state+with spaces"
		);
		expect(new URL(authorized.redirectUrl).searchParams.get("original")).toBe(
			"1"
		);
		const access = await storedToken(t, tokens.access.hash);
		// Document creation and expiry share the transaction's pinned millisecond.
		expect(access.expiresAt).toBe(
			Math.floor(access._creationTime) + ACCESS_TTL_MS
		);
		expect(await verify(t, tokens.access.hash)).toMatchObject({
			expiresAt: access.expiresAt,
			scopes: ["spendly:read"],
			userId: authorized.userId,
		});
		expect(await verify(t, tokens.refresh.hash)).toBeNull();
		const rows = await t.run(async (ctx) => ({
			clients: await ctx.db.query("mcp_oauth_clients").collect(),
			codes: await ctx.db.query("mcp_oauth_codes").collect(),
			requests: await ctx.db.query("mcp_oauth_requests").collect(),
			tokens: await ctx.db.query("mcp_oauth_tokens").collect(),
		}));
		for (const value of [
			authorized.client.secret,
			authorized.request.secret,
			authorized.code,
			tokens.access.secret,
			tokens.refresh.secret,
		]) {
			expect(JSON.stringify(rows)).not.toContain(value);
		}
	});
	it("requires existing Clerk web identity, binds viewing to one user, rejects caller identity fields", async () => {
		const t = createTest();
		const { request } = await pending(t);
		await expect(
			t.action(approve, { allowWrite: false, request: request.secret })
		).rejects.toThrow("UNAUTHENTICATED");
		await expect(
			t
				.withIdentity({
					azp: "https://web.example",
					issuer: ISSUER,
					subject: "missing",
				})
				.action(inspect, { request: request.secret })
		).rejects.toThrow("USER_NOT_FOUND");
		const alice = await user(t);
		await expect(
			t
				.withIdentity({
					azp: "clerk-cli-client-id",
					issuer: ISSUER,
					subject: "alice",
				})
				.action(inspect, { request: request.secret })
		).rejects.toThrow("UNAUTHENTICATED");
		const bob = await user(t, "bob");
		expect(
			await alice.client.action(inspect, { request: request.secret })
		).toMatchObject({ clientName: "Example agent", redirectUri: REDIRECT });
		await expect(
			bob.client.action(approve, { allowWrite: true, request: request.secret })
		).rejects.toThrow("INVALID_AUTHORIZATION_REQUEST");
		await expect(
			bob.client.action(deny, { request: request.secret })
		).rejects.toThrow("INVALID_AUTHORIZATION_REQUEST");
		// convex-test validates the real Convex args schema, not an unchecked helper.
		await expect(
			alice.client.action(approve, {
				allowWrite: false,
				request: request.secret,
				userId: bob.userId,
			} as Parameters<typeof alice.client.action<typeof approve>>[1])
		).rejects.toThrow();
	});
	it("rejects absent setup, unverified web identity and caller-user overrides before drafting or entropy", async () => {
		const t = createTest();
		const values = await initial(t);
		const owner = await user(t);
		const snapshot = async () =>
			await t.run(async (ctx) => ({
				admissions: await ctx.db.query("mcp_oauth_admissions").collect(),
				limits: await ctx.db.query("mcp_oauth_limits").collect(),
				requests: await ctx.db.query("mcp_oauth_requests").collect(),
				users: await ctx.db.query("users").collect(),
			}));
		const before = await snapshot();
		vi.mocked(randomBytes).mockClear();
		await expect(
			t.action(inspect, { request: values.request })
		).rejects.toThrow("UNAUTHENTICATED");
		for (const identity of [
			{ issuer: ISSUER, subject: "alice" },
			{ azp: "clerk-cli-client-id", issuer: ISSUER, subject: "alice" },
			{
				azp: "https://web.example",
				issuer: "https://evil.example",
				subject: "alice",
			},
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(
				t.withIdentity(identity).action(inspect, { request: values.request })
			).rejects.toThrow("UNAUTHENTICATED");
		}
		await expect(
			t
				.withIdentity({
					azp: "https://web.example",
					issuer: ISSUER,
					subject: "no-setup",
				})
				.action(inspect, { request: values.request })
		).rejects.toThrow("USER_NOT_FOUND");
		await expect(
			owner.client.action(inspect, {
				request: JSON.stringify({ ...values.params, userId: owner.userId }),
			})
		).rejects.toThrow("invalid_request");
		await expect(
			owner.client.action(inspect, {
				request: values.request,
				userId: owner.userId,
			} as Parameters<typeof owner.client.action<typeof inspect>>[1])
		).rejects.toThrow();
		expect(randomBytes).not.toHaveBeenCalled();
		expect(await snapshot()).toEqual(before);
	});
	it("revalidates forged initial JSON and registered callbacks without reserving or minting", async () => {
		const t = createTest();
		const owner = await user(t);
		const values = await initial(t);
		vi.mocked(randomBytes).mockClear();
		for (const override of [
			{ client_id: "a".repeat(43) },
			{ redirect_uri: "https://evil.example/callback" },
			{ redirect_uri: "http://client.example/callback" },
			{ resource: "https://evil.example/mcp" },
			{ scope: "spendly:write" },
			{ scope: "spendly:read spendly:delete" },
			{ state: "x".repeat(1025) },
			{ state: "\u202eevil" },
			{ code_challenge: "short" },
			{ code_challenge_method: "plain" },
			{ response_type: "token" },
			{ access_token: "public-session-token" },
			{ redirectUrl: "https://evil.example" },
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(
				owner.client.action(inspect, {
					request: JSON.stringify({ ...values.params, ...override }),
				})
			).rejects.toThrow();
		}
		for (const request of [
			`{"state":"first",${values.request.slice(1)}`,
			JSON.stringify({ ...values.params, state: "x".repeat(8193) }),
			"{}",
			"null",
			"[]",
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(owner.client.action(inspect, { request })).rejects.toThrow(
				"invalid_request"
			);
		}
		await t.run(async (ctx) => {
			const id = await ctx.db.query("mcp_oauth_clients").first();
			if (!id) {
				throw new Error("missing client");
			}
			await ctx.db.patch(id._id, {
				redirectUris: ["https://client.example/changed"],
			});
		});
		await expect(
			owner.client.action(inspect, { request: values.request })
		).rejects.toThrow("invalid_request");
		expect(randomBytes).not.toHaveBeenCalled();
		expect(await limitCount(t, "authenticated-authorization")).toBe(0);
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("mcp_oauth_requests").collect()
			)
		).toEqual([]);
	});
	it("binds new drafts to the verified owner, requires explicit final nonce consent, and retains one-use admissions", async () => {
		const t = createTest();
		const alice = await user(t);
		const bob = await user(t, "bob");
		const values = await initial(t, "spendly:read spendly:write");
		const display = await alice.client.action(inspect, {
			request: values.request,
		});
		const repeated = await alice.client.action(inspect, {
			request: values.request,
		});
		expect(repeated.request).not.toBe(display.request);
		const rows = await t.run(async (ctx) => ({
			admissions: await ctx.db.query("mcp_oauth_admissions").collect(),
			codes: await ctx.db.query("mcp_oauth_codes").collect(),
			connections: await ctx.db.query("mcp_connections").collect(),
			requests: await ctx.db.query("mcp_oauth_requests").collect(),
		}));
		expect(rows.requests).toHaveLength(2);
		expect(
			rows.requests.every(
				(row) =>
					row.userId === alice.userId &&
					row.expiresAt === Math.floor(row._creationTime) + REQUEST_TTL_MS
			)
		).toBe(true);
		expect(rows.connections).toEqual([]);
		expect(rows.codes).toEqual([]);
		expect(rows.admissions).toEqual([]);
		for (const action of [inspect, deny]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(
				bob.client.action(action, { request: display.request })
			).rejects.toThrow("INVALID_AUTHORIZATION_REQUEST");
		}
		vi.mocked(randomBytes).mockClear();
		await expect(
			alice.client.action(approve, {
				allowWrite: true,
				request: values.request,
			})
		).rejects.toThrow("INVALID_AUTHORIZATION_REQUEST");
		await expect(
			bob.client.action(approve, { allowWrite: true, request: display.request })
		).rejects.toThrow("INVALID_AUTHORIZATION_REQUEST");
		expect(randomBytes).not.toHaveBeenCalled();
		const approved = await alice.client.action(approve, {
			allowWrite: false,
			request: display.request,
		});
		const code = new URL(approved.redirectUrl).searchParams.get("code");
		if (!code) {
			throw new Error("missing code");
		}
		expect((await exchange(t, values.client.hash, code)).result).toMatchObject({
			scopes: ["spendly:read"],
		});
		await expect(
			alice.client.action(approve, {
				allowWrite: true,
				request: display.request,
			})
		).rejects.toThrow("INVALID_AUTHORIZATION_REQUEST");
		const args = {
			challenge: await pkceChallenge(VERIFIER),
			clientHash: values.client.hash,
			operation: "authorization" as const,
			redirectUri: REDIRECT,
			resource: RESOURCE,
			state: "state",
		};
		const admitted = await alice.client.mutation(oauthRefs.preflight, {
			request: args,
		});
		if (!("admission" in admitted)) {
			throw new Error("missing admission");
		}
		const { operation: _operation, ...authorization } = args;
		const finish = {
			...authorization,
			admission: admitted.admission,
			requestHash: (await credential("admitted-request")).hash,
		};
		expect(
			await bob.client.mutation(oauthRefs.beginAuthorization, finish)
		).toEqual({ error: "invalid_request" });
		expect(
			await alice.client.mutation(oauthRefs.beginAuthorization, finish)
		).toEqual({ error: "invalid_request" });
		const fresh = await alice.client.mutation(oauthRefs.preflight, {
			request: args,
		});
		if (!("admission" in fresh)) {
			throw new Error("missing admission");
		}
		expect(
			await alice.client.mutation(oauthRefs.beginAuthorization, {
				...finish,
				admission: fresh.admission,
			})
		).toEqual({ ok: true });
		expect(
			await alice.client.mutation(oauthRefs.beginAuthorization, {
				...finish,
				admission: fresh.admission,
			})
		).toEqual({ error: "invalid_request" });
	});
	it("consumes an authorization admission on final callback revalidation failure and rejects expired receipts", async () => {
		const t = createTest();
		const owner = await user(t);
		const values = await initial(t);
		const args = {
			challenge: await pkceChallenge(VERIFIER),
			clientHash: values.client.hash,
			operation: "authorization" as const,
			redirectUri: REDIRECT,
			resource: RESOURCE,
			state: "state",
		};
		const admitted = await owner.client.mutation(oauthRefs.preflight, {
			request: args,
		});
		if (!("admission" in admitted)) {
			throw new Error("missing admission");
		}
		const id = await clientId(t, values.client.hash);
		await t.run(
			async (ctx) =>
				await ctx.db.patch(id, {
					redirectUris: ["https://client.example/changed"],
				})
		);
		const { operation: _operation, ...authorization } = args;
		const finish = {
			...authorization,
			admission: admitted.admission,
			requestHash: (await credential("revalidated-request")).hash,
		};
		expect(
			await owner.client.mutation(oauthRefs.beginAuthorization, finish)
		).toEqual({ error: "invalid_request" });
		expect(
			await t.run(async (ctx) => await ctx.db.get(admitted.admission))
		).toBeNull();
		await t.run(
			async (ctx) => await ctx.db.patch(id, { redirectUris: [REDIRECT] })
		);
		expect(
			await owner.client.mutation(oauthRefs.beginAuthorization, finish)
		).toEqual({ error: "invalid_request" });
		const expired = await owner.client.mutation(oauthRefs.preflight, {
			request: args,
		});
		if (!("admission" in expired)) {
			throw new Error("missing admission");
		}
		const expiredAdmission = await t.run(
			async (ctx) => await ctx.db.get(expired.admission)
		);
		if (!expiredAdmission) {
			throw new Error("missing admission");
		}
		vi.setSystemTime(expiredAdmission.expiresAt);
		expect(
			await owner.client.mutation(oauthRefs.beginAuthorization, {
				...finish,
				admission: expired.admission,
			})
		).toEqual({ error: "invalid_request" });
		expect(
			await t.run(async (ctx) => await ctx.db.get(expired.admission))
		).toBeNull();
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("mcp_oauth_requests").collect()
			)
		).toEqual([]);
		expect(await limitCount(t, "authenticated-authorization")).toBe(2);
	});
	it("commits verified-user and authenticated-global reservations before Node nonce entropy", async () => {
		let observed = false;
		const minted = await credential("verified-nonce");
		const t = createTest({
			"./mcp/crypto.ts": async () => ({
				mintCredentials: internalActionGeneric({
					args: { count: v.number() },
					handler: async () => {
						const reservations = await t.run(async (ctx) => ({
							admissions: await ctx.db.query("mcp_oauth_admissions").collect(),
							limits: await ctx.db.query("mcp_oauth_limits").collect(),
							requests: await ctx.db.query("mcp_oauth_requests").collect(),
						}));
						observed =
							reservations.limits.some(
								(row) =>
									row.key === `authorization-user:${owner.userId}` &&
									row.count === 1
							) &&
							reservations.limits.some(
								(row) =>
									row.key === "authenticated-authorization" && row.count === 1
							) &&
							reservations.admissions.length === 1 &&
							reservations.requests.length === 0;
						return [minted];
					},
				}),
			}),
		});
		const owner = await user(t);
		const values = await initial(t);
		const display = await owner.client.action(inspect, {
			request: values.request,
		});
		expect(observed).toBe(true);
		expect(display.request).toBe(minted.secret);
	});
	it("rejects PKCE, exact redirect, client and resource mismatches without consuming a valid code", async () => {
		const t = createTest();
		const authorized = await grant(t);
		const access = await credential("access");
		const refresh = await credential("refresh");
		const args = {
			accessHash: access.hash,
			challenge: await pkceChallenge(VERIFIER),
			clientHash: authorized.client.hash,
			credentialHash: await sha256(authorized.code),
			grantType: "authorization_code" as const,
			redirectUri: REDIRECT,
			refreshHash: refresh.hash,
			resource: RESOURCE,
		};
		for (const override of [
			{ challenge: "b".repeat(43) },
			{ redirectUri: "https://client.example/other" },
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			{ clientHash: (await credential("wrong-client")).hash },
		]) {
			expect(
				await t.mutation(oauthRefs.exchangeToken, { ...args, ...override })
			).toEqual({ error: "invalid_grant" });
		}
		await expect(
			t.mutation(oauthRefs.exchangeToken, {
				...args,
				resource: "https://other.example/mcp",
			})
		).rejects.toThrow("invalid_target");
		expect(await t.mutation(oauthRefs.exchangeToken, args)).toMatchObject({
			scopes: ["spendly:read"],
		});
		expect(await t.mutation(oauthRefs.exchangeToken, args)).toEqual({
			error: "invalid_grant",
		});
		expect(await verify(t, access.hash)).toBeNull();
	});
	it("atomically consumes a code under concurrent exchanges", async () => {
		const t = createTest();
		const authorized = await grant(t);
		const results = await Promise.all([
			exchange(t, authorized.client.hash, authorized.code, "first"),
			exchange(t, authorized.client.hash, authorized.code, "second"),
		]);
		expect(results.filter((result) => "scopes" in result.result)).toHaveLength(
			1
		);
		expect(results.filter((result) => "error" in result.result)).toHaveLength(
			1
		);
	});
	it("rotates refresh tokens, refuses escalation, and commits family revocation on replay", async () => {
		const t = createTest();
		const authorized = await grant(t);
		const tokens = await exchange(t, authorized.client.hash, authorized.code);
		const access = await credential("rotated-access");
		const refresh = await credential("rotated-refresh");
		const args = {
			accessHash: access.hash,
			clientHash: authorized.client.hash,
			credentialHash: tokens.refresh.hash,
			grantType: "refresh_token" as const,
			refreshHash: refresh.hash,
			resource: RESOURCE,
		};
		expect(
			await t.mutation(oauthRefs.exchangeToken, {
				...args,
				scope: "spendly:read spendly:write",
			})
		).toEqual({ error: "invalid_scope" });
		expect(await t.mutation(oauthRefs.exchangeToken, args)).toMatchObject({
			scopes: ["spendly:read"],
		});
		expect(await verify(t, access.hash)).not.toBeNull();
		expect(await t.mutation(oauthRefs.exchangeToken, args)).toEqual({
			error: "invalid_grant",
		});
		expect(await verify(t, access.hash)).toBeNull();
		expect(await verify(t, tokens.access.hash)).toBeNull();
	});
	it("keeps old read grants on denied upgrades and requires explicit choice for writes", async () => {
		const t = createTest();
		const authorized = await grant(t);
		const old = await exchange(t, authorized.client.hash, authorized.code);
		const upgrade = await pending(t, "spendly:read spendly:write", "upgrade");
		const denied = await authorized.webClient.action(deny, {
			request: upgrade.request.secret,
		});
		expect(new URL(denied.redirectUrl).searchParams.get("error")).toBe(
			"access_denied"
		);
		expect(await verify(t, old.access.hash)).not.toBeNull();
		const allowed = await pending(t, "spendly:read spendly:write", "allowed");
		const result = await authorized.webClient.action(approve, {
			allowWrite: true,
			request: allowed.request.secret,
		});
		const code = new URL(result.redirectUrl).searchParams.get("code");
		if (!code) {
			throw new Error("missing code");
		}
		expect(
			(await exchange(t, allowed.client.hash, code, "write")).result
		).toMatchObject({ scopes: ["spendly:read", "spendly:write"] });
		expect(await verify(t, old.access.hash)).toMatchObject({
			scopes: ["spendly:read"],
		});
	});
	it("rejects expired requests and codes and malformed high-impact scopes", async () => {
		const t = createTest();
		const owner = await user(t);
		const { request } = await pending(t);
		const storedRequest = await t.run(
			async (ctx) =>
				await ctx.db
					.query("mcp_oauth_requests")
					.withIndex("by_hash", (q) => q.eq("requestHash", request.hash))
					.unique()
		);
		if (!storedRequest) {
			throw new Error("missing request");
		}
		vi.setSystemTime(storedRequest.expiresAt);
		await expect(
			owner.client.action(approve, {
				allowWrite: false,
				request: request.secret,
			})
		).rejects.toThrow("INVALID_AUTHORIZATION_REQUEST");
		await expect(
			pending(t, "spendly:read spendly:delete", "bad-scope")
		).rejects.toThrow("invalid_scope");
		const another = createTest();
		const authorized = await grant(another);
		const codeHash = await sha256(authorized.code);
		const storedCode = await another.run(
			async (ctx) =>
				await ctx.db
					.query("mcp_oauth_codes")
					.withIndex("by_hash", (q) => q.eq("codeHash", codeHash))
					.unique()
		);
		if (!storedCode) {
			throw new Error("missing code");
		}
		vi.setSystemTime(storedCode.expiresAt);
		expect(
			(await exchange(another, authorized.client.hash, authorized.code)).result
		).toEqual({ error: "invalid_grant" });
	});
	it("checks token expiry, user deletion, revocation, resource and bounded per-connection rate", async () => {
		const t = createTest();
		const authorized = await grant(t);
		const tokens = await exchange(t, authorized.client.hash, authorized.code);
		expect(
			await t.mutation(oauthRefs.verifyAccess, {
				resource: "https://other.example/mcp",
				tokenHash: tokens.access.hash,
			})
		).toBeNull();
		const connection = await t.run(
			async (ctx) => await ctx.db.query("mcp_connections").unique()
		);
		if (!connection) {
			throw new Error("missing connection");
		}
		for (let count = 0; count < REQUESTS_PER_MINUTE; count += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
			expect(await verify(t, tokens.access.hash)).not.toBeNull();
		}
		expect(await verify(t, tokens.access.hash)).toEqual({
			rateLimited: true,
			retryAfterSeconds: 60,
		});
		vi.setSystemTime(connection.rateWindowStart + 59_999);
		expect(await verify(t, tokens.access.hash)).toEqual({
			rateLimited: true,
			retryAfterSeconds: 1,
		});
		vi.setSystemTime(connection.rateWindowStart + 60_000);
		expect(await verify(t, tokens.access.hash)).not.toBeNull();
		const access = await storedToken(t, tokens.access.hash);
		vi.setSystemTime(access.expiresAt);
		expect(await verify(t, tokens.access.hash)).toBeNull();
		// Test deletion with a fresh, live credential instead of rewinding expired time.
		const another = createTest();
		const otherGrant = await grant(another);
		const otherTokens = await exchange(
			another,
			otherGrant.client.hash,
			otherGrant.code
		);
		expect(await verify(another, otherTokens.access.hash)).not.toBeNull();
		await another.run(async (ctx) => await ctx.db.delete(otherGrant.userId));
		expect(await verify(another, otherTokens.access.hash)).toBeNull();
	});
	it("checks refresh client/resource/expiry and narrows scopes without later escalation", async () => {
		const t = createTest();
		const authorized = await grant(t, "spendly:read spendly:write", true);
		const tokens = await exchange(t, authorized.client.hash, authorized.code);
		const originalRefresh = await storedToken(t, tokens.refresh.hash);
		const otherClient = await credential("other-client");
		await t.mutation(oauthRefs.registerClient, {
			clientHash: otherClient.hash,
			name: "Other",
			redirectUris: [REDIRECT],
		});
		const nextAccess = await credential("next-access");
		const nextRefresh = await credential("next-refresh");
		const args = {
			accessHash: nextAccess.hash,
			clientHash: authorized.client.hash,
			credentialHash: tokens.refresh.hash,
			grantType: "refresh_token" as const,
			refreshHash: nextRefresh.hash,
			resource: RESOURCE,
			scope: "spendly:read",
		};
		expect(
			await t.mutation(oauthRefs.exchangeToken, {
				...args,
				clientHash: otherClient.hash,
			})
		).toEqual({ error: "invalid_grant" });
		await expect(
			t.mutation(oauthRefs.exchangeToken, {
				...args,
				resource: "https://other.example/mcp",
			})
		).rejects.toThrow("invalid_target");
		vi.setSystemTime(CLOCK + 24 * 60 * 60_000);
		expect(await t.mutation(oauthRefs.exchangeToken, args)).toMatchObject({
			scopes: ["spendly:read"],
		});
		const stored = await t.run(
			async (ctx) =>
				await ctx.db
					.query("mcp_oauth_tokens")
					.withIndex("by_hash", (q) => q.eq("tokenHash", nextRefresh.hash))
					.unique()
		);
		expect(stored?.expiresAt).toBe(originalRefresh.expiresAt);
		expect(
			await t.mutation(oauthRefs.exchangeToken, {
				...args,
				credentialHash: nextRefresh.hash,
				scope: "spendly:read spendly:write",
			})
		).toEqual({ error: "invalid_scope" });
		const finalAccess = await credential("grant-deadline-access");
		const finalRefresh = await credential("grant-deadline-refresh");
		vi.setSystemTime(originalRefresh.expiresAt - 1000);
		expect(
			await t.mutation(oauthRefs.exchangeToken, {
				...args,
				accessHash: finalAccess.hash,
				credentialHash: nextRefresh.hash,
				refreshHash: finalRefresh.hash,
			})
		).toMatchObject({ expiresIn: 1, scopes: ["spendly:read"] });
		expect(await verify(t, finalAccess.hash)).not.toBeNull();
		vi.setSystemTime(originalRefresh.expiresAt);
		expect(await verify(t, finalAccess.hash)).toBeNull();
		expect(
			await t.mutation(oauthRefs.exchangeToken, {
				...args,
				credentialHash: finalRefresh.hash,
			})
		).toEqual({ error: "invalid_grant" });
	});
	it("consumes consent once and never grants unrequested writes or accepts invalid timezone", async () => {
		const t = createTest();
		const owner = await user(t);
		const values = await pending(t);
		await expect(
			owner.client.action(approve, {
				allowWrite: true,
				request: values.request.secret,
				timezone: "not/a-timezone",
			})
		).rejects.toThrow("INVALID_TIMEZONE");
		const result = await owner.client.action(approve, {
			allowWrite: true,
			request: values.request.secret,
		});
		const code = new URL(result.redirectUrl).searchParams.get("code");
		if (!code) {
			throw new Error("missing code");
		}
		expect((await exchange(t, values.client.hash, code)).result).toMatchObject({
			scopes: ["spendly:read"],
		});
		await expect(
			owner.client.action(approve, {
				allowWrite: true,
				request: values.request.secret,
			})
		).rejects.toThrow("INVALID_AUTHORIZATION_REQUEST");
		await expect(
			owner.client.action(deny, { request: values.request.secret })
		).rejects.toThrow("INVALID_AUTHORIZATION_REQUEST");
		await expect(
			t
				.withIdentity({ issuer: ISSUER, subject: "alice" })
				.action(inspect, { request: values.request.secret })
		).rejects.toThrow("UNAUTHENTICATED");
	});
	it("allows only one explicit approval under concurrent final consent for a new draft", async () => {
		const t = createTest();
		const owner = await user(t);
		const values = await initial(t, "spendly:read spendly:write");
		const display = await owner.client.action(inspect, {
			request: values.request,
		});
		const decisions = await Promise.allSettled([
			owner.client.action(approve, {
				allowWrite: false,
				request: display.request,
			}),
			owner.client.action(approve, {
				allowWrite: true,
				request: display.request,
			}),
		]);
		expect(
			decisions.filter((decision) => decision.status === "fulfilled")
		).toHaveLength(1);
		expect(
			decisions.filter((decision) => decision.status === "rejected")
		).toHaveLength(1);
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("mcp_connections").collect()
			)
		).toHaveLength(1);
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("mcp_oauth_codes").collect()
			)
		).toHaveLength(1);
	});
	it("caps active connections with an indexed lookup and still permits denial at the cap", async () => {
		const t = createTest();
		const owner = await user(t);
		for (let index = 0; index < MAX_ACTIVE_CONNECTIONS; index += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			const values = await pending(t, undefined, `consent-${index}`);
			const approved = await owner.client.action(approve, {
				allowWrite: false,
				request: values.request.secret,
			});
			const code = new URL(approved.redirectUrl).searchParams.get("code");
			if (!code) {
				throw new Error("missing code");
			}
			expect(
				(await exchange(t, values.client.hash, code, `session-${index}`)).result
			).toMatchObject({ scopes: ["spendly:read"] });
		}
		vi.setSystemTime(CLOCK + 60_000);
		const values = await pending(t, undefined, "over-cap");
		vi.mocked(randomBytes).mockClear();
		await expect(
			owner.client.action(approve, {
				allowWrite: false,
				request: values.request.secret,
			})
		).rejects.toThrow("CONNECTION_LIMIT_REACHED");
		expect(randomBytes).not.toHaveBeenCalled();
		expect(
			new URL(
				(await owner.client.action(deny, { request: values.request.secret }))
					.redirectUrl
			).searchParams.get("error")
		).toBe("access_denied");
		expect(
			await t.run(
				async (ctx) => (await ctx.db.query("mcp_connections").collect()).length
			)
		).toBe(MAX_ACTIVE_CONNECTIONS);
	});
	it("reserves authorization by verified user first, preserving global capacity across public clients", async () => {
		const t = createTest();
		const alice = await user(t);
		const bob = await user(t, "bob");
		const values = await initial(t);
		const other = await initial(t, "spendly:read", "other-client");
		await setLimit(
			t,
			`authorization-user:${alice.userId}`,
			AUTHORIZATIONS_PER_USER
		);
		await setLimit(t, "authenticated-authorization", 119);
		vi.mocked(randomBytes).mockClear();
		for (const request of [values.request, other.request]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(alice.client.action(inspect, { request })).rejects.toThrow(
				"temporarily_unavailable"
			);
		}
		expect(randomBytes).not.toHaveBeenCalled();
		expect(await limitCount(t, "authenticated-authorization")).toBe(119);
		const display = await bob.client.action(inspect, {
			request: values.request,
		});
		expect(display.request).toMatch(SECRET_PATTERN);
		expect(await limitCount(t, "authenticated-authorization")).toBe(120);
		expect(await limitCount(t, `authorization-user:${bob.userId}`)).toBe(1);
		expect(randomBytes).toHaveBeenCalledTimes(1);
		vi.mocked(randomBytes).mockClear();
		await expect(
			bob.client.action(inspect, { request: other.request })
		).rejects.toThrow("temporarily_unavailable");
		expect(randomBytes).not.toHaveBeenCalled();
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("mcp_oauth_requests").collect()
			)
		).toHaveLength(1);
	});
	it("reserves valid-token quota client first and does not double charge the final exchange", async () => {
		const t = createTest();
		const authorized = await grant(t);
		const tokens = await exchange(t, authorized.client.hash, authorized.code);
		const id = await clientId(t, authorized.client.hash);
		await setLimit(t, `token:${id}`, 60);
		await setLimit(t, "token", 299);
		const args = {
			clientHash: authorized.client.hash,
			credentialHash: tokens.refresh.hash,
			grantType: "refresh_token" as const,
			operation: "token" as const,
			resource: RESOURCE,
		};
		for (let index = 0; index < 5; index += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
			expect(await t.mutation(oauthRefs.preflight, { request: args })).toEqual({
				error: "temporarily_unavailable",
			});
		}
		expect(await limitCount(t, "token")).toBe(299);
		await setLimit(t, `token:${id}`, 59);
		const admitted = await t.mutation(oauthRefs.preflight, { request: args });
		if (!("admission" in admitted)) {
			throw new Error("missing admission");
		}
		const access = await credential("reserved-access");
		const refresh = await credential("reserved-refresh");
		const { operation: _operation, ...exchangeArgs } = args;
		expect(
			await t.mutation(oauthRefs.exchangeToken, {
				...exchangeArgs,
				accessHash: access.hash,
				admission: admitted.admission,
				refreshHash: refresh.hash,
			})
		).toHaveProperty("scopes");
		expect(await limitCount(t, "token")).toBe(300);
		expect(await limitCount(t, `token:${id}`)).toBe(60);
		expect(await limitCount(t, `token-attempts:${id}`)).toBe(7);
		const before = await t.run(async (ctx) => ({
			connections: await ctx.db.query("mcp_connections").collect(),
			tokens: await ctx.db.query("mcp_oauth_tokens").collect(),
		}));
		expect(
			await t.mutation(oauthRefs.exchangeToken, {
				...exchangeArgs,
				accessHash: access.hash,
				admission: admitted.admission,
				refreshHash: refresh.hash,
			})
		).toEqual({ error: "invalid_grant" });
		expect(
			await t.run(async (ctx) => ({
				connections: await ctx.db.query("mcp_connections").collect(),
				tokens: await ctx.db.query("mcp_oauth_tokens").collect(),
			}))
		).toEqual(before);
	});
	it("revalidates admitted credentials in the final transaction and commits receipt consumption on failure", async () => {
		const t = createTest();
		const authorized = await grant(t);
		const tokens = await exchange(t, authorized.client.hash, authorized.code);
		const args = {
			clientHash: authorized.client.hash,
			credentialHash: tokens.refresh.hash,
			grantType: "refresh_token" as const,
			resource: RESOURCE,
		};
		const admitted = await t.mutation(oauthRefs.preflight, {
			request: {
				operation: "token",
				...args,
			},
		});
		if (!("admission" in admitted)) {
			throw new Error("missing admission");
		}
		await t.mutation(oauthRefs.revokeToken, {
			clientHash: authorized.client.hash,
			resource: RESOURCE,
			tokenHash: tokens.access.hash,
		});
		const before = await t.run(
			async (ctx) => await ctx.db.query("mcp_oauth_tokens").collect()
		);
		const access = await credential("revalidation-access");
		const refresh = await credential("revalidation-refresh");
		expect(
			await t.mutation(oauthRefs.exchangeToken, {
				...args,
				accessHash: access.hash,
				admission: admitted.admission,
				refreshHash: refresh.hash,
			})
		).toEqual({ error: "invalid_grant" });
		expect(
			await t.run(async (ctx) => await ctx.db.get(admitted.admission))
		).toBeNull();
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("mcp_oauth_tokens").collect()
			)
		).toEqual(before);
		expect(await limitCount(t, "token")).toBe(2);
	});
	it("invalid and unknown token attempts preserve another client's valid-token budget", async () => {
		const t = createTest();
		const authorized = await grant(t);
		const tokens = await exchange(t, authorized.client.hash, authorized.code);
		const attacker = await credential("attacker-client");
		await t.mutation(oauthRefs.registerClient, {
			clientHash: attacker.hash,
			name: "Attacker",
			redirectUris: [REDIRECT],
		});
		await setLimit(t, "token", 299);
		const unknown = await credential("unknown");
		for (const clientHash of [attacker.hash, unknown.hash]) {
			for (let index = 0; index < 10; index += 1) {
				const args = {
					clientHash,
					credentialHash: unknown.hash,
					grantType: "refresh_token" as const,
					resource: RESOURCE,
				};
				expect(
					// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
					await t.mutation(oauthRefs.preflight, {
						request: { operation: "token", ...args },
					})
				).toEqual({ error: "invalid_grant" });
				expect(
					await t.mutation(oauthRefs.exchangeToken, {
						...args,
						accessHash: unknown.hash,
						refreshHash: unknown.hash,
					})
				).toEqual({ error: "invalid_grant" });
			}
		}
		expect(await limitCount(t, "token")).toBe(299);
		expect(
			await limitCount(t, `token:${await clientId(t, attacker.hash)}`)
		).toBe(0);
		const args = {
			clientHash: authorized.client.hash,
			credentialHash: tokens.refresh.hash,
			grantType: "refresh_token" as const,
			operation: "token" as const,
			resource: RESOURCE,
		};
		expect(
			await t.mutation(oauthRefs.preflight, { request: args })
		).toHaveProperty("admission");
		expect(await limitCount(t, "token")).toBe(300);
	});
	it("rejects expired, mismatched, and replayed one-use admission receipts without fallback", async () => {
		const t = createTest();
		const args = {
			name: "Example",
			operation: "registration" as const,
			redirectUris: [REDIRECT],
		};
		const { hash } = await credential("admitted-client");
		const admitted = await t.mutation(oauthRefs.preflight, { request: args });
		if (!("admission" in admitted)) {
			throw new Error("missing admission");
		}
		expect(
			await t.mutation(oauthRefs.registerClient, {
				admission: admitted.admission,
				clientHash: hash,
				name: "Other",
				redirectUris: [REDIRECT],
			})
		).toEqual({ error: "invalid_request" });
		expect(
			await t.mutation(oauthRefs.registerClient, {
				admission: admitted.admission,
				clientHash: hash,
				name: args.name,
				redirectUris: args.redirectUris,
			})
		).toEqual({ error: "invalid_request" });
		const expired = await t.mutation(oauthRefs.preflight, { request: args });
		if (!("admission" in expired)) {
			throw new Error("missing admission");
		}
		const expiredAdmission = await t.run(
			async (ctx) => await ctx.db.get(expired.admission)
		);
		if (!expiredAdmission) {
			throw new Error("missing admission");
		}
		vi.setSystemTime(expiredAdmission.expiresAt);
		expect(
			await t.mutation(oauthRefs.registerClient, {
				admission: expired.admission,
				clientHash: hash,
				name: args.name,
				redirectUris: args.redirectUris,
			})
		).toEqual({ error: "invalid_request" });
		expect(await limitCount(t, "registration")).toBe(2);
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("mcp_oauth_clients").collect()
			)
		).toEqual([]);
	});
	it("saves global timezone only on approval and does not mutate preferences or grants on consent replay", async () => {
		const t = createTest();
		const owner = await user(t);
		const values = await pending(t);
		await owner.client.action(inspect, { request: values.request.secret });
		expect(
			(await t.run(async (ctx) => await ctx.db.get(owner.userId)))?.timezone
		).toBeUndefined();
		await owner.client.mutation(oauthRefs.completeAuthorization, {
			allowWrite: false,
			deny: true,
			requestHash: values.request.hash,
			timezone: "America/New_York",
		});
		const deniedUser = await t.run(
			async (ctx) => await ctx.db.get(owner.userId)
		);
		expect(deniedUser?.timezone).toBeUndefined();
		expect(deniedUser?.mcpPreferencesRevision).toBeUndefined();
		const allowed = await pending(t, undefined, "timezone-approved");
		const result = await owner.client.action(approve, {
			allowWrite: false,
			request: allowed.request.secret,
			timezone: "America/New_York",
		});
		const code = new URL(result.redirectUrl).searchParams.get("code");
		if (!code) {
			throw new Error("missing code");
		}
		const snapshot = async () =>
			await t.run(async (ctx) => ({
				codes: await ctx.db.query("mcp_oauth_codes").collect(),
				connections: await ctx.db.query("mcp_connections").collect(),
				requests: await ctx.db.query("mcp_oauth_requests").collect(),
				user: await ctx.db.get(owner.userId),
			}));
		const saved = await snapshot();
		expect(saved.user).toMatchObject({
			mcpPreferencesRevision: 2,
			timezone: "America/New_York",
		});
		expect(saved.connections[0].expiresAt).toBe(
			saved.connections[0].createdAt + CODE_TTL_MS
		);
		vi.mocked(randomBytes).mockClear();
		await expect(
			owner.client.action(approve, {
				allowWrite: false,
				request: allowed.request.secret,
				timezone: "Europe/London",
			})
		).rejects.toThrow("INVALID_AUTHORIZATION_REQUEST");
		await expect(
			owner.client.action(deny, { request: allowed.request.secret })
		).rejects.toThrow("INVALID_AUTHORIZATION_REQUEST");
		expect(randomBytes).not.toHaveBeenCalled();
		expect(await snapshot()).toEqual(saved);
		const tokens = await exchange(t, allowed.client.hash, code);
		expect((await snapshot()).connections[0].expiresAt).toBe(
			saved.connections[0].createdAt + REFRESH_TTL_MS
		);
		expect(await t.mutation(oauthRefs.exchangeToken, tokens.args)).toEqual({
			error: "invalid_grant",
		});
		const replayed = await snapshot();
		expect(replayed.user).toEqual(saved.user);
		expect(replayed.codes).toHaveLength(1);
		expect(await t.mutation(oauthRefs.exchangeToken, tokens.args)).toEqual({
			error: "invalid_grant",
		});
		expect(await snapshot()).toEqual(replayed);
	});
	it("revokes access or refresh families idempotently without disclosing unknown tokens", async () => {
		for (const kind of ["access", "refresh"] as const) {
			const t = createTest();
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			const authorized = await grant(t);
			const tokens = await exchange(t, authorized.client.hash, authorized.code);
			const args = {
				clientHash: authorized.client.hash,
				resource: RESOURCE,
				tokenHash: tokens[kind].hash,
			};
			expect(
				await t.mutation(oauthRefs.revokeToken, {
					...args,
					clientHash: (await credential("wrong")).hash,
				})
			).toBeNull();
			expect(await verify(t, tokens.access.hash)).not.toBeNull();
			expect(await t.mutation(oauthRefs.revokeToken, args)).toBeNull();
			expect(await t.mutation(oauthRefs.revokeToken, args)).toBeNull();
			expect(await verify(t, tokens.access.hash)).toBeNull();
			expect(
				await t.mutation(oauthRefs.revokeToken, {
					...args,
					tokenHash: (await credential("unknown")).hash,
				})
			).toBeNull();
		}
	});
});

describe("OAuth HTTP handlers (local JS runtime, not deployment JWT ingress)", () => {
	it("ignores a host locale hint without carrying it into consent or relaxing request validation", async () => {
		const t = createTest();
		const values = await initial(t);
		const params = new URLSearchParams({
			...values.params,
			ui_locales: "en-US",
		});
		const response = await t.fetch(`/oauth/authorize?${params}`);
		expect(response.status).toBe(302);
		const location = new URL(response.headers.get("Location") ?? "");
		expect(location.origin).toBe("https://web.example");
		const consentRequest = location.searchParams.get("request");
		expect(consentRequest).toBe(values.request);
		expect(consentRequest).not.toContain("ui_locales");
		for (const suffix of [
			"&ui_locales=fr",
			"&userId=forged",
			"&resource=https://evil.example/mcp",
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			const rejected = await t.fetch(`/oauth/authorize?${params}${suffix}`);
			expect(rejected.status).toBe(400);
			expect(rejected.headers.has("Location")).toBe(false);
		}
	});
	it("isolates six anonymous DCR clients from legitimate authorization capacity and storage", async () => {
		const t = createTest();
		const clients: string[] = [];
		for (let index = 0; index < 7; index += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			const response = await t.fetch("/oauth/register", {
				body: JSON.stringify({
					client_name: `Public ${index}`,
					redirect_uris: [REDIRECT],
				}),
				headers: { "Content-Type": "application/json" },
				method: "POST",
			});
			expect(response.status).toBe(201);
			clients.push((await response.json()).client_id);
		}
		const snapshot = async () =>
			await t.run(async (ctx) => ({
				admissions: await ctx.db.query("mcp_oauth_admissions").collect(),
				codes: await ctx.db.query("mcp_oauth_codes").collect(),
				connections: await ctx.db.query("mcp_connections").collect(),
				limits: await ctx.db.query("mcp_oauth_limits").collect(),
				requests: await ctx.db.query("mcp_oauth_requests").collect(),
				tokens: await ctx.db.query("mcp_oauth_tokens").collect(),
			}));
		const before = await snapshot();
		vi.mocked(randomBytes).mockClear();
		const authorizeClient = async (client: string) =>
			await t.fetch(
				`/oauth/authorize?${new URLSearchParams({
					client_id: client,
					code_challenge: await pkceChallenge(VERIFIER),
					code_challenge_method: "S256",
					redirect_uri: REDIRECT,
					resource: RESOURCE,
					response_type: "code",
					state: "state",
				})}`
			);
		for (const client of clients.slice(0, 6)) {
			for (let index = 0; index < 20; index += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
				expect((await authorizeClient(client)).status).toBe(302);
			}
		}
		const legitimate = await authorizeClient(clients[6]);
		expect(legitimate.status).toBe(302);
		expect(new URL(legitimate.headers.get("Location") ?? "").origin).toBe(
			"https://web.example"
		);
		expect(randomBytes).not.toHaveBeenCalled();
		expect(await snapshot()).toEqual(before);
		const owner = await user(t);
		const request = new URL(
			legitimate.headers.get("Location") ?? ""
		).searchParams.get("request");
		if (!request) {
			throw new Error("missing public request");
		}
		const display = await owner.client.action(inspect, { request });
		expect(await limitCount(t, "authenticated-authorization")).toBe(1);
		const approved = await owner.client.action(approve, {
			allowWrite: false,
			request: display.request,
		});
		const code = new URL(approved.redirectUrl).searchParams.get("code");
		if (!code) {
			throw new Error("missing code");
		}
		const response = await postForm(t, "/oauth/token", {
			client_id: clients[6],
			code,
			code_verifier: VERIFIER,
			grant_type: "authorization_code",
			redirect_uri: REDIRECT,
			resource: RESOURCE,
		});
		expect(response.status).toBe(200);
		expect(
			await verify(t, await sha256((await response.json()).access_token))
		).toMatchObject({ scopes: ["spendly:read"], userId: owner.userId });
	});
	it("accepts explicit web application metadata without relaxing public-client registration", async () => {
		const t = createTest();
		const metadata = {
			application_type: "web",
			client_name: "Web connector",
			grant_types: ["authorization_code", "refresh_token"],
			redirect_uris: [REDIRECT],
			response_types: ["code"],
			token_endpoint_auth_method: "none",
		};
		const register = (override: Record<string, unknown> = {}) =>
			t.fetch("/oauth/register", {
				body: JSON.stringify({ ...metadata, ...override }),
				headers: { "Content-Type": "application/json" },
				method: "POST",
			});
		const response = await register();
		expect(response.status).toBe(201);
		expect(await response.json()).toMatchObject({
			application_type: "web",
			redirect_uris: [REDIRECT],
			scope: "spendly:read",
			token_endpoint_auth_method: "none",
		});
		for (const override of [
			{ application_type: "native" },
			{ application_type: "unknown" },
			{ application_type: null },
			{ application_type: 1 },
			{ token_endpoint_auth_method: "client_secret_post" },
			{ redirect_uris: ["http://client.example/cb"] },
			{ scope: "spendly:delete" },
			{ unrecognized_metadata: true },
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			const rejected = await register(override);
			expect(rejected.status).toBe(400);
			expect(await rejected.json()).toMatchObject({
				error:
					"redirect_uris" in override
						? "invalid_redirect_uri"
						: "invalid_client_metadata",
			});
		}
	});
	it("serves discovery, fails closed, and rejects unsupported DCR metadata and oversized bodies", async () => {
		const t = createTest();
		expect(
			await (await t.fetch("/.well-known/oauth-authorization-server")).json()
		).toMatchObject({
			code_challenge_methods_supported: ["S256"],
			issuer: "https://spendly.convex.site",
			token_endpoint_auth_methods_supported: ["none"],
		});
		expect(
			await (await t.fetch("/.well-known/oauth-protected-resource/mcp")).json()
		).toMatchObject({
			authorization_servers: ["https://spendly.convex.site"],
			resource: RESOURCE,
		});
		const metadata = {
			client_name: "Example",
			grant_types: ["authorization_code", "refresh_token"],
			redirect_uris: [REDIRECT],
			response_types: ["code"],
			token_endpoint_auth_method: "none",
		};
		for (const override of [
			{ redirect_uris: ["http://client.example/cb"] },
			{ redirect_uris: ["https://client.example/cb#x"] },
			{ token_endpoint_auth_method: "client_secret_basic" },
			{ grant_types: ["implicit"] },
			{ scope: "spendly:delete" },
			{ client_name: "a".repeat(101) },
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			const response = await t.fetch("/oauth/register", {
				body: JSON.stringify({ ...metadata, ...override }),
				headers: { "Content-Type": "application/json" },
				method: "POST",
			});
			expect(response.status).toBe(400);
		}
		expect(
			(
				await t.fetch("/oauth/register", {
					body: "a".repeat(8193),
					headers: { "Content-Type": "application/json" },
					method: "POST",
				})
			).status
		).toBe(400);
		const minimal = await t.fetch("/oauth/register", {
			body: JSON.stringify({ redirect_uris: [REDIRECT] }),
			headers: { "Content-Type": "application/json" },
			method: "POST",
		});
		expect(minimal.status).toBe(201);
		expect(await minimal.json()).toMatchObject({
			client_name: "MCP client",
			grant_types: ["authorization_code", "refresh_token"],
			token_endpoint_auth_method: "none",
		});
		vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", "http://invalid.example/mcp");
		expect(
			(await t.fetch("/.well-known/oauth-authorization-server")).status
		).toBe(503);
	});
	it("runs DCR → authorization → consent → token → refresh → revoke against real mutations", async () => {
		const t = createTest();
		const owner = await user(t);
		const registration = await t.fetch("/oauth/register", {
			body: JSON.stringify({
				client_name: "HTTP agent",
				grant_types: ["authorization_code", "refresh_token"],
				redirect_uris: [REDIRECT],
				response_types: ["code"],
				token_endpoint_auth_method: "none",
			}),
			headers: { "Content-Type": "application/json" },
			method: "POST",
		});
		expect(registration.status).toBe(201);
		const { client_id: registeredClientId } = await registration.json();
		const params = new URLSearchParams({
			client_id: registeredClientId,
			code_challenge: await pkceChallenge(VERIFIER),
			code_challenge_method: "S256",
			redirect_uri: REDIRECT,
			resource: RESOURCE,
			response_type: "code",
			state: "validated",
		});
		const authorization = await t.fetch(`/oauth/authorize?${params}`);
		expect(authorization.status).toBe(302);
		const location = new URL(authorization.headers.get("Location") ?? "");
		expect(location.origin).toBe("https://web.example");
		const request = location.searchParams.get("request");
		if (!request) {
			throw new Error("missing request");
		}
		expect(JSON.parse(request)).toMatchObject({
			client_id: registeredClientId,
			state: "validated",
		});
		const display = await owner.client.action(inspect, { request });
		expect(display.request).toMatch(SECRET_PATTERN);
		expect(display.request).not.toBe(request);
		const consent = await owner.client.action(approve, {
			allowWrite: false,
			request: display.request,
		});
		const code = new URL(consent.redirectUrl).searchParams.get("code");
		if (!code) {
			throw new Error("missing code");
		}
		const wrongPkce = await postForm(t, "/oauth/token", {
			client_id: registeredClientId,
			code,
			code_verifier: "b".repeat(43),
			grant_type: "authorization_code",
			redirect_uri: REDIRECT,
			resource: RESOURCE,
		});
		expect(wrongPkce.status).toBe(400);
		expect(await wrongPkce.json()).toEqual({ error: "invalid_grant" });
		const response = await postForm(t, "/oauth/token", {
			client_id: registeredClientId,
			code,
			code_verifier: VERIFIER,
			grant_type: "authorization_code",
			redirect_uri: REDIRECT,
			resource: RESOURCE,
		});
		expect(response.status).toBe(200);
		const issued = await response.json();
		expect(issued).toMatchObject({
			expires_in: 600,
			scope: "spendly:read",
			token_type: "Bearer",
		});
		expect(await verify(t, await sha256(issued.access_token))).toMatchObject({
			userId: owner.userId,
		});
		const rotated = await postForm(t, "/oauth/token", {
			client_id: registeredClientId,
			grant_type: "refresh_token",
			refresh_token: issued.refresh_token,
			resource: RESOURCE,
		});
		expect(rotated.status).toBe(200);
		const fresh = await rotated.json();
		expect(fresh.refresh_token).not.toBe(issued.refresh_token);
		expect(
			(
				await postForm(t, "/oauth/revoke", {
					client_id: registeredClientId,
					resource: RESOURCE,
					token: fresh.access_token,
				})
			).status
		).toBe(200);
		expect(await verify(t, await sha256(fresh.access_token))).toBeNull();
	});
	it("commits refresh-family revocation during replay preflight without minting or charging valid-token quota", async () => {
		const t = createTest();
		const authorized = await grant(t);
		const tokens = await exchange(t, authorized.client.hash, authorized.code);
		const args = {
			client_id: authorized.client.secret,
			grant_type: "refresh_token",
			refresh_token: tokens.refresh.secret,
			resource: RESOURCE,
		};
		const rotated = await postForm(t, "/oauth/token", args);
		expect(rotated.status).toBe(200);
		const fresh = await rotated.json();
		vi.mocked(randomBytes).mockClear();
		const replay = await postForm(t, "/oauth/token", args);
		expect(replay.status).toBe(400);
		expect(await replay.json()).toEqual({ error: "invalid_grant" });
		expect(randomBytes).not.toHaveBeenCalled();
		expect(await verify(t, await sha256(fresh.access_token))).toBeNull();
		expect(await limitCount(t, "token")).toBe(2);
	});
	it("rejects plain PKCE, duplicate params and Clerk JWT-shaped credentials; JS mock reaches handler with Authorization", async () => {
		const t = createTest();
		const { client } = await pending(t);
		const params = new URLSearchParams({
			client_id: client.secret,
			code_challenge: VERIFIER,
			code_challenge_method: "plain",
			redirect_uri: REDIRECT,
			resource: RESOURCE,
			response_type: "code",
			state: "x",
		});
		expect((await t.fetch(`/oauth/authorize?${params}`)).status).toBe(400);
		expect(
			(await t.fetch(`/oauth/authorize?${params}&client_id=${client.secret}`))
				.status
		).toBe(400);
		expect(
			(
				await postForm(t, "/oauth/token", {
					client_id: client.secret,
					grant_type: "refresh_token",
					refresh_token: "eyJhbGciOiJSUzI1NiJ9.payload.signature",
					resource: RESOURCE,
				})
			).status
		).toBe(400);
		const response = await t.fetch("/oauth/token", {
			body: "grant_type=refresh_token",
			headers: {
				Authorization: "Bearer opaque-not-a-jwt",
				"Content-Type": "application/x-www-form-urlencoded",
			},
			method: "POST",
		});
		// This proves local handler behavior only: convex-test does not perform the
		// production Authorization header pre-verification in Convex's ingress.
		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ error: "invalid_request" });
	});
	it("rejects unsafe anonymous authorization parameters before redirecting, without durable effects or entropy", async () => {
		const t = createTest();
		const values = await initial(t);
		const before = await t.run(
			async (ctx) => await ctx.db.query("mcp_oauth_limits").collect()
		);
		vi.mocked(randomBytes).mockClear();
		for (const override of [
			{ redirect_uri: "https://evil.example/callback" },
			{ redirect_uri: "https://client.example/callback#fragment" },
			{ redirect_uri: "http://client.example/callback" },
			{ resource: "https://evil.example/mcp" },
			{ scope: "spendly:read spendly:delete" },
			{ scope: "spendly:write" },
			{ code_challenge: "short" },
			{ code_challenge_method: "plain" },
			{ state: "x".repeat(1025) },
			{ state: "\u202eevil" },
			{ userId: "forged" },
			{ access_token: "clerk-session-token" },
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			const response = await t.fetch(
				`/oauth/authorize?${new URLSearchParams(Object.entries({ ...values.params, ...override }))}`
			);
			expect(response.status).toBe(400);
			expect(response.headers.has("Location")).toBe(false);
		}
		const params = new URLSearchParams(values.params);
		for (const query of [
			`${params}&state=duplicate`,
			`${params}&extra=${"x".repeat(8193)}`,
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			expect((await t.fetch(`/oauth/authorize?${query}`)).status).toBe(400);
		}
		expect(
			(
				await t.fetch(`/oauth/authorize?${params}`, {
					headers: { Authorization: "Bearer public-session-token" },
				})
			).status
		).toBe(400);
		expect(randomBytes).not.toHaveBeenCalled();
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("mcp_oauth_limits").collect()
			)
		).toEqual(before);
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("mcp_oauth_requests").collect()
			)
		).toEqual([]);
	});
	it("passes a custom-header bearer envelope to hash-only verification in the local JS runtime", async () => {
		const t = createTest();
		const authorized = await grant(t);
		const issued = await exchange(t, authorized.client.hash, authorized.code);
		const response = await t.fetch("/credential-probe", {
			headers: { "X-Spendly-Mcp-Token": issued.access.secret },
			method: "POST",
		});
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			scopes: ["spendly:read"],
			userId: authorized.userId,
		});
		expect(
			(
				await t.fetch("/credential-probe", {
					headers: {
						"X-Spendly-Mcp-Token": "eyJhbGciOiJSUzI1NiJ9.payload.signature",
					},
					method: "POST",
				})
			).status
		).toBe(401);
		vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", "http://invalid.example/mcp");
		expect(await verify(t, issued.access.hash)).toBeNull();
	});
	it("returns 429 for an authenticated rate limit, not a reauthorization 401", async () => {
		const t = createTest();
		const authorized = await grant(t);
		const tokens = await exchange(t, authorized.client.hash, authorized.code);
		await t.run(async (ctx) => {
			const connection = await ctx.db.query("mcp_connections").first();
			if (!connection) {
				throw new Error("missing connection");
			}
			await ctx.db.patch(connection._id, { rateCount: REQUESTS_PER_MINUTE });
		});
		const response = await t.fetch("/credential-probe", {
			headers: { "X-Spendly-Mcp-Token": tokens.access.secret },
			method: "POST",
		});
		expect(response.status).toBe(429);
		expect(await response.json()).toEqual({
			rateLimited: true,
			retryAfterSeconds: 60,
		});
		expect(response.headers.has("WWW-Authenticate")).toBe(false);
	});
	it("rejects unknown/invalid and capped requests before calling Node entropy, regardless of forwarded IP", async () => {
		const t = createTest();
		const authorized = await grant(t);
		const tokens = await exchange(t, authorized.client.hash, authorized.code);
		const id = await clientId(t, authorized.client.hash);
		await setLimit(t, "registration", 30);
		await setLimit(
			t,
			`authorization-user:${authorized.userId}`,
			AUTHORIZATIONS_PER_USER
		);
		await setLimit(t, "authenticated-authorization", REQUESTS_PER_MINUTE);
		await setLimit(t, `token:${id}`, 60);
		vi.mocked(randomBytes).mockClear();
		for (const ip of ["127.0.0.1", "203.0.113.8"]) {
			// biome-ignore lint/performance/noAwaitInLoops: Each request sees the same exhausted registration quota.
			const response = await t.fetch("/oauth/register", {
				body: JSON.stringify({ redirect_uris: [REDIRECT] }),
				headers: {
					"Content-Type": "application/json",
					"X-Forwarded-For": ip,
				},
				method: "POST",
			});
			expect(response.status).toBe(503);
		}
		const params = new URLSearchParams({
			client_id: authorized.client.secret,
			code_challenge: await pkceChallenge(VERIFIER),
			code_challenge_method: "S256",
			redirect_uri: REDIRECT,
			resource: RESOURCE,
			response_type: "code",
			state: "state",
		});
		// Anonymous login redirects remain available even with authenticated caps.
		expect((await t.fetch(`/oauth/authorize?${params}`)).status).toBe(302);
		params.set("client_id", (await credential("unknown-client")).secret);
		expect((await t.fetch(`/oauth/authorize?${params}`)).status).toBe(400);
		const args = {
			client_id: authorized.client.secret,
			grant_type: "refresh_token",
			refresh_token: tokens.refresh.secret,
			resource: RESOURCE,
		};
		expect((await postForm(t, "/oauth/token", args)).status).toBe(503);
		expect(
			(
				await postForm(t, "/oauth/token", {
					...args,
					refresh_token: (await credential("unknown-refresh")).secret,
				})
			).status
		).toBe(400);
		expect(
			(
				await postForm(t, "/oauth/token", {
					...args,
					client_id: (await credential("unknown-client")).secret,
				})
			).status
		).toBe(400);
		expect(randomBytes).not.toHaveBeenCalled();
	});
	it("cancels a stalled OAuth body within ten seconds without minting or dispatching", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		const t = createTest();
		const cancel = vi.fn();
		const body = new ReadableStream<Uint8Array>({
			cancel,
			start(controller) {
				controller.enqueue(new TextEncoder().encode('{"redirect_uris":'));
			},
		});
		const responsePromise = t.fetch("/oauth/register", {
			...STREAM_INIT,
			body,
			headers: { "Content-Type": "application/json" },
		});
		await vi.advanceTimersByTimeAsync(0);
		await vi.advanceTimersByTimeAsync(10_000);
		const response = await responsePromise;
		expect(response.status).toBe(504);
		expect(await response.json()).toEqual({
			code: "OUTCOME_UNKNOWN",
			error: "temporarily_unavailable",
		});
		expect(cancel).toHaveBeenCalledTimes(1);
		expect(body.locked).toBe(false);
		expect(randomBytes).not.toHaveBeenCalled();
		expect(await limitCount(t, "registration")).toBe(0);
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("mcp_oauth_clients").collect()
			)
		).toEqual([]);
		expect(vi.getTimerCount()).toBe(0);
	});
	it("cancels a pending body on client abort and never dispatches after cancellation", async () => {
		const t = createTest();
		const controller = new AbortController();
		const cancel = vi.fn();
		const body = new ReadableStream<Uint8Array>({ cancel });
		const responsePromise = t.fetch("/oauth/token", {
			...STREAM_INIT,
			body,
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			signal: controller.signal,
		});
		// Allow the route to acquire the stream reader before aborting the client.
		await vi.waitFor(() => expect(body.locked).toBe(true));
		controller.abort();
		const response = await responsePromise;
		expect(response.status).toBe(504);
		expect(await response.json()).toEqual({
			code: "OUTCOME_UNKNOWN",
			error: "temporarily_unavailable",
		});
		expect(cancel).toHaveBeenCalledTimes(1);
		expect(body.locked).toBe(false);
		expect(randomBytes).not.toHaveBeenCalled();
		expect(
			await t.run(
				async (ctx) => await ctx.db.query("mcp_oauth_limits").collect()
			)
		).toEqual([]);
	});
	it.each(["timeout", "client abort"])(
		"does not dispatch a final write after %s during entropy generation",
		async (cause) => {
			vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
			const minted = await credential("late-client");
			let release: () => void = () => undefined;
			let notifyStarted: () => void = () => undefined;
			const blocked = new Promise<void>((resolve) => {
				release = resolve;
			});
			const started = new Promise<void>((resolve) => {
				notifyStarted = resolve;
			});
			const t = createTest({
				"./mcp/crypto.ts": async () => ({
					mintCredentials: internalActionGeneric({
						args: { count: v.number() },
						handler: async () => {
							notifyStarted();
							await blocked;
							return [minted];
						},
					}),
				}),
			});
			const controller = new AbortController();
			const responsePromise = t.fetch("/oauth/register", {
				body: JSON.stringify({ redirect_uris: [REDIRECT] }),
				headers: { "Content-Type": "application/json" },
				method: "POST",
				signal: controller.signal,
			});
			await started;
			if (cause === "timeout") {
				await vi.advanceTimersByTimeAsync(10_000);
			} else {
				controller.abort();
			}
			const response = await responsePromise;
			expect(response.status).toBe(504);
			expect(await response.json()).toEqual({
				code: "OUTCOME_UNKNOWN",
				error: "temporarily_unavailable",
			});
			release();
			await vi.advanceTimersByTimeAsync(0);
			expect(await limitCount(t, "registration")).toBe(1);
			expect(
				await t.run(
					async (ctx) => await ctx.db.query("mcp_oauth_clients").collect()
				)
			).toEqual([]);
			expect(vi.getTimerCount()).toBe(0);
		}
	);
	it("classifies unknown reader failures opaquely without returning raw errors or secrets", async () => {
		const t = createTest();
		const body = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.error(new Error("raw-reader-failure secret-credential"));
			},
		});
		const response = await t.fetch("/oauth/register", {
			...STREAM_INIT,
			body,
			headers: { "Content-Type": "application/json" },
		});
		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({
			code: "OUTCOME_UNKNOWN",
			error: "temporarily_unavailable",
		});
		expect(randomBytes).not.toHaveBeenCalled();
	});
	it("enforces registration limits without unbounded scans", async () => {
		const t = createTest();
		for (let index = 0; index < 30; index += 1) {
			expect(
				// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
				await t.mutation(oauthRefs.registerClient, {
					clientHash: (await credential(`client-${index}`)).hash,
					name: "Example",
					redirectUris: [REDIRECT],
				})
			).toEqual({ ok: true });
		}
		expect(
			await t.mutation(oauthRefs.registerClient, {
				clientHash: (await credential("limited")).hash,
				name: "Example",
				redirectUris: [REDIRECT],
			})
		).toEqual({ error: "temporarily_unavailable" });
	});
});
