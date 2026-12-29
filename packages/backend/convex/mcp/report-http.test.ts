import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { makeFunctionReference } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { forEachSequential } from "../lib/async";
import schema from "../schema";
import { modules } from "../test.setup";
import { accountLedgerPageSchema } from "./accountReadContracts";
import { categoryDetailSchema } from "./categoryReadContracts";
import type { CycleMoneyReview } from "./cycleMoneyReviewContracts";
import { expenseDetailSchema, expensePageSchema } from "./expenseReadContracts";
import {
	expenseWriteBatchResultSchema,
	expenseWriteReceiptSchema,
} from "./expenseWriteContracts";
import { sha256 } from "./oauth";
import {
	presentedPreferenceReceiptSchema,
	presentedPreferenceStatusSchema,
} from "./preferenceContracts";
import {
	categoryReportSchema,
	cycleComparisonSchema,
	cycleCurrencyReviewSchema,
	cycleReportSchema,
	expenseReportSchema,
} from "./reportContracts";

const RESOURCE = "https://some.convex.site/mcp";
afterEach(() => vi.unstubAllEnvs());
// Local real SDK/facade/private functions with synthetic identities, not actual host acceptance.
const fixture = async (
	reports = true,
	preferences = true,
	currency = "USD"
) => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	for (const phase of [
		"CYCLE_READS",
		"EXPENSE_READS",
		"CATEGORY_READS",
		"ACCOUNT_READS",
		"TAG_READS",
	]) {
		vi.stubEnv(`SPENDLY_MCP_${phase}_ENABLED`, "true");
	}
	vi.stubEnv("SPENDLY_MCP_REPORTS_ENABLED", reports ? "true" : "false");
	vi.stubEnv(
		"SPENDLY_MCP_PREFERENCES_WRITES_ENABLED",
		preferences ? "true" : "false"
	);
	const t = convexTest(schema, modules);
	const tokens = { read: "r".repeat(43), write: "w".repeat(43) };
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "report-sdk-owner",
			createdAt: Date.now(),
			currency,
			email: "fixture@example.test",
			timezone: "UTC",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "report-sdk",
			createdAt: Date.now(),
			name: "Fixture",
			redirectUris: ["https://client.test/callback"],
		});
		await forEachSequential(["read", "write"] as const, async (role) => {
			const scopes =
				role === "read"
					? ["spendly:read" as const]
					: ["spendly:read" as const, "spendly:write" as const];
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
			createdAt: Date.now(),
			name: "Needs",
			order: 0,
			userId,
		});
		const categoryId = await ctx.db.insert("categories", {
			categoryTypeId: typeId,
			createdAt: Date.now(),
			cycleId,
			isHidden: true,
			name: "Food",
			order: 0,
			planCurrencySnapshot: currency,
			plannedAmount: 0.1,
			userId,
		});
		const duplicateCategoryId = await ctx.db.insert("categories", {
			createdAt: Date.now(),
			cycleId,
			name: " food ",
			order: 1,
			planCurrencySnapshot: currency,
			plannedAmount: 0,
			userId,
		});
		await ctx.db.insert("categories", {
			createdAt: Date.now(),
			cycleId,
			name: "Housing",
			order: 2,
			userId,
		});
		const nextCategoryId = await ctx.db.insert("categories", {
			createdAt: Date.now(),
			cycleId: nextCycleId,
			name: "Food",
			order: 0,
			planCurrencySnapshot: currency,
			plannedAmount: 0.5,
			userId,
		});
		await ctx.db.insert("categories", {
			createdAt: Date.now(),
			cycleId: nextCycleId,
			name: "Work",
			order: 1,
			userId,
		});
		const expenseId = await ctx.db.insert("expenses", {
			amount: 0.2,
			categoryId,
			createdAt: Date.now(),
			currencySnapshot: currency,
			cycleId,
			date: "2026-01-10",
			spentOn: "Lunch",
			userId,
		});
		await ctx.db.insert("expenses", {
			amount: 0.1,
			createdAt: Date.now(),
			currencySnapshot: currency,
			cycleId,
			date: "2026-01-11",
			userId,
		});
		await ctx.db.insert("expenses", {
			amount: 0.1,
			categoryId: duplicateCategoryId,
			createdAt: Date.now(),
			currencySnapshot: currency,
			date: "2026-01-12",
			userId,
		});
		await ctx.db.insert("expenses", {
			amount: 0.3,
			categoryId: nextCategoryId,
			createdAt: Date.now(),
			currencySnapshot: currency,
			cycleId: nextCycleId,
			date: "2026-02-10",
			userId,
		});
		await ctx.db.insert("expenses", {
			amount: 0.1,
			createdAt: Date.now(),
			currencySnapshot: currency,
			cycleId: nextCycleId,
			date: "2026-02-11",
			userId,
		});
		const accountTypeId = await ctx.db.insert("account_types", {
			balanceNature: "asset",
			createdAt: Date.now(),
			name: "Cash",
			normalizedName: "cash",
			order: 0,
			userId,
		});
		const accountId = await ctx.db.insert("accounts", {
			accountTypeId,
			createdAt: Date.now(),
			currency,
			currentBalance: 2,
			name: "Cash",
			startingBalance: 2,
			userId,
		});
		await ctx.db.insert("account_transactions", {
			accountId,
			amount: 2,
			balanceAfter: 2,
			createdAt: Date.now(),
			currencySnapshot: currency,
			date: "2026-01-01",
			type: "opening_balance",
			userId,
		});
		return {
			accountId,
			categoryId,
			cycleId,
			duplicateCategoryId,
			expenseId,
			nextCategoryId,
			nextCycleId,
			userId,
		};
	});
	const connect = async (role: "read" | "write") => {
		const client = new Client(
			{ name: "report-sdk", version: "1.0.0" },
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
	const money = async () =>
		await t.run(async (ctx) => ({
			accounts: await ctx.db.query("accounts").collect(),
			expenses: await ctx.db.query("expenses").collect(),
			ledger: await ctx.db.query("account_transactions").collect(),
			plans: await ctx.db.query("categories").collect(),
		}));
	const owner = t.withIdentity({ subject: "report-sdk-owner" });
	return { t, ...ids, connect, money, owner };
};
const callStructured = async (
	client: Client,
	name: string,
	args: Record<string, unknown>
) => (await client.callTool({ arguments: args, name })).structuredContent;
const prepare = async (client: Client, input: Record<string, unknown>) =>
	presentedPreferenceReceiptSchema.parse(
		await callStructured(client, "spendly_prepare_preferences", input)
	);
const preferenceStatus = async (client: Client, operationId: string) =>
	presentedPreferenceStatusSchema.parse(
		await callStructured(client, "spendly_preferences_status", { operationId })
	);
const summaries = z.strictObject({
	results: z.array(
		z.strictObject({
			errorCode: z.string().nullable(),
			operationId: z.string(),
			state: z.string(),
		})
	),
});
const commit = async (client: Client, operationId: string) =>
	summaries.parse(
		(
			await client.callTool({
				arguments: { operationIds: [operationId] },
				name: "spendly_commit_preferences",
			})
		).structuredContent
	).results[0];
const readCategoryBudget = async (client: Client, categoryId: string) =>
	categoryReportSchema.parse(
		(
			await client.callTool({
				arguments: { categoryId, referenceDate: "2026-01-15" },
				name: "spendly_category_report",
			})
		).structuredContent
	);

describe("F060 category budget metrics over SDK/HTTP", () => {
	it.each(["web", "cli"] as const)(
		"shows the 40%% Groceries budget, then recomputes it after %s expense and plan edits",
		async (surface) => {
			const f = await fixture();
			vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://clerk.test");
			const owner = f.t.withIdentity({
				azp: "https://spendly.test",
				issuer: "https://clerk.test",
				subject: "report-sdk-owner",
			});
			await owner.mutation(api.users.updateCurrency, { currency: "INR" });
			const { categoryId, expenseId } = await f.t.run(async ({ db }) => {
				const id = await db.insert("categories", {
					createdAt: Date.now(),
					cycleId: f.cycleId,
					name: "Groceries",
					order: 3,
					planCurrencySnapshot: "INR",
					plannedAmount: 5000,
					userId: f.userId,
				});
				const expense = {
					categoryId: id,
					createdAt: Date.now(),
					currencySnapshot: "INR",
					cycleId: f.cycleId,
					userId: f.userId,
				};
				const first = await db.insert("expenses", {
					...expense,
					amount: 1250,
					date: "2026-01-01",
				});
				await db.insert("expenses", {
					...expense,
					amount: 750,
					date: "2026-01-31",
				});
				return { categoryId: id, expenseId: first };
			});
			const client = await f.connect("read");
			try {
				const beforeRead = await f.money();
				const report = await readCategoryBudget(client, categoryId);
				expect(report.category).toMatchObject({
					cycle: { id: f.cycleId, name: "January" },
					id: categoryId,
					name: "Groceries",
				});
				expect(report.coverage.full).toBe(true);
				expect(report.actualAndPlan).toMatchObject({
					expenseCount: 2,
					groups: [
						{
							budgetStatus: "under_budget",
							currency: "INR",
							planned: 5000,
							progressPercent: 40,
							remaining: 3000,
							spent: 2000,
						},
					],
				});
				expect(await f.money()).toEqual(beforeRead);
				const web = await owner.query(api.aggregations.getCycleSummary, {
					cycleId: f.cycleId,
				});
				expect(
					web.categoryStats.find((row) => row.categoryId === categoryId)
				).toMatchObject({
					diff: 3000,
					planned: 5000,
					progress: 40,
					spent: 2000,
				});
				const cli = await owner.query(api.cli.v1.resources.getSummary, {
					cycleId: f.cycleId,
					today: "2026-01-15",
				});
				expect(
					cli.categories.find((row) => row.categoryId === categoryId)
				).toMatchObject({
					difference: 3000,
					planned: 5000,
					progressPercent: 40,
					spent: 2000,
				});
				if (surface === "web") {
					await owner.mutation(api.expenses.update, {
						amount: 5250,
						id: expenseId,
					});
				} else {
					await owner.mutation(api.cli.v1.expenses.update, {
						amount: 5250,
						expectedRevision: 1,
						expenseId,
						idempotencyKey: "f060-expense",
					});
				}
				const afterExpense = await readCategoryBudget(client, categoryId);
				expect(afterExpense.actualAndPlan.groups).toMatchObject([
					{
						currency: "INR",
						planned: 5000,
						progressPercent: 120,
						remaining: -1000,
						spent: 6000,
					},
				]);
				if (surface === "web") {
					await owner.mutation(api.categories.update, {
						id: categoryId,
						plannedAmount: 4000,
					});
				} else {
					const input = { categoryId, plannedAmount: 4000 };
					const preview = await owner.query(
						api.cli.v1.resources.previewCategoryEdit,
						input
					);
					await owner.mutation(api.cli.v1.resources.editCategory, {
						...input,
						expectedEditSnapshot: preview.editSnapshot,
						idempotencyKey: "f060-plan",
					});
				}
				const afterPlan = await readCategoryBudget(client, categoryId);
				expect(afterPlan.actualAndPlan.groups).toMatchObject([
					{
						budgetStatus: "overspent",
						currency: "INR",
						over: 2000,
						planned: 4000,
						progressPercent: 150,
						remaining: -2000,
						spent: 6000,
					},
				]);
			} finally {
				await client.close();
			}
		}
	);

	it("keeps category amounts recorded in USD after native displays switch to an INR label", async () => {
		const f = await fixture();
		vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://clerk.test");
		const owner = f.t.withIdentity({
			azp: "https://spendly.test",
			issuer: "https://clerk.test",
			subject: "report-sdk-owner",
		});
		const client = await f.connect("read");
		try {
			const before = await readCategoryBudget(client, f.categoryId);
			expect(before.actualAndPlan.groups).toMatchObject([
				{
					currency: "USD",
					planned: 0.1,
					progressPercent: 200,
					remaining: -0.1,
					spent: 0.2,
				},
			]);
			await owner.mutation(api.users.updateCurrency, { currency: "INR" });
			expect(await owner.query(api.users.get, {})).toMatchObject({
				currency: "INR",
			});
			expect(
				await owner.query(api.cli.v1.context.get, { date: "2026-01-15" })
			).toMatchObject({ currency: "INR" });
			const after = await readCategoryBudget(client, f.categoryId);
			expect(after.actualAndPlan).toEqual(before.actualAndPlan);
			expect(after.moneySource).toBe(
				"persisted_expense_and_plan_snapshots_only"
			);
		} finally {
			await client.close();
		}
	});
});

describe("Phase 9 report and preference SDK integration", () => {
	it("keeps reports/preferences independent and advertises all 57 tools under their own flags", async () => {
		const f = await fixture(false, false);
		const off = await f.connect("write");
		try {
			expect(
				(await off.listTools()).tools.map((tool) => tool.name)
			).not.toContain("spendly_cycle_report");
		} finally {
			await off.close();
		}
		vi.stubEnv("SPENDLY_MCP_REPORTS_ENABLED", "true");
		vi.stubEnv("SPENDLY_MCP_PREFERENCES_WRITES_ENABLED", "true");
		for (const phase of [
			"CYCLE_WRITES",
			"EXPENSE_WRITES",
			"CATEGORY_WRITES",
			"ACCOUNT_WRITES",
			"TAG_WRITES",
			"EXPENSE_EDITS",
			"CYCLE_COPY",
			"HIGH_IMPACT",
		]) {
			vi.stubEnv(`SPENDLY_MCP_${phase}_ENABLED`, "true");
		}
		const all = await f.connect("write");
		try {
			expect((await all.listTools()).tools).toHaveLength(57);
		} finally {
			await all.close();
		}
	});
	it.each(["web", "cli"] as const)(
		"reads INR 1800 remaining for Groceries created through %s, not the whole-cycle remainder",
		async (surface) => {
			const f = await fixture();
			vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://clerk.test");
			const owner = f.t.withIdentity({
				azp: "https://spendly.test",
				issuer: "https://clerk.test",
				subject: "report-sdk-owner",
			});
			await owner.mutation(api.users.updateCurrency, { currency: "INR" });
			const input = {
				cycleId: f.cycleId,
				name: "Groceries",
				plannedAmount: 3000,
			};
			const categoryId = await (async () => {
				if (surface === "web") {
					const category = await owner.mutation(api.categories.create, input);
					if (!category) {
						throw new Error("Category creation returned no category");
					}
					await owner.mutation(api.expenses.create, {
						accountId: null,
						amount: 1200,
						categoryId: category._id,
						date: "2026-01-15",
					});
					return category._id;
				}
				const category = await owner.mutation(
					api.cli.v1.resources.createCategory,
					{ ...input, idempotencyKey: "f002-groceries-plan" }
				);
				await owner.mutation(api.cli.v1.expenses.create, {
					accountId: null,
					amount: 1200,
					categoryId: category.id,
					date: "2026-01-15",
					idempotencyKey: "f002-groceries-expense",
				});
				return category.id;
			})();
			const client = await f.connect("read");
			try {
				const category = categoryReportSchema.parse(
					(
						await client.callTool({
							arguments: { categoryId, referenceDate: "2026-01-15" },
							name: "spendly_category_report",
						})
					).structuredContent
				);
				expect(category.actualAndPlan.groups).toEqual([
					expect.objectContaining({
						currency: "INR",
						planned: 3000,
						remaining: 1800,
						spent: 1200,
					}),
				]);
				const cycle = cycleReportSchema.parse(
					(
						await client.callTool({
							arguments: {
								cycleId: f.cycleId,
								query: "Groceries",
								referenceDate: "2026-01-15",
							},
							name: "spendly_cycle_report",
						})
					).structuredContent
				);
				expect(cycle.rows).toEqual([
					expect.objectContaining({
						key: categoryId,
						metrics: category.actualAndPlan,
						sourceCategoryIds: [categoryId],
					}),
				]);
				expect(cycle.totals.groups).toHaveLength(2);
				expect(cycle.moneySource).toBe(
					"persisted_expense_and_plan_snapshots_only"
				);
				expect(cycle.ownerConfirmation).toBeUndefined();
			} finally {
				await client.close();
			}
		}
	);
	it.each(["web", "cli"] as const)(
		"answers INR 12000 of 15000 spent on Essentials created through %s, matching native type summaries",
		async (surface) => {
			const f = await fixture();
			vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://clerk.test");
			const owner = f.t.withIdentity({
				azp: "https://spendly.test",
				issuer: "https://clerk.test",
				subject: "report-sdk-owner",
			});
			await owner.mutation(api.users.updateCurrency, { currency: "INR" });
			const createType = async () => {
				if (surface === "cli") {
					const type = await owner.mutation(
						api.cli.v1.resources.createCategoryType,
						{ idempotencyKey: "f003-type", name: "Essentials" }
					);
					return type.id;
				}
				const type = await owner.mutation(api.categories.createType, {
					name: "Essentials",
				});
				if (!type) {
					throw new Error("Type creation returned no type");
				}
				return type._id;
			};
			const typeId = await createType();
			const createCategory = async (name: string, plannedAmount: number) => {
				const input = {
					categoryTypeId: typeId,
					cycleId: f.cycleId,
					name,
					plannedAmount,
				};
				if (surface === "cli") {
					const category = await owner.mutation(
						api.cli.v1.resources.createCategory,
						{ ...input, idempotencyKey: `f003-category-${name}` }
					);
					return category.id;
				}
				const category = await owner.mutation(api.categories.create, input);
				if (!category) {
					throw new Error("Category creation returned no category");
				}
				return category._id;
			};
			const categoryIds: string[] = [];
			await forEachSequential(
				[
					{ name: "Groceries", planned: 5000, spent: 2000 },
					{ name: "Rent", planned: 10_000, spent: 10_000 },
				],
				async ({ name, planned, spent }) => {
					const categoryId = await createCategory(name, planned);
					categoryIds.push(categoryId);
					const expense = {
						accountId: null,
						amount: spent,
						categoryId,
						date: "2026-01-15",
					};
					if (surface === "cli") {
						await owner.mutation(api.cli.v1.expenses.create, {
							...expense,
							idempotencyKey: `f003-expense-${name}`,
						});
					} else {
						await owner.mutation(api.expenses.create, expense);
					}
				}
			);
			const client = await f.connect("read");
			try {
				const report = cycleReportSchema.parse(
					(
						await client.callTool({
							arguments: {
								breakdown: "type",
								cycleId: f.cycleId,
								query: "Essentials",
								referenceDate: "2026-01-15",
							},
							name: "spendly_cycle_report",
						})
					).structuredContent
				);
				expect(report.rows).toEqual([
					expect.objectContaining({
						key: typeId,
						kind: "type",
						metrics: expect.objectContaining({
							groups: [
								expect.objectContaining({
									currency: "INR",
									planned: 15_000,
									remaining: 3000,
									spent: 12_000,
								}),
							],
							planState: "complete",
						}),
						name: "Essentials",
						sourceCategoryIds: categoryIds,
					}),
				]);
				expect(report.coverage.full).toBe(true);
				expect(report.moneySource).toBe(
					"persisted_expense_and_plan_snapshots_only"
				);
			} finally {
				await client.close();
			}
			const native = { totalPlanned: 15_000, totalSpent: 12_000 };
			const web = await owner.query(api.aggregations.getCycleSummary, {
				cycleId: f.cycleId,
			});
			expect(web.typeStats.find((row) => row.typeId === typeId)).toMatchObject(
				native
			);
			const cli = await owner.query(api.cli.v1.resources.getSummary, {
				cycleId: f.cycleId,
				today: "2026-01-15",
			});
			expect(cli.types.find((row) => row.typeId === typeId)).toMatchObject(
				native
			);
		}
	);
	it("reports exact full-source totals including hidden, uncategorized and category-only spending without clipping", async () => {
		const f = await fixture();
		const client = await f.connect("read");
		try {
			const report = cycleReportSchema.parse(
				(
					await client.callTool({
						arguments: {
							cycleId: f.cycleId,
							referenceDate: "2026-01-15",
							sort: "spent_desc",
							sortCurrency: "USD",
						},
						name: "spendly_cycle_report",
					})
				).structuredContent
			);
			expect(report.coverage.full).toBe(true);
			expect(report.totals).toMatchObject({
				expenseCount: 3,
				plannedCategoryCount: 2,
			});
			expect(report.totals.groups).toEqual([
				expect.objectContaining({
					currency: "USD",
					over: 0.3,
					planned: 0.1,
					progressPercent: 400,
					remaining: -0.3,
					spent: 0.4,
				}),
			]);
			expect(
				report.rows.find((row) => row.sourceCategoryIds.includes(f.categoryId))
			).toMatchObject({
				isHidden: true,
				metrics: {
					groups: [expect.objectContaining({ progressPercent: 200 })],
				},
			});
			expect(
				report.rows.find((row) => row.kind === "uncategorized")?.metrics
					.groups[0].spent
			).toBe(0.1);
			expect(report.cycle.url).toBe(`https://spendly.test/cycles/${f.cycleId}`);
			expect(
				report.recentActivity.find((row) => row.id === f.expenseId)?.url
			).toBe(`https://spendly.test/expenses/${f.expenseId}`);
			const expenses = expenseReportSchema.parse(
				(
					await client.callTool({
						arguments: { cycleId: f.cycleId, referenceDate: "2026-01-15" },
						name: "spendly_expense_report",
					})
				).structuredContent
			);
			expect(expenses.totals.expenseCount).toBe(3);
			expect(expenses.totals.groups[0].spent).toBe(0.4);
		} finally {
			await client.close();
		}
	});
	it("answers the fictional Groceries 500 + 300 + 200 flow with a complete total, not a loaded page sum", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.categoryId, { name: "Groceries" });
			// List scans validate even unmatched rows and require explicit cycles
			// on categorized expenses. Legacy report support is tested separately.
			const legacy = await ctx.db
				.query("expenses")
				.withIndex("by_categoryId", (q) =>
					q.eq("categoryId", f.duplicateCategoryId)
				)
				.first();
			if (legacy) {
				await ctx.db.patch(legacy._id, { cycleId: f.cycleId });
			}
			await forEachSequential(
				[
					{ amount: 500, date: "2026-01-20", matches: true },
					{ amount: 999, date: "2026-01-19", matches: false },
					{ amount: 300, date: "2026-01-18", matches: true },
					{ amount: 888, date: "2026-01-17", matches: false },
					{ amount: 200, date: "2026-01-16", matches: true },
				],
				async ({ amount, date, matches }) => {
					await ctx.db.insert("expenses", {
						amount,
						categoryId: matches ? f.categoryId : undefined,
						createdAt: 1,
						currencySnapshot: "INR",
						cycleId: f.cycleId,
						date,
						spentOn: matches ? "Market" : "Other",
						userId: f.userId,
					});
				}
			);
		});
		const filters = {
			categoryId: f.categoryId,
			cycleId: f.cycleId,
			fromDate: "2026-01-16",
			toDate: "2026-01-21",
		};
		const before = await f.money();
		const client = await f.connect("read");
		try {
			const result = await client.callTool({
				arguments: {
					...filters,
					includeRecent: false,
					referenceDate: "2026-01-20",
				},
				name: "spendly_expense_report",
			});
			expect(result.isError).not.toBe(true);
			const report = expenseReportSchema.parse(result.structuredContent);
			expect(report).toMatchObject({
				coverage: { expensesScanned: 10, full: true },
				moneySource: "persisted_expense_and_plan_snapshots_only",
				page: null,
				recentActivity: [],
				totals: {
					expenseCount: 3,
					groups: [{ currency: "INR", planned: null, spent: 1000 }],
				},
				totalsScope: "all_matching_expenses_no_plan_metrics",
			});
			let cursor: string | null = null;
			const amounts: number[] = [];
			const counts: number[] = [];
			await forEachSequential(Array.from({ length: 10 }).keys(), async () => {
				const pageResult = await client.callTool({
					arguments: { ...filters, cursor, limit: 1 },
					name: "spendly_list_expenses",
				});
				expect(pageResult.isError).not.toBe(true);
				const page = expensePageSchema.parse(pageResult.structuredContent);
				expect(page.totalsScope).toBe("page");
				expect(page.globalFilteredCount).toBeNull();
				if (page.expenses.length === 1) {
					expect(page.pageTotals).toEqual([
						{ amount: page.expenses[0].amount, currency: "INR" },
					]);
				}
				amounts.push(...page.expenses.map((row) => row.amount));
				counts.push(page.pageMatchedCount);
				cursor = page.nextCursor;
			});
			expect(cursor).toBeNull();
			expect(amounts).toEqual([500, 300, 200]);
			expect(counts).toEqual([0, 0, 1, 0, 1, 0, 1, 0, 0, 0]);
			const native = f.t.withIdentity({ subject: "report-sdk-owner" });
			await forEachSequential(["USD", "JPY"], async (currency) => {
				await f.t.run(async (ctx) => {
					await ctx.db.patch(f.userId, { currency });
				});
				const web = await native.query(api.expenses.list, {
					categoryId: f.categoryId,
					cycleId: f.cycleId,
					endDate: filters.toDate,
					startDate: filters.fromDate,
				});
				expect(web.map((row) => row.amount).sort((a, b) => b - a)).toEqual([
					500, 300, 200,
				]);
				const cli = await native.query(api.cli.v1.expenses.totals, {
					categoryId: f.categoryId,
					cycleId: f.cycleId,
					from: filters.fromDate,
					to: "2026-01-20",
				});
				expect(cli).toEqual({ amount: 1000, currency, matchedCount: 3 });
				const reread = await client.callTool({
					arguments: {
						...filters,
						includeRecent: false,
						referenceDate: report.referenceDate,
					},
					name: "spendly_expense_report",
				});
				expect(expenseReportSchema.parse(reread.structuredContent)).toEqual(
					report
				);
			});
			expect(await f.money()).toEqual(before);
		} finally {
			await client.close();
		}
	});
	it("binds report cursors to the credential and source while preserving the resolved date across preference changes", async () => {
		const f = await fixture();
		const client = await f.connect("read");
		try {
			const first = cycleReportSchema.parse(
				(
					await client.callTool({
						arguments: { cycleId: f.cycleId, limit: 1 },
						name: "spendly_cycle_report",
					})
				).structuredContent
			);
			expect(first.page.nextCursor).not.toBeNull();
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.userId, {
					currency: "JPY",
					timezone: "Pacific/Kiritimati",
				});
			});
			const input = {
				cursor: first.page.nextCursor,
				cycleId: f.cycleId,
				limit: 1,
				referenceDate: first.referenceDate,
			};
			const second = cycleReportSchema.parse(
				(
					await client.callTool({
						arguments: input,
						name: "spendly_cycle_report",
					})
				).structuredContent
			);
			expect(second.referenceDate).toBe(first.referenceDate);
			expect(second.timezone).toBe("Pacific/Kiritimati");
			expect(second.dateSource).toBe("explicit");
			expect(second.rows[0].key).not.toBe(first.rows[0].key);
			expect(second.totals).toEqual(first.totals);
			const otherConnection = await f.connect("write");
			try {
				expect(
					(
						await otherConnection.callTool({
							arguments: input,
							name: "spendly_cycle_report",
						})
					).isError
				).toBe(true);
			} finally {
				await otherConnection.close();
			}
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.categoryId, {
					name: "Changed by ordinary web edit",
				});
			});
			const stale = await client.callTool({
				arguments: { ...input, cursor: second.page.nextCursor },
				name: "spendly_cycle_report",
			});
			expect(stale.isError).toBe(true);
			expect(stale.structuredContent).toMatchObject({
				code: "REVISION_CONFLICT",
			});
		} finally {
			await client.close();
		}
	});
	it("compares fictional Groceries plans/spending for two pay periods over SDK/HTTP and preserves native preferred-label semantics", async () => {
		const f = await fixture();
		const cycleIds = await f.t.run(async (ctx) => {
			const ids: Id<"expense_cycles">[] = [];
			await forEachSequential(
				[
					{
						endDate: "2026-04-29",
						name: "Pay period A",
						planned: 5000,
						spent: 2000,
						startDate: "2026-04-15",
					},
					{
						endDate: "2026-05-13",
						name: "Pay period B",
						planned: 6000,
						spent: 2500,
						startDate: "2026-04-29",
					},
				],
				async ({ name, startDate, endDate, planned, spent }) => {
					const cycleId = await ctx.db.insert("expense_cycles", {
						createdAt: 1,
						endDate,
						name,
						startDate,
						userId: f.userId,
					});
					const categoryId = await ctx.db.insert("categories", {
						createdAt: 1,
						cycleId,
						name: "Groceries",
						order: 0,
						planCurrencySnapshot: "INR",
						plannedAmount: planned,
						userId: f.userId,
					});
					await ctx.db.insert("expenses", {
						amount: spent,
						categoryId,
						createdAt: 1,
						currencySnapshot: "INR",
						cycleId,
						date: startDate,
						userId: f.userId,
					});
					ids.push(cycleId);
				}
			);
			return ids;
		});
		const input = { cycleIds, referenceDate: "2026-05-01" };
		const client = await f.connect("read");
		const native = f.t.withIdentity({ subject: "report-sdk-owner" });
		const before = await f.money();
		try {
			const report = cycleComparisonSchema.parse(
				(
					await client.callTool({
						arguments: input,
						name: "spendly_compare_cycles",
					})
				).structuredContent
			);
			expect(report.cycles.map((row) => row.cycle)).toMatchObject([
				{
					durationDays: 14,
					endDate: "2026-04-29",
					id: cycleIds[0],
					name: "Pay period A",
					startDate: "2026-04-15",
				},
				{
					durationDays: 14,
					endDate: "2026-05-13",
					id: cycleIds[1],
					name: "Pay period B",
					startDate: "2026-04-29",
				},
			]);
			expect(report.cycles.map((row) => row.totals.groups)).toEqual([
				[
					expect.objectContaining({
						currency: "INR",
						planned: 5000,
						remaining: 3000,
						spent: 2000,
					}),
				],
				[
					expect.objectContaining({
						currency: "INR",
						planned: 6000,
						remaining: 3500,
						spent: 2500,
					}),
				],
			]);
			expect(report.rows).toHaveLength(1);
			expect(report.rows[0]).toMatchObject({
				key: "category:groceries",
				name: "Groceries",
			});
			expect(report.rows[0].cycles.map((row) => row.metrics)).toEqual(
				report.cycles.map((row) => row.totals)
			);
			expect(report.moneySource).toBe(
				"persisted_expense_and_plan_snapshots_only"
			);
			expect(report).not.toHaveProperty("ownerConfirmation");
			expect(report.page).toMatchObject({
				isDone: true,
				nextCursor: null,
				totalRows: 1,
			});
			await forEachSequential(["USD", "JPY"], async (currency) => {
				await f.t.run(
					async (ctx) => await ctx.db.patch(f.userId, { currency })
				);
				const cli = await native.query(api.cli.v1.cycles.compare, { cycleIds });
				const web = await native.query(api.aggregations.compareMultiple, {
					cycleIds,
				});
				expect(cli.currency).toBe(currency);
				expect(
					cli.cycles.map(({ id, planned, spent }) => ({ id, planned, spent }))
				).toEqual([
					{ id: cycleIds[0], planned: 5000, spent: 2000 },
					{ id: cycleIds[1], planned: 6000, spent: 2500 },
				]);
				expect(
					web.map(({ totalPlanned, totalSpent }) => ({
						totalPlanned,
						totalSpent,
					}))
				).toEqual([
					{ totalPlanned: 5000, totalSpent: 2000 },
					{ totalPlanned: 6000, totalSpent: 2500 },
				]);
				expect(web.map((row) => row.categoryBreakdown)).toEqual([
					[{ categoryName: "Groceries", planned: 5000, spent: 2000 }],
					[{ categoryName: "Groceries", planned: 6000, spent: 2500 }],
				]);
				const reread = cycleComparisonSchema.parse(
					(
						await client.callTool({
							arguments: input,
							name: "spendly_compare_cycles",
						})
					).structuredContent
				);
				expect(reread).toEqual(report);
			});
			const reversed = cycleComparisonSchema.parse(
				(
					await client.callTool({
						arguments: { ...input, cycleIds: [...cycleIds].reverse() },
						name: "spendly_compare_cycles",
					})
				).structuredContent
			);
			expect(reversed.cycles).toEqual([...report.cycles].reverse());
			expect(reversed.rows[0].cycles).toEqual(
				[...report.rows[0].cycles].reverse()
			);
			expect(await f.money()).toEqual(before);
		} finally {
			await client.close();
		}
	});
	it("discloses duplicate-name comparison merging and prior actuals, not prior plans", async () => {
		const f = await fixture();
		const client = await f.connect("read");
		try {
			const comparison = cycleComparisonSchema.parse(
				(
					await client.callTool({
						arguments: {
							cycleIds: [f.cycleId, f.nextCycleId],
							referenceDate: "2026-02-15",
						},
						name: "spendly_compare_cycles",
					})
				).structuredContent
			);
			expect(comparison.aggregate.groups).toEqual([
				expect.objectContaining({
					currency: "USD",
					over: 0.2,
					planned: 0.6,
					remaining: -0.2,
					spent: 0.8,
				}),
			]);
			const food = comparison.rows.find(
				(row) => row.name.toLowerCase() === "food"
			);
			expect(food?.cycles[0]).toMatchObject({
				duplicateNamesMerged: true,
				metrics: {
					groups: [expect.objectContaining({ planned: 0.1, spent: 0.3 })],
				},
				sourceCategoryIds: expect.arrayContaining([
					f.categoryId,
					f.duplicateCategoryId,
				]),
			});
			const category = categoryReportSchema.parse(
				(
					await client.callTool({
						arguments: {
							categoryId: f.nextCategoryId,
							referenceDate: "2026-02-15",
						},
						name: "spendly_category_report",
					})
				).structuredContent
			);
			expect(category.prior).toMatchObject({
				actual: { groups: [expect.objectContaining({ spent: 0.3 })] },
				duplicateNamesMerged: true,
				state: "matched",
			});
			expect(category.actualAndPlan.groups).toEqual([
				expect.objectContaining({ planned: 0.5, spent: 0.3 }),
			]);
		} finally {
			await client.close();
		}
	});
	it("can read a known current category through its cycle when unknown prior actuals block the category report", async () => {
		const f = await fixture();
		await f.t.run(async ({ db }) => {
			await db.insert("expenses", {
				amount: 1,
				categoryId: f.categoryId,
				createdAt: 1,
				cycleId: f.cycleId,
				date: "2026-01-20",
				userId: f.userId,
			});
		});
		const client = await f.connect("read");
		try {
			const category = await client.callTool({
				arguments: {
					categoryId: f.nextCategoryId,
					referenceDate: "2026-02-15",
				},
				name: "spendly_category_report",
			});
			expect(category.isError).toBe(true);
			expect(category.structuredContent).toMatchObject({
				code: "MONEY_CURRENCY_UNKNOWN",
			});
			expect(category.structuredContent).not.toHaveProperty("actualAndPlan");
			const detail = categoryDetailSchema.parse(
				(
					await client.callTool({
						arguments: { categoryId: f.nextCategoryId },
						name: "spendly_get_category",
					})
				).structuredContent
			);
			expect(detail.category).toMatchObject({
				plan: { amount: 0.5, available: true, currency: "USD" },
				usage: {
					complete: true,
					expenseCount: 1,
					totals: [{ amount: 0.3, currency: "USD" }],
				},
			});
			const cycle = cycleReportSchema.parse(
				(
					await client.callTool({
						arguments: {
							cycleId: f.nextCycleId,
							query: "Food",
							referenceDate: "2026-02-15",
						},
						name: "spendly_cycle_report",
					})
				).structuredContent
			);
			expect(cycle.rows).toMatchObject([
				{
					key: f.nextCategoryId,
					metrics: {
						groups: [
							{ currency: "USD", planned: 0.5, remaining: 0.2, spent: 0.3 },
						],
					},
					sourceCategoryIds: [f.nextCategoryId],
				},
			]);
			expect(cycle.ownerConfirmation).toBeUndefined();
		} finally {
			await client.close();
		}
	});
	it("offers owner review for unknown history and never compares unlike units as one sorted amount", async () => {
		const f = await fixture();
		const client = await f.connect("read");
		try {
			const unknownId = await f.t.run(
				async (ctx) =>
					await ctx.db.insert("expenses", {
						amount: 1,
						createdAt: Date.now(),
						cycleId: f.cycleId,
						date: "2026-01-20",
						userId: f.userId,
					})
			);
			const unavailable = await client.callTool({
				arguments: { cycleId: f.cycleId, referenceDate: "2026-01-15" },
				name: "spendly_cycle_report",
			});
			expect(unavailable.isError).toBe(true);
			expect(unavailable.structuredContent).not.toHaveProperty("totals");
			const { cycleCurrencyReview: recovery } = z
				.object({ cycleCurrencyReview: cycleCurrencyReviewSchema })
				.parse(unavailable.structuredContent);
			expect(recovery.cycle.daysRemaining).toBe(17);
			expect(recovery.reviewUrl).toBe(
				`https://spendly.test/mcp/cycle-money/${f.cycleId}`
			);
			const expenseInput = {
				cycleId: f.cycleId,
				includeRecent: false,
				referenceDate: "2026-01-15",
			};
			const blockedExpenses = await client.callTool({
				arguments: expenseInput,
				name: "spendly_expense_report",
			});
			expect(blockedExpenses.isError).toBe(true);
			expect(blockedExpenses.structuredContent).toMatchObject({
				code: "MONEY_CURRENCY_UNKNOWN",
			});
			expect(blockedExpenses.structuredContent).not.toHaveProperty("totals");
			expect(blockedExpenses.structuredContent).not.toHaveProperty(
				"cycleCurrencyReview"
			);
			const comparisonInput = {
				cycleIds: [f.cycleId, f.nextCycleId],
				referenceDate: "2026-01-15",
			};
			const blockedComparison = await client.callTool({
				arguments: comparisonInput,
				name: "spendly_compare_cycles",
			});
			expect(blockedComparison.isError).toBe(true);
			expect(blockedComparison.structuredContent).toMatchObject({
				code: "MONEY_CURRENCY_UNKNOWN",
			});
			expect(blockedComparison.structuredContent).not.toHaveProperty(
				"aggregate"
			);
			vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://clerk.test");
			const web = f.t.withIdentity({
				azp: "https://spendly.test",
				issuer: "https://clerk.test",
				subject: "report-sdk-owner",
			});
			const getReview = makeFunctionReference<
				"query",
				{ cycleId: string },
				CycleMoneyReview
			>("mcp/cycleMoneyReview:get");
			const confirm = makeFunctionReference<
				"mutation",
				{ cycleId: string; currency: string; snapshotHash: string },
				{ currency: string; confirmedAt: number }
			>("mcp/cycleMoneyReview:confirm");
			const view = await web.query(getReview, { cycleId: f.cycleId });
			await web.mutation(confirm, {
				currency: "INR",
				cycleId: f.cycleId,
				snapshotHash: view.snapshotHash,
			});
			const reviewed = cycleReportSchema.parse(
				(
					await client.callTool({
						arguments: { cycleId: f.cycleId, referenceDate: "2026-01-15" },
						name: "spendly_cycle_report",
					})
				).structuredContent
			);
			expect(reviewed.ownerConfirmation).toMatchObject({
				currency: "INR",
				expenseCount: 1,
			});
			expect(
				reviewed.recentActivity.find((row) => row.id === unknownId)
					?.currencySource
			).toBe("cycle_owner_confirmation");
			const afterReview = await f.money();
			const stillBlockedExpenses = await client.callTool({
				arguments: expenseInput,
				name: "spendly_expense_report",
			});
			expect(stillBlockedExpenses.isError).toBe(true);
			expect(stillBlockedExpenses.structuredContent).toEqual(
				blockedExpenses.structuredContent
			);
			const stillBlocked = await client.callTool({
				arguments: comparisonInput,
				name: "spendly_compare_cycles",
			});
			expect(stillBlocked.isError).toBe(true);
			expect(stillBlocked.structuredContent).toEqual(
				blockedComparison.structuredContent
			);
			expect(stillBlocked.structuredContent).not.toHaveProperty(
				"cycleCurrencyReview"
			);
			expect(stillBlocked.structuredContent).not.toHaveProperty("cycles");
			expect(await f.money()).toEqual(afterReview);
			await f.t.run(async (ctx) => {
				await ctx.db.patch(unknownId, { currencySnapshot: "EUR" });
			});
			const grouped = cycleReportSchema.parse(
				(
					await client.callTool({
						arguments: { cycleId: f.cycleId, referenceDate: "2026-01-15" },
						name: "spendly_cycle_report",
					})
				).structuredContent
			);
			expect(grouped.totals.groups.map((group) => group.currency)).toEqual(
				expect.arrayContaining(["USD", "EUR"])
			);
			expect(
				(
					await client.callTool({
						arguments: {
							cycleId: f.cycleId,
							referenceDate: "2026-01-15",
							sort: "spent_desc",
						},
						name: "spendly_cycle_report",
					})
				).isError
			).toBe(true);
		} finally {
			await client.close();
		}
	});
	it("discloses native label changes before saving and on recovery without changing recorded money", async () => {
		const f = await fixture();
		const client = await f.connect("write");
		try {
			const before = await f.money();
			const proposed = await prepare(client, {
				currency: "EUR",
				expectedRevision: 1,
				timezone: null,
			});
			const { notice } = proposed.proposal;
			const labelChange =
				"Web and CLI can show existing amounts with the new label";
			expect(notice).toContain(labelChange);
			expect(notice).toContain("No amounts are converted or recalculated");
			expect(notice).toContain("unknown currencies stay unknown");
			expect(client.getInstructions()).toContain(labelChange);
			expect(client.getInstructions()).toContain(
				"Before committing a currency change"
			);
			const { tools } = await client.listTools();
			expect(
				tools.find((tool) => tool.name === "spendly_prepare_preferences")
					?.description
			).toContain(labelChange);
			const saved = await commit(client, proposed.operationId);
			expect(saved).toMatchObject({ state: "committed" });
			expect(await f.money()).toEqual(before);
			await f.t.run(async (ctx) => {
				const user = await ctx.db.get(f.userId);
				expect(user).toMatchObject({
					currency: "EUR",
					mcpPreferencesRevision: 2,
				});
				expect(user?.timezone).toBeUndefined();
			});
			const report = cycleReportSchema.parse(
				(
					await client.callTool({
						arguments: { cycleId: f.cycleId, referenceDate: "2026-01-15" },
						name: "spendly_cycle_report",
					})
				).structuredContent
			);
			expect(report.totals.groups[0].currency).toBe("USD");
			expect(
				(
					await client.callTool({
						arguments: { cycleId: f.cycleId },
						name: "spendly_cycle_report",
					})
				).isError
			).toBe(true);
			const noop = await prepare(client, {
				currency: "EUR",
				expectedRevision: 2,
			});
			expect(await commit(client, noop.operationId)).toMatchObject({
				state: "committed",
			});
			const stale = await prepare(client, {
				expectedRevision: 2,
				timezone: "Europe/Paris",
			});
			const nextCurrency = { currency: "JPY" } as const;
			const preview = await f.owner.query(
				api.cli.v1.settings.previewCurrency,
				nextCurrency
			);
			await f.owner.mutation(api.cli.v1.settings.setCurrency, {
				...nextCurrency,
				expectedEditSnapshot: preview.editSnapshot,
				idempotencyKey: "newer-currency-choice",
			});
			expect(await commit(client, stale.operationId)).toMatchObject({
				errorCode: "REVISION_CONFLICT",
				state: "failed",
			});
			expect(await commit(client, proposed.operationId)).toEqual(saved);
			const reader = await f.connect("read");
			try {
				const recovered = await preferenceStatus(reader, proposed.operationId);
				expect(recovered.result).toMatchObject({
					changed: true,
					notice,
					revision: 2,
				});
				expect(
					await callStructured(reader, "spendly_context", {})
				).toMatchObject({
					currency: "JPY",
					preferencesRevision: 2,
					timezone: null,
				});
				const { proposal } = presentedPreferenceReceiptSchema.parse(recovered);
				expect(proposal).toEqual(proposed.proposal);
				expect(proposal.after).toEqual({ currency: "EUR", timezone: null });
				await expect(
					reader.callTool({
						arguments: { currency: "USD", expectedRevision: 2 },
						name: "spendly_prepare_preferences",
					})
				).rejects.toThrow();
			} finally {
				await reader.close();
			}
			expect(await f.money()).toEqual(before);
		} finally {
			await client.close();
		}
	});
});

describe("F109 preferred currency across surfaces", () => {
	it("changes Web and CLI labels from INR to USD while preserving recorded and unknown MCP money", async () => {
		const f = await fixture(true, true, "INR");
		const unknownId = await f.t.run(async ({ db }) =>
			db.insert("expenses", {
				amount: 0.125,
				createdAt: Date.now(),
				date: "2026-01-15",
				userId: f.userId,
			})
		);
		const client = await f.connect("write");
		try {
			const readNative = () =>
				Promise.all([
					f.owner.query(api.accounts.getSummary, {}),
					f.owner.query(api.cli.v1.accounts.get, { accountId: f.accountId }),
				]);
			const before = await f.money();
			expect(await readNative()).toMatchObject([
				{ totals: [{ currency: "INR", total: 2 }] },
				{ currency: "INR", currentBalance: 2, startingBalance: 2 },
			]);
			const proposal = await prepare(client, {
				currency: "USD",
				expectedRevision: 1,
			});
			expect(proposal.proposal).toMatchObject({
				after: { currency: "USD", timezone: "UTC" },
				before: { currency: "INR", timezone: "UTC" },
			});
			expect(await callStructured(client, "spendly_context", {})).toMatchObject(
				{
					currency: "INR",
					preferencesRevision: 1,
				}
			);
			expect(await commit(client, proposal.operationId)).toMatchObject({
				state: "committed",
			});
			expect(await callStructured(client, "spendly_context", {})).toMatchObject(
				{
					currency: "USD",
					preferencesRevision: 2,
					timezone: "UTC",
				}
			);
			expect(await readNative()).toMatchObject([
				{ totals: [{ currency: "USD", total: 2 }] },
				{ currency: "USD", currentBalance: 2, startingBalance: 2 },
			]);
			expect(await f.money()).toEqual(before);
			const cash = accountLedgerPageSchema.parse(
				await callStructured(client, "spendly_account_ledger", {
					accountId: f.accountId,
				})
			);
			expect(cash).toMatchObject({
				account: { currency: "INR", currentBalance: 2, openingBalance: 2 },
				entries: [{ amount: 2, balanceAfter: 2, currency: "INR" }],
			});
			const cycle = cycleReportSchema.parse(
				await callStructured(client, "spendly_cycle_report", {
					cycleId: f.cycleId,
					referenceDate: "2026-01-15",
				})
			);
			expect(cycle.totals.groups).toMatchObject([
				{ currency: "INR", planned: 0.1, spent: 0.4 },
			]);
			const { expense } = expenseDetailSchema.parse(
				await callStructured(client, "spendly_get_expense", {
					expenseId: unknownId,
				})
			);
			expect(expense).toMatchObject({
				amount: 0.125,
				currency: null,
				moneyStatus: "unknown",
			});
		} finally {
			await client.close();
		}
	});

	it("uses USD on a fresh unassigned expense, not on the old proposal or a recorded INR account", async () => {
		const f = await fixture(true, true, "INR");
		vi.stubEnv("SPENDLY_MCP_EXPENSE_WRITES_ENABLED", "true");
		const client = await f.connect("write");
		try {
			const prepareExpense = async (accountId: string | null) =>
				expenseWriteReceiptSchema.parse(
					await callStructured(client, "spendly_prepare_expense_create", {
						accountId,
						amount: 1.25,
						categoryId: null,
						cycleId: null,
						date: "2026-01-15",
					})
				);
			const commitExpense = async (operationId: string) =>
				expenseWriteBatchResultSchema.parse(
					await callStructured(client, "spendly_commit_expense_operations", {
						operations: [{ operationId }],
					})
				).results[0];
			const outdated = await prepareExpense(null);
			expect(outdated.proposal).toMatchObject({
				currency: "INR",
				sources: { currency: "user_default" },
			});
			const change = await prepare(client, {
				currency: "USD",
				expectedRevision: 1,
			});
			expect(await commit(client, change.operationId)).toMatchObject({
				state: "committed",
			});
			const prior = await f.money();
			expect(await commitExpense(outdated.operationId)).toMatchObject({
				errorCode: "REVISION_CONFLICT",
				state: "failed",
			});
			expect(await f.money()).toEqual(prior);
			const assigned = await prepareExpense(f.accountId);
			expect(assigned.proposal).toMatchObject({
				currency: "INR",
				sources: { currency: "account" },
			});
			const fresh = await prepareExpense(null);
			expect(fresh.proposal).toMatchObject({
				currency: "USD",
				sources: { currency: "user_default" },
			});
			const saved = await commitExpense(fresh.operationId);
			if (saved?.state !== "committed" || !saved.result) {
				throw new Error("Expected a saved expense");
			}
			expect(saved.result.ledgerTransactionId).toBeNull();
			const { expense } = expenseDetailSchema.parse(
				await callStructured(client, "spendly_get_expense", {
					expenseId: saved.result.expenseId,
				})
			);
			expect(expense).toMatchObject({
				amount: 1.25,
				currency: "USD",
				currencySource: "expense_snapshot",
			});
		} finally {
			await client.close();
		}
	});

	it("discloses the same effects when a read-only client recovers a compact saved receipt", async () => {
		const f = await fixture();
		const writer = await f.connect("write");
		try {
			const { operationId, proposal } = await prepare(writer, {
				currency: "EUR",
				expectedRevision: 1,
			});
			expect(await commit(writer, operationId)).toMatchObject({
				state: "committed",
			});
			const storedNotice = await f.t.run(async ({ db }) => {
				const stored = await db
					.query("mcp_preference_operations")
					.withIndex("by_operationId", (q) => q.eq("operationId", operationId))
					.unique();
				if (!stored) {
					throw new Error("Expected a saved preference operation");
				}
				// An old proposal that still fits storage but fails full receipt admission.
				await db.patch(stored._id, {
					proposal: { ...stored.proposal, afterRevision: 0 },
				});
				return stored.proposal.notice;
			});
			// Applying the notice on the wire must not exceed the stored receipt budget.
			const noticeBytes = (notice: string) =>
				new TextEncoder().encode(JSON.stringify(notice)).byteLength;
			expect(noticeBytes(proposal.notice)).toBeLessThanOrEqual(
				noticeBytes(storedNotice)
			);
			const reader = await f.connect("read");
			try {
				const recovered = await preferenceStatus(reader, operationId);
				expect(recovered).toMatchObject({
					operationId,
					proposalOmitted: true,
					result: { changed: true, notice: proposal.notice, revision: 2 },
					state: "committed",
				});
				expect(recovered).not.toHaveProperty("proposal");
			} finally {
				await reader.close();
			}
		} finally {
			await writer.close();
		}
	});
});
