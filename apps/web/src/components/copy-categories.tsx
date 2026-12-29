import { api } from "@spendly/backend/convex/_generated/api";
import type { Doc, Id } from "@spendly/backend/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrency } from "@/hooks/use-currency";
import { getCyclePeriod } from "@/lib/cycle-dates";

type Cycle = Doc<"expense_cycles">;
type CycleId = Id<"expense_cycles">;
type CategoryId = Id<"categories">;
type Category = FunctionReturnType<typeof api.categories.list>[number];
type PlannedAmounts = Record<string, number | undefined>;

const NO_SOURCE = "none";
/** The likeliest to copy first. */
const PERIODS = [
	{ label: "Current", period: "current" },
	{ label: "Past", period: "past" },
	{ label: "Upcoming", period: "upcoming" },
] as const;

/** Most cycles repeat the one before, so that is what a new one starts from. */
const findPreviousCycle = (cycles: Cycle[], startDate: string | undefined) =>
	startDate === undefined
		? undefined
		: cycles
				.filter((cycle) => cycle.startDate < startDate)
				.sort((a, b) => b.startDate.localeCompare(a.startDate))[0];

/** Which categories and budgets a new cycle takes from an earlier one. */
export function useCategoryCopy(
	cycles: Cycle[] | undefined,
	startDate: string | undefined
) {
	const [chosenId, setChosenId] = useState<CycleId | null>();
	const sourceId =
		chosenId === undefined
			? findPreviousCycle(cycles ?? [], startDate)?._id
			: (chosenId ?? undefined);
	const categories = useQuery(
		api.categories.list,
		sourceId ? { cycleId: sourceId } : "skip"
	);
	const [readyId, setReadyId] = useState<CycleId>();
	const [selectedIds, setSelectedIds] = useState<CategoryId[]>([]);
	const [plannedAmounts, setPlannedAmounts] = useState<PlannedAmounts>({});
	const [withBudgets, setWithBudgets] = useState(true);
	const previousWithBudgets = useRef(true);

	useEffect(() => {
		if (!(sourceId && categories)) {
			return;
		}
		const isNewSource = readyId !== sourceId;
		const availableIds = new Set(categories.map(({ _id }) => _id));
		// Refreshes may remove unavailable choices, but never select new ones.
		setSelectedIds((previous) =>
			isNewSource
				? [...availableIds]
				: previous.filter((id) => availableIds.has(id))
		);
		const startsOver =
			isNewSource || previousWithBudgets.current !== withBudgets;
		setPlannedAmounts((previous) => {
			const next: PlannedAmounts = startsOver ? {} : { ...previous };
			for (const { _id, plannedAmount } of categories) {
				if (!Object.hasOwn(next, _id)) {
					next[_id] = withBudgets ? plannedAmount : undefined;
				}
			}
			return next;
		});
		previousWithBudgets.current = withBudgets;
		setReadyId(sourceId);
	}, [categories, readyId, sourceId, withBudgets]);

	const chooseSource = useCallback((value: string) => {
		setReadyId(undefined);
		setChosenId(value === NO_SOURCE ? null : (value as CycleId));
	}, []);
	const selectAll = useCallback(
		(isSelected: boolean) =>
			setSelectedIds(
				isSelected ? (categories ?? []).map(({ _id }) => _id) : []
			),
		[categories]
	);
	const select = useCallback(
		(id: CategoryId, isSelected: boolean) =>
			setSelectedIds((previous) =>
				isSelected
					? [...previous, id]
					: previous.filter((selectedId) => selectedId !== id)
			),
		[]
	);
	const plan = useCallback(
		(id: CategoryId, amount: number | undefined) =>
			setPlannedAmounts((previous) => ({ ...previous, [id]: amount })),
		[]
	);

	const isLoading =
		sourceId !== undefined &&
		(categories === undefined || readyId !== sourceId);
	return {
		/** What `cycles.create` needs to copy them. */
		args: {
			categoryPlannedOverrides:
				sourceId && selectedIds.length > 0
					? selectedIds.map((id) => ({
							id,
							plannedAmount: plannedAmounts[id],
						}))
					: undefined,
			copyCategoryIds: sourceId ? selectedIds : undefined,
			copyFromCycleId: sourceId,
			includePlannedAmounts: withBudgets,
		},
		categories: isLoading ? undefined : categories,
		chooseSource,
		isLoading,
		plan,
		plannedAmounts,
		select,
		selectAll,
		selectedIds,
		setWithBudgets,
		sourceId,
		withBudgets,
	};
}

type CategoryCopy = ReturnType<typeof useCategoryCopy>;

function CategoryRow({
	category,
	copy: { plan, plannedAmounts, select, selectedIds },
	currency,
}: {
	category: Category;
	copy: CategoryCopy;
	currency: string;
}) {
	const id = category._id;
	const isSelected = selectedIds.includes(id);
	const changeSelected = useCallback(
		(checked: boolean | "indeterminate") => select(id, checked === true),
		[id, select]
	);
	const changeAmount = useCallback(
		(amount: number | undefined) => plan(id, amount),
		[id, plan]
	);
	return (
		<li className="flex items-center justify-between gap-3 px-3 py-1.5">
			<div className="flex min-w-0 items-center gap-3">
				<Checkbox
					checked={isSelected}
					id={`category-${id}`}
					onCheckedChange={changeSelected}
				/>
				<Label className="min-w-0 font-normal" htmlFor={`category-${id}`}>
					{category.icon ? (
						<span aria-hidden="true">{category.icon}</span>
					) : null}
					<span className="truncate">{category.name}</span>
				</Label>
			</div>
			<div className="w-32 shrink-0">
				<CurrencyInput
					aria-label={`Planned amount for ${category.name} (${currency})`}
					currency={currency}
					disabled={!isSelected}
					onChange={changeAmount}
					placeholder="No budget"
					value={plannedAmounts[id]}
				/>
			</div>
		</li>
	);
}

function describeCopy(
	{ categories = [], plannedAmounts, selectedIds }: CategoryCopy,
	formatMoney: (amount: number) => string
) {
	const total = categories.length;
	const count = selectedIds.length;
	if (total === 0) {
		return "This cycle has no categories to copy.";
	}
	if (count === 0) {
		return "No categories will be copied.";
	}
	const planned = selectedIds.reduce(
		(sum, id) => sum + (plannedAmounts[id] ?? 0),
		0
	);
	const noun = total === 1 ? "category" : "categories";
	const share = count === total ? total : `${count} of ${total}`;
	return `${formatMoney(planned)} for ${share} ${noun}`;
}

function CopiedCategories({ copy }: { copy: CategoryCopy }) {
	const { currency, format } = useCurrency();
	const { categories, selectAll, selectedIds, setWithBudgets, withBudgets } =
		copy;
	const changeAll = useCallback(
		(checked: boolean | "indeterminate") => selectAll(checked === true),
		[selectAll]
	);
	const changeWithBudgets = useCallback(
		(checked: boolean | "indeterminate") => setWithBudgets(checked === true),
		[setWithBudgets]
	);
	if (categories === undefined) {
		return (
			// As tall as the summary, so that nothing below it moves.
			<p
				aria-live="polite"
				className="flex h-8 items-center text-muted-foreground text-sm"
			>
				Loading categories…
			</p>
		);
	}
	return (
		<Collapsible className="flex flex-col gap-2">
			<div className="flex min-h-8 items-center justify-between gap-3">
				<p
					aria-live="polite"
					className="text-muted-foreground text-sm tabular-nums"
				>
					{describeCopy(copy, format)}
				</p>
				{categories.length > 0 ? (
					<CollapsibleTrigger asChild>
						<Button
							className="-mr-3 [&[data-state=open]>svg]:rotate-180"
							size="sm"
							type="button"
							variant="ghost"
						>
							Change
							<ChevronDown data-icon="inline-end" />
						</Button>
					</CollapsibleTrigger>
				) : null}
			</div>
			<CollapsibleContent className="rounded-lg border">
				<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b bg-muted/30 px-3 py-2.5">
					<div className="flex items-center gap-3">
						<Checkbox
							checked={selectedIds.length === categories.length}
							id="select-all-categories"
							onCheckedChange={changeAll}
						/>
						<Label htmlFor="select-all-categories">All categories</Label>
					</div>
					<div className="flex items-center gap-3">
						<Checkbox
							checked={withBudgets}
							id="copy-budgets"
							onCheckedChange={changeWithBudgets}
						/>
						<Label htmlFor="copy-budgets">Copy budgets</Label>
					</div>
				</div>
				{/* Scrolls by itself, keeping the button that saves within reach.
				    `relative` holds the checkboxes' hidden inputs inside it. */}
				<ul className="relative max-h-60 divide-y overflow-y-auto [scrollbar-color:var(--border)_transparent] [scrollbar-width:thin]">
					{categories.map((category) => (
						<CategoryRow
							category={category}
							copy={copy}
							currency={currency}
							key={category._id}
						/>
					))}
				</ul>
			</CollapsibleContent>
		</Collapsible>
	);
}

/** Holds the place of `CopyCategories` until the cycles are known. */
function CopyCategoriesLoading() {
	return (
		<div className="flex flex-col gap-2">
			<p className="select-none font-medium text-sm leading-none">
				Categories and budgets
			</p>
			<Skeleton className="h-9 w-full" />
			<div className="flex h-8 items-center">
				<Skeleton className="h-4 w-48" />
			</div>
		</div>
	);
}

export function CopyCategories({
	copy,
	cycles,
}: {
	copy: CategoryCopy;
	/** Undefined while they load. */
	cycles: Cycle[] | undefined;
}) {
	if (cycles === undefined) {
		return <CopyCategoriesLoading />;
	}
	if (cycles.length === 0) {
		return null;
	}
	return (
		<div className="flex flex-col gap-2">
			<Label htmlFor="copy-from-cycle">Categories and budgets</Label>
			<Select
				onValueChange={copy.chooseSource}
				value={copy.sourceId ?? NO_SOURCE}
			>
				<SelectTrigger className="w-full min-w-0" id="copy-from-cycle">
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					<SelectItem value={NO_SOURCE}>Start without categories</SelectItem>
					{PERIODS.map(({ label, period }) => {
						const options = cycles.filter(
							(cycle) => getCyclePeriod(cycle) === period
						);
						return options.length > 0 ? (
							<SelectGroup key={period}>
								<SelectLabel>{label}</SelectLabel>
								{options.map((cycle) => (
									<SelectItem key={cycle._id} value={cycle._id}>
										Copy from {cycle.name}
									</SelectItem>
								))}
							</SelectGroup>
						) : null;
					})}
				</SelectContent>
			</Select>
			{copy.sourceId ? <CopiedCategories copy={copy} /> : null}
		</div>
	);
}
