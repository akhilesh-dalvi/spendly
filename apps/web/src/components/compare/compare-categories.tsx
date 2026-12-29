"use client";

import {
	ArrowUpDown,
	Calendar,
	ChartBar,
	ChartNoAxesColumn,
	Plus,
	Shapes,
	Table2,
} from "lucide-react";
import Link from "next/link";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import type { BudgetAmounts } from "@/components/budget-columns";
import { CategoryIcon } from "@/components/category-icon";
import { ChangePicker } from "@/components/compare/change-picker";
import { CompareCategoryDialog } from "@/components/compare/compare-category-dialog";
import {
	CompareChart,
	CompareChartKey,
} from "@/components/compare/compare-chart";
import {
	type ComparedAmounts,
	type ComparedCategory,
	type ComparedCycle,
	type Comparison,
	describeChange,
	hasOnlyPlan,
	isCounted,
	roundToCents,
} from "@/components/compare/comparison";
import { getMainAmount, PlanStatus } from "@/components/compare/plan-status";
import type { ChangePair, CompareView } from "@/components/compare/selection";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import type { DataTableColumn } from "@/components/ui/data-table-columns";
import { EmptyState } from "@/components/ui/empty-state";
import { ItemContent, ItemMedia, ItemTitle } from "@/components/ui/item";
import { SearchInput } from "@/components/ui/search-input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

type Format = (amount: number) => string;

const NOUN = { one: "category", other: "categories" };
const getRowId = (category: ComparedCategory) => category.key;
const getLabel = (category: ComparedCategory) => category.name;
const getCycleColumnId = (index: number) => `cycle-${index + 1}`;

/** Sized for the text, so that as many cycles as possible stay side by side. */
const CYCLE_COLUMN_WIDTH = 112;
const CELL_PADDING = 24;
/** The lines of a cell, named once per row beside the category. */
const LINES = ["Planned", "Spent", "Difference"] as const;
/** What was spent is the main figure, between the smaller two. */
const LINE_CLASSES = {
	Difference: "text-xs leading-4",
	Planned: "text-xs leading-4",
	Spent: "text-sm leading-5",
} as const;
const DIGIT_WIDTH = 7.7;

/** What was planned, spent and is left, always in that order: a line each. */
function BudgetCell({
	amounts: { left, planned, spent = 0 },
	format,
	isPlanOnly,
}: {
	amounts: Omit<BudgetAmounts, "period">;
	format: Format;
	/** Before a cycle starts there is nothing to say but its plan. */
	isPlanOnly: boolean;
}) {
	const hasLeft = left !== undefined && !isPlanOnly;
	const values = {
		Difference: hasLeft
			? `${format(Math.abs(left))} ${left < 0 ? "over" : "left"}`
			: "-",
		Planned: planned === undefined ? "No plan" : format(planned),
		Spent: isPlanOnly ? "-" : format(spent),
	};
	return (
		<dl className="text-muted-foreground tabular-nums">
			{LINES.map((line) => (
				<div className={LINE_CLASSES[line]} key={line}>
					<dt className="sr-only">{line}</dt>
					<dd
						className={cn(
							"font-normal",
							line === "Spent" && !isPlanOnly && "text-foreground",
							line === "Difference" && hasLeft && left < 0 && "text-foreground"
						)}
					>
						{values[line]}
					</dd>
				</div>
			))}
		</dl>
	);
}

function AmountCell({
	amounts,
	format,
}: {
	amounts: ComparedAmounts | undefined;
	format: Format;
}) {
	return amounts && getMainAmount(amounts) !== undefined ? (
		<BudgetCell
			amounts={amounts}
			format={format}
			isPlanOnly={hasOnlyPlan(amounts)}
		/>
	) : (
		<span className="text-muted-foreground">-</span>
	);
}

function ChangeCell({
	change = 0,
	format,
}: {
	change: number | undefined;
	format: Format;
}) {
	return change === 0 ? (
		<span className="text-muted-foreground">Same</span>
	) : (
		<span className="font-medium tabular-nums">
			{format(Math.abs(change))}{" "}
			<span className="font-normal text-muted-foreground text-xs">
				{change > 0 ? "more" : "less"}
			</span>
		</span>
	);
}

const sum = (
	rows: { original: ComparedCategory }[],
	getAmount: (category: ComparedCategory) => number | undefined
) => rows.reduce((total, row) => total + (getAmount(row.original) ?? 0), 0);

/** From what was spent, as adding up rounded averages would be cents off. */
function getAverage(
	rows: { original: ComparedCategory }[],
	cycles: ComparedCycle[]
) {
	const totals = cycles.flatMap((cycle, index) =>
		isCounted(cycle) ? sum(rows, ({ amounts }) => amounts[index]?.spent) : []
	);
	return roundToCents(
		totals.reduce((total, spent) => total + spent, 0) / totals.length
	);
}

function getCycleColumn(
	cycle: ComparedCycle,
	index: number,
	format: Format
): DataTableColumn<ComparedCategory> {
	// The total is the longest amount in the column.
	const total = Math.max(cycle.spent, cycle.planned ?? 0);
	const amountWidth = format(total).length * DIGIT_WIDTH + CELL_PADDING;
	const getAmount = ({ amounts }: ComparedCategory) =>
		getMainAmount(amounts[index]);
	return {
		accessorFn: getAmount,
		align: "right",
		cell: ({ row }) => (
			<AmountCell amounts={row.original.amounts[index]} format={format} />
		),
		footer: ({ table }) => {
			const { rows } = table.getFilteredRowModel();
			const planned = sum(rows, ({ amounts }) => amounts[index]?.planned);
			const spent = sum(rows, ({ amounts }) => amounts[index]?.spent);
			return (
				<BudgetCell
					amounts={
						planned > 0
							? { left: roundToCents(planned - spent), planned, spent }
							: { spent }
					}
					format={format}
					isPlanOnly={hasOnlyPlan(cycle)}
				/>
			);
		},
		hasTableOnlyFooter: true,
		header: cycle.shortName,
		icon: Calendar,
		id: getCycleColumnId(index),
		sortingFn: "basic",
		sortLabels: {
			asc: `Lowest in ${cycle.shortName}`,
			desc: `Highest in ${cycle.shortName}`,
		},
		sortUndefined: "last",
		width: Math.max(CYCLE_COLUMN_WIDTH, Math.ceil(amountWidth)),
	};
}

function getColumns(
	{ average, change, cycles }: Comparison,
	format: Format
): DataTableColumn<ComparedCategory>[] {
	const columns: DataTableColumn<ComparedCategory>[] = [
		{
			accessorKey: "name",
			cell: ({ row }) => (
				<div className="flex items-center gap-2">
					<CategoryIcon color={row.original.color} icon={row.original.icon} />
					<span className="truncate font-medium" title={row.original.name}>
						{row.original.name}
					</span>
					{/* Each cell repeats them for assistive technology. */}
					<div
						aria-hidden="true"
						className="ml-auto shrink-0 text-right text-muted-foreground"
					>
						{LINES.map((line) => (
							<p className={LINE_CLASSES[line]} key={line}>
								{line}
							</p>
						))}
					</div>
				</div>
			),
			grow: true,
			header: "Category",
			icon: Shapes,
			id: "category",
			sortingFn: "text",
			width: 212,
		},
		...cycles.map((cycle, index) => getCycleColumn(cycle, index, format)),
	];
	if (change !== undefined) {
		columns.push({
			accessorFn: (category) => Math.abs(category.change ?? 0),
			align: "right",
			cell: ({ row }) => (
				<ChangeCell change={row.original.change} format={format} />
			),
			footer: ({ table }) => (
				<ChangeCell
					change={roundToCents(
						sum(table.getFilteredRowModel().rows, (category) => category.change)
					)}
					format={format}
				/>
			),
			hasTableOnlyFooter: true,
			header: "Change",
			icon: ArrowUpDown,
			id: "change",
			sortingFn: "basic",
			sortLabels: {
				asc: "Smallest change first",
				desc: "Biggest change first",
			},
			width: 132,
		});
	}
	if (average !== undefined) {
		columns.push({
			accessorFn: (category) => category.average,
			align: "right",
			cell: ({ row }) => (
				<span className="text-muted-foreground tabular-nums">
					{format(row.original.average ?? 0)}
				</span>
			),
			footer: ({ table }) => (
				<span className="tabular-nums">
					{format(getAverage(table.getFilteredRowModel().rows, cycles))}
				</span>
			),
			hasTableOnlyFooter: true,
			header: "Average",
			icon: ChartNoAxesColumn,
			id: "average",
			sortingFn: "basic",
			sortLabels: { asc: "Lowest average", desc: "Highest average" },
			width: 126,
		});
	}
	return columns;
}

/** Exact amounts side by side, or bars that show a pattern at a glance. */
function ViewSwitch({
	onChange,
	view,
}: {
	onChange: (view: CompareView) => void;
	view: CompareView;
}) {
	const change = useCallback(
		(next: string) => {
			// Pressing the picked view again reports an empty value.
			if (next === "chart" || next === "table") {
				onChange(next);
			}
		},
		[onChange]
	);
	return (
		<ToggleGroup
			aria-label="View"
			onValueChange={change}
			size="sm"
			type="single"
			value={view}
			variant="outline"
		>
			<ToggleGroupItem value="table">
				<Table2 aria-hidden="true" />
				Table
			</ToggleGroupItem>
			<ToggleGroupItem value="chart">
				<ChartBar aria-hidden="true" />
				Chart
			</ToggleGroupItem>
		</ToggleGroup>
	);
}

/** Where the difference comes from: every category in every cycle. */
export function CompareCategories({
	comparison,
	format,
	onPairChange,
	onViewChange,
	view,
}: {
	comparison: Comparison;
	format: Format;
	onPairChange: (pair: ChangePair) => void;
	onViewChange: (view: CompareView) => void;
	view: CompareView;
}) {
	const { average, categories, change, cycles, from, to } = comparison;
	const [search, setSearch] = useState("");
	const clearSearch = useCallback(() => setSearch(""), []);
	const [openKey, setOpenKey] = useState<string>();
	const open = useCallback(({ key }: ComparedCategory) => setOpenKey(key), []);
	const close = useCallback(() => setOpenKey(undefined), []);
	const opened = categories.find(({ key }) => key === openKey);
	const columns = useMemo(
		() => getColumns(comparison, format),
		[comparison, format]
	);
	const hasChange = change !== undefined;
	const defaultSort = useMemo(
		() => (hasChange ? { desc: true, id: "change" } : undefined),
		[hasChange]
	);
	const visible = useMemo(() => {
		const text = search.trim().toLowerCase();
		return categories.filter(({ name }) => name.toLowerCase().includes(text));
	}, [categories, search]);
	const renderItem = useCallback(
		(category: ComparedCategory) => (
			<>
				<ItemMedia className="self-start">
					<CategoryIcon color={category.color} icon={category.icon} />
				</ItemMedia>
				<ItemContent className="min-w-0 gap-1">
					<ItemTitle className="min-w-0">
						<span className="truncate">{category.name}</span>
					</ItemTitle>
					{category.change === undefined ? null : (
						<p className="flex flex-wrap gap-x-3 text-xs tabular-nums">
							<span className="font-medium">
								{category.change === 0
									? "No change"
									: describeChange(category.change, format)}
							</span>
							{category.average === undefined ? null : (
								<span className="text-muted-foreground">
									{format(category.average)} average
								</span>
							)}
						</p>
					)}
					<dl className="flex flex-col gap-1.5 text-muted-foreground text-xs">
						{cycles.map((cycle, index) => {
							const amounts = category.amounts[index];
							const amount = getMainAmount(amounts);
							return (
								<div
									className="flex items-baseline justify-between gap-3"
									key={cycle.id}
								>
									<dt className="truncate">{cycle.shortName}</dt>
									<dd className="flex shrink-0 flex-col items-end">
										<span className="text-foreground text-sm leading-5 tabular-nums">
											{amount === undefined ? "-" : format(amount)}
										</span>
										{amounts && amount !== undefined ? (
											<PlanStatus
												amounts={amounts}
												category={category}
												format={format}
											/>
										) : null}
									</dd>
								</div>
							);
						})}
					</dl>
				</ItemContent>
			</>
		),
		[cycles, format]
	);
	// Each set of columns keeps a layout of its own.
	const tableId = `compare-${cycles.length}${hasChange ? "-change" : ""}${average === undefined ? "" : "-average"}`;

	const clear = (
		<Button onClick={clearSearch} size="sm" variant="outline">
			Clear search
		</Button>
	);
	const searchInput = (
		<SearchInput
			onValueChange={setSearch}
			placeholder="Search categories..."
			value={search}
		/>
	);

	let content: ReactNode;
	if (categories.length === 0) {
		content = (
			<EmptyState
				action={
					<Button asChild variant="outline">
						<Link href={`/categories/new?id=${cycles.at(-1)?.id ?? ""}`}>
							<Plus data-icon="inline-start" />
							Add categories
						</Link>
					</Button>
				}
				description="With categories you can see where the difference comes from."
				icon={<Shapes className="size-7" />}
				title="No categories in these cycles"
			/>
		);
	} else if (view === "chart") {
		content = (
			<>
				<div className="flex flex-wrap items-center justify-between gap-1 rounded-md border p-1.5">
					{searchInput}
					<CompareChartKey />
				</div>
				{visible.length === 0 ? (
					<EmptyState action={clear} title="No matching categories" />
				) : (
					<CompareChart
						categories={visible}
						comparison={comparison}
						format={format}
						onOpen={open}
					/>
				)}
			</>
		);
	} else {
		content = (
			<DataTable
				columns={columns}
				data={visible}
				defaultSort={defaultSort}
				emptyAction={clear}
				emptyMessage="No matching categories"
				getLabel={getLabel}
				getRowId={getRowId}
				id={tableId}
				key={tableId}
				noun={NOUN}
				onOpen={open}
				openLabel="Open"
				paginationResetKey={`${from?.id}:${to?.id}:${search}`}
				renderItem={renderItem}
				toolbar={searchInput}
			/>
		);
	}

	return (
		<section className="flex flex-col gap-4">
			<div className="flex flex-wrap items-center gap-x-4 gap-y-3">
				<h2 className="mr-auto font-bold text-xl tracking-tight">Categories</h2>
				{categories.length === 0 ? null : (
					<ViewSwitch onChange={onViewChange} view={view} />
				)}
				<ChangePicker comparison={comparison} onChange={onPairChange} />
			</div>
			{content}
			{opened ? (
				<CompareCategoryDialog
					category={opened}
					comparison={comparison}
					format={format}
					onClose={close}
				/>
			) : null}
		</section>
	);
}
