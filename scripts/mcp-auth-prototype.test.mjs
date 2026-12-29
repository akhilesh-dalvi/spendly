import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createPrototypeFacade } from "./mcp-auth-prototype.mjs";

const ISSUER = "https://clerk.prototype.invalid";
const RESOURCE = "https://spendly.prototype.invalid/mcp";
const NOW = 2_000_000_000;

const identity = (overrides = {}) => ({
	active: true,
	expiresAt: NOW + 60,
	issuer: ISSUER,
	resource: RESOURCE,
	scopes: ["spendly:read"],
	subject: "clerk_user_a",
	tokenType: "oauth",
	...overrides,
});

const fixture = (verified = identity(), options = {}) => {
	const verifiedTokens = [];
	const resolvedSubjects = [];
	const backendCalls = [];
	const users = new Map([
		["clerk_user_a", { id: "user_a" }],
		["clerk_user_b", { id: "user_b" }],
	]);
	const facade = createPrototypeFacade({
		issuer: ISSUER,
		now: () => NOW,
		readContext: (user) => {
			backendCalls.push(user.id);
			return Promise.resolve({ fixtureOwner: user.id });
		},
		resolveUser: (subject) => {
			resolvedSubjects.push(subject);
			return Promise.resolve(users.get(subject));
		},
		resource: RESOURCE,
		verifyAccessToken: (token) => {
			verifiedTokens.push(token);
			return Promise.resolve(verified);
		},
		...options,
	});
	return { backendCalls, facade, resolvedSubjects, verifiedTokens };
};

const request = (
	input = { operation: "context.read" },
	token = "fixture-token"
) =>
	new Request(RESOURCE, {
		body: JSON.stringify(input),
		headers: token ? { Authorization: `Bearer ${token}` } : {},
		method: "POST",
	});

// Synthetic verifier fixtures exercise policy only; they do not prove that
// Clerk has issued or cryptographically verified any real access token.
test("an opaque bearer goes only to the trusted verifier, not the domain callback", async () => {
	const harness = fixture();
	const result = await harness.facade(request());
	assert.equal(result.status, 200);
	assert.deepEqual(await result.json(), { fixtureOwner: "user_a" });
	assert.deepEqual(harness.verifiedTokens, ["fixture-token"]);
	assert.deepEqual(harness.resolvedSubjects, ["clerk_user_a"]);
	assert.deepEqual(harness.backendCalls, ["user_a"]);
});

test("a different verified subject reads only its own fixture context", async () => {
	const harness = fixture(identity({ subject: "clerk_user_b" }));
	const result = await harness.facade(request());
	assert.equal(result.status, 200);
	assert.deepEqual(await result.json(), { fixtureOwner: "user_b" });
	assert.deepEqual(harness.backendCalls, ["user_b"]);
});

test("missing credentials never invoke verification or backend callbacks", async () => {
	const harness = fixture();
	const result = await harness.facade(request(undefined, null));
	assert.equal(result.status, 401);
	assert.ok(
		result.headers.get("WWW-Authenticate").includes("resource_metadata")
	);
	assert.deepEqual(harness.verifiedTokens, []);
	assert.deepEqual(harness.backendCalls, []);
});

for (const [description, overrides] of [
	["an ID token", { tokenType: "id_token" }],
	["a session token", { tokenType: "session_token" }],
	["a revoked token", { active: false }],
	["an expired token", { expiresAt: NOW - 1 }],
	["a token at its expiry boundary", { expiresAt: NOW }],
	["a token with no expiry", { expiresAt: undefined }],
	["another issuer", { issuer: "https://other.prototype.invalid" }],
	["another resource", { resource: "https://other.prototype.invalid/mcp" }],
	["the CLI audience", { resource: "spendly-cli" }],
	["a missing subject", { subject: "" }],
	["missing grants", { scopes: undefined }],
	["malformed grants", { scopes: [null] }],
]) {
	test(`rejects ${description} before resolving a user`, async () => {
		const harness = fixture(identity(overrides));
		const result = await harness.facade(request());
		assert.equal(result.status, 401);
		assert.deepEqual(harness.resolvedSubjects, []);
		assert.deepEqual(harness.backendCalls, []);
	});
}

test("a verifier rejection does not fall back to decoding bearer claims", async () => {
	const harness = fixture(null);
	const result = await harness.facade(
		request(undefined, "unverified.jwt.claims")
	);
	assert.equal(result.status, 401);
	assert.deepEqual(harness.backendCalls, []);
});

test("verification outages fail closed without leaking provider errors or tokens", async () => {
	const harness = fixture(undefined, {
		verifyAccessToken: () =>
			Promise.reject(new Error("secret fixture-token provider failure")),
	});
	const result = await harness.facade(request());
	assert.equal(result.status, 503);
	assert.deepEqual(await result.json(), {
		code: "AUTH_VERIFICATION_UNAVAILABLE",
	});
	assert.deepEqual(harness.backendCalls, []);
});

test("openid/profile and write-only grants do not imply Spendly read access", async () => {
	for (const scopes of [["openid", "profile"], ["spendly:write"], []]) {
		const harness = fixture(identity({ scopes }));
		// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
		const result = await harness.facade(request());
		assert.equal(result.status, 403);
		assert.deepEqual(harness.backendCalls, []);
	}
});

test("neither read-only nor broad write grants enable prototype writes or arbitrary RPC", async () => {
	for (const scopes of [["spendly:read"], ["spendly:read", "spendly:write"]]) {
		for (const operation of [
			"cycle.rename",
			"expense.delete",
			"users:update",
		]) {
			const harness = fixture(identity({ scopes }));
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			const result = await harness.facade(request({ operation }));
			assert.equal(result.status, 403);
			assert.deepEqual(harness.backendCalls, []);
		}
	}
});

test("the write-permission dry run requires explicit write scope before any backend call", async () => {
	const harness = fixture();
	const result = await harness.facade(
		request({ operation: "write.permission_check" })
	);
	assert.equal(result.status, 403);
	assert.deepEqual(harness.resolvedSubjects, []);
	assert.deepEqual(harness.backendCalls, []);
});

test("a broad write grant passes the dry run without performing a write", async () => {
	const harness = fixture(
		identity({ scopes: ["spendly:read", "spendly:write"] })
	);
	const result = await harness.facade(
		request({ operation: "write.permission_check" })
	);
	assert.equal(result.status, 200);
	assert.deepEqual(await result.json(), { writePermissionVerified: true });
	assert.deepEqual(harness.resolvedSubjects, ["clerk_user_a"]);
	assert.deepEqual(harness.backendCalls, []);
});

test("caller-supplied identity, permissions and backend names are not accepted", async () => {
	for (const extra of [
		{ userId: "user_b" },
		{ subject: "clerk_user_b" },
		{ scopes: ["spendly:write"] },
		{ backendFunction: "users:update" },
	]) {
		const harness = fixture();
		// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
		const result = await harness.facade(
			request({ operation: "context.read", ...extra })
		);
		assert.equal(result.status, 400);
		assert.deepEqual(harness.resolvedSubjects, []);
		assert.deepEqual(harness.backendCalls, []);
	}
});

test("an authenticated user without Spendly setup is not provisioned implicitly", async () => {
	const harness = fixture(identity({ subject: "clerk_user_missing" }));
	const result = await harness.facade(request());
	assert.equal(result.status, 409);
	assert.deepEqual(await result.json(), { code: "ACCOUNT_SETUP_REQUIRED" });
	assert.deepEqual(harness.backendCalls, []);
});

test("revocation is checked again on the next call, not cached as a session permission", async () => {
	let active = true;
	const harness = fixture(undefined, {
		verifyAccessToken: () => Promise.resolve(identity({ active })),
	});
	assert.equal((await harness.facade(request())).status, 200);
	active = false;
	assert.equal((await harness.facade(request())).status, 401);
	assert.deepEqual(harness.backendCalls, ["user_a"]);
});

test("current Convex auth config does not add an MCP resource audience", async () => {
	// Bundle the real auth config and its local imports without invoking Convex
	// CLI. Execute the result in isolation with synthetic, non-secret env.
	const backend = new URL("../packages/backend/", import.meta.url);
	const require = createRequire(new URL("package.json", backend));
	const { build } = require(
		require.resolve("esbuild", { paths: [require.resolve("convex")] })
	);
	const { outputFiles } = await build({
		absWorkingDir: fileURLToPath(backend),
		bundle: true,
		entryPoints: ["convex/auth.config.ts"],
		format: "esm",
		platform: "node",
		write: false,
	});
	const configUrl = `data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`;
	const code = `const { default: config } = await import(${JSON.stringify(configUrl)}); process.stdout.write(JSON.stringify(config.providers));`;
	const result = spawnSync(
		process.execPath,
		["--input-type=module", "-e", code],
		{
			encoding: "utf8",
			env: {
				CLERK_CLI_OAUTH_CLIENT_ID: "spendly-cli",
				CLERK_JWT_ISSUER_DOMAIN: ISSUER,
				PATH: process.env.PATH,
				SPENDLY_MCP_RESOURCE_URL: RESOURCE,
				SPENDLY_WEB_URL: "https://web.prototype.invalid",
			},
			timeout: 5000,
		}
	);
	assert.equal(result.status, 0, result.stderr);
	const providers = JSON.parse(result.stdout);
	assert.deepEqual(
		providers.map((provider) => provider.applicationID),
		["convex", "spendly-cli"]
	);
	assert.equal(providers[0].type, "customJwt");
	assert.ok(providers.every((provider) => provider.applicationID !== RESOURCE));
});
