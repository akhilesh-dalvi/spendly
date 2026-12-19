import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";

async function fixture() {
	const db = convexTest(schema, modules);
	const owner = db.withIdentity({ subject: "expense-create-review" });
	await owner.mutation(api.users.create, { email: "review@example.com" });
	const cycle = await owner.mutation(api.cycles.create, {
		endDate: "2026-02-01",
		name: "January",
		startDate: "2026-01-01",
	});
	if (!cycle) {
		throw new Error("Expected a cycle");
	}
	const category = await owner.mutation(api.categories.create, {
		cycleId: cycle._id,
		name: "Food",
		plannedAmount: 100,
	});
	if (!category) {
		throw new Error("Expected a category");
	}
	const type = await owner.mutation(api.accountTypes.create, {
		balanceNature: "asset",
		name: "Review wallet type",
	});
	const account = await owner.mutation(api.accounts.create, {
		accountTypeId: type._id,
		currency: "EUR",
		name: "Wallet",
		startingBalance: 200,
	});
	const tag = await owner.mutation(api.tags.create, { name: "Work" });
	await Promise.all(
		["2026-01-02", "2026-01-03", "2026-01-04"].map((date) =>
			owner.mutation(api.expenses.create, {
				accountId: null,
				amount: 20,
				categoryId: category._id,
				date,
				spentOn: "Lunch",
			})
		)
	);
	const draft = {
		accountId: account._id,
		amount: 50,
		date: "2026-01-05",
		spentOn: "  Lunch  ",
		tagIds: [tag, tag],
	};
	const snapshot = async (input = draft) => {
		const preview = await owner.query(api.expenses.previewCreate, input);
		if (!preview) {
			throw new Error("Expected a review");
		}
		return preview;
	};
	return { account, category, cycle, db, draft, owner, snapshot, tag };
}

it("projects an inferred category and owned account without writing, then commits each effect once even on replay", async () => {
	const { account, draft, owner, snapshot, tag } = await fixture();
	const before = await owner.query(api.accounts.listTransactions, {});
	const preview = await snapshot();
	expect(preview).toMatchObject({
		account: { balanceAfter: 150, balanceBefore: 200, name: "Wallet" },
		amount: 50,
		category: {
			name: "Food",
			plannedAmount: 100,
			spentAfter: 110,
			spentBefore: 60,
		},
		categorySource: "history",
		currency: "EUR",
		cycleName: "January",
		preferredCurrency: "USD",
		spentOn: "Lunch",
		tagNames: ["Work"],
	});
	expect(await owner.query(api.expenses.list, {})).toHaveLength(3);
	expect(await owner.query(api.accounts.listTransactions, {})).toEqual(before);
	const args = {
		...draft,
		review: { requestId: "review-one", snapshot: preview.snapshot },
	};
	const [created, replayed] = await Promise.all([
		owner.mutation(api.expenses.create, args),
		owner.mutation(api.expenses.create, args),
	]);
	expect(replayed._id).toBe(created._id);
	expect(created.tagIds).toEqual([tag]);
	expect(
		(await owner.query(api.accounts.get, { accountId: account._id }))
			.currentBalance
	).toBe(150);
	expect(await owner.query(api.accounts.listTransactions, {})).toHaveLength(
		before.length + 1
	);
	expect(await owner.query(api.expenses.list, {})).toHaveLength(4);
});

it.each([
	"balance",
	"preference",
	"category spending",
	"plan",
	"inference",
	"cycle",
	"draft",
] as const)(
	"rejects a stale review after a change to %s without applying an expense or debit",
	async (change) => {
		const { account, category, cycle, db, draft, owner, snapshot } =
			await fixture();
		const preview = await snapshot();
		if (change === "category spending") {
			await owner.mutation(api.expenses.create, {
				accountId: null,
				amount: 1,
				categoryId: category._id,
				date: draft.date,
			});
		} else {
			await db.run(async (ctx) => {
				switch (change) {
					case "balance":
						await ctx.db.patch(account._id, { currentBalance: 199 });
						break;
					case "preference":
						await ctx.db.patch(account.userId, { currency: "INR" });
						break;
					case "plan":
						await ctx.db.patch(category._id, { plannedAmount: 125 });
						break;
					case "inference":
						await ctx.db.patch(category._id, { isHidden: true });
						break;
					case "cycle":
						await ctx.db.patch(cycle._id, { name: "Renamed cycle" });
						break;
					default:
						break;
				}
			});
		}
		const expenses = await owner.query(api.expenses.list, {});
		const transactions = await owner.query(api.accounts.listTransactions, {});
		await expect(
			owner.mutation(api.expenses.create, {
				...draft,
				amount: change === "draft" ? draft.amount + 1 : draft.amount,
				review: { requestId: "review-stale", snapshot: preview.snapshot },
			})
		).rejects.toThrow("EXPENSE_REVIEW_CHANGED");
		expect(await owner.query(api.expenses.list, {})).toEqual(expenses);
		expect(await owner.query(api.accounts.listTransactions, {})).toEqual(
			transactions
		);
	}
);

it("keeps Unassigned and no cycle independent of saved default accounts and protects other users' data", async () => {
	const { db, draft, owner } = await fixture();
	const input = { ...draft, accountId: null, date: "2026-02-01" };
	const preview = await owner.query(api.expenses.previewCreate, input);
	expect(preview).toMatchObject({
		account: null,
		category: null,
		currency: "USD",
	});
	expect(preview?.cycleName).toBeUndefined();
	expect(preview?.snapshot).toBeDefined();
	const transactions = await owner.query(api.accounts.listTransactions, {});
	await owner.mutation(api.expenses.create, {
		...input,
		review: {
			requestId: "review-unassigned",
			snapshot: preview?.snapshot ?? "",
		},
	});
	expect(await owner.query(api.accounts.listTransactions, {})).toEqual(
		transactions
	);
	const other = db.withIdentity({ subject: "other-reviewer" });
	await other.mutation(api.users.create, { email: "other@example.com" });
	expect(await other.query(api.expenses.previewCreate, draft)).toBeNull();
	expect(await db.query(api.expenses.previewCreate, draft)).toBeNull();
});
