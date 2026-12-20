// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.
import { ConvexError, type Infer, v } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { normalizeCurrencyCode } from "../../domain/accountOperations";
import {
	validateAccountOwnership,
	validateCycleOwnership,
} from "../../helpers";
import { supportedCurrencyValidator } from "../../onboardingValidators";

const MAX_EXPENSES = 5000;
const MAX_CATEGORIES = 1000;
const ACCOUNT_LOOKUP_BATCH = 64;
const amounts = { planned: v.union(v.number(), v.null()), spent: v.number() };
const cell = v.object({
	...amounts,
	categories: v.array(
		v.object({ hidden: v.boolean(), id: v.id("categories") })
	),
});
const row = v.object({
	cells: v.array(v.union(cell, v.null())),
	kind: v.union(v.literal("category"), v.literal("uncategorized")),
	name: v.string(),
});
export const cycleComparisonValidator = v.object({
	cycles: v.array(
		v.object({
			...amounts,
			endDateExclusive: v.string(),
			id: v.id("expense_cycles"),
			name: v.string(),
			startDate: v.string(),
		})
	),
	rows: v.array(row),
});

type Cell = Infer<typeof cell>;
interface CycleData {
	categories: Doc<"categories">[];
	expenses: Doc<"expenses">[];
}

// Compensate for floating-point accumulation without rounding saved amounts.
class Sum {
	private amount = 0;
	private error = 0;

	add(value: number): void {
		const adjusted = value - this.error;
		const next = this.amount + adjusted;
		if (!Number.isFinite(next)) {
			throw new ConvexError("CYCLE_COMPARE_OUT_OF_RANGE");
		}
		this.error = next - this.amount - adjusted;
		this.amount = next;
	}

	value(): number {
		return this.amount;
	}
}

const readCycleData = async (
	ctx: QueryCtx,
	cycles: Doc<"expense_cycles">[]
) => {
	const data: CycleData[] = [];
	let expensesLeft = MAX_EXPENSES;
	let categoriesLeft = MAX_CATEGORIES;
	for (const cycle of cycles) {
		// biome-ignore lint/performance/noAwaitInLoops: Each read uses the remaining shared report budget.
		const [expenses, categories] = await Promise.all([
			ctx.db
				.query("expenses")
				.withIndex("by_cycleId", (q) => q.eq("cycleId", cycle._id))
				.take(expensesLeft + 1),
			ctx.db
				.query("categories")
				.withIndex("by_cycleId", (q) => q.eq("cycleId", cycle._id))
				.take(categoriesLeft + 1),
		]);
		if (expenses.length > expensesLeft || categories.length > categoriesLeft) {
			throw new ConvexError("CYCLE_COMPARE_LIMIT");
		}
		expensesLeft -= expenses.length;
		categoriesLeft -= categories.length;
		if (
			expenses.some((expense) => expense.userId !== cycle.userId) ||
			categories.some((category) => category.userId !== cycle.userId)
		) {
			throw new ConvexError("NOT_FOUND");
		}
		data.push({ categories, expenses });
	}
	return data;
};

const checkAccountCurrencies = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	data: CycleData[],
	assumedCurrency: string
) => {
	const accountIds = new Set<Id<"accounts">>();
	for (const { expenses } of data) {
		for (const { accountId } of expenses) {
			if (accountId) {
				accountIds.add(accountId);
			}
		}
	}
	const ids = [...accountIds];
	for (let offset = 0; offset < ids.length; offset += ACCOUNT_LOOKUP_BATCH) {
		// biome-ignore lint/performance/noAwaitInLoops: Leave at most one bounded batch of lookups in flight.
		await Promise.all(
			ids.slice(offset, offset + ACCOUNT_LOOKUP_BATCH).map(async (id) => {
				const account = await validateAccountOwnership(ctx, id, userId);
				// Inherited currency is a display preference, not historical evidence.
				const knownCurrency = normalizeCurrencyCode(account.currency);
				if (knownCurrency && knownCurrency !== assumedCurrency) {
					throw new ConvexError("CYCLE_COMPARE_CURRENCY_MISMATCH");
				}
			})
		);
	}
};

const summarizeCycle = ({ categories, expenses }: CycleData) => {
	const byId = new Map(categories.map((category) => [category._id, new Sum()]));
	const totalSpent = new Sum();
	const uncategorized = new Sum();
	let hasUncategorized = false;
	for (const expense of expenses) {
		totalSpent.add(expense.amount);
		if (expense.categoryId) {
			const sum = byId.get(expense.categoryId);
			if (!sum) {
				throw new ConvexError("CYCLE_COMPARE_CATEGORY_MISMATCH");
			}
			sum.add(expense.amount);
		} else {
			hasUncategorized = true;
			uncategorized.add(expense.amount);
		}
	}
	const byName = new Map<
		string,
		{ members: Cell["categories"]; planned: Sum | null; spent: Sum }
	>();
	let totalPlanned: Sum | null = null;
	for (const category of categories) {
		let group = byName.get(category.name);
		if (!group) {
			group = { members: [], planned: null, spent: new Sum() };
			byName.set(category.name, group);
		}
		group.members.push({
			hidden: category.isHidden ?? false,
			id: category._id,
		});
		group.spent.add(byId.get(category._id)?.value() ?? 0);
		if (category.plannedAmount !== undefined) {
			group.planned ??= new Sum();
			group.planned.add(category.plannedAmount);
			totalPlanned ??= new Sum();
			totalPlanned.add(category.plannedAmount);
		}
	}
	const cells = new Map<string, Cell>();
	for (const [name, group] of byName) {
		cells.set(name, {
			categories: group.members,
			planned: group.planned?.value() ?? null,
			spent: group.spent.value(),
		});
	}
	return {
		cells,
		hasUncategorized,
		planned: totalPlanned?.value() ?? null,
		spent: totalSpent.value(),
		uncategorized: uncategorized.value(),
	};
};

export const compareCycles = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	{ currency, cycleIds }: { currency: string; cycleIds: string[] }
) => {
	if (
		cycleIds.length < 2 ||
		cycleIds.length > 5 ||
		new Set(cycleIds).size !== cycleIds.length
	) {
		throw new ConvexError("CYCLE_COMPARE_SELECTION");
	}
	if (
		!supportedCurrencyValidator.members.some(
			(candidate) => candidate.value === currency
		)
	) {
		throw new ConvexError("CYCLE_COMPARE_CURRENCY_REQUIRED");
	}
	const cycles = await Promise.all(
		cycleIds.map(async (value) => {
			const id = ctx.db.normalizeId("expense_cycles", value);
			if (!id) {
				throw new ConvexError("NOT_FOUND");
			}
			return await validateCycleOwnership(ctx, id, userId);
		})
	);
	if (new Set(cycles.map(({ _id }) => _id)).size !== cycles.length) {
		throw new ConvexError("CYCLE_COMPARE_SELECTION");
	}
	const data = await readCycleData(ctx, cycles);
	await checkAccountCurrencies(ctx, userId, data, currency);
	const summaries = data.map(summarizeCycle);
	const names = new Set(summaries.flatMap(({ cells }) => [...cells.keys()]));
	const rows: Infer<typeof row>[] = [...names].sort().map((name) => ({
		cells: summaries.map(({ cells }) => cells.get(name) ?? null),
		kind: "category",
		name,
	}));
	if (summaries.some(({ hasUncategorized }) => hasUncategorized)) {
		rows.push({
			cells: summaries.map(({ uncategorized }) => ({
				categories: [],
				planned: null,
				spent: uncategorized,
			})),
			kind: "uncategorized",
			name: "Uncategorized",
		});
	}
	return {
		cycles: cycles.map((cycle, index) => ({
			endDateExclusive: cycle.endDate,
			id: cycle._id,
			name: cycle.name,
			planned: summaries[index].planned,
			spent: summaries[index].spent,
			startDate: cycle.startDate,
		})),
		rows,
	};
};
