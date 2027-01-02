import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import {
	type AccountLedgerPage,
	type AccountPage,
	type AccountTypePage,
	accountBalanceInputSchema,
	accountBalancePageSchema,
	accountDetailSchema,
	accountGetInputSchema,
	accountLedgerInputSchema,
	accountLedgerPageSchema,
	accountListInputSchema,
	accountPageSchema,
	accountTotalsInputSchema,
	accountTotalsSchema,
	accountTypeDetailSchema,
	accountTypeGetInputSchema,
	accountTypeListInputSchema,
	accountTypePageSchema,
} from "./accountReadContracts";
import { accountReadRefs } from "./accountReads";
import { accountReadsEnabled } from "./config";

const RESOURCE = "https://account-read.convex.site/mcp";
const DATE = "2026-03-01";
const PRIVATE_FIELDS =
	/tokenHash|userId|email|PRIVATE|storedCurrency|recordedCurrencySnapshot/u;
const fixture = async () => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	for (const flag of ["CYCLE", "EXPENSE", "CATEGORY", "ACCOUNT"]) {
		vi.stubEnv(`SPENDLY_MCP_${flag}_READS_ENABLED`, "true");
	}
	const t = convexTest(schema, modules);
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "account-owner",
			createdAt: 1,
			currency: "INR",
			email: "owner@test.invalid",
		});
		const foreignUserId = await ctx.db.insert("users", {
			clerkId: "account-foreign",
			createdAt: 1,
			email: "private@test.invalid",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "account-client",
			createdAt: 1,
			name: "Fixture",
			redirectUris: ["https://client.test/callback"],
		});
		const connectionId = await ctx.db.insert("mcp_connections", {
			clientId,
			createdAt: 1,
			expiresAt: Date.now() + 86_400_000,
			rateCount: 0,
			rateWindowStart: Date.now(),
			resource: RESOURCE,
			scopes: ["spendly:read"],
			userId,
		});
		const tokenId = await ctx.db.insert("mcp_oauth_tokens", {
			connectionId,
			expiresAt: Date.now() + 600_000,
			kind: "access",
			scopes: ["spendly:read"],
			tokenHash: "a".repeat(64),
		});
		const accountTypeId = await ctx.db.insert("account_types", {
			balanceNature: "liability",
			color: "legacy raw style",
			createdAt: 1,
			icon: "credit-card",
			name: "Credit",
			normalizedName: "credit",
			order: 0,
			userId,
		});
		const foreignTypeId = await ctx.db.insert("account_types", {
			balanceNature: "asset",
			createdAt: 1,
			name: "PRIVATE TYPE",
			normalizedName: "private type",
			order: 0,
			userId: foreignUserId,
		});
		const accountId = await ctx.db.insert("accounts", {
			accountTypeId,
			createdAt: 1,
			currency: "USD",
			currentBalance: -12.25,
			name: "Card",
			startingBalance: -10,
			userId,
		});
		const foreignAccountId = await ctx.db.insert("accounts", {
			accountTypeId: foreignTypeId,
			createdAt: 1,
			currency: "EUR",
			currentBalance: 99,
			name: "PRIVATE ACCOUNT",
			startingBalance: 99,
			userId: foreignUserId,
		});
		await ctx.db.patch(userId, { defaultAccountId: accountId });
		return {
			accountId,
			accountTypeId,
			connectionId,
			foreignAccountId,
			foreignTypeId,
			foreignUserId,
			tokenId,
			userId,
		};
	});
	return {
		t,
		...ids,
		credential: { resource: RESOURCE, tokenHash: "a".repeat(64) },
	};
};
type Fixture = Awaited<ReturnType<typeof fixture>>;
type AccountFields = Partial<Omit<Doc<"accounts">, "_id" | "_creationTime">>;
type LedgerFields = Partial<
	Omit<Doc<"account_transactions">, "_id" | "_creationTime">
>;
const addAccount = async (f: Fixture, values: AccountFields = {}) =>
	await f.t.run(
		async (ctx) =>
			await ctx.db.insert("accounts", {
				accountTypeId: f.accountTypeId,
				createdAt: 2,
				currency: "USD",
				currentBalance: 0,
				name: "Other",
				startingBalance: 0,
				userId: f.userId,
				...values,
			})
	);
const addType = async (
	f: Fixture,
	values: Partial<Omit<Doc<"account_types">, "_id" | "_creationTime">> = {}
) =>
	await f.t.run(
		async (ctx) =>
			await ctx.db.insert("account_types", {
				balanceNature: "asset",
				createdAt: 1,
				name: "Cash",
				normalizedName: "cash",
				order: 1,
				userId: f.userId,
				...values,
			})
	);
const addLedger = async (f: Fixture, values: LedgerFields = {}) =>
	await f.t.run(
		async (ctx) =>
			await ctx.db.insert("account_transactions", {
				accountId: f.accountId,
				amount: -1.25,
				balanceAfter: -12.25,
				createdAt: 1,
				currencySnapshot: "USD",
				date: DATE,
				type: "manual_adjustment",
				userId: f.userId,
				...values,
			})
	);
const addExpense = async (f: Fixture, foreign = false) =>
	await f.t.run(
		async (ctx) =>
			await ctx.db.insert("expenses", {
				accountId: foreign ? f.foreignAccountId : f.accountId,
				amount: 1,
				createdAt: 1,
				currencySnapshot: "USD",
				date: DATE,
				userId: foreign ? f.foreignUserId : f.userId,
			})
	);
const addTransfer = async (
	f: Fixture,
	values: Partial<Omit<Doc<"account_transfers">, "_id" | "_creationTime">> = {}
) => {
	const toAccountId = await addAccount(f);
	return await f.t.run(
		async (ctx) =>
			await ctx.db.insert("account_transfers", {
				amount: 1,
				createdAt: 1,
				date: DATE,
				fromAccountId: f.accountId,
				toAccountId,
				userId: f.userId,
				...values,
			})
	);
};
const reads = (f: Fixture) => [
	() => f.t.query(accountReadRefs.list, f.credential),
	() =>
		f.t.query(accountReadRefs.get, { ...f.credential, accountId: f.accountId }),
	() => f.t.query(accountReadRefs.balances, f.credential),
	() => f.t.query(accountReadRefs.totals, f.credential),
	() =>
		f.t.query(accountReadRefs.ledger, {
			...f.credential,
			accountId: f.accountId,
		}),
	() => f.t.query(accountReadRefs.types, f.credential),
	() =>
		f.t.query(accountReadRefs.type, {
			...f.credential,
			accountTypeId: f.accountTypeId,
		}),
];
const bulkAccounts = async (
	f: Fixture,
	count: number,
	values: AccountFields = {}
) =>
	await f.t.run(async (ctx) => {
		const ids: Id<"accounts">[] = [];
		for (let index = 0; index < count; index += 1) {
			ids.push(
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("accounts", {
					accountTypeId: f.accountTypeId,
					createdAt: index + 2,
					currency: "USD",
					currentBalance: 1,
					name: index === count - 1 ? "Late TARGET" : "Ordinary",
					startingBalance: 0,
					userId: f.userId,
					...values,
				})
			);
		}
		return ids;
	});
afterEach(() => vi.unstubAllEnvs());

describe("account read authorization", () => {
	it("revalidates all seven private queries without a web identity", async () => {
		const f = await fixture();
		for (const read of reads(f)) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			expect(await read()).toBeDefined();
		}
	});
	it.each(["CYCLE", "EXPENSE", "CATEGORY", "ACCOUNT"])(
		"requires the %s read rollout gate at every query",
		async (flag) => {
			const f = await fixture();
			vi.stubEnv(`SPENDLY_MCP_${flag}_READS_ENABLED`, "false");
			for (const read of reads(f)) {
				// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
				await expect(read()).rejects.toThrow("FEATURE_NOT_ENABLED");
			}
		}
	);
	it.each([undefined, "", "TRUE", "1", " true", "true "])(
		"does not enable on approximate flag %j",
		async (flag) => {
			await fixture();
			vi.stubEnv("SPENDLY_MCP_ACCOUNT_READS_ENABLED", flag);
			expect(accountReadsEnabled()).toBe(false);
		}
	);
	it.each([
		"revoked",
		"expired_token",
		"expired_connection",
		"consumed",
		"refresh",
		"missing_read",
		"downgraded",
		"missing_user",
		"bad_resource",
		"missing_token",
	])("rejects %s access on all seven queries", async (condition) => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			if (condition === "revoked") {
				await ctx.db.patch(f.connectionId, { revokedAt: Date.now() });
			}
			if (condition === "expired_token") {
				await ctx.db.patch(f.tokenId, { expiresAt: 0 });
			}
			if (condition === "expired_connection") {
				await ctx.db.patch(f.connectionId, { expiresAt: 0 });
			}
			if (condition === "consumed") {
				await ctx.db.patch(f.tokenId, { consumedAt: 1 });
			}
			if (condition === "refresh") {
				await ctx.db.patch(f.tokenId, { kind: "refresh" });
			}
			if (condition === "missing_read") {
				await ctx.db.patch(f.tokenId, { scopes: [] });
			}
			if (condition === "downgraded") {
				await ctx.db.patch(f.connectionId, { scopes: [] });
			}
			if (condition === "missing_user") {
				await ctx.db.delete(f.userId);
			}
			if (condition === "missing_token") {
				await ctx.db.delete(f.tokenId);
			}
		});
		if (condition === "bad_resource") {
			f.credential.resource = "https://other.test/mcp";
		}
		for (const read of reads(f)) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(read()).rejects.toThrow("AUTHENTICATION_REQUIRED");
		}
	});
	it("hides foreign and malformed account/type IDs and validates selectors", async () => {
		const f = await fixture();
		for (const accountId of [
			f.foreignAccountId,
			f.accountTypeId,
			"not-an-id",
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(
				f.t.query(accountReadRefs.get, { ...f.credential, accountId })
			).rejects.toThrow("RESOURCE_NOT_FOUND");
			await expect(
				f.t.query(accountReadRefs.ledger, { ...f.credential, accountId })
			).rejects.toThrow("RESOURCE_NOT_FOUND");
		}
		await expect(
			f.t.query(accountReadRefs.type, {
				...f.credential,
				accountTypeId: f.foreignTypeId,
			})
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(
			f.t.query(accountReadRefs.list, {
				...f.credential,
				accountTypeId: f.foreignTypeId,
			})
		).rejects.toThrow("RESOURCE_NOT_FOUND");
	});
	it("does not provision, mutate balances or expose credentials/user data", async () => {
		const f = await fixture();
		const before = await f.t.run(async (ctx) => ({
			accounts: await ctx.db.query("accounts").collect(),
			types: await ctx.db.query("account_types").collect(),
			users: await ctx.db.query("users").collect(),
		}));
		for (const read of reads(f)) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			expect(JSON.stringify(await read())).not.toMatch(PRIVATE_FIELDS);
		}
		const after = await f.t.run(async (ctx) => ({
			accounts: await ctx.db.query("accounts").collect(),
			types: await ctx.db.query("account_types").collect(),
			users: await ctx.db.query("users").collect(),
		}));
		expect(after).toEqual(before);
	});
});

describe("complete account totals", () => {
	it("totals all 62 active accounts in one call while balances remain page-only", async () => {
		const f = await fixture();
		await bulkAccounts(f, 61, { currentBalance: 2.25 });
		await bulkAccounts(f, 3, {
			createdAt: 100,
			currentBalance: 100,
			isArchived: true,
		});
		const totals = await f.t.query(accountReadRefs.totals, f.credential);
		expect(totals).toEqual({
			accountCount: 62,
			accountLimit: 1000,
			accountsScanned: 65,
			accountTypeId: null,
			archivedAccountsExcluded: 3,
			balanceKind: "current_not_historical",
			error: null,
			fxConversions: 0,
			includeArchived: false,
			matchingMode: "exact",
			normalizedQuery: null,
			scope: "all_matching_accounts",
			status: "complete",
			total: { amount: 125, currency: "INR" },
		});
		const first = await f.t.query(accountReadRefs.balances, {
			...f.credential,
			limit: 50,
		});
		expect(first.isDone).toBe(false);
		expect(first.summary).toMatchObject({
			accountCount: 50,
			currentTotals: [{ amount: 98, currency: "INR" }],
			scope: "matched_page_only",
		});
		const last = await f.t.query(accountReadRefs.balances, {
			...f.credential,
			cursor: first.nextCursor,
			limit: 50,
		});
		expect(last.isDone).toBe(true);
		expect(last.summary).toMatchObject({
			accountCount: 12,
			currentTotals: [{ amount: 27, currency: "INR" }],
			scope: "matched_page_only",
		});
	});
	it("combines type and normalized name filters before counting excluded archives", async () => {
		const f = await fixture();
		const cash = await addType(f);
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.accountTypeId, { isArchived: true });
		});
		await addAccount(f, { currentBalance: 4, name: "Card Plus" });
		await addAccount(f, { currentBalance: 2, isArchived: true, name: "Card" });
		await addAccount(f, {
			currentBalance: 8,
			isArchived: true,
			name: "Card Plus",
		});
		await addAccount(f, { isArchived: true, name: "Savings" });
		await addAccount(f, {
			accountTypeId: cash,
			currentBalance: 50,
			name: "Card",
		});
		await addAccount(f, {
			accountTypeId: cash,
			isArchived: true,
			name: "Card",
		});
		const { credential } = f;
		const filter = {
			...credential,
			accountTypeId: f.accountTypeId,
			query: " cArD ",
		};
		expect(
			await f.t.query(accountReadRefs.totals, {
				...credential,
				accountTypeId: cash,
			})
		).toMatchObject({
			accountCount: 1,
			archivedAccountsExcluded: 1,
			total: { amount: 50, currency: "INR" },
		});
		expect(await f.t.query(accountReadRefs.totals, filter)).toMatchObject({
			accountCount: 1,
			accountsScanned: 7,
			accountTypeId: f.accountTypeId,
			archivedAccountsExcluded: 1,
			matchingMode: "exact",
			normalizedQuery: "card",
			total: { amount: -12.25, currency: "INR" },
		});
		expect(
			await f.t.query(accountReadRefs.totals, { ...filter, mode: "partial" })
		).toMatchObject({
			accountCount: 2,
			archivedAccountsExcluded: 2,
			matchingMode: "partial",
			total: { amount: -8.25, currency: "INR" },
		});
		expect(
			await f.t.query(accountReadRefs.totals, {
				...filter,
				includeArchived: true,
				mode: "partial",
			})
		).toMatchObject({
			accountCount: 4,
			archivedAccountsExcluded: 0,
			includeArchived: true,
			total: { amount: 1.75, currency: "INR" },
		});
	});
	it("distinguishes no owned accounts and no matches from a real zero", async () => {
		const f = await fixture();
		await addAccount(f, { currentBalance: 12.25 });
		await addAccount(f, { isArchived: true, name: "Dormant" });
		expect(await f.t.query(accountReadRefs.totals, f.credential)).toMatchObject(
			{
				accountCount: 2,
				error: null,
				status: "complete",
				total: { amount: 0, currency: "INR" },
			}
		);
		expect(
			await f.t.query(accountReadRefs.totals, {
				...f.credential,
				query: "Dormant",
			})
		).toMatchObject({
			accountCount: 0,
			accountsScanned: 3,
			archivedAccountsExcluded: 1,
			error: null,
			status: "no_matching_accounts",
			total: null,
		});
		const empty = await fixture();
		await empty.t.run(async (ctx) => await ctx.db.delete(empty.accountId));
		expect(
			await empty.t.query(accountReadRefs.totals, empty.credential)
		).toMatchObject({
			accountCount: 0,
			accountsScanned: 0,
			archivedAccountsExcluded: 0,
			error: null,
			status: "no_matching_accounts",
			total: null,
		});
	});
	it("relabels the signed current total with the preferred currency without changing stored rows", async () => {
		const f = await fixture();
		await addAccount(f, {
			currency: "EUR",
			currentBalance: 0.1,
			startingBalance: Number.MAX_VALUE,
		});
		await addAccount(f, { currentBalance: 0.2 });
		const rows = () =>
			f.t.run(async (ctx) => await ctx.db.query("accounts").collect());
		const before = await rows();
		expect(
			(await f.t.query(accountReadRefs.totals, f.credential)).total
		).toEqual({ amount: -11.95, currency: "INR" });
		await f.t.run(
			async (ctx) => await ctx.db.patch(f.userId, { currency: "EUR" })
		);
		expect(
			(await f.t.query(accountReadRefs.totals, f.credential)).total
		).toEqual({ amount: -11.95, currency: "EUR" });
		expect(await rows()).toEqual(before);
	});
	it("returns counts but no total for an unsafe sum or matched amount only", async () => {
		const f = await fixture();
		await addAccount(f, { currentBalance: Number.MAX_VALUE, isArchived: true });
		expect(await f.t.query(accountReadRefs.totals, f.credential)).toMatchObject(
			{
				accountCount: 1,
				archivedAccountsExcluded: 1,
				status: "complete",
				total: { amount: -12.25, currency: "INR" },
			}
		);
		const unavailable = {
			error: "MONEY_AMOUNT_UNSAFE",
			status: "total_unavailable",
			total: null,
		};
		expect(
			await f.t.query(accountReadRefs.totals, {
				...f.credential,
				includeArchived: true,
			})
		).toMatchObject({
			...unavailable,
			accountCount: 2,
			accountsScanned: 2,
			archivedAccountsExcluded: 0,
		});
		await bulkAccounts(f, 2, { currentBalance: Number.MAX_SAFE_INTEGER });
		expect(await f.t.query(accountReadRefs.totals, f.credential)).toMatchObject(
			{
				...unavailable,
				accountCount: 3,
				accountsScanned: 4,
				archivedAccountsExcluded: 1,
			}
		);
	});
	it.each([false, true])(
		"admits exactly 1,000 owned accounts and rejects 1,001 even if filtered out (archived=%s)",
		async (isArchived) => {
			const f = await fixture();
			await bulkAccounts(f, 999);
			expect(
				await f.t.query(accountReadRefs.totals, f.credential)
			).toMatchObject({
				accountCount: 1000,
				accountLimit: 1000,
				accountsScanned: 1000,
				status: "complete",
				total: { amount: 986.75, currency: "INR" },
			});
			await addAccount(f, { isArchived });
			await expect(
				f.t.query(accountReadRefs.totals, { ...f.credential, query: "Card" })
			).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		}
	);
	it("hides foreign, malformed and missing type selectors", async () => {
		const f = await fixture();
		const missing = await addType(f);
		await f.t.run(async (ctx) => await ctx.db.delete(missing));
		for (const accountTypeId of [f.foreignTypeId, "not-an-id", missing]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each selector against the same fixture.
			await expect(
				f.t.query(accountReadRefs.totals, { ...f.credential, accountTypeId })
			).rejects.toThrow("RESOURCE_NOT_FOUND");
		}
	});
	it.each(["foreign", "missing"])(
		"rejects a %s stored type even on a filtered-out archived account",
		async (kind) => {
			const f = await fixture();
			const accountTypeId =
				kind === "foreign" ? f.foreignTypeId : await addType(f);
			await addAccount(f, {
				accountTypeId,
				isArchived: true,
				name: "Excluded",
			});
			if (kind === "missing") {
				await f.t.run(async (ctx) => await ctx.db.delete(accountTypeId));
			}
			await expect(
				f.t.query(accountReadRefs.totals, {
					...f.credential,
					accountTypeId: f.accountTypeId,
					query: "Card",
				})
			).rejects.toThrow("DATA_INTEGRITY_ERROR");
		}
	);
	it.each([
		{ cursor: null },
		{ limit: 20 },
		{ sort: "created_asc" },
		{ userId: "caller" },
	])("rejects out-of-contract selectors %j", async (input) => {
		const f = await fixture();
		expect(accountTotalsInputSchema.safeParse(input).success).toBe(false);
		await expect(
			f.t.query(accountReadRefs.totals, { ...f.credential, ...input })
		).rejects.toThrow();
	});
});

describe("account metadata and raw signed money", () => {
	it("preserves liability signs, default, provenance and legacy revision 1", async () => {
		const f = await fixture();
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.accountId, {
					createdSource: "web",
					lastModifiedSource: "mcp",
					updatedAt: 10,
				})
		);
		const result = await f.t.query(accountReadRefs.get, {
			...f.credential,
			accountId: f.accountId,
		});
		expect(accountDetailSchema.parse(result).account).toMatchObject({
			balanceNature: "liability",
			createdSource: "web",
			currency: "INR",
			currentBalance: -12.25,
			isArchived: false,
			isDefault: true,
			lastModifiedSource: "mcp",
			openingBalance: -10,
			revision: 1,
			updatedAt: 10,
		});
	});
	it.each([0, -0, -25, 1.23])(
		"accepts signed balance %s without conversion",
		async (amount) => {
			const f = await fixture();
			await f.t.run(
				async (ctx) =>
					await ctx.db.patch(f.accountId, {
						currentBalance: amount,
						startingBalance: amount,
					})
			);
			const result = await f.t.query(accountReadRefs.get, {
				...f.credential,
				accountId: f.accountId,
			});
			expect(result.account.currentBalance).toBe(amount);
			expect(result.account.openingBalance).toBe(amount);
		}
	);
	it.each([undefined, "XYZ", "usd", " USD "])(
		"ignores an account's saved currency %s",
		async (currency) => {
			const f = await fixture();
			await f.t.run((ctx) => ctx.db.patch(f.accountId, { currency }));
			const { account } = await f.t.query(accountReadRefs.get, {
				...f.credential,
				accountId: f.accountId,
			});
			expect(account).toMatchObject({
				currency: "INR",
				currentBalance: -12.25,
			});
		}
	);
	it.each([undefined, "XYZ", ""])(
		"uses the USD default for unavailable or unsupported preferences (%s)",
		async (currency) => {
			const f = await fixture();
			await f.t.run((ctx) => ctx.db.patch(f.userId, { currency }));
			const { account } = await f.t.query(accountReadRefs.get, {
				...f.credential,
				accountId: f.accountId,
			});
			expect(account).toMatchObject({
				currency: "USD",
				currentBalance: -12.25,
			});
		}
	);
	it.each(["startingBalance", "currentBalance"] as const)(
		"retains extra legacy decimals in %s",
		async (field) => {
			const f = await fixture();
			await f.t.run((ctx) => ctx.db.patch(f.accountId, { [field]: 0.001 }));
			const { account } = await f.t.query(accountReadRefs.get, {
				...f.credential,
				accountId: f.accountId,
			});
			expect(
				account[field === "startingBalance" ? "openingBalance" : field]
			).toBe(0.001);
		}
	);
	it.each([Number.MAX_VALUE, Number.NaN, Number.POSITIVE_INFINITY])(
		"rejects non-finite or unsafe balances %s even without a saved currency",
		async (currentBalance) => {
			const f = await fixture();
			await f.t.run(
				async (ctx) =>
					await ctx.db.patch(f.accountId, {
						currency: undefined,
						currentBalance,
					})
			);
			await expect(
				f.t.query(accountReadRefs.get, {
					...f.credential,
					accountId: f.accountId,
				})
			).rejects.toThrow("MONEY_AMOUNT_UNSAFE");
		}
	);
	it("includes owned archived types in joins but not active choices", async () => {
		const f = await fixture();
		await f.t.run(
			async (ctx) => await ctx.db.patch(f.accountTypeId, { isArchived: true })
		);
		const result = await f.t.query(accountReadRefs.list, f.credential);
		expect(result.accounts[0]).toMatchObject({
			accountType: { id: f.accountTypeId, isArchived: true },
			activeChoice: false,
		});
		expect(
			(await f.t.query(accountReadRefs.types, f.credential)).types
		).toEqual([]);
		expect(
			(
				await f.t.query(accountReadRefs.types, {
					...f.credential,
					includeArchived: true,
				})
			).types[0]?.activeChoice
		).toBe(false);
	});
	it("filters archives and matches trim/case exact or partial names without choosing", async () => {
		const f = await fixture();
		const archived = await addAccount(f, { isArchived: true, name: " card " });
		expect(
			(
				await f.t.query(accountReadRefs.list, {
					...f.credential,
					query: " CARD ",
				})
			).accounts.map((row) => row.id)
		).toEqual([f.accountId]);
		expect(
			(
				await f.t.query(accountReadRefs.list, {
					...f.credential,
					includeArchived: true,
					mode: "partial",
					query: "ar",
				})
			).accounts.map((row) => row.id)
		).toEqual([f.accountId, archived]);
		expect(
			(
				await f.t.query(accountReadRefs.get, {
					...f.credential,
					accountId: archived,
				})
			).account.activeChoice
		).toBe(false);
	});
	it.each(["foreign", "missing"])(
		"fails closed for a %s stored account type",
		async (kind) => {
			const f = await fixture();
			await f.t.run(async (ctx) => {
				if (kind === "foreign") {
					await ctx.db.patch(f.accountId, { accountTypeId: f.foreignTypeId });
				} else {
					await ctx.db.delete(f.accountTypeId);
				}
			});
			await expect(
				f.t.query(accountReadRefs.list, {
					...f.credential,
					query: "no matches",
				})
			).rejects.toThrow("DATA_INTEGRITY_ERROR");
			await expect(
				f.t.query(accountReadRefs.balances, f.credential)
			).rejects.toThrow("DATA_INTEGRITY_ERROR");
		}
	);
});

describe("page-scoped exact balance summaries", () => {
	it("totals signed balances in the preference regardless of saved currency", async () => {
		const f = await fixture();
		await addAccount(f, { currentBalance: 0.25, startingBalance: 2 });
		await addAccount(f, {
			currency: "EUR",
			currentBalance: -4,
			startingBalance: 0,
		});
		const result = await f.t.query(accountReadRefs.balances, f.credential);
		expect(accountBalancePageSchema.parse(result).summary).toEqual({
			accountCount: 3,
			available: true,
			balanceKind: "current_not_historical",
			currentTotals: [{ amount: -16, currency: "INR" }],
			error: null,
			fxConversions: 0,
			openingTotals: [{ amount: -8, currency: "INR" }],
			scope: "matched_page_only",
		});
		expect(result.globalFilteredCount).toBe(3);
	});
	it.each([undefined, "XYZ"])(
		"includes balances whose saved currency is %s",
		async (currency) => {
			const f = await fixture();
			await addAccount(f, {
				currency,
				currentBalance: 2.25,
				startingBalance: 5,
			});
			const { summary } = await f.t.query(
				accountReadRefs.balances,
				f.credential
			);
			expect(summary).toMatchObject({
				accountCount: 2,
				available: true,
				currentTotals: [{ amount: -10, currency: "INR" }],
				error: null,
				openingTotals: [{ amount: -5, currency: "INR" }],
			});
		}
	);
	it("relabels fractional balances, ledger values and exact totals INR → JPY → INR without changing rows", async () => {
		const f = await fixture();
		await f.t.run((ctx) =>
			ctx.db.patch(f.accountId, {
				currentBalance: 0.1 + 0.2,
				startingBalance: -(0.1 + 0.2),
			})
		);
		const other = await addAccount(f, {
			currency: undefined,
			currentBalance: 1,
			startingBalance: -1,
		});
		const entry = await addLedger(f, {
			amount: 12.345,
			balanceAfter: 0.1 + 0.2,
			currencySnapshot: "USD",
		});
		const native = f.t.withIdentity({ subject: "account-owner" });
		const readStorage = () =>
			f.t.run(
				async ({ db }) =>
					await Promise.all([db.get(f.accountId), db.get(other), db.get(entry)])
			);
		const before = await readStorage();
		const ledgerInput = { ...f.credential, accountId: f.accountId };
		const readMoney = () =>
			Promise.all([
				f.t.query(accountReadRefs.balances, f.credential),
				f.t.query(accountReadRefs.ledger, ledgerInput),
			]);
		const initial = await readMoney();
		await native.mutation(api.users.updateCurrency, { currency: "JPY" });
		const [page, ledger] = await readMoney();
		expect(page.summary).toMatchObject({
			currentTotals: [{ amount: 1.3, currency: "JPY" }],
			openingTotals: [{ amount: -1.3, currency: "JPY" }],
		});
		expect(page.accounts).toMatchObject([
			{ currency: "JPY", currentBalance: 0.3, openingBalance: -0.3 },
			{ currency: "JPY", currentBalance: 1, openingBalance: -1 },
		]);
		expect(ledger.entries[0]).toMatchObject({
			amount: 12.345,
			balanceAfter: 0.3,
			currency: "JPY",
		});
		await native.mutation(api.users.updateCurrency, { currency: "INR" });
		expect(await readMoney()).toEqual(initial);
		expect(await readStorage()).toEqual(before);
	});
	it.each(["currentBalance", "startingBalance"] as const)(
		"suppresses both totals if aggregate %s arithmetic is unsafe",
		async (field) => {
			const f = await fixture();
			await f.t.run(
				async (ctx) =>
					await ctx.db.patch(f.accountId, { [field]: 4_600_000_000_000_000 })
			);
			await addAccount(f, { [field]: 4_600_000_000_000_000 });
			expect(
				(await f.t.query(accountReadRefs.balances, f.credential)).summary
			).toMatchObject({
				available: false,
				currentTotals: null,
				error: "MONEY_AMOUNT_UNSAFE",
				openingTotals: null,
			});
		}
	);
	it("empty matched pages have no fabricated currency zeros and remain resumable", async () => {
		const f = await fixture();
		await addAccount(f);
		const result = await f.t.query(accountReadRefs.balances, {
			...f.credential,
			limit: 1,
			query: "absent",
		});
		expect(result.summary).toMatchObject({
			accountCount: 0,
			available: true,
			currentTotals: [],
			openingTotals: [],
		});
		expect(result).toMatchObject({
			complete: false,
			globalFilteredCount: null,
			pageMatchedCount: 0,
			scanned: 1,
		});
		expect(result.nextCursor).not.toBeNull();
	});
});

describe("bounded account pagination and cursor isolation", () => {
	it("finds a late match beyond 600 rows through empty pages, no 500-row sample", async () => {
		const f = await fixture();
		const ids = await bulkAccounts(f, 605);
		let cursor: string | null = null;
		let scanned = 0;
		let pages = 0;
		const found: string[] = [];
		do {
			// biome-ignore lint/performance/noAwaitInLoops: Read each page in sequence using the preceding cursor or fixture state.
			const result: AccountPage = await f.t.query(accountReadRefs.list, {
				...f.credential,
				cursor,
				limit: 50,
				mode: "partial",
				query: "target",
			});
			expect(accountPageSchema.safeParse(result).success).toBe(true);
			expect(result.scanned).toBeLessThanOrEqual(50);
			expect(result.globalFilteredCount).toBeNull();
			scanned += result.scanned;
			pages += 1;
			found.push(...result.accounts.map((row) => row.id));
			cursor = result.nextCursor;
		} while (cursor);
		expect(scanned).toBe(606);
		expect(pages).toBe(13);
		expect(found).toEqual(ids.slice(-1));
	});
	it("uses createdAt and deterministic ties, both sort directions without duplicates", async () => {
		const f = await fixture();
		await bulkAccounts(f, 60, { createdAt: 1 });
		for (const sort of ["created_asc", "created_desc"] as const) {
			let cursor: string | null = null;
			const ids: string[] = [];
			do {
				// biome-ignore lint/performance/noAwaitInLoops: Read each page in sequence using the preceding cursor or fixture state.
				const page: AccountPage = await f.t.query(accountReadRefs.list, {
					...f.credential,
					cursor,
					limit: 11,
					sort,
				});
				ids.push(...page.accounts.map((row) => row.id));
				cursor = page.nextCursor;
			} while (cursor);
			expect(ids).toHaveLength(61);
			expect(new Set(ids).size).toBe(61);
		}
	});
	it("balance summary count/totals are page-only even on the final page", async () => {
		const f = await fixture();
		await bulkAccounts(f, 60);
		const first = await f.t.query(accountReadRefs.balances, {
			...f.credential,
			limit: 50,
		});
		const last = await f.t.query(accountReadRefs.balances, {
			...f.credential,
			cursor: first.nextCursor,
			limit: 50,
		});
		expect(first.summary.accountCount).toBe(50);
		expect(first.complete).toBe(false);
		expect(last.summary.accountCount).toBe(11);
		expect(last.complete).toBe(true);
		expect(last.globalFilteredCount).toBeNull();
		expect(last.summary.currentTotals).toEqual([
			{ amount: 11, currency: "INR" },
		]);
	});
	it.each([
		"query",
		"mode",
		"sort",
		"archive",
		"type",
		"operation",
		"credential",
		"user",
		"tamper",
	])("rejects cursor reuse across %s", async (change) => {
		const f = await fixture();
		await addAccount(f);
		const otherType = await addType(f);
		const first = await f.t.query(accountReadRefs.list, {
			...f.credential,
			limit: 1,
		});
		const args = { ...f.credential, cursor: first.nextCursor, limit: 1 };
		if (change === "query") {
			await expect(
				f.t.query(accountReadRefs.list, { ...args, query: "other" })
			).rejects.toThrow("INVALID_INPUT");
		}
		if (change === "mode") {
			await expect(
				f.t.query(accountReadRefs.list, { ...args, mode: "partial" })
			).rejects.toThrow("INVALID_INPUT");
		}
		if (change === "sort") {
			await expect(
				f.t.query(accountReadRefs.list, { ...args, sort: "created_desc" })
			).rejects.toThrow("INVALID_INPUT");
		}
		if (change === "archive") {
			await expect(
				f.t.query(accountReadRefs.list, { ...args, includeArchived: true })
			).rejects.toThrow("INVALID_INPUT");
		}
		if (change === "type") {
			await expect(
				f.t.query(accountReadRefs.list, { ...args, accountTypeId: otherType })
			).rejects.toThrow("INVALID_INPUT");
		}
		if (change === "operation") {
			await expect(f.t.query(accountReadRefs.balances, args)).rejects.toThrow(
				"INVALID_INPUT"
			);
		}
		if (change === "credential") {
			await f.t.run(
				async (ctx) =>
					await ctx.db.insert("mcp_oauth_tokens", {
						connectionId: f.connectionId,
						expiresAt: Date.now() + 600_000,
						kind: "access",
						scopes: ["spendly:read"],
						tokenHash: "b".repeat(64),
					})
			);
			await expect(
				f.t.query(accountReadRefs.list, { ...args, tokenHash: "b".repeat(64) })
			).rejects.toThrow("INVALID_INPUT");
		}
		if (change === "user") {
			await f.t.run(
				async (ctx) =>
					await ctx.db.patch(f.connectionId, { userId: f.foreignUserId })
			);
			await expect(f.t.query(accountReadRefs.list, args)).rejects.toThrow(
				"INVALID_INPUT"
			);
		}
		if (change === "tamper") {
			await expect(
				f.t.query(accountReadRefs.list, { ...args, cursor: `${args.cursor}x` })
			).rejects.toThrow("INVALID_INPUT");
		}
	});
	it("reauthorizes continuation after revocation", async () => {
		const f = await fixture();
		await addAccount(f);
		const page = await f.t.query(accountReadRefs.list, {
			...f.credential,
			limit: 1,
		});
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.connectionId, { revokedAt: Date.now() })
		);
		await expect(
			f.t.query(accountReadRefs.list, {
				...f.credential,
				cursor: page.nextCursor,
			})
		).rejects.toThrow("AUTHENTICATION_REQUIRED");
	});
});

describe("recorded ledger reads", () => {
	it("keeps historical numbers unchanged and labels all values with the preference", async () => {
		const f = await fixture();
		await addLedger(f, {
			amount: -1,
			balanceAfter: -50,
			currencySnapshot: "EUR",
			note: "historical",
			source: "cli_agent",
		});
		await addLedger(f, {
			amount: 0,
			balanceAfter: -49,
			createdAt: 2,
			currencySnapshot: undefined,
		});
		const result = accountLedgerPageSchema.parse(
			await f.t.query(accountReadRefs.ledger, {
				...f.credential,
				accountId: f.accountId,
				sort: "date_asc",
			})
		);
		expect(result.account.currentBalance).toBe(-12.25);
		expect(result.balanceAfterKind).toBe("recorded_historical_not_current");
		expect(result.entries[0]).toMatchObject({
			amount: -1,
			balanceAfter: -50,
			currency: "INR",
			note: "historical",
			source: "cli_agent",
		});
		expect(result.entries[1]).toMatchObject({
			amount: 0,
			balanceAfter: -49,
			currency: "INR",
		});
	});
	it.each(["amount", "balanceAfter"] as const)(
		"keeps fractional %s with a zero-decimal preference",
		async (field) => {
			const f = await fixture();
			await f.t.run((ctx) => ctx.db.patch(f.userId, { currency: "JPY" }));
			await addLedger(f, { [field]: -0.25 });
			const { entries } = await f.t.query(accountReadRefs.ledger, {
				...f.credential,
				accountId: f.accountId,
			});
			expect(entries[0]).toMatchObject({ [field]: -0.25, currency: "JPY" });
		}
	);
	it.each(["amount", "balanceAfter"] as const)(
		"rejects unsafe ledger %s even without a snapshot",
		async (field) => {
			const f = await fixture();
			await addLedger(f, {
				currencySnapshot: undefined,
				[field]: Number.MAX_VALUE,
			});
			await expect(
				f.t.query(accountReadRefs.ledger, {
					...f.credential,
					accountId: f.accountId,
				})
			).rejects.toThrow("MONEY_AMOUNT_UNSAFE");
		}
	);
	it("ignores an unsupported ledger snapshot", async () => {
		const f = await fixture();
		await addLedger(f, { currencySnapshot: "XYZ" });
		expect(
			(
				await f.t.query(accountReadRefs.ledger, {
					...f.credential,
					accountId: f.accountId,
				})
			).entries[0]
		).toMatchObject({
			currency: "INR",
		});
	});
	it("uses real date [from,to) filtering within the owned account boundary", async () => {
		const f = await fixture();
		await addLedger(f, { date: "2026-02-28" });
		const included = await addLedger(f);
		await addLedger(f, { date: "2026-03-02" });
		await addLedger(f, {
			accountId: f.foreignAccountId,
			userId: f.foreignUserId,
		});
		const page = await f.t.query(accountReadRefs.ledger, {
			...f.credential,
			accountId: f.accountId,
			from: DATE,
			to: "2026-03-02",
		});
		expect(page.entries.map((row) => row.id)).toEqual([included]);
		expect(page.scanned).toBe(1);
	});
	it.each(["2026-02-30", "2025-02-29", "2026-13-01", "2026-03-01T00:00:00Z"])(
		"rejects invalid filter date %s",
		async (from) => {
			const f = await fixture();
			await expect(
				f.t.query(accountReadRefs.ledger, {
					...f.credential,
					accountId: f.accountId,
					from,
				})
			).rejects.toThrow("INVALID_INPUT");
		}
	);
	it("rejects inverted/equal dates and corrupt stored dates", async () => {
		const f = await fixture();
		await expect(
			f.t.query(accountReadRefs.ledger, {
				...f.credential,
				accountId: f.accountId,
				from: DATE,
				to: DATE,
			})
		).rejects.toThrow("INVALID_INPUT");
		await addLedger(f, { date: "2026-02-30" });
		await expect(
			f.t.query(accountReadRefs.ledger, {
				...f.credential,
				accountId: f.accountId,
			})
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
	});
	it("paginates 605 ledger entries before type filtering, stable ties and empty late pages", async () => {
		const f = await fixture();
		const target = await f.t.run(async (ctx) => {
			let last: Id<"account_transactions"> | undefined;
			for (let i = 0; i < 605; i += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				last = await ctx.db.insert("account_transactions", {
					accountId: f.accountId,
					amount: -1,
					balanceAfter: -i,
					createdAt: i,
					currencySnapshot: "USD",
					date: DATE,
					type: i === 604 ? "opening_balance" : "manual_adjustment",
					userId: f.userId,
				});
			}
			return last;
		});
		let cursor: string | null = null;
		let count = 0;
		const ids: string[] = [];
		do {
			// biome-ignore lint/performance/noAwaitInLoops: Read each page in sequence using the preceding cursor or fixture state.
			const page: AccountLedgerPage = await f.t.query(accountReadRefs.ledger, {
				...f.credential,
				accountId: f.accountId,
				cursor,
				limit: 50,
				sort: "date_asc",
				type: "opening_balance",
			});
			count += page.scanned;
			ids.push(...page.entries.map((row) => row.id));
			expect(page.globalFilteredCount).toBeNull();
			cursor = page.nextCursor;
		} while (cursor);
		expect(count).toBe(605);
		expect(ids).toEqual([target]);
	});
	it("supports single-sided date bounds and signed zero entries", async () => {
		const f = await fixture();
		await addLedger(f, { amount: -0, balanceAfter: 0, date: "2024-02-28" });
		const leap = await addLedger(f, {
			amount: 0,
			balanceAfter: -1,
			date: "2024-02-29",
		});
		const args = { ...f.credential, accountId: f.accountId };
		expect(
			(
				await f.t.query(accountReadRefs.ledger, { ...args, from: "2024-02-29" })
			).entries.map((row) => row.id)
		).toEqual([leap]);
		const before = await f.t.query(accountReadRefs.ledger, {
			...args,
			to: "2024-02-29",
		});
		expect(before.entries).toHaveLength(1);
		expect(before.entries[0]?.amount).toBe(-0);
	});
	it("binds ledger continuation to dates/type/order/account", async () => {
		const f = await fixture();
		await addLedger(f);
		await addLedger(f);
		const other = await addAccount(f);
		const first = await f.t.query(accountReadRefs.ledger, {
			...f.credential,
			accountId: f.accountId,
			limit: 1,
		});
		for (const change of [
			{ from: DATE },
			{ to: "2026-04-01" },
			{ type: "expense" as const },
			{ sort: "date_asc" as const },
			{ accountId: other },
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(
				f.t.query(accountReadRefs.ledger, {
					...f.credential,
					accountId: f.accountId,
					cursor: first.nextCursor,
					...change,
				})
			).rejects.toThrow("INVALID_INPUT");
		}
	});
	it("returns available owned expense/transfer links and explicit missing/not-linked availability", async () => {
		const f = await fixture();
		const expenseId = await addExpense(f);
		const transferId = await addTransfer(f);
		await addLedger(f, { expenseId, transferId });
		const args = { ...f.credential, accountId: f.accountId };
		expect(
			(await f.t.query(accountReadRefs.ledger, args)).entries[0]
		).toMatchObject({
			expense: { availability: "available", id: expenseId },
			transfer: { availability: "available", id: transferId },
		});
		await f.t.run(async (ctx) => {
			await ctx.db.delete(expenseId);
			await ctx.db.delete(transferId);
		});
		expect(
			(await f.t.query(accountReadRefs.ledger, args)).entries[0]
		).toMatchObject({
			expense: { availability: "missing", id: null },
			transfer: { availability: "missing", id: null },
		});
		await addLedger(f, { createdAt: 3 });
		expect(
			(await f.t.query(accountReadRefs.ledger, args)).entries[0]?.expense
				.availability
		).toBe("not_linked");
	});
	it.each([
		"ledger_owner",
		"expense",
		"transfer_owner",
		"transfer_endpoint",
		"transfer_unrelated",
		"endpoint_type",
	])(
		"fails closed on foreign/corrupt %s joins before filtering",
		async (kind) => {
			const f = await fixture();
			let expenseId: Id<"expenses"> | undefined;
			let transferId: Id<"account_transfers"> | undefined;
			if (kind === "expense") {
				expenseId = await addExpense(f, true);
			}
			if (kind === "transfer_owner") {
				transferId = await addTransfer(f, { userId: f.foreignUserId });
			}
			if (kind === "transfer_endpoint") {
				transferId = await addTransfer(f, { toAccountId: f.foreignAccountId });
			}
			if (kind === "transfer_unrelated") {
				const other = await addAccount(f);
				transferId = await addTransfer(f, { fromAccountId: other });
			}
			if (kind === "endpoint_type") {
				const other = await addAccount(f, { accountTypeId: f.foreignTypeId });
				transferId = await addTransfer(f, { toAccountId: other });
			}
			await addLedger(f, {
				expenseId,
				transferId,
				...(kind === "ledger_owner" ? { userId: f.foreignUserId } : {}),
			});
			await expect(
				f.t.query(accountReadRefs.ledger, {
					...f.credential,
					accountId: f.accountId,
					type: "opening_balance",
				})
			).rejects.toThrow("DATA_INTEGRITY_ERROR");
		}
	);
});

describe("account type metadata and verified archived usage", () => {
	it("preserves explicit type revisions and provenance without claiming legacy sources", async () => {
		const f = await fixture();
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.accountTypeId, {
					createdSource: "web",
					lastModifiedSource: "mcp",
					revision: 3,
					updatedAt: 8,
				})
		);
		const result = await f.t.query(accountReadRefs.type, {
			...f.credential,
			accountTypeId: f.accountTypeId,
		});
		expect(result.accountType).toMatchObject({
			createdSource: "web",
			lastModifiedSource: "mcp",
			revision: 3,
			updatedAt: 8,
		});
		const legacy = await addType(f);
		expect(
			(
				await f.t.query(accountReadRefs.type, {
					...f.credential,
					accountTypeId: legacy,
				})
			).accountType
		).toMatchObject({
			createdSource: null,
			lastModifiedSource: null,
			revision: 1,
			updatedAt: null,
		});
	});
	it("counts active and archived accounts, preserves legacy1 and raw styles", async () => {
		const f = await fixture();
		await addAccount(f, { isArchived: true });
		const result = accountTypeDetailSchema.parse(
			await f.t.query(accountReadRefs.type, {
				...f.credential,
				accountTypeId: f.accountTypeId,
			})
		);
		expect(result.accountType).toMatchObject({
			activeChoice: true,
			color: "legacy raw style",
			revision: 1,
			usage: {
				accountCount: 2,
				activeAccountCount: 1,
				archivedAccountCount: 1,
				canDelete: false,
				complete: true,
				countKind: "exact",
				scope: "all_accounts_including_archived",
			},
		});
	});
	it("empty usage is informational deletion eligibility, not authorization", async () => {
		const f = await fixture();
		const id = await addType(f, { isArchived: true });
		expect(
			(
				await f.t.query(accountReadRefs.type, {
					...f.credential,
					accountTypeId: id,
				})
			).accountType
		).toMatchObject({
			activeChoice: false,
			usage: { accountCount: 0, canDelete: true, complete: true },
		});
	});
	it("counts all 1000, not a 500 sample; over 1000 is explicit verified lower bound", async () => {
		const f = await fixture();
		await bulkAccounts(f, 999, { isArchived: true });
		const exact = await f.t.query(accountReadRefs.type, {
			...f.credential,
			accountTypeId: f.accountTypeId,
		});
		expect(exact.accountType.usage).toMatchObject({
			accountCount: 1000,
			archivedAccountCount: 999,
			complete: true,
			countKind: "exact",
		});
		await addAccount(f);
		const partial = await f.t.query(accountReadRefs.type, {
			...f.credential,
			accountTypeId: f.accountTypeId,
		});
		expect(partial.accountType.usage).toMatchObject({
			accountCount: 1000,
			canDelete: false,
			complete: false,
			countKind: "verified_lower_bound",
		});
	});
	it("rejects foreign corrupt usage, including overflow sentinel", async () => {
		const f = await fixture();
		await bulkAccounts(f, 999);
		await addAccount(f, { userId: f.foreignUserId });
		await expect(
			f.t.query(accountReadRefs.type, {
				...f.credential,
				accountTypeId: f.accountTypeId,
			})
		).rejects.toThrow("DATA_INTEGRITY_ERROR");
	});
	it("paginates 605 types with exact/partial discovery and archived filtering", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			for (let i = 0; i < 605; i += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("account_types", {
					balanceNature: "asset",
					createdAt: 1,
					isArchived: i === 604,
					name: i === 604 ? " Late TARGET " : "Ordinary",
					normalizedName: `type-${i}`,
					order: i + 1,
					userId: f.userId,
				});
			}
		});
		let cursor: string | null = null;
		let scanned = 0;
		const names: string[] = [];
		do {
			// biome-ignore lint/performance/noAwaitInLoops: Read each page in sequence using the preceding cursor or fixture state.
			const page: AccountTypePage = await f.t.query(accountReadRefs.types, {
				...f.credential,
				cursor,
				includeArchived: true,
				limit: 50,
				query: "late target",
			});
			expect(accountTypePageSchema.safeParse(page).success).toBe(true);
			scanned += page.scanned;
			names.push(...page.types.map((row) => row.name));
			expect(page.types.every((row) => !row.activeChoice)).toBe(true);
			cursor = page.nextCursor;
		} while (cursor);
		expect(scanned).toBe(606);
		expect(names).toEqual([" Late TARGET "]);
	});
	it("binds type cursors to selectors and separates list operation", async () => {
		const f = await fixture();
		await addType(f);
		const page = await f.t.query(accountReadRefs.types, {
			...f.credential,
			limit: 1,
		});
		for (const change of [
			{ query: "Cash" },
			{ mode: "partial" as const },
			{ sort: "order_desc" as const },
			{ includeArchived: true },
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(
				f.t.query(accountReadRefs.types, {
					...f.credential,
					cursor: page.nextCursor,
					...change,
				})
			).rejects.toThrow("INVALID_INPUT");
		}
		await expect(
			f.t.query(accountReadRefs.list, {
				...f.credential,
				cursor: page.nextCursor,
			})
		).rejects.toThrow("INVALID_INPUT");
	});
});

describe("bounded strict account read contracts", () => {
	it("exposes six strict input schemas with flat selectors and bounded defaults", () => {
		for (const input of [
			accountListInputSchema,
			accountBalanceInputSchema,
			accountTypeListInputSchema,
		]) {
			expect(input.safeParse({}).success).toBe(true);
			expect(input.safeParse({ limit: 51 }).success).toBe(false);
			expect(input.safeParse({ limit: 0 }).success).toBe(false);
			expect(input.safeParse({ userId: "caller" }).success).toBe(false);
			expect(input.safeParse({ query: "   " }).success).toBe(false);
		}
		expect(accountGetInputSchema.safeParse({ accountId: "id" }).success).toBe(
			true
		);
		expect(
			accountTypeGetInputSchema.safeParse({ accountTypeId: "id" }).success
		).toBe(true);
		expect(
			accountLedgerInputSchema.safeParse({
				accountId: "id",
				from: "2024-02-29",
			}).success
		).toBe(true);
	});
	it("all seven outputs validate; oversized fields never silently truncate", async () => {
		const f = await fixture();
		const results = await Promise.all(reads(f).map((read) => read()));
		const schemas = [
			accountPageSchema,
			accountDetailSchema,
			accountBalancePageSchema,
			accountTotalsSchema,
			accountLedgerPageSchema,
			accountTypePageSchema,
			accountTypeDetailSchema,
		];
		for (const [index, output] of results.entries()) {
			expect(schemas[index]?.safeParse(output).success).toBe(true);
		}
		await f.t.run(
			async (ctx) => await ctx.db.patch(f.accountId, { name: "x".repeat(201) })
		);
		await expect(
			f.t.query(accountReadRefs.get, {
				...f.credential,
				accountId: f.accountId,
			})
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
	});
	it("fails safely on an output over 32768 UTF-8 bytes, not silent page truncation", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			for (let i = 0; i < 20; i += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("account_transactions", {
					accountId: f.accountId,
					amount: 0,
					balanceAfter: 0,
					createdAt: i,
					currencySnapshot: "USD",
					date: DATE,
					note: "€".repeat(1000),
					type: "manual_adjustment",
					userId: f.userId,
				});
			}
		});
		await expect(
			f.t.query(accountReadRefs.ledger, {
				...f.credential,
				accountId: f.accountId,
				limit: 20,
			})
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		expect(
			(
				await f.t.query(accountReadRefs.ledger, {
					...f.credential,
					accountId: f.accountId,
					limit: 1,
				})
			).entries
		).toHaveLength(1);
	});
});
