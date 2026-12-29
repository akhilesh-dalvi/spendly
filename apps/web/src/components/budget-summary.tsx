import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";

function BudgetNotes({
	comparison,
	isSplit,
	note,
}: {
	comparison?: string;
	/** Whether they line up with both ends of a bar above. */
	isSplit: boolean;
	note?: string;
}) {
	return comparison || note ? (
		<p
			className={cn(
				"flex flex-wrap justify-between gap-x-3 text-muted-foreground text-sm tabular-nums",
				!(comparison && isSplit) && "@2xl:justify-end"
			)}
		>
			{comparison ? <span>{comparison}</span> : null}
			{note ? <span>{note}</span> : null}
		</p>
	) : null;
}

/** How much of a plan is spent, beside the name of what it is for. */
export function BudgetSummary({
	comparison,
	format,
	isPlanOnly = false,
	note,
	planned,
	spent,
}: {
	/** Puts the amount in perspective, such as with the cycle before. */
	comparison?: string;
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
						value={Math.min(percentage, 100)}
					/>
					<p className="flex flex-wrap justify-between gap-x-3 text-muted-foreground text-sm tabular-nums">
						<span>
							{percentage}% of {format(planned)} planned
						</span>
						<span className={cn(isOver && "text-foreground")}>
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
			<BudgetNotes comparison={comparison} isSplit={hasBar} note={note} />
		</div>
	);
}
