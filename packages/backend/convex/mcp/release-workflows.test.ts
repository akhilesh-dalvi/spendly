import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { makeFunctionReference } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import { READ_SCOPE, WRITE_SCOPE } from "./config";
import { pkceChallenge } from "./oauth";
import { receiptSchema } from "./server";

// Labels exercise identical synthetic workflows, NOT ChatGPT/Claude clients.
// convex-test bypasses deployed JWT ingress; identities here are injected.
const HOST_LABELS = ["ChatGPT-shaped", "Claude-shaped"] as const;
const PROTOCOLS = [
	"2024-11-05",
	"2025-03-26",
	"2025-06-18",
	"2025-11-25",
	"2026-07-28",
] as const;
const FEATURES = [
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
	"HIGH_IMPACT",
	"REPORTS",
	"PREFERENCES_WRITES",
] as const;
// convex-test's relative fetch requests use this synthetic origin.
const RESOURCE = "https://some.convex.site/mcp";
const WEB = "https://spendly.test";
const ISSUER = "https://clerk.test";
const CALLBACK = "https://synthetic-host.test/callback";
const VERIFIER = "v".repeat(43);
const inspect = makeFunctionReference<
	"action",
	{ request: string },
	{ request: string; requestedScopes: string[] }
>("mcp/oauth:getAuthorizationRequest");
const approve = makeFunctionReference<
	"action",
	{ request: string; allowWrite: boolean },
	{ redirectUrl: string }
>("mcp/oauth:approveAuthorization");
const deny = makeFunctionReference<
	"action",
	{ request: string },
	{ redirectUrl: string }
>("mcp/oauth:denyAuthorization");
const connections = makeFunctionReference<
	"query",
	Record<string, never>,
	{ id: Id<"mcp_connections">; scopes: string[] }[]
>("mcp/connections:list");
const revoke = makeFunctionReference<
	"mutation",
	{ connectionId: Id<"mcp_connections"> },
	null
>("mcp/connections:revoke");
const published = makeFunctionReference<
	"query",
	Record<string, never>,
	{ endpoint: string } | null
>("mcp/publishedConfig:get");
const tokenSchema = z.object({
	access_token: z.string(),
	expires_in: z.number(),
	refresh_token: z.string(),
	resource: z.literal(RESOURCE),
	scope: z.string(),
});

const fixture = (label: string) => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", WEB);
	vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", ISSUER);
	for (const feature of FEATURES) {
		vi.stubEnv(`SPENDLY_MCP_${feature}_ENABLED`, "false");
	}
	const t = convexTest(schema, modules);
	const web = t.withIdentity({ azp: WEB, issuer: ISSUER, subject: label });
	const createUser = async () =>
		await t.run(
			async (ctx) =>
				await ctx.db.insert("users", {
					clerkId: label,
					createdAt: Date.now(),
					email: "synthetic@example.test",
				})
		);
	const form = async (path: string, fields: Record<string, string>) =>
		await t.fetch(path, {
			body: new URLSearchParams(fields).toString(),
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			method: "POST",
		});
	const authorization = async (write = false) => {
		const registration = await t.fetch("/oauth/register", {
			body: JSON.stringify({ client_name: label, redirect_uris: [CALLBACK] }),
			headers: { "Content-Type": "application/json" },
			method: "POST",
		});
		const { client_id: clientId } = z
			.object({ client_id: z.string() })
			.parse(await registration.json());
		const request = JSON.stringify({
			client_id: clientId,
			code_challenge: await pkceChallenge(VERIFIER),
			code_challenge_method: "S256",
			redirect_uri: CALLBACK,
			resource: RESOURCE,
			response_type: "code",
			state: "synthetic-state",
			...(write ? { scope: `${READ_SCOPE} ${WRITE_SCOPE}` } : {}),
		});
		const redirect = await t.fetch(
			`/oauth/authorize?${new URLSearchParams(JSON.parse(request)).toString()}`
		);
		const location = redirect.headers.get("Location");
		if (!location) {
			throw new Error("Missing synthetic authorization redirect");
		}
		const target = new URL(location);
		if (target.origin !== WEB || target.pathname !== "/mcp/authorize") {
			throw new Error("Unexpected synthetic authorization redirect");
		}
		return { clientId, request: target.searchParams.get("request") ?? "" };
	};
	const grant = async (write = false) => {
		const pending = await authorization(write);
		const display = await web.action(inspect, { request: pending.request });
		const consent = await web.action(approve, {
			allowWrite: write,
			request: display.request,
		});
		const code = new URL(consent.redirectUrl).searchParams.get("code");
		if (!code) {
			throw new Error("Missing synthetic OAuth code");
		}
		const response = await form("/oauth/token", {
			client_id: pending.clientId,
			code,
			code_verifier: VERIFIER,
			grant_type: "authorization_code",
			redirect_uri: CALLBACK,
			resource: RESOURCE,
		});
		if (response.status !== 200) {
			throw new Error("Synthetic token exchange failed");
		}
		return { ...tokenSchema.parse(await response.json()), ...pending };
	};
	const connect = async (access: string, protocol = "2025-11-25") => {
		const client = new Client(
			{ name: label, version: "synthetic-release-fixture-1" },
			{
				supportedProtocolVersions: [protocol],
				versionNegotiation: {
					mode: protocol === "2026-07-28" ? { pin: protocol } : "legacy",
				},
			}
		);
		await client.connect(
			new StreamableHTTPClientTransport(new URL(RESOURCE), {
				fetch: async (input, init) => {
					const url = new URL(input);
					return await t.fetch(`${url.pathname}${url.search}`, init);
				},
				requestInit: { headers: { Authorization: `Bearer ${access}` } },
			})
		);
		return client;
	};
	const call = async (access: string, name: string) =>
		await t.fetch("/mcp", {
			body: JSON.stringify({
				id: 1,
				jsonrpc: "2.0",
				method: "tools/call",
				params: { arguments: {}, name },
			}),
			headers: {
				Accept: "application/json, text/event-stream",
				Authorization: `Bearer ${access}`,
				"Content-Type": "application/json",
				"MCP-Protocol-Version": "2025-11-25",
			},
			method: "POST",
		});
	return { authorization, call, connect, createUser, form, grant, t, web };
};

afterEach(() => vi.unstubAllEnvs());

for (const label of HOST_LABELS) {
	describe(`${label}: local release workflow, not host compatibility`, () => {
		it("rejects a missing Spendly user without provisioning or granting access", async () => {
			const { t, web, authorization } = fixture(label);
			const pending = await authorization();
			await expect(
				web.action(inspect, { request: pending.request })
			).rejects.toThrow("USER_NOT_FOUND");
			expect(
				await t.run(async (ctx) => ({
					connections: await ctx.db.query("mcp_connections").collect(),
					requests: await ctx.db.query("mcp_oauth_requests").collect(),
					users: await ctx.db.query("users").collect(),
				}))
			).toEqual({ connections: [], requests: [], users: [] });
			// The web consent error surface supplies setup guidance; see connecting.md.
		});

		it("returns web setup guidance for an existing user without creating setup", async () => {
			const { t, createUser, grant, connect } = fixture(label);
			await createUser();
			const credential = await grant();
			expect(credential.scope).toBe(READ_SCOPE);
			expect(credential.expires_in).toBe(600);
			const client = await connect(credential.access_token);
			try {
				const result = await client.callTool({
					arguments: {},
					name: "spendly_context",
				});
				expect(result.isError).not.toBe(true);
				expect(result.structuredContent).toMatchObject({
					effectiveDate: null,
					permissions: { createAndEdit: false, highImpact: false, read: true },
					setup: {
						accountStatus: "pending",
						hasCycles: false,
						webSetupUrl: `${WEB}/onboarding`,
					},
					timezone: null,
				});
				expect(
					await t.run(async (ctx) => ({
						accounts: await ctx.db.query("accounts").collect(),
						cycles: await ctx.db.query("expense_cycles").collect(),
						operations: await ctx.db.query("mcp_operations").collect(),
						users: (await ctx.db.query("users").collect()).length,
					}))
				).toEqual({ accounts: [], cycles: [], operations: [], users: 1 });
			} finally {
				await client.close();
			}
		});

		it("preserves read access on denied upgrade, reconnects, recovers SAME-ID and revokes", async () => {
			const { t, web, createUser, grant, authorization, connect, call } =
				fixture(label);
			const userId = await createUser();
			const read = await grant();
			const challenge = await call(
				read.access_token,
				"spendly_prepare_timezone"
			);
			expect(challenge.status).toBe(403);
			expect(challenge.headers.get("WWW-Authenticate")).toContain(
				`${READ_SCOPE} ${WRITE_SCOPE}`
			);
			const pending = await authorization(true);
			const display = await web.action(inspect, { request: pending.request });
			expect(display.requestedScopes).toEqual([READ_SCOPE, WRITE_SCOPE]);
			const denied = await web.action(deny, { request: display.request });
			expect(new URL(denied.redirectUrl).searchParams.get("error")).toBe(
				"access_denied"
			);
			expect((await call(read.access_token, "spendly_context")).status).toBe(
				200
			);
			const write = await grant(true);
			expect(write.scope).toBe(`${READ_SCOPE} ${WRITE_SCOPE}`);
			expect(
				(await call(read.access_token, "spendly_prepare_timezone")).status
			).toBe(403);
			expect(
				(
					await call(
						write.access_token,
						"spendly_prepare_high_impact_operation"
					)
				).status
			).toBe(403);
			const client = await connect(write.access_token);
			let operationId: string;
			try {
				const prepared = await client.callTool({
					arguments: { expectedRevision: 1, timezone: "UTC" },
					name: "spendly_prepare_timezone",
				});
				operationId = receiptSchema.parse(
					prepared.structuredContent
				).operationId;
				// Deliberately discard the successful reply, simulating response loss.
				await client.callTool({
					arguments: { operationIds: [operationId] },
					name: "spendly_commit_operations",
				});
			} finally {
				await client.close();
			}
			const reconnected = await connect(write.access_token);
			try {
				const recovered = await reconnected.callTool({
					arguments: { operationId },
					name: "spendly_operation_status",
				});
				expect(recovered.structuredContent).toMatchObject({
					operationId,
					revision: 2,
					state: "committed",
				});
				const replayed = await reconnected.callTool({
					arguments: { operationIds: [operationId] },
					name: "spendly_commit_operations",
				});
				expect(replayed.structuredContent).toMatchObject({
					results: [recovered.structuredContent],
				});
				const grants = await web.query(connections, {});
				const ordinary = grants.find((connection) =>
					connection.scopes.includes(WRITE_SCOPE)
				);
				if (!ordinary) {
					throw new Error("Missing synthetic ordinary-write connection");
				}
				await web.mutation(revoke, { connectionId: ordinary.id });
				expect((await call(write.access_token, "spendly_context")).status).toBe(
					401
				);
				expect((await call(read.access_token, "spendly_context")).status).toBe(
					200
				);
				expect(
					await t.run(async (ctx) => await ctx.db.get(userId))
				).toMatchObject({ mcpPreferencesRevision: 2, timezone: "UTC" });
				expect(
					await t.run(
						async (ctx) => await ctx.db.query("mcp_operations").collect()
					)
				).toHaveLength(1);
			} finally {
				await reconnected.close();
			}
		});

		it("refreshes flag-dependent metadata and the bounded 57-tool catalog without upgrading grants", async () => {
			const { t, createUser, grant, connect, call } = fixture(label);
			await createUser();
			const read = await grant();
			const client = await connect(read.access_token);
			try {
				expect(await t.query(published, {})).toEqual({ endpoint: RESOURCE });
				expect((await client.listTools()).tools).toHaveLength(4);
				for (const feature of FEATURES) {
					vi.stubEnv(`SPENDLY_MCP_${feature}_ENABLED`, "true");
				}
				const { tools } = await client.listTools();
				expect(tools).toHaveLength(57);
				for (const tool of tools) {
					expect(typeof tool.title).toBe("string");
					expect(tool.title?.trim().length).toBeGreaterThan(0);
					expect(
						typeof tool.annotations?.readOnlyHint === "boolean" ||
							typeof tool.annotations?.destructiveHint === "boolean"
					).toBe(true);
				}
				expect(new Set(tools.map((tool) => tool.name)).size).toBe(57);
				expect(tools.map((tool) => tool.name)).toContain(
					"spendly_prepare_high_impact_operation"
				);
				expect(tools.map((tool) => tool.name)).toContain(
					"spendly_prepare_preferences"
				);
				expect(
					(await call(read.access_token, "spendly_prepare_preferences")).status
				).toBe(403);
				const context = await client.callTool({
					arguments: {},
					name: "spendly_context",
				});
				expect(context.structuredContent).toMatchObject({
					permissions: { createAndEdit: false, highImpact: false },
				});
				vi.stubEnv("SPENDLY_MCP_CYCLE_READS_ENABLED", "false");
				expect((await client.listTools()).tools).toHaveLength(4);
				vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", "");
				expect(await t.query(published, {})).toBeNull();
				expect((await call(read.access_token, "spendly_context")).status).toBe(
					503
				);
			} finally {
				await client.close();
			}
		});

		for (const protocol of PROTOCOLS) {
			it(`negotiates SDK protocol fixture ${protocol} for this synthetic label`, async () => {
				const { createUser, grant, connect } = fixture(label);
				await createUser();
				const read = await grant();
				const client = await connect(read.access_token, protocol);
				try {
					expect(client.getServerVersion()).toMatchObject({ name: "spendly" });
					const { tools } = await client.listTools();
					expect(tools.map((tool) => tool.name)).toEqual([
						"spendly_context",
						"spendly_prepare_timezone",
						"spendly_commit_operations",
						"spendly_operation_status",
					]);
					const result = await client.callTool({
						arguments: {},
						name: "spendly_context",
					});
					expect(result.isError).not.toBe(true);
					expect(JSON.stringify(result)).not.toContain(read.access_token);
				} finally {
					await client.close();
				}
			});
		}
	});
}
