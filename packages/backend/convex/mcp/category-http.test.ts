import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import schema from "../schema";
import { modules } from "../test.setup";
import {
	categoryDetailSchema,
	categoryPreviousPageSchema,
	categoryTypeDetailSchema,
} from "./categoryReadContracts";
import {
	categoryStatusReceiptSchema,
	categoryWriteBatchResultSchema,
	categoryWriteReceiptSchema,
} from "./categoryWriteContracts";
import { sha256 } from "./oauth";

const RESOURCE = "https://some.convex.site/mcp";
afterEach(() => vi.unstubAllEnvs());
// Real SDK/HTTP/private boundaries with synthetic identities, not actual-host acceptance.
const fixture = async (reads = true, writes = true) => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	vi.stubEnv("SPENDLY_MCP_CYCLE_READS_ENABLED", "true");
	vi.stubEnv("SPENDLY_MCP_EXPENSE_READS_ENABLED", "true");
	vi.stubEnv("SPENDLY_MCP_CATEGORY_READS_ENABLED", reads ? "true" : "false");
	vi.stubEnv("SPENDLY_MCP_CATEGORY_WRITES_ENABLED", writes ? "true" : "false");
	const t = convexTest(schema, modules);
	const tokens = { read: "r".repeat(43), write: "w".repeat(43) };
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "category-sdk-owner",
			createdAt: Date.now(),
			currency: "USD",
			email: "fixture@example.test",
			timezone: "UTC",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "category-fixture",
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
		const cycleId = await ctx.db.insert("expense_cycles", {
			createdAt: Date.now(),
			endDate: "2026-04-01",
			name: "March",
			startDate: "2026-03-01",
			userId,
		});
		const sourceCycleId = await ctx.db.insert("expense_cycles", {
			createdAt: Date.now(),
			endDate: "2026-03-01",
			name: "February",
			startDate: "2026-02-01",
			userId,
		});
		const categoryTypeId = await ctx.db.insert("category_types", {
			color: "#12AB34",
			createdAt: Date.now(),
			name: "Essentials",
			order: 4,
			userId,
		});
		const categoryId = await ctx.db.insert("categories", {
			categoryTypeId,
			createdAt: Date.now(),
			cycleId,
			icon: "🍎",
			name: "Food",
			order: 7,
			planCurrencySnapshot: "USD",
			plannedAmount: 10,
			userId,
		});
		const sourceCategoryId = await ctx.db.insert("categories", {
			createdAt: Date.now(),
			cycleId: sourceCycleId,
			name: "Food",
			order: 0,
			planCurrencySnapshot: "USD",
			plannedAmount: 50,
			userId,
		});
		for (const amount of [0.1, 0.2]) {
			// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
			await ctx.db.insert("expenses", {
				amount,
				categoryId: sourceCategoryId,
				createdAt: Date.now(),
				currencySnapshot: "USD",
				cycleId: sourceCycleId,
				date: "2026-02-15",
				userId,
			});
		}
		return {
			categoryId,
			categoryTypeId,
			cycleId,
			sourceCategoryId,
			sourceCycleId,
			userId,
		};
	});
	const connect = async (role: "read" | "write") => {
		const client = new Client(
			{ name: "category-sdk-fixture", version: "1.0.0" },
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
	categoryWriteReceiptSchema.parse(
		(
			await client.callTool({
				arguments: input,
				name: "spendly_prepare_category_operation",
			})
		).structuredContent
	);
const commit = async (client: Client, operationId: string) =>
	categoryWriteBatchResultSchema.parse(
		(
			await client.callTool({
				arguments: { operationIds: [operationId] },
				name: "spendly_commit_category_operations",
			})
		).structuredContent
	).results[0];

describe("Phase 4 SDK category integration", () => {
	it("preserves untouched legacy names during unrelated category and type edits", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		try {
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.categoryId, { name: " Food " });
				await ctx.db.patch(f.categoryTypeId, { name: " Essentials " });
			});
			const category = await prepare(client, {
				categoryId: f.categoryId,
				expectedRevision: 1,
				icon: null,
				operation: "update_category",
			});
			expect(category.proposal.after.name).toBe(" Food ");
			expect(await commit(client, category.operationId)).toMatchObject({
				state: "committed",
			});
			const type = await prepare(client, {
				categoryTypeId: f.categoryTypeId,
				color: null,
				expectedRevision: 1,
				operation: "update_type",
			});
			expect(type.proposal.after.name).toBe(" Essentials ");
			expect(await commit(client, type.operationId)).toMatchObject({
				state: "committed",
			});
			await f.t.run(async (ctx) => {
				const storedCategory = await ctx.db.get(f.categoryId);
				const storedType = await ctx.db.get(f.categoryTypeId);
				expect(storedCategory?.name).toBe(" Food ");
				expect(storedCategory?.icon).toBeUndefined();
				expect(storedType?.name).toBe(" Essentials ");
				expect(storedType?.color).toBeUndefined();
			});
		} finally {
			await client.close();
		}
	});
	it("advertises the complete locally implemented catalog when all separate gates are enabled", async () => {
		const f = await fixture();
		vi.stubEnv("SPENDLY_MCP_CYCLE_WRITES_ENABLED", "true");
		vi.stubEnv("SPENDLY_MCP_EXPENSE_WRITES_ENABLED", "true");
		const client = await f.connect("write");
		try {
			const names = (await client.listTools()).tools.map((tool) => tool.name);
			expect(names).toContain("spendly_prepare_cycle_create");
			expect(names).toContain("spendly_prepare_expense_create");
			expect(names).toContain("spendly_prepare_category_operation");
			expect(names).toHaveLength(27);
		} finally {
			await client.close();
		}
	});
	it("returns usable legacy revisions for category and type edit preparation", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		try {
			const { category } = categoryDetailSchema.parse(
				(
					await client.callTool({
						arguments: { categoryId: f.categoryId },
						name: "spendly_get_category",
					})
				).structuredContent
			);
			const type = categoryTypeDetailSchema.parse(
				(
					await client.callTool({
						arguments: { categoryTypeId: f.categoryTypeId },
						name: "spendly_get_category_type",
					})
				).structuredContent
			).categoryType;
			expect(category.revision).toBe(1);
			expect(type.revision).toBe(1);
			const categoryEdit = await prepare(client, {
				categoryId: category.id,
				expectedRevision: category.revision,
				name: "Dining",
				operation: "update_category",
			});
			const typeEdit = await prepare(client, {
				categoryTypeId: type.id,
				color: null,
				expectedRevision: type.revision,
				operation: "update_type",
			});
			expect(categoryEdit.state).toBe("prepared");
			expect(typeEdit.state).toBe("prepared");
		} finally {
			await client.close();
		}
	});
	it("keeps category gates independent of expenses and requires write permission", async () => {
		const f = await fixture(false, true);
		const disabled = await f.connect("write");
		try {
			const names = (await disabled.listTools()).tools.map((tool) => tool.name);
			expect(names).toContain("spendly_list_expenses");
			expect(names).not.toContain("spendly_list_categories");
			expect(names).not.toContain("spendly_prepare_category_operation");
		} finally {
			await disabled.close();
		}
		vi.stubEnv("SPENDLY_MCP_CATEGORY_READS_ENABLED", "true");
		const reader = await f.connect("read");
		try {
			expect(
				(await reader.listTools()).tools.map((tool) => tool.name)
			).toContain("spendly_list_categories");
			expect(
				(
					await reader.callTool({
						arguments: { categoryId: f.categoryId },
						name: "spendly_get_category",
					})
				).isError
			).not.toBe(true);
			await expect(
				reader.callTool({
					arguments: { name: "Travel", operation: "create_type" },
					name: "spendly_prepare_category_operation",
				})
			).rejects.toThrow();
		} finally {
			await reader.close();
		}
		await f.t.run(async (ctx) => {
			expect(
				await ctx.db.query("mcp_category_operations").collect()
			).toHaveLength(0);
		});
	});
	it("distinguishes prior planned from actual and saves only explicitly requested exact actual spending", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		try {
			const source = categoryDetailSchema.parse(
				(
					await client.callTool({
						arguments: { categoryId: f.sourceCategoryId },
						name: "spendly_get_category",
					})
				).structuredContent
			);
			expect(source.category.plan).toMatchObject({
				amount: 50,
				currency: "USD",
			});
			expect(source.category.usage).toMatchObject({
				available: true,
				totals: [{ amount: 0.3, currency: "USD" }],
			});
			const suggestions = categoryPreviousPageSchema.parse(
				(
					await client.callTool({
						arguments: { currentCycleId: f.cycleId },
						name: "spendly_previous_category_suggestions",
					})
				).structuredContent
			);
			expect(suggestions.suggestions).toHaveLength(0);
			const proposed = await prepare(client, {
				categoryId: f.categoryId,
				currency: "USD",
				expectedRevision: 1,
				operation: "plan_from_actual",
				sourceCategoryId: f.sourceCategoryId,
				sourceCycleId: f.sourceCycleId,
			});
			expect(proposed.proposal.actual).toMatchObject({
				amount: 0.3,
				currency: "USD",
				cycle: { id: f.sourceCycleId },
			});
			const applied = await commit(client, proposed.operationId);
			expect(applied).toMatchObject({
				result: { actual: { amount: 0.3, currency: "USD" } },
				state: "committed",
			});
			await f.t.run(async (ctx) => {
				expect(await ctx.db.get(f.categoryId)).toMatchObject({
					lastModifiedSource: "mcp",
					order: 7,
					planCurrencySnapshot: "USD",
					plannedAmount: 0.3,
					revision: 2,
				});
				await ctx.db.patch(f.categoryId, { name: "Dining" });
			});
			expect(await commit(client, proposed.operationId)).toEqual(applied);
			const reader = await f.connect("read");
			try {
				expect(
					categoryStatusReceiptSchema.parse(
						(
							await reader.callTool({
								arguments: { operationId: proposed.operationId },
								name: "spendly_category_operation_status",
							})
						).structuredContent
					)
				).toEqual(applied);
			} finally {
				await reader.close();
			}
		} finally {
			await client.close();
		}
	});
	it("supports explicit clears, zero plans and hide/restore without reordering or losing spending", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		try {
			const edit = await prepare(client, {
				categoryId: f.categoryId,
				categoryTypeId: null,
				currency: "USD",
				expectedRevision: 1,
				icon: null,
				operation: "update_category",
				plannedAmount: 0,
			});
			expect(await commit(client, edit.operationId)).toMatchObject({
				state: "committed",
			});
			const hide = await prepare(client, {
				categoryId: f.categoryId,
				expectedRevision: 2,
				isHidden: true,
				operation: "set_category_hidden",
			});
			expect(await commit(client, hide.operationId)).toMatchObject({
				state: "committed",
			});
			const detail = categoryDetailSchema.parse(
				(
					await client.callTool({
						arguments: { categoryId: f.categoryId },
						name: "spendly_get_category",
					})
				).structuredContent
			);
			expect(detail.category).toMatchObject({
				categoryType: null,
				icon: null,
				isHidden: true,
				order: 7,
				plannedAmount: 0,
			});
			const restore = await prepare(client, {
				categoryId: f.categoryId,
				expectedRevision: 3,
				isHidden: false,
				operation: "set_category_hidden",
			});
			expect(await commit(client, restore.operationId)).toMatchObject({
				state: "committed",
			});
			const typeEdit = await prepare(client, {
				categoryTypeId: f.categoryTypeId,
				color: null,
				expectedRevision: 1,
				operation: "update_type",
			});
			expect(await commit(client, typeEdit.operationId)).toMatchObject({
				state: "committed",
			});
			const type = categoryTypeDetailSchema.parse(
				(
					await client.callTool({
						arguments: { categoryTypeId: f.categoryTypeId },
						name: "spendly_get_category_type",
					})
				).structuredContent
			);
			expect(type.categoryType).toMatchObject({
				color: null,
				name: "Essentials",
				order: 4,
			});
		} finally {
			await client.close();
		}
	});
	it("retains a separately committed type when the later category fails", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		try {
			const type = await prepare(client, {
				color: "#336699",
				name: "Travel",
				operation: "create_type",
			});
			const saved = categoryStatusReceiptSchema.parse(
				await commit(client, type.operationId)
			);
			if (!saved.result) {
				throw new Error("Expected committed type result");
			}
			const category = await prepare(client, {
				categoryTypeId: saved.result.entityId,
				currency: "USD",
				cycleId: f.cycleId,
				name: "Trips",
				operation: "create_category",
				plannedAmount: 0,
			});
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.cycleId, { name: "Changed in web" });
			});
			expect(await commit(client, category.operationId)).toMatchObject({
				errorCode: "REVISION_CONFLICT",
				state: "failed",
			});
			expect(await commit(client, type.operationId)).toEqual(saved);
			await f.t.run(async (ctx) => {
				expect(await ctx.db.query("category_types").collect()).toHaveLength(2);
				expect(
					(await ctx.db.query("categories").collect()).filter(
						(row) => row.name === "Trips"
					)
				).toHaveLength(0);
				expect(await ctx.db.query("expenses").collect()).toHaveLength(2);
			});
		} finally {
			await client.close();
		}
	});
	it("rejects mixed prior currency before preparation and never guesses missing historical currency", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		try {
			await f.t.run(async (ctx) => {
				const expense = await ctx.db.query("expenses").first();
				if (!expense) {
					throw new Error("Expected source expense");
				}
				await ctx.db.patch(expense._id, { currencySnapshot: "EUR" });
			});
			const response = await client.callTool({
				arguments: {
					categoryId: f.categoryId,
					currency: "USD",
					expectedRevision: 1,
					operation: "plan_from_actual",
					sourceCategoryId: f.sourceCategoryId,
					sourceCycleId: f.sourceCycleId,
				},
				name: "spendly_prepare_category_operation",
			});
			expect(response.isError).toBe(true);
			expect(response.structuredContent).toMatchObject({
				code: "MONEY_CURRENCY_MISMATCH",
			});
			await f.t.run(async (ctx) => {
				expect(
					await ctx.db.query("mcp_category_operations").collect()
				).toHaveLength(0);
				expect(await ctx.db.get(f.categoryId)).toMatchObject({
					planCurrencySnapshot: "USD",
					plannedAmount: 10,
				});
			});
		} finally {
			await client.close();
		}
	});
});
