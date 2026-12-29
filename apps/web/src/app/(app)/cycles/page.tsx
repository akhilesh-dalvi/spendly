"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Doc } from "@spendly/backend/convex/_generated/dataModel";
import { useQueries, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { format } from "date-fns";
import {
	Banknote,
	Calendar,
	CalendarClock,
	CalendarRange,
	ChevronLeft,
	CircleCheck,
	PiggyBank,
	Plus,
	Target,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { parseAsStringLiteral } from "nuqs";
import { type ReactNode, Suspense, useCallback, useMemo } from "react";
import { ActionSourceIndicator } from "@/components/action-source-indicator";
import { CountFilter } from "@/components/count-filter";
import { StatusBadge } from "@/components/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import type { DataTableColumn } from "@/components/ui/data-table-columns";
import { EmptyState } from "@/components/ui/empty-state";
import { ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item";
import { SearchInput } from "@/components/ui/search-input";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrency } from "@/hooks/use-currency";
import { useSavedSearch } from "@/hooks/use-saved-search";
import { defineUrlFilters, useUrlFilters } from "@/hooks/use-url-filters";
import {
	type CyclePeriod,
	findEndingCycle,
	formatCycleDates,
	getCycleLength,
	getCyclePeriod,
	getDaysLeft,
	suggestCycleDates,
} from "@/lib/cycle-dates";
import { cn } from "@/lib/utils";

type Cycle = Doc<"expense_cycles">;
type CycleSummary = FunctionReturnType<typeof api.aggregations.getCycleSummary>;

interface CycleRow extends Cycle {
	/** Its amounts are on the way; without this, a missing one stays missing. */
	isLoading: boolean;
	/** What is left of the plan, if there is one. */
	left?: number;
	period: CyclePeriod;
	/** Missing when nothing is planned. */
	planned?: number;
	spent?: number;
}

const FILTERS = [
	{ label: "All", value: "all" },
	{ label: "Current", value: "current" },
	{ label: "Upcoming", value: "upcoming" },
	{ label: "Past", value: "past" },
] as const;
type PeriodFilter = (typeof FILTERS)[number]["value"];

const urlFilters = defineUrlFilters(
	{
		status: parseAsStringLiteral([
			"all",
			"current",
			"upcoming",
			"past",
		]).withDefault("all"),
	},
	{ status: "status" }
);
const ROW_NOUN = { one: "cycle", other: "cycles" };
/** The backend lists cycles by start date, latest first. */
const DEFAULT_SORT = { desc: true, id: "dates" };
const PERIOD_RANKS = { current: 0, past: 2, upcoming: 1 } as const;
const EMPTY_MESSAGES = {
	all: "No cycles",
	current: "No cycle covers today",
	past: "No past cycles",
	upcoming: "No upcoming cycles",
} as const;
const getLabel = (cycle: CycleRow) => cycle.name;
const getRowId = (cycle: CycleRow) => cycle._id;

const matchesPeriod = (filter: PeriodFilter, cycle: CycleRow) =>
	filter === "all" || cycle.period === filter;

const matchesSearch = (cycle: CycleRow, search: string) =>
	`${cycle.name} ${formatCycleDates(cycle)}`
		.toLowerCase()
		.includes(search.trim().toLowerCase());

function toRow(
	cycle: Cycle,
	result: CycleSummary | Error | undefined
): CycleRow {
	// A cycle deleted elsewhere fails here just before it leaves the list.
	const summary = result instanceof Error ? undefined : result;
	const planned = summary?.totalPlanned || undefined;
	return {
		...cycle,
		isLoading: result === undefined,
		left:
			summary && planned !== undefined
				? planned - summary.totalSpent
				: undefined,
		period: getCyclePeriod(cycle),
		planned,
		spent: summary?.totalSpent,
	};
}

/** Every cycle with its totals, which arrive one by one. */
function useCycleRows() {
	const cycles = useQuery(api.cycles.list);
	const queries = useMemo(
		() =>
			Object.fromEntries(
				(cycles ?? []).map(({ _id }) => [
					_id,
					{ args: { cycleId: _id }, query: api.aggregations.getCycleSummary },
				])
			),
		[cycles]
	);
	const summaries: Record<string, CycleSummary | Error | undefined> =
		useQueries(queries);
	return useMemo(
		() => cycles?.map((cycle) => toRow(cycle, summaries[cycle._id])),
		[cycles, summaries]
	);
}

function CycleName({ cycle }: { cycle: CycleRow }) {
	return (
		<>
			<ActionSourceIndicator
				action={(cycle.revision ?? 1) > 1 ? "changed" : "added"}
				source={cycle.lastModifiedSource ?? cycle.createdSource}
			/>
			<span className="max-w-full truncate font-medium" title={cycle.name}>
				{cycle.name}
			</span>
		</>
	);
}

const countDays = (days: number) => `${days} ${days === 1 ? "day" : "days"}`;
const describeDaysLeft = (cycle: CycleRow) =>
	`${countDays(getDaysLeft(cycle))} left`;

/**
 * Each period answers its own question: what the current cycle still has, what
 * a past one cost and whether it went over, and what an upcoming one plans.
 */
const getPlannedClass = ({ period }: CycleRow) =>
	period === "upcoming" ? undefined : "text-muted-foreground";
const getSpentClass = ({ period }: CycleRow) =>
	period === "upcoming" ? "text-muted-foreground" : "font-medium";
function getLeftClass({ left = 0, period }: CycleRow) {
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

function getLeftWord({ left = 0, period }: CycleRow) {
	if (left < 0) {
		return "over";
	}
	// Before it starts, all of the plan is left.
	return period === "upcoming" ? "planned" : "left";
}

const getUsedShare = ({ period, planned, spent }: CycleRow) =>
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

function getColumns(
	formatMoney: (amount: number) => string
): DataTableColumn<CycleRow>[] {
	const renderAmount = (
		cycle: CycleRow,
		amount: number | undefined,
		className?: string
	) => {
		if (cycle.isLoading) {
			return <LoadingAmount />;
		}
		return amount === undefined ? (
			<span className="text-muted-foreground">-</span>
		) : (
			<span className={cn("tabular-nums", className)}>
				{formatMoney(amount)}
			</span>
		);
	};
	return [
		{
			accessorKey: "name",
			cell: ({ row }) => (
				// The days left wrap out of sight when the name needs the whole line.
				<div className="flex h-6 flex-wrap items-center gap-x-2 overflow-hidden leading-6">
					<CycleName cycle={row.original} />
					{row.original.period === "current" ? (
						<span className="text-muted-foreground text-xs leading-6">
							{describeDaysLeft(row.original)}
						</span>
					) : null}
				</div>
			),
			header: "Cycle",
			icon: Calendar,
			id: "name",
			sortingFn: "text",
			sortLabels: { asc: "Name A–Z", desc: "Name Z–A" },
			width: 200,
		},
		{
			accessorKey: "startDate",
			cell: ({ row }) => (
				// The length wraps out of sight when the dates need the whole line.
				<div
					className="flex h-6 flex-wrap items-center gap-x-2 overflow-hidden text-muted-foreground leading-6"
					title={`${formatCycleDates(row.original)}, ${countDays(getCycleLength(row.original))}`}
				>
					<span className="max-w-full truncate">
						{formatCycleDates(row.original)}
					</span>
					<span className="text-xs leading-6">
						{countDays(getCycleLength(row.original))}
					</span>
				</div>
			),
			header: "Dates",
			icon: CalendarRange,
			id: "dates",
			sortingFn: "basic",
			sortLabels: { asc: "Oldest first", desc: "Newest first" },
			width: 216,
		},
		{
			accessorFn: (cycle) => PERIOD_RANKS[cycle.period],
			cell: ({ row }) => <StatusBadge status={row.original.period} />,
			header: "Status",
			icon: CircleCheck,
			id: "status",
			sortingFn: "basic",
			sortLabels: { asc: "Current first", desc: "Past first" },
			width: 120,
		},
		{
			accessorKey: "planned",
			align: "right",
			cell: ({ row }) =>
				renderAmount(
					row.original,
					row.original.planned,
					getPlannedClass(row.original)
				),
			header: "Planned",
			icon: Target,
			id: "planned",
			sortingFn: "basic",
			sortLabels: { asc: "Lowest planned", desc: "Highest planned" },
			sortUndefined: "last",
			width: 130,
		},
		{
			accessorKey: "spent",
			align: "right",
			cell: ({ row }) => (
				<AmountWithShare share={getUsedShare(row.original)}>
					{renderAmount(
						row.original,
						row.original.spent,
						getSpentClass(row.original)
					)}
				</AmountWithShare>
			),
			footer: ({ table }) => {
				const { rows } = table.getFilteredRowModel();
				// A total of only some cycles would look like the real one.
				return rows.some((row) => row.original.isLoading) ? (
					<LoadingAmount />
				) : (
					<span className="tabular-nums">
						{formatMoney(
							rows.reduce((sum, row) => sum + (row.original.spent ?? 0), 0)
						)}
					</span>
				);
			},
			header: "Spent",
			icon: Banknote,
			id: "spent",
			sortingFn: "basic",
			sortLabels: { asc: "Lowest spent", desc: "Highest spent" },
			sortUndefined: "last",
			width: 148,
		},
		{
			accessorKey: "left",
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
			header: "Left",
			icon: PiggyBank,
			id: "left",
			sortingFn: "basic",
			sortLabels: { asc: "Least left", desc: "Most left" },
			sortUndefined: "last",
			width: 120,
		},
	];
}

function CyclesTable({ cycles }: { cycles: CycleRow[] }) {
	const router = useRouter();
	const { format: formatMoney } = useCurrency();
	const [search, setSearch] = useSavedSearch("cycles");
	const [{ status }, setFilters] = useUrlFilters("/cycles", urlFilters);
	const columns = useMemo(() => getColumns(formatMoney), [formatMoney]);
	const visibleCycles = useMemo(
		() =>
			cycles.filter(
				(cycle) => matchesPeriod(status, cycle) && matchesSearch(cycle, search)
			),
		[cycles, search, status]
	);
	const open = useCallback(
		(cycle: CycleRow) => router.push(`/cycles/${cycle._id}`),
		[router]
	);
	const changeStatus = useCallback(
		(next: PeriodFilter) => {
			setFilters({ status: next });
		},
		[setFilters]
	);
	const clearSearch = useCallback(() => setSearch(""), [setSearch]);
	const renderItem = useCallback(
		(cycle: CycleRow) => {
			const { left } = cycle;
			return (
				<ItemContent className="min-w-0 gap-0.5">
					<div className="flex items-center justify-between gap-3">
						<ItemTitle className="min-w-0 gap-1.5">
							<CycleName cycle={cycle} />
							{cycle.period === "past" ? null : (
								<StatusBadge status={cycle.period} />
							)}
						</ItemTitle>
						{cycle.isLoading ? (
							<LoadingAmount />
						) : (
							<span
								className={cn("shrink-0 tabular-nums", getSpentClass(cycle))}
							>
								{cycle.spent === undefined ? "-" : formatMoney(cycle.spent)}
							</span>
						)}
					</div>
					<div className="flex items-center justify-between gap-3 text-muted-foreground text-xs">
						<ItemDescription className="line-clamp-1 text-xs">
							{formatCycleDates(cycle)} ·{" "}
							{cycle.period === "current"
								? describeDaysLeft(cycle)
								: countDays(getCycleLength(cycle))}
						</ItemDescription>
						{left === undefined ? null : (
							<span
								className={cn(
									"shrink-0 tabular-nums",
									cycle.period === "upcoming"
										? "text-foreground"
										: getLeftClass(cycle)
								)}
							>
								{formatMoney(Math.abs(left))} {getLeftWord(cycle)}
							</span>
						)}
					</div>
				</ItemContent>
			);
		},
		[formatMoney]
	);
	const isSearching = search.trim() !== "";

	return (
		<DataTable
			columns={columns}
			data={visibleCycles}
			defaultSort={DEFAULT_SORT}
			emptyAction={
				isSearching ? (
					<Button onClick={clearSearch} size="sm" variant="outline">
						Clear search
					</Button>
				) : null
			}
			emptyMessage={isSearching ? "No matching cycles" : EMPTY_MESSAGES[status]}
			getLabel={getLabel}
			getRowId={getRowId}
			id="cycles"
			noun={ROW_NOUN}
			onOpen={open}
			openLabel="Open"
			paginationResetKey={status}
			renderItem={renderItem}
			toolbar={
				<>
					<SearchInput
						onValueChange={setSearch}
						placeholder="Search cycles..."
						value={search}
					/>
					<CountFilter
						label="Filter by status"
						onValueChange={changeStatus}
						options={FILTERS.map((filter) => ({
							...filter,
							count: cycles.filter((cycle) =>
								matchesPeriod(filter.value, cycle)
							).length,
						}))}
						value={status}
					/>
				</>
			}
		/>
	);
}

/** Without a next cycle, new expenses would have no plan or categories. */
function NextCycleReminder({ cycles }: { cycles: CycleRow[] }) {
	const ending = findEndingCycle(cycles);
	if (ending === undefined) {
		return null;
	}
	// The form suggests the same dates and name.
	const nextName = format(suggestCycleDates(cycles).from, "MMMM yyyy");
	const daysLeft = ending ? getDaysLeft(ending) : 0;
	let title = "No cycle covers today";
	if (ending) {
		title =
			daysLeft === 1
				? `${ending.name} ends today`
				: `${ending.name} has ${countDays(daysLeft)} left`;
	}
	return (
		<Alert
			className="sm:has-[>svg]:grid-cols-[calc(var(--spacing)*4)_1fr_auto]"
			role="status"
		>
			<CalendarClock />
			<AlertTitle>{title}</AlertTitle>
			<AlertDescription>
				{ending
					? "There's no cycle after it yet."
					: "Expenses you add now have no budget until you create one."}
			</AlertDescription>
			<Button
				asChild
				className="col-start-2 max-sm:mt-2 max-sm:justify-self-start sm:col-start-3 sm:row-span-2 sm:row-start-1 sm:self-center"
				size="sm"
				variant="outline"
			>
				<Link href="/cycles/new">Create {nextName}</Link>
			</Button>
		</Alert>
	);
}

function CyclesPageContent() {
	const cycles = useCycleRows();

	let content: ReactNode;
	if (cycles === undefined) {
		content = (
			<div className="flex flex-col gap-4">
				<Skeleton className="h-10 w-full max-w-sm" />
				<Skeleton className="h-64 w-full rounded-lg" />
			</div>
		);
	} else if (cycles.length === 0) {
		content = (
			<EmptyState
				action={
					<Button asChild>
						<Link href="/cycles/new">Create your first cycle</Link>
					</Button>
				}
				description="A cycle is the month, pay period or trip you want to track."
				icon={<Calendar className="size-8" />}
				title="No cycles yet"
			/>
		);
	} else {
		content = (
			<div className="flex flex-col gap-4">
				<NextCycleReminder cycles={cycles} />
				<CyclesTable cycles={cycles} />
			</div>
		);
	}

	return (
		<div className="space-y-8 py-3">
			<div className="flex items-center justify-between gap-4">
				<div className="flex items-center gap-4">
					<Button asChild size="icon" variant="ghost">
						<Link aria-label="Back to dashboard" href="/dashboard">
							<ChevronLeft className="h-5 w-5" />
						</Link>
					</Button>
					<div>
						<h1 className="font-bold text-3xl tracking-tight">Cycles</h1>
						<p className="text-muted-foreground text-sm max-sm:hidden">
							See what you planned and spent in each period.
						</p>
					</div>
				</div>
				<Button asChild className="max-sm:size-9 max-sm:has-[>svg]:px-0">
					<Link href="/cycles/new">
						<Plus data-icon="inline-start" />
						<span className="max-sm:sr-only">New cycle</span>
					</Link>
				</Button>
			</div>

			{content}
		</div>
	);
}

export default function CyclesPage() {
	return (
		<Suspense>
			<CyclesPageContent />
		</Suspense>
	);
}
