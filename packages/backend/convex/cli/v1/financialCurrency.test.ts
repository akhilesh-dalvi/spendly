// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "../../_generated/api";
import schema from "../../schema";
import { modules } from "../../test.setup";

const DATE = "2026-09-01";
const { accounts, expenses } = api.cli.v1;

const setup = async () => {
	const test = convexTest(schema, modules);
	const client = test.withIdentity({ subject: "currency-guard-owner" });
	const userId = await client.mutation(api.users.create, {
		email: "currency-guard-owner@example.com",
	});
	const [accountType] = await client.query(api.accountTypes.list, {});
	if (!accountType) {
		throw new Error("Expected a seeded account type");
	}
	const newAccount = {
		accountTypeId: accountType._id,
		date: DATE,
		name: "New account",
		startingBalance: 100,
	};
	const createAccount = (name: string) =>
		client.mutation(accounts.create, {
			...newAccount,
			idempotencyKey: `create-${name}`,
			name,
		});
	return { client, createAccount, newAccount, test, userId };
};

const currencyConflict = {
	data: { code: "PREFERRED_CURRENCY_CONFLICT", retryable: false },
};

describe("CLI financial preview currency guard", () => {
	it.each([undefined, "XYZ"])(
		"uses USD for recording and presentation with preference %s",
		async (currency) => {
			const { client, test, userId } = await setup();
			await test.run(async (ctx) => {
				await ctx.db.patch(userId, { currency });
			});
			const input = { accountId: null, amount: 0.1, date: DATE };
			const preview = await client.query(expenses.previewCreate, input);
			expect(preview.currency).toBe("USD");
			expect(preview).toHaveProperty("currencySnapshot", "USD");
			const saved = await client.mutation(expenses.create, {
				...input,
				idempotencyKey: "missing-unit",
			});
			expect(saved).toMatchObject({ currency: "USD", currencySnapshot: "USD" });
		}
	);
	it("binds an expense-delete confirmation to its reviewed currency even without a caller guard", async () => {
		const { client, createAccount, test } = await setup();
		const account = await createAccount("Cash");
		const expense = await client.mutation(expenses.create, {
			accountId: account.id,
			amount: 12.5,
			date: DATE,
			idempotencyKey: "prepare-to-delete",
		});
		const preview = await client.mutation(expenses.previewDelete, {
			expenseId: expense.id,
		});
		const command = {
			confirmationToken: preview.confirmationToken,
			expectedRevision: preview.revision,
			expenseId: expense.id,
			idempotencyKey: "delete-reviewed",
		};
		const records = () =>
			test.run(async ({ db }) => ({
				account: await db.get(account.id),
				confirmation: await db.get(preview.confirmationToken),
				expense: await db.get(expense.id),
				ledger: await db.query("account_transactions").collect(),
			}));
		const before = await records();
		await client.mutation(api.users.updateCurrency, { currency: "JPY" });
		await expect(
			client.mutation(expenses.remove, command)
		).rejects.toMatchObject(currencyConflict);
		expect(await records()).toEqual(before);
		await client.mutation(api.users.updateCurrency, { currency: "USD" });
		const deleted = await client.mutation(expenses.remove, command);
		expect(deleted.deleted).toBe(true);
		const after = await records();
		expect(after.account?.currentBalance).toBe(account.currentBalance);
		await client.mutation(api.users.updateCurrency, { currency: "JPY" });
		expect(await client.mutation(expenses.remove, command)).toEqual(deleted);
		expect(await records()).toEqual(after);
	});

	it("keeps native decimal debits and Web/CLI reconciliation exact", async () => {
		const { client, test, userId, newAccount } = await setup();
		const accountId = await test.run(
			async (ctx) =>
				await ctx.db.insert("accounts", {
					accountTypeId: newAccount.accountTypeId,
					createdAt: Date.now(),
					currency: "USD",
					currentBalance: 0.3,
					name: "Verified cash",
					startingBalance: 0.3,
					userId,
				})
		);
		const saved = await client.mutation(expenses.create, {
			accountId,
			amount: 0.1,
			date: DATE,
			idempotencyKey: "exact-debit",
		});
		expect(saved.currencySnapshot).toBe("USD");
		const actual = await test.run(async (ctx) => ({
			account: await ctx.db.get(accountId),
			entry: await ctx.db
				.query("account_transactions")
				.withIndex("by_expenseId", (q) => q.eq("expenseId", saved.id))
				.unique(),
		}));
		expect(actual.account).toMatchObject({
			currency: "USD",
			currentBalance: 0.2,
		});
		expect(actual.entry).toMatchObject({
			amount: -0.1,
			balanceAfter: 0.2,
			currencySnapshot: "USD",
		});
		const web = await client.mutation(api.accounts.updateBalance, {
			accountId,
			date: DATE,
			newBalance: 0.3,
		});
		expect(web.currentBalance).toBe(0.3);
		if (web.revision === undefined) {
			throw new Error("Missing revision after the Web adjustment");
		}
		const input = {
			accountId,
			date: DATE,
			expectedRevision: web.revision,
			newBalance: 0.2,
		};
		expect(
			await client.mutation(accounts.previewBalanceAdjustment, input)
		).toMatchObject({ adjustment: -0.1, resultingBalance: 0.2 });
		await client.mutation(accounts.adjustBalance, {
			...input,
			idempotencyKey: "exact-adjustment",
		});
		const adjustmentState = await test.run(async (ctx) => ({
			account: await ctx.db.get(accountId),
			rows: (
				await ctx.db
					.query("account_transactions")
					.withIndex("by_accountId_date", (q) => q.eq("accountId", accountId))
					.collect()
			).filter(({ type }) => type === "manual_adjustment"),
		}));
		expect(adjustmentState.account).toMatchObject({
			currency: "USD",
			currentBalance: 0.2,
		});
		expect(adjustmentState.rows).toMatchObject([
			{
				amount: 0.1,
				balanceAfter: 0.3,
				currencySnapshot: "USD",
				source: "web",
			},
			{
				amount: -0.1,
				balanceAfter: 0.2,
				currencySnapshot: "USD",
				source: "cli",
			},
		]);
	});
	it("rejects stale account creation, balance adjustment, and transfer after a Web currency change", async () => {
		const { client, createAccount, newAccount } = await setup();
		const source = await createAccount("Source");
		const destination = await createAccount("Destination");
		const adjustment = {
			accountId: source.id,
			date: DATE,
			expectedRevision: source.revision,
			newBalance: 80,
		};
		const transfer = {
			amount: 10,
			date: DATE,
			expectedFromRevision: source.revision,
			expectedToRevision: destination.revision,
			fromAccountId: source.id,
			toAccountId: destination.id,
		};
		const createPreview = await client.mutation(
			accounts.previewCreate,
			newAccount
		);
		const adjustmentPreview = await client.mutation(
			accounts.previewBalanceAdjustment,
			adjustment
		);
		const transferPreview = await client.mutation(
			accounts.previewTransfer,
			transfer
		);
		expect(createPreview.preferredCurrency).toBe("USD");
		expect(adjustmentPreview.preferredCurrency).toBe("USD");
		expect(transferPreview.preferredCurrency).toBe("USD");
		const before = await client.query(accounts.list, {});

		await client.mutation(api.users.updateCurrency, { currency: "EUR" });
		expect(
			await client.mutation(accounts.previewTransfer, transfer)
		).toMatchObject({
			currency: "EUR",
			preferredCurrency: "EUR",
		});
		await expect(
			client.mutation(accounts.create, {
				...newAccount,
				expectedPreferredCurrency: createPreview.preferredCurrency,
				idempotencyKey: "stale-create",
			})
		).rejects.toMatchObject(currencyConflict);
		await expect(
			client.mutation(accounts.adjustBalance, {
				...adjustment,
				expectedPreferredCurrency: adjustmentPreview.preferredCurrency,
				idempotencyKey: "stale-adjustment",
			})
		).rejects.toMatchObject(currencyConflict);
		await expect(
			client.mutation(accounts.transfer, {
				...transfer,
				expectedPreferredCurrency: transferPreview.preferredCurrency,
				idempotencyKey: "stale-transfer",
			})
		).rejects.toMatchObject(currencyConflict);

		expect(await client.query(accounts.list, {})).toEqual(
			before.map((account) => ({ ...account, currency: "EUR" }))
		);
		expect(
			(await client.query(accounts.listTransactions, { accountId: source.id }))
				.items
		).toEqual([source.openingTransaction]);
		expect(
			(
				await client.query(accounts.listTransactions, {
					accountId: destination.id,
				})
			).items
		).toEqual([destination.openingTransaction]);
	});

	it("rejects stale expense saves and deletion without changing expenses, tags, or the ledger", async () => {
		const { client, createAccount } = await setup();
		const account = await createAccount("Wallet");
		const create = { accountId: account.id, amount: 10, date: DATE };
		const expense = await client.mutation(expenses.create, {
			...create,
			idempotencyKey: "initial-expense",
		});
		const createWithTags = { ...create, newTagNames: ["New expense tag"] };
		const update = {
			amount: 20,
			expectedRevision: expense.revision,
			expenseId: expense.id,
			newTagNames: ["Edited expense tag"],
		};
		const createPreview = await client.query(
			expenses.previewCreate,
			createWithTags
		);
		const updatePreview = await client.query(expenses.previewUpdate, update);
		const deletion = await client.mutation(expenses.previewDelete, {
			expenseId: expense.id,
		});
		expect(createPreview.preferredCurrency).toBe("USD");
		expect(updatePreview.preferredCurrency).toBe("USD");
		expect(deletion.preferredCurrency).toBe("USD");
		const ledgerArgs = { accountId: account.id };
		const ledgerBefore = await client.query(
			accounts.listTransactions,
			ledgerArgs
		);

		await client.mutation(api.users.updateCurrency, { currency: "EUR" });
		await expect(
			client.mutation(expenses.create, {
				...createWithTags,
				expectedPreferredCurrency: createPreview.preferredCurrency,
				idempotencyKey: "stale-expense-create",
			})
		).rejects.toMatchObject(currencyConflict);
		await expect(
			client.mutation(expenses.update, {
				...update,
				expectedPreferredCurrency: updatePreview.preferredCurrency,
				idempotencyKey: "stale-expense-update",
			})
		).rejects.toMatchObject(currencyConflict);
		const remove = {
			confirmationToken: deletion.confirmationToken,
			expectedPreferredCurrency: deletion.preferredCurrency,
			expectedRevision: deletion.revision,
			expenseId: expense.id,
			idempotencyKey: "stale-expense-delete",
		};
		await expect(
			client.mutation(expenses.remove, remove)
		).rejects.toMatchObject(currencyConflict);

		expect((await client.query(expenses.list, {})).items).toEqual([
			{
				...deletion.expense,
				account: { ...deletion.expense.account, currency: "EUR" },
				currency: "EUR",
			},
		]);
		expect(await client.query(api.tags.list, {})).toEqual([]);
		expect(await client.query(accounts.get, ledgerArgs)).toMatchObject({
			currentBalance: 90,
		});
		expect(await client.query(accounts.listTransactions, ledgerArgs)).toEqual(
			ledgerBefore
		);
		await client.mutation(api.users.updateCurrency, { currency: "USD" });
		expect(await client.mutation(expenses.remove, remove)).toMatchObject({
			deleted: true,
		});
	});

	it("accepts the same effective USD preference and does not store account currency", async () => {
		const { client, newAccount, test, userId } = await setup();
		await test.run(async ({ db }) => db.patch(userId, { currency: undefined }));
		const inherited = await client.mutation(accounts.previewCreate, newAccount);
		expect(inherited).toMatchObject({
			currency: "USD",
		});
		await client.mutation(api.users.updateCurrency, { currency: "USD" });
		const explicit = await client.mutation(accounts.previewCreate, newAccount);
		expect(explicit).toMatchObject({
			currency: "USD",
		});
		const saved = await client.mutation(accounts.create, {
			...newAccount,
			expectedPreferredCurrency: inherited.preferredCurrency,
			idempotencyKey: "same-currency-mode",
		});
		expect(
			await test.run(
				async ({ db }) => "currency" in ((await db.get(saved.id)) ?? {})
			)
		).toBe(false);
	});

	it("accepts the same effective preference and replays guarded and unguarded commits", async () => {
		const { client, newAccount, test, userId } = await setup();
		await test.run(
			async (ctx) => await ctx.db.patch(userId, { currency: undefined })
		);
		const preview = await client.mutation(accounts.previewCreate, newAccount);
		expect(preview.preferredCurrency).toBe("USD");
		await test.run(
			async (ctx) => await ctx.db.patch(userId, { currency: " " })
		);
		expect(
			(await client.mutation(accounts.previewCreate, newAccount))
				.preferredCurrency
		).toBe("USD");
		await test.run(
			async (ctx) => await ctx.db.patch(userId, { currency: " usd " })
		);
		const guarded = {
			...newAccount,
			expectedPreferredCurrency: preview.preferredCurrency,
			idempotencyKey: "guarded-currency-create",
		};
		const unguarded = {
			...newAccount,
			idempotencyKey: "unguarded-currency-create",
			name: "Legacy client account",
		};
		const saved = await client.mutation(accounts.create, guarded);
		const legacy = await client.mutation(accounts.create, unguarded);
		expect(saved.currency).toBe("USD");

		await client.mutation(api.users.updateCurrency, { currency: "EUR" });
		expect(await client.mutation(accounts.create, guarded)).toEqual(saved);
		expect(await client.mutation(accounts.create, unguarded)).toEqual(legacy);
		await expect(
			client.mutation(accounts.create, {
				...guarded,
				expectedPreferredCurrency: "EUR",
			})
		).rejects.toMatchObject({ data: { code: "IDEMPOTENCY_CONFLICT" } });
		expect(await client.query(accounts.list, {})).toHaveLength(2);
	});
});
