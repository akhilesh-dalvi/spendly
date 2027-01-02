import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";
import { sha256 } from "./oauth";

const RESOURCE = "https://some.convex.site/mcp";
afterEach(() => vi.unstubAllEnvs());

// Actual SDK/HTTP/database behavior, but synthetic identity/token records, not host acceptance.
const connect = async (enabled: boolean, write: boolean) => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	vi.stubEnv("SPENDLY_MCP_CYCLE_READS_ENABLED", enabled ? "true" : "false");
	const t = convexTest(schema, modules);
	const user = t.withIdentity({ subject: "cycle-sdk-owner" });
	const userId = await user.mutation(api.users.create, {
		email: "cycles@example.test",
	});
	const token = "a".repeat(43);
	const cycleId = await t.run(async (ctx) => {
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "fixture",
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
		return await ctx.db.insert("expense_cycles", {
			createdAt: Date.now(),
			endDate: "2026-11-01",
			name: "October",
			startDate: "2026-10-01",
			userId,
		});
	});
	const transport = new StreamableHTTPClientTransport(new URL(RESOURCE), {
		fetch: async (input, init) => {
			const url = new URL(input);
			return await t.fetch(url.pathname + url.search, init);
		},
		requestInit: { headers: { Authorization: `Bearer ${token}` } },
	});
	const client = new Client(
		{ name: "cycle-read-fixture", version: "1.0.0" },
		{
			supportedProtocolVersions: ["2025-11-25"],
			versionNegotiation: { mode: "legacy" },
		}
	);
	await client.connect(transport);
	return { client, cycleId, t, userId };
};

describe("Phase 1 cycle SDK reads", () => {
	it("lists past cycles planned at zero without exposing amounts", async () => {
		const { client, cycleId, t, userId } = await connect(true, false);
		try {
			await t.run(async ({ db }) =>
				db.insert("categories", {
					createdAt: 1,
					cycleId,
					isHidden: true,
					name: "Hidden",
					order: 0,
					plannedAmount: 0,
					userId,
				})
			);
			const argumentsWithoutPlan = {
				date: "2026-12-01",
				status: "history",
			};
			const args = { ...argumentsWithoutPlan, plan: "with_plan" };
			const name = "spendly_list_cycles";
			const disabled = await client.callTool({ arguments: args, name });
			expect(disabled.isError).toBe(true);
			expect(disabled.structuredContent).toMatchObject({
				code: "FEATURE_NOT_ENABLED",
			});
			const before = await client.callTool({
				arguments: argumentsWithoutPlan,
				name,
			});
			vi.stubEnv("SPENDLY_MCP_EXPENSE_READS_ENABLED", "true");
			vi.stubEnv("SPENDLY_MCP_CATEGORY_READS_ENABLED", "true");
			const filtered = await client.callTool({ arguments: args, name });
			expect(filtered.isError).not.toBe(true);
			expect(filtered.structuredContent).toMatchObject({
				complete: true,
				cycles: [{ id: cycleId, planState: "planned_at_zero" }],
			});
			expect(JSON.stringify(filtered.structuredContent)).not.toContain(
				"plannedAmount"
			);
			expect(
				await client.callTool({ arguments: argumentsWithoutPlan, name })
			).toEqual(before);
		} finally {
			await client.close();
		}
	});
	it("does not expose foreign cycle IDs or accept caller-selected user identity", async () => {
		const { client, t } = await connect(true, false);
		try {
			const other = t.withIdentity({ subject: "foreign-cycle-sdk-user" });
			const foreignUserId = await other.mutation(api.users.create, {
				email: "other@example.test",
			});
			const foreignId = await t.run(
				async (ctx) =>
					await ctx.db.insert("expense_cycles", {
						createdAt: Date.now(),
						endDate: "2026-11-01",
						name: "Secret foreign cycle",
						startDate: "2026-10-01",
						userId: foreignUserId,
					})
			);
			const detail = await client.callTool({
				arguments: { cycleId: foreignId, date: "2026-10-09" },
				name: "spendly_get_cycle",
			});
			expect(detail.isError).toBe(true);
			expect(detail.structuredContent).toMatchObject({
				code: "RESOURCE_NOT_FOUND",
			});
			const found = await client.callTool({
				arguments: { date: "2026-10-09", query: "Secret foreign cycle" },
				name: "spendly_find_cycles",
			});
			expect(found.structuredContent).toMatchObject({
				cycles: [],
				selection: "not_found",
			});
			const spoofed = await client.callTool({
				arguments: { date: "2026-10-09", userId: foreignUserId },
				name: "spendly_list_cycles",
			});
			expect(spoofed.isError).toBe(true);
			expect(spoofed.structuredContent).toBeUndefined();
		} finally {
			await client.close();
		}
	});
	it("does not advertise or execute cycle reads while the rollout switch is disabled", async () => {
		const { client } = await connect(false, false);
		try {
			expect(
				(await client.listTools()).tools.map((tool) => tool.name)
			).not.toContain("spendly_list_cycles");
			await expect(
				client.callTool({
					arguments: { date: "2026-10-09" },
					name: "spendly_list_cycles",
				})
			).rejects.toThrow();
		} finally {
			await client.close();
		}
	});
	for (const write of [false, true]) {
		it(`serves bounded cycle reads through the SDK without writes (${write ? "read/write" : "read-only"})`, async () => {
			const { client, t, cycleId, userId } = await connect(true, write);
			try {
				const { tools } = await client.listTools();
				for (const name of [
					"spendly_list_cycles",
					"spendly_get_cycle",
					"spendly_find_cycles",
					"spendly_adjacent_cycle",
				]) {
					expect(
						tools.find((tool) => tool.name === name)?.annotations
					).toMatchObject({
						destructiveHint: false,
						idempotentHint: true,
						openWorldHint: false,
						readOnlyHint: true,
					});
				}
				const listed = await client.callTool({
					arguments: { date: "2026-10-09", limit: 1 },
					name: "spendly_list_cycles",
				});
				expect(listed.isError).not.toBe(true);
				expect(JSON.stringify(listed.structuredContent)).toContain(cycleId);
				const detail = await client.callTool({
					arguments: { cycleId, date: "2026-10-09" },
					name: "spendly_get_cycle",
				});
				expect(detail.isError).not.toBe(true);
				expect(JSON.stringify(detail.structuredContent)).toContain("October");
				const found = await client.callTool({
					arguments: { date: "2026-10-09", mode: "exact", query: "october" },
					name: "spendly_find_cycles",
				});
				expect(found.isError).not.toBe(true);
				const byDate = await client.callTool({
					arguments: { containingDate: "2026-10-09" },
					name: "spendly_find_cycles",
				});
				expect(byDate.isError).not.toBe(true);
				expect(byDate.structuredContent).toMatchObject({
					containingDate: "2026-10-09",
					matchingMode: "containing_date",
					selection: "resolved",
				});
				const fuzzy = await client.callTool({
					arguments: { date: "2026-10-09", mode: "fuzzy", query: "octber" },
					name: "spendly_find_cycles",
				});
				expect(fuzzy.isError).not.toBe(true);
				expect(fuzzy.structuredContent).toMatchObject({
					requiresConfirmationBeforeWrite: true,
					selection: "unresolved",
				});
				const adjacent = await client.callTool({
					arguments: { cycleId, date: "2026-10-09", direction: "next" },
					name: "spendly_adjacent_cycle",
				});
				expect(adjacent.isError).not.toBe(true);
				expect(adjacent.structuredContent).toMatchObject({
					comparison: "strict_start_date",
					cycle: null,
				});
				const absentTimezone = await client.callTool({
					arguments: {},
					name: "spendly_list_cycles",
				});
				expect(absentTimezone.isError).toBe(true);
				expect(absentTimezone.structuredContent).toMatchObject({
					code: "TIMEZONE_REQUIRED",
				});
				await t.run(async (ctx) => {
					expect((await ctx.db.get(userId))?.timezone).toBeUndefined();
					expect(await ctx.db.query("mcp_operations").collect()).toEqual([]);
					expect(await ctx.db.query("expenses").collect()).toEqual([]);
				});
			} finally {
				await client.close();
			}
		});
	}
});
