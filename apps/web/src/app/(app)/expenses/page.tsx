"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { Calendar, ChevronLeft, Plus } from "lucide-react";
import Link from "next/link";
import { parseAsNativeArrayOf, parseAsString, useQueryStates } from "nuqs";
import { type ReactNode, Suspense, useCallback, useMemo } from "react";
import { ExpenseLimitNotice } from "@/components/expense-limit-notice";
import { ExpenseTable } from "@/components/expense-table";
import { Loader } from "@/components/loader";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { SearchInput } from "@/components/ui/search-input";
import { useSavedSearch } from "@/hooks/use-saved-search";
import { exclusiveExpenseEndDate, expenseDateRangeError } from "./date-range";
import {
	type AccountFilterOption,
	ExpenseFilters,
	type ExpenseFilterValues,
	UNASSIGNED_ACCOUNT,
	UNCATEGORIZED,
} from "./expense-filters";

const filterParsers = {
	accountId: parseAsString.withDefault(""),
	categoryId: parseAsString.withDefault(""),
	cycleId: parseAsString.withDefault(""),
	from: parseAsString.withDefault(""),
	tagIds: parseAsNativeArrayOf(parseAsString),
	through: parseAsString.withDefault(""),
};
const filterUrlKeys = {
	accountId: "account",
	categoryId: "category",
	cycleId: "cycle",
	from: "from",
	tagIds: "tag",
	through: "to",
};

interface Filters extends ExpenseFilterValues {
	includeUncategorized: boolean;
}

function resolveAccountFilter(
	accounts: AccountFilterOption[] | undefined,
	value: string
) {
	const account = accounts?.find((option) => option._id === value);
	const unassigned = value === UNASSIGNED_ACCOUNT;
	return {
		account,
		unassigned,
		unavailable:
			accounts !== undefined && Boolean(value) && !unassigned && !account,
	};
}

function getExpenseQueryArgs(
	filters: Filters,
	accountId?: Id<"accounts">
): FunctionArgs<typeof api.expenses.list> {
	const args: FunctionArgs<typeof api.expenses.list> = {};
	if (filters.accountId === UNASSIGNED_ACCOUNT) {
		args.unassigned = true;
	} else if (accountId) {
		args.accountId = accountId;
	}
	if (filters.cycleId) {
		args.cycleId = filters.cycleId as Id<"expense_cycles">;
	}
	if (filters.categoryId && filters.categoryId !== UNCATEGORIZED) {
		args.categoryId = filters.categoryId as Id<"categories">;
	}
	if (filters.includeUncategorized) {
		args.uncategorized = true;
	}
	if (filters.tagIds.length > 0) {
		args.tagIds = filters.tagIds as Id<"tags">[];
	}
	if (filters.from) {
		args.startDate = filters.from;
	}
	if (filters.through && !expenseDateRangeError(filters)) {
		args.endDate = exclusiveExpenseEndDate(filters.through);
	}
	return args;
}

function otherExpenseFilterUnavailable(
	filters: Filters,
	cycles: { _id: string }[] | undefined,
	categories: { _id: string }[] | undefined,
	tags: { _id: string }[] | undefined
) {
	if (
		cycles &&
		filters.cycleId &&
		!cycles.some((cycle) => cycle._id === filters.cycleId)
	) {
		return true;
	}
	if (filters.categoryId && !filters.includeUncategorized) {
		if (!filters.cycleId) {
			return true;
		}
		if (
			categories &&
			!categories.some((category) => category._id === filters.categoryId)
		) {
			return true;
		}
	}
	return (
		tags !== undefined &&
		filters.tagIds.some((id) => !tags.some((tag) => tag._id === id))
	);
}

function EmptyExpenses({
	dateError,
	isFiltered,
	onClearDate,
	onClearFilters,
}: {
	dateError: string | null;
	isFiltered: boolean;
	onClearDate: () => void;
	onClearFilters: () => void;
}) {
	if (dateError) {
		return (
			<EmptyState
				action={
					<Button onClick={onClearDate} variant="outline">
						Clear date filter
					</Button>
				}
				className="border-0"
				description={dateError}
				title="Invalid date range"
			/>
		);
	}
	if (isFiltered) {
		return (
			<EmptyState
				action={
					<Button onClick={onClearFilters} variant="outline">
						Clear filters
					</Button>
				}
				className="border-0"
				description="Nothing matches the filters you have on."
				icon={<Calendar className="h-12 w-12" />}
				title="No expenses found"
			/>
		);
	}
	return (
		<EmptyState
			action={
				<Button asChild>
					<Link href="/expenses/new">
						<Plus className="mr-2 h-4 w-4" />
						Add Expense
					</Link>
				</Button>
			}
			className="border-0"
			description="Add your first expense to start your history."
			icon={<Calendar className="h-12 w-12" />}
			title="No expenses found"
		/>
	);
}

function ExpensesPageContent() {
	const [urlFilters, setFilters] = useQueryStates(filterParsers, {
		history: "push",
		scroll: false,
		shallow: true,
		urlKeys: filterUrlKeys,
	});
	const filters = useMemo(
		() => ({
			...urlFilters,
			includeUncategorized: urlFilters.categoryId === UNCATEGORIZED,
		}),
		[urlFilters]
	);
	const [globalSearch, setGlobalSearch] = useSavedSearch("expenses");

	const cycles = useQuery(api.cycles.list);
	const accounts = useQuery(api.accounts.list, { includeArchived: true });

	const tags = useQuery(api.tags.list);
	const selectedCycle = cycles?.find((cycle) => cycle._id === filters.cycleId);
	const categories = useQuery(
		api.categories.list,
		selectedCycle ? { cycleId: selectedCycle._id } : "skip"
	);
	const dateError = expenseDateRangeError(filters);
	const otherFilterUnavailable = otherExpenseFilterUnavailable(
		filters,
		cycles,
		categories,
		tags
	);
	const categoriesLoading = Boolean(selectedCycle) && categories === undefined;

	const { account: activeAccount, unavailable: accountFilterUnavailable } =
		useMemo(
			() => resolveAccountFilter(accounts, filters.accountId),
			[accounts, filters.accountId]
		);
	const expenseQueryArgs = useMemo(
		() => getExpenseQueryArgs(filters, activeAccount?._id),
		[activeAccount, filters]
	);

	const expenses = useQuery(
		api.expenses.list,
		!(accounts && cycles && tags) ||
			categoriesLoading ||
			accountFilterUnavailable ||
			otherFilterUnavailable ||
			dateError
			? "skip"
			: expenseQueryArgs
	);
	const visibleExpenses = useMemo(() => {
		if (!expenses) {
			return [];
		}
		if (!filters.includeUncategorized) {
			return expenses;
		}
		return expenses.filter((expense) => !expense.categoryId);
	}, [expenses, filters.includeUncategorized]);

	const changeFilters = useCallback(
		(change: Partial<ExpenseFilterValues>) => {
			setFilters(change);
		},
		[setFilters]
	);
	const resetFilters = useCallback(() => {
		setFilters(null);
		setGlobalSearch("");
	}, [setFilters, setGlobalSearch]);
	const clearSearch = useCallback(() => setGlobalSearch(""), [setGlobalSearch]);
	const clearAccount = useCallback(
		() => changeFilters({ accountId: "" }),
		[changeFilters]
	);
	const clearDateRange = useCallback(
		() => changeFilters({ from: "", through: "" }),
		[changeFilters]
	);

	if (accountFilterUnavailable) {
		return (
			<EmptyState
				action={
					<Button onClick={clearAccount} variant="outline">
						Clear account filter
					</Button>
				}
				description="This account could not be found in your accounts. Clear this filter to continue browsing expenses."
				title="Account filter unavailable"
			/>
		);
	}
	if (otherFilterUnavailable) {
		return (
			<EmptyState
				action={
					<Button onClick={resetFilters} variant="outline">
						Clear all filters
					</Button>
				}
				description="A selected cycle, category, or tag is unavailable. Clear filters to continue browsing expenses."
				title="Expense filter unavailable"
			/>
		);
	}
	if (!(accounts && cycles && tags)) {
		return (
			<div className="flex h-full w-full items-center justify-center">
				<Loader />
			</div>
		);
	}

	const options = { accounts, categories, cycles, tags };
	// Only the rows wait for a new filter, so an open filter menu stays open.
	let placeholder: ReactNode;
	if (dateError || visibleExpenses.length === 0) {
		placeholder =
			dateError || expenses ? (
				<EmptyExpenses
					dateError={dateError}
					isFiltered={Object.values(urlFilters).some(
						(value) => value.length > 0
					)}
					onClearDate={clearDateRange}
					onClearFilters={resetFilters}
				/>
			) : (
				<div className="flex min-h-64 items-center justify-center">
					<Loader />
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
						<h1 className="font-bold text-3xl tracking-tight">Expenses</h1>
						<p className="text-muted-foreground text-sm max-sm:hidden">
							Search and filter your expense history.
						</p>
					</div>
				</div>
				<Button asChild className="max-sm:size-9 max-sm:has-[>svg]:px-0">
					<Link href="/expenses/new">
						<Plus data-icon="inline-start" />
						<span className="max-sm:sr-only">Add Expense</span>
					</Link>
				</Button>
			</div>

			<ExpenseLimitNotice count={expenses?.length ?? 0}>
				Showing up to 500 expenses. Narrow your filters to see fewer results.
				Totals cover loaded expenses only.
			</ExpenseLimitNotice>
			<ExpenseTable
				expenses={visibleExpenses}
				onClearSearch={clearSearch}
				paginationResetKey={JSON.stringify(urlFilters)}
				placeholder={placeholder}
				search={globalSearch}
				toolbar={
					<>
						<SearchInput
							onValueChange={setGlobalSearch}
							placeholder="Search expenses..."
							value={globalSearch}
						/>
						<ExpenseFilters
							onChange={changeFilters}
							onClear={resetFilters}
							options={options}
							values={filters}
						/>
					</>
				}
			/>
		</div>
	);
}

function ExpensesPageLoading() {
	return (
		<div className="flex h-full w-full items-center justify-center">
			<Loader />
		</div>
	);
}

export default function ExpensesPage() {
	return (
		<Suspense fallback={<ExpensesPageLoading />}>
			<ExpensesPageContent />
		</Suspense>
	);
}
