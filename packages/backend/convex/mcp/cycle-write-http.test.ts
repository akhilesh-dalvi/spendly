import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";
import { cycleDetailSchema } from "./cycleContracts";
import {
	cycleWriteBatchSchema,
	cycleWriteReceiptSchema,
} from "./cycleWriteContracts";
import { sha256 } from "./oauth";

const RESOURCE = "https://some.convex.site/mcp";
const OWNER = "cycle-write-fixture";
afterEach(() => vi.unstubAllEnvs());
const fixture = async (enabled = true) => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	vi.stubEnv("SPENDLY_MCP_CYCLE_READS_ENABLED", "true");
	vi.stubEnv("SPENDLY_MCP_CYCLE_WRITES_ENABLED", enabled ? "true" : "false");
	const t = convexTest(schema, modules);
	const tokens = { read: "b".repeat(43), write: "a".repeat(43) };
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: OWNER,
			createdAt: Date.now(),
			email: "fixture@example.test",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "fixture",
			createdAt: Date.now(),
			name: "Fixture",
			redirectUris: ["https://client.test/callback"],
		});
		const grant = async (role: "write" | "read") => {
			const scopes =
				role === "write"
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
				tokenHash: await sha256(tokens[role]),
			});
		};
		await grant("write");
		await grant("read");
		const cycleId = await ctx.db.insert("expense_cycles", {
			createdAt: Date.now(),
			endDate: "2026-11-01",
			name: "October",
			startDate: "2026-10-01",
			userId,
		});
		return { cycleId, userId };
	});
	const connect = async (role: "write" | "read") => {
		const client = new Client(
			{ name: "cycle-write-fixture", version: "1.0.0" },
			{
				supportedProtocolVersions: ["2025-11-25"],
				versionNegotiation: { mode: "legacy" },
			}
		);
		await client.connect(
			new StreamableHTTPClientTransport(new URL(RESOURCE), {
				fetch: async (input, init) => {
					const url = new URL(input);
					return await t.fetch(url.pathname + url.search, init);
				},
				requestInit: { headers: { Authorization: `Bearer ${tokens[role]}` } },
			})
		);
		return client;
	};
	return { t, ...ids, connect };
};
const creation = {
	endDate: "2026-12-01",
	name: "November",
	startDate: "2026-11-01",
};

describe("Phase 2 actual SDK/local HTTP contracts", () => {
	it("keeps cycle writes off independently of reads", async () => {
		const f = await fixture(false);
		const client = await f.connect("write");
		try {
			const tools = (await client.listTools()).tools.map((tool) => tool.name);
			expect(tools).toContain("spendly_list_cycles");
			expect(tools).not.toContain("spendly_prepare_cycle_create");
			await expect(
				client.callTool({
					arguments: creation,
					name: "spendly_prepare_cycle_create",
				})
			).rejects.toThrow();
			await f.t.run(async (ctx) => {
				expect(await ctx.db.query("mcp_cycle_operations").collect()).toEqual(
					[]
				);
			});
		} finally {
			await client.close();
		}
	});
	it("requires write scope before preparation/entropy without breaking reads", async () => {
		const f = await fixture();
		const client = await f.connect("read");
		try {
			await expect(
				client.callTool({
					arguments: creation,
					name: "spendly_prepare_cycle_create",
				})
			).rejects.toThrow();
			const read = await client.callTool({
				arguments: { date: "2026-10-09" },
				name: "spendly_list_cycles",
			});
			expect(read.isError).not.toBe(true);
			await f.t.run(async (ctx) => {
				expect(await ctx.db.query("mcp_cycle_operations").collect()).toEqual(
					[]
				);
				expect(await ctx.db.query("mcp_audit").collect()).toEqual([]);
			});
		} finally {
			await client.close();
		}
	});
	it("creates once, reports partial overlap failure, and recovers original receipts with read-only access", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		const read = await f.connect("read");
		try {
			const { tools } = await client.listTools();
			expect(
				tools.find((tool) => tool.name === "spendly_prepare_cycle_create")
					?.annotations
			).toMatchObject({
				destructiveHint: false,
				idempotentHint: false,
				readOnlyHint: false,
			});
			expect(
				tools.find((tool) => tool.name === "spendly_cycle_operation_status")
					?.annotations?.readOnlyHint
			).toBe(true);
			const first = cycleWriteReceiptSchema.parse(
				(
					await client.callTool({
						arguments: creation,
						name: "spendly_prepare_cycle_create",
					})
				).structuredContent
			);
			const second = cycleWriteReceiptSchema.parse(
				(
					await client.callTool({
						arguments: creation,
						name: "spendly_prepare_cycle_create",
					})
				).structuredContent
			);
			expect(first.operationId).not.toBe(second.operationId);
			await f.t.run(async (ctx) => {
				expect(await ctx.db.query("expense_cycles").collect()).toHaveLength(1);
			});
			const commit = cycleWriteBatchSchema.parse(
				(
					await client.callTool({
						arguments: {
							operationIds: [first.operationId, second.operationId],
						},
						name: "spendly_commit_cycle_operations",
					})
				).structuredContent
			);
			expect(commit.results[0]).toMatchObject({
				result: { name: "November", revision: 1, source: "mcp" },
				state: "committed",
			});
			expect(commit.results[1]).toMatchObject({
				errorCode: "CYCLE_OVERLAP",
				state: "failed",
			});
			const replay = cycleWriteBatchSchema.parse(
				(
					await client.callTool({
						arguments: {
							operationIds: [first.operationId, second.operationId],
						},
						name: "spendly_commit_cycle_operations",
					})
				).structuredContent
			);
			expect(replay).toEqual(commit);
			const recovered = cycleWriteReceiptSchema.parse(
				(
					await read.callTool({
						arguments: { operationId: first.operationId },
						name: "spendly_cycle_operation_status",
					})
				).structuredContent
			);
			expect(recovered).toEqual(commit.results[0]);
			await f.t.run(async (ctx) => {
				expect(await ctx.db.query("expense_cycles").collect()).toHaveLength(2);
				expect(await ctx.db.query("categories").collect()).toEqual([]);
				expect(await ctx.db.query("expenses").collect()).toEqual([]);
				expect(await ctx.db.query("mcp_operations").collect()).toEqual([]);
			});
		} finally {
			await client.close();
			await read.close();
		}
	});
	it("rereads a legacy cycle after a native edit and keeps the original MCP result on replay", async () => {
		const f = await fixture();
		const owner = f.t.withIdentity({ subject: OWNER });
		const client = await f.connect("write");
		try {
			const input = { cycleId: f.cycleId };
			const read = async () =>
				cycleDetailSchema.parse(
					(
						await client.callTool({
							arguments: { ...input, date: "2026-10-09" },
							name: "spendly_get_cycle",
						})
					).structuredContent
				).cycle;
			const rename = async (name: string, expectedRevision: number) =>
				cycleWriteReceiptSchema.parse(
					(
						await client.callTool({
							arguments: { ...input, expectedRevision, name },
							name: "spendly_prepare_cycle_rename",
						})
					).structuredContent
				);
			const commit = async (operationId: string) =>
				cycleWriteBatchSchema.parse(
					(
						await client.callTool({
							arguments: { operationIds: [operationId] },
							name: "spendly_commit_cycle_operations",
						})
					).structuredContent
				).results[0];
			const initial = await read();
			expect(initial).toMatchObject({ name: "October", revision: null });
			const cli = await owner.query(api.cli.v1.cycles.get, input);
			expect(cli.revision).toBe(1);
			const noop = await rename(initial.name, cli.revision);
			expect(await commit(noop.operationId)).toMatchObject({
				noOp: true,
				state: "committed",
			});
			expect(await read()).toEqual(initial);

			const stale = await rename("Fall budget", cli.revision);
			await owner.mutation(api.cycles.update, {
				id: f.cycleId,
				name: "October groceries",
			});
			expect(await commit(stale.operationId)).toMatchObject({
				errorCode: "REVISION_CONFLICT",
				result: null,
				state: "failed",
			});
			const current = await read();
			expect(current).toMatchObject({ name: "October groceries", revision: 2 });
			if (current.revision === null) {
				throw new Error("Expected a recorded revision after the Web edit");
			}
			const fresh = await rename("Fall groceries", current.revision);
			expect(fresh.expectedRevision).toBe(2);
			const accepted = await commit(fresh.operationId);
			expect(accepted).toMatchObject({
				result: { name: "Fall groceries", revision: 3 },
				state: "committed",
			});
			const reread = await owner.query(api.cli.v1.cycles.get, input);
			expect(reread).toMatchObject({ name: "Fall groceries", revision: 3 });
			await owner.mutation(api.cli.v1.cycles.update, {
				...input,
				expectedRevision: reread.revision,
				idempotencyKey: "revision-cycle-cli",
				name: "Reviewed groceries",
			});
			expect(await commit(fresh.operationId)).toEqual(accepted);
			expect(await read()).toMatchObject({
				endDate: initial.endDate,
				name: "Reviewed groceries",
				revision: 4,
				startDate: initial.startDate,
			});
		} finally {
			await client.close();
		}
	});
	it("renames and changes dates using revisions without implicit expense/category migration", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		try {
			const renamed = cycleWriteReceiptSchema.parse(
				(
					await client.callTool({
						arguments: {
							cycleId: f.cycleId,
							expectedRevision: 1,
							name: "Fall",
						},
						name: "spendly_prepare_cycle_rename",
					})
				).structuredContent
			);
			const applied = cycleWriteBatchSchema.parse(
				(
					await client.callTool({
						arguments: { operationIds: [renamed.operationId] },
						name: "spendly_commit_cycle_operations",
					})
				).structuredContent
			);
			expect(applied.results[0]).toMatchObject({
				result: { name: "Fall", revision: 2 },
				state: "committed",
			});
			const initialDates = cycleWriteReceiptSchema.parse(
				(
					await client.callTool({
						arguments: {
							cycleId: f.cycleId,
							endDate: "2026-11-01",
							expectedRevision: 2,
							startDate: "2026-10-02",
						},
						name: "spendly_prepare_cycle_dates",
					})
				).structuredContent
			);
			const dateResult = cycleWriteBatchSchema.parse(
				(
					await client.callTool({
						arguments: { operationIds: [initialDates.operationId] },
						name: "spendly_commit_cycle_operations",
					})
				).structuredContent
			);
			expect(dateResult.results[0]).toMatchObject({
				result: { endDate: "2026-11-01", revision: 3, startDate: "2026-10-02" },
				state: "committed",
			});
			const dates = cycleWriteReceiptSchema.parse(
				(
					await client.callTool({
						arguments: {
							cycleId: f.cycleId,
							endDate: "2026-11-01",
							expectedRevision: 3,
							startDate: "2026-10-03",
						},
						name: "spendly_prepare_cycle_dates",
					})
				).structuredContent
			);
			await f.t.run(
				async (ctx) =>
					await ctx.db.insert("expenses", {
						amount: 1,
						createdAt: Date.now(),
						cycleId: f.cycleId,
						date: "2026-10-15",
						userId: f.userId,
					})
			);
			const blocked = cycleWriteBatchSchema.parse(
				(
					await client.callTool({
						arguments: { operationIds: [dates.operationId] },
						name: "spendly_commit_cycle_operations",
					})
				).structuredContent
			);
			expect(blocked.results[0]).toMatchObject({
				errorCode: "CYCLE_HAS_EXPENSES",
				state: "failed",
			});
			await f.t.run(async (ctx) => {
				expect((await ctx.db.get(f.cycleId))?.startDate).toBe("2026-10-02");
			});
			const duplicate = await client.callTool({
				arguments: { operationIds: [dates.operationId, dates.operationId] },
				name: "spendly_commit_cycle_operations",
			});
			expect(duplicate.isError).toBe(true);
			expect(duplicate.structuredContent).toMatchObject({
				code: "INVALID_INPUT",
			});
		} finally {
			await client.close();
		}
	});
});
