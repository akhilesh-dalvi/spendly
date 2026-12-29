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
	accountTypePageSchema,
} from "./accountReadContracts";
import {
	accountStatusReceiptSchema,
	accountWriteBatchResultSchema,
	accountWriteReceiptSchema,
	accountWriteResultSchema,
} from "./accountWriteContracts";
import type { McpScope } from "./config";
import { sha256 } from "./oauth";
import { defaultPermissions } from "./permissionContracts";

const RESOURCE = "https://some.convex.site/mcp";
const WEB = "https://spendly.test";
const ISSUER = "https://clerk.test";
const OWNER = "account-create-owner";
const OPENED = "2026-03-15";
const TOKENS = { read: "r".repeat(43), write: "w".repeat(43) };
const cli = api.cli.v1.accounts;

// All transports, permission changes and financial writes use in-memory Convex.
const fixture = async () => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", WEB);
	vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", ISSUER);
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
	const connectionId = await t.run(async ({ db }) => {
		const now = Date.now();
		const expiresAt = now + 600_000;
		const userId = await db.insert("users", {
			clerkId: OWNER,
			createdAt: now,
			currency: "USD",
			email: "account-create@example.test",
		});
		const clientId = await db.insert("mcp_oauth_clients", {
			clientHash: "account-create-fixture",
			createdAt: now,
			name: "Account creation fixture",
			redirectUris: ["https://client.test/callback"],
		});
		const grant = async (role: keyof typeof TOKENS) => {
			const scopes: McpScope[] =
				role === "read" ? ["spendly:read"] : ["spendly:read", "spendly:write"];
			const id = await db.insert("mcp_connections", {
				clientId,
				createdAt: now,
				expiresAt,
				rateCount: 0,
				rateWindowStart: now,
				resource: RESOURCE,
				scopes,
				userId,
			});
			await db.insert("mcp_oauth_tokens", {
				connectionId: id,
				expiresAt,
				kind: "access",
				scopes,
				tokenHash: await sha256(TOKENS[role]),
			});
			return id;
		};
		await grant("read");
		return await grant("write");
	});
	const native = t.withIdentity({ azp: WEB, issuer: ISSUER, subject: OWNER });
	const savingsType = await native.mutation(api.accountTypes.create, {
		balanceNature: "asset",
		name: "Bank",
	});
	const savings = await native.mutation(api.accounts.create, {
		accountTypeId: savingsType._id,
		date: OPENED,
		name: "Savings",
		startingBalance: 5000,
	});
	const wallet = await native.mutation(api.accountTypes.create, {
		balanceNature: "asset",
		name: "Wallet",
	});
	const input = {
		accountTypeId: wallet._id,
		currency: "INR",
		date: OPENED,
		name: "Cash",
		operation: "create_account",
		startingBalance: 1000,
	};
	const withClient = async <T>(
		action: (client: Client) => Promise<T>,
		role: keyof typeof TOKENS = "write",
		observeResponse?: (response: Response) => Promise<void>
	) => {
		const client = new Client(
			{ name: "account-create-fixture", version: "1.0.0" },
			{
				supportedProtocolVersions: ["2025-11-25"],
				versionNegotiation: { mode: "legacy" },
			}
		);
		await client.connect(
			new StreamableHTTPClientTransport(new URL(RESOURCE), {
				fetch: async (inputUrl, init) => {
					const url = new URL(inputUrl);
					const response = await t.fetch(url.pathname + url.search, init);
					await observeResponse?.(response);
					return response;
				},
				requestInit: { headers: { Authorization: `Bearer ${TOKENS[role]}` } },
			})
		);
		try {
			return await action(client);
		} finally {
			await client.close();
		}
	};
	const readNativeState = async () => ({
		accounts: await native.query(api.accounts.getSummary),
		ledger: await native.query(api.accounts.listTransactions, {}),
	});
	return {
		connectionId,
		input,
		native,
		readNativeState,
		savings,
		wallet,
		withClient,
	};
};

type Fixture = Awaited<ReturnType<typeof fixture>>;
const call = (client: Client, name: string, args: Record<string, unknown>) =>
	client.callTool({ arguments: args, name });
const prepare = async (client: Client, input: Record<string, unknown>) =>
	accountWriteReceiptSchema.parse(
		(await call(client, "spendly_prepare_account_operation", input))
			.structuredContent
	);
const commit = async (client: Client, operationId: string) =>
	accountWriteBatchResultSchema.parse(
		(
			await call(client, "spendly_commit_account_operations", {
				operationIds: [operationId],
			})
		).structuredContent
	).results[0];
const status = async (client: Client, operationId: string) =>
	accountStatusReceiptSchema.parse(
		(await call(client, "spendly_account_operation_status", { operationId }))
			.structuredContent
	);
const getAccount = async (client: Client, accountId: string) =>
	accountDetailSchema.parse(
		(await call(client, "spendly_get_account", { accountId })).structuredContent
	).account;
const getLedger = async (client: Client, accountId: string) =>
	accountLedgerPageSchema.parse(
		(await call(client, "spendly_account_ledger", { accountId }))
			.structuredContent
	);

const requireCreated = (receipt: Awaited<ReturnType<typeof commit>>) => {
	if (
		receipt?.state !== "committed" ||
		!receipt.result?.entityId ||
		!receipt.result.openingLedgerId
	) {
		throw new Error("Expected committed account and opening entry IDs");
	}
	return {
		accountId: receipt.result.entityId,
		openingId: receipt.result.openingLedgerId,
	};
};

const getNativeCash = async (f: Fixture, id: string) => {
	const accounts = await f.native.query(api.accounts.list, {});
	const cash = accounts.find((account) => account._id === id);
	if (!cash) {
		throw new Error("Expected created account in native Web reads");
	}
	return cash;
};

const readDefaultIds = async (f: Fixture) => {
	const { accounts } = await f.native.query(api.accounts.getSummary);
	return accounts
		.filter((account) => account.isDefault)
		.map((account) => account._id);
};

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

describe("creating accounts with a reviewed opening balance over local MCP HTTP", () => {
	it("records Cash with 1,000 INR, keeps Savings as default, and recovers a dropped response by ID without another entry", async () => {
		const f = await fixture();
		const before = await f.readNativeState();
		let dropResponse = false;
		const applied = await f.withClient(
			async (client) => {
				const types = accountTypePageSchema.parse(
					(
						await call(client, "spendly_list_account_types", {
							query: "Wallet",
						})
					).structuredContent
				);
				expect(types.types).toMatchObject([
					{
						activeChoice: true,
						balanceNature: "asset",
						id: f.wallet._id,
						name: "Wallet",
					},
				]);
				const reviewed = await prepare(client, {
					...f.input,
					makeDefault: false,
					name: "  Cash  ",
				});
				expect(reviewed).toMatchObject({
					operation: "create_account",
					proposal: {
						after: {
							accountTypeId: f.wallet._id,
							currency: "INR",
							currentBalance: 1000,
							id: null,
							isArchived: false,
							kind: "account",
							name: "Cash",
							revision: 1,
							startingBalance: 1000,
						},
						before: null,
						currencySource: "explicit",
						defaultWillChange: false,
						openingEntry: {
							amount: 1000,
							balanceAfter: 1000,
							currency: "INR",
							date: OPENED,
							type: "opening_balance",
						},
						previousDefaultAccountId: f.savings._id,
						typesToCreate: [],
					},
					result: null,
					state: "prepared",
				});
				expect(await f.readNativeState()).toEqual(before);
				dropResponse = true;
				await expect(commit(client, reviewed.operationId)).rejects.toThrow(
					"Synthetic lost account commit response"
				);
				const receipt = await f.withClient(
					(reader) => status(reader, reviewed.operationId),
					"read"
				);
				expect(receipt).toMatchObject({
					operationId: reviewed.operationId,
					proposal: reviewed.proposal,
					result: {
						defaultAccountId: f.savings._id,
						defaultChanged: false,
						previousDefaultAccountId: f.savings._id,
						source: "mcp",
					},
					state: "committed",
				});
				expect(await commit(client, reviewed.operationId)).toEqual(receipt);
				return requireCreated(receipt);
			},
			"write",
			async (response) => {
				if (dropResponse) {
					dropResponse = false;
					await response.text();
					throw new Error("Synthetic lost account commit response");
				}
			}
		);
		await f.withClient(async (reader) => {
			expect(await getAccount(reader, applied.accountId)).toMatchObject({
				accountType: {
					balanceNature: "asset",
					id: f.wallet._id,
					name: "Wallet",
				},
				createdSource: "mcp",
				currency: "INR",
				currencySource: "account_currency",
				currentBalance: 1000,
				isDefault: false,
				lastModifiedSource: "mcp",
				name: "Cash",
				openingBalance: 1000,
			});
			expect(await getLedger(reader, applied.accountId)).toMatchObject({
				complete: true,
				entries: [
					{
						accountId: applied.accountId,
						amount: 1000,
						balanceAfter: 1000,
						currency: "INR",
						currencySource: "transaction_snapshot",
						id: applied.openingId,
						source: "mcp",
						type: "opening_balance",
					},
				],
			});
		}, "read");
		const cash = await getNativeCash(f, applied.accountId);
		expect(cash).toMatchObject({
			accountTypeId: f.wallet._id,
			createdSource: "mcp",
			currentBalance: 1000,
			lastModifiedSource: "mcp",
			name: "Cash",
			startingBalance: 1000,
		});
		expect(cash).not.toHaveProperty("currency");
		const web = await f.readNativeState();
		expect(web.accounts.accounts).toMatchObject([
			{
				_id: applied.accountId,
				currency: "USD",
				currentBalance: 1000,
				isDefault: false,
			},
			{
				_id: f.savings._id,
				currency: "USD",
				currentBalance: 5000,
				isDefault: true,
			},
		]);
		expect(
			web.ledger.filter((row) => row.accountId === cash._id)
		).toMatchObject([
			{
				_id: applied.openingId,
				amount: 1000,
				balanceAfter: 1000,
				currencySnapshot: "INR",
				source: "mcp",
				type: "opening_balance",
			},
		]);
		expect(web.ledger.filter((row) => row.accountId === f.savings._id)).toEqual(
			before.ledger
		);
		const withSource = { accountId: cash._id, withSource: true };
		expect(await f.native.query(cli.get, withSource)).toMatchObject({
			actionSource: { basis: "last_modified", origin: "mcp" },
			currency: "USD",
			currentBalance: 1000,
			isDefault: false,
			startingBalance: 1000,
		});
		expect(
			await f.native.query(cli.listTransactions, withSource)
		).toMatchObject({
			hasMore: false,
			items: [
				{
					actionSource: { basis: "recorded", origin: "mcp" },
					amount: 1000,
					balanceAfter: 1000,
					id: applied.openingId,
					type: "opening_balance",
				},
			],
		});
	});

	it.each(["web", "cli"] as const)(
		"records omitted currency from the saved preference but does not resolve a same-name native %s account",
		async (surface) => {
			const f = await fixture();
			const nativeInput = {
				accountTypeId: f.wallet._id,
				date: OPENED,
				name: "Cash",
				startingBalance: 50,
			};
			const existingId =
				surface === "web"
					? (await f.native.mutation(api.accounts.create, nativeInput))._id
					: (
							await f.native.mutation(cli.create, {
								...nativeInput,
								expectedPreferredCurrency: "USD",
								idempotencyKey: "native-cash",
							})
						).id;
			const applied = await f.withClient(async (client) => {
				const reviewed = await prepare(client, {
					...f.input,
					currency: undefined,
					startingBalance: -25.5,
				});
				expect(reviewed.proposal).toMatchObject({
					currencySource: "user_default",
					defaultWillChange: false,
					openingEntry: { amount: -25.5, balanceAfter: -25.5, currency: "USD" },
				});
				return requireCreated(await commit(client, reviewed.operationId));
			});
			expect(applied.accountId).not.toBe(existingId);
			await f.native.mutation(api.users.updateCurrency, { currency: "EUR" });
			await f.withClient(async (reader) => {
				const { accounts } = accountPageSchema.parse(
					(await call(reader, "spendly_list_accounts", { query: "Cash" }))
						.structuredContent
				);
				expect(accounts).toMatchObject([
					{
						currency: null,
						currentBalance: 50,
						id: existingId,
						moneyStatus: "unknown",
						name: "Cash",
					},
					{
						balanceNature: "asset",
						currency: "USD",
						currentBalance: -25.5,
						id: applied.accountId,
						name: "Cash",
						openingBalance: -25.5,
					},
				]);
				expect((await getLedger(reader, existingId)).entries).toMatchObject([
					{ amount: 50, currency: "USD", source: surface },
				]);
				expect(
					(await getLedger(reader, applied.accountId)).entries
				).toMatchObject([
					{
						amount: -25.5,
						balanceAfter: -25.5,
						currency: "USD",
						id: applied.openingId,
						source: "mcp",
					},
				]);
			}, "read");
			expect(
				await f.native.query(cli.get, { accountId: existingId })
			).toMatchObject({ currency: "EUR", currentBalance: 50 });
			expect(await readDefaultIds(f)).toEqual([f.savings._id]);
		}
	);

	it.each(["preference", "type", "default"] as const)(
		"rejects a reviewed creation when a native %s change makes it stale",
		async (change) => {
			const f = await fixture();
			await f.withClient(async (client) => {
				const reviewed = await prepare(client, {
					...f.input,
					currency: undefined,
				});
				if (change === "preference") {
					await f.native.mutation(api.users.updateCurrency, {
						currency: "EUR",
					});
				} else if (change === "type") {
					await f.native.mutation(api.accountTypes.update, {
						accountTypeId: f.wallet._id,
						name: "Travel Wallet",
					});
				} else {
					const { _id } = await f.native.mutation(api.accounts.create, {
						accountTypeId: f.savings.accountTypeId,
						date: OPENED,
						name: "Other savings",
						startingBalance: 0,
					});
					await f.native.mutation(api.users.updateDefaultAccount, {
						accountId: _id,
					});
				}
				const before = await f.readNativeState();
				const rejected = await commit(client, reviewed.operationId);
				expect(rejected).toMatchObject({
					errorCode: "REVISION_CONFLICT",
					result: null,
					state: "failed",
				});
				expect(await status(client, reviewed.operationId)).toEqual(rejected);
				expect(await commit(client, reviewed.operationId)).toEqual(rejected);
				expect(await f.readNativeState()).toEqual(before);
			});
		}
	);

	it("allows create-only Cash but does not apply a pending make-default request until edit authority is restored", async () => {
		const f = await fixture();
		await f.withClient(async (client) => {
			const assignDefault = { ...f.input, makeDefault: true, name: "Pocket" };
			const reviewed = await prepare(client, assignDefault);
			const permissions = {
				...defaultPermissions("read"),
				createRecords: true,
			};
			await f.native.mutation(api.mcp.connections.updatePermissions, {
				connectionId: f.connectionId,
				expectedRevision: 1,
				permissions,
			});
			const before = await f.readNativeState();
			expect(await commit(client, reviewed.operationId)).toMatchObject({
				errorCode: "WRITE_PERMISSION_REQUIRED",
				state: "failed",
			});
			expect(await status(client, reviewed.operationId)).toEqual(reviewed);
			expect(await f.readNativeState()).toEqual(before);
			const cash = await prepare(client, f.input);
			requireCreated(await commit(client, cash.operationId));
			expect(await readDefaultIds(f)).toEqual([f.savings._id]);
			await f.native.mutation(api.mcp.connections.updatePermissions, {
				connectionId: f.connectionId,
				expectedRevision: 2,
				permissions: { ...permissions, editRecords: true },
			});
			const applied = await commit(client, reviewed.operationId);
			const { accountId } = requireCreated(applied);
			expect(applied).toMatchObject({
				result: {
					defaultAccountId: accountId,
					defaultChanged: true,
					previousDefaultAccountId: f.savings._id,
				},
			});
			expect(await getAccount(client, accountId)).toMatchObject({
				isDefault: true,
				name: "Pocket",
			});
			expect(await getAccount(client, f.savings._id)).toMatchObject({
				isDefault: false,
				name: "Savings",
			});
		});
	});

	it("does not let edit authority create an account when creation is disabled, but retains its reviewed proposal", async () => {
		const f = await fixture();
		await f.withClient(async (client) => {
			const reviewed = await prepare(client, f.input);
			await f.native.mutation(api.mcp.connections.updatePermissions, {
				connectionId: f.connectionId,
				expectedRevision: 1,
				permissions: { ...defaultPermissions("read"), editRecords: true },
			});
			const before = await f.readNativeState();
			expect(
				await call(client, "spendly_prepare_account_operation", f.input)
			).toMatchObject({
				isError: true,
				structuredContent: { code: "WRITE_PERMISSION_REQUIRED" },
			});
			expect(await commit(client, reviewed.operationId)).toMatchObject({
				errorCode: "WRITE_PERMISSION_REQUIRED",
				state: "failed",
			});
			expect(await status(client, reviewed.operationId)).toEqual(reviewed);
			expect(await f.readNativeState()).toEqual(before);
		});
	});

	it("rolls back account, default and opening after an interrupted commit, then commits once with the same ID", async () => {
		const f = await fixture();
		const before = await f.readNativeState();
		await f.withClient(async (client) => {
			const reviewed = await prepare(client, { ...f.input, makeDefault: true });
			// Inject a transactional failure after the default and opening have been written.
			vi.spyOn(accountWriteResultSchema, "parse").mockImplementationOnce(() => {
				throw new Error("Synthetic account result failure");
			});
			expect(await commit(client, reviewed.operationId)).toMatchObject({
				errorCode: "OUTCOME_UNKNOWN",
				state: "unknown",
			});
			expect(await status(client, reviewed.operationId)).toEqual(reviewed);
			expect(await f.readNativeState()).toEqual(before);
			const applied = await commit(client, reviewed.operationId);
			const { accountId, openingId } = requireCreated(applied);
			expect(await status(client, reviewed.operationId)).toEqual(applied);
			expect(await commit(client, reviewed.operationId)).toEqual(applied);
			expect((await getLedger(client, accountId)).entries).toMatchObject([
				{ amount: 1000, id: openingId, type: "opening_balance" },
			]);
			expect(await readDefaultIds(f)).toEqual([accountId]);
			const after = await f.readNativeState();
			expect(after.ledger).toHaveLength(before.ledger.length + 1);
		});
	});
});
