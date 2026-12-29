"use client";

import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import {
	ChevronDown,
	EyeOff,
	History,
	Layers,
	Plus,
	Shapes,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import {
	type BudgetAmounts,
	getBudgetColumns,
	LeftAmount,
	SpentAmount,
} from "@/components/budget-columns";
import { CategoryIcon } from "@/components/category-icon";
import { CountFilter } from "@/components/count-filter";
import { UNCATEGORIZED } from "@/components/expense-filters";
import { SelectFilter } from "@/components/select-filter";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import type { DataTableColumn } from "@/components/ui/data-table-columns";
import { EmptyState } from "@/components/ui/empty-state";
import {
	ItemContent,
	ItemDescription,
	ItemMedia,
	ItemTitle,
} from "@/components/ui/item";
import { SearchInput } from "@/components/ui/search-input";
import { SelectGroup, SelectItem } from "@/components/ui/select";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import { useCurrency } from "@/hooks/use-currency";
import { useSavedSearch } from "@/hooks/use-saved-search";
import type { CyclePeriod } from "@/lib/cycle-dates";
import { cn } from "@/lib/utils";

const ALL = "all";
const NO_TYPE = "none";
/** More types than this are shortened: on a phone they'd push the table away. */
const MAX_SHOWN_TYPES = 4;

interface CategoryStat {
	categoryId: Id<"categories"> | string;
	icon: string | null;
	isHidden: boolean;
	name: string;
	planned: number | null;
	spent: number;
	typeColor: string | null;
	typeId: string | null;
	typeName: string | null;
}

interface CategoryRow extends BudgetAmounts {
	icon: string;
	id: string;
	isHidden: boolean;
	/** Spent in the cycle before, by the category of the same name. */
	lastSpent?: number;
	name: string;
	spent: number;
	typeColor?: string;
	typeKey: string;
	typeName?: string;
}

interface PreviousSpending {
	cycleName: string;
	stats: Record<string, number>;
}

const NOUN = { one: "category", other: "categories" };
const getRowId = (category: CategoryRow) => category.id;
const getLabel = (category: CategoryRow) => category.name;

function toRow(
	stat: CategoryStat,
	period: CyclePeriod,
	previous: PreviousSpending | null | undefined
): CategoryRow {
	const planned = stat.planned || undefined;
	const isCategory = stat.categoryId !== UNCATEGORIZED;
	return {
		icon: stat.icon || "📦",
		id: stat.categoryId,
		isHidden: stat.isHidden,
		lastSpent: isCategory ? previous?.stats[stat.name] : undefined,
		left: planned === undefined ? undefined : planned - stat.spent,
		name: stat.name,
		period,
		planned,
		spent: stat.spent,
		typeColor: stat.typeColor ?? undefined,
		typeKey: stat.typeId ?? NO_TYPE,
		typeName: stat.typeId ? (stat.typeName ?? undefined) : undefined,
	};
}

/** Largest first: by what was spent or, before the cycle starts, planned. */
const bySize = (key: "planned" | "spent") => (a: CategoryRow, b: CategoryRow) =>
	(b[key] ?? -1) - (a[key] ?? -1);

interface TypeTotals {
	count: number;
	planned: number;
	spent: number;
}

interface TypeGroup extends TypeTotals {
	color?: string;
	label: string;
	value: string;
}

/** Every type in use and what its categories add up to, largest first. */
function getTypeGroups(categories: CategoryRow[], key: "planned" | "spent") {
	const groups = new Map<string, TypeGroup>();
	for (const category of categories) {
		const group = groups.get(category.typeKey) ?? {
			color: category.typeColor,
			count: 0,
			label: category.typeName ?? "No type",
			planned: 0,
			spent: 0,
			value: category.typeKey,
		};
		group.count += 1;
		group.planned += category.planned ?? 0;
		group.spent += category.spent;
		groups.set(category.typeKey, group);
	}
	return [...groups.values()].sort(
		(a, b) => b[key] - a[key] || a.label.localeCompare(b.label)
	);
}

const addGroups = (groups: TypeGroup[]): TypeTotals =>
	groups.reduce(
		(total, { count, planned, spent }) => ({
			count: total.count + count,
			planned: total.planned + planned,
			spent: total.spent + spent,
		}),
		{ count: 0, planned: 0, spent: 0 }
	);

function TypeDot({ color }: { color: string | undefined }) {
	return (
		<span
			aria-hidden="true"
			className="size-2 shrink-0 rounded-full bg-muted-foreground"
			style={{ backgroundColor: color }}
		/>
	);
}

/** Says in words what a type spent and has left; the plan itself is a hint. */
function TypeAmounts({
	format,
	isPlanOnly,
	totals: { count, planned, spent },
}: {
	format: (amount: number) => string;
	isPlanOnly: boolean;
	totals: TypeTotals;
}) {
	const left = planned - spent;
	const categories = `${count} ${count === 1 ? NOUN.one : NOUN.other}`;
	let status = "No budget planned";
	if (planned > 0) {
		status = `${format(Math.abs(left))} ${left < 0 ? "over" : "left"}`;
	}
	return (
		<dd>
			<Tooltip>
				<TooltipTrigger className="flex cursor-default flex-col items-start rounded-sm text-left text-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring">
					<span className="font-medium">
						{format(isPlanOnly ? planned : spent)}{" "}
						<span className="font-normal">
							{isPlanOnly ? "planned" : "spent"}
						</span>
					</span>
					{isPlanOnly ? null : (
						<span
							className={cn(
								"text-xs",
								left < 0 && planned > 0
									? "text-foreground"
									: "text-muted-foreground"
							)}
						>
							{status}
						</span>
					)}
				</TooltipTrigger>
				<TooltipContent side="bottom" sideOffset={4}>
					{planned > 0
						? `${format(planned)} planned across ${categories}`
						: `No budget planned for ${categories}`}
				</TooltipContent>
			</Tooltip>
		</dd>
	);
}

/** How the money divides between types: what was spent or, before that, planned. */
function TypeSplit({
	format,
	groups,
	isPlanOnly,
}: {
	format: (amount: number) => string;
	groups: TypeGroup[];
	isPlanOnly: boolean;
}) {
	const [isExpanded, setIsExpanded] = useState(false);
	const toggle = useCallback(() => setIsExpanded((expanded) => !expanded), []);
	const isLong = groups.length > MAX_SHOWN_TYPES;
	// The last place goes to the rest together, so nothing is left out.
	const shown =
		isLong && !isExpanded ? groups.slice(0, MAX_SHOWN_TYPES - 1) : groups;
	const rest = groups.slice(shown.length);
	return (
		<dl
			aria-label={isPlanOnly ? "Plan by type" : "Spending by type"}
			className="grid @2xl:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] grid-cols-2 gap-x-4 gap-y-3"
		>
			{shown.map((group) => (
				<div className="flex min-w-0 flex-col gap-0.5" key={group.value}>
					<dt className="flex items-center gap-2 text-muted-foreground text-sm">
						<TypeDot color={group.color} />
						<span className="truncate" title={group.label}>
							{group.label}
						</span>
					</dt>
					<TypeAmounts format={format} isPlanOnly={isPlanOnly} totals={group} />
				</div>
			))}
			{isLong ? (
				<div className="flex min-w-0 flex-col gap-0.5">
					<dt className="flex items-center gap-2 text-muted-foreground text-sm">
						<Button
							aria-expanded={isExpanded}
							className="relative h-5 gap-1 p-0 font-normal after:absolute after:-inset-2 has-[>svg]:px-0"
							onClick={toggle}
							variant="link"
						>
							{isExpanded ? "Show fewer" : `${rest.length} more`}
							<ChevronDown className={cn(isExpanded && "rotate-180")} />
						</Button>
					</dt>
					{isExpanded ? null : (
						<TypeAmounts
							format={format}
							isPlanOnly={isPlanOnly}
							totals={addGroups(rest)}
						/>
					)}
				</div>
			) : null}
		</dl>
	);
}

/** Every type side by side or, once they no longer fit, in a menu. */
function TypeFilter({
	count,
	groups,
	onValueChange,
	value,
}: {
	/** How many categories there are of any type. */
	count: number;
	groups: TypeGroup[];
	onValueChange: (type: string) => void;
	value: string;
}) {
	const change = useCallback(
		(type: string) => onValueChange(type || ALL),
		[onValueChange]
	);
	if (groups.length <= MAX_SHOWN_TYPES) {
		return (
			<CountFilter
				label="Filter by type"
				onValueChange={onValueChange}
				options={[{ count, label: "All", value: ALL }, ...groups]}
				value={value}
			/>
		);
	}
	return (
		<SelectFilter
			allLabel="All types"
			icon={Layers}
			label="Type"
			name={groups.find((group) => group.value === value)?.label ?? ""}
			onValueChange={change}
			removeLabel="Remove type filter"
			value={value === ALL ? "" : value}
		>
			<SelectGroup>
				{groups.map((group) => (
					<SelectItem key={group.value} value={group.value}>
						{group.label}{" "}
						<span className="text-muted-foreground tabular-nums">
							{group.count}
						</span>
					</SelectItem>
				))}
			</SelectGroup>
		</SelectFilter>
	);
}

function HiddenMark({ isHidden }: { isHidden: boolean }) {
	return isHidden ? (
		<span
			className="shrink-0 text-muted-foreground"
			title="Hidden from dashboard"
		>
			<EyeOff aria-hidden="true" className="size-3.5" />
			<span className="sr-only">Hidden from dashboard</span>
		</span>
	) : null;
}

/** What the plan can be compared with, in the phone's list. */
function LastSpent({
	amount,
	format,
}: {
	amount: number | undefined;
	format: (amount: number) => string;
}) {
	return amount === undefined ? null : (
		<span className="shrink-0 tabular-nums">{format(amount)} last cycle</span>
	);
}

function getColumns(
	formatMoney: (amount: number) => string,
	previousCycleName: string | undefined,
	isPlanOnly: boolean
): DataTableColumn<CategoryRow>[] {
	const budgetColumns = getBudgetColumns<CategoryRow>(formatMoney, {
		hasPlanTotals: true,
		leftWidth: 148,
	});
	return [
		{
			accessorKey: "name",
			cell: ({ row }) => (
				<div className="flex items-center gap-2">
					<CategoryIcon
						color={row.original.typeColor}
						icon={row.original.icon}
					/>
					<span className="truncate font-medium" title={row.original.name}>
						{row.original.name}
					</span>
					<HiddenMark isHidden={row.original.isHidden} />
				</div>
			),
			grow: true,
			header: "Category",
			icon: Shapes,
			id: "category",
			sortingFn: "text",
			width: 184,
		},
		{
			accessorFn: (category) => category.typeName,
			cell: ({ row }) =>
				row.original.typeName ? (
					<span className="flex items-center gap-2">
						<TypeDot color={row.original.typeColor} />
						<span className="truncate">{row.original.typeName}</span>
					</span>
				) : (
					<span className="text-muted-foreground">-</span>
				),
			header: "Type",
			icon: Layers,
			id: "type",
			sortingFn: "text",
			sortUndefined: "last",
			width: 120,
		},
		// With nothing spent, the plan is what can be compared with last time.
		...(isPlanOnly
			? budgetColumns
					.filter(({ id }) => id === "planned")
					.map((column) => ({ ...column, hasTableOnlyFooter: false }))
			: budgetColumns),
		{
			accessorKey: "lastSpent",
			align: "right",
			cell: ({ row }) => (
				<span
					className="text-muted-foreground tabular-nums"
					title={previousCycleName && `Spent in ${previousCycleName}`}
				>
					{row.original.lastSpent === undefined
						? "-"
						: formatMoney(row.original.lastSpent)}
				</span>
			),
			header: "Last cycle",
			icon: History,
			id: "last-cycle",
			sortingFn: "basic",
			sortLabels: { asc: "Lowest last cycle", desc: "Highest last cycle" },
			sortUndefined: "last",
			width: 148,
		},
	];
}

/** What each category planned and spent, to see where the money went. */
export function CycleCategories({
	cycleId,
	isPlanOnly,
	onTypeChange,
	period,
	previous,
	stats,
	type,
}: {
	cycleId: Id<"expense_cycles">;
	/** The cycle hasn't started and nothing is spent ahead of it. */
	isPlanOnly: boolean;
	onTypeChange: (type: string) => void;
	period: CyclePeriod;
	previous: PreviousSpending | null | undefined;
	stats: CategoryStat[];
	/** The type to narrow to; "all", or one this cycle doesn't use, shows all. */
	type: string;
}) {
	const router = useRouter();
	const { format: formatMoney } = useCurrency();
	const [search, setSearch] = useSavedSearch(`cycle-categories:${cycleId}`);
	const clearSearch = useCallback(() => setSearch(""), [setSearch]);
	const sortKey = period === "upcoming" ? "planned" : "spent";
	const defaultSort = useMemo(() => ({ desc: true, id: sortKey }), [sortKey]);
	// Money spent ahead of a cycle counts against its plan as if it had started.
	const amountsPeriod =
		period === "upcoming" && !isPlanOnly ? "current" : period;
	const categories = useMemo(
		() =>
			stats
				.map((stat) => toRow(stat, amountsPeriod, previous))
				.sort(bySize(sortKey)),
		[stats, amountsPeriod, previous, sortKey]
	);
	const types = useMemo(
		() => getTypeGroups(categories, sortKey),
		[categories, sortKey]
	);
	/** With a single type there is nothing to divide or narrow. */
	const hasTypes = types.length > 1;
	const pickedType = types.some(({ value }) => value === type) ? type : ALL;
	const visibleCategories = useMemo(() => {
		const text = search.trim().toLowerCase();
		return categories.filter(
			(category) =>
				(pickedType === ALL || category.typeKey === pickedType) &&
				category.name.toLowerCase().includes(text)
		);
	}, [categories, pickedType, search]);
	const tableId = isPlanOnly ? "cycle-plan" : "cycle-categories";
	const previousCycleName = previous?.cycleName;
	const columns = useMemo(
		() => getColumns(formatMoney, previousCycleName, isPlanOnly),
		[formatMoney, isPlanOnly, previousCycleName]
	);
	const open = useCallback(
		({ id }: CategoryRow) =>
			router.push(
				id === UNCATEGORIZED
					? `/cycles/${cycleId}?tab=expenses&category=${UNCATEGORIZED}`
					: `/categories/${id}`
			),
		[cycleId, router]
	);
	const renderItem = useCallback(
		(category: CategoryRow) => (
			<>
				<ItemMedia>
					<CategoryIcon color={category.typeColor} icon={category.icon} />
				</ItemMedia>
				<ItemContent className="min-w-0 gap-0.5">
					<div className="flex items-center justify-between gap-3">
						<ItemTitle className="min-w-0 gap-1.5">
							<span className="truncate">{category.name}</span>
							<HiddenMark isHidden={category.isHidden} />
						</ItemTitle>
						{isPlanOnly ? (
							<span className="shrink-0 font-medium tabular-nums">
								{category.planned === undefined
									? "-"
									: formatMoney(category.planned)}
							</span>
						) : (
							<SpentAmount amounts={category} format={formatMoney} />
						)}
					</div>
					<div className="flex items-center justify-between gap-3 text-muted-foreground text-xs">
						<ItemDescription className="line-clamp-1 text-xs">
							{category.typeName ?? "No type"}
						</ItemDescription>
						{isPlanOnly ? (
							<LastSpent amount={category.lastSpent} format={formatMoney} />
						) : (
							<LeftAmount amounts={category} format={formatMoney} />
						)}
					</div>
				</ItemContent>
			</>
		),
		[formatMoney, isPlanOnly]
	);

	if (categories.length === 0) {
		return (
			<EmptyState
				action={
					<Button asChild variant="outline">
						<Link href={`/categories/new?id=${cycleId}`}>
							<Plus data-icon="inline-start" />
							Add your first category
						</Link>
					</Button>
				}
				description="Categories split this cycle's budget, such as rent and groceries."
				icon={<Shapes className="size-7" />}
				title="No categories yet"
			/>
		);
	}

	return (
		<div className="flex flex-col gap-4">
			{hasTypes ? (
				<TypeSplit
					format={formatMoney}
					groups={types}
					isPlanOnly={isPlanOnly}
				/>
			) : null}
			<DataTable
				columns={columns}
				data={visibleCategories}
				defaultSort={defaultSort}
				emptyAction={
					<Button onClick={clearSearch} size="sm" variant="outline">
						Clear search
					</Button>
				}
				emptyMessage="No matching categories"
				getLabel={getLabel}
				getRowId={getRowId}
				id={tableId}
				// The two views have their own columns, so each keeps its own layout.
				key={tableId}
				noun={NOUN}
				onOpen={open}
				openLabel="Open"
				paginationResetKey={`${pickedType}:${search}`}
				renderItem={renderItem}
				toolbar={
					<>
						<SearchInput
							onValueChange={setSearch}
							placeholder="Search categories..."
							value={search}
						/>
						{hasTypes ? (
							<TypeFilter
								count={categories.length}
								groups={types}
								onValueChange={onTypeChange}
								value={pickedType}
							/>
						) : null}
					</>
				}
			/>
		</div>
	);
}
