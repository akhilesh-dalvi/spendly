import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import { accountWriteRefs } from "./accountWrites";
import { commitIndividually } from "./batches";
import { categoryWriteRefs } from "./categoryWrites";
import { cycleCopyRefs } from "./cycleCopies";
import { cycleRefs } from "./cycles";
import { cycleWriteRefs } from "./cycleWrites";
import { expenseEditRefs } from "./expenseEdits";
import { expenseReadRefs } from "./expenseReads";
import type { ExpenseCreateInput } from "./expenseWriteContracts";
import { expenseWriteRefs } from "./expenseWrites";
import { foundationRefs } from "./foundation";
import {
	highImpactApprovalDecision,
	highImpactApprovalView,
	highImpactRefs,
} from "./highImpact";
import { preferenceRefs } from "./preferences";
import { reportRefs } from "./reports";
import { tagWriteRefs } from "./tagWrites";

const RESOURCE = "https://release-recovery.convex.site/mcp";
const opId = (serial: number) => serial.toString().padStart(43, "r");
const DATE = "2026-02-01";
afterEach(() => {
	vi.unstubAllEnvs();
	vi.useRealTimers();
});

// One synthetic dataset spans reads, ordinary writes, edits, high-impact and reports.
// Time and lost responses are simulated locally; no host, deployment or JWT evidence.
const fixture = async () => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	for (const flag of [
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
		"EXPENSE_EDITS",
		"CYCLE_COPY",
		"HIGH_IMPACT",
		"REPORTS",
		"PREFERENCES_WRITES",
	]) {
		vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, "true");
	}
	const t = convexTest(schema, modules);
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "recovery-owner",
			createdAt: Date.now(),
			currency: "USD",
			email: "owner@example.test",
			timezone: "America/Los_Angeles",
		});
		const foreignUserId = await ctx.db.insert("users", {
			clerkId: "recovery-foreign",
			createdAt: Date.now(),
			email: "foreign@example.test",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "recovery-client",
			createdAt: Date.now(),
			name: "Synthetic client",
			redirectUris: ["https://client.test/callback"],
		});
		for (const [index, owner] of [userId, userId, foreignUserId].entries()) {
			const scopes = [
				"spendly:read",
				"spendly:write",
				"spendly:high-impact",
			] as const;
			// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
			const connectionId = await ctx.db.insert("mcp_connections", {
				clientId,
				createdAt: Date.now(),
				expiresAt: Date.now() + 86_400_000,
				rateCount: 0,
				rateWindowStart: Date.now(),
				resource: RESOURCE,
				scopes: [...scopes],
				userId: owner,
			});
			await ctx.db.insert("mcp_oauth_tokens", {
				connectionId,
				expiresAt: Date.now() + 86_400_000,
				kind: "access",
				scopes: [...scopes],
				tokenHash: String(index).repeat(64),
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
		const accounts: Id<"accounts">[] = [];
		for (const name of ["Original", "Replacement"]) {
			accounts.push(
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("accounts", {
					accountTypeId,
					createdAt: Date.now(),
					currency: "USD",
					currentBalance: 0.3,
					name,
					startingBalance: 0.3,
					userId,
				})
			);
		}
		const [accountId, otherAccountId] = accounts;
		if (!(accountId && otherAccountId)) {
			throw new Error("Missing fixture accounts");
		}
		await ctx.db.patch(userId, { defaultAccountId: accountId });
		const cycleId = await ctx.db.insert("expense_cycles", {
			createdAt: Date.now(),
			endDate: DATE,
			name: "January",
			startDate: "2026-01-01",
			userId,
		});
		const nextCycleId = await ctx.db.insert("expense_cycles", {
			createdAt: Date.now(),
			endDate: "2026-03-01",
			name: "February",
			startDate: DATE,
			userId,
		});
		const tagId = await ctx.db.insert("tags", {
			createdAt: Date.now(),
			name: "Original tag",
			userId,
		});
		const expenseId = await ctx.db.insert("expenses", {
			amount: 0.1,
			createdAt: Date.now(),
			createdSource: "web",
			currencySnapshot: "USD",
			date: DATE,
			spentOn: "Original note",
			userId,
		});
		return {
			accountId,
			accountTypeId,
			cycleId,
			expenseId,
			foreignUserId,
			nextCycleId,
			otherAccountId,
			tagId,
			userId,
		};
	});
	const credential = { resource: RESOURCE, tokenHash: "0".repeat(64) };
	const input: ExpenseCreateInput = {
		amount: 0.1,
		categoryId: null,
		cycleId: null,
		date: DATE,
	};
	const prepare = async (serial: number, values: ExpenseCreateInput = input) =>
		await t.mutation(expenseWriteRefs.prepare, {
			...credential,
			input: values,
			operationId: opId(serial),
		});
	const commit = async (operationId: string) =>
		await t.mutation(expenseWriteRefs.commit, { ...credential, operationId });
	return { t, ...ids, commit, credential, input, prepare };
};
type Fixture = Awaited<ReturnType<typeof fixture>>;
const moneyState = async (f: Fixture) =>
	await f.t.run(async (ctx) => ({
		accounts: await ctx.db.query("accounts").collect(),
		categories: await ctx.db.query("categories").collect(),
		cycles: await ctx.db.query("expense_cycles").collect(),
		expenses: await ctx.db.query("expenses").collect(),
		ledger: await ctx.db.query("account_transactions").collect(),
		tags: await ctx.db.query("tags").collect(),
		transfers: await ctx.db.query("account_transfers").collect(),
	}));

const switchCurrency = async (f: Fixture, currency: "USD" | "EUR" | "JPY") =>
	await f.t
		.withIdentity({ subject: "recovery-owner" })
		.mutation(api.users.updateCurrency, { currency });

const approveMoney = async (
	f: Fixture,
	operationId: string,
	snapshotHash: string
) =>
	await f.t.run((ctx) =>
		highImpactApprovalDecision(
			ctx,
			f.userId,
			operationId,
			snapshotHash,
			"approve"
		)
	);

const transfer = (f: Fixture) => ({
	amount: 1,
	date: DATE,
	expectedFromRevision: 1,
	expectedToRevision: 1,
	fromAccountId: f.accountId,
	operation: "transfer" as const,
	toAccountId: f.otherAccountId,
});

const currencyCases = [
	"expense create",
	"expense edit",
	"expense delete",
	"account create",
	"reconcile",
	"transfer",
	"category create",
	"category edit",
	"plan from actual",
	"cycle create",
	"cycle copy",
	"cycle delete",
	"category delete",
] as const;

const prepareCurrencyCase = async (
	f: Fixture,
	operationId: string,
	kind: (typeof currencyCases)[number]
) => {
	const args = { ...f.credential, operationId };
	const dates = {
		endDate: "2026-04-01",
		name: "March",
		startDate: "2026-03-01",
	};
	if (kind === "expense create") {
		await f.t.mutation(expenseWriteRefs.prepare, { ...args, input: f.input });
		return () => f.t.mutation(expenseWriteRefs.commit, args);
	}
	if (kind === "expense edit") {
		await f.t.mutation(expenseEditRefs.prepare, {
			...args,
			input: { expectedRevision: 1, expenseId: f.expenseId, note: "Edited" },
		});
		return () => f.t.mutation(expenseEditRefs.commit, args);
	}
	if (kind === "account create") {
		await f.t.mutation(accountWriteRefs.prepare, {
			...args,
			input: {
				accountTypeId: f.accountTypeId,
				date: DATE,
				name: "Wallet",
				operation: "create_account",
				startingBalance: 1,
			},
		});
		return () => f.t.mutation(accountWriteRefs.commit, args);
	}
	if (kind === "cycle create") {
		await f.t.mutation(cycleWriteRefs.prepare, {
			...args,
			command: { operation: "create", ...dates },
		});
		return () => f.t.mutation(cycleWriteRefs.commit, args);
	}
	const { sourceCategoryId, destinationCategoryId } = await f.t.run(
		async ({ db }) => {
			const seed = { createdAt: 1, name: "Food", order: 0, userId: f.userId };
			const source = await db.insert("categories", {
				...seed,
				cycleId: f.cycleId,
				planCurrencySnapshot: "EUR",
				plannedAmount: 12.5,
			});
			const destination = await db.insert("categories", {
				...seed,
				cycleId: f.nextCycleId,
			});
			return { destinationCategoryId: destination, sourceCategoryId: source };
		}
	);
	if (kind === "cycle copy") {
		await f.t.mutation(cycleCopyRefs.prepare, {
			...args,
			input: {
				...dates,
				copyPlans: true,
				selection: { mode: "all" },
				sourceCycleId: f.cycleId,
			},
		});
		return () => f.t.mutation(cycleCopyRefs.commit, args);
	}
	if (
		kind === "category create" ||
		kind === "category edit" ||
		kind === "plan from actual"
	) {
		const commands = {
			"category create": {
				cycleId: f.nextCycleId,
				name: "Transport",
				operation: "create_category",
				plannedAmount: 2,
			},
			"category edit": {
				categoryId: destinationCategoryId,
				expectedRevision: 1,
				operation: "update_category",
				plannedAmount: 2,
			},
			"plan from actual": {
				categoryId: destinationCategoryId,
				expectedRevision: 1,
				operation: "plan_from_actual",
				sourceCategoryId,
				sourceCycleId: f.cycleId,
			},
		} as const;
		const input = commands[kind];
		await f.t.mutation(categoryWriteRefs.prepare, { ...args, input });
		return () => f.t.mutation(categoryWriteRefs.commit, args);
	}
	const highImpactInput = () => {
		switch (kind) {
			case "expense delete":
				return {
					expectedRevision: 1,
					expenseId: f.expenseId,
					operation: "delete_expense" as const,
				};
			case "reconcile":
				return {
					accountId: f.accountId,
					actualBalance: 10,
					date: DATE,
					expectedRevision: 1,
					operation: "reconcile_account" as const,
				};
			case "transfer":
				return transfer(f);
			case "cycle delete":
				return {
					cycleId: f.cycleId,
					expectedRevision: 1,
					operation: "delete_cycle" as const,
				};
			case "category delete":
				return {
					categoryId: sourceCategoryId,
					expectedRevision: 1,
					operation: "delete_category" as const,
				};
			default:
				throw new Error("Unexpected fixture operation");
		}
	};
	await f.t.mutation(highImpactRefs.prepare, {
		...args,
		input: highImpactInput(),
	});
	const { snapshotHash } = await f.t.run((ctx) =>
		highImpactApprovalView(ctx, f.userId, operationId)
	);
	return async () => {
		expect(await approveMoney(f, operationId, snapshotHash)).toMatchObject({
			errorCode: "PREFERRED_CURRENCY_CHANGED",
			state: "failed",
		});
		return await f.t.mutation(highImpactRefs.commit, args);
	};
};

describe("preferred currency binds monetary intentions", () => {
	it.each(currencyCases)(
		"refuses %s prepared before a switch, with no financial changes",
		async (kind) => {
			const f = await fixture();
			await f.t.run(async ({ db }) => {
				await db.patch(f.accountId, { currency: undefined });
				await db.patch(f.otherAccountId, { currency: "JPY" });
				await db.patch(f.expenseId, { currencySnapshot: undefined });
			});
			const commit = await prepareCurrencyCase(f, opId(1), kind);
			const before = await moneyState(f);
			await switchCurrency(f, "EUR");
			expect(await commit()).toMatchObject({
				errorCode: "PREFERRED_CURRENCY_CHANGED",
				state: "failed",
			});
			expect(await moneyState(f)).toEqual(before);
		}
	);

	it("accepts a USD → EUR → USD round trip and replays after a later switch", async () => {
		const f = await fixture();
		const args = { ...f.credential, operationId: opId(1) };
		await f.t.mutation(highImpactRefs.prepare, { ...args, input: transfer(f) });
		const { snapshotHash } = await f.t.run((ctx) =>
			highImpactApprovalView(ctx, f.userId, args.operationId)
		);
		await switchCurrency(f, "EUR");
		await switchCurrency(f, "USD");
		expect(await approveMoney(f, args.operationId, snapshotHash)).toMatchObject(
			{ state: "prepared" }
		);
		const committed = await f.t.mutation(highImpactRefs.commit, args);
		expect(committed).toMatchObject({ state: "committed" });
		const after = await moneyState(f);
		await switchCurrency(f, "JPY");
		expect(await f.t.mutation(highImpactRefs.commit, args)).toEqual(committed);
		expect(await moneyState(f)).toEqual(after);
	});

	it("expires before writes when the currency changes after browser approval", async () => {
		const f = await fixture();
		const args = { ...f.credential, operationId: opId(1) };
		await f.t.mutation(highImpactRefs.prepare, { ...args, input: transfer(f) });
		const { snapshotHash } = await f.t.run((ctx) =>
			highImpactApprovalView(ctx, f.userId, args.operationId)
		);
		await approveMoney(f, args.operationId, snapshotHash);
		const before = await moneyState(f);
		await switchCurrency(f, "EUR");
		expect(await f.t.mutation(highImpactRefs.commit, args)).toMatchObject({
			errorCode: "PREFERRED_CURRENCY_CHANGED",
			state: "failed",
		});
		expect(await moneyState(f)).toEqual(before);
	});

	it("edits and refunds 12.50 under JPY, then transfers and adjusts the exact balances", async () => {
		const f = await fixture();
		await f.t.run(async ({ db }) => {
			await db.patch(f.accountId, {
				currency: undefined,
				currentBalance: 0.1 + 0.2,
			});
			await db.patch(f.otherAccountId, { currency: "EUR" });
			await db.patch(f.expenseId, {
				accountId: f.accountId,
				amount: 12.5,
				currencySnapshot: "USD",
			});
			await db.insert("account_transactions", {
				accountId: f.accountId,
				amount: -12.5,
				balanceAfter: 0.1 + 0.2,
				createdAt: 1,
				date: DATE,
				expenseId: f.expenseId,
				type: "expense",
				userId: f.userId,
			});
		});
		await switchCurrency(f, "JPY");
		const args = { ...f.credential, operationId: opId(1) };
		await f.t.mutation(expenseEditRefs.prepare, {
			...args,
			input: {
				date: "2026-02-02",
				expectedRevision: 1,
				expenseId: f.expenseId,
				note: "Corrected date",
			},
		});
		expect(await f.t.mutation(expenseEditRefs.commit, args)).toMatchObject({
			state: "committed",
		});
		expect((await moneyState(f)).expenses[0]?.amount).toBe(12.5);
		expect((await moneyState(f)).accounts[0]?.currentBalance).toBe(0.3);

		const removeArgs = { ...args, operationId: opId(2) };
		await f.t.mutation(highImpactRefs.prepare, {
			...removeArgs,
			input: {
				expectedRevision: 2,
				expenseId: f.expenseId,
				operation: "delete_expense",
			},
		});
		const remove = await f.t.run((ctx) =>
			highImpactApprovalView(ctx, f.userId, removeArgs.operationId)
		);
		await approveMoney(f, removeArgs.operationId, remove.snapshotHash);
		expect(await f.t.mutation(highImpactRefs.commit, removeArgs)).toMatchObject(
			{ state: "committed" }
		);
		expect((await moneyState(f)).accounts[0]?.currentBalance).toBe(12.8);

		const moveArgs = { ...args, operationId: opId(3) };
		await f.t.mutation(highImpactRefs.prepare, {
			...moveArgs,
			input: { ...transfer(f), expectedFromRevision: 3 },
		});
		const move = await f.t.run((ctx) =>
			highImpactApprovalView(ctx, f.userId, moveArgs.operationId)
		);
		await approveMoney(f, moveArgs.operationId, move.snapshotHash);
		expect(await f.t.mutation(highImpactRefs.commit, moveArgs)).toMatchObject({
			state: "committed",
		});
		expect(
			(await moneyState(f)).accounts.map((row) => row.currentBalance)
		).toEqual([11.8, 1.3]);

		const owner = f.t.withIdentity({ subject: "recovery-owner" });
		await owner.mutation(api.cli.v1.accounts.adjustBalance, {
			accountId: f.accountId,
			date: DATE,
			expectedPreferredCurrency: "JPY",
			expectedRevision: 4,
			idempotencyKey: "jpy-adjust",
			newBalance: 11,
		});
		expect((await moneyState(f)).accounts[0]?.currentBalance).toBe(11);
		const { ledger } = await moneyState(f);
		expect(ledger.pop()).toMatchObject({
			amount: -0.8,
			currencySnapshot: "JPY",
		});
	});

	it("rejects an expense continuation after changing its currency", async () => {
		const f = await fixture();
		await f.prepare(1);
		await f.commit(opId(1));
		const args = { ...f.credential, limit: 1 };
		const first = await f.t.query(expenseReadRefs.list, args);
		expect(first.nextCursor).not.toBeNull();
		await switchCurrency(f, "EUR");
		await expect(
			f.t.query(expenseReadRefs.list, { ...args, cursor: first.nextCursor })
		).rejects.toThrow("INVALID_INPUT");
		expect(
			(await f.t.query(expenseReadRefs.list, args)).expenses[0].currency
		).toBe("EUR");
	});
});

describe("P10.04 local money failures", () => {
	it.each([
		{
			amount: 0.001,
			currency: "USD",
			error: "INVALID_INPUT",
			name: "USD sub-cent",
		},
		{
			amount: 0.101,
			currency: "USD",
			error: "MONEY_PRECISION_INVALID",
			name: "USD excess minor precision",
		},
		{
			amount: 0.1,
			currency: "JPY",
			error: "MONEY_PRECISION_INVALID",
			name: "JPY fractional minor unit",
		},
		{
			amount: 0.1,
			currency: "EUR",
			error: "MONEY_CURRENCY_MISMATCH",
			name: "caller currency different from the preference",
		},
	] as const)(
		"$name cannot debit an account or create an expense",
		async ({ currency, amount, error }) => {
			const f = await fixture();
			await f.t.run(async ({ db }) => {
				if (currency === "JPY") {
					await db.patch(f.userId, { currency });
				}
				await db.patch(f.accountId, {
					currency: undefined,
					currentBalance: 3,
					startingBalance: 3,
				});
			});
			const before = await moneyState(f);
			await expect(
				f.prepare(1, { ...f.input, amount, currency })
			).rejects.toThrow(error);
			expect(await moneyState(f)).toEqual(before);
		}
	);
	it("0.30 minus 0.10 minus 0.20 is exactly zero with two recorded minor-unit debits", async () => {
		const f = await fixture();
		await f.prepare(1);
		expect(await f.commit(opId(1))).toMatchObject({ state: "committed" });
		await f.prepare(2, { ...f.input, amount: 0.2 });
		expect(await f.commit(opId(2))).toMatchObject({ state: "committed" });
		const state = await moneyState(f);
		expect(
			state.accounts.find((row) => row._id === f.accountId)?.currentBalance
		).toBe(0);
		expect(state.ledger.map((row) => row.amount)).toEqual([-0.1, -0.2]);
		expect(state.ledger.map((row) => row.currencySnapshot)).toEqual([
			"USD",
			"USD",
		]);
	});
	it("rejects a different caller currency but permits transfers with different saved units", async () => {
		const f = await fixture();
		await f.t.run(
			async (ctx) => await ctx.db.patch(f.otherAccountId, { currency: "EUR" })
		);
		const before = await moneyState(f);
		await expect(f.prepare(1, { ...f.input, currency: "EUR" })).rejects.toThrow(
			"MONEY_CURRENCY_MISMATCH"
		);
		expect(
			await f.t.query(highImpactRefs.preflight, {
				...f.credential,
				input: { ...transfer(f), amount: 0.1 },
			})
		).toMatchObject({
			proposal: { balances: [{ currency: "USD" }, { currency: "USD" }] },
		});
		expect(await moneyState(f)).toEqual(before);
	});
	it("missing saved currency does not block a report or expense correction", async () => {
		const f = await fixture();
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.expenseId, { currencySnapshot: undefined })
		);
		const before = await moneyState(f);
		expect(
			await f.t.query(expenseEditRefs.preflight, {
				...f.credential,
				input: { amount: 0.2, expectedRevision: 1, expenseId: f.expenseId },
			})
		).toMatchObject({
			proposal: { after: { amount: 0.2, currencySnapshot: "USD" } },
		});
		expect(
			await f.t.query(reportRefs.expenses, {
				...f.credential,
				referenceDate: DATE,
			})
		).toMatchObject({
			totals: { currency: "USD", expenseCount: 1, spent: 0.1 },
		});
		expect(await moneyState(f)).toEqual(before);
	});
});

describe("P10.04 timezone and exclusive date boundaries", () => {
	it("timezone clearing makes relative reads and creates fail while explicit dates still work", async () => {
		const f = await fixture();
		await f.t.mutation(preferenceRefs.prepare, {
			...f.credential,
			input: { expectedRevision: 1, timezone: null },
			operationId: opId(1),
		});
		expect(
			await f.t.mutation(preferenceRefs.commit, {
				...f.credential,
				operationId: opId(1),
			})
		).toMatchObject({ state: "committed" });
		expect(await f.t.query(foundationRefs.context, f.credential)).toMatchObject(
			{
				effectiveDate: null,
				timezone: null,
				timezoneRequiredForRelativeDates: true,
			}
		);
		await expect(f.t.query(cycleRefs.list, f.credential)).rejects.toThrow(
			"TIMEZONE_REQUIRED"
		);
		const { date: _date, ...relative } = f.input;
		await expect(f.prepare(2, relative)).rejects.toThrow("TIMEZONE_REQUIRED");
		expect((await f.prepare(3)).proposal.date).toBe(DATE);
		expect(
			(await f.t.query(cycleRefs.list, { ...f.credential, date: DATE }))
				.referenceDate
		).toBe(DATE);
	});
	it("local midnight invalidates implicit cycle cursors but explicit pinned continuation survives timezone clearing", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-02-01T07:59:59Z"));
		const f = await fixture();
		const page = await f.t.query(cycleRefs.list, {
			...f.credential,
			limit: 1,
		});
		expect(page).toMatchObject({
			complete: false,
			referenceDate: "2026-01-31",
		});
		expect(page.nextCursor).not.toBeNull();
		vi.setSystemTime(new Date("2026-02-01T08:00:01Z"));
		await expect(
			f.t.query(cycleRefs.list, {
				...f.credential,
				cursor: page.nextCursor,
				limit: 1,
			})
		).rejects.toThrow("INVALID_INPUT");
		await f.t.mutation(preferenceRefs.prepare, {
			...f.credential,
			input: { expectedRevision: 1, timezone: null },
			operationId: opId(1),
		});
		await f.t.mutation(preferenceRefs.commit, {
			...f.credential,
			operationId: opId(1),
		});
		const continued = await f.t.query(cycleRefs.list, {
			...f.credential,
			cursor: page.nextCursor,
			date: "2026-01-31",
			limit: 1,
		});
		expect(continued).toMatchObject({
			complete: true,
			referenceDate: "2026-01-31",
			timezone: null,
		});
	});
	it("expense preparation freezes local today across midnight and chooses only the start-inclusive/end-exclusive cycle", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-02-01T07:59:59Z"));
		const f = await fixture();
		const first = await f.prepare(1, {
			accountId: null,
			amount: 0.1,
			categoryId: null,
		});
		expect(first.proposal).toMatchObject({
			cycle: { id: f.cycleId },
			date: "2026-01-31",
		});
		vi.setSystemTime(new Date("2026-02-01T08:00:01Z"));
		expect(await f.commit(first.operationId)).toMatchObject({
			proposal: { date: "2026-01-31" },
			state: "committed",
		});
		const next = await f.prepare(2, {
			accountId: null,
			amount: 0.1,
			categoryId: null,
		});
		expect(next.proposal).toMatchObject({
			cycle: { id: f.nextCycleId },
			date: DATE,
		});
		const found = await f.t.query(cycleRefs.find, {
			...f.credential,
			containingDate: DATE,
		});
		expect(found.cycles.map((row) => row.id)).toEqual([f.nextCycleId]);
	});
});

const staleBoundaries = [
	{
		change: async (f: Fixture) =>
			await f.t.run(
				async (ctx) =>
					await ctx.db.patch(f.cycleId, {
						lastModifiedSource: "web",
						name: "Raw web rename",
					})
			),
		commit: async (f: Fixture) =>
			await f.t.mutation(cycleWriteRefs.commit, {
				...f.credential,
				operationId: opId(1),
			}),
		name: "cycle rename",
		prepare: async (f: Fixture) =>
			await f.t.mutation(cycleWriteRefs.prepare, {
				...f.credential,
				command: {
					cycleId: f.cycleId,
					expectedRevision: 1,
					name: "MCP rename",
					operation: "rename",
				},
				operationId: opId(1),
			}),
	},
	{
		change: async (f: Fixture) =>
			await f.t.run(
				async (ctx) =>
					await ctx.db.patch(f.tagId, {
						lastModifiedSource: "web",
						name: "Raw web rename",
					})
			),
		commit: async (f: Fixture) =>
			await f.t.mutation(tagWriteRefs.commit, {
				...f.credential,
				operationId: opId(1),
			}),
		name: "tag rename",
		prepare: async (f: Fixture) =>
			await f.t.mutation(tagWriteRefs.prepare, {
				...f.credential,
				input: {
					expectedRevision: 1,
					name: "MCP rename",
					operation: "rename_tag",
					tagId: f.tagId,
				},
				operationId: opId(1),
			}),
	},
	{
		change: async (f: Fixture) =>
			await f.t.run(
				async (ctx) =>
					await ctx.db.patch(f.expenseId, {
						lastModifiedSource: "web",
						spentOn: "Raw web edit",
					})
			),
		commit: async (f: Fixture) =>
			await f.t.mutation(expenseEditRefs.commit, {
				...f.credential,
				operationId: opId(1),
			}),
		name: "expense note edit",
		prepare: async (f: Fixture) =>
			await f.t.mutation(expenseEditRefs.prepare, {
				...f.credential,
				input: {
					expectedRevision: 1,
					expenseId: f.expenseId,
					note: "MCP edit",
				},
				operationId: opId(1),
			}),
	},
];

describe("P10.04 stale snapshots and durable recovery", () => {
	it.each(staleBoundaries)(
		"$name detects raw web-style changes even without a revision bump",
		async (boundary) => {
			const f = await fixture();
			await boundary.prepare(f);
			await boundary.change(f);
			const before = await moneyState(f);
			// Raw snapshots supplement revisions for legacy/ordinary web edits.
			expect(await boundary.commit(f)).toMatchObject({
				errorCode: "REVISION_CONFLICT",
				state: "failed",
			});
			expect(await moneyState(f)).toEqual(before);
		}
	);
	it.each(["date", "provenance", "missing_snapshot", "date_write"] as const)(
		"cycle %s freshness conflicts persist before effects and replay unchanged",
		async (mode) => {
			const f = await fixture();
			const prepared = await f.t.mutation(cycleWriteRefs.prepare, {
				...f.credential,
				command:
					mode === "date_write"
						? {
								cycleId: f.nextCycleId,
								endDate: "2026-03-01",
								expectedRevision: 1,
								operation: "change_dates",
								startDate: "2026-02-02",
							}
						: {
								cycleId: f.nextCycleId,
								expectedRevision: 1,
								name: "MCP rename",
								operation: "rename",
							},
				operationId: opId(1),
			});
			await f.t.run(async (ctx) => {
				if (mode === "missing_snapshot") {
					const operation = await ctx.db
						.query("mcp_cycle_operations")
						.withIndex("by_operationId", (q) =>
							q.eq("operationId", prepared.operationId)
						)
						.unique();
					if (!operation) {
						throw new Error("Missing prepared cycle fixture");
					}
					await ctx.db.patch(operation._id, { beforeFingerprint: undefined });
					return;
				}
				if (mode === "date") {
					await ctx.db.patch(f.nextCycleId, { endDate: "2026-02-28" });
					return;
				}
				if (mode === "provenance") {
					await ctx.db.patch(f.nextCycleId, { lastModifiedSource: "web" });
					return;
				}
				await ctx.db.patch(f.nextCycleId, { name: "Raw web rename" });
			});
			const before = await moneyState(f);
			const args = { ...f.credential, operationId: prepared.operationId };
			const failed = await f.t.mutation(cycleWriteRefs.commit, args);
			expect(failed).toMatchObject({
				errorCode: "REVISION_CONFLICT",
				state: "failed",
			});
			expect(await f.t.mutation(cycleWriteRefs.commit, args)).toEqual(failed);
			expect(await f.t.query(cycleWriteRefs.receipt, args)).toEqual(failed);
			expect(await moneyState(f)).toEqual(before);
		}
	);
	it("changing the default account before commit fails the saved intention without debiting either account", async () => {
		const f = await fixture();
		const prepared = await f.prepare(1);
		expect(prepared.proposal.sources.account).toBe("user_default");
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.userId, { defaultAccountId: f.otherAccountId })
		);
		const before = await moneyState(f);
		expect(await f.commit(prepared.operationId)).toMatchObject({
			errorCode: "REVISION_CONFLICT",
			state: "failed",
		});
		expect(await moneyState(f)).toEqual(before);
	});
	it("a locally discarded expense commit response is recovered with the same ID and no duplicate debit", async () => {
		const f = await fixture();
		const prepared = await f.prepare(1);
		await f.commit(prepared.operationId); // Caller deliberately discards the response.
		const receipt = await f.t.query(expenseWriteRefs.receipt, {
			...f.credential,
			operationId: prepared.operationId,
		});
		expect(receipt).toMatchObject({
			result: { revision: 1 },
			state: "committed",
		});
		expect(await f.commit(prepared.operationId)).toEqual(receipt);
		const state = await moneyState(f);
		expect(state.expenses).toHaveLength(2); // One seed row plus exactly one new expense.
		expect(state.ledger).toHaveLength(1);
		expect(
			state.accounts.find((row) => row._id === f.accountId)?.currentBalance
		).toBe(0.2);
	});
	it.each([
		{
			commit: async (f: Fixture) =>
				await f.t.mutation(tagWriteRefs.commit, {
					...f.credential,
					operationId: opId(1),
				}),
			name: "tag",
			prepare: async (f: Fixture) =>
				await f.t.mutation(tagWriteRefs.prepare, {
					...f.credential,
					input: { name: "Independent tag", operation: "create_tag" },
					operationId: opId(1),
				}),
			receipt: async (f: Fixture) =>
				await f.t.query(tagWriteRefs.receipt, {
					...f.credential,
					operationId: opId(1),
				}),
		},
		{
			commit: async (f: Fixture) =>
				await f.t.mutation(preferenceRefs.commit, {
					...f.credential,
					operationId: opId(1),
				}),
			name: "preferences",
			prepare: async (f: Fixture) =>
				await f.t.mutation(preferenceRefs.prepare, {
					...f.credential,
					input: { currency: "JPY", expectedRevision: 1 },
					operationId: opId(1),
				}),
			receipt: async (f: Fixture) =>
				await f.t.query(preferenceRefs.receipt, {
					...f.credential,
					operationId: opId(1),
				}),
		},
	])(
		"$name receipt and same-ID replay recover the original terminal result",
		async (boundary) => {
			const f = await fixture();
			await boundary.prepare(f);
			const committed = await boundary.commit(f);
			expect(committed.state).toBe("committed");
			expect(await boundary.receipt(f)).toEqual(committed);
			expect(await boundary.commit(f)).toEqual(committed);
		}
	);
	it("a deterministic failure in a real per-operation batch does not roll back the first or skip the third", async () => {
		const f = await fixture();
		await f.prepare(1, { ...f.input, accountId: null });
		await f.prepare(2);
		await f.prepare(3, { ...f.input, accountId: null });
		await f.t.run(
			async (ctx) => await ctx.db.patch(f.accountId, { currentBalance: 0.2 })
		);
		const results = await commitIndividually(
			[opId(1), opId(2), opId(3)],
			f.commit
		);
		expect(results.map((row) => row.state)).toEqual([
			"committed",
			"failed",
			"committed",
		]);
		expect(results[1]).toMatchObject({ errorCode: "REVISION_CONFLICT" });
		expect((await moneyState(f)).expenses).toHaveLength(3);
	});
	it.each(["cancellation", "lost response"] as const)(
		"%s stops later real commits without undoing the persisted first outcome",
		async (mode) => {
			const f = await fixture();
			await f.prepare(1, { ...f.input, accountId: null });
			await f.prepare(2, { ...f.input, accountId: null });
			const controller = new AbortController();
			const results = await commitIndividually(
				[opId(1), opId(2)],
				async (id) => {
					const result = await f.commit(id);
					if (mode === "lost response") {
						throw new Error("Synthetic transport response loss");
					}
					controller.abort();
					return result;
				},
				controller.signal
			);
			expect(results.map((row) => row.state)).toEqual([
				mode === "cancellation" ? "committed" : "unknown",
				"not_attempted",
			]);
			const first = await f.t.query(expenseWriteRefs.receipt, {
				...f.credential,
				operationId: opId(1),
			});
			expect(first.state).toBe("committed");
			expect(await f.commit(opId(1))).toEqual(first);
			expect(
				(
					await f.t.query(expenseWriteRefs.receipt, {
						...f.credential,
						operationId: opId(2),
					})
				).state
			).toBe("prepared");
			expect((await moneyState(f)).expenses).toHaveLength(2);
		}
	);
});

describe("P10.04 bounded discovery and histories", () => {
	it("an empty incomplete search page is not absence, and a later exact match is not proven unique", async () => {
		const f = await fixture();
		const input = {
			...f.credential,
			date: DATE,
			limit: 1,
			query: "February",
			sort: "asc" as const,
		};
		const first = await f.t.query(cycleRefs.find, input);
		expect(first).toMatchObject({
			ambiguous: null,
			complete: false,
			cycles: [],
			scanned: 1,
			selection: "unresolved",
		});
		const next = await f.t.query(cycleRefs.find, {
			...input,
			cursor: first.nextCursor,
		});
		expect(next.cycles.map((row) => row.id)).toEqual([f.nextCycleId]);
		expect(next).toMatchObject({
			ambiguous: null,
			complete: true,
			selection: "unresolved",
		});
	});
	it.each([
		{
			first: async (f: Fixture) =>
				await f.t.query(cycleRefs.find, {
					...f.credential,
					date: DATE,
					limit: 1,
					mode: "partial",
					query: "a",
				}),
			name: "cycle search",
			next: async (f: Fixture, tokenHash: string, cursor: string) =>
				await f.t.query(cycleRefs.find, {
					cursor,
					date: DATE,
					limit: 1,
					mode: "partial",
					query: "a",
					resource: RESOURCE,
					tokenHash,
				}),
		},
		{
			first: async (f: Fixture) => {
				await f.prepare(1, { ...f.input, accountId: null });
				await f.commit(opId(1));
				return await f.t.query(expenseReadRefs.list, {
					...f.credential,
					limit: 1,
				});
			},
			name: "expense list",
			next: async (f: Fixture, tokenHash: string, cursor: string) =>
				await f.t.query(expenseReadRefs.list, {
					cursor,
					limit: 1,
					resource: RESOURCE,
					tokenHash,
				}),
		},
	])(
		"$name cursor rejects both refreshed same-user and foreign credentials",
		async ({ first, next }) => {
			const f = await fixture();
			const page = await first(f);
			if (!page.nextCursor) {
				throw new Error("Expected continuation cursor");
			}
			for (const tokenHash of ["1".repeat(64), "2".repeat(64)]) {
				// biome-ignore lint/performance/noAwaitInLoops: Read each page in sequence using the preceding cursor or fixture state.
				await expect(next(f, tokenHash, page.nextCursor)).rejects.toThrow(
					"INVALID_INPUT"
				);
			}
		}
	);
	it("report source overflow refuses even a tiny filtered result instead of presenting a complete subtotal", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			for (let index = 0; index < 1001; index += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("categories", {
					createdAt: Date.now(),
					cycleId: f.cycleId,
					name: `Historical ${index}`,
					order: index,
					userId: f.userId,
				});
			}
		});
		const before = await moneyState(f);
		await expect(
			f.t.query(reportRefs.expenses, {
				...f.credential,
				includeRecent: false,
				query: "no matching note",
				referenceDate: DATE,
			})
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		expect(await moneyState(f)).toEqual(before);
	});
});
