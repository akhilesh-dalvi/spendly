// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

const OLD_DAY = "2026-01-05";
const NEW_DAY = "2026-01-10";

const setup = async () => {
	const test = convexTest(schema, modules);
	const client = test.withIdentity({ subject: "expense-ledger" });
	await client.mutation(api.users.create, {
		email: "expense-ledger@example.com",
	});
	const accountType = await client.mutation(api.accountTypes.create, {
		balanceNature: "asset",
		name: "Ledger test cash",
	});
	const createAccount = (name: string) =>
		client.mutation(api.accounts.create, {
			accountTypeId: accountType._id,
			date: "2026-01-01",
			name,
			startingBalance: 1000,
		});
	const wallet = await createAccount("Wallet");
	const savings = await createAccount("Savings");
	const expense = await client.mutation(api.expenses.create, {
		accountId: wallet._id,
		amount: 50,
		date: OLD_DAY,
		spentOn: "Groceries",
	});
	const getBalance = async (accountId: Id<"accounts">) =>
		(await client.query(api.accounts.get, { accountId })).currentBalance;
	/** The expense's entries on an account, in the order they were added. */
	const getEntries = (accountId: Id<"accounts">) =>
		test.run(async (ctx) => {
			const entries = await ctx.db
				.query("account_transactions")
				.withIndex("by_expenseId", (q) => q.eq("expenseId", expense._id))
				.collect();
			return entries
				.filter((entry) => entry.accountId === accountId)
				.map(({ amount, date, note }) => [date, amount, note]);
		});
	return { client, expense, getBalance, getEntries, savings, test, wallet };
};

const ORIGINAL = [OLD_DAY, -50, "Groceries"];

describe("expense ledger changes", () => {
	it("moves the money to the new day when only the date changes", async () => {
		const { client, expense, getBalance, getEntries, wallet } = await setup();
		await client.mutation(api.expenses.update, {
			date: NEW_DAY,
			id: expense._id,
		});
		expect(await getEntries(wallet._id)).toEqual([
			ORIGINAL,
			[OLD_DAY, 50, "Expense date changed"],
			[NEW_DAY, -50, "Groceries"],
		]);
		expect(await getBalance(wallet._id)).toBe(950);

		await client.mutation(api.expenses.update, {
			date: OLD_DAY,
			id: expense._id,
		});
		expect((await getEntries(wallet._id)).slice(3)).toEqual([
			[NEW_DAY, 50, "Expense date changed"],
			[OLD_DAY, -50, "Groceries"],
		]);
		expect(await getBalance(wallet._id)).toBe(950);

		// The day it was on in between holds nothing any more.
		await client.mutation(api.expenses.update, {
			date: "2026-01-20",
			id: expense._id,
		});
		expect((await getEntries(wallet._id)).slice(5)).toEqual([
			[OLD_DAY, 50, "Expense date changed"],
			["2026-01-20", -50, "Groceries"],
		]);
		expect(await getBalance(wallet._id)).toBe(950);
	});

	it("moves the whole amount when the date and amount change together", async () => {
		const { client, expense, getBalance, getEntries, wallet } = await setup();
		await client.mutation(api.expenses.update, {
			amount: 60.1,
			date: NEW_DAY,
			id: expense._id,
		});
		expect(await getEntries(wallet._id)).toEqual([
			ORIGINAL,
			[OLD_DAY, 50, "Expense date changed"],
			[NEW_DAY, -60.1, "Groceries"],
		]);
		expect(await getBalance(wallet._id)).toBe(939.9);
	});

	it("adds only the difference when the amount changes on the same day", async () => {
		const { client, expense, getBalance, getEntries, wallet } = await setup();
		await client.mutation(api.expenses.update, {
			amount: 30,
			id: expense._id,
		});
		await client.mutation(api.expenses.update, {
			amount: 30,
			date: OLD_DAY,
			id: expense._id,
			spentOn: "Market",
		});
		expect(await getEntries(wallet._id)).toEqual([
			ORIGINAL,
			[OLD_DAY, 20, "Groceries"],
		]);
		expect(await getBalance(wallet._id)).toBe(970);
	});

	it("refunds the old account on the old day when the account changes too", async () => {
		const { client, expense, getBalance, getEntries, savings, wallet } =
			await setup();
		await client.mutation(api.expenses.update, {
			accountId: savings._id,
			date: NEW_DAY,
			id: expense._id,
		});
		expect(await getEntries(wallet._id)).toEqual([
			ORIGINAL,
			[OLD_DAY, 50, "Expense moved from account"],
		]);
		expect(await getEntries(savings._id)).toEqual([
			[NEW_DAY, -50, "Groceries"],
		]);
		expect(await getBalance(wallet._id)).toBe(1000);
		expect(await getBalance(savings._id)).toBe(950);
	});

	it.each(["delete", "edit"] as const)(
		"corrects an expense whose date changed before the ledger followed it: %s",
		async (action) => {
			const { client, expense, getBalance, getEntries, test, wallet } =
				await setup();
			await test.run((ctx) => ctx.db.patch(expense._id, { date: NEW_DAY }));
			await client.mutation(api.expenses.update, {
				id: expense._id,
				spentOn: "Market",
			});
			expect(await getEntries(wallet._id)).toEqual([ORIGINAL]);
			if (action === "delete") {
				await client.mutation(api.expenses.remove, { id: expense._id });
				expect(await getEntries(wallet._id)).toEqual([
					ORIGINAL,
					[OLD_DAY, 50, "Expense deleted"],
				]);
				expect(await getBalance(wallet._id)).toBe(1000);
			} else {
				await client.mutation(api.expenses.update, {
					amount: 60,
					id: expense._id,
				});
				expect(await getEntries(wallet._id)).toEqual([
					ORIGINAL,
					[OLD_DAY, 50, "Expense date changed"],
					[NEW_DAY, -60, "Market"],
				]);
				expect(await getBalance(wallet._id)).toBe(940);
			}
		}
	);

	it("changes the balance by the edit alone when the ledger does not match the expense", async () => {
		const { client, expense, getBalance, test, wallet } = await setup();
		await test.run(async (ctx) => {
			const entry = await ctx.db
				.query("account_transactions")
				.withIndex("by_expenseId", (q) => q.eq("expenseId", expense._id))
				.unique();
			if (entry) {
				await ctx.db.delete(entry._id);
			}
		});
		await client.mutation(api.expenses.update, {
			amount: 60,
			date: NEW_DAY,
			id: expense._id,
		});
		expect(await getBalance(wallet._id)).toBe(940);
		await client.mutation(api.expenses.remove, { id: expense._id });
		expect(await getBalance(wallet._id)).toBe(1000);
	});

	it("follows a date change on an archived account", async () => {
		const { client, expense, getBalance, getEntries, wallet } = await setup();
		await client.mutation(api.accounts.archive, {
			accountId: wallet._id,
			isArchived: true,
		});
		await client.mutation(api.expenses.update, {
			date: NEW_DAY,
			id: expense._id,
		});
		expect(await getEntries(wallet._id)).toHaveLength(3);
		expect(await getBalance(wallet._id)).toBe(950);
	});
});
