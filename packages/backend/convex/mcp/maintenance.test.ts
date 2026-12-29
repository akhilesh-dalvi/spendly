import { convexTest } from "convex-test";
import { describe, expect, it, vi } from "vitest";
import schema from "../schema";
import { modules } from "../test.setup";
import { accountWriteRefs } from "./accountWrites";
import { cycleCopyRefs } from "./cycleCopies";
import { expenseEditRefs } from "./expenseEdits";
import { OPERATION_RETENTION_MS } from "./foundation";
import { cleanupExpiredRef } from "./maintenance";
import { preferenceRefs } from "./preferences";
import { tagWriteRefs } from "./tagWrites";

describe("MCP capability retention", () => {
	it("purges expired preference receipts while retaining live receipts and saved settings", async () => {
		for (const flag of [
			"CYCLE_READS",
			"EXPENSE_READS",
			"CATEGORY_READS",
			"ACCOUNT_READS",
			"TAG_READS",
			"PREFERENCES_WRITES",
		]) {
			vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, "true");
		}
		const resource = "https://fixture.convex.site/mcp";
		vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", resource);
		vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
		try {
			const t = convexTest(schema, modules);
			const tokenHash = "x".repeat(64);
			await t.run(async (ctx) => {
				const userId = await ctx.db.insert("users", {
					clerkId: "account-retention",
					createdAt: Date.now(),
					currency: "USD",
					email: "fixture@example.test",
				});
				const clientId = await ctx.db.insert("mcp_oauth_clients", {
					clientHash: "account-retention",
					createdAt: Date.now(),
					name: "Fixture",
					redirectUris: ["https://client.test/callback"],
				});
				const scopes = ["spendly:read", "spendly:write"] as const;
				const connectionId = await ctx.db.insert("mcp_connections", {
					clientId,
					createdAt: Date.now(),
					expiresAt: Date.now() + 600_000,
					rateCount: 0,
					rateWindowStart: Date.now(),
					resource,
					scopes: [...scopes],
					userId,
				});
				await ctx.db.insert("mcp_oauth_tokens", {
					connectionId,
					expiresAt: Date.now() + 600_000,
					kind: "access",
					scopes: [...scopes],
					tokenHash,
				});
			});
			const credential = { resource, tokenHash };
			const expiredId = "a".repeat(43);
			const liveId = "b".repeat(43);
			await t.mutation(preferenceRefs.prepare, {
				...credential,
				input: {
					currency: "EUR",
					expectedRevision: 1,
				},
				operationId: expiredId,
			});
			await t.mutation(preferenceRefs.commit, {
				...credential,
				operationId: expiredId,
			});
			await t.mutation(preferenceRefs.prepare, {
				...credential,
				input: {
					expectedRevision: 2,
					timezone: "UTC",
				},
				operationId: liveId,
			});
			await t.run(async (ctx) => {
				const operation = await ctx.db
					.query("mcp_preference_operations")
					.withIndex("by_operationId", (q) => q.eq("operationId", expiredId))
					.unique();
				if (!operation) {
					throw new Error("Expected account receipt");
				}
				await ctx.db.patch(operation._id, { expiresAt: Date.now() - 1 });
			});
			expect((await t.mutation(cleanupExpiredRef, {})).deleted).toBe(1);
			await t.run(async (ctx) => {
				const remaining = await ctx.db
					.query("mcp_preference_operations")
					.collect();
				expect(remaining).toHaveLength(1);
				expect(remaining[0].operationId).toBe(liveId);
				expect(await ctx.db.query("account_types").collect()).toHaveLength(0);
				expect((await ctx.db.query("users").first())?.currency).toBe("EUR");
			});
		} finally {
			vi.unstubAllEnvs();
		}
	});
	it("cleans expired edit/copy receipts while preserving live receipts and resulting entities", async () => {
		for (const phase of [
			"CYCLE_READS",
			"EXPENSE_READS",
			"CATEGORY_READS",
			"ACCOUNT_READS",
			"TAG_READS",
			"TAG_WRITES",
			"EXPENSE_WRITES",
			"CYCLE_WRITES",
			"CATEGORY_WRITES",
			"EXPENSE_EDITS",
			"CYCLE_COPY",
		]) {
			vi.stubEnv(`SPENDLY_MCP_${phase}_ENABLED`, "true");
		}
		const resource = "https://fixture.convex.site/mcp";
		const tokenHash = "x".repeat(64);
		vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", resource);
		vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
		try {
			const t = convexTest(schema, modules);
			const ids = await t.run(async (ctx) => {
				const userId = await ctx.db.insert("users", {
					clerkId: "revision-retention",
					createdAt: Date.now(),
					currency: "USD",
					email: "fixture@example.test",
					timezone: "UTC",
				});
				const clientId = await ctx.db.insert("mcp_oauth_clients", {
					clientHash: "revision-retention",
					createdAt: Date.now(),
					name: "Fixture",
					redirectUris: ["https://client.test/callback"],
				});
				const scopes = ["spendly:read", "spendly:write"] as const;
				const connectionId = await ctx.db.insert("mcp_connections", {
					clientId,
					createdAt: Date.now(),
					expiresAt: Date.now() + 600_000,
					rateCount: 0,
					rateWindowStart: Date.now(),
					resource,
					scopes: [...scopes],
					userId,
				});
				await ctx.db.insert("mcp_oauth_tokens", {
					connectionId,
					expiresAt: Date.now() + 600_000,
					kind: "access",
					scopes: [...scopes],
					tokenHash,
				});
				const sourceCycleId = await ctx.db.insert("expense_cycles", {
					createdAt: Date.now(),
					endDate: "2026-02-01",
					name: "Source",
					startDate: "2026-01-01",
					userId,
				});
				const expenseId = await ctx.db.insert("expenses", {
					amount: 1,
					createdAt: Date.now(),
					date: "2026-01-10",
					userId,
				});
				return { expenseId, sourceCycleId };
			});
			const credential = { resource, tokenHash };
			await t.mutation(expenseEditRefs.prepare, {
				...credential,
				input: {
					expectedRevision: 1,
					expenseId: ids.expenseId,
					note: "Changed",
				},
				operationId: "a".repeat(43),
			});
			await t.mutation(expenseEditRefs.commit, {
				...credential,
				operationId: "a".repeat(43),
			});
			await t.mutation(expenseEditRefs.prepare, {
				...credential,
				input: { expectedRevision: 2, expenseId: ids.expenseId, note: null },
				operationId: "b".repeat(43),
			});
			await t.mutation(cycleCopyRefs.prepare, {
				...credential,
				input: {
					endDate: "2026-03-01",
					name: "Copied",
					selection: { mode: "none" },
					sourceCycleId: ids.sourceCycleId,
					startDate: "2026-02-01",
				},
				operationId: "c".repeat(43),
			});
			await t.mutation(cycleCopyRefs.commit, {
				...credential,
				operationId: "c".repeat(43),
			});
			await t.mutation(cycleCopyRefs.prepare, {
				...credential,
				input: {
					endDate: "2026-04-01",
					name: "Future copy",
					selection: { mode: "none" },
					sourceCycleId: ids.sourceCycleId,
					startDate: "2026-03-01",
				},
				operationId: "d".repeat(43),
			});
			await t.run(async (ctx) => {
				const edit = await ctx.db
					.query("mcp_expense_edit_operations")
					.withIndex("by_operationId", (q) =>
						q.eq("operationId", "a".repeat(43))
					)
					.unique();
				const copy = await ctx.db
					.query("mcp_cycle_copy_operations")
					.withIndex("by_operationId", (q) =>
						q.eq("operationId", "c".repeat(43))
					)
					.unique();
				if (!(edit && copy)) {
					throw new Error("Expected committed revision receipts");
				}
				await ctx.db.patch(edit._id, { expiresAt: Date.now() - 1 });
				await ctx.db.patch(copy._id, { expiresAt: Date.now() - 1 });
			});
			expect((await t.mutation(cleanupExpiredRef, {})).deleted).toBe(2);
			await t.run(async (ctx) => {
				expect(
					await ctx.db.query("mcp_expense_edit_operations").collect()
				).toHaveLength(1);
				expect(
					await ctx.db.query("mcp_cycle_copy_operations").collect()
				).toHaveLength(1);
				expect(await ctx.db.query("expense_cycles").collect()).toHaveLength(2);
				expect(await ctx.db.get(ids.expenseId)).toMatchObject({
					revision: 2,
					spentOn: "Changed",
				});
			});
		} finally {
			vi.unstubAllEnvs();
		}
	});
	it("purges expired tag receipts while retaining live receipts and saved tags", async () => {
		for (const flag of [
			"CYCLE_READS",
			"EXPENSE_READS",
			"CATEGORY_READS",
			"ACCOUNT_READS",
			"TAG_READS",
			"TAG_WRITES",
		]) {
			vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, "true");
		}
		const resource = "https://fixture.convex.site/mcp";
		vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", resource);
		vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
		try {
			const t = convexTest(schema, modules);
			const tokenHash = "x".repeat(64);
			await t.run(async (ctx) => {
				const userId = await ctx.db.insert("users", {
					clerkId: "tag-retention",
					createdAt: Date.now(),
					currency: "USD",
					email: "fixture@example.test",
				});
				const clientId = await ctx.db.insert("mcp_oauth_clients", {
					clientHash: "tag-retention",
					createdAt: Date.now(),
					name: "Fixture",
					redirectUris: ["https://client.test/callback"],
				});
				const scopes = ["spendly:read", "spendly:write"] as const;
				const connectionId = await ctx.db.insert("mcp_connections", {
					clientId,
					createdAt: Date.now(),
					expiresAt: Date.now() + 600_000,
					rateCount: 0,
					rateWindowStart: Date.now(),
					resource,
					scopes: [...scopes],
					userId,
				});
				await ctx.db.insert("mcp_oauth_tokens", {
					connectionId,
					expiresAt: Date.now() + 600_000,
					kind: "access",
					scopes: [...scopes],
					tokenHash,
				});
			});
			const credential = { resource, tokenHash };
			const expiredId = "a".repeat(43);
			const liveId = "b".repeat(43);
			await t.mutation(tagWriteRefs.prepare, {
				...credential,
				input: {
					name: "Retention saved tag",
					operation: "create_tag",
				},
				operationId: expiredId,
			});
			await t.mutation(tagWriteRefs.commit, {
				...credential,
				operationId: expiredId,
			});
			await t.mutation(tagWriteRefs.prepare, {
				...credential,
				input: {
					name: "Live prepared tag",
					operation: "create_tag",
				},
				operationId: liveId,
			});
			await t.run(async (ctx) => {
				const operation = await ctx.db
					.query("mcp_tag_operations")
					.withIndex("by_operationId", (q) => q.eq("operationId", expiredId))
					.unique();
				if (!operation) {
					throw new Error("Expected tag receipt");
				}
				await ctx.db.patch(operation._id, { expiresAt: Date.now() - 1 });
			});
			expect((await t.mutation(cleanupExpiredRef, {})).deleted).toBe(1);
			await t.run(async (ctx) => {
				const remaining = await ctx.db.query("mcp_tag_operations").collect();
				expect(remaining).toHaveLength(1);
				expect(remaining[0].operationId).toBe(liveId);
				expect(await ctx.db.query("tags").collect()).toHaveLength(1);
			});
		} finally {
			vi.unstubAllEnvs();
		}
	});
	it("purges expired account receipts while retaining live receipts and their saved types", async () => {
		for (const flag of [
			"CYCLE_READS",
			"EXPENSE_READS",
			"CATEGORY_READS",
			"ACCOUNT_READS",
			"ACCOUNT_WRITES",
		]) {
			vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, "true");
		}
		const resource = "https://fixture.convex.site/mcp";
		vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", resource);
		vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
		try {
			const t = convexTest(schema, modules);
			const tokenHash = "x".repeat(64);
			await t.run(async (ctx) => {
				const userId = await ctx.db.insert("users", {
					clerkId: "account-retention",
					createdAt: Date.now(),
					currency: "USD",
					email: "fixture@example.test",
				});
				const clientId = await ctx.db.insert("mcp_oauth_clients", {
					clientHash: "account-retention",
					createdAt: Date.now(),
					name: "Fixture",
					redirectUris: ["https://client.test/callback"],
				});
				const scopes = ["spendly:read", "spendly:write"] as const;
				const connectionId = await ctx.db.insert("mcp_connections", {
					clientId,
					createdAt: Date.now(),
					expiresAt: Date.now() + 600_000,
					rateCount: 0,
					rateWindowStart: Date.now(),
					resource,
					scopes: [...scopes],
					userId,
				});
				await ctx.db.insert("mcp_oauth_tokens", {
					connectionId,
					expiresAt: Date.now() + 600_000,
					kind: "access",
					scopes: [...scopes],
					tokenHash,
				});
			});
			const credential = { resource, tokenHash };
			const expiredId = "a".repeat(43);
			const liveId = "b".repeat(43);
			await t.mutation(accountWriteRefs.prepare, {
				...credential,
				input: {
					balanceNature: "asset",
					name: "Retention saved type",
					operation: "create_type",
				},
				operationId: expiredId,
			});
			await t.mutation(accountWriteRefs.commit, {
				...credential,
				operationId: expiredId,
			});
			await t.mutation(accountWriteRefs.prepare, {
				...credential,
				input: {
					balanceNature: "asset",
					name: "Live prepared type",
					operation: "create_type",
				},
				operationId: liveId,
			});
			await t.run(async (ctx) => {
				const operation = await ctx.db
					.query("mcp_account_operations")
					.withIndex("by_operationId", (q) => q.eq("operationId", expiredId))
					.unique();
				if (!operation) {
					throw new Error("Expected account receipt");
				}
				await ctx.db.patch(operation._id, { expiresAt: Date.now() - 1 });
			});
			expect((await t.mutation(cleanupExpiredRef, {})).deleted).toBe(1);
			await t.run(async (ctx) => {
				const remaining = await ctx.db
					.query("mcp_account_operations")
					.collect();
				expect(remaining).toHaveLength(1);
				expect(remaining[0].operationId).toBe(liveId);
				expect(await ctx.db.query("account_types").collect()).toHaveLength(1);
			});
		} finally {
			vi.unstubAllEnvs();
		}
	});
	it("purges expired capabilities and old receipts without touching live grants or financial records", async () => {
		const t = convexTest(schema, modules);
		const now = Date.now();
		const ids = await t.run(async (ctx) => {
			const userId = await ctx.db.insert("users", {
				clerkId: "retention-user",
				createdAt: now,
				email: "retention@example.test",
			});
			const clientId = await ctx.db.insert("mcp_oauth_clients", {
				clientHash: "client",
				createdAt: now,
				name: "Fixture",
				redirectUris: ["https://client.test/callback"],
			});
			const connection = {
				clientId,
				createdAt: now,
				rateCount: 0,
				rateWindowStart: now,
				resource: "https://fixture.convex.site/mcp",
				scopes: ["spendly:read" as const],
				userId,
			};
			const expiredId = await ctx.db.insert("mcp_connections", {
				...connection,
				expiresAt: now - 1000,
			});
			const liveId = await ctx.db.insert("mcp_connections", {
				...connection,
				expiresAt: now + 60_000,
			});
			await ctx.db.insert("mcp_oauth_tokens", {
				connectionId: expiredId,
				expiresAt: now - 1000,
				kind: "access",
				scopes: connection.scopes,
				tokenHash: "expired",
			});
			const refreshId = await ctx.db.insert("mcp_oauth_tokens", {
				connectionId: liveId,
				consumedAt: now - 1000,
				expiresAt: now + 60_000,
				kind: "refresh",
				scopes: connection.scopes,
				tokenHash: "replay-detection",
			});
			await ctx.db.insert("mcp_oauth_admissions", {
				binding: "expired",
				expiresAt: now - 1000,
			});
			await ctx.db.insert("mcp_operations", {
				connectionId: expiredId,
				createdAt: now - OPERATION_RETENTION_MS - 1000,
				expectedRevision: 1,
				expiresAt: now - 1000,
				operation: "set_timezone",
				operationId: "p".repeat(43),
				resultRevision: 2,
				state: "committed",
				timezone: "UTC",
				userId,
			});
			const cycleOperation = {
				command: {
					endDate: "2026-11-01",
					name: "Fixture cycle",
					operation: "create" as const,
					startDate: "2026-10-01",
				},
				connectionId: liveId,
				createdAt: now,
				expectedRevision: null,
				noOp: null,
				result: null,
				state: "prepared" as const,
				userId,
			};
			await ctx.db.insert("mcp_cycle_operations", {
				...cycleOperation,
				expiresAt: now - 1000,
				operationId: "c".repeat(43),
			});
			const liveCycleOperationId = await ctx.db.insert("mcp_cycle_operations", {
				...cycleOperation,
				expiresAt: now + 60_000,
				operationId: "d".repeat(43),
			});
			const expenseOperation = {
				connectionId: liveId,
				createdAt: now,
				fingerprint: "fixture",
				input: {
					accountId: null,
					amount: 1,
					categoryId: null,
					currency: "USD",
					cycleId: null,
					date: "2026-10-09",
				},
				profileFingerprint: "fixture",
				proposal: {
					account: null,
					accountType: null,
					amount: 1,
					balance: null,
					category: null,
					currency: "USD",
					cycle: null,
					date: "2026-10-09",
					note: null,
					sources: {
						account: "none" as const,
						category: "none" as const,
						currency: "explicit" as const,
						cycle: "none" as const,
						date: "explicit" as const,
					},
					tags: [],
					warnings: [],
				},
				result: null,
				state: "prepared" as const,
				userId,
			};
			await ctx.db.insert("mcp_expense_operations", {
				...expenseOperation,
				expiresAt: now - 1000,
				operationId: "e".repeat(43),
			});
			const liveExpenseOperationId = await ctx.db.insert(
				"mcp_expense_operations",
				{
					...expenseOperation,
					expiresAt: now + 60_000,
					operationId: "f".repeat(43),
				}
			);
			const categoryOperation = {
				connectionId: liveId,
				createdAt: now,
				fingerprint: "fixture",
				input: { name: "Fixture", operation: "create_type" as const },
				preparedFingerprint: "fixture",
				profileFingerprint: "fixture",
				proposal: {
					actual: null,
					after: {
						color: null,
						id: null,
						kind: "type" as const,
						name: "Fixture",
						order: 0,
						revision: 1,
					},
					before: null,
					categoryType: null,
					changed: true,
					currencySource: "none" as const,
					cycle: null,
					notice:
						"Hidden categories remain included in spending and plan totals. Type and category operations are independent transactions; cancellation or category failure does not undo a saved type." as const,
					operation: "create_type" as const,
				},
				result: null,
				state: "prepared" as const,
				userId,
			};
			await ctx.db.insert("mcp_category_operations", {
				...categoryOperation,
				expiresAt: now - 1000,
				operationId: "g".repeat(43),
			});
			const liveCategoryOperationId = await ctx.db.insert(
				"mcp_category_operations",
				{
					...categoryOperation,
					expiresAt: now + 60_000,
					operationId: "h".repeat(43),
				}
			);
			await ctx.db.insert("mcp_audit", {
				connectionId: expiredId,
				createdAt: now - OPERATION_RETENTION_MS - 1000,
				operation: "set_timezone",
				outcome: "committed",
				source: "mcp",
				userId,
			});
			await ctx.db.insert("mcp_oauth_limits", {
				count: 30,
				key: "expired",
				windowStart: now - 3 * 60 * 60_000,
			});
			const limitId = await ctx.db.insert("mcp_oauth_limits", {
				count: 30,
				key: "current",
				windowStart: now,
			});
			const expenseId = await ctx.db.insert("expenses", {
				amount: 10,
				createdAt: now,
				date: "2026-10-09",
				userId,
			});
			return {
				clientId,
				expenseId,
				expiredId,
				limitId,
				liveCategoryOperationId,
				liveCycleOperationId,
				liveExpenseOperationId,
				liveId,
				refreshId,
				userId,
			};
		});
		vi.useFakeTimers();
		try {
			expect(await t.mutation(cleanupExpiredRef, {})).toEqual({
				continuationScheduled: true,
				deleted: 6,
			});
			await t.finishAllScheduledFunctions(() => vi.runAllTimers());
		} finally {
			vi.useRealTimers();
		}
		await t.run(async (ctx) => {
			expect(await ctx.db.get(ids.expiredId)).toBeNull();
			for (const id of [
				ids.userId,
				ids.clientId,
				ids.liveId,
				ids.refreshId,
				ids.limitId,
				ids.expenseId,
				ids.liveCycleOperationId,
				ids.liveExpenseOperationId,
				ids.liveCategoryOperationId,
			]) {
				// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
				expect(await ctx.db.get(id)).not.toBeNull();
			}
			expect(await ctx.db.query("mcp_cycle_operations").collect()).toHaveLength(
				1
			);
			expect(
				await ctx.db.query("mcp_expense_operations").collect()
			).toHaveLength(1);
			expect(
				await ctx.db.query("mcp_category_operations").collect()
			).toHaveLength(1);
			expect(await ctx.db.query("mcp_operations").collect()).toEqual([]);
			expect(await ctx.db.query("mcp_audit").collect()).toEqual([]);
		});
	});
	it("shares one bounded transaction budget across expired capabilities and quota rows", async () => {
		vi.useFakeTimers();
		try {
			const t = convexTest(schema, modules);
			await t.run(async (ctx) => {
				// Neither table fills a batch on its own. The combined read must stop.
				for (let index = 0; index < 4; index += 1) {
					// biome-ignore lint/performance/noAwaitInLoops: Seed the indexed fixture in order.
					await ctx.db.insert("mcp_oauth_admissions", {
						binding: `expired-${index}`,
						expiresAt: Date.now() - 1000,
					});
					await ctx.db.insert("mcp_oauth_limits", {
						count: 1,
						key: `expired-${index}`,
						windowStart: Date.now() - 3 * 60 * 60_000,
					});
				}
			});
			const remaining = async () =>
				await t.run(async (ctx) => ({
					admissions: (await ctx.db.query("mcp_oauth_admissions").collect())
						.length,
					limits: (await ctx.db.query("mcp_oauth_limits").collect()).length,
				}));
			expect(await t.mutation(cleanupExpiredRef, {})).toEqual({
				continuationScheduled: true,
				deleted: 6,
			});
			expect(await remaining()).toEqual({ admissions: 0, limits: 2 });
			await t.finishAllScheduledFunctions(() => vi.runAllTimers());
			expect(await remaining()).toEqual({ admissions: 0, limits: 0 });
		} finally {
			vi.useRealTimers();
		}
	});
});
