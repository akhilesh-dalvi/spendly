import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";
import {
	accountDetailSchema,
	accountLedgerPageSchema,
	accountPageSchema,
} from "./accountReadContracts";
import {
	accountWriteBatchResultSchema,
	accountWriteReceiptSchema,
} from "./accountWriteContracts";
import { sha256 } from "./oauth";

const RESOURCE = "https://some.convex.site/mcp";
const OPENED = "2026-03-01";
const ADJUSTED = "2026-03-02";
const OWNER = "account-detail-owner";
const OTHER = "account-detail-other";
const READ = "r".repeat(43);
const WRITE = "w".repeat(43);

// All SDK requests and native writes use this isolated in-memory backend.
const fixture = async () => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	for (const phase of [
		"CYCLE_READS",
		"EXPENSE_READS",
		"CATEGORY_READS",
		"ACCOUNT_READS",
		"ACCOUNT_WRITES",
	]) {
		vi.stubEnv(`SPENDLY_MCP_${phase}_ENABLED`, "true");
	}
	const t = convexTest(schema, modules);
	await t.run(async (ctx) => {
		const now = Date.now();
		const userId = await ctx.db.insert("users", {
			clerkId: OWNER,
			createdAt: now,
			currency: "INR",
			email: "owner@example.test",
			timezone: "UTC",
		});
		await ctx.db.insert("users", {
			clerkId: OTHER,
			createdAt: now,
			currency: "USD",
			email: "other@example.test",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "account-detail-fixture",
			createdAt: now,
			name: "Fixture",
			redirectUris: ["https://client.test/callback"],
		});
		const grant = async (secret: string, canWrite: boolean) => {
			const expiresAt = now + 600_000;
			const scopes = canWrite
				? ["spendly:read" as const, "spendly:write" as const]
				: ["spendly:read" as const];
			const connectionId = await ctx.db.insert("mcp_connections", {
				clientId,
				createdAt: now,
				expiresAt,
				rateCount: 0,
				rateWindowStart: now,
				resource: RESOURCE,
				scopes,
				userId,
			});
			await ctx.db.insert("mcp_oauth_tokens", {
				connectionId,
				expiresAt,
				kind: "access",
				scopes,
				tokenHash: await sha256(secret),
			});
		};
		await grant(READ, false);
		await grant(WRITE, true);
	});
	const withClient = async <T>(
		action: (client: Client) => Promise<T>,
		token = READ
	) => {
		const client = new Client(
			{ name: "account-detail-fixture", version: "1.0.0" },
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
				requestInit: { headers: { Authorization: `Bearer ${token}` } },
			})
		);
		try {
			return await action(client);
		} finally {
			await client.close();
		}
	};
	const native = t.withIdentity({ subject: OWNER });
	const wallet = await native.mutation(api.accountTypes.create, {
		balanceNature: "asset",
		color: "#336699",
		icon: "wallet",
		name: "Wallet",
	});
	return { native, t, wallet, withClient };
};

type Fixture = Awaited<ReturnType<typeof fixture>>;

const call = (client: Client, name: string, args: Record<string, unknown>) =>
	client.callTool({ arguments: args, name });

const getAccount = async (client: Client, accountId: string) =>
	accountDetailSchema.parse(
		(await call(client, "spendly_get_account", { accountId })).structuredContent
	).account;

const findCash = async (client: Client, includeArchived = false) =>
	accountPageSchema.parse(
		(
			await call(client, "spendly_list_accounts", {
				includeArchived,
				query: " CASH ",
			})
		).structuredContent
	);

// Use the real explicit-currency writer for recorded fixtures; preference is not evidence.
const recordCash = async (f: Fixture) => {
	const id = await f.withClient(async (client) => {
		const proposal = accountWriteReceiptSchema.parse(
			(
				await call(client, "spendly_prepare_account_operation", {
					accountTypeId: f.wallet._id,
					currency: "INR",
					date: OPENED,
					makeDefault: true,
					name: "Cash",
					operation: "create_account",
					startingBalance: 800,
				})
			).structuredContent
		);
		const [receipt] = accountWriteBatchResultSchema.parse(
			(
				await call(client, "spendly_commit_account_operations", {
					operationIds: [proposal.operationId],
				})
			).structuredContent
		).results;
		if (receipt?.state !== "committed" || !receipt.result?.entityId) {
			throw new Error("Expected a committed account fixture");
		}
		return receipt.result.entityId;
	}, WRITE);
	const accountId = await f.t.run(async (ctx) =>
		ctx.db.normalizeId("accounts", id)
	);
	if (!accountId) {
		throw new Error("Expected an account ID");
	}
	return accountId;
};

const accountState = (f: Fixture) =>
	f.t.run(async ({ db }) => ({
		accounts: await db.query("accounts").collect(),
		ledger: await db.query("account_transactions").collect(),
		types: await db.query("account_types").collect(),
		users: await db.query("users").collect(),
	}));

const createOtherCash = async (f: Fixture) => {
	const other = f.t.withIdentity({ subject: OTHER });
	const type = await other.mutation(api.accountTypes.create, {
		balanceNature: "asset",
		name: "Other owner's wallet",
	});
	return await other.mutation(api.accounts.create, {
		accountTypeId: type._id,
		date: OPENED,
		name: "Cash",
		startingBalance: 71,
	});
};

afterEach(() => vi.unstubAllEnvs());

describe("read-only account detail over MCP HTTP", () => {
	it("keeps same-name choices separate and gets the exact selected account rather than a total", async () => {
		const f = await fixture();
		const accountId = await recordCash(f);
		await f.native.mutation(api.accounts.updateBalance, {
			accountId,
			date: ADJUSTED,
			expectedRecordedCurrency: "INR",
			newBalance: 1000,
		});
		await f.native.mutation(api.users.updateCurrency, { currency: "USD" });
		const { id: sameNameId } = await f.native.mutation(
			api.cli.v1.accounts.create,
			{
				accountTypeId: f.wallet._id,
				date: OPENED,
				idempotencyKey: "same-name-cash",
				name: "Cash",
				startingBalance: 0,
			}
		);
		await createOtherCash(f);
		const before = await accountState(f);
		await f.withClient(async (client) => {
			const { tools } = await client.listTools();
			expect(tools).toContainEqual(
				expect.objectContaining({
					annotations: expect.objectContaining({ readOnlyHint: true }),
					name: "spendly_get_account",
				})
			);
			await expect(
				call(client, "spendly_prepare_account_operation", {
					accountId,
					expectedRevision: 2,
					name: "Blocked rename",
					operation: "update_account",
				})
			).rejects.toThrow(
				'Insufficient scope: required "spendly:read spendly:write"'
			);
			const candidates = await findCash(client);
			expect(candidates).toMatchObject({ complete: true, pageMatchedCount: 2 });
			expect(candidates.accounts.map((row) => row.id)).toEqual([
				accountId,
				sameNameId,
			]);
			const detail = await getAccount(client, accountId);
			expect(detail).toMatchObject({
				accountType: {
					balanceNature: "asset",
					color: "#336699",
					icon: "wallet",
					id: f.wallet._id,
					isArchived: false,
					name: "Wallet",
				},
				activeChoice: true,
				balanceNature: "asset",
				currency: "INR",
				currencySource: "account_currency",
				currentBalance: 1000,
				id: accountId,
				isArchived: false,
				isDefault: true,
				moneyStatus: "known",
				name: "Cash",
				openingBalance: 800,
				storedCurrency: "INR",
			});
			expect(await getAccount(client, sameNameId)).toMatchObject({
				currency: null,
				currentBalance: 0,
				id: sameNameId,
				isDefault: false,
				moneyStatus: "unknown",
			});
			const context = await call(client, "spendly_context", {});
			expect(context.structuredContent).toMatchObject({
				currency: "USD",
				permissions: { createRecords: false, editRecords: false, read: true },
				resourceIds: { defaultAccountId: accountId },
			});
			const ledger = accountLedgerPageSchema.parse(
				(
					await call(client, "spendly_account_ledger", {
						accountId,
						to: ADJUSTED,
					})
				).structuredContent
			);
			expect(ledger.account).toEqual(detail);
			expect(ledger.balanceAfterKind).toBe("recorded_historical_not_current");
			expect(ledger.entries).toEqual([
				expect.objectContaining({
					balanceAfter: 800,
					currency: "INR",
					date: OPENED,
					type: "opening_balance",
				}),
			]);
		});
		const web = await f.native.query(api.accounts.get, { accountId });
		expect(web).toMatchObject({
			accountTypeName: "Wallet",
			currentBalance: 1000,
		});
		expect(web).not.toHaveProperty("currency");
		expect(
			await f.native.query(api.cli.v1.accounts.get, { accountId })
		).toMatchObject({
			accountType: { balanceNature: "asset", id: f.wallet._id, name: "Wallet" },
			currency: "USD",
			currentBalance: 1000,
			isDefault: true,
		});
		expect(await accountState(f)).toEqual(before);

		await f.native.mutation(api.accounts.archive, {
			accountId,
			isArchived: true,
		});
		await f.withClient(async (client) => {
			const active = await findCash(client);
			expect(active.accounts).toEqual([
				expect.objectContaining({ id: sameNameId, isDefault: false }),
			]);
			expect(
				(await findCash(client, true)).accounts.map((row) => row.id)
			).toEqual([accountId, sameNameId]);
			expect(await getAccount(client, accountId)).toMatchObject({
				activeChoice: false,
				currency: "INR",
				currentBalance: 1000,
				id: accountId,
				isArchived: true,
				isDefault: false,
			});
		});
	});

	it("keeps an MCP opening entry's origin after newer CLI and Web account changes", async () => {
		const f = await fixture();
		const accountId = await recordCash(f);
		const withSource = { accountId, withSource: true };
		const cli = api.cli.v1.accounts;
		const created = await f.native.query(cli.get, withSource);
		expect(created).toMatchObject({
			actionSource: { basis: "last_modified", origin: "mcp" },
			revision: 1,
		});
		const opening = await f.native.query(cli.listTransactions, withSource);
		expect(opening).toMatchObject({
			hasMore: false,
			items: [
				{
					actionSource: { basis: "recorded", origin: "mcp" },
					amount: 800,
					balanceAfter: 800,
					type: "opening_balance",
				},
			],
		});

		await f.native.mutation(api.users.updateCurrency, { currency: "INR" });
		await f.native.mutation(cli.adjustBalance, {
			accountId,
			agent: true,
			date: ADJUSTED,
			expectedPreferredCurrency: "INR",
			expectedRevision: 1,
			idempotencyKey: "provenance-balance-adjustment",
			newBalance: 850,
		});
		expect(await f.native.query(cli.get, withSource)).toMatchObject({
			actionSource: { basis: "last_modified", origin: "cli_agent" },
			revision: 2,
		});
		await f.native.mutation(api.accounts.update, {
			accountId,
			name: "Cash box",
		});
		const beforeReads = await accountState(f);
		expect(await f.native.query(cli.get, withSource)).toMatchObject({
			actionSource: { basis: "last_modified", origin: "web" },
			currentBalance: 850,
			revision: 3,
		});
		expect(await f.native.query(cli.get, { accountId })).not.toHaveProperty(
			"actionSource"
		);
		const first = await f.native.query(cli.listTransactions, {
			...withSource,
			limit: 1,
		});
		expect(first).toMatchObject({
			hasMore: true,
			items: [
				{
					actionSource: { basis: "recorded", origin: "cli_agent" },
					amount: 50,
					balanceAfter: 850,
					type: "manual_adjustment",
				},
			],
		});
		if (!first.nextCursor) {
			throw new Error("Expected a continuation to the opening entry");
		}
		expect(
			await f.native.query(cli.listTransactions, {
				...withSource,
				cursor: first.nextCursor,
				limit: 1,
			})
		).toEqual(opening);
		await f.withClient(async (client) => {
			expect(await getAccount(client, accountId)).toMatchObject({
				createdSource: "mcp",
				lastModifiedSource: "web",
				revision: 3,
			});
		});
		expect(await accountState(f)).toEqual(beforeReads);
	});

	it.each(["web", "cli"] as const)(
		"rereads %s account and type edits without changing saved money",
		async (source) => {
			const f = await fixture();
			const accountId = await recordCash(f);
			const card = await f.native.mutation(api.accountTypes.create, {
				balanceNature: "liability",
				name: "Card",
			});
			const before = await accountState(f);
			await f.withClient(async (client) => {
				expect(await getAccount(client, accountId)).toMatchObject({
					accountType: { id: f.wallet._id, name: "Wallet" },
					name: "Cash",
				});
				const accountEdit = {
					accountId,
					accountTypeId: card._id,
					name: "Shared cash",
				};
				const typeEdit = {
					accountTypeId: card._id,
					color: "#663399",
					icon: "coins",
					name: "Credit",
				};
				if (source === "web") {
					await f.native.mutation(api.accounts.update, accountEdit);
					await f.native.mutation(api.accountTypes.update, typeEdit);
				} else {
					await f.native.mutation(api.cli.v1.accounts.update, {
						...accountEdit,
						expectedRevision: 1,
						idempotencyKey: "detail-account-edit",
					});
					const { editSnapshot } = await f.native.query(
						api.cli.v1.accountTypes.previewEdit,
						typeEdit
					);
					await f.native.mutation(api.cli.v1.accountTypes.edit, {
						...typeEdit,
						expectedEditSnapshot: editSnapshot,
						idempotencyKey: "detail-type-edit",
					});
				}
				const updated = await getAccount(client, accountId);
				expect(updated).toMatchObject({
					accountType: {
						balanceNature: "liability",
						color: "#663399",
						icon: "coins",
						id: card._id,
						isArchived: false,
						name: "Credit",
					},
					activeChoice: true,
					balanceNature: "liability",
					currency: "INR",
					currentBalance: 800,
					isDefault: true,
					moneyStatus: "known",
					name: "Shared cash",
					openingBalance: 800,
				});
				await f.native.mutation(api.accountTypes.archive, {
					accountTypeId: card._id,
					isArchived: true,
				});
				expect(await getAccount(client, accountId)).toEqual({
					...updated,
					accountType: { ...updated.accountType, isArchived: true },
					activeChoice: false,
				});
			});
			const after = await accountState(f);
			expect(after.ledger).toEqual(before.ledger);
			expect(after.users).toEqual(before.users);
		}
	);

	it("uses the account revision for direct edits and the snapshot for linked type edits", async () => {
		const f = await fixture();
		const accountId = await recordCash(f);
		const before = await accountState(f);
		await f.withClient(async (client) => {
			const rename = (expectedRevision: number) =>
				call(client, "spendly_prepare_account_operation", {
					accountId,
					expectedRevision,
					name: "Household cash",
					operation: "update_account",
				});
			const commit = async (operationId: string) =>
				accountWriteBatchResultSchema.parse(
					(
						await call(client, "spendly_commit_account_operations", {
							operationIds: [operationId],
						})
					).structuredContent
				).results[0];
			const initial = await getAccount(client, accountId);
			expect(initial.revision).toBe(1);
			const stale = accountWriteReceiptSchema.parse(
				(await rename(initial.revision)).structuredContent
			);
			const native = await f.native.mutation(api.cli.v1.accounts.update, {
				accountId,
				expectedRevision: initial.revision,
				idempotencyKey: "revision-account-cli",
				name: "Family cash",
			});
			expect(native.revision).toBe(2);
			expect(await rename(initial.revision)).toMatchObject({
				isError: true,
				structuredContent: { code: "REVISION_CONFLICT" },
			});
			expect(await commit(stale.operationId)).toMatchObject({
				errorCode: "REVISION_CONFLICT",
				result: null,
				state: "failed",
			});

			const current = await getAccount(client, accountId);
			expect(current).toMatchObject({ name: "Family cash", revision: 2 });
			const linked = accountWriteReceiptSchema.parse(
				(await rename(current.revision)).structuredContent
			);
			await f.native.mutation(api.accountTypes.update, {
				accountTypeId: f.wallet._id,
				name: "Physical cash",
			});
			const afterTypeEdit = await getAccount(client, accountId);
			expect(afterTypeEdit).toEqual({
				...current,
				accountType: { ...current.accountType, name: "Physical cash" },
			});
			expect(await commit(linked.operationId)).toMatchObject({
				errorCode: "REVISION_CONFLICT",
				result: null,
				state: "failed",
			});
			expect(await getAccount(client, accountId)).toEqual(afterTypeEdit);

			const fresh = accountWriteReceiptSchema.parse(
				(await rename(afterTypeEdit.revision)).structuredContent
			);
			expect(fresh.proposal).toMatchObject({
				after: { name: "Household cash", revision: 3 },
				before: { name: "Family cash", revision: 2 },
			});
			expect(await commit(fresh.operationId)).toMatchObject({
				result: { changed: true, revision: 3 },
				state: "committed",
			});
			expect(await getAccount(client, accountId)).toMatchObject({
				accountType: afterTypeEdit.accountType,
				createdSource: "mcp",
				currency: "INR",
				lastModifiedSource: "mcp",
				name: "Household cash",
				revision: 3,
			});
		}, WRITE);
		expect(await f.native.query(api.accounts.get, { accountId })).toMatchObject(
			{
				currentBalance: 800,
				name: "Household cash",
				revision: 3,
			}
		);
		expect((await accountState(f)).ledger).toEqual(before.ledger);
	});

	it.each([undefined, "XYZ"])(
		"leaves signed native money unlabelled with stored currency %s",
		async (storedCurrency) => {
			const f = await fixture();
			const { _id: accountId } = await f.native.mutation(api.accounts.create, {
				accountTypeId: f.wallet._id,
				date: OPENED,
				name: "Legacy cash",
				startingBalance: -25,
			});
			if (storedCurrency !== undefined) {
				await f.t.run((ctx) =>
					ctx.db.patch(accountId, { currency: storedCurrency })
				);
			}
			await f.native.mutation(api.users.updateCurrency, { currency: "EUR" });
			await f.withClient(async (client) => {
				expect(await getAccount(client, accountId)).toMatchObject({
					currency: null,
					currencySource: "unknown",
					currentBalance: -25,
					isDefault: true,
					moneyStatus: storedCurrency === undefined ? "unknown" : "unsupported",
					storedCurrency: storedCurrency ?? null,
				});
				const ledger = accountLedgerPageSchema.parse(
					(await call(client, "spendly_account_ledger", { accountId }))
						.structuredContent
				);
				expect(ledger.entries).toEqual([
					expect.objectContaining({
						balanceAfter: -25,
						currency: "INR",
						currencySource: "transaction_snapshot",
						type: "opening_balance",
					}),
				]);
			});
		}
	);

	it("returns the same safe detail error for missing and foreign accounts", async () => {
		const f = await fixture();
		const foreign = await createOtherCash(f);
		const missing = await f.native.mutation(api.accounts.create, {
			accountTypeId: f.wallet._id,
			date: OPENED,
			name: "Missing cash",
			startingBalance: 22,
		});
		await f.t.run((ctx) => ctx.db.delete(missing._id));
		await f.withClient(async (client) => {
			const denied = await call(client, "spendly_get_account", {
				accountId: foreign._id,
			});
			const absent = await call(client, "spendly_get_account", {
				accountId: missing._id,
			});
			expect(denied).toMatchObject({ isError: true });
			expect(denied.structuredContent).toEqual({
				code: "RESOURCE_NOT_FOUND",
				helpUrl: expect.any(String),
				recoverUsingSameOperationId: false,
				retryable: false,
			});
			expect(absent).toEqual(denied);
		});
	});

	it.each(["missing", "foreign"] as const)(
		"fails closed for an owned account with a %s type reference",
		async (brokenType) => {
			const f = await fixture();
			const accountId = await recordCash(f);
			if (brokenType === "missing") {
				await f.t.run((ctx) => ctx.db.delete(f.wallet._id));
			} else {
				const foreign = await createOtherCash(f);
				await f.t.run((ctx) =>
					ctx.db.patch(accountId, { accountTypeId: foreign.accountTypeId })
				);
			}
			const before = await accountState(f);
			await f.withClient(async (client) => {
				const result = await call(client, "spendly_get_account", { accountId });
				expect(result).toMatchObject({ isError: true });
				expect(result.structuredContent).toEqual({
					code: "DATA_INTEGRITY_ERROR",
					helpUrl: expect.any(String),
					recoverUsingSameOperationId: false,
					retryable: false,
				});
			});
			expect(await accountState(f)).toEqual(before);
		}
	);
});
