"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Doc, Id } from "@spendly/backend/convex/_generated/dataModel";
import { useQueries, useQuery } from "convex/react";
import { ArrowLeftRight, ChevronLeft, Plus } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";
import { CompareCategories } from "@/components/compare/compare-categories";
import { CompareCycleSelector } from "@/components/compare/compare-cycle-selector";
import { CompareSummary } from "@/components/compare/compare-summary";
import {
	type CycleSpending,
	compareCycles,
} from "@/components/compare/comparison";
import {
	type ChangePair,
	type CompareOptions,
	type CompareView,
	getCompareHref,
	getDefaultCycleIds,
	MAX_CYCLES,
	MIN_CYCLES,
	readSelection,
} from "@/components/compare/selection";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrency } from "@/hooks/use-currency";

type Cycle = Doc<"expense_cycles">;

function ComparisonSkeleton() {
	return (
		<div className="flex flex-col gap-8">
			<div className="flex flex-col gap-2">
				<Skeleton className="h-8 w-full max-w-xl" />
				<Skeleton className="h-5 w-full max-w-md" />
			</div>
			<div className="grid gap-3 sm:grid-cols-2">
				<Skeleton className="h-36 rounded-lg" />
				<Skeleton className="h-36 rounded-lg" />
			</div>
			<Skeleton className="h-64 rounded-md" />
		</div>
	);
}

/** Lines the cycles up once the totals of all of them are there. */
function useComparison(cycles: Cycle[], pair: ChangePair) {
	const queries = useMemo(
		() =>
			Object.fromEntries(
				cycles.map(({ _id }) => [
					_id,
					{ args: { cycleId: _id }, query: api.aggregations.getCycleSummary },
				])
			),
		[cycles]
	);
	const results: Record<string, CycleSpending | Error | undefined> =
		useQueries(queries);
	return useMemo(() => {
		const summaries: Record<string, CycleSpending> = {};
		for (const { _id } of cycles) {
			const result = results[_id];
			if (result === undefined || result instanceof Error) {
				return result;
			}
			summaries[_id] = result;
		}
		return compareCycles(cycles, summaries, pair);
	}, [cycles, pair, results]);
}

function ComparisonContent({
	cycles,
	onOptionsChange,
	options,
}: {
	cycles: Cycle[];
	onOptionsChange: (options: CompareOptions) => void;
	options: CompareOptions;
}) {
	const { format } = useCurrency();
	const comparison = useComparison(cycles, options);
	const changeView = useCallback(
		(view: CompareView) => onOptionsChange({ view }),
		[onOptionsChange]
	);
	if (comparison === undefined) {
		return <ComparisonSkeleton />;
	}
	if (comparison instanceof Error) {
		return (
			<EmptyState
				description="Choose the cycles again, or reload the page."
				title="Couldn't load these cycles"
			/>
		);
	}
	return (
		<>
			<CompareSummary comparison={comparison} format={format} />
			<CompareCategories
				comparison={comparison}
				format={format}
				onPairChange={onOptionsChange}
				onViewChange={changeView}
				view={options.view ?? "table"}
			/>
		</>
	);
}

/** The cycles in the address or, when it names none, the last two. */
function useSelectedCycles(cycles: Cycle[]) {
	const param = useSearchParams().get("cycles");
	return useMemo(() => {
		const { hasMissing, ids, isTooLong } =
			param === null
				? {
						hasMissing: false,
						ids: getDefaultCycleIds(cycles),
						isTooLong: false,
					}
				: readSelection(param, cycles);
		return {
			hasMissing,
			ids,
			isTooLong,
			selected: cycles.filter(({ _id }) => ids.includes(_id)),
		};
	}, [cycles, param]);
}

/** How the address asks to show the comparison. */
function useCompareOptions(): CompareOptions {
	const params = useSearchParams();
	const from = params.get("from") ?? undefined;
	const to = params.get("to") ?? undefined;
	const view = params.get("view") === "chart" ? "chart" : "table";
	return useMemo(() => ({ from, to, view }), [from, to, view]);
}

function ComparePageContent({ cycles }: { cycles: Cycle[] }) {
	const { hasMissing, ids, isTooLong, selected } = useSelectedCycles(cycles);
	const options = useCompareOptions();
	// Next follows the native history without a trip to the server, during
	// which a quick second choice would replace the first one.
	const changeSelection = useCallback(
		(next: Id<"expense_cycles">[]) =>
			window.history.pushState(null, "", getCompareHref(next, options)),
		[options]
	);
	const changeOptions = useCallback(
		(next: CompareOptions) =>
			window.history.pushState(
				null,
				"",
				getCompareHref(ids, { ...options, ...next })
			),
		[ids, options]
	);

	return (
		<div className="flex flex-col gap-8 py-3">
			<div className="flex flex-wrap items-center justify-between gap-4">
				<div className="flex items-center gap-4">
					<Button asChild size="icon" variant="ghost">
						<Link aria-label="Back to dashboard" href="/dashboard">
							<ChevronLeft className="h-5 w-5" />
						</Link>
					</Button>
					<div>
						<h1 className="font-bold text-3xl tracking-tight">Compare</h1>
						<p className="text-muted-foreground text-sm max-sm:hidden">
							See what changed between your cycles, and why.
						</p>
					</div>
				</div>
				{cycles.length < MIN_CYCLES ? null : (
					<CompareCycleSelector
						cycles={cycles}
						onChange={changeSelection}
						selectedIds={ids}
					/>
				)}
			</div>

			{hasMissing || isTooLong ? (
				<p className="text-muted-foreground text-sm" role="status">
					{hasMissing
						? "Some cycles in this link no longer exist, so they are left out."
						: `Only the first ${MAX_CYCLES} cycles in this link are compared.`}
				</p>
			) : null}
			{cycles.length < MIN_CYCLES ? (
				<EmptyState
					action={
						<Button asChild>
							<Link href="/cycles/new">
								<Plus data-icon="inline-start" />
								New cycle
							</Link>
						</Button>
					}
					description="Once you have two cycles, you can see what changed between them."
					icon={<ArrowLeftRight className="size-8" />}
					title="Nothing to compare yet"
				/>
			) : null}
			{cycles.length >= MIN_CYCLES && selected.length < MIN_CYCLES ? (
				<EmptyState
					description={
						selected.length === 1
							? `Choose another cycle to compare ${selected[0].name} with.`
							: `Choose ${MIN_CYCLES} to ${MAX_CYCLES} cycles to see what changed between them.`
					}
					icon={<ArrowLeftRight className="size-8" />}
					title="Choose cycles to compare"
				/>
			) : null}
			{selected.length >= MIN_CYCLES ? (
				<ComparisonContent
					cycles={selected}
					onOptionsChange={changeOptions}
					options={options}
				/>
			) : null}
		</div>
	);
}

export default function ComparePage() {
	const cycles = useQuery(api.cycles.list);
	return cycles === undefined ? (
		<div className="flex flex-col gap-8 py-3">
			<div className="flex items-center gap-4">
				<Skeleton className="size-9 rounded-md" />
				<Skeleton className="h-9 w-40" />
			</div>
			<ComparisonSkeleton />
		</div>
	) : (
		<ComparePageContent cycles={cycles} />
	);
}
