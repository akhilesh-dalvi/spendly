import { ConvexError } from "convex/values";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import {
	DEFAULT_ACCOUNT_TYPES,
	MAX_ACCOUNT_TYPES_PER_USER,
} from "../accountTypeHelpers";
import schema from "../schema";
import { modules } from "../test.setup";
import { accountReadRefs } from "./accountReads";
import {
	accountJsonBytes,
	assertAccountProposalBudget,
	MAX_ACCOUNT_RECEIPT_BYTES,
	recoverAccountReceipt,
} from "./accountWriteBudgetHelpers";
import {
	type AccountWriteCommand,
	accountOperationIdSchema,
	accountStatusReceiptSchema,
	accountWriteBatchInputSchema,
	accountWriteBatchResultSchema,
	accountWriteCommandSchema,
	accountWriteReceiptSchema,
	accountWriteResultSchema,
	compactAccountReceipt,
} from "./accountWriteContracts";
import { accountFingerprint, MAX_ACCOUNTS } from "./accountWriteHelpers";
import {
	accountWriteRefs,
	MAX_PENDING_ACCOUNT_OPERATIONS,
} from "./accountWrites";
import { type McpScope, READ_SCOPE, WRITE_SCOPE } from "./config";
import { OPERATION_RETENTION_MS } from "./foundation";

const RESOURCE = "https://test-mcp.convex.site/mcp";
const SHA256 = /^[a-f0-9]{64}$/u;
type AccountCommandInput = z.input<typeof accountWriteCommandSchema>;
const operationId = (index = 0) => index.toString().padStart(43, "a");
const fixture = async () => {
	for (const flag of [
		"CYCLE_READS",
		"EXPENSE_READS",
		"CATEGORY_READS",
		"ACCOUNT_READS",
		"ACCOUNT_WRITES",
	]) {
		vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, "true");
	}
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	const t = convexTest(schema, modules);
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "owner",
			createdAt: Date.now(),
			currency: "USD",
			email: "owner@example.test",
			timezone: "America/Los_Angeles",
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
		const typeId = await ctx.db.insert("account_types", {
			balanceNature: "asset",
			color: "#112233",
			createdAt: Date.now(),
			icon: "banknote",
			name: " Cash ",
			normalizedName: "cash",
			order: 9,
			userId,
		});
		const liabilityTypeId = await ctx.db.insert("account_types", {
			balanceNature: "liability",
			createdAt: Date.now(),
			name: "Credit Card",
			normalizedName: "credit card",
			order: 30,
			userId,
		});
		const archivedTypeId = await ctx.db.insert("account_types", {
			balanceNature: "asset",
			createdAt: Date.now(),
			isArchived: true,
			name: "Old",
			normalizedName: "old",
			order: 40,
			userId,
		});
		const foreignTypeId = await ctx.db.insert("account_types", {
			balanceNature: "asset",
			createdAt: Date.now(),
			name: "Foreign",
			normalizedName: "foreign",
			order: 0,
			userId: foreignUserId,
		});
		const accountId = await ctx.db.insert("accounts", {
			accountTypeId: typeId,
			createdAt: Date.now(),
			createdSource: "web",
			currentBalance: -5,
			name: " Cash account ",
			startingBalance: 0.3,
			userId,
		});
		const archivedAccountId = await ctx.db.insert("accounts", {
			accountTypeId: archivedTypeId,
			createdAt: Date.now(),
			currentBalance: -2,
			isArchived: true,
			name: "Archived",
			startingBalance: -2,
			userId,
		});
		const foreignAccountId = await ctx.db.insert("accounts", {
			accountTypeId: foreignTypeId,
			createdAt: Date.now(),
			currentBalance: 0,
			name: "Foreign",
			startingBalance: 0,
			userId: foreignUserId,
		});
		return {
			accountId,
			archivedAccountId,
			archivedTypeId,
			clientId,
			foreignAccountId,
			foreignTypeId,
			foreignUserId,
			liabilityTypeId,
			typeId,
			userId,
		};
	});
	let serial = 0;
	const connect = async (writable = true, userId = ids.userId) => {
		serial += 1;
		const tokenHash = serial.toString().padStart(64, "a");
		const connectionId = await t.run(async (ctx) => {
			const scopes: McpScope[] = writable
				? [READ_SCOPE, WRITE_SCOPE]
				: [READ_SCOPE];
			const insertedConnectionId = await ctx.db.insert("mcp_connections", {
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
				connectionId: insertedConnectionId,
				expiresAt: Date.now() + OPERATION_RETENTION_MS * 2,
				kind: "access",
				scopes,
				tokenHash,
			});
			return insertedConnectionId;
		});
		return { connectionId, credential: { resource: RESOURCE, tokenHash } };
	};
	const connection = await connect();
	const create: AccountWriteCommand = {
		accountTypeId: ids.typeId,
		date: "2026-03-15",
		makeDefault: false,
		name: " New account ",
		operation: "create_account",
		startingBalance: 0,
	};
	const update = (
		values: Partial<
			Extract<AccountWriteCommand, { operation: "update_account" }>
		> = {}
	): AccountWriteCommand => ({
		accountId: ids.accountId,
		expectedRevision: 1,
		name: "Renamed",
		operation: "update_account",
		...values,
	});
	const prepare = async (input: AccountCommandInput = create, index = 0) =>
		await t.mutation(accountWriteRefs.prepare, {
			...connection.credential,
			input,
			operationId: operationId(index),
		});
	const preflight = async (input: AccountCommandInput = create) =>
		await t.query(accountWriteRefs.preflight, {
			...connection.credential,
			input,
		});
	const commit = async (index = 0) =>
		await t.mutation(accountWriteRefs.commit, {
			...connection.credential,
			operationId: operationId(index),
		});
	const receipt = async (index = 0) =>
		await t.query(accountWriteRefs.receipt, {
			...connection.credential,
			operationId: operationId(index),
		});
	const entities = async () =>
		await t.run(async (ctx) => ({
			accounts: await ctx.db.query("accounts").collect(),
			ledger: await ctx.db.query("account_transactions").collect(),
			types: await ctx.db.query("account_types").collect(),
			user: await ctx.db.get(ids.userId),
		}));
	const records = async () =>
		await t.run(async (ctx) => ({
			audits: await ctx.db.query("mcp_audit").collect(),
			operations: await ctx.db.query("mcp_account_operations").collect(),
		}));
	const patchOperation = async (
		values: Partial<Doc<"mcp_account_operations">>
	) =>
		await t.run(async (ctx) => {
			const operation = await ctx.db
				.query("mcp_account_operations")
				.withIndex("by_operationId", (q) => q.eq("operationId", operationId()))
				.unique();
			if (!operation) {
				throw new Error("Missing operation");
			}
			await ctx.db.patch(operation._id, values);
		});
	return {
		t,
		...ids,
		...connection,
		commit,
		connect,
		create,
		entities,
		patchOperation,
		preflight,
		prepare,
		receipt,
		records,
		update,
	};
};
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	vi.useRealTimers();
});

describe("account operation admission", () => {
	it.each([
		{ field: "name", value: " " },
		{ field: "name", value: "n".repeat(201) },
		{ field: "icon", value: "i".repeat(201) },
		{ field: "color", value: "c".repeat(201) },
	])(
		"rejects unreadable referenced type $field before admission and durably before effects",
		async ({ field, value }) => {
			const f = await fixture();
			const create = { ...f.create, accountTypeId: f.liabilityTypeId };
			await f.prepare(create);
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.liabilityTypeId, { [field]: value });
			});
			const before = await f.entities();
			await expect(f.preflight(create)).rejects.toThrow("DATA_INTEGRITY_ERROR");
			await expect(f.prepare(create, 1)).rejects.toThrow(
				"DATA_INTEGRITY_ERROR"
			);
			await expect(
				f.preflight(f.update({ accountTypeId: f.liabilityTypeId }))
			).rejects.toThrow("DATA_INTEGRITY_ERROR");
			const failed = await f.commit();
			expect(failed).toMatchObject({
				errorCode: "DATA_INTEGRITY_ERROR",
				state: "failed",
			});
			expect(await f.receipt()).toEqual(failed);
			expect(await f.commit()).toEqual(failed);
			expect(await f.entities()).toEqual(before);
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.typeId, { [field]: value });
			});
			await expect(f.preflight(f.update())).rejects.toThrow(
				"DATA_INTEGRITY_ERROR"
			);
			await expect(
				f.preflight({
					accountId: f.accountId,
					expectedRevision: 1,
					operation: "set_default_account",
				})
			).rejects.toThrow("DATA_INTEGRITY_ERROR");
		}
	);
	it("has strict discriminated commands and rejects unapproved financial mutations", () => {
		for (const input of [
			{
				accountTypeId: "id",
				currency: "XXX",
				name: "x",
				operation: "create_account",
				startingBalance: 1,
			},
			{
				accountId: "id",
				currency: "USD",
				expectedRevision: 1,
				operation: "update_account",
			},
			{
				accountId: "id",
				expectedRevision: 1,
				operation: "update_account",
				startingBalance: 2,
			},
			{
				accountId: "id",
				expectedRevision: 0,
				name: "x",
				operation: "update_account",
			},
			{ accountId: "id", expectedRevision: 1, operation: "update_account" },
			{ accountTypeId: "id", expectedRevision: 1, operation: "update_type" },
			{ force: true, operation: "restore_default_types" },
			{ accountId: "id", operation: "archive_account" },
			{ balanceNature: "asset", name: " ", operation: "create_type" },
			{
				balanceNature: "asset",
				icon: "https://unsafe",
				name: "x",
				operation: "create_type",
			},
			{
				balanceNature: "asset",
				color: "red",
				name: "x",
				operation: "create_type",
			},
		]) {
			expect(accountWriteCommandSchema.safeParse(input).success).toBe(false);
		}
		expect(
			accountWriteCommandSchema.parse({
				accountTypeId: "id",
				name: " x ",
				operation: "create_account",
				startingBalance: -1,
			})
		).toMatchObject({ makeDefault: false, name: "x" });
		expect(accountOperationIdSchema.safeParse("caller-key").success).toBe(
			false
		);
		expect(
			accountWriteBatchInputSchema.safeParse({
				operationIds: [operationId(), operationId()],
			}).success
		).toBe(false);
		expect(
			accountWriteBatchInputSchema.safeParse({ operationIds: [] }).success
		).toBe(false);
		expect(
			accountWriteBatchInputSchema.safeParse({
				operationIds: Array.from({ length: 11 }, (_, index) =>
					operationId(index)
				),
			}).success
		).toBe(false);
	});
	it("preflights read-only without operation entropy or entity effects", async () => {
		const f = await fixture();
		const before = await f.entities();
		expect(await f.preflight()).toMatchObject({
			input: { name: "New account" },
			proposal: {
				currencySource: "user_default",
				defaultWillChange: false,
				openingEntry: { amount: 0, balanceAfter: 0, currency: "USD" },
			},
		});
		expect(await f.entities()).toEqual(before);
		expect(await f.records()).toEqual({ audits: [], operations: [] });
	});
	it.each([
		"CYCLE_READS",
		"EXPENSE_READS",
		"CATEGORY_READS",
		"ACCOUNT_READS",
		"ACCOUNT_WRITES",
	])("gates every private boundary on %s", async (flag) => {
		const f = await fixture();
		await f.prepare();
		for (const value of ["false", "TRUE", "1", ""]) {
			vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, value);
			// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
			await expect(f.preflight()).rejects.toThrow("FEATURE_NOT_ENABLED");
			await expect(f.prepare(f.create, 1)).rejects.toThrow(
				"FEATURE_NOT_ENABLED"
			);
			await expect(f.commit()).rejects.toThrow("FEATURE_NOT_ENABLED");
			await expect(f.receipt()).rejects.toThrow("FEATURE_NOT_ENABLED");
		}
	});
	it("requires W at preflight/prepare/commit but allows current R receipt after reconnect", async () => {
		const f = await fixture();
		await f.prepare();
		const reader = await f.connect(false);
		await expect(
			f.t.query(accountWriteRefs.preflight, {
				...reader.credential,
				input: f.create,
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		await expect(
			f.t.mutation(accountWriteRefs.prepare, {
				...reader.credential,
				input: f.create,
				operationId: operationId(1),
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		await expect(
			f.t.mutation(accountWriteRefs.commit, {
				...reader.credential,
				operationId: operationId(),
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		const committed = await f.commit();
		expect(
			await f.t.query(accountWriteRefs.receipt, {
				...reader.credential,
				operationId: operationId(),
			})
		).toEqual(committed);
	});
	it("revalidates revocation before all effects", async () => {
		const f = await fixture();
		await f.prepare();
		const before = await f.entities();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.connectionId, { revokedAt: Date.now() });
		});
		await expect(f.preflight()).rejects.toThrow("AUTHENTICATION_REQUIRED");
		await expect(f.prepare(f.create, 1)).rejects.toThrow(
			"AUTHENTICATION_REQUIRED"
		);
		await expect(f.commit()).rejects.toThrow("AUTHENTICATION_REQUIRED");
		await expect(f.receipt()).rejects.toThrow("AUTHENTICATION_REQUIRED");
		expect(await f.entities()).toEqual(before);
	});
	it("hides foreign operations and rejects foreign account/type ownership", async () => {
		const f = await fixture();
		await f.prepare();
		const foreign = await f.connect(true, f.foreignUserId);
		await expect(
			f.t.query(accountWriteRefs.receipt, {
				...foreign.credential,
				operationId: operationId(),
			})
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(
			f.t.mutation(accountWriteRefs.commit, {
				...foreign.credential,
				operationId: operationId(),
			})
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		for (const input of [
			{ ...f.create, accountTypeId: f.foreignTypeId },
			f.update({ accountId: f.foreignAccountId }),
			f.update({ accountTypeId: f.foreignTypeId }),
			{
				accountTypeId: f.foreignTypeId,
				color: null,
				expectedRevision: 1,
				operation: "update_type" as const,
			},
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
			await expect(f.preflight(input)).rejects.toThrow("RESOURCE_NOT_FOUND");
		}
	});
});

describe("account creation money, opening date and explicit default", () => {
	it.each([0, -0.2, 0.1, 90_071_992_547_409.9, -90_071_992_547_409.9])(
		"creates one signed opening entry for %s without liability guessing",
		async (amount) => {
			const f = await fixture();
			await f.t.run(({ db }) => db.patch(f.userId, { currency: "EUR" }));
			const p = await f.prepare({
				...f.create,
				accountTypeId: f.liabilityTypeId,
				startingBalance: amount,
			});
			expect(p.proposal.openingEntry).toMatchObject({
				amount,
				balanceAfter: amount,
				currency: "EUR",
				type: "opening_balance",
			});
			const c = await f.commit();
			const state = await f.entities();
			expect(c).toMatchObject({
				proposal: { after: { currency: "EUR" } },
				result: { changed: true, defaultChanged: false, revision: 1 },
				state: "committed",
			});
			const account = state.accounts.find(
				(row) => row._id === c.result?.entityId
			);
			expect(account).toMatchObject({
				createdSource: "mcp",
				currentBalance: amount,
				lastModifiedSource: "mcp",
				name: "New account",
				revision: 1,
				startingBalance: amount,
			});
			expect(account).not.toHaveProperty("currency");
			expect(
				await f.t.query(accountReadRefs.get, {
					...f.credential,
					accountId: c.result?.entityId ?? "",
				})
			).toMatchObject({ account: { currency: "EUR" } });
			expect(
				await f.t.mutation(
					internal.cli.v1.maintenance.removeAccountCurrencies,
					{}
				)
			).toMatchObject({ isDone: true, updated: 0 });
			expect(state.ledger).toHaveLength(1);
			expect(state.ledger[0]).toMatchObject({
				_id: c.result?.openingLedgerId,
				accountId: c.result?.entityId,
				amount,
				balanceAfter: amount,
				currencySnapshot: "EUR",
				date: "2026-03-15",
				source: "mcp",
				type: "opening_balance",
			});
			expect(state.user?.defaultAccountId).toBeUndefined();
			expect(state.user?.accountsOnboardingStatus).toBeUndefined();
		}
	);
	it.each([
		[0.001, "USD", "MONEY_PRECISION_INVALID"],
		[0.1 + 0.2, "USD", "MONEY_PRECISION_INVALID"],
		[1.1, "JPY", "MONEY_PRECISION_INVALID"],
		[90_071_992_547_410, "USD", "MONEY_AMOUNT_UNSAFE"],
		[-90_071_992_547_410, "USD", "MONEY_AMOUNT_UNSAFE"],
		[Number.MAX_SAFE_INTEGER + 1, "JPY", "MONEY_AMOUNT_UNSAFE"],
	] as const)(
		"rejects unsafe/inexact opening %s %s",
		async (amount, currency, code) => {
			const f = await fixture();
			await f.t.run(({ db }) => db.patch(f.userId, { currency }));
			const before = await f.entities();
			await expect(
				f.preflight({ ...f.create, currency, startingBalance: amount })
			).rejects.toThrow(code);
			await expect(
				f.prepare({ ...f.create, currency, startingBalance: amount })
			).rejects.toThrow(code);
			expect(await f.entities()).toEqual(before);
			expect((await f.records()).operations).toHaveLength(0);
		}
	);
	it("accepts exact JPY safe-integer boundary only when JPY is the preference", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.userId, { currency: undefined });
		});
		await expect(f.preflight({ ...f.create, currency: "JPY" })).rejects.toThrow(
			"MONEY_CURRENCY_MISMATCH"
		);
		await f.t.run(({ db }) => db.patch(f.userId, { currency: "JPY" }));
		await f.prepare({
			...f.create,
			currency: "JPY",
			startingBalance: Number.MAX_SAFE_INTEGER,
		});
		expect(await f.commit()).toMatchObject({
			proposal: { currencySource: "explicit" },
			result: { changed: true },
			state: "committed",
		});
	});
	it("uses the USD default for an unsupported preference", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.userId, { currency: "XXX" });
		});
		expect((await f.prepare()).proposal.openingEntry?.currency).toBe("USD");
	});
	it.each(["2026-02-29", "2026-04-31", "2026-1-01", "2026-01-01T00:00:00Z"])(
		"rejects non-real opening date %s",
		async (date) => {
			const f = await fixture();
			await expect(f.prepare({ ...f.create, date })).rejects.toThrow(
				"INVALID_INPUT"
			);
		}
	);
	it("requires saved IANA timezone only when opening date omitted", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.userId, { timezone: undefined });
		});
		await expect(f.prepare({ ...f.create, date: undefined })).rejects.toThrow(
			"TIMEZONE_REQUIRED"
		);
		await f.prepare();
		expect((await f.commit()).state).toBe("committed");
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.userId, { timezone: "bad timezone" });
		});
		await expect(
			f.prepare({ ...f.create, date: undefined }, 1)
		).rejects.toThrow("INVALID_INPUT");
	});
	it.each([
		["America/Los_Angeles", "2026-03-09T06:59:00Z", "2026-03-08"],
		["Asia/Kolkata", "2026-03-08T18:29:00Z", "2026-03-08"],
		["Pacific/Kiritimati", "2026-03-08T09:59:00Z", "2026-03-08"],
	])(
		"freezes saved local today across midnight: %s",
		async (timezone, instant, date) => {
			vi.useFakeTimers();
			vi.setSystemTime(new Date(instant));
			const f = await fixture();
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.userId, { timezone });
			});
			const p = await f.prepare({ ...f.create, date: undefined });
			expect(p.proposal.openingEntry?.date).toBe(date);
			vi.setSystemTime(new Date(Date.parse(instant) + 120_000));
			expect(await f.commit()).toMatchObject({
				proposal: { openingEntry: { date } },
				state: "committed",
			});
			expect((await f.entities()).ledger[0]?.date).toBe(date);
		}
	);
	it("creates and changes default only with explicit makeDefault, preserving onboarding", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.userId, {
				accountsOnboardingStatus: "skipped",
				defaultAccountId: f.accountId,
			});
		});
		const p = await f.prepare({ ...f.create, makeDefault: true });
		expect(p.proposal).toMatchObject({
			defaultWillChange: true,
			previousDefaultAccountId: f.accountId,
		});
		const c = await f.commit();
		expect(c.result).toMatchObject({
			defaultAccountId: c.result?.entityId,
			defaultChanged: true,
			previousDefaultAccountId: f.accountId,
		});
		const state = await f.entities();
		expect(state.user).toMatchObject({
			accountsOnboardingStatus: "skipped",
			defaultAccountId: c.result?.entityId,
		});
	});
	it.each(["foreign", "deleted"])(
		"rejects %s current default without leaking its ID or replacing it",
		async (kind) => {
			const f = await fixture();
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.userId, { defaultAccountId: f.foreignAccountId });
				if (kind === "deleted") {
					await ctx.db.delete(f.foreignAccountId);
				}
			});
			const before = await f.entities();
			await expect(
				f.preflight({ ...f.create, makeDefault: true })
			).rejects.toThrow("DATA_INTEGRITY_ERROR");
			await expect(f.prepare()).rejects.toThrow("DATA_INTEGRITY_ERROR");
			expect(await f.entities()).toEqual(before);
		}
	);
});

describe("account metadata/default and type writes", () => {
	it("edits an archived account with a legacy currency and retains its archived type", async () => {
		const f = await fixture();
		await f.t.run(({ db }) =>
			db.patch(f.archivedAccountId, { currency: "EUR" })
		);
		await f.prepare(
			f.update({
				accountId: f.archivedAccountId,
				accountTypeId: f.archivedTypeId,
			})
		);
		expect((await f.commit()).state).toBe("committed");
		const state = await f.entities();
		expect(
			state.accounts.find((row) => row._id === f.archivedAccountId)
		).toMatchObject({
			accountTypeId: f.archivedTypeId,
			currency: "EUR",
			currentBalance: -2,
			isArchived: true,
			name: "Renamed",
			revision: 2,
			startingBalance: -2,
		});
		expect(state.ledger).toHaveLength(0);
	});
	it("commits a prepared edit after maintenance removes the legacy currency", async () => {
		const f = await fixture();
		await f.t.run(({ db }) => db.patch(f.accountId, { currency: "EUR" }));
		await f.prepare(f.update());
		expect(
			await f.t.mutation(
				internal.cli.v1.maintenance.removeAccountCurrencies,
				{}
			)
		).toMatchObject({ updated: 1 });
		expect((await f.commit()).state).toBe("committed");
		const account = await f.t.run(({ db }) => db.get(f.accountId));
		expect(account).toMatchObject({ name: "Renamed", revision: 2 });
		expect(account).not.toHaveProperty("currency");
	});
	it("rejects newly assigned archived type on create/update and archived targets/types for default", async () => {
		const f = await fixture();
		for (const input of [
			{ ...f.create, accountTypeId: f.archivedTypeId },
			f.update({ accountTypeId: f.archivedTypeId }),
			{
				accountId: f.archivedAccountId,
				expectedRevision: 1,
				operation: "set_default_account" as const,
			},
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
			await expect(f.prepare(input)).rejects.toThrow("ACCOUNT_ARCHIVED");
		}
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.typeId, { isArchived: true });
		});
		await expect(
			f.prepare({
				accountId: f.accountId,
				expectedRevision: 1,
				operation: "set_default_account",
			})
		).rejects.toThrow("ACCOUNT_ARCHIVED");
	});
	it("changing account type nature never reinterprets or negates existing unknown money", async () => {
		const f = await fixture();
		await f.prepare(
			f.update({ accountTypeId: f.liabilityTypeId, name: undefined })
		);
		await f.commit();
		const state = await f.entities();
		const account = state.accounts.find((row) => row._id === f.accountId);
		expect(account).toMatchObject({
			accountTypeId: f.liabilityTypeId,
			currentBalance: -5,
			name: " Cash account ",
			revision: 2,
			startingBalance: 0.3,
		});
		expect(account?.currency).toBeUndefined();
		expect(state.ledger).toHaveLength(0);
	});
	it("sets default with target revision, leaving money and unrelated onboarding intact", async () => {
		const f = await fixture();
		const p = await f.prepare({
			accountId: f.accountId,
			expectedRevision: 1,
			operation: "set_default_account",
		});
		expect(p.proposal).toMatchObject({
			defaultWillChange: true,
			previousDefaultAccountId: null,
		});
		expect((await f.commit()).result).toMatchObject({
			defaultAccountId: f.accountId,
			defaultChanged: true,
			revision: 2,
		});
		const state = await f.entities();
		expect(state.user?.defaultAccountId).toBe(f.accountId);
		expect(state.accounts.find((row) => row._id === f.accountId)).toMatchObject(
			{ currentBalance: -5, revision: 2, startingBalance: 0.3 }
		);
		expect(state.ledger).toHaveLength(0);
	});
	it.each(["account", "type", "default"])(
		"no-op %s preserves raw entity, state, revision, order and provenance",
		async (kind) => {
			const f = await fixture();
			if (kind === "default") {
				await f.t.run(async (ctx) => {
					await ctx.db.patch(f.userId, { defaultAccountId: f.accountId });
				});
			}
			const commands: Record<string, AccountWriteCommand> = {
				account: f.update({ accountTypeId: f.typeId, name: undefined }),
				default: {
					accountId: f.accountId,
					expectedRevision: 1,
					operation: "set_default_account",
				},
				type: {
					accountTypeId: f.typeId,
					expectedRevision: 1,
					icon: "banknote",
					operation: "update_type",
				},
			};
			const input = commands[kind];
			const before = await f.entities();
			expect((await f.prepare(input)).proposal.changed).toBe(false);
			expect((await f.commit()).result).toMatchObject({
				changed: false,
				revision: 1,
			});
			expect(await f.entities()).toEqual(before);
		}
	);
	it("clears type styles with null; omission preserves spelling, style, order and archive status", async () => {
		const f = await fixture();
		await f.prepare({
			accountTypeId: f.typeId,
			color: null,
			expectedRevision: 1,
			icon: null,
			operation: "update_type",
		});
		expect((await f.commit()).state).toBe("committed");
		const type = (await f.entities()).types.find((row) => row._id === f.typeId);
		expect(type).toMatchObject({
			balanceNature: "asset",
			lastModifiedSource: "mcp",
			name: " Cash ",
			normalizedName: "cash",
			order: 9,
			revision: 2,
		});
		expect(type?.icon).toBeUndefined();
		expect(type?.color).toBeUndefined();
		expect(type?.createdSource).toBeUndefined();
		await f.prepare(
			{
				accountTypeId: f.archivedTypeId,
				color: " #abcdef ",
				expectedRevision: 1,
				operation: "update_type",
			},
			1
		);
		await f.commit(1);
		expect(
			(await f.entities()).types.find((row) => row._id === f.archivedTypeId)
		).toMatchObject({
			color: "#ABCDEF",
			isArchived: true,
			name: "Old",
			order: 40,
		});
	});
	it("creates normalized type styles and rejects duplicate trim/case/collapsed whitespace names including archived", async () => {
		const f = await fixture();
		await f.prepare({
			balanceNature: "liability",
			color: " #abcdef ",
			icon: " CREDIT-CARD ",
			name: " Travel  Card ",
			operation: "create_type",
		});
		const c = await f.commit();
		expect(c.result).toMatchObject({ entityKind: "type", revision: 1 });
		expect(
			(await f.entities()).types.find((row) => row._id === c.result?.entityId)
		).toMatchObject({
			balanceNature: "liability",
			color: "#ABCDEF",
			createdSource: "mcp",
			icon: "credit-card",
			name: "Travel  Card",
			normalizedName: "travel  card",
			order: 41,
		});
		for (const name of [" CASH ", " travel card ", "OLD"]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(
				f.prepare({ balanceNature: "asset", name, operation: "create_type" }, 1)
			).rejects.toThrow("INVALID_INPUT");
		}
		await expect(
			f.prepare(
				{
					accountTypeId: f.typeId,
					expectedRevision: 1,
					name: " old ",
					operation: "update_type",
				},
				1
			)
		).rejects.toThrow("INVALID_INPUT");
	});
	it.each([false, true])(
		"blocks nature changes for ANY referenced account, archived=%s",
		async (isArchived) => {
			const f = await fixture();
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.accountId, { isArchived });
			});
			const before = await f.entities();
			await expect(
				f.prepare({
					accountTypeId: f.typeId,
					balanceNature: "liability",
					expectedRevision: 1,
					operation: "update_type",
				})
			).rejects.toThrow("INVALID_INPUT");
			expect(await f.entities()).toEqual(before);
		}
	);
	it("allows unreferenced nature change; revalidates new references inserted after preparation", async () => {
		const f = await fixture();
		const input: AccountWriteCommand = {
			accountTypeId: f.liabilityTypeId,
			balanceNature: "asset",
			expectedRevision: 1,
			operation: "update_type",
		};
		await f.prepare(input);
		await f.t.run(async (ctx) => {
			await ctx.db.insert("accounts", {
				accountTypeId: f.liabilityTypeId,
				createdAt: Date.now(),
				currentBalance: -1,
				isArchived: true,
				name: "archived reference",
				startingBalance: -1,
				userId: f.userId,
			});
		});
		expect(await f.commit()).toMatchObject({
			errorCode: "INVALID_INPUT",
			state: "failed",
		});
		const g = await fixture();
		await g.prepare({ ...input, accountTypeId: g.liabilityTypeId });
		expect((await g.commit()).state).toBe("committed");
		expect(
			(await g.entities()).types.find((row) => row._id === g.liabilityTypeId)
		).toMatchObject({ balanceNature: "asset", revision: 2 });
	});
	it("restores only missing defaults retaining edited/archived matches and existing order", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.typeId, {
				balanceNature: "liability",
				color: "#ABCDEF",
				icon: "wallet",
				isArchived: true,
			});
		});
		const before = await f.entities();
		const p = await f.prepare({ operation: "restore_default_types" });
		expect(p.proposal.retainedTypeIds).toEqual([f.typeId, f.liabilityTypeId]);
		expect(p.proposal.typesToCreate.map((row) => row.name)).toEqual([
			"Checking",
			"Savings",
			"Wallet",
			"Other",
		]);
		const c = await f.commit();
		expect(c.result).toMatchObject({
			entityKind: "default_types",
			retainedTypeIds: [f.typeId, f.liabilityTypeId],
		});
		expect(c.result?.createdTypeIds).toHaveLength(4);
		const state = await f.entities();
		expect(state.types.find((row) => row._id === f.typeId)).toEqual(
			before.types.find((row) => row._id === f.typeId)
		);
		expect(
			state.types
				.filter((row) => c.result?.createdTypeIds.includes(row._id))
				.map((row) => row.order)
		).toEqual([41, 42, 43, 44]);
		await f.prepare({ operation: "restore_default_types" }, 1);
		const stable = await f.entities();
		expect((await f.commit(1)).result).toMatchObject({
			changed: false,
			createdTypeIds: [],
		});
		expect(await f.entities()).toEqual(stable);
	});
});

describe("capacity, concurrency, durable receipts and atomicity", () => {
	it("allows the final account slot, then rejects overflow without another opening entry", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			for (let index = 2; index < MAX_ACCOUNTS - 1; index += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("accounts", {
					accountTypeId: f.typeId,
					createdAt: Date.now(),
					currentBalance: 0,
					isArchived: true,
					name: `a${index}`,
					startingBalance: 0,
					userId: f.userId,
				});
			}
		});
		await f.prepare();
		expect((await f.commit()).state).toBe("committed");
		expect(
			(await f.entities()).accounts.filter((row) => row.userId === f.userId)
		).toHaveLength(MAX_ACCOUNTS);
		await expect(f.prepare(f.create, 1)).rejects.toThrow(
			"RESOURCE_LIMIT_EXCEEDED"
		);
		expect((await f.entities()).ledger).toHaveLength(1);
	});
	it("caps account creation at 1000 including archived and rechecks capacity at commit", async () => {
		const f = await fixture();
		await f.prepare();
		await f.t.run(async (ctx) => {
			for (let index = 2; index < MAX_ACCOUNTS; index += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("accounts", {
					accountTypeId: f.typeId,
					createdAt: Date.now(),
					currentBalance: 0,
					isArchived: true,
					name: `a${index}`,
					startingBalance: 0,
					userId: f.userId,
				});
			}
		});
		const before = await f.entities();
		await expect(f.preflight()).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await expect(f.prepare(f.create, 1)).rejects.toThrow(
			"RESOURCE_LIMIT_EXCEEDED"
		);
		expect(await f.commit()).toMatchObject({
			errorCode: "RESOURCE_LIMIT_EXCEEDED",
			state: "failed",
		});
		expect(await f.entities()).toEqual(before);
	});
	it("preflights restore capacity for ALL missing types without a partial seed; single create fits final slot", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			for (let index = 3; index < MAX_ACCOUNT_TYPES_PER_USER - 1; index += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("account_types", {
					balanceNature: "asset",
					createdAt: Date.now(),
					name: `custom${index}`,
					normalizedName: `custom${index}`,
					order: index + 50,
					userId: f.userId,
				});
			}
		});
		const before = await f.entities();
		await expect(
			f.prepare({ operation: "restore_default_types" })
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		expect(await f.entities()).toEqual(before);
		await f.prepare({
			balanceNature: "asset",
			name: "last",
			operation: "create_type",
		});
		expect((await f.commit()).state).toBe("committed");
		await expect(
			f.prepare(
				{ balanceNature: "asset", name: "overflow", operation: "create_type" },
				1
			)
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		expect(
			(await f.entities()).types.filter((row) => row.userId === f.userId)
		).toHaveLength(100);
	});
	it("rechecks restore capacity and duplicate-name insertions after prepare", async () => {
		const f = await fixture();
		await f.prepare({ operation: "restore_default_types" });
		await f.t.run(async (ctx) => {
			for (let index = 3; index < MAX_ACCOUNT_TYPES_PER_USER - 1; index += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("account_types", {
					balanceNature: "asset",
					createdAt: Date.now(),
					name: `custom${index}`,
					normalizedName: `custom${index}`,
					order: index + 50,
					userId: f.userId,
				});
			}
		});
		const before = await f.entities();
		expect(await f.commit()).toMatchObject({
			errorCode: "RESOURCE_LIMIT_EXCEEDED",
			state: "failed",
		});
		expect(await f.entities()).toEqual(before);
		const g = await fixture();
		await g.prepare({
			balanceNature: "asset",
			name: "Travel",
			operation: "create_type",
		});
		await g.t.run(async (ctx) => {
			await ctx.db.insert("account_types", {
				balanceNature: "asset",
				createdAt: Date.now(),
				name: " TRAVEL ",
				normalizedName: "travel",
				order: 100,
				userId: g.userId,
			});
		});
		expect(await g.commit()).toMatchObject({
			errorCode: "INVALID_INPUT",
			state: "failed",
		});
	});
	it.each([
		"account",
		"old_type",
		"profile",
		"default",
		"type_style",
		"ownership",
	])(
		"detects raw dependency edits without revision increments: %s",
		async (kind) => {
			const f = await fixture();
			await f.prepare(f.update());
			await f.t.run(async (ctx) => {
				if (kind === "account") {
					await ctx.db.patch(f.accountId, { currentBalance: -6 });
				}
				if (kind === "old_type") {
					await ctx.db.patch(f.typeId, { name: "Web rename" });
				}
				if (kind === "profile") {
					await ctx.db.patch(f.userId, { currency: "EUR" });
				}
				if (kind === "default") {
					await ctx.db.patch(f.userId, {
						defaultAccountId: f.archivedAccountId,
					});
				}
				if (kind === "type_style") {
					await ctx.db.patch(f.typeId, { color: "#000000" });
				}
				if (kind === "ownership") {
					await ctx.db.patch(f.accountId, { userId: f.foreignUserId });
				}
			});
			const before = await f.entities();
			expect((await f.commit()).state).toBe("failed");
			expect(await f.entities()).toEqual(before);
			expect((await f.receipt()).state).toBe("failed");
		}
	);
	it("requires positive legacy-1 expectedRevision on account, default and type updates", async () => {
		const f = await fixture();
		for (const input of [
			f.update({ expectedRevision: 2 }),
			{
				accountId: f.accountId,
				expectedRevision: 2,
				operation: "set_default_account" as const,
			},
			{
				accountTypeId: f.typeId,
				color: null,
				expectedRevision: 2,
				operation: "update_type" as const,
			},
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
			await expect(f.prepare(input)).rejects.toThrow("REVISION_CONFLICT");
		}
	});
	it("distinct create IDs are distinct intentions; same ID replays original even after account/ledger deletion", async () => {
		const f = await fixture();
		const p = await f.prepare();
		await f.prepare(f.create, 1);
		const c = await f.commit();
		expect(c.state).toBe("committed");
		expect((await f.commit(1)).state).toBe("committed");
		await f.t.run(async (ctx) => {
			const accountId =
				c.result?.entityId && ctx.db.normalizeId("accounts", c.result.entityId);
			const ledgerId =
				c.result?.openingLedgerId &&
				ctx.db.normalizeId("account_transactions", c.result.openingLedgerId);
			if (accountId) {
				await ctx.db.delete(accountId);
			}
			if (ledgerId) {
				await ctx.db.delete(ledgerId);
			}
		});
		expect(await f.commit()).toEqual(c);
		expect(await f.receipt()).toEqual(c);
		expect("proposal" in c && c.proposal).toEqual(p.proposal);
		await expect(f.prepare()).rejects.toThrow("INVALID_INPUT");
	});
	it("retains immutable terminal receipt for 30 days, independent of live entities; expiry is not evidence of no write", async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-03-01T00:00:00Z"));
		const f = await fixture();
		const p = await f.prepare();
		const c = await f.commit();
		expect(p.expiresAt - p.createdAt).toBe(OPERATION_RETENTION_MS);
		vi.setSystemTime(p.expiresAt - 1);
		expect(await f.receipt()).toEqual(c);
		expect(await f.commit()).toEqual(c);
		vi.setSystemTime(p.expiresAt + 1);
		await expect(f.receipt()).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(f.commit()).rejects.toThrow("RESOURCE_NOT_FOUND");
		await f.t.run(async (ctx) => {
			const expired = await ctx.db
				.query("mcp_account_operations")
				.withIndex("by_expiresAt", (q) => q.lte("expiresAt", Date.now()))
				.take(10);
			for (const row of expired) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.delete(row._id);
			}
		});
		await expect(f.receipt()).rejects.toThrow("RESOURCE_NOT_FOUND");
		expect((await f.entities()).ledger).toHaveLength(1);
	});
	it("withholds expired proposals without writing a failure receipt or changing entities", async () => {
		vi.useFakeTimers();
		const f = await fixture();
		const p = await f.prepare();
		const before = await f.entities();
		vi.setSystemTime(p.expiresAt);
		await expect(f.receipt()).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(f.commit()).rejects.toThrow("RESOURCE_NOT_FOUND");
		expect(await f.entities()).toEqual(before);
		expect((await f.records()).audits.map((row) => row.outcome)).toEqual([
			"prepared",
		]);
	});
	it("limits active pending operations to 20, readonly preflight too; terminal failure releases a slot", async () => {
		const f = await fixture();
		for (let index = 0; index < MAX_PENDING_ACCOUNT_OPERATIONS; index += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
			await f.prepare(f.create, index);
		}
		await expect(f.preflight()).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await expect(f.prepare(f.create, 20)).rejects.toThrow(
			"RESOURCE_LIMIT_EXCEEDED"
		);
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.typeId, { isArchived: true });
		});
		expect((await f.commit()).state).toBe("failed");
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.typeId, { isArchived: false });
		});
		await f.prepare(f.create, 20);
		expect((await f.records()).operations).toHaveLength(21);
	});
	it("stamps immutable prepared input/proposal and stores SHA-256 dependencies, not raw financial JSON", async () => {
		const f = await fixture();
		const p = await f.prepare();
		const records = await f.records();
		expect(records.operations[0]?.fingerprint).toMatch(SHA256);
		expect(records.operations[0]?.profileFingerprint).toMatch(SHA256);
		expect(records.operations[0]?.preparedFingerprint).toMatch(SHA256);
		await f.patchOperation({
			proposal: { ...p.proposal, defaultWillChange: true },
		});
		const before = await f.entities();
		expect(await f.commit()).toMatchObject({
			errorCode: "REVISION_CONFLICT",
			state: "failed",
		});
		expect(await f.entities()).toEqual(before);
		expect(await accountFingerprint({ a: 1, b: 2 })).toBe(
			await accountFingerprint({ a: 1, b: 2 })
		);
	});
	it.each(["receipt", "result"])(
		"rolls back account/opening/default/receipt/audit on unexpected post-effect %s fault",
		async (point) => {
			const f = await fixture();
			await f.prepare({ ...f.create, makeDefault: true });
			const before = await f.entities();
			const records = await f.records();
			if (point === "receipt") {
				vi.spyOn(accountWriteReceiptSchema, "safeParse").mockImplementationOnce(
					() => {
						throw new Error("injected post-effect fault");
					}
				);
			} else {
				vi.spyOn(accountWriteResultSchema, "parse").mockImplementationOnce(
					() => {
						throw new Error("injected post-effect fault");
					}
				);
			}
			await expect(f.commit()).rejects.toThrow("injected post-effect fault");
			expect(await f.entities()).toEqual(before);
			expect(await f.records()).toEqual(records);
		}
	);
	it("even a known domain error after effects must roll back, not become a durable failed receipt", async () => {
		const f = await fixture();
		await f.prepare({ ...f.create, makeDefault: true });
		const before = await f.entities();
		const records = await f.records();
		vi.spyOn(accountWriteResultSchema, "parse").mockImplementationOnce(() => {
			throw new ConvexError("MONEY_AMOUNT_INVALID");
		});
		await expect(f.commit()).rejects.toThrow("MONEY_AMOUNT_INVALID");
		expect(await f.entities()).toEqual(before);
		expect(await f.records()).toEqual(records);
	});
	it("rolls back every missing default type together on a post-seed fault", async () => {
		const f = await fixture();
		await f.prepare({ operation: "restore_default_types" });
		const before = await f.entities();
		const records = await f.records();
		vi.spyOn(accountWriteResultSchema, "parse").mockImplementationOnce(() => {
			throw new Error("injected restore fault");
		});
		await expect(f.commit()).rejects.toThrow("injected restore fault");
		expect(await f.entities()).toEqual(before);
		expect(await f.records()).toEqual(records);
	});
	it("rolls back preparation/audit on unexpected presentation failure and keeps audit free of payload", async () => {
		const f = await fixture();
		vi.spyOn(accountWriteReceiptSchema, "parse").mockImplementationOnce(() => {
			throw new Error("injected prepare fault");
		});
		await expect(f.prepare()).rejects.toThrow("injected prepare fault");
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
		}
	});
	it("status/replay validates legacy metadata independently of invalid proposals, retaining all outcome IDs", async () => {
		const f = await fixture();
		const p = await f.prepare();
		const c = await f.commit();
		await f.patchOperation({
			proposal: {
				...p.proposal,
				after: p.proposal.after && {
					...p.proposal.after,
					name: "x".repeat(201),
				},
			},
		});
		const compact = compactAccountReceipt(c);
		expect(await f.receipt()).toEqual(compact);
		expect(await f.commit()).toEqual(compact);
		expect(compact.result).toEqual(c.result);
	});
});

describe("account receipt and batch byte budgets", () => {
	it("bounds all six terminal roots and ten compact receipts independently of proposal names", async () => {
		const f = await fixture();
		const commands: AccountWriteCommand[] = [
			f.create,
			f.update(),
			{
				accountId: f.accountId,
				expectedRevision: 1,
				operation: "set_default_account",
			},
			{ balanceNature: "asset", name: "new", operation: "create_type" },
			{
				accountTypeId: f.typeId,
				color: null,
				expectedRevision: 1,
				operation: "update_type",
			},
			{ operation: "restore_default_types" },
		];
		for (const [index, input] of commands.entries()) {
			// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
			const prepared = await f.prepare(input, index);
			expect(() =>
				assertAccountProposalBudget(prepared.proposal, prepared.createdAt)
			).not.toThrow();
			const huge = {
				...prepared,
				proposal: {
					...prepared.proposal,
					after: prepared.proposal.after && {
						...prepared.proposal.after,
						name: "\u0000".repeat(200),
					},
				},
			};
			const compact = compactAccountReceipt(huge);
			expect(accountJsonBytes(compact)).toBeLessThan(2000);
			expect(accountStatusReceiptSchema.safeParse(compact).success).toBe(true);
			expect(
				accountJsonBytes(
					accountWriteBatchResultSchema.parse({
						results: new Array(10).fill(compact),
					})
				)
			).toBeLessThan(MAX_ACCOUNT_RECEIPT_BYTES);
			expect(
				recoverAccountReceipt({
					...huge,
					proposal: { ...huge.proposal, notice: "legacy" },
				})
			).toEqual(compact);
		}
	});
	it("bounds maximum compact metadata and escaped failure roots in a ten-item batch", async () => {
		const f = await fixture();
		const p = await f.prepare();
		const id = "z".repeat(64);
		const compact = compactAccountReceipt({
			...p,
			committedAt: Number.MAX_VALUE,
			createdAt: Number.MAX_VALUE,
			expiresAt: Number.MAX_VALUE,
			failedAt: Number.MAX_VALUE,
			result: {
				changed: true,
				createdTypeIds: Array.from({ length: 6 }, () => id),
				defaultAccountId: id,
				defaultChanged: true,
				entityId: id,
				entityKind: "default_types",
				openingLedgerId: id,
				previousDefaultAccountId: id,
				retainedTypeIds: Array.from({ length: 6 }, () => id),
				revision: Number.MAX_SAFE_INTEGER,
				source: "mcp",
			},
			state: "committed",
		});
		const compactBatch = accountWriteBatchResultSchema.parse({
			results: Array.from({ length: 10 }, () => compact),
		});
		expect(accountJsonBytes(compactBatch)).toBeLessThan(
			MAX_ACCOUNT_RECEIPT_BYTES
		);
		const failureBatch = accountWriteBatchResultSchema.parse({
			results: Array.from({ length: 10 }, (_, index) => ({
				errorCode: "\u0000".repeat(200),
				operationId: operationId(index),
				state: "unknown",
			})),
		});
		expect(accountJsonBytes(failureBatch)).toBeLessThan(
			MAX_ACCOUNT_RECEIPT_BYTES
		);
	});
	it("rejects oversized full proposal before entropy/effects and conservatively reserves terminal fields", async () => {
		const f = await fixture();
		const p = await f.preflight();
		expect(() =>
			assertAccountProposalBudget(
				{
					...p.proposal,
					notice: "\u0000".repeat(6000) as typeof p.proposal.notice,
				},
				Date.now()
			)
		).toThrow("RESOURCE_LIMIT_EXCEEDED");
		expect(await f.records()).toEqual({ audits: [], operations: [] });
		const prepared = await f.prepare();
		const id = "z".repeat(64);
		const full = {
			...prepared,
			result: {
				changed: true,
				createdTypeIds: new Array(6).fill(id),
				defaultAccountId: id,
				defaultChanged: true,
				entityId: id,
				entityKind: "default_types",
				openingLedgerId: id,
				previousDefaultAccountId: id,
				retainedTypeIds: new Array(6).fill(id),
				revision: Number.MAX_SAFE_INTEGER,
				source: "mcp",
			},
			state: "committed",
		};
		const compact = compactAccountReceipt(full);
		const batch = accountWriteBatchResultSchema.parse({
			results: new Array(10).fill(compact),
		});
		expect(accountJsonBytes(batch)).toBeLessThan(MAX_ACCOUNT_RECEIPT_BYTES);
		expect(DEFAULT_ACCOUNT_TYPES).toHaveLength(6);
	});
});
