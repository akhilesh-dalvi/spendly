// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";

const setup = async (recordedIdentity = true) => {
	const test = convexTest(schema, modules);
	const owner = test.withIdentity({ subject: "account-currency-owner" });
	const userId = await owner.mutation(api.users.create, {
		email: "account-currency@example.com",
	});
	const [type] = await owner.query(api.accountTypes.list, {});
	if (!type) {
		throw new Error("Expected account type");
	}
	const account = await owner.mutation(api.accounts.create, {
		accountTypeId: type._id,
		date: "2026-09-01",
		name: "Recorded USD account",
		startingBalance: 100,
	});
	if (recordedIdentity) {
		// Represent the explicit identity owned by an MCP-created account, not a
		// per-account currency setting on the preference-based Web/CLI surface.
		await test.run(
			async (ctx) => await ctx.db.patch(account._id, { currency: "USD" })
		);
	}
	return { account, owner, test, type, userId };
};

describe("legacy writers and MCP recorded account currency", () => {
	it("keeps Web-created accounts preference-based without inventing MCP account identity", async () => {
		const { account, test } = await setup(false);
		expect(
			(await test.run(async (ctx) => await ctx.db.get(account._id)))?.currency
		).toBeUndefined();
	});

	it("preserves explicit MCP account identity without changing Web account projection", async () => {
		const { account, owner, test } = await setup();
		expect(account).not.toHaveProperty("currency");
		expect(
			await test.run(async (ctx) => await ctx.db.get(account._id))
		).toMatchObject({
			currency: "USD",
			currentBalance: 100,
		});
		expect(
			await owner.query(api.accounts.listTransactions, {
				accountId: account._id,
			})
		).toEqual([
			expect.objectContaining({ balanceAfter: 100, currencySnapshot: "USD" }),
		]);
		await owner.mutation(api.accounts.updateBalance, {
			accountId: account._id,
			date: "2026-09-02",
			newBalance: 90,
		});
		expect(
			await test.run(async (ctx) => await ctx.db.get(account._id))
		).toMatchObject({ currency: "USD" });
		expect(
			await owner.query(api.accounts.listTransactions, {
				accountId: account._id,
			})
		).toContainEqual(
			expect.objectContaining({
				amount: -10,
				currencySnapshot: "USD",
				type: "manual_adjustment",
			})
		);
	});

	it.each(["web", "cli"] as const)(
		"%s adjusts in the preference despite a different saved currency",
		async (source) => {
			const { account, owner, test } = await setup();
			await owner.mutation(api.users.updateCurrency, { currency: "EUR" });
			const input = {
				accountId: account._id,
				date: "2026-09-02",
				newBalance: 0.1,
			};
			if (source === "web") {
				await owner.mutation(api.accounts.updateBalance, input);
			} else {
				const reviewed = await owner.mutation(
					api.cli.v1.accounts.previewBalanceAdjustment,
					input
				);
				expect(reviewed).toMatchObject({
					adjustment: -99.9,
					currency: "EUR",
					preferredCurrency: "EUR",
					resultingBalance: 0.1,
				});
				const result = await owner.mutation(api.cli.v1.accounts.adjustBalance, {
					...input,
					expectedPreferredCurrency: reviewed.preferredCurrency,
					expectedRevision: 1,
					idempotencyKey: "currency-adjustment",
				});
				expect(result).toMatchObject({
					account: { currency: "EUR", currentBalance: 0.1 },
					adjustment: -99.9,
					currency: "EUR",
					resultingBalance: 0.1,
				});
			}
			const stored = await test.run(
				async (ctx) => await ctx.db.get(account._id)
			);
			expect(stored).toMatchObject({
				currentBalance: 0.1,
				lastModifiedSource: source,
				revision: 2,
			});
			expect(stored?.currency).toBe("USD");
			const ledger = await owner.query(api.accounts.listTransactions, {
				accountId: account._id,
			});
			expect(
				ledger.find((row) => row.type === "opening_balance")?.currencySnapshot
			).toBe("USD");
			const adjustment = ledger.find((row) => row.type === "manual_adjustment");
			expect(adjustment).toMatchObject({ amount: -99.9, balanceAfter: 0.1 });
			expect(adjustment?.currencySnapshot).toBe("EUR");
		}
	);

	it("uses the preference for both transfer sides and leaves old history unchanged", async () => {
		const { account, owner, test, type } = await setup();
		await owner.mutation(api.users.updateCurrency, { currency: "EUR" });
		const destination = await owner.mutation(api.accounts.create, {
			accountTypeId: type._id,
			date: "2026-09-01",
			name: "Recorded EUR account",
			startingBalance: 20,
		});
		await test.run(
			async (ctx) => await ctx.db.patch(destination._id, { currency: "EUR" })
		);
		await owner.mutation(api.accounts.transfer, {
			amount: 10,
			date: "2026-09-02",
			fromAccountId: account._id,
			toAccountId: destination._id,
		});
		const [from, to] = await test.run(
			async (ctx) =>
				await Promise.all([
					ctx.db.get(account._id),
					ctx.db.get(destination._id),
				])
		);
		expect(from?.currency).toBe("USD");
		expect(from?.currentBalance).toBe(90);
		expect(to).toMatchObject({ currency: "EUR", currentBalance: 30 });
		const ledger = await owner.query(api.accounts.listTransactions, {});
		expect(
			ledger.find((row) => row.type === "transfer_out")?.currencySnapshot
		).toBe("EUR");
		expect(
			ledger.find((row) => row.type === "transfer_in")?.currencySnapshot
		).toBe("EUR");
		expect(
			ledger.find(
				(row) => row.type === "opening_balance" && row.accountId === account._id
			)?.currencySnapshot
		).toBe("USD");
	});

	it("refunds a legacy expense in the preference without changing its starting balance", async () => {
		const { account, owner, test, userId } = await setup();
		const expenseId = await test.run(
			async (ctx) =>
				await ctx.db.insert("expenses", {
					accountId: account._id,
					amount: 10,
					createdAt: 1,
					date: "2026-09-01",
					userId,
				})
		);
		await owner.mutation(api.expenses.remove, { id: expenseId });
		const stored = await test.run(async (ctx) => await ctx.db.get(account._id));
		expect(stored?.currentBalance).toBe(110);
		expect(stored?.currency).toBe("USD");
		const ledger = await owner.query(api.accounts.listTransactions, {
			accountId: account._id,
		});
		expect(
			ledger.find((row) => row.expenseId === expenseId)?.currencySnapshot
		).toBe("USD");
		expect(
			ledger.find((row) => row.type === "opening_balance")?.currencySnapshot
		).toBe("USD");
	});

	it("uses the preference for monetary corrections, not metadata-only edits", async () => {
		const { account, owner, test } = await setup();
		const expense = await owner.mutation(api.expenses.create, {
			accountId: account._id,
			amount: 10,
			date: "2026-09-01",
		});
		expect(expense.currencySnapshot).toBe("USD");
		await owner.mutation(api.users.updateCurrency, { currency: "EUR" });
		const metadata = await owner.mutation(api.expenses.update, {
			id: expense._id,
			spentOn: "New note",
		});
		expect(metadata.currencySnapshot).toBe("USD");
		const correction = await owner.mutation(api.expenses.update, {
			amount: 12,
			id: expense._id,
		});
		expect(correction.amount).toBe(12);
		expect(correction.currencySnapshot).toBe("EUR");
		const stored = await test.run(async (ctx) => await ctx.db.get(account._id));
		expect(stored?.currentBalance).toBe(88);
		expect(stored?.currency).toBe("USD");
	});

	it.each([undefined, "ZZZ", "USD"])(
		"uses USD for new inputs when the saved preference is %s",
		async (currency) => {
			const { owner, test, type, userId } = await setup();
			await test.run(async (ctx) => await ctx.db.patch(userId, { currency }));
			const account = await owner.mutation(api.accounts.create, {
				accountTypeId: type._id,
				date: "2026-09-01",
				name: "Legacy precision",
				startingBalance: 1.23,
			});
			const stored = await test.run(
				async (ctx) => await ctx.db.get(account._id)
			);
			expect(stored?.currentBalance).toBe(1.23);
			expect(stored?.currency).toBeUndefined();
			const ledger = await owner.query(api.accounts.listTransactions, {
				accountId: account._id,
			});
			expect(ledger[0]?.currencySnapshot).toBe("USD");
			const expense = await owner.mutation(api.expenses.create, {
				accountId: null,
				amount: 0.12,
				date: "2026-09-01",
			});
			expect(expense.currencySnapshot).toBe("USD");
		}
	);
});
