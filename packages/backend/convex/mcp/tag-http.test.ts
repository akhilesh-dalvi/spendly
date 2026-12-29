import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import schema from "../schema";
import { modules } from "../test.setup";
import { expenseDetailSchema } from "./expenseReadContracts";
import {
	expenseWriteBatchResultSchema,
	expenseWriteReceiptSchema,
} from "./expenseWriteContracts";
import { sha256 } from "./oauth";
import { tagDetailSchema, tagPageSchema } from "./tagReadContracts";
import {
	tagStatusReceiptSchema,
	tagWriteBatchResultSchema,
	tagWriteReceiptSchema,
} from "./tagWriteContracts";

const RESOURCE = "https://some.convex.site/mcp";
afterEach(() => vi.unstubAllEnvs());
// Real local SDK/HTTP/private dispatch; synthetic records/credentials, not live-host acceptance.
const fixture = async (reads = true, writes = true) => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	for (const phase of [
		"CYCLE_READS",
		"EXPENSE_READS",
		"CATEGORY_READS",
		"ACCOUNT_READS",
	]) {
		vi.stubEnv(`SPENDLY_MCP_${phase}_ENABLED`, "true");
	}
	vi.stubEnv("SPENDLY_MCP_TAG_READS_ENABLED", reads ? "true" : "false");
	vi.stubEnv("SPENDLY_MCP_TAG_WRITES_ENABLED", writes ? "true" : "false");
	const t = convexTest(schema, modules);
	const tokens = { read: "r".repeat(43), write: "w".repeat(43) };
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "tag-sdk-owner",
			createdAt: Date.now(),
			currency: "USD",
			email: "fixture@example.test",
			timezone: "UTC",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "tag-sdk",
			createdAt: Date.now(),
			name: "Fixture",
			redirectUris: ["https://client.test/callback"],
		});
		for (const role of ["read", "write"] as const) {
			const scopes =
				role === "read"
					? ["spendly:read" as const]
					: ["spendly:read" as const, "spendly:write" as const];
			// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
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
		}
		const tagId = await ctx.db.insert("tags", {
			createdAt: Date.now(),
			name: "Trip",
			userId,
		});
		const otherTagId = await ctx.db.insert("tags", {
			createdAt: Date.now(),
			name: "Work",
			userId,
		});
		const expenseId = await ctx.db.insert("expenses", {
			amount: 0.2,
			createdAt: Date.now(),
			createdSource: "web",
			date: "2026-03-15",
			spentOn: "Legacy note",
			tagIds: [tagId],
			userId,
		});
		return { expenseId, otherTagId, tagId, userId };
	});
	const connect = async (role: "read" | "write") => {
		const client = new Client(
			{ name: "tag-sdk", version: "1.0.0" },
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
const prepare = async (client: Client, input: Record<string, unknown>) =>
	tagWriteReceiptSchema.parse(
		(
			await client.callTool({
				arguments: input,
				name: "spendly_prepare_tag_operation",
			})
		).structuredContent
	);
const commit = async (client: Client, operationId: string) =>
	tagWriteBatchResultSchema.parse(
		(
			await client.callTool({
				arguments: { operationIds: [operationId] },
				name: "spendly_commit_tag_operations",
			})
		).structuredContent
	).results[0];
describe("Phase 6 tag SDK integration", () => {
	it("keeps tag gates independent and advertises all 41 implemented tools under their flags", async () => {
		const f = await fixture(false, true);
		const disabled = await f.connect("write");
		try {
			const names = (await disabled.listTools()).tools.map((tool) => tool.name);
			expect(names).toContain("spendly_list_accounts");
			expect(names).not.toContain("spendly_list_tags");
		} finally {
			await disabled.close();
		}
		vi.stubEnv("SPENDLY_MCP_TAG_READS_ENABLED", "true");
		for (const phase of [
			"CYCLE_WRITES",
			"EXPENSE_WRITES",
			"CATEGORY_WRITES",
			"ACCOUNT_WRITES",
		]) {
			vi.stubEnv(`SPENDLY_MCP_${phase}_ENABLED`, "true");
		}
		const all = await f.connect("write");
		try {
			expect((await all.listTools()).tools).toHaveLength(41);
		} finally {
			await all.close();
		}
	});
	it("reads user-wide usage without monetary currency and enforces write permission", async () => {
		const f = await fixture();
		const client = await f.connect("read");
		try {
			const { tag } = tagDetailSchema.parse(
				(
					await client.callTool({
						arguments: { tagId: f.tagId },
						name: "spendly_get_tag",
					})
				).structuredContent
			);
			expect(tag).toMatchObject({
				name: "Trip",
				revision: 1,
				usage: { complete: true, countKind: "exact", expenseCount: 1 },
			});
			const page = tagPageSchema.parse(
				(
					await client.callTool({
						arguments: { mode: "exact", query: "trip" },
						name: "spendly_list_tags",
					})
				).structuredContent
			);
			expect(page.tags).toHaveLength(1);
			const expense = expenseDetailSchema.parse(
				(
					await client.callTool({
						arguments: { expenseId: f.expenseId },
						name: "spendly_get_expense",
					})
				).structuredContent
			);
			expect(expense.expense.revision).toBe(1);
			await expect(
				client.callTool({
					arguments: { name: "Read cannot write", operation: "create_tag" },
					name: "spendly_prepare_tag_operation",
				})
			).rejects.toThrow();
		} finally {
			await client.close();
		}
	});
	it("distinguishes reused tags from creations and renames without changing associations", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		try {
			const reuse = await prepare(client, {
				name: " trip ",
				operation: "create_tag",
			});
			const reused = await commit(client, reuse.operationId);
			expect(reused).toMatchObject({
				result: { created: false, reused: true },
				state: "committed",
			});
			const proposed = await prepare(client, {
				expectedRevision: 1,
				name: "Travel",
				operation: "rename_tag",
				tagId: f.tagId,
			});
			const saved = await commit(client, proposed.operationId);
			expect(saved).toMatchObject({ state: "committed" });
			await f.t.run(async (ctx) => {
				expect(await ctx.db.query("tags").collect()).toHaveLength(2);
				expect((await ctx.db.get(f.expenseId))?.tagIds).toEqual([f.tagId]);
				expect(await ctx.db.get(f.tagId)).toMatchObject({
					lastModifiedSource: "mcp",
					name: "Travel",
					revision: 2,
				});
			});
			expect(await commit(client, reuse.operationId)).toEqual(reused);
			const reader = await f.connect("read");
			try {
				expect(
					tagStatusReceiptSchema.parse(
						(
							await reader.callTool({
								arguments: { operationId: reuse.operationId },
								name: "spendly_tag_operation_status",
							})
						).structuredContent
					)
				).toEqual(reused);
			} finally {
				await reader.close();
			}
		} finally {
			await client.close();
		}
	});
	it("adds, removes, replaces and clears only expense tags with legacy revision interoperability", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		try {
			const before = await f.t.run(
				async (ctx) => await ctx.db.get(f.expenseId)
			);
			for (const [mode, tagIds, revision] of [
				["add", [f.otherTagId], 1],
				["remove", [f.tagId], 2],
				["replace", [f.tagId], 3],
				["clear", undefined, 4],
			] as const) {
				// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
				const operation = await prepare(client, {
					expectedRevision: revision,
					expenseId: f.expenseId,
					mode,
					operation: "update_expense_tags",
					...(tagIds ? { tagIds: [...tagIds] } : {}),
				});
				expect(await commit(client, operation.operationId)).toMatchObject({
					state: "committed",
				});
			}
			const after = await f.t.run(async (ctx) => await ctx.db.get(f.expenseId));
			if (!(before && after)) {
				throw new Error("Expected expense fixture");
			}
			const {
				tagIds: _beforeTags,
				revision: _beforeRevision,
				lastModifiedSource: _beforeSource,
				...untouchedBefore
			} = before;
			const {
				tagIds: _afterTags,
				revision: _afterRevision,
				lastModifiedSource: _afterSource,
				...untouchedAfter
			} = after;
			expect(untouchedAfter).toEqual(untouchedBefore);
			expect(after.tagIds ?? []).toEqual([]);
			expect(after.revision).toBe(5);
			expect(after.lastModifiedSource).toBe("mcp");
			const noop = await prepare(client, {
				expectedRevision: 5,
				expenseId: f.expenseId,
				mode: "clear",
				operation: "update_expense_tags",
			});
			expect(await commit(client, noop.operationId)).toMatchObject({
				result: { changed: false },
				state: "committed",
			});
			expect(
				await f.t.run(async (ctx) => await ctx.db.get(f.expenseId))
			).toEqual(after);
			await f.t.run(async (ctx) => {
				expect(
					await ctx.db.query("account_transactions").collect()
				).toHaveLength(0);
				expect(await ctx.db.query("accounts").collect()).toHaveLength(0);
			});
		} finally {
			await client.close();
		}
	});
	it("keeps a committed tag when a subsequent expense request fails or is cancelled", async () => {
		const f = await fixture();
		vi.stubEnv("SPENDLY_MCP_EXPENSE_WRITES_ENABLED", "true");
		const client = await f.connect("write");
		try {
			const tag = await prepare(client, {
				name: "Separate intention",
				operation: "create_tag",
			});
			const saved = await commit(client, tag.operationId);
			expect(saved).toMatchObject({
				result: { created: true, reused: false },
				state: "committed",
			});
			const rejected = await client.callTool({
				arguments: { amount: -1, date: "2026-03-15" },
				name: "spendly_prepare_expense_create",
			});
			expect(rejected.isError).toBe(true);
			await f.t.run(async (ctx) => {
				expect(
					(await ctx.db.query("tags").collect()).find(
						(row) => row.name === "Separate intention"
					)
				).toBeDefined();
				expect(await ctx.db.query("expenses").collect()).toHaveLength(1);
			});
			const createdTag = await f.t.run(async (ctx) =>
				(await ctx.db.query("tags").collect()).find(
					(row) => row.name === "Separate intention"
				)
			);
			if (!createdTag) {
				throw new Error("Expected independently saved tag");
			}
			const expenseProposal = expenseWriteReceiptSchema.parse(
				(
					await client.callTool({
						arguments: {
							accountId: null,
							amount: 0.1,
							categoryId: null,
							currency: "USD",
							cycleId: null,
							date: "2026-03-15",
							tagIds: [createdTag._id],
						},
						name: "spendly_prepare_expense_create",
					})
				).structuredContent
			);
			await f.t.run(async (ctx) => {
				await ctx.db.patch(createdTag._id, { name: "Changed in web" });
			});
			const expenseCommit = expenseWriteBatchResultSchema.parse(
				(
					await client.callTool({
						arguments: {
							operations: [{ operationId: expenseProposal.operationId }],
						},
						name: "spendly_commit_expense_operations",
					})
				).structuredContent
			);
			expect(expenseCommit.results[0]).toMatchObject({
				errorCode: "REVISION_CONFLICT",
				state: "failed",
			});
			await f.t.run(async (ctx) => {
				expect(await ctx.db.get(createdTag._id)).not.toBeNull();
				expect(await ctx.db.query("expenses").collect()).toHaveLength(1);
			});
			expect(await commit(client, tag.operationId)).toEqual(saved);
		} finally {
			await client.close();
		}
	});
});
