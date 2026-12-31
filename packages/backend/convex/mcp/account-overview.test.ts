import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { forEachSequential } from "../lib/async";
import schema from "../schema";
import { modules } from "../test.setup";
import { accountBalancePageSchema } from "./accountReadContracts";
import { accountReadRefs } from "./accountReads";
import { foundationRefs } from "./foundation";
import { sha256 } from "./oauth";

const RESOURCE = "https://some.convex.site/mcp";
const DATE = "2026-03-01";
const TOKEN = "a".repeat(43);

// Synthetic local SDK/private-query fixtures, never actual-host acceptance.
const fixture = async () => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	for (const flag of ["CYCLE", "EXPENSE", "CATEGORY", "ACCOUNT"]) {
		vi.stubEnv(`SPENDLY_MCP_${flag}_READS_ENABLED`, "true");
	}
	const t = convexTest(schema, modules);
	const tokenHash = await sha256(TOKEN);
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "account-owner",
			createdAt: 1,
			currency: "INR",
			email: "owner@test.invalid",
			timezone: "UTC",
		});
		const foreignUserId = await ctx.db.insert("users", {
			clerkId: "account-foreign",
			createdAt: 1,
			email: "foreign@test.invalid",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "account-overview-client",
			createdAt: 1,
			name: "Fixture",
			redirectUris: ["https://client.test/callback"],
		});
		const connectionId = await ctx.db.insert("mcp_connections", {
			clientId,
			createdAt: 1,
			expiresAt: Date.now() + 600_000,
			rateCount: 0,
			rateWindowStart: Date.now(),
			resource: RESOURCE,
			scopes: ["spendly:read"],
			userId,
		});
		await ctx.db.insert("mcp_oauth_tokens", {
			connectionId,
			expiresAt: Date.now() + 600_000,
			kind: "access",
			scopes: ["spendly:read"],
			tokenHash,
		});
		const accountTypeId = await ctx.db.insert("account_types", {
			balanceNature: "liability",
			createdAt: 1,
			name: "Credit",
			normalizedName: "credit",
			order: 0,
			userId,
		});
		const foreignTypeId = await ctx.db.insert("account_types", {
			balanceNature: "asset",
			createdAt: 1,
			name: "Foreign type",
			normalizedName: "foreign type",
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
			name: "Foreign account",
			startingBalance: 99,
			userId: foreignUserId,
		});
		await ctx.db.patch(userId, { defaultAccountId: accountId });
		return { accountId, accountTypeId, foreignAccountId, userId };
	});
	const connect = async () => {
		const client = new Client(
			{ name: "account-overview", version: "1.0.0" },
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
				requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
			})
		);
		return client;
	};
	return { t, ...ids, connect, credential: { resource: RESOURCE, tokenHash } };
};
type Fixture = Awaited<ReturnType<typeof fixture>>;
type AccountFields = Partial<Omit<Doc<"accounts">, "_id" | "_creationTime">>;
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
const addType = async (f: Fixture) =>
	await f.t.run(
		async (ctx) =>
			await ctx.db.insert("account_types", {
				balanceNature: "asset",
				createdAt: 1,
				name: "Cash",
				normalizedName: "cash",
				order: 1,
				userId: f.userId,
			})
	);
const addOpeningLedger = async (f: Fixture) =>
	await f.t.run(
		async (ctx) =>
			await ctx.db.insert("account_transactions", {
				accountId: f.accountId,
				amount: 1000,
				balanceAfter: 1000,
				createdAt: 1,
				currencySnapshot: "INR",
				date: DATE,
				type: "opening_balance",
				userId: f.userId,
			})
	);
afterEach(() => vi.unstubAllEnvs());

describe("read-only account overview over MCP HTTP", () => {
	it("answers the fictional Cash and Savings balance/default request with read-only tools", async () => {
		const f = await fixture();
		const assetTypeId = await addType(f);
		const savingsId = await addAccount(f, { accountTypeId: assetTypeId });
		await addAccount(f, { isArchived: true });
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.userId, { currency: "USD" });
			await ctx.db.patch(f.accountId, {
				accountTypeId: assetTypeId,
				currency: "INR",
				currentBalance: 1000,
				name: "Cash",
				startingBalance: 800,
			});
			await ctx.db.patch(savingsId, {
				currency: "INR",
				currentBalance: 5000,
				name: "Savings",
				startingBalance: 5000,
			});
		});
		const client = await f.connect();
		try {
			const context = await client.callTool({
				arguments: {},
				name: "spendly_context",
			});
			expect(context.isError).not.toBe(true);
			expect(context.structuredContent).toMatchObject({
				currency: "USD",
				resourceIds: { defaultAccountId: f.accountId },
				warnings: [],
			});
			const result = await client.callTool({
				arguments: {},
				name: "spendly_account_balances",
			});
			expect(result.isError).not.toBe(true);
			const balances = accountBalancePageSchema.parse(result.structuredContent);
			expect(balances).toMatchObject({
				complete: true,
				isDone: true,
				nextCursor: null,
				pageMatchedCount: 2,
			});
			expect(balances.accounts).toEqual([
				expect.objectContaining({
					currency: "INR",
					currencySource: "account_currency",
					currentBalance: 1000,
					id: f.accountId,
					isDefault: true,
					moneyStatus: "known",
					name: "Cash",
					openingBalance: 800,
				}),
				expect.objectContaining({
					currency: "INR",
					currentBalance: 5000,
					id: savingsId,
					isDefault: false,
					moneyStatus: "known",
					name: "Savings",
				}),
			]);
			expect(balances.summary.scope).toBe("matched_page_only");
			expect(balances.summary.fxConversions).toBe(0);
		} finally {
			await client.close();
		}
	});
});

describe("current account overview and default resolution", () => {
	it("identifies an unknown-currency default without borrowing its preferred display label", async () => {
		const f = await fixture();
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.accountId, {
					currency: undefined,
					currentBalance: 250,
					startingBalance: 0,
				})
		);
		const context = await f.t.query(foundationRefs.context, f.credential);
		expect(context).toMatchObject({
			currency: "INR",
			resourceIds: { defaultAccountId: f.accountId },
			warnings: [],
		});
		const page = await f.t.query(accountReadRefs.balances, f.credential);
		expect(page.accounts).toEqual([
			expect.objectContaining({
				currency: null,
				currentBalance: 250,
				id: f.accountId,
				isDefault: true,
				moneyStatus: "unknown",
				openingBalance: 0,
			}),
		]);
		expect(page.summary).toMatchObject({
			available: false,
			currentTotals: null,
			error: "MONEY_CURRENCY_UNKNOWN",
			openingTotals: null,
		});
	});
	it("preserves zero/negative assets and positive liabilities without interpreting their signs", async () => {
		const f = await fixture();
		const assetTypeId = await addType(f);
		const zeroId = await addAccount(f, {
			accountTypeId: assetTypeId,
			currentBalance: 0,
		});
		const negativeId = await addAccount(f, {
			accountTypeId: assetTypeId,
			currentBalance: -40,
		});
		await f.t.run(
			async (ctx) => await ctx.db.patch(f.accountId, { currentBalance: 25 })
		);
		const page = await f.t.query(accountReadRefs.balances, f.credential);
		expect(page.accounts).toEqual([
			expect.objectContaining({
				balanceNature: "liability",
				currentBalance: 25,
				id: f.accountId,
			}),
			expect.objectContaining({
				balanceNature: "asset",
				currentBalance: 0,
				id: zeroId,
			}),
			expect.objectContaining({
				balanceNature: "asset",
				currentBalance: -40,
				id: negativeId,
			}),
		]);
	});
	it("resolves the default separately from empty filtered pages and continuations", async () => {
		const f = await fixture();
		const savingsId = await addAccount(f, { name: "Savings" });
		const first = await f.t.query(accountReadRefs.list, {
			...f.credential,
			limit: 1,
			query: "Savings",
		});
		expect(first).toMatchObject({
			accounts: [],
			complete: false,
			globalFilteredCount: null,
			isDone: false,
		});
		expect(first.nextCursor).not.toBeNull();
		const last = await f.t.query(accountReadRefs.list, {
			...f.credential,
			cursor: first.nextCursor,
			limit: 1,
			query: "Savings",
		});
		expect(last.accounts).toEqual([
			expect.objectContaining({ id: savingsId, isDefault: false }),
		]);
		expect(last).toMatchObject({
			complete: true,
			globalFilteredCount: null,
			nextCursor: null,
		});
		const context = await f.t.query(foundationRefs.context, f.credential);
		expect(context.resourceIds.defaultAccountId).toBe(f.accountId);
		expect(context.warnings).toEqual([]);
	});
	it.each(["unset", "deleted", "foreign", "archived"] as const)(
		"does not invent a replacement for an %s default",
		async (state) => {
			const f = await fixture();
			const replacementId = await addAccount(f);
			await f.t.run(async (ctx) => {
				if (state === "unset") {
					await ctx.db.patch(f.userId, { defaultAccountId: undefined });
				} else if (state === "deleted") {
					await ctx.db.delete(f.accountId);
				} else if (state === "foreign") {
					await ctx.db.patch(f.userId, {
						defaultAccountId: f.foreignAccountId,
					});
				} else {
					await ctx.db.patch(f.accountId, { isArchived: true });
				}
			});
			const context = await f.t.query(foundationRefs.context, f.credential);
			expect(context.resourceIds.defaultAccountId).toBeNull();
			expect(context.warnings).toEqual(
				state === "unset" ? [] : ["DEFAULT_ACCOUNT_UNAVAILABLE"]
			);
			const page = await f.t.query(accountReadRefs.list, {
				...f.credential,
				includeArchived: true,
			});
			expect(page.accounts).toContainEqual(
				expect.objectContaining({ id: replacementId, isDefault: false })
			);
			expect(page.accounts.map((account) => account.id)).not.toContain(
				f.foreignAccountId
			);
			if (state === "archived") {
				// A stored marker on an archived row is not an available default.
				expect(page.accounts).toContainEqual(
					expect.objectContaining({
						activeChoice: false,
						id: f.accountId,
						isArchived: true,
						isDefault: true,
					})
				);
			}
		}
	);
	it("keeps a default with an archived type visible without calling it an active choice", async () => {
		const f = await fixture();
		await f.t.run(
			async (ctx) => await ctx.db.patch(f.accountTypeId, { isArchived: true })
		);
		const context = await f.t.query(foundationRefs.context, f.credential);
		expect(context.resourceIds.defaultAccountId).toBe(f.accountId);
		const detail = await f.t.query(accountReadRefs.get, {
			...f.credential,
			accountId: f.accountId,
		});
		expect(detail.account).toMatchObject({
			accountType: { isArchived: true },
			activeChoice: false,
			isArchived: false,
			isDefault: true,
		});
	});
	it.each(["web", "cli"] as const)(
		"rereads %s default changes and archive/reactivation without restoring an old default",
		async (source) => {
			const f = await fixture();
			const native = f.t.withIdentity({ subject: "account-owner" });
			const savingsId = await addAccount(f, { name: "Savings" });
			const previous = await f.t.query(foundationRefs.context, f.credential);
			expect(previous.resourceIds.defaultAccountId).toBe(f.accountId);
			if (source === "web") {
				await native.mutation(api.users.updateDefaultAccount, {
					accountId: savingsId,
				});
			} else {
				await native.mutation(api.cli.v1.accounts.setDefault, {
					accountId: savingsId,
					expectedRevision: 1,
					idempotencyKey: "overview-default",
				});
			}
			const current = await f.t.query(foundationRefs.context, f.credential);
			expect(current.resourceIds.defaultAccountId).toBe(savingsId);
			expect(
				(await f.t.query(accountReadRefs.list, f.credential)).accounts
					.filter((account) => account.isDefault)
					.map((account) => account.id)
			).toEqual([savingsId]);
			if (source === "web") {
				await native.mutation(api.accounts.archive, {
					accountId: savingsId,
					isArchived: true,
				});
			} else {
				await native.mutation(api.cli.v1.accounts.archive, {
					accountId: savingsId,
					expectedRevision: 2,
					idempotencyKey: "overview-archive",
				});
			}
			expect(
				(await f.t.query(foundationRefs.context, f.credential)).resourceIds
					.defaultAccountId
			).toBeNull();
			expect(
				(await f.t.query(accountReadRefs.list, f.credential)).accounts.map(
					(account) => account.id
				)
			).not.toContain(savingsId);
			if (source === "web") {
				await native.mutation(api.accounts.archive, {
					accountId: savingsId,
					isArchived: false,
				});
			} else {
				await native.mutation(api.cli.v1.accounts.reactivate, {
					accountId: savingsId,
					expectedRevision: 3,
					idempotencyKey: "overview-reactivate",
				});
			}
			expect(
				(await f.t.query(foundationRefs.context, f.credential)).resourceIds
					.defaultAccountId
			).toBeNull();
			expect(
				(
					await f.t.query(accountReadRefs.get, {
						...f.credential,
						accountId: savingsId,
					})
				).account
			).toMatchObject({ isArchived: false, isDefault: false });
		}
	);
});

describe("native account money compatibility in current balance reads", () => {
	it.each(["web", "cli"] as const)(
		"shows %s-created balances without promoting a preferred label or opening ledger snapshot to account currency",
		async (source) => {
			const f = await fixture();
			const native = f.t.withIdentity({ subject: "account-owner" });
			const accountId =
				source === "web"
					? (
							await native.mutation(api.accounts.create, {
								accountTypeId: f.accountTypeId,
								date: DATE,
								name: "Legacy",
								startingBalance: 250,
							})
						)._id
					: (
							await native.mutation(api.cli.v1.accounts.create, {
								accountTypeId: f.accountTypeId,
								date: DATE,
								idempotencyKey: "overview-create",
								name: "Legacy",
								startingBalance: 250,
							})
						).id;
			const page = await f.t.query(accountReadRefs.balances, f.credential);
			expect(page.accounts).toContainEqual(
				expect.objectContaining({
					currency: null,
					currencySource: "unknown",
					currentBalance: 250,
					isDefault: false,
					moneyStatus: "unknown",
					name: "Legacy",
					storedCurrency: null,
				})
			);
			expect(page.accounts).toContainEqual(
				expect.objectContaining({
					currency: "USD",
					currentBalance: -12.25,
					id: f.accountId,
					isDefault: true,
				})
			);
			expect(page.summary).toMatchObject({
				available: false,
				currentTotals: null,
				error: "MONEY_CURRENCY_UNKNOWN",
				openingTotals: null,
			});
			const ledger = await f.t.query(accountReadRefs.ledger, {
				...f.credential,
				accountId,
			});
			expect(ledger.account.currency).toBeNull();
			expect(ledger.entries).toEqual([
				expect.objectContaining({
					balanceAfter: 250,
					currency: "INR",
					currencySource: "transaction_snapshot",
					type: "opening_balance",
				}),
			]);
		}
	);
	it.each(["web", "cli"] as const)(
		"rereads %s balance changes using current account evidence, not preferences or older history",
		async (source) => {
			const f = await fixture();
			const native = f.t.withIdentity({ subject: "account-owner" });
			await f.t.run(
				async (ctx) =>
					await ctx.db.patch(f.accountId, {
						currency: "INR",
						currentBalance: 1000,
						startingBalance: 1000,
					})
			);
			await addOpeningLedger(f);
			await forEachSequential(
				[
					{ balance: 750, currency: "INR", revision: 1 },
					{ balance: 500, currency: "EUR", revision: 2 },
				] as const,
				async (change) => {
					await native.mutation(api.users.updateCurrency, {
						currency: change.currency,
					});
					const before = await f.t.query(accountReadRefs.get, {
						...f.credential,
						accountId: f.accountId,
					});
					expect(before.account).toMatchObject({
						currency: "INR",
						moneyStatus: "known",
					});
					if (source === "web") {
						await native.mutation(api.accounts.updateBalance, {
							accountId: f.accountId,
							date: "2026-03-02",
							expectedRecordedCurrency: "INR",
							newBalance: change.balance,
						});
					} else {
						const adjust = () =>
							native.mutation(api.cli.v1.accounts.adjustBalance, {
								accountId: f.accountId,
								date: "2026-03-02",
								expectedPreferredCurrency: change.currency,
								expectedRevision: change.revision,
								idempotencyKey: `overview-adjust-${change.currency}`,
								newBalance: change.balance,
							});
						if (change.currency === "EUR") {
							await expect(adjust()).rejects.toThrow(
								"recorded currency differs"
							);
							expect(
								await f.t.query(accountReadRefs.get, {
									...f.credential,
									accountId: f.accountId,
								})
							).toEqual(before);
							return;
						}
						await adjust();
					}
					const after = await f.t.query(accountReadRefs.get, {
						...f.credential,
						accountId: f.accountId,
					});
					expect(after.account).toMatchObject({
						currency: "INR",
						currentBalance: change.balance,
						isDefault: true,
						lastModifiedSource: source,
						moneyStatus: "known",
						openingBalance: 1000,
					});
				}
			);
			const ledger = await f.t.query(accountReadRefs.ledger, {
				...f.credential,
				accountId: f.accountId,
			});
			expect(ledger.account).toMatchObject({
				currency: "INR",
				currentBalance: source === "web" ? 500 : 750,
				moneyStatus: "known",
			});
			expect(ledger.balanceAfterKind).toBe("recorded_historical_not_current");
			expect(ledger.entries).toEqual([
				...(source === "web"
					? [
							expect.objectContaining({
								amount: -250,
								balanceAfter: 500,
								currency: "INR",
								moneyStatus: "known",
							}),
						]
					: []),
				expect.objectContaining({
					amount: -250,
					balanceAfter: 750,
					currency: "INR",
					moneyStatus: "known",
				}),
				expect.objectContaining({
					amount: 1000,
					balanceAfter: 1000,
					currency: "INR",
					type: "opening_balance",
				}),
			]);
		}
	);
});
