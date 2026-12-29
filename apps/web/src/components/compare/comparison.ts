import type { Doc } from "@spendly/backend/convex/_generated/dataModel";
import { format as formatDate, parseISO } from "date-fns";
import type { BudgetAmounts } from "@/components/budget-columns";
import type { ChangePair } from "@/components/compare/selection";
import { UNCATEGORIZED } from "@/components/expense-filters";
import { getCyclePeriod } from "@/lib/cycle-dates";

/** What the comparison needs to know of a cycle's summary. */
export interface CycleSpending {
	categoryStats: {
		categoryId: string;
		icon: string | null;
		name: string;
		planned: number | null;
		spent: number;
		typeColor: string | null;
	}[];
	totalPlanned: number;
	totalSpent: number;
}

type Cycle = Pick<
	Doc<"expense_cycles">,
	"_id" | "endDate" | "name" | "startDate"
>;
type Format = (amount: number) => string;

export interface ComparedCycle extends BudgetAmounts {
	endDate: string;
	id: Cycle["_id"];
	name: string;
	/** Fits a narrow column, such as "Dec" for December 2026. */
	shortName: string;
	spent: number;
	startDate: string;
}

export interface ComparedAmounts extends BudgetAmounts {
	/** More than one when a cycle uses the same name again. */
	categoryIds: string[];
	spent: number;
}

export interface ComparedCategory {
	/** By cycle, in the same order; missing where a cycle doesn't have it. */
	amounts: (ComparedAmounts | undefined)[];
	average?: number;
	/** Between the two cycles picked for it; below zero is less. */
	change?: number;
	color?: string;
	icon: string;
	key: string;
	name: string;
}

export interface Comparison {
	/** Only from three cycles on: for two it is the middle of what is shown. */
	average?: number;
	categories: ComparedCategory[];
	change?: number;
	cycles: ComparedCycle[];
	/** The older of the two cycles the change is between. */
	from?: ComparedCycle;
	to?: ComparedCycle;
}

const MIN_FOR_AVERAGE = 3;

/** Adding up many amounts leaves tiny errors, which are not a difference. */
export const roundToCents = (amount: number) => Math.round(amount * 100) / 100;
const hasStarted = ({ period }: BudgetAmounts) => period !== "upcoming";
/** Empty cycles say nothing about what is usual, and would halve an average. */
export const isCounted = (cycle: ComparedCycle) =>
	hasStarted(cycle) && cycle.spent !== 0;

function getAmounts(
	planned: number | null,
	spent: number,
	period: BudgetAmounts["period"]
) {
	const plan = planned || undefined;
	return {
		left: plan === undefined ? undefined : roundToCents(plan - spent),
		period,
		planned: plan,
		spent: roundToCents(spent),
	};
}

/** Before a cycle starts, its plan is all there is to see. */
export const hasOnlyPlan = ({ period, spent }: BudgetAmounts) =>
	period === "upcoming" && spent === 0;

/** Leaves out what the other cycles make clear, for months named as such. */
function getShortName(cycle: Cycle, cycles: Cycle[]) {
	const start = parseISO(cycle.startDate);
	if (cycle.name.trim() !== formatDate(start, "MMMM yyyy")) {
		return cycle.name;
	}
	const month = formatDate(start, "MMM");
	const isRepeated = cycles.some(
		(other) =>
			other._id !== cycle._id &&
			formatDate(parseISO(other.startDate), "MMM") === month
	);
	return isRepeated ? formatDate(start, "MMM yyyy") : month;
}

/** Every category once, by name, as each cycle has categories of its own. */
function collectCategories(
	cycles: ComparedCycle[],
	summaries: CycleSpending[]
) {
	const categories = new Map<string, ComparedCategory>();
	for (const [index, { categoryStats }] of summaries.entries()) {
		const cycle = cycles[index];
		// Money spent ahead of a cycle uses up its plan as if it had started.
		const period =
			cycle.period === "upcoming" && !hasOnlyPlan(cycle)
				? "current"
				: cycle.period;
		for (const stat of categoryStats) {
			// A category may be called "Uncategorized" too.
			const key =
				stat.categoryId === UNCATEGORIZED
					? UNCATEGORIZED
					: `name:${stat.name.trim().toLowerCase()}`;
			const category = categories.get(key) ?? {
				amounts: cycles.map(() => undefined),
				icon: "",
				key,
				name: "",
			};
			const same = category.amounts[index];
			category.amounts[index] = {
				...getAmounts(
					(same?.planned ?? 0) + (stat.planned ?? 0),
					(same?.spent ?? 0) + stat.spent,
					period
				),
				categoryIds: [...(same?.categoryIds ?? []), stat.categoryId],
			};
			// The latest cycle knows best how it looks now.
			category.color = stat.typeColor ?? undefined;
			category.icon = stat.icon || "📦";
			category.name = stat.name;
			categories.set(key, category);
		}
	}
	return [...categories.values()];
}

/** Largest change first, then what costs or is planned the most. */
function compareCategories(a: ComparedCategory, b: ComparedCategory) {
	const largest = (
		{ amounts }: ComparedCategory,
		key: "planned" | "spent"
	): number => Math.max(...amounts.map((amount) => amount?.[key] ?? 0));
	return (
		Math.abs(b.change ?? 0) - Math.abs(a.change ?? 0) ||
		largest(b, "spent") - largest(a, "spent") ||
		largest(b, "planned") - largest(a, "planned") ||
		a.name.localeCompare(b.name)
	);
}

/**
 * The two cycles to show the change between: the ones asked for, as far as
 * they count and are in order, and the newest otherwise.
 */
function findPair(
	cycles: ComparedCycle[],
	counted: number[],
	pair: ChangePair
): number[] {
	if (counted.length < 2) {
		return [];
	}
	const find = (id: string | undefined) =>
		counted.findIndex((index) => cycles[index].id === id);
	const wantedTo = find(pair.to);
	const to = wantedTo > 0 ? wantedTo : counted.length - 1;
	const wantedFrom = find(pair.from);
	const from = wantedFrom !== -1 && wantedFrom < to ? wantedFrom : to - 1;
	return [counted[from], counted[to]];
}

/** Lines cycles up from the oldest to the newest, with what changed. */
export function compareCycles(
	selected: Cycle[],
	summaries: Record<string, CycleSpending>,
	pair: ChangePair = {}
): Comparison {
	const sorted = [...selected].sort((a, b) =>
		a.startDate.localeCompare(b.startDate)
	);
	const cycles = sorted.map((cycle): ComparedCycle => {
		const { totalPlanned, totalSpent } = summaries[cycle._id];
		return {
			...getAmounts(totalPlanned, totalSpent, getCyclePeriod(cycle)),
			endDate: cycle.endDate,
			id: cycle._id,
			name: cycle.name,
			shortName: getShortName(cycle, sorted),
			startDate: cycle.startDate,
		};
	});
	const counted = cycles.flatMap((cycle, index) =>
		isCounted(cycle) ? index : []
	);
	const [fromIndex, toIndex] = findPair(cycles, counted, pair);
	const measure = (spent: number[]) => ({
		average:
			counted.length < MIN_FOR_AVERAGE
				? undefined
				: roundToCents(
						counted.reduce((total, index) => total + spent[index], 0) /
							counted.length
					),
		change:
			fromIndex === undefined || toIndex === undefined
				? undefined
				: roundToCents(spent[toIndex] - spent[fromIndex]),
	});
	return {
		...measure(cycles.map(({ spent }) => spent)),
		categories: collectCategories(
			cycles,
			sorted.map(({ _id }) => summaries[_id])
		)
			.map((category) => ({
				...category,
				// A cycle without the category spent nothing on it.
				...measure(category.amounts.map((amount) => amount?.spent ?? 0)),
			}))
			.sort(compareCategories),
		cycles,
		from: fromIndex === undefined ? undefined : cycles[fromIndex],
		to: toIndex === undefined ? undefined : cycles[toIndex],
	};
}

/** Such as "₹500.00 more", or "the same" without a difference. */
export function describeChange(change: number, format: Format) {
	if (change === 0) {
		return "the same";
	}
	return `${format(Math.abs(change))} ${change > 0 ? "more" : "less"}`;
}

/** Why there is no change to describe: at most one cycle has any spending. */
function describeMissing(cycles: ComparedCycle[], [only]: ComparedCycle[]) {
	if (only) {
		return {
			detail: "There is nothing to compare it with yet.",
			title: `Only ${only.name} has expenses`,
		};
	}
	return cycles.some(hasStarted)
		? {
				detail: "Expenses you add to these cycles will be compared here.",
				title: "Nothing spent in these cycles yet",
			}
		: {
				detail: "Until then, you can compare what you plan to spend.",
				title: "These cycles haven't started yet",
			};
}

/**
 * The answer in a few words. The totals and the categories below it say the
 * rest, with the category that changed most first.
 */
export function describeComparison(
	{ average, change, cycles, from, to }: Comparison,
	format: Format
): { detail?: string; title: string } {
	if (change === undefined || !from || !to) {
		return describeMissing(cycles, cycles.filter(isCounted));
	}
	// Names both cycles, as neither has to be the current one.
	const difference =
		change === 0
			? `You spent the same in ${to.name} as in ${from.name}`
			: `You spent ${describeChange(change, format)} in ${to.name} than in ${from.name}`;
	return average === undefined
		? { title: difference }
		: {
				detail: difference,
				title: `You spend ${format(average)} on average`,
			};
}
