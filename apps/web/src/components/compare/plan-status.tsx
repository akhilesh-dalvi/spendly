import { LeftAmount } from "@/components/budget-columns";
import {
	type ComparedAmounts,
	type ComparedCategory,
	hasOnlyPlan,
} from "@/components/compare/comparison";
import { UNCATEGORIZED } from "@/components/expense-filters";

/**
 * What a category spent in a cycle or, until that starts, plans to. Nothing
 * when there is neither, just as when the cycle doesn't have the category.
 */
export function getMainAmount(amounts: ComparedAmounts | undefined) {
	if (!amounts || (amounts.spent === 0 && amounts.planned === undefined)) {
		return;
	}
	return hasOnlyPlan(amounts) ? amounts.planned : amounts.spent;
}

/** A category's plan and what is left of it, beside what was spent. */
export function PlanStatus({
	amounts,
	category,
	format,
}: {
	amounts: ComparedAmounts;
	category: ComparedCategory;
	format: (amount: number) => string;
}) {
	if (amounts.planned === undefined) {
		return category.key === UNCATEGORIZED ? null : <span>No plan</span>;
	}
	if (hasOnlyPlan(amounts)) {
		return <span>planned</span>;
	}
	// Beside other cycles, what the current one has left is not the main figure.
	const period = amounts.period === "current" ? "past" : amounts.period;
	return (
		<span className="inline-flex flex-wrap justify-end gap-x-3 tabular-nums">
			<span>of {format(amounts.planned)}</span>
			<LeftAmount amounts={{ ...amounts, period }} format={format} />
		</span>
	);
}
