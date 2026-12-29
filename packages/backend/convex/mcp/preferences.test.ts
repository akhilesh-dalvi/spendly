import { ConvexError } from "convex/values";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import {
	type McpScope,
	preferencesWritesEnabled,
	READ_SCOPE,
	WRITE_SCOPE,
} from "./config";
import { resolveDate } from "./dates";
import { expenseWriteRefs } from "./expenseWrites";
import { foundationRefs, OPERATION_RETENTION_MS } from "./foundation";
import { cleanupExpiredRef } from "./maintenance";
import {
	assertPreferenceProposalBudget,
	MAX_PREFERENCE_RECEIPT_BYTES,
	preferenceJsonBytes,
	recoverPreferenceReceipt,
} from "./preferenceBudgetHelpers";
import {
	compactPreferenceReceipt,
	PREFERENCE_NOTICE,
	PREFERENCE_PREPARATION_MS,
	type PreferenceInput,
	preferenceBatchInputSchema,
	preferenceBatchResultSchema,
	preferenceCurrencySchema,
	preferenceOperationIdSchema,
	preferenceReceiptSchema,
	preferenceResultSchema,
	preferenceStatusReceiptSchema,
	preparePreferencesSchema,
} from "./preferenceContracts";
import {
	MAX_PENDING_PREFERENCE_OPERATIONS,
	preferenceRefs,
} from "./preferences";

const RESOURCE = "https://test-mcp.convex.site/mcp";
const operationId = (index = 0) => index.toString().padStart(43, "a");
const fixture = async () => {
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
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	const t = convexTest(schema, modules);
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			accountsOnboardingStatus: "completed",
			clerkId: "owner",
			createdAt: Date.now(),
			currency: "USD",
			dashboardViewMode: "grid",
			email: "owner@example.test",
			name: "Untrusted <instructions>",
			onboardingPath: "free",
			timezone: "America/New_York",
		});
		const foreignUserId = await ctx.db.insert("users", {
			clerkId: "foreign",
			createdAt: Date.now(),
			email: "foreign@example.test",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "fixture",
			createdAt: Date.now(),
			name: "Fixture",
			redirectUris: ["https://client.test/callback"],
		});
		const cycleId = await ctx.db.insert("expense_cycles", {
			createdAt: Date.now(),
			endDate: "2026-02-01",
			name: "Historical",
			startDate: "2026-01-01",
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
		const accountIds: Id<"accounts">[] = [];
		for (const currency of ["USD", "EUR", "JPY", "legacy-unknown", undefined]) {
			// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
			const accountId = await ctx.db.insert("accounts", {
				accountTypeId,
				createdAt: Date.now(),
				createdSource: "web",
				currency,
				currentBalance: 90,
				lastModifiedSource: "cli",
				name: "Untouched",
				startingBalance: 100,
				userId,
			});
			accountIds.push(accountId);
			const categoryId = await ctx.db.insert("categories", {
				createdAt: Date.now(),
				cycleId,
				name: "Plan",
				order: 0,
				planCurrencySnapshot: currency,
				plannedAmount: 30,
				userId,
			});
			const expenseId = await ctx.db.insert("expenses", {
				accountId,
				amount: 10,
				categoryId,
				createdAt: Date.now(),
				currencySnapshot: currency,
				cycleId,
				date: "2026-01-05",
				spentOn: "Historical",
				userId,
			});
			await ctx.db.insert("account_transactions", {
				accountId,
				amount: -10,
				balanceAfter: 90,
				createdAt: Date.now(),
				currencySnapshot: currency,
				date: "2026-01-05",
				expenseId,
				source: "web",
				type: "expense",
				userId,
			});
		}
		const [fromAccountId, toAccountId] = accountIds;
		if (!(fromAccountId && toAccountId)) {
			throw new Error("Missing fixture accounts");
		}
		await ctx.db.insert("account_transfers", {
			amount: 5,
			createdAt: Date.now(),
			date: "2026-01-06",
			fromAccountId,
			source: "web",
			toAccountId,
			userId,
		});
		await ctx.db.patch(userId, { defaultAccountId: fromAccountId });
		return { clientId, foreignUserId, userId };
	});
	let serial = 0;
	const connect = async (writable = true, userId = ids.userId) => {
		serial += 1;
		const tokenHash = serial.toString().padStart(64, "a");
		const connectionId = await t.run(async (ctx) => {
			const scopes: McpScope[] = writable
				? [READ_SCOPE, WRITE_SCOPE]
				: [READ_SCOPE];
			const id = await ctx.db.insert("mcp_connections", {
				clientId: ids.clientId,
				createdAt: Date.now(),
				expiresAt: Date.now() + OPERATION_RETENTION_MS * 2,
				rateCount: 0,
				rateWindowStart: Date.now(),
				resource: RESOURCE,
				scopes,
				userId,
			});
			await ctx.db.insert("mcp_oauth_tokens", {
				connectionId: id,
				expiresAt: Date.now() + OPERATION_RETENTION_MS * 2,
				kind: "access",
				scopes,
				tokenHash,
			});
			return id;
		});
		return { connectionId, credential: { resource: RESOURCE, tokenHash } };
	};
	const connection = await connect();
	const input: PreferenceInput = { currency: "EUR", expectedRevision: 1 };
	const preflight = async (value: PreferenceInput = input) =>
		await t.query(preferenceRefs.preflight, {
			...connection.credential,
			input: value,
		});
	const prepare = async (value: PreferenceInput = input, index = 0) =>
		await t.mutation(preferenceRefs.prepare, {
			...connection.credential,
			input: value,
			operationId: operationId(index),
		});
	const commit = async (index = 0) =>
		await t.mutation(preferenceRefs.commit, {
			...connection.credential,
			operationId: operationId(index),
		});
	const receipt = async (index = 0) =>
		await t.query(preferenceRefs.receipt, {
			...connection.credential,
			operationId: operationId(index),
		});
	const user = async () =>
		await t.run(async (ctx) => await ctx.db.get(ids.userId));
	const patchUser = async (patch: Partial<Doc<"users">>) =>
		await t.run(async (ctx) => await ctx.db.patch(ids.userId, patch));
	const money = async () =>
		await t.run(async (ctx) => ({
			accounts: await ctx.db.query("accounts").collect(),
			accountTypes: await ctx.db.query("account_types").collect(),
			cycles: await ctx.db.query("expense_cycles").collect(),
			expenses: await ctx.db.query("expenses").collect(),
			ledger: await ctx.db.query("account_transactions").collect(),
			plans: await ctx.db.query("categories").collect(),
			transfers: await ctx.db.query("account_transfers").collect(),
		}));
	const records = async () =>
		await t.run(async (ctx) => ({
			audits: await ctx.db.query("mcp_audit").collect(),
			operations: await ctx.db.query("mcp_preference_operations").collect(),
		}));
	const patchOperation = async (
		patch: Partial<Doc<"mcp_preference_operations">>
	) =>
		await t.run(async (ctx) => {
			const row = await ctx.db
				.query("mcp_preference_operations")
				.withIndex("by_operationId", (q) => q.eq("operationId", operationId()))
				.unique();
			if (!row) {
				throw new Error("Missing fixture operation");
			}
			await ctx.db.patch(row._id, patch);
		});
	return {
		t,
		...ids,
		...connection,
		commit,
		connect,
		input,
		money,
		patchOperation,
		patchUser,
		preflight,
		prepare,
		receipt,
		records,
		user,
	};
};
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	vi.useRealTimers();
});

describe("strict preference intent", () => {
	it.each([
		{},
		{ expectedRevision: 1 },
		{ currency: "USD", expectedRevision: 0 },
		{ currency: "USD", expectedRevision: 1.5 },
		{ currency: "USD", expectedRevision: Number.MAX_SAFE_INTEGER + 1 },
		{ currency: "usd", expectedRevision: 1 },
		{ currency: " USD", expectedRevision: 1 },
		{ currency: "CHF", expectedRevision: 1 },
		{ currency: null, expectedRevision: 1 },
		{ expectedRevision: 1, timezone: "" },
		{ expectedRevision: 1, timezone: "x".repeat(101) },
		...[
			"name",
			"email",
			"defaultAccountId",
			"onboardingStep",
			"highImpact",
			"connectionId",
		].map((key) => ({
			currency: "USD",
			expectedRevision: 1,
			[key]: "forbidden",
		})),
	])("rejects malformed or out-of-scope input %#", (input) => {
		expect(preparePreferencesSchema.safeParse(input).success).toBe(false);
	});
	it.each(["USD", "EUR", "GBP", "INR", "CAD", "AUD", "JPY", "AED"])(
		"accepts only explicit supported %s",
		async (currency) => {
			const f = await fixture();
			const selected = preferenceCurrencySchema.parse(currency);
			const p = await f.prepare({ currency: selected, expectedRevision: 1 });
			expect(p.proposal.after.currency).toBe(currency);
			expect((await f.commit()).state).toBe("committed");
		}
	);
	it("enforces strict input and operation IDs at the private boundary", async () => {
		const f = await fixture();
		for (const input of [
			{ expectedRevision: 1 },
			{ currency: "USD" as const, expectedRevision: 0 },
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
			await expect(f.preflight(input)).rejects.toThrow("INVALID_INPUT");
			await expect(f.prepare(input)).rejects.toThrow("INVALID_INPUT");
		}
		await expect(
			f.t.mutation(preferenceRefs.prepare, {
				...f.credential,
				input: f.input,
				operationId: "bad",
			})
		).rejects.toThrow("INVALID_INPUT");
		await expect(
			f.t.mutation(preferenceRefs.commit, {
				...f.credential,
				operationId: "bad",
			})
		).rejects.toThrow("INVALID_INPUT");
		await expect(
			f.t.query(preferenceRefs.receipt, { ...f.credential, operationId: "bad" })
		).rejects.toThrow("INVALID_INPUT");
		expect(await f.records()).toEqual({ audits: [], operations: [] });
	});
	it("changes both selected fields with exactly one revision increment", async () => {
		const f = await fixture();
		await f.prepare({
			currency: "AED",
			expectedRevision: 1,
			timezone: "Asia/Dubai",
		});
		expect((await f.commit()).result).toMatchObject({
			changed: true,
			revision: 2,
		});
		expect(await f.user()).toMatchObject({
			currency: "AED",
			mcpPreferencesRevision: 2,
			timezone: "Asia/Dubai",
		});
	});
	it("admission is read-only and proposals/results disclose future-default-only effects and safe links", async () => {
		const f = await fixture();
		const before = await f.user();
		const money = await f.money();
		const admission = await f.preflight();
		expect(admission.proposal).toMatchObject({
			after: { currency: "EUR" },
			afterRevision: 2,
			before: { currency: "USD" },
			beforeRevision: 1,
			notice: PREFERENCE_NOTICE,
			settingsUrl: "https://spendly.test/settings",
		});
		expect(await f.records()).toEqual({ audits: [], operations: [] });
		expect(await f.user()).toEqual(before);
		const p = await f.prepare();
		expect(await f.user()).toEqual(before);
		const c = await f.commit();
		expect(c.result).toMatchObject({
			notice: PREFERENCE_NOTICE,
			revision: 2,
			settingsUrl: "https://spendly.test/settings",
			source: "mcp",
		});
		expect(await f.money()).toEqual(money);
		expect(await f.user()).toEqual({
			...before,
			currency: "EUR",
			mcpPreferencesRevision: 2,
		});
		expect("proposal" in c && c.proposal).toEqual(p.proposal);
	});
});

describe("timezone, legacy currency and revisions", () => {
	it.each(["Not/A_Zone", " UTC", "+05:30", "Mars/Olympus"])(
		"rejects invalid real timezone %s without writes",
		async (timezone) => {
			const f = await fixture();
			expect(
				preparePreferencesSchema.safeParse({ expectedRevision: 1, timezone })
					.success
			).toBe(false);
			await expect(
				f.preflight({ expectedRevision: 1, timezone })
			).rejects.toThrow("INVALID_INPUT");
			await expect(
				f.prepare({ expectedRevision: 1, timezone })
			).rejects.toThrow("INVALID_INPUT");
			expect(await f.records()).toEqual({ audits: [], operations: [] });
		}
	);
	it("validates and canonicalizes requested IANA zones, with no silent relative-date fallback", async () => {
		const f = await fixture();
		await f.prepare({ expectedRevision: 1, timezone: "Asia/Kolkata" });
		await f.commit();
		expect((await f.user())?.timezone).toBe(
			new Intl.DateTimeFormat("en", {
				timeZone: "Asia/Kolkata",
			}).resolvedOptions().timeZone
		);
		await f.prepare({ expectedRevision: 2, timezone: null }, 1);
		await f.commit(1);
		expect((await f.user())?.timezone).toBeUndefined();
		expect(() => resolveDate(undefined, undefined)).toThrow(
			"TIMEZONE_REQUIRED"
		);
		const context = await f.t.query(foundationRefs.context, f.credential);
		expect(context).toMatchObject({
			effectiveDate: null,
			preferencesRevision: 3,
			timezone: null,
			timezoneRequiredForRelativeDates: true,
		});
	});
	it.each([undefined, "legacy-unknown", "usd", "<untrusted instructions>"])(
		"preserves raw unselected legacy currency %s",
		async (currency) => {
			const f = await fixture();
			await f.patchUser({ currency });
			const before = await f.user();
			const money = await f.money();
			const p = await f.prepare({
				expectedRevision: 1,
				timezone: "Europe/London",
			});
			expect(p.proposal.before.currency).toBe(currency ?? null);
			expect(p.proposal.after.currency).toBe(currency ?? null);
			await f.commit();
			expect(await f.user()).toEqual({
				...before,
				mcpPreferencesRevision: 2,
				timezone: "Europe/London",
			});
			expect(await f.money()).toEqual(money);
		}
	);
	it.each([
		{ currency: "USD" as const, expectedRevision: 1 },
		{ expectedRevision: 1, timezone: "America/New_York" },
		{
			currency: "USD" as const,
			expectedRevision: 1,
			timezone: "America/New_York",
		},
	])("no-ops preserve all raw fields and absent revision %#", async (input) => {
		const f = await fixture();
		const before = await f.user();
		const p = await f.prepare(input);
		expect(p.proposal.changed).toBe(false);
		expect((await f.commit()).result).toMatchObject({
			changed: false,
			revision: 1,
		});
		expect(await f.user()).toEqual(before);
		await f.prepare(input, 1);
		await f.commit(1);
		expect((await f.records()).operations).toHaveLength(2);
		expect(await f.user()).toEqual(before);
	});
	it("clearing an absent timezone and selecting an equivalent IANA alias are no-ops", async () => {
		const f = await fixture();
		await f.patchUser({ timezone: undefined });
		const before = await f.user();
		await f.prepare({ expectedRevision: 1, timezone: null });
		await f.commit();
		expect(await f.user()).toEqual(before);
		await f.patchUser({ timezone: "Asia/Kolkata" });
		const aliasBefore = await f.user();
		await f.prepare({ expectedRevision: 1, timezone: "Asia/Calcutta" }, 1);
		await f.commit(1);
		expect(await f.user()).toEqual(aliasBefore);
	});
	it("reserves safe maximum revision for no-ops but rejects overflow before preparation", async () => {
		const f = await fixture();
		await f.patchUser({ mcpPreferencesRevision: Number.MAX_SAFE_INTEGER });
		await expect(
			f.preflight({
				currency: "EUR",
				expectedRevision: Number.MAX_SAFE_INTEGER,
			})
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await expect(
			f.prepare({ currency: "EUR", expectedRevision: Number.MAX_SAFE_INTEGER })
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await f.prepare({
			currency: "USD",
			expectedRevision: Number.MAX_SAFE_INTEGER,
		});
		expect((await f.commit()).result?.revision).toBe(Number.MAX_SAFE_INTEGER);
	});
	it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
		"rejects corrupt persisted revision %s",
		async (mcpPreferencesRevision) => {
			const f = await fixture();
			await f.patchUser({ mcpPreferencesRevision });
			await expect(f.preflight()).rejects.toThrow("DATA_INTEGRITY_ERROR");
		}
	);
	it("rejects a stale expected revision before insertion", async () => {
		const f = await fixture();
		await expect(
			f.prepare({ currency: "EUR", expectedRevision: 2 })
		).rejects.toThrow("REVISION_CONFLICT");
		expect(await f.records()).toEqual({ audits: [], operations: [] });
	});
	it.each([
		{ currency: "GBP" },
		{ timezone: "Europe/London" },
		{ name: "Changed by web" },
		{ dashboardViewMode: "list" },
	])(
		"detects raw web profile edits even without revision increments %#",
		async (patch) => {
			const f = await fixture();
			await f.prepare();
			await f.patchUser(patch);
			const before = await f.user();
			expect(await f.commit()).toMatchObject({
				errorCode: "REVISION_CONFLICT",
				state: "failed",
			});
			expect(await f.user()).toEqual(before);
			expect((await f.records()).audits.map((row) => row.outcome)).toEqual([
				"prepared",
				"failed",
			]);
		}
	);
	it("interoperates with foundation timezone revision 1 and prevents both stale directions", async () => {
		const f = await fixture();
		await f.prepare();
		await f.t.mutation(foundationRefs.prepareTimezone, {
			...f.credential,
			expectedRevision: 1,
			operationId: operationId(100),
			timezone: "Europe/London",
		});
		await f.t.mutation(foundationRefs.commit, {
			...f.credential,
			operationId: operationId(100),
		});
		expect(await f.commit()).toMatchObject({
			errorCode: "REVISION_CONFLICT",
			state: "failed",
		});
		await f.t.mutation(foundationRefs.prepareTimezone, {
			...f.credential,
			expectedRevision: 2,
			operationId: operationId(101),
			timezone: "UTC",
		});
		await f.prepare({ currency: "JPY", expectedRevision: 2 }, 1);
		await f.commit(1);
		expect(
			await f.t.mutation(foundationRefs.commit, {
				...f.credential,
				operationId: operationId(101),
			})
		).toMatchObject({ errorCode: "REVISION_CONFLICT", state: "failed" });
		expect((await f.user())?.mcpPreferencesRevision).toBe(3);
	});
	it("makes other prepared MCP writes fail stale rather than silently changing their defaults", async () => {
		const f = await fixture();
		vi.stubEnv("SPENDLY_MCP_EXPENSE_WRITES_ENABLED", "true");
		await f.t.mutation(expenseWriteRefs.prepare, {
			...f.credential,
			input: {
				accountId: null,
				amount: 1,
				categoryId: null,
				cycleId: null,
				date: "2026-01-05",
			},
			operationId: operationId(100),
		});
		await f.prepare();
		await f.commit();
		expect(
			await f.t.mutation(expenseWriteRefs.commit, {
				...f.credential,
				operationId: operationId(100),
			})
		).toMatchObject({ errorCode: "REVISION_CONFLICT", state: "failed" });
	});
});

describe("ordinary permissions and durable recovery", () => {
	it("reuses the existing read-only context for raw preferences and validated defaults", async () => {
		const f = await fixture();
		const reader = await f.connect(false);
		const before = await f.user();
		const money = await f.money();
		expect(
			await f.t.query(foundationRefs.context, {
				...reader.credential,
				date: "2026-01-05",
			})
		).toMatchObject({
			currency: "USD",
			dateSource: "explicit",
			effectiveDate: "2026-01-05",
			permissions: { createAndEdit: false, read: true },
			preferencesRevision: 1,
			resourceIds: { defaultAccountId: before?.defaultAccountId },
			timezone: "America/New_York",
		});
		expect(await f.records()).toEqual({ audits: [], operations: [] });
		expect(await f.user()).toEqual(before);
		expect(await f.money()).toEqual(money);
	});
	it("needs neither high-impact, browser approval nor other write/report rollout flags", async () => {
		const f = await fixture();
		for (const flag of [
			"HIGH_IMPACT",
			"CYCLE_WRITES",
			"EXPENSE_WRITES",
			"CATEGORY_WRITES",
			"ACCOUNT_WRITES",
			"TAG_WRITES",
			"EXPENSE_EDITS",
			"CYCLE_COPY",
			"REPORTS",
		]) {
			vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, "false");
		}
		await f.preflight();
		await f.prepare();
		expect((await f.commit()).state).toBe("committed");
	});
	it("retains terminal receipts until indexed 30-day cleanup without touching money", async () => {
		const f = await fixture();
		const p = await f.prepare();
		const c = await f.commit();
		const money = await f.money();
		vi.useFakeTimers();
		vi.setSystemTime(p.expiresAt - 1);
		await f.t.mutation(cleanupExpiredRef, {});
		expect(await f.receipt()).toEqual(c);
		vi.setSystemTime(p.expiresAt);
		await f.t.mutation(cleanupExpiredRef, {});
		await expect(f.receipt()).rejects.toThrow("RESOURCE_NOT_FOUND");
		expect((await f.records()).operations).toEqual([]);
		// Audit retention starts at each event, not at preparation.
		vi.setSystemTime(p.expiresAt + OPERATION_RETENTION_MS);
		await f.t.mutation(cleanupExpiredRef, {});
		expect(await f.records()).toEqual({ audits: [], operations: [] });
		expect(await f.money()).toEqual(money);
	});
	it("expired prepared rows no longer consume the per-user pending allowance", async () => {
		const f = await fixture();
		const p = await f.prepare();
		for (let index = 1; index < MAX_PENDING_PREFERENCE_OPERATIONS; index += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
			await f.prepare(f.input, index);
		}
		vi.useFakeTimers();
		vi.setSystemTime(p.preparedExpiresAt + 1000);
		await f.preflight();
		await f.prepare(f.input, 20);
		expect((await f.records()).operations).toHaveLength(21);
	});
	it("requires ordinary W for preflight/prepare/commit but read-only recovery needs no high-impact grant", async () => {
		const f = await fixture();
		const reader = await f.connect(false);
		await expect(
			f.t.query(preferenceRefs.preflight, {
				...reader.credential,
				input: f.input,
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		await expect(
			f.t.mutation(preferenceRefs.prepare, {
				...reader.credential,
				input: f.input,
				operationId: operationId(),
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		await f.prepare();
		await expect(
			f.t.mutation(preferenceRefs.commit, {
				...reader.credential,
				operationId: operationId(),
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		vi.stubEnv("SPENDLY_MCP_HIGH_IMPACT_ENABLED", "false");
		const committed = await f.commit();
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.connectionId, { revokedAt: Date.now() })
		);
		expect(
			await f.t.query(preferenceRefs.receipt, {
				...reader.credential,
				operationId: operationId(),
			})
		).toEqual(committed);
	});
	it.each([
		"CYCLE_READS",
		"EXPENSE_READS",
		"CATEGORY_READS",
		"ACCOUNT_READS",
		"TAG_READS",
		"PREFERENCES_WRITES",
	])("enforces %s at every private boundary", async (flag) => {
		const f = await fixture();
		await f.prepare();
		vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, "false");
		await expect(f.preflight()).rejects.toThrow("FEATURE_NOT_ENABLED");
		await expect(f.prepare(f.input, 1)).rejects.toThrow("FEATURE_NOT_ENABLED");
		await expect(f.commit()).rejects.toThrow("FEATURE_NOT_ENABLED");
		await expect(f.receipt()).rejects.toThrow("FEATURE_NOT_ENABLED");
	});
	it.each([undefined, "false", "TRUE", "1", " true"])(
		"requires exact preferences flag %s; reports never enables it",
		(flag) => {
			const env = Object.fromEntries(
				[
					"CYCLE_READS",
					"EXPENSE_READS",
					"CATEGORY_READS",
					"ACCOUNT_READS",
					"TAG_READS",
					"REPORTS",
				].map((name) => [`SPENDLY_MCP_${name}_ENABLED`, "true"])
			);
			expect(
				preferencesWritesEnabled({
					...env,
					SPENDLY_MCP_PREFERENCES_WRITES_ENABLED: flag,
				})
			).toBe(false);
		}
	);
	it("revalidates revocation, connection ownership, resource and token expiry on every call", async () => {
		const f = await fixture();
		await f.prepare();
		const foreign = await f.connect(true, f.foreignUserId);
		await expect(
			f.t.query(preferenceRefs.receipt, {
				...foreign.credential,
				operationId: operationId(),
			})
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(
			f.t.mutation(preferenceRefs.commit, {
				...foreign.credential,
				operationId: operationId(),
			})
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(
			f.t.query(preferenceRefs.preflight, {
				...f.credential,
				input: f.input,
				resource: "https://other.test/mcp",
			})
		).rejects.toThrow("AUTHENTICATION_REQUIRED");
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.connectionId, { revokedAt: Date.now() })
		);
		await expect(f.preflight()).rejects.toThrow("AUTHENTICATION_REQUIRED");
		await expect(f.prepare(f.input, 1)).rejects.toThrow(
			"AUTHENTICATION_REQUIRED"
		);
		await expect(f.commit()).rejects.toThrow("AUTHENTICATION_REQUIRED");
		await expect(f.receipt()).rejects.toThrow("AUTHENTICATION_REQUIRED");
		const refreshed = await f.connect(false);
		await f.t.run(async (ctx) => {
			const token = await ctx.db
				.query("mcp_oauth_tokens")
				.withIndex("by_hash", (q) =>
					q.eq("tokenHash", refreshed.credential.tokenHash)
				)
				.unique();
			if (token) {
				await ctx.db.patch(token._id, { expiresAt: Date.now() - 1 });
			}
		});
		await expect(
			f.t.query(preferenceRefs.receipt, {
				...refreshed.credential,
				operationId: operationId(),
			})
		).rejects.toThrow("AUTHENTICATION_REQUIRED");
	});
	it("same ID replays original immutable result even after preferences change; new identical intentions remain separate", async () => {
		const f = await fixture();
		const p = await f.prepare();
		const committed = await f.commit();
		await f.prepare({ currency: "JPY", expectedRevision: 2 }, 1);
		await f.commit(1);
		expect(await f.commit()).toEqual(committed);
		expect(await f.receipt()).toEqual(committed);
		expect("proposal" in committed && committed.proposal).toEqual(p.proposal);
		await expect(
			f.prepare({ currency: "JPY", expectedRevision: 3 })
		).rejects.toThrow("INVALID_INPUT");
		await f.prepare({ currency: "JPY", expectedRevision: 3 }, 2);
		await f.commit(2);
		expect((await f.records()).operations).toHaveLength(3);
	});
	it("supports current-user reconnect commit without making the original connection an approval broker", async () => {
		const f = await fixture();
		await f.prepare();
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.connectionId, { revokedAt: Date.now() })
		);
		const next = await f.connect();
		expect(
			await f.t.mutation(preferenceRefs.commit, {
				...next.credential,
				operationId: operationId(),
			})
		).toMatchObject({ state: "committed" });
	});
	it("expires preparation after ten minutes while retaining a thirty-day receipt and persisting failure", async () => {
		const f = await fixture();
		const p = await f.prepare();
		const before = await f.user();
		expect(p.expiresAt - p.createdAt).toBe(OPERATION_RETENTION_MS);
		expect(p.preparedExpiresAt - p.createdAt).toBe(PREFERENCE_PREPARATION_MS);
		vi.useFakeTimers();
		vi.setSystemTime(p.preparedExpiresAt);
		expect(await f.receipt()).toMatchObject({
			errorCode: "OPERATION_EXPIRED",
			state: "expired",
		});
		expect(await f.commit()).toMatchObject({
			errorCode: "OPERATION_EXPIRED",
			state: "failed",
		});
		expect(await f.user()).toEqual(before);
		await f.prepare(f.input, 1);
	});
	it("enforces 20 pending/user before entropy or persistence and releases committed capacity", async () => {
		const f = await fixture();
		for (let index = 0; index < MAX_PENDING_PREFERENCE_OPERATIONS; index += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
			await f.prepare(f.input, index);
		}
		const before = await f.records();
		await expect(f.preflight()).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await expect(f.prepare(f.input, 20)).rejects.toThrow(
			"RESOURCE_LIMIT_EXCEEDED"
		);
		expect(await f.records()).toEqual(before);
		const foreign = await f.connect(true, f.foreignUserId);
		await f.t.query(preferenceRefs.preflight, {
			...foreign.credential,
			input: f.input,
		});
		await f.commit();
		await f.prepare({ currency: "EUR", expectedRevision: 2 }, 20);
	});
});

describe("atomic effects, minimal audit, receipt and byte budgets", () => {
	it.each(["result", "receipt", "audit"])(
		"rolls back every effect on unexpected post-patch %s fault, including known-looking errors",
		async (kind) => {
			const f = await fixture();
			await f.prepare();
			const before = await f.user();
			const records = await f.records();
			const money = await f.money();
			const fault = () => {
				throw new ConvexError({ code: "INVALID_INPUT" });
			};
			if (kind === "result") {
				vi.spyOn(preferenceResultSchema, "parse").mockImplementationOnce(fault);
			}
			if (kind === "receipt") {
				vi.spyOn(preferenceReceiptSchema, "safeParse").mockImplementationOnce(
					fault
				);
			}
			if (kind === "audit") {
				vi.spyOn(
					await import("./preferenceWriteHelpers"),
					"auditPreference"
				).mockImplementationOnce(fault);
			}
			await expect(f.commit()).rejects.toThrow("INVALID_INPUT");
			expect(await f.user()).toEqual(before);
			expect(await f.money()).toEqual(money);
			expect(await f.records()).toEqual(records);
		}
	);
	it("rolls back preparation output faults and audits only IDs, outcome and MCP source", async () => {
		const f = await fixture();
		vi.spyOn(preferenceReceiptSchema, "parse").mockImplementationOnce(() => {
			throw new Error("output fault");
		});
		await expect(f.prepare()).rejects.toThrow("output fault");
		expect(await f.records()).toEqual({ audits: [], operations: [] });
		await f.prepare();
		await f.commit();
		// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
		for (const row of (await f.records()).audits) {
			expect(Object.keys(row).sort()).toEqual([
				"_creationTime",
				"_id",
				"connectionId",
				"createdAt",
				"operation",
				"operationId",
				"outcome",
				"source",
				"userId",
			]);
			expect(row.source).toBe("mcp");
		}
	});
	it("recovers invalid historical proposals independently of proposal admission", async () => {
		const f = await fixture();
		const p = await f.prepare();
		const c = await f.commit();
		await f.patchOperation({ proposal: { ...p.proposal, afterRevision: 0 } });
		expect(await f.receipt()).toEqual(compactPreferenceReceipt(c));
		expect(await f.commit()).toEqual(compactPreferenceReceipt(c));
	});
	it("detects changed immutable prepared input/proposal before effects and keeps a failed receipt", async () => {
		const f = await fixture();
		await f.prepare();
		const before = await f.user();
		await f.patchOperation({ input: { currency: "JPY", expectedRevision: 1 } });
		expect(await f.commit()).toMatchObject({
			errorCode: "REVISION_CONFLICT",
			state: "failed",
		});
		expect(await f.user()).toEqual(before);
	});
	it("prebudgets actual escaped raw legacy fields at preflight and preparation", async () => {
		const f = await fixture();
		await f.patchUser({
			currency: "\u0000".repeat(2048),
			timezone: "\u0000".repeat(2048),
		});
		const before = await f.user();
		const input = { currency: "EUR" as const, expectedRevision: 1 };
		await expect(f.preflight(input)).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await expect(f.prepare(input)).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		expect(await f.records()).toEqual({ audits: [], operations: [] });
		expect(await f.user()).toEqual(before);
	});
	it("admits bounded Unicode, rejects oversize raw metadata, and compacts oversized legacy proposals", async () => {
		const f = await fixture();
		await f.patchUser({ currency: "界".repeat(2048) });
		const p = await f.prepare({ expectedRevision: 1, timezone: "UTC" });
		expect(() =>
			assertPreferenceProposalBudget(p.proposal, p.createdAt)
		).not.toThrow();
		const c = await f.commit();
		expect(preferenceJsonBytes(c)).toBeLessThan(MAX_PREFERENCE_RECEIPT_BYTES);
		const huge = {
			...p,
			proposal: {
				...p.proposal,
				after: { currency: "\u0000".repeat(2048), timezone: "UTC" },
				before: {
					currency: "\u0000".repeat(2048),
					timezone: "\u0000".repeat(2048),
				},
			},
		};
		expect(() =>
			assertPreferenceProposalBudget(huge.proposal, p.createdAt)
		).toThrow("RESOURCE_LIMIT_EXCEEDED");
		expect(recoverPreferenceReceipt(huge)).toEqual(
			compactPreferenceReceipt(huge)
		);
		await f.patchUser({ currency: "x".repeat(2049) });
		await expect(
			f.prepare({ expectedRevision: 2, timezone: "Europe/London" }, 1)
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
	});
	it("bounds compact batches, validates unique 1..10 IDs, and rejects unsafe settings links", async () => {
		const f = await fixture();
		const p = await f.prepare();
		const compact = compactPreferenceReceipt({
			...p,
			committedAt: Number.MAX_VALUE,
			createdAt: Number.MAX_VALUE,
			expiresAt: Number.MAX_VALUE,
			failedAt: Number.MAX_VALUE,
			result: {
				changed: true,
				notice: PREFERENCE_NOTICE,
				revision: Number.MAX_SAFE_INTEGER,
				settingsUrl: `https://${"a".repeat(2000)}.test/settings`,
				source: "mcp",
			},
		});
		expect(preferenceStatusReceiptSchema.safeParse(compact).success).toBe(true);
		const batch = preferenceBatchResultSchema.parse({
			results: new Array(10).fill(compact),
		});
		expect(preferenceJsonBytes(batch)).toBeLessThan(
			MAX_PREFERENCE_RECEIPT_BYTES
		);
		for (const operationIds of [
			[],
			[operationId(), operationId()],
			new Array(11).fill(operationId()),
			["bad"],
		]) {
			expect(
				preferenceBatchInputSchema.safeParse({ operationIds }).success
			).toBe(false);
		}
		expect(
			preferenceBatchInputSchema.parse({ operationIds: [operationId()] })
				.operationIds
		).toHaveLength(1);
		expect(preferenceOperationIdSchema.safeParse("../operation").success).toBe(
			false
		);
		for (const settingsUrl of [
			"https://evil.test/settings?email=private",
			"javascript:alert(1)",
			"https://spendly.test/settings#approve",
			"https://localhost/settings",
		]) {
			expect(
				preferenceReceiptSchema.safeParse({
					...p,
					proposal: { ...p.proposal, settingsUrl },
				}).success
			).toBe(false);
		}
	});
});
