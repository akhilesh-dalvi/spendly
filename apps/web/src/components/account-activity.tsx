import type { api } from "@spendly/backend/convex/_generated/api";
import type { PaginationStatus } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { format, parseISO } from "date-fns";
import {
	Banknote,
	Calendar,
	LoaderCircle,
	ReceiptText,
	Shapes,
	StickyNote,
	Wallet,
} from "lucide-react";
import { useCallback, useMemo } from "react";
import { ActionSourceIndicator } from "@/components/action-source-indicator";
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
import { formatAccountMoney, formatTransactionType } from "@/lib/accounts";

type AccountTransaction = FunctionReturnType<
	typeof api.accounts.listTransactionsPaginated
>["page"][number];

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

function TransactionSource({
	transaction,
}: {
	transaction: AccountTransaction;
}) {
	return (
		<ActionSourceIndicator action="recorded" source={transaction.source} />
	);
}

/**
 * An account's ledger, newest first. Each balance follows from the row below
 * it and older entries load in parts, so it offers no sorting or search.
 */
export function AccountActivity({
	currency,
	onLoadMore,
	status,
	transactions,
}: {
	currency: string;
	onLoadMore: () => void;
	status: PaginationStatus;
	transactions: AccountTransaction[];
}) {
	const hasMore = status !== "Exhausted";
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
				cell: ({ row }) => formatDay(row.original),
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
						<span
							className="truncate text-muted-foreground"
							title={getOwnNote(row.original)}
						>
							{getOwnNote(row.original) || "-"}
						</span>
					</div>
				),
				enableSorting: false,
				grow: true,
				header: "Note",
				icon: StickyNote,
				id: "note",
				width: 150,
			},
			{
				cell: ({ row }) => getType(row.original),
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
					<span className="text-muted-foreground tabular-nums">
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
		[formatChange, formatMoney]
	);
	const renderItem = useCallback(
		(transaction: AccountTransaction) => {
			const note = getOwnNote(transaction);
			return (
				<>
					<ItemMedia>
						<span className="flex size-6 shrink-0 items-center justify-center rounded-md border bg-background">
							<ReceiptText className="size-4" />
						</span>
					</ItemMedia>
					<ItemContent className="min-w-0 gap-0.5">
						<div className="flex items-center justify-between gap-3">
							<ItemTitle className="min-w-0 gap-1.5">
								<TransactionSource transaction={transaction} />
								<span className="truncate">{note || getType(transaction)}</span>
							</ItemTitle>
							<span className="shrink-0 font-medium tabular-nums">
								{formatChange(transaction.amount)}
							</span>
						</div>
						<div className="flex items-center justify-between gap-3 text-muted-foreground text-xs">
							<ItemDescription className="text-xs">
								{note ? `${getType(transaction)} · ` : null}
								{formatDay(transaction)}
							</ItemDescription>
							<span className="shrink-0 tabular-nums">
								{formatMoney(transaction.balanceAfter)} balance
							</span>
						</div>
					</ItemContent>
				</>
			);
		},
		[formatChange, formatMoney]
	);

	if (transactions.length === 0) {
		return (
			<EmptyState
				description="Activity will appear here as the balance changes."
				icon={<ReceiptText className="size-7" />}
				title="No activity yet"
			/>
		);
	}
	return (
		<div className="flex flex-col gap-4">
			<DataTable
				columns={columns}
				data={transactions}
				getRowId={getRowId}
				id="account-activity"
				isPaged={false}
				noun={{ one: "entry", other: hasMore ? "latest entries" : "entries" }}
				renderItem={renderItem}
				toolbar={<h2 className="px-3 font-semibold leading-9">Activity</h2>}
			/>
			{hasMore ? (
				<Button
					className="self-center"
					disabled={status === "LoadingMore"}
					onClick={onLoadMore}
					variant="outline"
				>
					{status === "LoadingMore" ? (
						<LoaderCircle className="animate-spin" data-icon="inline-start" />
					) : null}
					Load 50 more
				</Button>
			) : null}
		</div>
	);
}
