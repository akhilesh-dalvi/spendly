import { makeFunctionReference } from "convex/server";
import { convexTest } from "convex-test";
import { expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
// biome-ignore lint/performance/noNamespaceImport: Spy on the actual shared commit exports.
import * as expenseOperations from "./domain/expenseOperations";
import schema from "./schema";
import { modules } from "./test.setup";

// Exercise the public wire contract independently of its generated argument type.
const clearCategory = makeFunctionReference<
	"mutation",
	{ id: Id<"expenses">; categoryId: null; date?: string }
>("expenses:update");

const clearNote = makeFunctionReference<
	"mutation",
	{ id: Id<"expenses">; spentOn: null }
>("expenses:update");

const fixture = async () => {
	const test = convexTest(schema, modules);
	const client = test.withIdentity({ subject: "expense-category-regression" });
	await client.mutation(api.users.create, {
		email: "expense-category-regression@example.com",
		name: "Expense category regression",
	});
	const cycle = await client.mutation(api.cycles.create, {
		endDate: "2026-02-01",
		name: "Before boundary",
		startDate: "2026-01-01",
	});
	if (!cycle) {
		throw new Error("Expected expense cycle fixture");
	}
	const category = await client.mutation(api.categories.create, {
		cycleId: cycle._id,
		name: "Groceries",
	});
	if (!category) {
		throw new Error("Expected expense category fixture");
	}
	const expense = await client.mutation(api.expenses.create, {
		accountId: null,
		amount: 25,
		categoryId: category._id,
		date: "2026-01-15",
	});
	return { category, client, expense, test };
};

it.each(["unassigned", "default", "explicit"] as const)(
	"creates an expense through the Web API with %s account semantics",
	async (mode) => {
		const { client, category, expense, test } = await fixture();
		const accountType = await client.mutation(api.accountTypes.create, {
			balanceNature: "asset",
			name: "Creation regression cash",
		});
		const defaultAccount = await client.mutation(api.accounts.create, {
			accountTypeId: accountType._id,
			name: "Default wallet",
			startingBalance: 100,
		});
		const otherAccount = await client.mutation(api.accounts.create, {
			accountTypeId: accountType._id,
			name: "Other wallet",
			startingBalance: 200,
		});
		const tagId = await client.mutation(api.tags.create, { name: "Creation" });
		const userBefore = await client.query(api.users.get, {});
		expect(userBefore.defaultAccountId).toBe(defaultAccount._id);
		const ledgerBefore = await client.query(api.accounts.listTransactions, {});
		const accountInputs = {
			default: {},
			explicit: { accountId: otherAccount._id },
			unassigned: { accountId: null },
		};
		const created = await client.mutation(api.expenses.create, {
			...accountInputs[mode],
			amount: 12.5,
			categoryId: category._id,
			date: "2026-01-15",
			spentOn: "Lunch",
			tagIds: [tagId],
		});
		const saved = await test.run((ctx) => ctx.db.get(created._id));
		expect(saved).toMatchObject({
			amount: 12.5,
			categoryId: category._id,
			createdSource: "web",
			cycleId: category.cycleId,
			date: "2026-01-15",
			spentOn: "Lunch",
			tagIds: [tagId],
			userId: category.userId,
		});
		const ledgerAfter = await client.query(api.accounts.listTransactions, {});
		if (mode === "unassigned") {
			expect(saved).not.toHaveProperty("accountId");
			expect(ledgerAfter).toEqual(ledgerBefore);
		} else {
			expect(saved?.accountId).toBe(
				mode === "default" ? defaultAccount._id : otherAccount._id
			);
			expect(ledgerAfter).toHaveLength(ledgerBefore.length + 1);
			expect(ledgerAfter).toEqual(
				expect.arrayContaining([
					expect.objectContaining({ amount: -12.5, expenseId: created._id }),
				])
			);
		}
		expect(
			(await client.query(api.accounts.get, { accountId: defaultAccount._id }))
				.currentBalance
		).toBe(mode === "default" ? 87.5 : 100);
		expect(
			(await client.query(api.accounts.get, { accountId: otherAccount._id }))
				.currentBalance
		).toBe(mode === "explicit" ? 187.5 : 200);
		expect(await client.query(api.users.get, {})).toEqual(userBefore);
		expect(
			await client.query(api.expenses.list, { cycleId: category.cycleId })
		).toHaveLength(2);
		expect(await test.run((ctx) => ctx.db.get(expense._id))).toMatchObject({
			amount: 25,
		});
	}
);

it("preserves an omitted category and clears an explicitly null category through the Web API", async () => {
	const { client, category, expense } = await fixture();
	await client.mutation(api.expenses.update, { amount: 30, id: expense._id });
	expect(
		await client.query(api.expenses.get, { expenseId: expense._id })
	).toMatchObject({ amount: 30, categoryId: category._id, revision: 2 });
	await client.mutation(clearCategory, { categoryId: null, id: expense._id });
	const cleared = await client.query(api.expenses.get, {
		expenseId: expense._id,
	});
	expect(cleared.categoryId).toBeUndefined();
	expect(cleared).toMatchObject({
		amount: 30,
		categoryName: null,
		revision: 3,
	});
	expect(await client.query(api.accounts.listTransactions, {})).toEqual([]);
});

it.each([false, true])(
	"clears a note without changing amounts, assignments, balances, or ledger history (withoutCycle=%s)",
	async (withoutCycle) => {
		const { client, expense, test } = await fixture();
		if (withoutCycle) {
			await client.mutation(api.expenses.update, {
				categoryId: null,
				date: "2026-03-15",
				id: expense._id,
			});
		}
		const accountType = await client.mutation(api.accountTypes.create, {
			balanceNature: "asset",
			name: "Note regression cash",
		});
		const account = await client.mutation(api.accounts.create, {
			accountTypeId: accountType._id,
			name: "Wallet",
			startingBalance: 100,
		});
		const tagId = await client.mutation(api.tags.create, { name: "Work" });
		await client.mutation(api.expenses.update, {
			accountId: account._id,
			id: expense._id,
			spentOn: "Lunch",
			tagIds: [tagId],
		});
		const before = await client.query(api.expenses.get, {
			expenseId: expense._id,
		});
		const balance = await client.query(api.accounts.get, {
			accountId: account._id,
		});
		const ledger = await client.query(api.accounts.listTransactions, {});

		await client.mutation(api.expenses.update, { id: expense._id });
		expect(await test.run((ctx) => ctx.db.get(expense._id))).toMatchObject({
			normalizedSpentOn: "lunch",
			spentOn: "Lunch",
		});
		// Match the complete payload sent by the Web editor, not just a note patch.
		await client.mutation(api.expenses.update, {
			accountId: before.accountId ?? null,
			amount: before.amount,
			categoryId: before.categoryId ?? null,
			date: before.date,
			id: expense._id,
			spentOn: null,
			tagIds: before.tagIds ?? [],
		});
		const cleared = await client.query(api.expenses.get, {
			expenseId: expense._id,
		});
		expect(cleared.spentOn).toBeUndefined();
		expect(await test.run((ctx) => ctx.db.get(expense._id))).not.toHaveProperty(
			"normalizedSpentOn"
		);
		expect(cleared).toMatchObject({
			accountId: before.accountId,
			amount: before.amount,
			date: before.date,
			revision: (before.revision ?? 1) + 2,
			tagIds: before.tagIds,
		});
		expect(cleared.categoryId).toBe(before.categoryId);
		expect(cleared.cycleId).toBe(before.cycleId);
		expect(
			await client.query(api.accounts.get, { accountId: account._id })
		).toEqual(balance);
		expect(await client.query(api.accounts.listTransactions, {})).toEqual(
			ledger
		);
		expect(await test.run((ctx) => ctx.db.get(expense._id))).not.toHaveProperty(
			"spentOn"
		);
		await client.mutation(clearNote, { id: expense._id, spentOn: null });
		expect(await client.query(api.accounts.listTransactions, {})).toEqual(
			ledger
		);
	}
);

it("preserves an omitted legacy note exactly and normalizes replacement text", async () => {
	const { client, expense, test } = await fixture();
	await test.run((ctx) =>
		ctx.db.patch(expense._id, { spentOn: " Legacy note " })
	);
	await client.mutation(api.expenses.update, { id: expense._id });
	expect(
		(await client.query(api.expenses.get, { expenseId: expense._id })).spentOn
	).toBe(" Legacy note ");
	await client.mutation(api.expenses.update, {
		id: expense._id,
		spentOn: " New note ",
	});
	expect(await test.run((ctx) => ctx.db.get(expense._id))).toMatchObject({
		normalizedSpentOn: "new note",
		spentOn: "New note",
	});
});

it.each([false, true])(
	"requires authentication and ownership to clear a note (withoutCycle=%s)",
	async (withoutCycle) => {
		const { client, expense, test } = await fixture();
		if (withoutCycle) {
			await client.mutation(api.expenses.update, {
				categoryId: null,
				date: "2026-03-15",
				id: expense._id,
			});
		}
		await client.mutation(api.expenses.update, {
			id: expense._id,
			spentOn: "Saved note",
		});
		const before = await client.query(api.expenses.get, {
			expenseId: expense._id,
		});
		await expect(
			test.mutation(clearNote, { id: expense._id, spentOn: null })
		).rejects.toThrow("UNAUTHENTICATED");
		const other = test.withIdentity({ subject: "other-note-owner" });
		await other.mutation(api.users.create, {
			email: "other-note-owner@example.com",
		});
		await expect(
			other.mutation(clearNote, { id: expense._id, spentOn: null })
		).rejects.toThrow("EXPENSE_NOT_FOUND");
		expect(
			await client.query(api.expenses.get, { expenseId: expense._id })
		).toEqual(before);
	}
);

it.each(["", " \t "])(
	"rejects ambiguous blank API notes (%j) without changing saved data",
	async (spentOn) => {
		const { client, expense, test } = await fixture();
		await client.mutation(api.expenses.update, {
			id: expense._id,
			spentOn: "Saved note",
		});
		const before = await test.run((ctx) => ctx.db.get(expense._id));
		await expect(
			client.mutation(api.expenses.update, { id: expense._id, spentOn })
		).rejects.toThrow("EMPTY_TEXT_REQUIRES_EXPLICIT_CLEAR");
		expect(await test.run((ctx) => ctx.db.get(expense._id))).toEqual(before);
	}
);

it("requires explicit category removal when moving outside all cycles and can later return uncategorized", async () => {
	const { client, expense } = await fixture();
	const accountType = await client.mutation(api.accountTypes.create, {
		balanceNature: "asset",
		name: "Cycle edit regression cash",
	});
	const account = await client.mutation(api.accounts.create, {
		accountTypeId: accountType._id,
		name: "Cycle edit wallet",
		startingBalance: 100,
	});
	const tagId = await client.mutation(api.tags.create, {
		name: "Cycle edit work",
	});
	await client.mutation(api.expenses.update, {
		accountId: account._id,
		id: expense._id,
		spentOn: "Saved note",
		tagIds: [tagId],
	});
	const balance = await client.query(api.accounts.get, {
		accountId: account._id,
	});
	const ledger = await client.query(api.accounts.listTransactions, {});
	const before = await client.query(api.expenses.get, {
		expenseId: expense._id,
	});
	await expect(
		client.mutation(api.expenses.update, {
			date: "2026-02-01",
			id: expense._id,
		})
	).rejects.toThrow("CATEGORY_CYCLE_MISMATCH");
	expect(
		await client.query(api.expenses.get, { expenseId: expense._id })
	).toEqual(before);
	await client.mutation(api.expenses.update, {
		categoryId: null,
		date: "2026-02-01",
		id: expense._id,
	});
	const outside = await client.query(api.expenses.get, {
		expenseId: expense._id,
	});
	expect(outside).toMatchObject({ amount: 25, date: "2026-02-01" });
	expect(outside.categoryId).toBeUndefined();
	expect(outside.cycleId).toBeUndefined();
	await client.mutation(api.expenses.update, {
		date: before.date,
		id: expense._id,
	});
	const restored = await client.query(api.expenses.get, {
		expenseId: expense._id,
	});
	expect(restored.cycleId).toBe(before.cycleId);
	expect(restored.categoryId).toBeUndefined();
	expect(restored).toMatchObject({
		accountId: account._id,
		amount: before.amount,
		spentOn: before.spentOn,
		tagIds: [tagId],
	});
	expect(
		(await client.query(api.accounts.get, { accountId: account._id }))
			.currentBalance
	).toBe(balance.currentBalance);
	// Each date change takes the money off one day and puts it on the other.
	const after = await client.query(api.accounts.listTransactions, {});
	expect(after).toHaveLength(ledger.length + 4);
	expect(after).toEqual(expect.arrayContaining(ledger));
	expect(
		after
			.filter((entry) => entry.date === "2026-02-01")
			.map((entry) => entry.amount)
	).toEqual([25, -25]);
});

it("moves an expense across an exclusive cycle boundary while clearing its old category", async () => {
	const { client, expense } = await fixture();
	const next = await client.mutation(api.cycles.create, {
		endDate: "2026-03-01",
		name: "After boundary",
		startDate: "2026-02-01",
	});
	if (!next) {
		throw new Error("Expected next cycle fixture");
	}
	await client.mutation(clearCategory, {
		categoryId: null,
		date: "2026-02-01",
		id: expense._id,
	});
	const moved = await client.query(api.expenses.get, {
		expenseId: expense._id,
	});
	expect(moved).toMatchObject({
		amount: 25,
		cycleId: next._id,
		date: "2026-02-01",
		revision: 2,
	});
	expect(moved.categoryId).toBeUndefined();
	expect(await client.query(api.accounts.listTransactions, {})).toEqual([]);
});

const inlineFixture = async () => {
	const { client, expense, test } = await fixture();
	const accountType = await client.mutation(api.accountTypes.create, {
		balanceNature: "asset",
		name: "Wallet type",
	});
	const account = await client.mutation(api.accounts.create, {
		accountTypeId: accountType._id,
		name: "Wallet",
		startingBalance: 100,
	});
	const existingTag = await client.mutation(api.tags.create, { name: "Work" });
	const snapshot = async () =>
		await test.run(async ({ db }) => ({
			account: await db.get(account._id),
			expenses: await db.query("expenses").collect(),
			ledger: await db.query("account_transactions").collect(),
			tags: await db.query("tags").collect(),
		}));
	return { account, client, existingTag, expense, snapshot, test };
};

it("creates and edits an expense with new tags ordered after existing IDs", async () => {
	const { account, client, existingTag, snapshot, test } =
		await inlineFixture();
	const other = test.withIdentity({ subject: "foreign-tag-owner" });
	await other.mutation(api.users.create, { email: "other@example.test" });
	const foreignTag = await other.mutation(api.tags.create, {
		name: " pRoJeCt ",
	});
	const created = await client.mutation(api.expenses.create, {
		accountId: account._id,
		amount: 14,
		date: "2026-01-15",
		newTagNames: ["  Project  "],
		tagIds: [existingTag],
	});
	const project = created.tagIds?.[1];
	expect(project).toBeDefined();
	expect(project).not.toBe(foreignTag);
	expect(created.tagIds).toEqual([existingTag, project]);
	const { ledger } = await snapshot();
	const updated = await client.mutation(api.expenses.update, {
		id: created._id,
		newTagNames: ["Offsite"],
	});
	expect(updated.tagIds?.slice(0, 2)).toEqual([existingTag, project]);
	expect(updated.tagIds).toHaveLength(3);
	const replaced = await client.mutation(api.expenses.update, {
		id: created._id,
		newTagNames: ["Client"],
		tagIds: [existingTag],
	});
	expect(replaced.tagIds).toHaveLength(2);
	expect(
		await client.query(api.expenses.get, { expenseId: created._id })
	).toMatchObject({ tagNames: ["Work", "Client"] });
	expect((await snapshot()).ledger).toEqual(ledger);
	expect((await snapshot()).account?.currentBalance).toBe(86);
});

it.each(["create", "edit"] as const)(
	"rolls back inline tags and all expense effects on invalid %s attempts",
	async (mode) => {
		const { account, client, expense, snapshot } = await inlineFixture();
		const save = async (newTagNames: string[]) =>
			mode === "create"
				? await client.mutation(api.expenses.create, {
						accountId: account._id,
						amount: 40,
						date: "2026-01-15",
						newTagNames,
					})
				: await client.mutation(api.expenses.update, {
						accountId: account._id,
						amount: 40,
						id: expense._id,
						newTagNames,
					});
		const before = await snapshot();
		await expect(save(["Project", " wOrK "])).rejects.toThrow(
			"TAG_NAME_CONFLICT"
		);
		await expect(save(["Project", "pROject"])).rejects.toThrow(
			"TAG_NAME_CONFLICT"
		);
		await expect(save(["Project", "\u0007bad"])).rejects.toThrow(
			"INVALID_TAG_NAME"
		);
		await expect(save(["a".repeat(101)])).rejects.toThrow("INVALID_TAG_NAME");
		await expect(
			save(Array.from({ length: 21 }, (_, i) => `Tag ${i}`))
		).rejects.toThrow("INVALID_TAG_NAME");
		expect(await snapshot()).toEqual(before);

		const create = expenseOperations.commitExpenseCreate;
		const update = expenseOperations.commitExpenseUpdate;
		const lateFailure =
			mode === "create"
				? vi
						.spyOn(expenseOperations, "commitExpenseCreate")
						.mockImplementationOnce(async (...args) => {
							await create(...args);
							throw new Error("Synthetic late expense failure");
						})
				: vi
						.spyOn(expenseOperations, "commitExpenseUpdate")
						.mockImplementationOnce(async (...args) => {
							await update(...args);
							throw new Error("Synthetic late expense failure");
						});
		try {
			await expect(save(["Project"])).rejects.toThrow(
				"Synthetic late expense failure"
			);
		} finally {
			lateFailure.mockRestore();
		}
		expect(await snapshot()).toEqual(before);
	}
);
