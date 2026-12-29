import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import schema from "../schema";
import { modules } from "../test.setup";
import {
	cycleCopyBatchResultSchema,
	cycleCopyReceiptSchema,
	cycleCopyStatusReceiptSchema,
} from "./cycleCopyContracts";
import {
	expenseEditBatchResultSchema,
	expenseEditReceiptSchema,
	expenseEditStatusReceiptSchema,
} from "./expenseEditContracts";
import { sha256 } from "./oauth";

const RESOURCE = "https://some.convex.site/mcp";
afterEach(() => vi.unstubAllEnvs());
// Real local SDK/facade/private transactions with synthetic identities, not live-host evidence.
const fixture = async (edits = true, copies = true) => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	for (const phase of [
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
	]) {
		vi.stubEnv(`SPENDLY_MCP_${phase}_ENABLED`, "true");
	}
	vi.stubEnv("SPENDLY_MCP_EXPENSE_EDITS_ENABLED", edits ? "true" : "false");
	vi.stubEnv("SPENDLY_MCP_CYCLE_COPY_ENABLED", copies ? "true" : "false");
	const t = convexTest(schema, modules);
	const tokens = { read: "r".repeat(43), write: "w".repeat(43) };
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "revision-sdk-owner",
			createdAt: Date.now(),
			currency: "USD",
			email: "fixture@example.test",
			timezone: "UTC",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "revision-sdk",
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
		const accountTypeId = await ctx.db.insert("account_types", {
			balanceNature: "asset",
			createdAt: Date.now(),
			name: "Cash",
			normalizedName: "cash",
			order: 0,
			userId,
		});
		const oldAccountId = await ctx.db.insert("accounts", {
			accountTypeId,
			createdAt: Date.now(),
			currency: "USD",
			currentBalance: 0.3,
			isArchived: true,
			name: "Old archived",
			startingBalance: 0.5,
			userId,
		});
		const newAccountId = await ctx.db.insert("accounts", {
			accountTypeId,
			createdAt: Date.now(),
			currency: "USD",
			currentBalance: 0.3,
			name: "New active",
			startingBalance: 0.3,
			userId,
		});
		const cycleId = await ctx.db.insert("expense_cycles", {
			createdAt: Date.now(),
			endDate: "2026-02-01",
			name: "January",
			startDate: "2026-01-01",
			userId,
		});
		const nextCycleId = await ctx.db.insert("expense_cycles", {
			createdAt: Date.now(),
			endDate: "2026-03-01",
			name: "February",
			startDate: "2026-02-01",
			userId,
		});
		const typeId = await ctx.db.insert("category_types", {
			color: "#112233",
			createdAt: Date.now(),
			name: "Needs",
			order: 0,
			userId,
		});
		const categoryId = await ctx.db.insert("categories", {
			categoryTypeId: typeId,
			createdAt: Date.now(),
			cycleId,
			icon: "🍎",
			isHidden: true,
			name: "Food",
			order: 7,
			planCurrencySnapshot: "USD",
			plannedAmount: 0.1,
			userId,
		});
		const otherCategoryId = await ctx.db.insert("categories", {
			createdAt: Date.now(),
			cycleId,
			name: "Leisure",
			order: 9,
			userId,
		});
		const tagId = await ctx.db.insert("tags", {
			createdAt: Date.now(),
			name: "Work",
			userId,
		});
		const expenseId = await ctx.db.insert("expenses", {
			accountId: oldAccountId,
			amount: 0.2,
			categoryId,
			createdAt: Date.now(),
			createdSource: "web",
			currencySnapshot: "USD",
			cycleId,
			date: "2026-01-15",
			spentOn: "Lunch",
			tagIds: [tagId],
			userId,
		});
		const ledgerId = await ctx.db.insert("account_transactions", {
			accountId: oldAccountId,
			amount: -0.2,
			balanceAfter: 0.3,
			createdAt: Date.now(),
			currencySnapshot: "USD",
			date: "2026-01-15",
			expenseId,
			source: "mcp",
			type: "expense",
			userId,
		});
		return {
			categoryId,
			cycleId,
			expenseId,
			ledgerId,
			newAccountId,
			nextCycleId,
			oldAccountId,
			otherCategoryId,
			tagId,
			typeId,
			userId,
		};
	});
	const connect = async (role: "read" | "write") => {
		const client = new Client(
			{ name: "revision-sdk", version: "1.0.0" },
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
const prepareEdit = async (client: Client, input: Record<string, unknown>) =>
	expenseEditReceiptSchema.parse(
		(
			await client.callTool({
				arguments: input,
				name: "spendly_prepare_expense_edit",
			})
		).structuredContent
	);
const commitEdit = async (
	client: Client,
	operationId: string,
	acknowledgedWarnings?: string[]
) =>
	expenseEditBatchResultSchema.parse(
		(
			await client.callTool({
				arguments: {
					operations: [
						{
							operationId,
							...(acknowledgedWarnings ? { acknowledgedWarnings } : {}),
						},
					],
				},
				name: "spendly_commit_expense_edits",
			})
		).structuredContent
	).results[0];
const prepareCopy = async (client: Client, input: Record<string, unknown>) =>
	cycleCopyReceiptSchema.parse(
		(
			await client.callTool({
				arguments: input,
				name: "spendly_prepare_cycle_copy",
			})
		).structuredContent
	);
const commitCopy = async (client: Client, operationId: string) =>
	cycleCopyBatchResultSchema.parse(
		(
			await client.callTool({
				arguments: { operationIds: [operationId] },
				name: "spendly_commit_cycle_copies",
			})
		).structuredContent
	).results[0];
describe("Phase 7 expense-edit and cycle-copy SDK integration", () => {
	it("keeps new gates independent and advertises the complete 47-tool catalog", async () => {
		const f = await fixture(false, false);
		const disabled = await f.connect("write");
		try {
			const names = (await disabled.listTools()).tools.map((tool) => tool.name);
			expect(names).toContain("spendly_prepare_expense_create");
			expect(names).not.toContain("spendly_prepare_expense_edit");
			expect(names).not.toContain("spendly_prepare_cycle_copy");
		} finally {
			await disabled.close();
		}
		vi.stubEnv("SPENDLY_MCP_EXPENSE_EDITS_ENABLED", "true");
		vi.stubEnv("SPENDLY_MCP_CYCLE_COPY_ENABLED", "true");
		const all = await f.connect("write");
		try {
			expect((await all.listTools()).tools).toHaveLength(47);
		} finally {
			await all.close();
		}
		const reader = await f.connect("read");
		try {
			await expect(
				reader.callTool({
					arguments: {
						expectedRevision: 1,
						expenseId: f.expenseId,
						note: null,
					},
					name: "spendly_prepare_expense_edit",
				})
			).rejects.toThrow();
			await expect(
				reader.callTool({
					arguments: {
						endDate: "2026-04-01",
						name: "No permission",
						selection: { mode: "none" },
						sourceCycleId: f.cycleId,
						startDate: "2026-03-01",
					},
					name: "spendly_prepare_cycle_copy",
				})
			).rejects.toThrow();
		} finally {
			await reader.close();
		}
	});
	it("moves money atomically with exact archived-account refund and active debit, and replays the original outcome", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		try {
			const edit = await prepareEdit(client, {
				accountId: f.newAccountId,
				amount: 0.1,
				expectedRevision: 1,
				expenseId: f.expenseId,
				note: null,
				tagIds: [],
			});
			expect(edit.proposal.financial).toBe(true);
			const saved = await commitEdit(client, edit.operationId);
			expect(saved).toMatchObject({ state: "committed" });
			await f.t.run(async (ctx) => {
				expect(await ctx.db.get(f.oldAccountId)).toMatchObject({
					currentBalance: 0.5,
					revision: 2,
				});
				expect(await ctx.db.get(f.newAccountId)).toMatchObject({
					currentBalance: 0.2,
					revision: 2,
				});
				const expense = await ctx.db.get(f.expenseId);
				expect(expense).toMatchObject({
					accountId: f.newAccountId,
					amount: 0.1,
					categoryId: f.categoryId,
					currencySnapshot: "USD",
					date: "2026-01-15",
					revision: 2,
				});
				expect(expense?.spentOn).toBeUndefined();
				expect(expense?.tagIds ?? []).toEqual([]);
				const ledger = await ctx.db.query("account_transactions").collect();
				expect(ledger).toHaveLength(3);
				expect(
					ledger.find(
						(row) => row.accountId === f.oldAccountId && row._id !== f.ledgerId
					)
				).toMatchObject({ amount: 0.2, currencySnapshot: "USD" });
				expect(
					ledger.find((row) => row.accountId === f.newAccountId)
				).toMatchObject({ amount: -0.1, currencySnapshot: "USD" });
				await ctx.db.patch(f.expenseId, { spentOn: "Changed later" });
			});
			expect(await commitEdit(client, edit.operationId)).toEqual(saved);
			const reader = await f.connect("read");
			try {
				const recovered = expenseEditStatusReceiptSchema.parse(
					(
						await reader.callTool({
							arguments: { operationId: edit.operationId },
							name: "spendly_expense_edit_status",
						})
					).structuredContent
				);
				expect(recovered).toMatchObject({
					result: { changed: true, expenseId: f.expenseId, revision: 2 },
					state: "committed",
				});
				expect(recovered.result?.ledgerTransactionIds).toHaveLength(2);
			} finally {
				await reader.close();
			}
		} finally {
			await client.close();
		}
	});
	it("requires explicit category intent and adds dated corrections without rewriting prior entries", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		try {
			const rejected = await client.callTool({
				arguments: {
					date: "2026-02-15",
					expectedRevision: 1,
					expenseId: f.expenseId,
				},
				name: "spendly_prepare_expense_edit",
			});
			expect(rejected.isError).toBe(true);
			const before = await f.t.run(
				async (ctx) => await ctx.db.query("account_transactions").collect()
			);
			const edit = await prepareEdit(client, {
				categoryId: null,
				date: "2026-02-15",
				expectedRevision: 1,
				expenseId: f.expenseId,
			});
			expect(await commitEdit(client, edit.operationId)).toMatchObject({
				state: "committed",
			});
			await f.t.run(async (ctx) => {
				const expense = await ctx.db.get(f.expenseId);
				expect(expense).toMatchObject({
					accountId: f.oldAccountId,
					amount: 0.2,
					cycleId: f.nextCycleId,
					date: "2026-02-15",
				});
				expect(expense?.categoryId).toBeUndefined();
				const after = await ctx.db.query("account_transactions").collect();
				expect(after.slice(0, before.length)).toEqual(before);
				expect(after.slice(before.length)).toMatchObject([
					{ amount: 0.2, date: "2026-01-15" },
					{ amount: -0.2, date: "2026-02-15" },
				]);
				expect((await ctx.db.get(f.oldAccountId))?.currentBalance).toBe(0.3);
			});
		} finally {
			await client.close();
		}
	});
	it("refuses an unverified original debit and keeps negative-balance review retry-safe", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		try {
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.ledgerId, { currencySnapshot: undefined });
			});
			expect(
				(
					await client.callTool({
						arguments: {
							accountId: null,
							expectedRevision: 1,
							expenseId: f.expenseId,
						},
						name: "spendly_prepare_expense_edit",
					})
				).isError
			).toBe(true);
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.ledgerId, { currencySnapshot: "USD" });
			});
			const edit = await prepareEdit(client, {
				amount: 1,
				expectedRevision: 1,
				expenseId: f.expenseId,
			});
			expect(await commitEdit(client, edit.operationId)).toMatchObject({
				errorCode: "WARNING_REVIEW_REQUIRED",
				state: "prepared",
			});
			expect(
				await commitEdit(client, edit.operationId, ["NEGATIVE_BALANCE"])
			).toMatchObject({ state: "committed" });
			await f.t.run(async (ctx) => {
				expect((await ctx.db.get(f.oldAccountId))?.currentBalance).toBe(-0.5);
			});
		} finally {
			await client.close();
		}
	});
	it("distinguishes copy-all, none and subset and preserves selected configuration and plan units", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		try {
			const all = await prepareCopy(client, {
				copyPlans: true,
				currency: "USD",
				endDate: "2026-04-01",
				name: "All copied",
				selection: { mode: "all" },
				sourceCycleId: f.cycleId,
				startDate: "2026-03-01",
			});
			const saved = await commitCopy(client, all.operationId);
			expect(saved).toMatchObject({
				result: { copiedCount: 2 },
				state: "committed",
			});
			const none = await prepareCopy(client, {
				endDate: "2026-05-01",
				name: "Nothing copied",
				selection: { mode: "none" },
				sourceCycleId: f.cycleId,
				startDate: "2026-04-01",
			});
			expect(await commitCopy(client, none.operationId)).toMatchObject({
				result: { copiedCount: 0 },
				state: "committed",
			});
			const subset = await prepareCopy(client, {
				copyPlans: false,
				currency: "USD",
				endDate: "2026-06-01",
				name: "Subset copied",
				overrides: [
					{
						currency: "USD",
						icon: null,
						isHidden: false,
						name: "Override",
						order: 3,
						plannedAmount: 0,
						sourceCategoryId: f.categoryId,
						typeId: null,
					},
				],
				selection: { categoryIds: [f.categoryId], mode: "subset" },
				sourceCycleId: f.cycleId,
				startDate: "2026-05-01",
			});
			expect(await commitCopy(client, subset.operationId)).toMatchObject({
				result: { copiedCount: 1 },
				state: "committed",
			});
			await f.t.run(async (ctx) => {
				const cycles = await ctx.db.query("expense_cycles").collect();
				const allCycle = cycles.find((row) => row.name === "All copied");
				const subsetCycle = cycles.find((row) => row.name === "Subset copied");
				if (!(allCycle && subsetCycle)) {
					throw new Error("Expected copied cycles");
				}
				const copied = await ctx.db
					.query("categories")
					.withIndex("by_cycleId", (q) => q.eq("cycleId", allCycle._id))
					.collect();
				expect(copied.find((row) => row.name === "Food")).toMatchObject({
					categoryTypeId: f.typeId,
					createdSource: "mcp",
					icon: "🍎",
					isHidden: true,
					order: 7,
					planCurrencySnapshot: "USD",
					plannedAmount: 0.1,
				});
				const selected = await ctx.db
					.query("categories")
					.withIndex("by_cycleId", (q) => q.eq("cycleId", subsetCycle._id))
					.collect();
				expect(selected).toHaveLength(1);
				expect(selected[0]).toMatchObject({
					isHidden: false,
					name: "Override",
					order: 3,
					planCurrencySnapshot: "USD",
					plannedAmount: 0,
				});
				expect(selected[0].icon).toBeUndefined();
				expect(selected[0].categoryTypeId).toBeUndefined();
				expect(await ctx.db.query("expenses").collect()).toHaveLength(1);
				expect(await ctx.db.query("category_types").collect()).toHaveLength(1);
			});
			expect(await commitCopy(client, all.operationId)).toEqual(saved);
			const reader = await f.connect("read");
			try {
				const recovered = cycleCopyStatusReceiptSchema.parse(
					(
						await reader.callTool({
							arguments: { operationId: all.operationId },
							name: "spendly_cycle_copy_status",
						})
					).structuredContent
				);
				expect(recovered.result?.cycleId).toBe(
					"result" in saved ? saved.result?.cycleId : undefined
				);
			} finally {
				await reader.close();
			}
		} finally {
			await client.close();
		}
	});
	it("fails changed source snapshots and rejects unknown or incompatible copied plans", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		try {
			const copy = await prepareCopy(client, {
				copyPlans: true,
				currency: "USD",
				endDate: "2026-04-01",
				name: "Stale copy",
				selection: { mode: "all" },
				sourceCycleId: f.cycleId,
				startDate: "2026-03-01",
			});
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.categoryId, { plannedAmount: 0.2 });
			});
			expect(await commitCopy(client, copy.operationId)).toMatchObject({
				errorCode: "REVISION_CONFLICT",
				state: "failed",
			});
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.categoryId, { planCurrencySnapshot: undefined });
			});
			expect(
				(
					await client.callTool({
						arguments: {
							copyPlans: true,
							currency: "USD",
							endDate: "2026-04-01",
							name: "Unknown plan",
							selection: { mode: "all" },
							sourceCycleId: f.cycleId,
							startDate: "2026-03-01",
						},
						name: "spendly_prepare_cycle_copy",
					})
				).isError
			).toBe(true);
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.categoryId, { planCurrencySnapshot: "EUR" });
			});
			expect(
				(
					await client.callTool({
						arguments: {
							copyPlans: true,
							currency: "USD",
							endDate: "2026-04-01",
							name: "Mismatched plan",
							selection: { mode: "all" },
							sourceCycleId: f.cycleId,
							startDate: "2026-03-01",
						},
						name: "spendly_prepare_cycle_copy",
					})
				).isError
			).toBe(true);
			await f.t.run(async (ctx) => {
				expect(await ctx.db.query("expense_cycles").collect()).toHaveLength(2);
				expect(await ctx.db.query("categories").collect()).toHaveLength(2);
			});
		} finally {
			await client.close();
		}
	});
});
