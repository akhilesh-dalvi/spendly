"use client";

import { format, isThisYear, parseISO } from "date-fns";
import {
	Banknote,
	Calendar,
	Shapes,
	StickyNote,
	Tag,
	Wallet,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useCallback, useMemo } from "react";
import { AccountTypeIcon } from "@/components/account-type-icon";
import {
	type ActionSource,
	ActionSourceIndicator,
} from "@/components/action-source-indicator";
import { TagBadge } from "@/components/tag-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import type { DataTableColumn } from "@/components/ui/data-table-columns";
import {
	ItemContent,
	ItemDescription,
	ItemMedia,
	ItemTitle,
} from "@/components/ui/item";
import { useCurrency } from "@/hooks/use-currency";

export interface ExpenseRow {
	_id: string;
	accountName?: string | null;
	accountTypeColor?: string | null;
	accountTypeIcon?: string | null;
	accountTypeName?: string | null;
	amount: number;
	categoryIcon?: string | null;
	categoryId?: string | null;
	categoryName?: string | null;
	categoryTypeColor?: string | null;
	createdSource?: ActionSource;
	date: string;
	lastModifiedSource?: ActionSource;
	revision?: number;
	spentOn?: string | null;
	tagNames?: string[];
}

interface ExpenseTableProps {
	expenses: ExpenseRow[];
	onClearSearch: () => void;
	paginationResetKey?: string;
	placeholder?: ReactNode;
	search: string;
	/** Off where every row shares one category, such as the category page. */
	showCategory?: boolean;
	toolbar: ReactNode;
}

/** Every list of expenses arrives newest first. */
const DEFAULT_SORT = { desc: true, id: "date" };
const NOUN = { one: "expense", other: "expenses" };
const MAX_TABLE_TAGS = 2;
const MAX_LIST_TAGS = 1;
const getRowId = (expense: ExpenseRow) => expense._id;
// Expense dates are calendar days; `new Date()` would shift them by timezone.
const formatDay = (date: string) => format(parseISO(date), "MMM d, yyyy");
/** Drops the current year to save room in the list. */
const formatShortDay = (date: string) => {
	const day = parseISO(date);
	return format(day, isThisYear(day) ? "MMM d" : "MMM d, yyyy");
};
const getCategoryName = (expense: ExpenseRow) =>
	expense.categoryName || "Uncategorized";

function NoValue() {
	return <span className="text-muted-foreground">-</span>;
}

function CategoryIcon({ expense }: { expense: ExpenseRow }) {
	const color = expense.categoryTypeColor;
	return (
		<span
			className="flex size-6 shrink-0 items-center justify-center rounded-md border bg-background text-xs"
			style={
				color
					? { backgroundColor: `${color}15`, borderColor: `${color}30` }
					: undefined
			}
		>
			{expense.categoryId ? expense.categoryIcon || "📦" : "❓"}
		</span>
	);
}

function AccountCell({ expense }: { expense: ExpenseRow }) {
	if (!expense.accountName) {
		return <NoValue />;
	}
	const label = [expense.accountName, expense.accountTypeName]
		.filter(Boolean)
		.join(" · ");
	return (
		<div className="flex items-center gap-2" title={label}>
			<span
				className="flex shrink-0 text-muted-foreground [&_svg]:size-4"
				style={
					expense.accountTypeColor
						? { color: expense.accountTypeColor }
						: undefined
				}
			>
				<AccountTypeIcon iconKey={expense.accountTypeIcon} />
			</span>
			{/* The type wraps out of sight when the name needs the whole line. */}
			<span className="flex h-5 min-w-0 flex-wrap gap-x-2 overflow-hidden">
				<span className="max-w-full truncate">{expense.accountName}</span>
				{expense.accountTypeName ? (
					<span className="text-muted-foreground text-xs leading-5">
						{expense.accountTypeName}
					</span>
				) : null}
			</span>
		</div>
	);
}

function ExpenseSource({ expense }: { expense: ExpenseRow }) {
	return (
		<ActionSourceIndicator
			action={(expense.revision ?? 1) > 1 ? "updated" : "added"}
			source={expense.lastModifiedSource ?? expense.createdSource}
		/>
	);
}

function ExpenseTags({ limit, names }: { limit: number; names: string[] }) {
	const visible = names.slice(0, limit);
	const hidden = names.slice(visible.length);
	return (
		<div className="flex gap-1">
			{visible.map((name) => (
				<TagBadge key={name} name={name} />
			))}
			{hidden.length > 0 ? (
				<Badge
					className="rounded-md"
					title={hidden.join(", ")}
					variant="secondary"
				>
					+{hidden.length}
				</Badge>
			) : null}
		</div>
	);
}

function ExpenseItem({
	amount,
	expense,
	showCategory,
}: {
	amount: string;
	expense: ExpenseRow;
	showCategory: boolean;
}) {
	const details = [
		formatShortDay(expense.date),
		showCategory ? getCategoryName(expense) : null,
		expense.accountName,
	].filter(Boolean);
	return (
		<>
			{showCategory ? (
				<ItemMedia>
					<CategoryIcon expense={expense} />
				</ItemMedia>
			) : null}
			<ItemContent className="min-w-0 gap-0.5">
				<div className="flex items-center justify-between gap-3">
					<ItemTitle className="min-w-0 gap-1.5">
						<ExpenseSource expense={expense} />
						<span className="truncate">{expense.spentOn || "No note"}</span>
					</ItemTitle>
					<span className="shrink-0 font-medium tabular-nums">{amount}</span>
				</div>
				<div className="flex items-center justify-between gap-3">
					<ItemDescription className="line-clamp-1 text-wrap break-all text-xs">
						{details.join(" · ")}
					</ItemDescription>
					{expense.tagNames?.length ? (
						<div className="max-w-1/2 shrink-0">
							<ExpenseTags limit={MAX_LIST_TAGS} names={expense.tagNames} />
						</div>
					) : null}
				</div>
			</ItemContent>
		</>
	);
}

/** The one expense table: any list of expenses reads and behaves the same. */
export function ExpenseTable({
	expenses,
	onClearSearch,
	paginationResetKey,
	placeholder,
	search,
	showCategory = true,
	toolbar,
}: ExpenseTableProps) {
	const router = useRouter();
	const { format: formatCurrency } = useCurrency();

	const columns = useMemo<DataTableColumn<ExpenseRow>[]>(() => {
		const categoryColumn: DataTableColumn<ExpenseRow> = {
			accessorFn: getCategoryName,
			cell: ({ row }) => (
				<div className="flex items-center gap-2">
					<CategoryIcon expense={row.original} />
					<span className="truncate font-medium">
						{getCategoryName(row.original)}
					</span>
				</div>
			),
			header: "Category",
			icon: Shapes,
			id: "category",
			sortingFn: "text",
			width: 156,
		};
		return [
			{
				accessorKey: "date",
				cell: ({ row }) => formatDay(row.original.date),
				header: "Date",
				icon: Calendar,
				id: "date",
				sortingFn: "basic",
				sortLabels: { asc: "Oldest first", desc: "Newest first" },
				width: 128,
			},
			...(showCategory ? [categoryColumn] : []),
			{
				accessorFn: (expense) => expense.accountName ?? undefined,
				cell: ({ row }) => <AccountCell expense={row.original} />,
				grow: true,
				header: "Account",
				icon: Wallet,
				id: "account",
				sortingFn: "text",
				sortUndefined: "last",
				width: 130,
			},
			{
				accessorFn: (expense) => expense.spentOn ?? undefined,
				cell: ({ row }) => (
					<div className="flex items-center gap-1.5">
						<ExpenseSource expense={row.original} />
						<span
							className="truncate text-muted-foreground"
							title={row.original.spentOn ?? undefined}
						>
							{row.original.spentOn || "-"}
						</span>
					</div>
				),
				enableSorting: false,
				grow: true,
				header: "Note",
				icon: StickyNote,
				id: "note",
				width: 130,
			},
			{
				accessorFn: (expense) => expense.tagNames?.join(", "),
				cell: ({ row }) =>
					row.original.tagNames?.length ? (
						<ExpenseTags limit={MAX_TABLE_TAGS} names={row.original.tagNames} />
					) : (
						<NoValue />
					),
				enableSorting: false,
				header: "Tags",
				icon: Tag,
				id: "tags",
				width: 164,
			},
			// Last, so amounts and their total line up along the right edge.
			{
				accessorKey: "amount",
				align: "right",
				cell: ({ row }) => (
					<span className="font-medium tabular-nums">
						{formatCurrency(row.original.amount)}
					</span>
				),
				footer: ({ table }) => (
					<span className="tabular-nums">
						{formatCurrency(
							table
								.getFilteredRowModel()
								.rows.reduce((sum, row) => sum + row.original.amount, 0)
						)}
					</span>
				),
				header: "Amount",
				icon: Banknote,
				id: "amount",
				sortingFn: "basic",
				sortLabels: { asc: "Lowest amount", desc: "Highest amount" },
				width: 124,
			},
		];
	}, [formatCurrency, showCategory]);

	const getLabel = useCallback(
		(expense: ExpenseRow) =>
			expense.spentOn ||
			`${formatCurrency(expense.amount)} on ${formatDay(expense.date)}`,
		[formatCurrency]
	);
	const open = useCallback(
		(expense: ExpenseRow) => router.push(`/expenses/${expense._id}`),
		[router]
	);

	const renderItem = useCallback(
		(expense: ExpenseRow) => (
			<ExpenseItem
				amount={formatCurrency(expense.amount)}
				expense={expense}
				showCategory={showCategory}
			/>
		),
		[formatCurrency, showCategory]
	);

	return (
		<DataTable
			columns={columns}
			data={expenses}
			defaultSort={DEFAULT_SORT}
			emptyAction={
				<Button onClick={onClearSearch} size="sm" variant="outline">
					Clear search
				</Button>
			}
			getLabel={getLabel}
			getRowId={getRowId}
			id={showCategory ? "expenses" : "category-expenses"}
			noun={NOUN}
			onOpen={open}
			paginationResetKey={paginationResetKey}
			placeholder={placeholder}
			renderItem={renderItem}
			search={search}
			toolbar={toolbar}
		/>
	);
}
