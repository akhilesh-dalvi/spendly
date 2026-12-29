"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Doc, Id } from "@spendly/backend/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import {
	ChevronLeft,
	Ellipsis,
	Pencil,
	Plus,
	Receipt,
	Trash2,
} from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { createSerializer, parseAsString, parseAsStringLiteral } from "nuqs";
import { Suspense, use, useCallback, useMemo, useRef, useState } from "react";
import { ActionSourceIndicator } from "@/components/action-source-indicator";
import { AdjacentLink } from "@/components/adjacent-link";
import { BudgetSummary } from "@/components/budget-summary";
import { CycleCategories } from "@/components/cycle-categories";
import { DeleteCycleDialog } from "@/components/delete-cycle-dialog";
import { ExpenseList } from "@/components/expense-list";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCurrency } from "@/hooks/use-currency";
import { useDeleteCycle } from "@/hooks/use-delete-cycle";
import { defineUrlFilters, useUrlFilters } from "@/hooks/use-url-filters";
import {
	countDays,
	describePace,
	formatCycleDates,
	getAdjacentCycles,
	getCycleLength,
	getCyclePeriod,
} from "@/lib/cycle-dates";

type Cycle = Doc<"expense_cycles">;
type Expenses = ReturnType<typeof useQuery<typeof api.expenses.list>>;

const TABS = ["categories", "expenses"] as const;
type Tab = (typeof TABS)[number];

const urlFilters = defineUrlFilters(
	{
		tab: parseAsStringLiteral(TABS).withDefault("categories"),
		type: parseAsString.withDefault("all"),
	},
	{ tab: "tab", type: "type" }
);
const toSearch = createSerializer(urlFilters.parsers, {
	urlKeys: urlFilters.urlKeys,
});

function CycleDetailLoading() {
	return (
		<div className="flex flex-col gap-8 py-3">
			<div className="flex items-center gap-4">
				<Skeleton className="size-9 rounded-md" />
				<div className="flex flex-col gap-2">
					<Skeleton className="h-9 w-52" />
					<Skeleton className="h-4 w-32" />
				</div>
			</div>
			<Skeleton className="h-64 rounded-lg" />
		</div>
	);
}

function CycleNotFoundState() {
	return (
		<div className="flex h-full flex-col items-center justify-center gap-4">
			<h1 className="font-bold text-2xl">Cycle not found</h1>
			<Button asChild>
				<Link href="/cycles">Back to Cycles</Link>
			</Button>
		</div>
	);
}

/** Changes to the cycle itself, rather than to the money spent in it. */
function CycleMenu({
	cycle,
	onDelete,
}: {
	cycle: Cycle;
	onDelete: () => void;
}) {
	const [isConfirming, setIsConfirming] = useState(false);
	const trigger = useRef<HTMLButtonElement>(null);
	const confirmDelete = useCallback(() => setIsConfirming(true), []);
	const focusTrigger = useCallback((event: Event) => {
		event.preventDefault();
		trigger.current?.focus();
	}, []);
	return (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button
						aria-label="More actions"
						ref={trigger}
						size="icon-sm"
						variant="outline"
					>
						<Ellipsis />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end">
					<DropdownMenuGroup>
						<DropdownMenuItem asChild>
							<Link href={`/cycles/${cycle._id}/edit`}>
								<Pencil />
								Edit cycle
							</Link>
						</DropdownMenuItem>
						<DropdownMenuItem onSelect={confirmDelete} variant="destructive">
							<Trash2 />
							Delete
						</DropdownMenuItem>
					</DropdownMenuGroup>
				</DropdownMenuContent>
			</DropdownMenu>
			<DeleteCycleDialog
				cycleId={cycle._id}
				name={cycle.name}
				onCloseAutoFocus={focusTrigger}
				onDelete={onDelete}
				onOpenChange={setIsConfirming}
				open={isConfirming}
			/>
		</>
	);
}

/** Today belongs to the current cycle; any other one is named in the link. */
const getNewExpenseLink = (cycle: Cycle) =>
	getCyclePeriod(cycle) === "current"
		? ("/expenses/new" as const)
		: (`/expenses/new?cycle=${cycle._id}` as const);

function CycleExpenses({
	cycleId,
	expenses,
}: {
	cycleId: Id<"expense_cycles">;
	/** All of the cycle's, whatever the filters show. */
	expenses: Expenses;
}) {
	const scope = useMemo(() => ({ cycleId }), [cycleId]);
	if (expenses === undefined) {
		return <Skeleton className="h-64 rounded-lg" />;
	}
	return expenses.length > 0 ? (
		<ExpenseList path={`/cycles/${cycleId}`} scope={scope} />
	) : (
		<EmptyState
			description="Expenses dated in this cycle will appear here."
			icon={<Receipt className="size-7" />}
			title="No expenses yet"
		/>
	);
}

/** Adds to the list that is showing. */
function AddButton({ cycle, tab }: { cycle: Cycle; tab: Tab }) {
	const isExpenses = tab === "expenses";
	return (
		<Button asChild className="max-sm:size-9 max-sm:has-[>svg]:px-0">
			<Link
				href={
					isExpenses
						? getNewExpenseLink(cycle)
						: `/categories/new?id=${cycle._id}`
				}
			>
				<Plus data-icon="inline-start" />
				<span className="max-sm:sr-only">
					{isExpenses ? "Add expense" : "Add category"}
				</span>
			</Link>
		</Button>
	);
}

function CycleDetail({ cycleId }: { cycleId: Id<"expense_cycles"> }) {
	const { format } = useCurrency();
	const { deleteCycle, isDeleting } = useDeleteCycle(cycleId);
	const [filters, setFilters] = useUrlFilters(`/cycles/${cycleId}`, urlFilters);
	const args = isDeleting ? "skip" : { cycleId };
	const cycle = useQuery(api.cycles.get, args);
	const summary = useQuery(api.aggregations.getCycleSummary, args);
	const expenses = useQuery(api.expenses.list, args);
	const previousSpending = useQuery(
		api.aggregations.getHistoricalCategoryStats,
		isDeleting ? "skip" : { currentCycleId: cycleId }
	);
	const cycles = useQuery(api.cycles.list);
	const changeTab = useCallback(
		(value: string) => {
			const tab = TABS.find((name) => name === value);
			if (tab) {
				setFilters({ tab });
			}
		},
		[setFilters]
	);
	const changeType = useCallback(
		(type: string) => {
			setFilters({ type });
		},
		[setFilters]
	);

	if (cycle === null) {
		return <CycleNotFoundState />;
	}
	if (cycle === undefined || summary === undefined || cycles === undefined) {
		return <CycleDetailLoading />;
	}

	const { nextCycle, previousCycle } = getAdjacentCycles(cycles, cycleId);
	const search = toSearch(filters);
	const period = getCyclePeriod(cycle);
	const isPlanOnly = period === "upcoming" && summary.totalSpent === 0;

	return (
		<div className="@container flex flex-col gap-8 py-3">
			<header className="flex @2xl:flex-row flex-col @2xl:items-center @2xl:justify-between gap-6">
				<div className="flex min-w-0 items-start gap-2 sm:items-center sm:gap-4">
					<Button asChild size="icon" variant="ghost">
						<Link aria-label="Back to cycles" href="/cycles">
							<ChevronLeft />
						</Link>
					</Button>
					<div className="flex min-w-0 flex-col gap-1 max-sm:flex-1">
						<div className="flex items-start gap-3 max-sm:justify-between">
							<h1 className="wrap-break-word min-w-0 font-bold text-2xl tracking-tight sm:text-3xl">
								{cycle.name}
							</h1>
							<div className="flex shrink-0 gap-2 sm:mt-0.5">
								<ButtonGroup>
									<AdjacentLink
										direction="previous"
										href={
											previousCycle &&
											(`/cycles/${previousCycle._id}${search}` as Route)
										}
										label="Previous cycle"
										title={previousCycle?.name}
									/>
									<AdjacentLink
										direction="next"
										href={
											nextCycle &&
											(`/cycles/${nextCycle._id}${search}` as Route)
										}
										label="Next cycle"
										title={nextCycle?.name}
									/>
								</ButtonGroup>
								<CycleMenu cycle={cycle} onDelete={deleteCycle} />
							</div>
						</div>
						<div className="flex flex-wrap items-center gap-2 text-muted-foreground text-sm">
							<ActionSourceIndicator
								action={(cycle.revision ?? 1) > 1 ? "changed" : "added"}
								source={cycle.lastModifiedSource ?? cycle.createdSource}
							/>
							<p>
								{formatCycleDates(cycle)} · {countDays(getCycleLength(cycle))}
							</p>
							<StatusBadge status={period} />
						</div>
					</div>
				</div>

				<BudgetSummary
					format={format}
					isPlanOnly={isPlanOnly}
					note={describePace(
						cycle,
						summary.totalPlanned - summary.totalSpent,
						format
					)}
					planned={summary.totalPlanned}
					spent={summary.totalSpent}
				/>
			</header>

			<Tabs className="gap-4" onValueChange={changeTab} value={filters.tab}>
				<div className="flex items-center justify-between gap-4">
					<TabsList>
						<TabsTrigger value="categories">Categories</TabsTrigger>
						<TabsTrigger value="expenses">Expenses</TabsTrigger>
					</TabsList>
					<AddButton cycle={cycle} tab={filters.tab} />
				</div>
				<TabsContent value="categories">
					<CycleCategories
						cycleId={cycleId}
						isPlanOnly={isPlanOnly}
						onTypeChange={changeType}
						period={period}
						previous={previousSpending}
						stats={summary.categoryStats}
						type={filters.type}
					/>
				</TabsContent>
				<TabsContent value="expenses">
					<CycleExpenses cycleId={cycleId} expenses={expenses} />
				</TabsContent>
			</Tabs>
		</div>
	);
}

export default function CycleDetailPage({
	params,
}: {
	params: Promise<{ id: string }>;
}) {
	// `useParams` would turn into the id of an expense opened over this page.
	const { id } = use(params);
	return (
		<Suspense>
			<CycleDetail cycleId={id as Id<"expense_cycles">} key={id} />
		</Suspense>
	);
}
