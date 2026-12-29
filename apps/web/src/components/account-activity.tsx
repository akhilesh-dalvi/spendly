import { api } from "@spendly/backend/convex/_generated/api";
import { withBalancesByDate } from "@spendly/backend/convex/domain/ledgerBalances";
import { type PaginationStatus, useConvex } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { format, parseISO } from "date-fns";
import {
	ArrowDownLeft,
	ArrowUpRight,
	Banknote,
	Calendar,
	Flag,
	LoaderCircle,
	type LucideIcon,
	ReceiptText,
	Shapes,
	SlidersHorizontal,
	StickyNote,
	Wallet,
} from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useState,
} from "react";
import { toast } from "sonner";
import { ActionSourceIndicator } from "@/components/action-source-indicator";
import { DateFilter } from "@/components/date-filter";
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
import { ToolbarButton } from "@/components/ui/toolbar-button";
import { useSavedSearch } from "@/hooks/use-saved-search";
import { formatAccountMoney, formatTransactionType } from "@/lib/accounts";
import { dateRangeError, type FilterDateRange } from "@/lib/date-range";
import { reportError } from "@/lib/report-error";
import { cn } from "@/lib/utils";

type AccountTransaction = FunctionReturnType<
	typeof api.accounts.listTransactionsPaginated
>["page"][number];

const TYPES = [
	"expense",
	"transfer_in",
	"transfer_out",
	"manual_adjustment",
	"opening_balance",
] as const satisfies AccountTransaction["type"][];
const TYPE_ICONS = {
	expense: ReceiptText,
	manual_adjustment: SlidersHorizontal,
	opening_balance: Flag,
	transfer_in: ArrowDownLeft,
	transfer_out: ArrowUpRight,
} as const satisfies Record<AccountTransaction["type"], LucideIcon>;
const filterParsers = {
	from: parseAsString.withDefault(""),
	through: parseAsString.withDefault(""),
	type: parseAsStringLiteral(TYPES),
};
const filterUrlKeys = { from: "from", through: "to", type: "type" };
const filterKeys = ["from", "through", "type"] as const;
/** How many more entries to load at a time; a search goes through them faster. */
const LOAD_STEP = 50;
const SEARCH_STEP = 100;

const ROW_NOUN = { one: "entry", other: "entries" };

const getRowId = (transaction: AccountTransaction) => transaction._id;
const getType = (transaction: AccountTransaction) =>
	formatTransactionType(transaction.type);
const formatDay = (transaction: AccountTransaction) =>
	format(parseISO(transaction.date), "MMM d, yyyy");

/** A note worth showing; some entries only repeat their type, e.g. openings. */
function getOwnNote(transaction: AccountTransaction) {
	return transaction.note === getType(transaction)
		? undefined
		: transaction.note;
}

/** Where a transfer went or came from, such as "to Savings". */
const getDirection = ({ otherAccount, type }: AccountTransaction) =>
	otherAccount &&
	`${type === "transfer_in" ? "from" : "to"} ${otherAccount.name}`;
/** What an entry is, naming the other account of a transfer. */
function getKind(transaction: AccountTransaction) {
	const direction = getDirection(transaction);
	return direction ? `Transfer ${direction}` : getType(transaction);
}

const canOpen = (transaction: AccountTransaction) =>
	Boolean(transaction.expenseId ?? transaction.otherAccount);
/** What names an entry: its note or, without one, what it is. */
const getName = (transaction: AccountTransaction) =>
	getOwnNote(transaction) || getKind(transaction);
/** The direction of a transfer whose name is its note. */
const getAside = (transaction: AccountTransaction) =>
	getOwnNote(transaction) ? getDirection(transaction) : undefined;
const getNameClass = (transaction: AccountTransaction) =>
	cn(
		"truncate font-medium",
		canOpen(transaction) && "underline underline-offset-4"
	);
const getFullName = (transaction: AccountTransaction) =>
	[getName(transaction), getAside(transaction)].filter(Boolean).join(" · ");
const getLabel = (transaction: AccountTransaction) =>
	`${getFullName(transaction)}, ${formatDay(transaction)}`;

/**
 * Opens an entry's expense, or the other account of a transfer. Entries outlive
 * their expense, so it may be gone.
 */
function useOpenEntry() {
	const convex = useConvex();
	const router = useRouter();
	return useCallback(
		async ({ expenseId, otherAccount }: AccountTransaction) => {
			if (otherAccount) {
				router.push(`/accounts/${otherAccount._id}`);
				return;
			}
			if (!expenseId) {
				return;
			}
			try {
				await convex.query(api.expenses.get, { expenseId });
				router.push(`/expenses/${expenseId}`);
			} catch (error) {
				if (error instanceof ConvexError && error.data === "NOT_FOUND") {
					toast.info("This expense was deleted");
					return;
				}
				reportError(error, { feature: "accounts", operation: "open" });
				toast.error("Failed to open the expense");
			}
		},
		[convex, router]
	);
}

function matchesSearch(transaction: AccountTransaction, search: string) {
	return [
		transaction.note,
		getType(transaction),
		getKind(transaction),
		transaction.date,
		formatDay(transaction),
		Math.abs(transaction.amount),
	]
		.join(" ")
		.toLowerCase()
		.includes(search.trim().toLowerCase());
}

/**
 * The filters in the URL. An expense opens over this page at its own address,
 * without them, so they are held until it closes to keep the reader's place.
 */
function useUrlFilters(accountId: string) {
	const [urlFilters, setFilters] = useQueryStates(filterParsers, {
		history: "push",
		scroll: false,
		shallow: true,
		urlKeys: filterUrlKeys,
	});
	const isCovered = usePathname() !== `/accounts/${accountId}`;
	const searchParams = useSearchParams();
	const [kept, setKept] = useState(urlFilters);
	const [isHeld, setIsHeld] = useState(false);
	if (isCovered) {
		if (!isHeld) {
			setIsHeld(true);
		}
	} else if (isHeld) {
		// The filters follow the URL a moment late once the page is back.
		const hasCaughtUp = filterKeys.every(
			(key) =>
				(urlFilters[key] ?? "") === (searchParams.get(filterUrlKeys[key]) ?? "")
		);
		if (hasCaughtUp) {
			setIsHeld(false);
		}
	} else if (filterKeys.some((key) => kept[key] !== urlFilters[key])) {
		setKept(urlFilters);
	}
	return [isCovered || isHeld ? kept : urlFilters, setFilters] as const;
}

function useActivityFilters(accountId: string) {
	const [search, setSearch] = useSavedSearch(`account-activity:${accountId}`);
	const [{ from, through, type }, setFilters] = useUrlFilters(accountId);
	const changeType = useCallback(
		(next: string) => {
			setFilters({ type: TYPES.find((option) => option === next) ?? null });
		},
		[setFilters]
	);
	const changeDates = useCallback(
		(range: FilterDateRange) => {
			setFilters(range);
		},
		[setFilters]
	);
	const clear = useCallback(() => {
		setFilters(null);
		setSearch("");
	}, [setFilters, setSearch]);
	const isFiltered = Boolean(from || through || type);
	return {
		changeDates,
		changeSearch: setSearch,
		changeType,
		clear,
		from,
		isFiltered,
		isNarrowed: isFiltered || search.trim() !== "",
		search,
		through,
		type,
	};
}

type ActivityFilters = ReturnType<typeof useActivityFilters>;

/**
 * The entries that match. Older ones load only when these do not fill the pages
 * asked for, so a search still covers the whole ledger.
 */
function useMatchingTransactions({
	filters: { from, isNarrowed, search, through, type },
	onLoadMore,
	status,
	transactions,
}: {
	filters: ActivityFilters;
	onLoadMore: (count: number) => void;
	status: PaginationStatus;
	transactions: AccountTransaction[];
}) {
	const [rowsWanted, setRowsWanted] = useState(0);
	const dateError = dateRangeError({ from, through });
	const matches = useMemo(
		() =>
			dateError
				? []
				: transactions.filter(
						(transaction) =>
							(!type || transaction.type === type) &&
							(!from || transaction.date >= from) &&
							(!through || transaction.date <= through) &&
							matchesSearch(transaction, search)
					),
		[dateError, from, search, through, transactions, type]
	);
	const oldest = transactions.at(-1);
	// Entries come newest first, so nothing older can fall in the range either.
	const isPastRange = Boolean(from && oldest && oldest.date < from);
	const hasOlder = status !== "Exhausted" && !isPastRange && !dateError;
	const needsOlder = hasOlder && matches.length < rowsWanted;
	useEffect(() => {
		if (needsOlder && status === "CanLoadMore") {
			onLoadMore(isNarrowed ? SEARCH_STEP : LOAD_STEP);
		}
	}, [isNarrowed, needsOlder, onLoadMore, status]);
	return {
		dateError,
		hasOlder,
		isLooking: needsOlder && isNarrowed,
		matches,
		setRowsWanted,
	};
}

function ActivityToolbar({ filters }: { filters: ActivityFilters }) {
	const { changeDates, changeSearch, changeType, clear, isFiltered } = filters;
	const { search, type } = filters;
	return (
		<>
			<SearchInput
				onValueChange={changeSearch}
				placeholder="Search activity..."
				value={search}
			/>
			<SelectFilter
				allLabel="All types"
				icon={Shapes}
				label="Type"
				name={type ? formatTransactionType(type) : ""}
				onValueChange={changeType}
				removeLabel="Remove type filter"
				value={type ?? ""}
			>
				<SelectGroup>
					{TYPES.map((option) => (
						<SelectItem key={option} value={option}>
							{formatTransactionType(option)}
						</SelectItem>
					))}
				</SelectGroup>
			</SelectFilter>
			<DateFilter onChange={changeDates} value={filters} />
			{isFiltered ? (
				<ToolbarButton onClick={clear}>Clear all</ToolbarButton>
			) : null}
		</>
	);
}

function LookingFurther() {
	return (
		<p
			className="flex items-center justify-center gap-2 text-muted-foreground text-sm"
			role="status"
		>
			<LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
			Looking through older entries…
		</p>
	);
}

function TransactionSource({
	transaction,
}: {
	transaction: AccountTransaction;
}) {
	return (
		<ActionSourceIndicator action="recorded" source={transaction.source} />
	);
}

function Aside({ transaction }: { transaction: AccountTransaction }) {
	const aside = getAside(transaction);
	return aside ? (
		<span className="text-muted-foreground"> · {aside}</span>
	) : null;
}

/**
 * An account's ledger, newest first. Each balance adds up to the one above it,
 * and older entries load in parts, so it offers no sorting. Expenses open, and
 * transfers lead to the other account; the rest have nothing more to show.
 */
export function AccountActivity({
	accountId,
	actions,
	currency,
	currentBalance,
	onLoadMore,
	status,
	transactions: recorded,
}: {
	accountId: string;
	/** What adds an entry, such as a transfer. */
	actions: ReactNode;
	currency: string;
	currentBalance: number;
	onLoadMore: (count: number) => void;
	status: PaginationStatus;
	transactions: AccountTransaction[];
}) {
	// Before any filter, as each balance depends on every newer entry.
	const transactions = useMemo(
		() => withBalancesByDate(recorded, currentBalance),
		[currentBalance, recorded]
	);
	const filters = useActivityFilters(accountId);
	const { clear, from, search, through, type } = filters;
	const { dateError, hasOlder, isLooking, matches, setRowsWanted } =
		useMatchingTransactions({ filters, onLoadMore, status, transactions });
	const openEntry = useOpenEntry();
	const currentId = transactions[0]?._id;
	const formatMoney = useCallback(
		(amount: number) => formatAccountMoney(amount, currency),
		[currency]
	);
	const formatChange = useCallback(
		(amount: number) => `${amount > 0 ? "+" : ""}${formatMoney(amount)}`,
		[formatMoney]
	);
	const columns = useMemo<DataTableColumn<AccountTransaction>[]>(
		() => [
			{
				cell: ({ row }) => (
					<span className="text-muted-foreground">
						{formatDay(row.original)}
					</span>
				),
				enableSorting: false,
				header: "Date",
				icon: Calendar,
				id: "date",
				width: 128,
			},
			{
				cell: ({ row }) => (
					<div className="flex items-center gap-1.5">
						<TransactionSource transaction={row.original} />
						<span className="truncate" title={getFullName(row.original)}>
							<span className={getNameClass(row.original)}>
								{getName(row.original)}
							</span>
							<Aside transaction={row.original} />
						</span>
					</div>
				),
				enableSorting: false,
				grow: true,
				header: "Description",
				icon: StickyNote,
				id: "note",
				width: 150,
			},
			{
				cell: ({ row }) => (
					<span className="text-muted-foreground">{getType(row.original)}</span>
				),
				enableSorting: false,
				header: "Type",
				icon: Shapes,
				id: "type",
				width: 164,
			},
			{
				align: "right",
				cell: ({ row }) => (
					<span className="font-medium tabular-nums">
						{formatChange(row.original.amount)}
					</span>
				),
				enableSorting: false,
				header: "Amount",
				icon: Banknote,
				id: "amount",
				width: 136,
			},
			{
				align: "right",
				cell: ({ row }) => (
					<span
						className={cn(
							"tabular-nums",
							row.original._id === currentId && "font-semibold"
						)}
					>
						{formatMoney(row.original.balanceAfter)}
					</span>
				),
				enableSorting: false,
				header: "Balance",
				icon: Wallet,
				id: "balance",
				width: 136,
			},
		],
		[currentId, formatChange, formatMoney]
	);
	const renderItem = useCallback(
		(transaction: AccountTransaction) => {
			const note = getOwnNote(transaction);
			const TypeIcon = TYPE_ICONS[transaction.type];
			return (
				<>
					<ItemMedia>
						<span className="flex size-6 shrink-0 items-center justify-center rounded-md border bg-background">
							<TypeIcon className="size-4" />
						</span>
					</ItemMedia>
					<ItemContent className="min-w-0 gap-0.5">
						<div className="flex items-center justify-between gap-3">
							<ItemTitle className="min-w-0 gap-1.5">
								<TransactionSource transaction={transaction} />
								<span className={getNameClass(transaction)}>
									{getName(transaction)}
								</span>
							</ItemTitle>
							<span className="shrink-0 font-medium tabular-nums">
								{formatChange(transaction.amount)}
							</span>
						</div>
						<div className="flex items-center justify-between gap-3 text-muted-foreground text-xs">
							<ItemDescription className="text-xs">
								{/* One line: a long account name gives way to the date. */}
								<span className="flex">
									{note ? (
										<>
											<span className="truncate first-letter:uppercase">
												{getDirection(transaction) ?? getType(transaction)}
											</span>
											<span className="shrink-0 whitespace-pre"> · </span>
										</>
									) : null}
									<span className="shrink-0">{formatDay(transaction)}</span>
								</span>
							</ItemDescription>
							<span
								className={cn(
									"shrink-0 tabular-nums",
									transaction._id === currentId &&
										"font-semibold text-foreground"
								)}
							>
								{formatMoney(transaction.balanceAfter)} balance
							</span>
						</div>
					</ItemContent>
				</>
			);
		},
		[currentId, formatChange, formatMoney]
	);

	return (
		<section className="flex flex-col gap-4">
			<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
				<h2 className="font-bold text-xl tracking-tight">Activity</h2>
				{/* Without icons they share one line on a phone. */}
				<div className="flex flex-wrap gap-2 max-sm:w-full max-sm:*:flex-1 max-sm:[&_svg]:hidden">
					{actions}
				</div>
			</div>
			{transactions.length === 0 ? (
				<EmptyState
					description="Activity will appear here as the balance changes."
					icon={<ReceiptText className="size-7" />}
					title="No activity yet"
				/>
			) : (
				<DataTable
					canOpen={canOpen}
					columns={columns}
					data={matches}
					emptyAction={
						<Button onClick={clear} size="sm" variant="outline">
							Clear filters
						</Button>
					}
					emptyMessage={dateError ?? "No matching entries"}
					getLabel={getLabel}
					getRowId={getRowId}
					hasMore={hasOlder}
					id="account-activity"
					noun={ROW_NOUN}
					onOpen={openEntry}
					onRowsWanted={setRowsWanted}
					openLabel="Open"
					paginationResetKey={JSON.stringify([search, type, from, through])}
					placeholder={
						isLooking && matches.length === 0 ? (
							<div className="flex min-h-32 items-center justify-center">
								<LookingFurther />
							</div>
						) : undefined
					}
					renderItem={renderItem}
					toolbar={<ActivityToolbar filters={filters} />}
				/>
			)}
			{isLooking && matches.length > 0 ? <LookingFurther /> : null}
		</section>
	);
}
