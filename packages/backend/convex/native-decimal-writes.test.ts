import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";

const date = "2026-04-12";
const nextCycle = { name: "May", startDate: "2026-05-01" };
const values = [
	{ amount: 12.5, currency: "JPY" },
	{ amount: 12.345, currency: "USD" },
] as const;
const cli = api.cli.v1;

const fixture = async (currency: "USD" | "JPY") => {
	const test = convexTest(schema, modules);
	const owner = test.withIdentity({ subject: "decimal-owner" });
	const userId = await owner.mutation(api.users.create, {
		email: "decimal@example.test",
	});
	await owner.mutation(api.users.updateCurrency, { currency });
	const [type] = await owner.query(api.accountTypes.list, {});
	const cycle = await owner.mutation(api.cycles.create, {
		endDate: "2026-05-01",
		name: "April",
		startDate: "2026-04-01",
	});
	await test.run(({ db }) =>
		db.patch(userId, { onboardingCycleId: cycle._id })
	);
	const accountsInput = { accountTypeId: type._id, date };
	const savings = await owner.mutation(api.accounts.create, {
		...accountsInput,
		name: "Savings",
		startingBalance: 0,
	});
	return {
		accountsInput,
		cycleId: cycle._id,
		owner,
		savingsId: savings._id,
		test,
	};
};

it.each(values)(
	"accepts native Web amounts $amount in $currency",
	async ({ amount, currency }) => {
		const { accountsInput, owner, savingsId } = await fixture(currency);
		const cash = await owner.mutation(api.accounts.create, {
			...accountsInput,
			name: "Cash",
			startingBalance: amount,
		});
		expect(cash.currentBalance).toBe(amount);
		await owner.mutation(api.accounts.updateBalance, {
			accountId: cash._id,
			date,
			newBalance: 100,
		});
		expect(
			await owner.mutation(api.accounts.updateBalance, {
				accountId: cash._id,
				date,
				newBalance: amount,
			})
		).toMatchObject({ currentBalance: amount });
		expect(
			await owner.mutation(api.accounts.transfer, {
				amount,
				date,
				fromAccountId: cash._id,
				toAccountId: savingsId,
			})
		).toMatchObject({
			toAccount: { currentBalance: amount },
			transfer: { amount },
		});
		const expense = await owner.mutation(api.expenses.create, {
			accountId: savingsId,
			amount,
			date,
		});
		expect(expense.amount).toBe(amount);
		await owner.mutation(api.expenses.update, { amount: 1, id: expense._id });
		expect(
			await owner.mutation(api.expenses.update, { amount, id: expense._id })
		).toMatchObject({ amount });
	}
);

it.each(values)(
	"accepts native CLI amounts $amount in $currency",
	async ({ amount, currency }) => {
		const { accountsInput, owner, savingsId } = await fixture(currency);
		const cash = await owner.mutation(cli.accounts.create, {
			...accountsInput,
			idempotencyKey: "decimal-create",
			name: "Cash",
			startingBalance: amount,
		});
		expect(cash.currentBalance).toBe(amount);
		const transfer = await owner.mutation(cli.accounts.transfer, {
			amount,
			date,
			expectedFromRevision: cash.revision,
			expectedToRevision: 1,
			fromAccountId: cash.id,
			idempotencyKey: "transfer",
			toAccountId: savingsId,
		});
		expect(transfer.toAccount.currentBalance).toBe(amount);
		expect(
			await owner.mutation(cli.accounts.adjustBalance, {
				accountId: cash.id,
				date,
				expectedRevision: transfer.fromAccount.revision,
				idempotencyKey: "decimal-adjust",
				newBalance: amount,
			})
		).toMatchObject({ resultingBalance: amount });
		const expense = await owner.mutation(cli.expenses.create, {
			accountId: savingsId,
			amount,
			date,
			idempotencyKey: "decimal-expense",
		});
		expect(expense.amount).toBe(amount);
		const edited = await owner.mutation(cli.expenses.update, {
			amount: 1,
			expectedRevision: expense.revision,
			expenseId: expense.id,
			idempotencyKey: "decimal-edit",
		});
		expect(
			await owner.mutation(cli.expenses.update, {
				amount,
				expectedRevision: edited.revision,
				expenseId: expense.id,
				idempotencyKey: "edit-again",
			})
		).toMatchObject({ amount });
	}
);

it.each(values)(
	"keeps $amount $currency on Web category create, edit and onboarding",
	async ({ amount, currency }) => {
		const { cycleId, owner } = await fixture(currency);
		const category = await owner.mutation(api.categories.create, {
			cycleId,
			name: "Food",
			plannedAmount: amount,
		});
		if (!category) {
			throw new Error("Missing test category");
		}
		expect(category.plannedAmount).toBe(amount);
		await owner.mutation(api.categories.update, {
			id: category._id,
			plannedAmount: 1,
		});
		expect(
			await owner.mutation(api.categories.update, {
				id: category._id,
				plannedAmount: amount,
			})
		).toMatchObject({ plannedAmount: amount });
		await owner.mutation(api.categories.saveOnboardingCategories, {
			categories: [
				{ categoryId: category._id, name: "Food", plannedAmount: amount },
				{ name: "Travel", plannedAmount: amount },
			],
			cycleId,
		});
		const saved = await owner.query(api.categories.list, { cycleId });
		expect(saved.map((row) => row.plannedAmount)).toEqual([amount, amount]);
	}
);

it.each(values)(
	"accepts $amount $currency as an override in a Web or CLI cycle copy",
	async ({ amount, currency }) => {
		const { cycleId, owner } = await fixture(currency);
		const category = await owner.mutation(api.categories.create, {
			cycleId,
			name: "Food",
			plannedAmount: 1,
		});
		if (!category) {
			throw new Error("Missing test category");
		}
		const source = {
			categoryPlannedOverrides: [{ id: category._id, plannedAmount: amount }],
			copyFromCycleId: cycleId,
		};
		const webCopy = await owner.mutation(api.cycles.create, {
			...nextCycle,
			...source,
			endDate: "2026-06-01",
		});
		expect(
			await owner.query(api.categories.list, { cycleId: webCopy._id })
		).toMatchObject([{ plannedAmount: amount }]);
		const input = {
			...source,
			endDateExclusive: "2026-07-01",
			name: "June",
			startDate: "2026-06-01",
		};
		const preview = await owner.query(cli.cycles.previewCreate, input);
		const cliCopy = await owner.mutation(cli.cycles.create, {
			...input,
			expectedCopySnapshot: preview.copySnapshot,
			idempotencyKey: "cycle-copy",
		});
		expect(cliCopy.copiedCategories).toMatchObject([{ plannedAmount: amount }]);
	}
);

it.each([
	{ amount: 12.5, currency: "JPY" },
	{ amount: 12.34, currency: "USD" },
] as const)(
	"keeps the existing CLI category budget contract for $amount in $currency",
	async ({ amount, currency }) => {
		const { cycleId, owner } = await fixture(currency);
		const input = { cycleId, name: "Food", plannedAmount: amount };
		const preview = await owner.query(
			cli.resources.previewCategoryCreate,
			input
		);
		expect(preview.plannedAmount).toBe(amount);
		const category = await owner.mutation(cli.resources.createCategory, {
			...input,
			idempotencyKey: "category",
		});
		const edit = { categoryId: category.id, plannedAmount: amount + 1 };
		const reviewed = await owner.query(cli.resources.previewCategoryEdit, edit);
		expect(
			await owner.mutation(cli.resources.editCategory, {
				...edit,
				expectedEditSnapshot: reviewed.editSnapshot,
				idempotencyKey: "edit-category",
			})
		).toMatchObject({ plannedAmount: amount + 1 });
		// The published category API already rejected sub-cent inputs in all currencies.
		await expect(
			owner.query(cli.resources.previewCategoryCreate, {
				...input,
				plannedAmount: 12.345,
			})
		).rejects.toMatchObject({ data: { code: "INVALID_INPUT" } });
	}
);

it("adjusts a stored float tail to the exact target", async () => {
	const { accountsInput, owner } = await fixture("JPY");
	const account = await owner.mutation(api.accounts.create, {
		...accountsInput,
		name: "Cash",
		startingBalance: 0.1 + 0.2,
	});
	const adjusted = await owner.mutation(api.accounts.updateBalance, {
		accountId: account._id,
		date,
		newBalance: 0.3,
	});
	expect(adjusted.currentBalance).toBe(0.3);
});

it("keeps native Web expense creation available when a large balance cannot store cents exactly", async () => {
	const { accountsInput, owner } = await fixture("USD");
	const cash = await owner.mutation(api.accounts.create, {
		...accountsInput,
		name: "Cash",
		startingBalance: 90_000_000_000_000,
	});

	const expense = await owner.mutation(api.expenses.create, {
		accountId: cash._id,
		amount: 0.01,
		date,
	});

	expect(expense.amount).toBe(0.01);
	const account = await owner.query(api.accounts.get, { accountId: cash._id });
	expect(account.currentBalance).toBe(89_999_999_999_999.98);
	const ledger = await owner.query(api.accounts.listTransactions, {
		accountId: cash._id,
	});
	expect(ledger).toContainEqual(
		expect.objectContaining({
			amount: -0.01,
			balanceAfter: 89_999_999_999_999.98,
			type: "expense",
		})
	);
});

it("keeps native adjustment, balance changes and expense refunds available for large legacy amounts", async () => {
	const { accountsInput, owner } = await fixture("USD");
	const legacy = 2 ** 54;
	const cash = await owner.mutation(api.accounts.create, {
		...accountsInput,
		name: "Legacy",
		startingBalance: legacy,
	});
	const expense = await owner.mutation(api.expenses.create, {
		accountId: cash._id,
		amount: legacy,
		date,
	});
	expect(expense.amount).toBe(legacy);
	await owner.mutation(api.expenses.remove, { id: expense._id });
	const adjusted = await owner.mutation(api.accounts.updateBalance, {
		accountId: cash._id,
		date,
		newBalance: 12.345,
	});
	expect(adjusted.currentBalance).toBe(12.345);
	const ledger = await owner.query(api.accounts.listTransactions, {
		accountId: cash._id,
	});
	expect(ledger).toEqual(
		expect.arrayContaining([
			expect.objectContaining({
				amount: legacy,
				balanceAfter: legacy,
				type: "expense",
			}),
		])
	);
});
