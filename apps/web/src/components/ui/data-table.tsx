"use client";
// TanStack Table mutates one stable `table` object, so React Compiler would
// cache the components below and miss sorting, search and paging updates.
"use no memo";

import {
	type Column,
	type ColumnSort,
	flexRender,
	getCoreRowModel,
	getFilteredRowModel,
	getPaginationRowModel,
	getSortedRowModel,
	type Table as TableInstance,
	useReactTable,
} from "@tanstack/react-table";
import { ArrowUpDown } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import {
	ColumnHeader,
	ColumnsMenu,
	type DataTableColumn,
	GRID_CELL,
	getColumnOptions,
	getSortLabel,
	LayoutHistory,
} from "@/components/ui/data-table-columns";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { Item, ItemGroup } from "@/components/ui/item";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	Table,
	TableBody,
	TableCell,
	TableFooter,
	TableHead,
	TableHeader,
	TableRow,
} from "@/components/ui/table";
import { ToolbarButton } from "@/components/ui/toolbar-button";
import { useAvailableWidth } from "@/hooks/use-available-width";
import {
	type TableLayoutControls,
	useTableLayout,
} from "@/hooks/use-table-layout";
import { distributeWidths } from "@/lib/table-layout";
import { cn } from "@/lib/utils";

const DEFAULT_SORT = "default";
const DEFAULT_PAGE_SIZE = 10;
const PAGE_SIZES = [5, 10, 20, 50];
/** The table grows no taller than this many rows; longer pages scroll inside. */
const VISIBLE_ROWS = 10;
/** Matches `h-11`. */
const ROW_HEIGHT = 44;
/** The rows, the header and the total; the last row has no line of its own. */
const MAX_HEIGHT = (VISIBLE_ROWS + 2) * ROW_HEIGHT - 1;
const NUMBER_COLUMN_WIDTH = 48;
/** Left and right borders around the table. */
const FRAME_WIDTH = 2;
const FILLER_CELL = "border-b p-0";
const NUMBER_CELL = "px-1 py-0 text-center text-muted-foreground tabular-nums";

interface DataTableProps<TData> {
	/** Which rows open, when only some do; the others are read-only. */
	canOpen?: (row: TData) => boolean;
	columns: DataTableColumn<TData>[];
	data: TData[];
	/** The order `data` is already in, so its header can show it. */
	defaultSort?: ColumnSort;
	/** A way out when nothing matches, such as clearing the search. */
	emptyAction?: ReactNode;
	emptyMessage?: string;
	/** Names a row that opens for assistive technology, as in "Edit Groceries". */
	getLabel?: (row: TData) => string;
	getRowId: (row: TData) => string;
	/** For data that loads in parts: whether there is more than it has so far. */
	hasMore?: boolean;
	/** Identifies the table when remembering its column layout. */
	id: string;
	/** Names the rows in the summary, e.g. "4 expenses". */
	noun: { one: string; other: string };
	/** Opens a row, such as its editor. Without it rows are read-only. */
	onOpen?: (row: TData) => void;
	/** For data that loads in parts: how many rows it takes to turn the page. */
	onRowsWanted?: (count: number) => void;
	/** What opening a row does, for assistive technology. */
	openLabel?: "Edit" | "Open";
	paginationResetKey?: string;
	/** Takes the place of the rows, such as while they load. */
	placeholder?: ReactNode;
	/** Compact layout for one row when space is tight, built from the `Item` parts. */
	renderItem: (row: TData) => ReactNode;
	search?: string;
	/** Search and filters; they share one bar with the table's own controls. */
	toolbar?: ReactNode;
}

function canSearchColumn<TData>(column: Column<TData>) {
	return column.accessorFn !== undefined;
}

interface RowProps<TData> {
	children: ReactNode;
	getLabel: (row: TData) => string;
	onOpen?: (row: TData) => void;
	openLabel: string;
	row: TData;
}

function BodyRow<TData>({
	children,
	getLabel,
	number,
	onOpen,
	openLabel,
	row,
}: RowProps<TData> & { number: number }) {
	const open = useCallback(() => onOpen?.(row), [onOpen, row]);
	return (
		<TableRow
			className={cn(
				"h-11",
				onOpen
					? "cursor-pointer has-[button:focus-visible]:bg-muted/50"
					: "hover:bg-transparent"
			)}
			onClick={onOpen ? open : undefined}
		>
			<TableCell className={cn(GRID_CELL, NUMBER_CELL)}>
				{onOpen ? (
					// Opens the row from the keyboard; its click bubbles to the row.
					<Button
						aria-label={`${openLabel} ${getLabel(row)}`}
						className="h-8 w-full px-0 font-normal text-muted-foreground hover:bg-transparent hover:text-muted-foreground dark:hover:bg-transparent"
						variant="ghost"
					>
						{number}
					</Button>
				) : (
					number
				)}
			</TableCell>
			{children}
		</TableRow>
	);
}

function ListRow<TData>({
	children,
	getLabel,
	onOpen,
	openLabel,
	row,
}: RowProps<TData>) {
	const open = useCallback(() => onOpen?.(row), [onOpen, row]);
	return (
		<Item
			className={cn(
				"relative min-h-12 flex-nowrap rounded-none border-0 py-2.5",
				onOpen &&
					"cursor-pointer active:bg-muted/50 has-[button:focus-visible]:bg-muted/50"
			)}
			onClick={onOpen ? open : undefined}
			size="sm"
		>
			{children}
			{onOpen ? (
				// Opens the row from the keyboard; its click bubbles to the row.
				<Button className="sr-only">
					{openLabel} {getLabel(row)}
				</Button>
			) : null}
		</Item>
	);
}

function DesktopTable<TData>({
	availableWidth,
	canOpen,
	emptyAction,
	emptyMessage,
	getLabel,
	layout,
	onOpen,
	openLabel,
	summary,
	table,
}: {
	availableWidth: number;
	canOpen: (row: TData) => boolean;
	emptyAction: ReactNode;
	emptyMessage: string;
	getLabel: (row: TData) => string;
	layout: TableLayoutControls;
	onOpen?: (row: TData) => void;
	openLabel: string;
	summary: string;
	table: TableInstance<TData>;
}) {
	const columns = table.getVisibleLeafColumns();
	const { rows } = table.getRowModel();
	const { pageIndex, pageSize } = table.getState().pagination;
	const scroller = useRef<HTMLDivElement>(null);
	const page = `${pageIndex}:${pageSize}`;
	const shownPage = useRef(page);
	useEffect(() => {
		// A new page starts at its first row, not where the last one was left.
		if (scroller.current && shownPage.current !== page) {
			shownPage.current = page;
			scroller.current.scrollTop = 0;
		}
	}, [page]);
	// Once anything is resized every width is explicit, so nothing else shifts.
	const isResized = Object.keys(layout.widths).length > 0;
	const options = columns.map(getColumnOptions);
	const sizes = isResized
		? options.map(({ id, width }) => layout.widths[id] ?? width)
		: distributeWidths(options, availableWidth - NUMBER_COLUMN_WIDTH);
	const totalWidth = sizes.reduce(
		(total, size) => total + size,
		NUMBER_COLUMN_WIDTH
	);
	const minWidth = isResized
		? totalWidth
		: options.reduce((total, { width }) => total + width, NUMBER_COLUMN_WIDTH);
	// Percentages absorb a scrollbar; dragged widths stay exact.
	const toColumnWidth = (size: number) =>
		isResized ? size : `${(size / totalWidth) * 100}%`;
	// The count goes in the first column that has no total of its own.
	const summaryColumn = columns.find((column) => !column.columnDef.footer);

	return (
		// Separate borders give every row the same 44px, edges included.
		<Table
			className="table-fixed border-separate border-spacing-0"
			containerRef={scroller}
			containerStyle={
				rows.length > VISIBLE_ROWS ? { maxHeight: MAX_HEIGHT } : undefined
			}
			style={{ minWidth }}
		>
			<colgroup>
				<col style={{ width: toColumnWidth(NUMBER_COLUMN_WIDTH) }} />
				{columns.map((column, index) => (
					<col key={column.id} style={{ width: toColumnWidth(sizes[index]) }} />
				))}
				{/* Takes up the slack, keeping dragged widths exact. */}
				{isResized ? <col /> : null}
			</colgroup>
			<TableHeader className="sticky top-0 z-10 [&>tr>th]:bg-background">
				<TableRow className="h-11 hover:bg-transparent">
					<TableHead className={cn(GRID_CELL, NUMBER_CELL)}>#</TableHead>
					{columns.map((column) => (
						<ColumnHeader column={column} key={column.id} layout={layout} />
					))}
					{isResized ? (
						<TableHead aria-hidden="true" className={FILLER_CELL} />
					) : null}
				</TableRow>
			</TableHeader>
			<TableBody className="[&>tr:last-child>td]:border-b-0 [&>tr:last-child]:h-[43px]">
				{rows.length > 0 ? (
					rows.map((row, index) => (
						<BodyRow
							getLabel={getLabel}
							key={row.id}
							number={pageIndex * pageSize + index + 1}
							onOpen={canOpen(row.original) ? onOpen : undefined}
							openLabel={openLabel}
							row={row.original}
						>
							{row.getVisibleCells().map((cell) => (
								<TableCell
									className={cn(
										GRID_CELL,
										"overflow-hidden text-ellipsis",
										getColumnOptions(cell.column).align === "right" &&
											"text-right"
									)}
									key={cell.id}
								>
									{flexRender(cell.column.columnDef.cell, cell.getContext())}
								</TableCell>
							))}
							{isResized ? (
								<TableCell aria-hidden="true" className={FILLER_CELL} />
							) : null}
						</BodyRow>
					))
				) : (
					<TableRow>
						<TableCell
							className="py-8 text-center text-muted-foreground"
							colSpan={columns.length + 2}
						>
							<div className="flex flex-col items-center gap-3">
								<p>{emptyMessage}</p>
								{emptyAction}
							</div>
						</TableCell>
					</TableRow>
				)}
			</TableBody>
			{rows.length > 0 ? (
				<TableFooter className="sticky bottom-0 z-10 border-t-0 [&>tr>td]:border-t [&>tr>td]:border-b-0 [&>tr>td]:bg-[color-mix(in_oklab,var(--muted)_50%,var(--background))]">
					{table.getFooterGroups().map((group) => (
						<TableRow className="h-11 hover:bg-transparent" key={group.id}>
							<TableCell className={GRID_CELL} />
							{group.headers.map((header) => (
								<TableCell
									className={cn(
										GRID_CELL,
										"overflow-hidden text-ellipsis",
										header.column === summaryColumn &&
											"font-normal text-muted-foreground",
										getColumnOptions(header.column).align === "right" &&
											"text-right"
									)}
									key={header.id}
								>
									{header.column === summaryColumn
										? summary
										: flexRender(
												header.column.columnDef.footer,
												header.getContext()
											)}
								</TableCell>
							))}
							{isResized ? (
								<TableCell aria-hidden="true" className={FILLER_CELL} />
							) : null}
						</TableRow>
					))}
				</TableFooter>
			) : null}
		</Table>
	);
}

/** The list has no column headers, so sorting moves into a menu. */
function CompactSort<TData>({
	layout,
	table,
}: {
	layout: TableLayoutControls;
	table: TableInstance<TData>;
}) {
	const [active] = table.getState().sorting;
	const change = useCallback(
		(next: string) => {
			if (next === DEFAULT_SORT) {
				table.resetSorting(true);
				return;
			}
			const separator = next.lastIndexOf(":");
			table.setSorting([
				{
					desc: next.slice(separator + 1) === "desc",
					id: next.slice(0, separator),
				},
			]);
		},
		[table]
	);
	const options = table
		.getVisibleLeafColumns()
		.filter((column) => column.getCanSort())
		.flatMap((column) =>
			(["asc", "desc"] as const).map((direction) => ({
				label: getSortLabel(column, direction),
				value: `${column.id}:${direction}`,
			}))
		);
	if (options.length === 0) {
		return null;
	}
	const value = active
		? `${active.id}:${active.desc ? "desc" : "asc"}`
		: DEFAULT_SORT;
	const activeLabel = layout.isDefaultSort
		? undefined
		: options.find((option) => option.value === value)?.label;
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<ToolbarButton
					active={Boolean(activeLabel)}
					aria-label={activeLabel ? `Sort by: ${activeLabel}` : "Sort by"}
				>
					<ArrowUpDown data-icon="inline-start" />
					<span className="max-sm:hidden">{activeLabel ?? "Sort"}</span>
				</ToolbarButton>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-48">
				<DropdownMenuRadioGroup onValueChange={change} value={value}>
					{layout.defaultSortId ? null : (
						<DropdownMenuRadioItem value={DEFAULT_SORT}>
							Default order
						</DropdownMenuRadioItem>
					)}
					{options.map((option) => (
						<DropdownMenuRadioItem key={option.value} value={option.value}>
							{option.label}
						</DropdownMenuRadioItem>
					))}
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

function CompactList<TData>({
	canOpen,
	emptyAction,
	emptyMessage,
	getLabel,
	onOpen,
	openLabel,
	renderItem,
	summary,
	table,
}: {
	canOpen: (row: TData) => boolean;
	emptyAction: ReactNode;
	emptyMessage: string;
	getLabel: (row: TData) => string;
	onOpen?: (row: TData) => void;
	openLabel: string;
	renderItem: (row: TData) => ReactNode;
	summary: string;
	table: TableInstance<TData>;
}) {
	const { rows } = table.getRowModel();
	if (rows.length === 0) {
		return (
			<EmptyState
				action={emptyAction}
				className="border-0"
				title={emptyMessage}
			/>
		);
	}
	const footers = table
		.getFooterGroups()
		.flatMap((group) => group.headers)
		.filter(
			({ column }) =>
				column.columnDef.footer && !getColumnOptions(column).hasTableOnlyFooter
		);
	return (
		<>
			<ItemGroup className="divide-y">
				{rows.map((row) => (
					<li key={row.id}>
						<ListRow
							getLabel={getLabel}
							onOpen={canOpen(row.original) ? onOpen : undefined}
							openLabel={openLabel}
							row={row.original}
						>
							{renderItem(row.original)}
						</ListRow>
					</li>
				))}
			</ItemGroup>
			{/* Rests on the phone navigation, or the window edge, while scrolling. */}
			<Item
				className="sticky bottom-[calc(4rem+1px+env(safe-area-inset-bottom))] justify-between rounded-none border-0 border-border border-t bg-[color-mix(in_oklab,var(--muted)_50%,var(--background))] md:bottom-0"
				size="sm"
			>
				<span className="text-muted-foreground">{summary}</span>
				{footers.map((header) => (
					<div className="font-medium" key={header.id}>
						{flexRender(header.column.columnDef.footer, header.getContext())}
					</div>
				))}
			</Item>
		</>
	);
}

/** Shown once there are more rows than the first page holds. */
function Pagination<TData>({
	hasMore = false,
	table,
}: {
	/** The number of pages is not known yet. */
	hasMore?: boolean;
	table: TableInstance<TData>;
}) {
	const { pageIndex, pageSize } = table.getState().pagination;
	const pageCount = table.getPageCount();
	const changePageSize = useCallback(
		(value: string) => table.setPageSize(Number(value)),
		[table]
	);
	const previousPage = useCallback(() => table.previousPage(), [table]);
	const nextPage = useCallback(() => table.nextPage(), [table]);
	return (
		<div className="flex flex-wrap items-center justify-between gap-2 whitespace-nowrap sm:gap-3">
			<div className="flex items-center gap-2">
				<span className="text-muted-foreground text-sm max-sm:hidden">
					Rows per page
				</span>
				<Select onValueChange={changePageSize} value={String(pageSize)}>
					<SelectTrigger
						aria-label="Rows per page"
						className="sm:w-[90px]"
						size="sm"
					>
						<span className="flex items-center gap-1">
							<SelectValue />
							<span className="sm:hidden">rows</span>
						</span>
					</SelectTrigger>
					<SelectContent>
						<SelectGroup>
							{PAGE_SIZES.map((size) => (
								<SelectItem key={size} value={String(size)}>
									{size}
								</SelectItem>
							))}
						</SelectGroup>
					</SelectContent>
				</Select>
			</div>
			{pageCount > 1 ? (
				<div className="flex items-center gap-2 sm:gap-3">
					<span className="text-muted-foreground text-sm">
						Page {pageIndex + 1}
						{hasMore ? null : ` of ${pageCount}`}
					</span>
					<Button
						disabled={!table.getCanPreviousPage()}
						onClick={previousPage}
						size="sm"
						variant="outline"
					>
						Previous
					</Button>
					<Button
						disabled={!table.getCanNextPage()}
						onClick={nextPage}
						size="sm"
						variant="outline"
					>
						Next
					</Button>
				</div>
			) : null}
		</div>
	);
}

const allowAll = () => true;

export function DataTable<TData>({
	canOpen = allowAll,
	columns,
	data,
	defaultSort,
	emptyAction,
	emptyMessage = "No results.",
	getLabel = String,
	getRowId,
	hasMore,
	id,
	noun,
	onOpen,
	onRowsWanted,
	openLabel = "Edit",
	paginationResetKey,
	placeholder,
	renderItem,
	search = "",
	toolbar,
}: DataTableProps<TData>) {
	const { ref, width } = useAvailableWidth<HTMLDivElement>();
	// A sidebar can leave a tablet too little room, so the window size is not
	// enough to tell. Default widths keep the choice steady while customizing.
	const tableWidth = columns.reduce(
		(total, column) => total + column.width,
		NUMBER_COLUMN_WIDTH + FRAME_WIDTH
	);
	const isCompact = width < tableWidth;
	const layout = useTableLayout(id, columns, defaultSort);
	const table = useReactTable({
		// More rows arriving must not send the reader back to the first page.
		autoResetPageIndex: hasMore === undefined,
		columns,
		data,
		// The default only searches columns whose first row has a value.
		getColumnCanGlobalFilter: canSearchColumn,
		getCoreRowModel: getCoreRowModel(),
		getFilteredRowModel: getFilteredRowModel(),
		getPaginationRowModel: getPaginationRowModel(),
		getRowId,
		getSortedRowModel: getSortedRowModel(),
		globalFilterFn: "includesString",
		initialState: { pagination: { pageSize: DEFAULT_PAGE_SIZE } },
		onSortingChange: layout.setSorting,
		state: {
			globalFilter: search.trim(),
			sorting: layout.sorting,
			// The compact list always shows everything, whatever the desktop layout hides.
			...(isCompact
				? { columnOrder: [], columnVisibility: {} }
				: {
						columnOrder: layout.order,
						columnVisibility: Object.fromEntries(
							layout.order.map((columnId) => [
								columnId,
								layout.visible.includes(columnId),
							])
						),
					}),
		},
	});

	useEffect(() => {
		if (paginationResetKey !== undefined) {
			table.resetPageIndex();
		}
	}, [paginationResetKey, table]);

	const { pageIndex, pageSize } = table.getState().pagination;
	useEffect(() => {
		// Through the next page, so that it is there when asked for.
		onRowsWanted?.((pageIndex + 2) * pageSize);
	}, [onRowsWanted, pageIndex, pageSize]);

	const count = table.getFilteredRowModel().rows.length;
	const summary = hasMore
		? `${count}+ ${noun.other}`
		: `${count} ${count === 1 ? noun.one : noun.other}`;

	const rows = isCompact ? (
		<CompactList
			canOpen={canOpen}
			emptyAction={emptyAction}
			emptyMessage={emptyMessage}
			getLabel={getLabel}
			onOpen={onOpen}
			openLabel={openLabel}
			renderItem={renderItem}
			summary={summary}
			table={table}
		/>
	) : (
		<DesktopTable
			availableWidth={width - FRAME_WIDTH}
			canOpen={canOpen}
			emptyAction={emptyAction}
			emptyMessage={emptyMessage}
			getLabel={getLabel}
			layout={layout}
			onOpen={onOpen}
			openLabel={openLabel}
			summary={summary}
			table={table}
		/>
	);
	// Also counts pages, so a smaller page size never strands the later rows.
	const needsPagination =
		!placeholder && (count > DEFAULT_PAGE_SIZE || table.getPageCount() > 1);

	return (
		<div className="flex flex-col gap-4" ref={ref}>
			{/* `clip` keeps the rounded corners without trapping the sticky total. */}
			<div className="overflow-clip rounded-md border bg-background">
				<div className="flex items-start gap-1 border-b p-1.5">
					{/* Wraps on its own, so the table's controls stay in the corner. */}
					<div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
						{toolbar}
					</div>
					<div className="flex shrink-0 items-center gap-1">
						{isCompact ? (
							<CompactSort layout={layout} table={table} />
						) : (
							<>
								<LayoutHistory layout={layout} />
								<ColumnsMenu
									columns={table.getAllLeafColumns()}
									layout={layout}
								/>
							</>
						)}
					</div>
				</div>
				{placeholder ?? rows}
			</div>
			{needsPagination ? <Pagination hasMore={hasMore} table={table} /> : null}
		</div>
	);
}
