import { format as formatDate } from "date-fns";
import Link from "next/link";
import { LeftAmount } from "@/components/budget-columns";
import {
	type ComparedCycle,
	type Comparison,
	describeComparison,
	hasOnlyPlan,
	isCounted,
} from "@/components/compare/comparison";
import { StatusBadge } from "@/components/status-badge";
import { Progress } from "@/components/ui/progress";
import {
	countDays,
	formatCycleDates,
	getDaysLeft,
	getLastDay,
} from "@/lib/cycle-dates";

/** What one cycle cost, or plans to before anything is spent. */
function CycleTotal({
	cycle,
	format,
	isLeftOut,
}: {
	cycle: ComparedCycle;
	format: (amount: number) => string;
	/** Its spending says nothing, so the comparison goes without it. */
	isLeftOut: boolean;
}) {
	const { planned, spent } = cycle;
	const isPlanOnly = hasOnlyPlan(cycle);
	const percentage = planned ? Math.round((spent / planned) * 100) : 0;
	return (
		<li className="flex min-w-0 flex-col gap-2 rounded-lg border p-4 max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:py-3">
			<div>
				{/* The status wraps out of sight when the name needs the whole line. */}
				<div className="flex h-5.5 flex-wrap items-center justify-between gap-x-2 overflow-hidden">
					<Link
						className="max-w-full truncate font-medium text-sm leading-5.5 underline-offset-4 hover:underline"
						href={`/cycles/${cycle.id}`}
						title={cycle.name}
					>
						{cycle.name}
					</Link>
					{cycle.period === "past" ? null : (
						<StatusBadge status={cycle.period} />
					)}
				</div>
				<p
					className="text-muted-foreground text-xs"
					title={formatCycleDates(cycle)}
				>
					{cycle.period === "current"
						? `Ends ${formatDate(getLastDay(cycle.endDate), "MMM d")} · ${countDays(getDaysLeft(cycle))} left`
						: formatCycleDates(cycle)}
				</p>
			</div>
			<p className="font-semibold text-xl tabular-nums tracking-tight">
				{format(isPlanOnly ? (planned ?? 0) : spent)}{" "}
				<span className="font-normal text-muted-foreground text-sm">
					{isPlanOnly ? "planned" : "spent"}
				</span>
			</p>
			{planned && !isPlanOnly ? (
				<>
					<Progress
						aria-label={`Budget used in ${cycle.name}`}
						className="max-sm:col-span-2"
						value={Math.min(percentage, 100)}
					/>
					<p className="flex flex-wrap justify-between gap-x-3 text-muted-foreground text-xs tabular-nums max-sm:col-span-2">
						<span>
							{percentage}% of {format(planned)} planned
						</span>
						<LeftAmount amounts={cycle} format={format} />
					</p>
				</>
			) : null}
			{planned ? null : (
				<p className="text-muted-foreground text-xs">No budget planned</p>
			)}
			{isLeftOut ? (
				<p className="text-muted-foreground text-xs">Not counted</p>
			) : null}
		</li>
	);
}

/** The answer first, then each cycle's total side by side. */
export function CompareSummary({
	comparison,
	format,
}: {
	comparison: Comparison;
	format: (amount: number) => string;
}) {
	const { detail, title } = describeComparison(comparison, format);
	return (
		<section aria-label="Summary" className="flex flex-col gap-6">
			<div className="flex flex-col gap-1">
				<h2 className="text-balance font-semibold text-xl tabular-nums tracking-tight sm:text-2xl">
					{title}
				</h2>
				{detail ? (
					<p className="text-muted-foreground tabular-nums">{detail}</p>
				) : null}
			</div>
			<ul
				aria-label="Cycle totals"
				className="grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(12rem,1fr))]"
			>
				{comparison.cycles.map((cycle) => (
					<CycleTotal
						cycle={cycle}
						format={format}
						isLeftOut={comparison.change !== undefined && !isCounted(cycle)}
						key={cycle.id}
					/>
				))}
			</ul>
		</section>
	);
}
