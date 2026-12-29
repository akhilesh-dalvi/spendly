import { Banknote, PiggyBank, Target } from "lucide-react";
import type { ReactNode } from "react";
import type { DataTableColumn } from "@/components/ui/data-table-columns";
import { Skeleton } from "@/components/ui/skeleton";
import type { CyclePeriod } from "@/lib/cycle-dates";
import { cn } from "@/lib/utils";

/** A plan and what was spent of it, for a whole cycle or one category. */
export interface BudgetAmounts {
	/** The amounts are on the way; without this, a missing one stays missing. */
	isLoading?: boolean;
	/** What is left of the plan, if there is one. */
	left?: number;
	period: CyclePeriod;
	/** Missing when nothing is planned. */
	planned?: number;
	spent?: number;
}

/**
 * Each period answers its own question: what the current cycle still has, what
 * a past one cost and whether it went over, and what an upcoming one plans.
 */
const getPlannedClass = ({ period }: BudgetAmounts) =>
	period === "upcoming" ? undefined : "text-muted-foreground";
/** While a cycle runs, what is left is the one figure that stands out. */
const SPENT_CLASSES = {
	current: undefined,
	past: "font-medium",
	upcoming: "text-muted-foreground",
} as const;
function getLeftClass({ left = 0, period }: BudgetAmounts) {
	if (period === "current") {
		return "font-semibold text-foreground";
	}
	return period === "past" && left < 0
		? "text-foreground"
		: "text-muted-foreground";
}

function LoadingAmount() {
	return (
		<Skeleton
			aria-label="Loading amount"
			className="ml-auto h-4 w-20"
			role="img"
		/>
	);
}

function getLeftWord({ left = 0, period }: BudgetAmounts) {
	if (left < 0) {
		return "over";
	}
	// Before it starts, all of the plan is left.
	return period === "upcoming" ? "planned" : "left";
}

const getUsedShare = ({ period, planned, spent }: BudgetAmounts) =>
	period === "upcoming" || planned === undefined || spent === undefined
		? undefined
		: Math.round((spent / planned) * 100);

/** An amount and its share of the plan, which wraps out of sight first. */
function AmountWithShare({
	children,
	share,
}: {
	children: ReactNode;
	share: number | undefined;
}) {
	return (
		<div className="flex h-6 flex-row-reverse flex-wrap items-center gap-x-2 overflow-hidden leading-6">
			{children}
			{share === undefined ? null : (
				<span
					className="text-muted-foreground text-xs tabular-nums leading-6"
					title={`${share}% of the plan`}
				>
					{share}%
				</span>
			)}
		</div>
	);
}

/** What was spent, on the first line of a row in the phone's list. */
export function SpentAmount({
	amounts,
	format,
}: {
	amounts: BudgetAmounts;
	format: (amount: number) => string;
}) {
	return amounts.isLoading ? (
		<LoadingAmount />
	) : (
		<span
			className={cn("shrink-0 tabular-nums", SPENT_CLASSES[amounts.period])}
		>
			{amounts.spent === undefined ? "-" : format(amounts.spent)}
		</span>
	);
}

/** What is left, in words, on the second line of a row in the phone's list. */
export function LeftAmount({
	amounts,
	format,
}: {
	amounts: BudgetAmounts;
	format: (amount: number) => string;
}) {
	return amounts.left === undefined ? null : (
		<span
			className={cn(
				"shrink-0 tabular-nums",
				amounts.period === "upcoming"
					? "text-foreground"
					: getLeftClass(amounts)
			)}
		>
			{format(Math.abs(amounts.left))} {getLeftWord(amounts)}
		</span>
	);
}

const sum = <TRow,>(
	rows: { original: TRow }[],
	getAmount: (row: TRow) => number | undefined
) => rows.reduce((total, row) => total + (getAmount(row.original) ?? 0), 0);

/** Planned, spent and left: the same columns wherever a plan is compared. */
export function getBudgetColumns<TRow extends BudgetAmounts>(
	format: (amount: number) => string,
	{
		hasPlanTotals = false,
		leftWidth = 120,
	}: {
		/** Whether the rows' plans add up, as a cycle's categories do. */
		hasPlanTotals?: boolean;
		leftWidth?: number;
	} = {}
): DataTableColumn<TRow>[] {
	const renderAmount = (
		row: TRow,
		amount: number | undefined,
		className?: string
	) => {
		if (row.isLoading) {
			return <LoadingAmount />;
		}
		return amount === undefined ? (
			<span className="text-muted-foreground">-</span>
		) : (
			<span className={cn("tabular-nums", className)}>{format(amount)}</span>
		);
	};
	const renderTotal = (
		rows: { original: TRow }[],
		getAmount: (row: TRow) => number | undefined
	) =>
		// A total of only some rows would look like the real one.
		rows.some((row) => row.original.isLoading) ? (
			<LoadingAmount />
		) : (
			<span className="tabular-nums">{format(sum(rows, getAmount))}</span>
		);
	return [
		{
			accessorFn: (row) => row.planned,
			align: "right",
			cell: ({ row }) =>
				renderAmount(
					row.original,
					row.original.planned,
					getPlannedClass(row.original)
				),
			footer: hasPlanTotals
				? ({ table }) =>
						renderTotal(table.getFilteredRowModel().rows, (row) => row.planned)
				: undefined,
			hasTableOnlyFooter: true,
			header: "Planned",
			icon: Target,
			id: "planned",
			sortingFn: "basic",
			sortLabels: { asc: "Lowest planned", desc: "Highest planned" },
			sortUndefined: "last",
			width: 130,
		},
		{
			accessorFn: (row) => row.spent,
			align: "right",
			cell: ({ row }) => (
				<AmountWithShare share={getUsedShare(row.original)}>
					{renderAmount(
						row.original,
						row.original.spent,
						SPENT_CLASSES[row.original.period]
					)}
				</AmountWithShare>
			),
			footer: ({ table }) =>
				renderTotal(table.getFilteredRowModel().rows, (row) => row.spent),
			header: "Spent",
			icon: Banknote,
			id: "spent",
			sortingFn: "basic",
			sortLabels: { asc: "Lowest spent", desc: "Highest spent" },
			sortUndefined: "last",
			width: 148,
		},
		{
			accessorFn: (row) => row.left,
			align: "right",
			cell: ({ row }) => {
				const used = getUsedShare(row.original);
				return (
					// Counted down from the share used, so that both add up to 100%.
					<AmountWithShare share={used === undefined ? undefined : 100 - used}>
						{renderAmount(
							row.original,
							row.original.left,
							getLeftClass(row.original)
						)}
					</AmountWithShare>
				);
			},
			footer: hasPlanTotals
				? ({ table }) =>
						// Spending without a plan of its own still uses up the total.
						renderTotal(
							table.getFilteredRowModel().rows,
							(row) => (row.planned ?? 0) - (row.spent ?? 0)
						)
				: undefined,
			hasTableOnlyFooter: true,
			header: "Left",
			icon: PiggyBank,
			id: "left",
			sortingFn: "basic",
			sortLabels: { asc: "Least left", desc: "Most left" },
			sortUndefined: "last",
			width: leftWidth,
		},
	];
}
