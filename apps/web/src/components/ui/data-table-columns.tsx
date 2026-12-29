"use client";
// See data-table.tsx: TanStack's `column` is a stable, mutable object.
"use no memo";

import type { Column, ColumnDef } from "@tanstack/react-table";
import {
	ArrowDown,
	ArrowLeft,
	ArrowLeftToLine,
	ArrowRight,
	ArrowRightToLine,
	ArrowUp,
	ChevronDown,
	ChevronsUpDown,
	Columns3,
	EyeOff,
	type LucideIcon,
	Minus,
	RotateCcw,
	Undo2,
} from "lucide-react";
import { useCallback, useRef } from "react";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import { TableHead } from "@/components/ui/table";
import { ToolbarButton } from "@/components/ui/toolbar-button";
import type { TableLayoutControls } from "@/hooks/use-table-layout";
import { MIN_COLUMN_WIDTH, type MoveTarget } from "@/lib/table-layout";
import { cn } from "@/lib/utils";

/**
 * Columns only describe their data. The table owns sort controls, alignment
 * and row actions so every table behaves the same way.
 */
export type DataTableColumn<TData> = ColumnDef<TData> & {
	/** Aligns the values; every header reads the same way. */
	align?: "right";
	/** Takes spare space first, up to a comfortable width; use it for text. */
	grow?: boolean;
	header: string;
	/** Keeps the total out of the list, where it would have no heading. */
	hasTableOnlyFooter?: boolean;
	icon: LucideIcon;
	id: string;
	/** Plain-language names for both directions, e.g. "Newest first". */
	sortLabels?: { asc: string; desc: string };
	/** Pixels that fit a typical value and the header; the minimum for `grow`. */
	width: number;
};

/** Shared by every header, body and footer cell to draw the column lines. */
export const GRID_CELL = "border-r border-b px-3 last:border-r-0";

const KEYBOARD_RESIZE_STEP = 16;
/** Ignores the jitter of a click or double-click on a column edge. */
const DRAG_THRESHOLD = 3;
/** Keeps one very long note from pushing every other column out of view. */
const MAX_FITTED_WIDTH = 480;
const SORT_ICONS = { asc: ArrowUp, desc: ArrowDown } as const;
const ARIA_SORT = { asc: "ascending", desc: "descending" } as const;
const MOVES: { icon: LucideIcon; label: string; target: MoveTarget }[] = [
	{ icon: ArrowLeft, label: "Move left", target: "left" },
	{ icon: ArrowRight, label: "Move right", target: "right" },
	{ icon: ArrowLeftToLine, label: "Move to start", target: "start" },
	{ icon: ArrowRightToLine, label: "Move to end", target: "end" },
];

export function getColumnOptions<TData>(column: Column<TData>) {
	return column.columnDef as DataTableColumn<TData>;
}

export function getSortLabel<TData>(
	column: Column<TData>,
	direction: "asc" | "desc"
) {
	const { header, sortLabels } = getColumnOptions(column);
	return (
		sortLabels?.[direction] ??
		`${header} ${direction === "asc" ? "A–Z" : "Z–A"}`
	);
}

function SortItems<TData>({
	column,
	isDefault,
}: {
	column: Column<TData>;
	/** Rows fall back to this column's order, so there is nothing to turn off. */
	isDefault: boolean;
}) {
	const change = useCallback(
		(value: string) => {
			if (value === "none") {
				column.clearSorting();
			} else {
				column.toggleSorting(value === "desc");
			}
		},
		[column]
	);
	return (
		<DropdownMenuRadioGroup
			onValueChange={change}
			value={column.getIsSorted() || "none"}
		>
			<DropdownMenuRadioItem value="asc">
				<ArrowUp />
				{getSortLabel(column, "asc")}
			</DropdownMenuRadioItem>
			<DropdownMenuRadioItem value="desc">
				<ArrowDown />
				{getSortLabel(column, "desc")}
			</DropdownMenuRadioItem>
			{isDefault ? null : (
				<DropdownMenuRadioItem value="none">
					<Minus />
					No sorting
				</DropdownMenuRadioItem>
			)}
		</DropdownMenuRadioGroup>
	);
}

function MoveItem({
	columnId,
	icon: Icon,
	label,
	layout,
	target,
}: {
	columnId: string;
	icon: LucideIcon;
	label: string;
	layout: TableLayoutControls;
	target: MoveTarget;
}) {
	const move = useCallback(
		() => layout.move(columnId, target),
		[columnId, layout, target]
	);
	const edge =
		target === "left" || target === "start"
			? layout.visible[0]
			: layout.visible.at(-1);
	return (
		<DropdownMenuItem disabled={edge === columnId} onClick={move}>
			<Icon />
			{label}
		</DropdownMenuItem>
	);
}

function measureColumns(element: HTMLElement) {
	const headers =
		element
			.closest("tr")
			?.querySelectorAll<HTMLElement>("th[data-column-id]") ?? [];
	return Object.fromEntries(
		Array.from(headers, (header) => [
			header.dataset.columnId ?? "",
			Math.max(MIN_COLUMN_WIDTH, header.offsetWidth),
		])
	);
}

/**
 * The width that shows a column's header and visible rows in full. Cells clip
 * their content, so copies are measured where nothing constrains them.
 */
function measureContent(element: HTMLElement) {
	const header = element.closest("th");
	const table = header?.closest("table");
	if (!(header && table)) {
		return MIN_COLUMN_WIDTH;
	}
	const ruler = document.createElement("div");
	ruler.setAttribute("aria-hidden", "true");
	ruler.style.cssText =
		"position:absolute;visibility:hidden;pointer-events:none;white-space:nowrap";
	for (const { cells } of table.rows) {
		const cell = cells.item(header.cellIndex);
		if (cell) {
			const copy = document.createElement("div");
			copy.className = cell.className;
			copy.style.cssText = "position:static;width:max-content";
			copy.style.font = getComputedStyle(cell).font;
			copy.append(...cell.cloneNode(true).childNodes);
			ruler.append(copy);
		}
	}
	document.body.append(ruler);
	const widths = Array.from(ruler.children, (copy) =>
		Math.ceil(copy.getBoundingClientRect().width)
	);
	ruler.remove();
	return Math.min(MAX_FITTED_WIDTH, Math.max(MIN_COLUMN_WIDTH, ...widths));
}

function ResizeHandle({
	columnId,
	label,
	layout,
}: {
	columnId: string;
	label: string;
	layout: TableLayoutControls;
}) {
	const drag = useRef<{
		isMoving: boolean;
		startX: number;
		widths: Record<string, number>;
	} | null>(null);
	const { resize } = layout;

	// Every width is saved on the first change so the other columns hold still.
	const resizeBy = useCallback(
		(widths: Record<string, number>, delta: number, continues = false) =>
			resize(
				{
					...widths,
					[columnId]: Math.max(
						MIN_COLUMN_WIDTH,
						Math.round((widths[columnId] ?? MIN_COLUMN_WIDTH) + delta)
					),
				},
				continues
			),
		[columnId, resize]
	);
	const start = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
		event.currentTarget.setPointerCapture(event.pointerId);
		drag.current = {
			isMoving: false,
			startX: event.clientX,
			widths: measureColumns(event.currentTarget),
		};
	}, []);
	const move = useCallback(
		(event: React.PointerEvent<HTMLDivElement>) => {
			if (!drag.current) {
				return;
			}
			const { isMoving, startX, widths } = drag.current;
			const delta = event.clientX - startX;
			if (isMoving || Math.abs(delta) >= DRAG_THRESHOLD) {
				resizeBy(widths, delta, isMoving);
				drag.current.isMoving = true;
			}
		},
		[resizeBy]
	);
	const stop = useCallback(() => {
		drag.current = null;
	}, []);
	const fitToContent = useCallback(
		(event: React.SyntheticEvent<HTMLDivElement>) => {
			const widths = measureColumns(event.currentTarget);
			resizeBy(
				widths,
				measureContent(event.currentTarget) - (widths[columnId] ?? 0)
			);
		},
		[columnId, resizeBy]
	);
	const resizeWithKeyboard = useCallback(
		(event: React.KeyboardEvent<HTMLDivElement>) => {
			if (event.key === "Enter") {
				event.preventDefault();
				fitToContent(event);
				return;
			}
			const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
			if (direction) {
				event.preventDefault();
				resizeBy(
					measureColumns(event.currentTarget),
					direction * KEYBOARD_RESIZE_STEP,
					event.repeat
				);
			}
		},
		[fitToContent, resizeBy]
	);

	return (
		<Separator
			aria-label={`Resize ${label}`}
			aria-valuemin={MIN_COLUMN_WIDTH}
			aria-valuenow={layout.widths[columnId] ?? MIN_COLUMN_WIDTH}
			aria-valuetext={
				layout.widths[columnId] ? `${layout.widths[columnId]} pixels` : "Auto"
			}
			className="absolute inset-y-0 right-0 z-10 cursor-col-resize touch-none select-none bg-transparent outline-none after:absolute after:inset-y-0 after:right-0 after:w-0.5 after:bg-ring after:opacity-0 after:transition-opacity hover:after:opacity-100 focus-visible:after:opacity-100 active:after:opacity-100 data-[orientation=vertical]:w-2"
			decorative={false}
			onDoubleClick={fitToContent}
			onKeyDown={resizeWithKeyboard}
			onLostPointerCapture={stop}
			onPointerDown={start}
			onPointerMove={move}
			orientation="vertical"
			tabIndex={0}
			title="Drag to resize, double-click to fit"
		/>
	);
}

export function ColumnHeader<TData>({
	column,
	layout,
}: {
	column: Column<TData>;
	layout: TableLayoutControls;
}) {
	const { header, icon: ColumnIcon } = getColumnOptions(column);
	const sorted = column.getIsSorted();
	const canSort = column.getCanSort();
	const IdleIcon = canSort ? ChevronsUpDown : ChevronDown;
	const StateIcon = sorted ? SORT_ICONS[sorted] : IdleIcon;
	const ariaSort = sorted ? ARIA_SORT[sorted] : "none";
	const hide = useCallback(() => layout.toggle(column.id), [column, layout]);

	return (
		<TableHead
			aria-label={header}
			aria-sort={canSort ? ariaSort : undefined}
			className={cn(GRID_CELL, "relative p-0")}
			data-column-id={column.id}
		>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button
						className="h-[43px] w-full justify-start overflow-hidden rounded-none px-3 font-normal focus-visible:ring-inset has-[>svg]:px-3 data-[state=open]:bg-accent"
						variant="ghost"
					>
						<ColumnIcon
							aria-hidden="true"
							className="text-muted-foreground"
							data-icon="inline-start"
						/>
						<span className="truncate">{header}</span>
						<StateIcon
							aria-hidden="true"
							className={cn("ml-auto", !sorted && "text-muted-foreground/50")}
							data-icon="inline-end"
						/>
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="start" className="w-48">
					{canSort ? (
						<>
							<SortItems
								column={column}
								isDefault={layout.defaultSortId === column.id}
							/>
							<DropdownMenuSeparator />
						</>
					) : null}
					<DropdownMenuGroup>
						{MOVES.map((move) => (
							<MoveItem
								columnId={column.id}
								icon={move.icon}
								key={move.target}
								label={move.label}
								layout={layout}
								target={move.target}
							/>
						))}
					</DropdownMenuGroup>
					<DropdownMenuSeparator />
					<DropdownMenuGroup>
						<DropdownMenuItem
							disabled={layout.visible.length === 1}
							onClick={hide}
						>
							<EyeOff />
							Hide column
						</DropdownMenuItem>
					</DropdownMenuGroup>
				</DropdownMenuContent>
			</DropdownMenu>
			<ResizeHandle columnId={column.id} label={header} layout={layout} />
		</TableHead>
	);
}

function keepMenuOpen(event: Event) {
	event.preventDefault();
}

function ColumnToggle<TData>({
	column,
	layout,
}: {
	column: Column<TData>;
	layout: TableLayoutControls;
}) {
	const visible = layout.visible.includes(column.id);
	const toggle = useCallback(() => layout.toggle(column.id), [column, layout]);
	return (
		<DropdownMenuCheckboxItem
			checked={visible}
			disabled={visible && layout.visible.length === 1}
			onCheckedChange={toggle}
			onSelect={keepMenuOpen}
		>
			{getColumnOptions(column).header}
		</DropdownMenuCheckboxItem>
	);
}

export function ColumnsMenu<TData>({
	columns,
	layout,
}: {
	columns: Column<TData>[];
	layout: TableLayoutControls;
}) {
	const hiddenCount = layout.order.length - layout.visible.length;
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<ToolbarButton active={hiddenCount > 0}>
					<Columns3 data-icon="inline-start" />
					Columns{" "}
					{hiddenCount > 0 ? (
						<span className="text-muted-foreground">{hiddenCount} hidden</span>
					) : null}
				</ToolbarButton>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-48">
				<DropdownMenuGroup>
					{layout.order.map((columnId) => {
						const column = columns.find(({ id }) => id === columnId);
						return column ? (
							<ColumnToggle column={column} key={columnId} layout={layout} />
						) : null;
					})}
				</DropdownMenuGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** Appears once there is something to take back, so the table starts quiet. */
export function LayoutHistory({ layout }: { layout: TableLayoutControls }) {
	if (!(layout.canUndo || layout.canReset)) {
		return null;
	}
	return (
		<>
			<ToolbarButton
				aria-label="Undo last table change"
				disabled={!layout.canUndo}
				onClick={layout.undo}
				title="Undo the last sort, move, hide or resize"
			>
				<Undo2 data-icon="inline-start" />
				Undo
			</ToolbarButton>
			<ToolbarButton
				aria-label="Reset table"
				disabled={!layout.canReset}
				onClick={layout.reset}
				title="Go back to the original columns and order"
			>
				<RotateCcw data-icon="inline-start" />
				Reset
			</ToolbarButton>
		</>
	);
}
