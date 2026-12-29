import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";
import { MAX_REQUEST_BYTES, REQUEST_TIMEOUT_MS } from "./http";
import { sha256 } from "./oauth";
import { receiptSchema } from "./server";

const RESOURCE = "https://some.convex.site/mcp";
const fixture = async (write = false) => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	const t = convexTest(schema, modules);
	const owner = t.withIdentity({ subject: "http-owner" });
	const userId = await owner.mutation(api.users.create, {
		email: "http@example.test",
	});
	const token = "a".repeat(43);
	await t.run(async (ctx) => {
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
			expiresAt: Date.now() + 600_000,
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
			tokenHash: await sha256(token),
		});
	});
	return { t, token, userId };
};
afterEach(() => vi.unstubAllEnvs());

// Real SDK, HTTP router and database functions; synthetic credential records.
// convex-test does not exercise deployed JWT ingress or actual AI hosts.
describe("MCP HTTP foundation", () => {
	it("fails closed when configuration is absent and advertises discovery for unauthenticated calls", async () => {
		const { t } = await fixture();
		let response = await t.fetch("/mcp", {
			body: "{}",
			headers: { "Content-Type": "application/json" },
			method: "POST",
		});
		expect(response.status).toBe(401);
		expect(response.headers.get("WWW-Authenticate")).toContain(
			"/.well-known/oauth-protected-resource/mcp"
		);
		vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", "");
		response = await t.fetch("/mcp", { body: "{}", method: "POST" });
		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({ code: "MCP_NOT_CONFIGURED" });
	});
	it("rejects ID/session JWT strings, forged credentials and foreign browser origins", async () => {
		const { t, token } = await fixture();
		for (const bearer of ["header.payload.signature", "b".repeat(43)]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each rejected request in order against the shared fixture.
			const response = await t.fetch("/mcp", {
				body: "{}",
				headers: { Authorization: `Bearer ${bearer}` },
				method: "POST",
			});
			expect(response.status).toBe(401);
		}
		expect(
			(
				await t.fetch("/mcp", {
					body: "{}",
					headers: {
						Authorization: `Bearer ${token}`,
						Origin: "https://evil.test",
					},
					method: "POST",
				})
			).status
		).toBe(403);
	});
	it("reports connection throttling as 429 rather than requesting reauthentication", async () => {
		const { t, token } = await fixture();
		await t.run(async (ctx) => {
			const connection = await ctx.db.query("mcp_connections").first();
			if (!connection) {
				throw new Error("Missing fixture connection");
			}
			await ctx.db.patch(connection._id, {
				rateCount: 120,
				rateWindowStart: Date.now(),
			});
		});
		const response = await t.fetch("/mcp", {
			body: "{}",
			headers: {
				Authorization: `Bearer ${token}`,
				"Content-Type": "application/json",
			},
			method: "POST",
		});
		expect(response.status).toBe(429);
		expect(response.headers.get("WWW-Authenticate")).toBeNull();
		expect(Number(response.headers.get("Retry-After"))).toBeGreaterThanOrEqual(
			1
		);
		expect(Number(response.headers.get("Retry-After"))).toBeLessThanOrEqual(60);
	});
	it("cancels a stalled body and never dispatches a late preference write", async () => {
		vi.useFakeTimers();
		try {
			const { t, token } = await fixture(true);
			const cancel = vi.fn();
			const stream = new ReadableStream<Uint8Array>({
				cancel,
				start(controller) {
					controller.enqueue(
						new TextEncoder().encode(
							JSON.stringify({
								id: 1,
								jsonrpc: "2.0",
								method: "tools/call",
								params: {
									arguments: { expectedRevision: 1, timezone: "UTC" },
									name: "spendly_prepare_timezone",
								},
							})
						)
					);
				},
			});
			const init = {
				body: stream,
				duplex: "half",
				headers: {
					Authorization: `Bearer ${token}`,
					"Content-Type": "application/json",
				},
				method: "POST",
			};
			const pending = t.fetch("/mcp", init);
			await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 1);
			expect((await pending).status).toBe(504);
			await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
			expect(
				await t.run(
					async (ctx) => await ctx.db.query("mcp_operations").collect()
				)
			).toEqual([]);
		} finally {
			vi.useRealTimers();
		}
	});
	it("returns a write-scope challenge without creating a proposal for read-only callers", async () => {
		const { t, token } = await fixture();
		const response = await t.fetch("/mcp", {
			body: JSON.stringify({
				id: 1,
				jsonrpc: "2.0",
				method: "tools/call",
				params: {
					arguments: { expectedRevision: 1, timezone: "UTC" },
					name: "spendly_prepare_timezone",
				},
			}),
			headers: {
				Authorization: `Bearer ${token}`,
				"Content-Type": "application/json",
			},
			method: "POST",
		});
		expect(response.status).toBe(403);
		expect(response.headers.get("WWW-Authenticate")).toContain(
			"spendly:read spendly:write"
		);
		expect(
			await t.run(async (ctx) => await ctx.db.query("mcp_operations").collect())
		).toHaveLength(0);
	});
	it("bounds request bytes and rejects JSON batches", async () => {
		const { t, token } = await fixture();
		const init = {
			headers: {
				Authorization: `Bearer ${token}`,
				"Content-Type": "application/json",
			},
			method: "POST",
		};
		expect(
			(
				await t.fetch("/mcp", {
					...init,
					body: "x".repeat(MAX_REQUEST_BYTES + 1),
				})
			).status
		).toBe(413);
		expect((await t.fetch("/mcp", { ...init, body: "[]" })).status).toBe(400);
	});
	for (const protocolVersion of [
		"2024-11-05",
		"2025-03-26",
		"2025-06-18",
		"2025-11-25",
		"2026-07-28",
	]) {
		it(`serves typed tools and user context through the real SDK (${protocolVersion})`, async () => {
			const { t, token, userId } = await fixture();
			const transport = new StreamableHTTPClientTransport(new URL(RESOURCE), {
				fetch: async (input, init) => {
					const url = new URL(input);
					return await t.fetch(`${url.pathname}${url.search}`, init);
				},
				requestInit: { headers: { Authorization: `Bearer ${token}` } },
			});
			const client = new Client(
				{ name: "phase-zero-sdk-test", version: "1.0.0" },
				{
					supportedProtocolVersions: [protocolVersion],
					versionNegotiation: {
						mode:
							protocolVersion === "2026-07-28"
								? { pin: protocolVersion }
								: "legacy",
					},
				}
			);
			try {
				await client.connect(transport);
				const { tools } = await client.listTools();
				expect(tools.map((tool) => tool.name)).toEqual([
					"spendly_context",
					"spendly_prepare_timezone",
					"spendly_commit_operations",
					"spendly_operation_status",
				]);
				expect(tools[0].annotations).toMatchObject({
					destructiveHint: false,
					readOnlyHint: true,
				});
				const result = await client.callTool({
					arguments: {},
					name: "spendly_context",
				});
				expect(result.isError).not.toBe(true);
				expect(result.structuredContent).toMatchObject({
					permissions: { createAndEdit: false, highImpact: false, read: true },
					timezone: null,
					userId,
				});
				expect(JSON.stringify(result)).not.toContain(token);
			} finally {
				await client.close();
			}
		});
	}
	it("prepares, commits and recovers a preference through real SDK calls", async () => {
		const { t, token } = await fixture(true);
		const transport = new StreamableHTTPClientTransport(new URL(RESOURCE), {
			fetch: async (input, init) => {
				const url = new URL(input);
				return await t.fetch(`${url.pathname}${url.search}`, init);
			},
			requestInit: { headers: { Authorization: `Bearer ${token}` } },
		});
		const client = new Client(
			{ name: "phase-zero-write-test", version: "1.0.0" },
			{ supportedProtocolVersions: ["2025-11-25"] }
		);
		try {
			await client.connect(transport);
			const prepared = await client.callTool({
				arguments: { expectedRevision: 1, timezone: "UTC" },
				name: "spendly_prepare_timezone",
			});
			const { operationId } = receiptSchema.parse(prepared.structuredContent);
			const duplicate = await client.callTool({
				arguments: { operationIds: [operationId, operationId] },
				name: "spendly_commit_operations",
			});
			expect(duplicate.isError).toBe(true);
			expect(duplicate.structuredContent).toMatchObject({
				code: "INVALID_INPUT",
			});
			const committed = await client.callTool({
				arguments: { operationIds: [operationId] },
				name: "spendly_commit_operations",
			});
			expect(committed.isError).not.toBe(true);
			expect(committed.structuredContent).toMatchObject({
				results: [{ operationId, revision: 2, state: "committed" }],
			});
			const status = await client.callTool({
				arguments: { operationId },
				name: "spendly_operation_status",
			});
			expect(status.structuredContent).toMatchObject({
				operationId,
				state: "committed",
				timezone: "UTC",
			});
		} finally {
			await client.close();
		}
	});
});
