import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";

/** How much of a plan is spent, beside the name of what it is for. */
export function BudgetSummary({
	color,
	format,
	isPlanOnly = false,
	note,
	planned,
	spent,
}: {
	/** Tints the bar until the plan is used up. */
	color?: string | null;
	format: (value: number) => string;
	/** Leaves out what is spent, as long as nothing can be. */
	isPlanOnly?: boolean;
	/** Adds to what is left, such as for how long. */
	note?: string;
	planned: number;
	spent: number;
}) {
	const isOver = spent > planned;
	const percentage = Math.round((spent / planned) * 100);
	const hasBar = planned > 0 && !isPlanOnly;
	return (
		<div className="flex w-full @2xl:w-88 shrink-0 flex-col gap-2">
			<p
				className={cn(
					"flex flex-wrap items-baseline justify-between gap-x-3",
					// Without a bar below, the label belongs next to its amount.
					!hasBar && "@2xl:justify-end"
				)}
			>
				<span className="text-muted-foreground text-sm">
					{isPlanOnly ? "Planned" : "Spent"}
				</span>
				<span className="font-semibold text-3xl tabular-nums tracking-tight sm:text-4xl">
					{format(isPlanOnly ? planned : spent)}
				</span>
			</p>
			{hasBar ? (
				<>
					<Progress
						aria-label="Budget used"
						className={cn(
							"bg-current/20 text-primary *:data-[slot=progress-indicator]:bg-current",
							isOver && "text-destructive"
						)}
						style={color && !isOver ? { color } : undefined}
						value={Math.min(percentage, 100)}
					/>
					<p className="flex flex-wrap justify-between gap-x-3 text-muted-foreground text-sm tabular-nums">
						<span>
							{percentage}% of {format(planned)} planned
						</span>
						<span className={cn(isOver && "text-destructive")}>
							{format(Math.abs(planned - spent))} {isOver ? "over" : "left"}
						</span>
					</p>
				</>
			) : null}
			{planned > 0 ? null : (
				<p className="@2xl:text-right text-muted-foreground text-sm">
					No budget planned
				</p>
			)}
			{note ? (
				<p className="@2xl:text-right text-muted-foreground text-sm tabular-nums">
					{note}
				</p>
			) : null}
		</div>
	);
}
