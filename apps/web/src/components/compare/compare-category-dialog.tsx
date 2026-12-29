import { api } from "@spendly/backend/convex/_generated/api";
import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { useQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { format as formatDate, parseISO } from "date-fns";
import { ChevronRight } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useCallback, useMemo } from "react";
import { CategoryIcon } from "@/components/category-icon";
import {
	type ComparedAmounts,
	type ComparedCategory,
	type ComparedCycle,
	type Comparison,
	describeChange,
} from "@/components/compare/comparison";
import { getMainAmount, PlanStatus } from "@/components/compare/plan-status";
import { UNCATEGORIZED } from "@/components/expense-filters";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";

type Expenses = FunctionReturnType<typeof api.expenses.list>;
type Format = (amount: number) => string;

/** Enough to explain an amount without repeating the whole category. */
const SHOWN_EXPENSES = 3;

/** The expenses behind an amount, largest first. */
function useLargestExpenses(
	cycleId: Id<"expense_cycles">,
	amounts: ComparedAmounts
) {
	const queries = useMemo(
		() =>
			Object.fromEntries(
				amounts.categoryIds.map((id) => {
					const args: Record<string, boolean | string> =
						id === UNCATEGORIZED
							? { cycleId, uncategorized: true }
							: { categoryId: id };
					return [id, { args, query: api.expenses.list }];
				})
			),
		[amounts, cycleId]
	);
	const results: Record<string, Expenses | Error | undefined> =
		useQueries(queries);
	const lists = Object.values(results);
	const expenses: Expenses = [];
	for (const list of lists) {
		if (list === undefined || list instanceof Error) {
			return list;
		}
		expenses.push(...list);
	}
	return expenses.sort((a, b) => b.amount - a.amount);
}

function ExpensesSkeleton() {
	return (
		<div className="flex flex-col gap-2">
			<Skeleton className="h-5" />
			<Skeleton className="h-5" />
		</div>
	);
}

function getExpensesHref(
	cycleId: Id<"expense_cycles">,
	[categoryId, ...others]: string[]
) {
	if (categoryId === UNCATEGORIZED) {
		return `/cycles/${cycleId}?tab=expenses&category=${UNCATEGORIZED}` as Route;
	}
	return (
		others.length > 0
			? `/cycles/${cycleId}?tab=expenses`
			: `/categories/${categoryId}`
	) as Route;
}

function LargestExpenses({
	amounts,
	cycle,
	format,
}: {
	amounts: ComparedAmounts;
	cycle: ComparedCycle;
	format: Format;
}) {
	const expenses = useLargestExpenses(cycle.id, amounts);
	if (expenses === undefined) {
		return <ExpensesSkeleton />;
	}
	if (expenses instanceof Error) {
		return (
			<p className="text-muted-foreground text-sm">
				Couldn't load these expenses. Reload the page to try again.
			</p>
		);
	}
	const count = expenses.length;
	const label =
		count > SHOWN_EXPENSES ? `See all ${count} expenses` : "Open expenses";
	return (
		<>
			<ul className="flex flex-col gap-1.5 text-sm">
				{expenses.slice(0, SHOWN_EXPENSES).map((expense) => (
					<li className="flex items-baseline gap-3" key={expense._id}>
						<span className="min-w-0 flex-1 truncate">
							{expense.spentOn || "No note"}
						</span>
						<span className="shrink-0 text-muted-foreground text-xs">
							{formatDate(parseISO(expense.date), "MMM d")}
						</span>
						<span className="shrink-0 tabular-nums">
							{format(expense.amount)}
						</span>
					</li>
				))}
			</ul>
			<Button
				asChild
				className="h-auto self-start p-0 text-muted-foreground has-[>svg]:px-0"
				size="sm"
				variant="link"
			>
				<Link
					aria-label={`${label} in ${cycle.name}`}
					href={getExpensesHref(cycle.id, amounts.categoryIds)}
				>
					{label}
					<ChevronRight data-icon="inline-end" />
				</Link>
			</Button>
		</>
	);
}

/** Why a category's amounts differ: its largest expenses in each cycle. */
export function CompareCategoryDialog({
	category,
	comparison,
	format,
	onClose,
}: {
	category: ComparedCategory;
	comparison: Comparison;
	format: Format;
	onClose: () => void;
}) {
	const changeOpen = useCallback(
		(open: boolean) => {
			if (!open) {
				onClose();
			}
		},
		[onClose]
	);
	const { cycles, from, to } = comparison;
	const { average, change } = category;
	const facts: string[] = [];
	if (change !== undefined && from && to) {
		facts.push(
			change === 0
				? `The same in ${to.name} as in ${from.name}.`
				: `${describeChange(change, format)} in ${to.name} than in ${from.name}.`
		);
	}
	if (average !== undefined) {
		facts.push(`${format(average)} per cycle on average.`);
	}
	return (
		<Dialog onOpenChange={changeOpen} open>
			<DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
				<DialogHeader>
					<DialogTitle className="flex items-center gap-2 pr-6">
						<CategoryIcon color={category.color} icon={category.icon} />
						<span className="min-w-0 truncate">{category.name}</span>
					</DialogTitle>
					<DialogDescription className="text-left tabular-nums">
						{facts.length > 0
							? facts.join(" ")
							: "The largest expenses in each cycle."}
					</DialogDescription>
				</DialogHeader>
				<div className="flex min-w-0 flex-col divide-y">
					{cycles.map((cycle, index) => {
						const amounts = category.amounts[index];
						const amount = getMainAmount(amounts);
						return (
							<section
								aria-label={cycle.name}
								className="flex min-w-0 flex-col gap-2 py-4 first:pt-0 last:pb-0"
								key={cycle.id}
							>
								<div className="flex items-baseline justify-between gap-3">
									<h3 className="min-w-0 truncate font-medium text-sm">
										{cycle.name}
									</h3>
									{amounts && amount !== undefined ? (
										<p className="flex shrink-0 flex-col items-end text-muted-foreground text-xs">
											<span className="font-medium text-foreground text-sm tabular-nums">
												{format(amount)}
											</span>
											<PlanStatus
												amounts={amounts}
												category={category}
												format={format}
											/>
										</p>
									) : null}
								</div>
								{amounts && amounts.spent !== 0 ? (
									<LargestExpenses
										amounts={amounts}
										cycle={cycle}
										format={format}
									/>
								) : (
									<p className="text-muted-foreground text-sm">
										{cycle.period === "past"
											? "Nothing spent"
											: "Nothing spent yet"}
									</p>
								)}
							</section>
						);
					})}
				</div>
			</DialogContent>
		</Dialog>
	);
}
