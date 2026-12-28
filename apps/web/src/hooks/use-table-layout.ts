import type { ColumnSort, SortingState } from "@tanstack/react-table";
import { useCallback, useEffect, useMemo, useReducer } from "react";
import {
	DEFAULT_LAYOUT,
	getColumnOrder,
	getVisibleColumns,
	isDefaultLayout,
	type MoveTarget,
	moveColumn,
	parseTableLayout,
	type TableLayout,
	toggleColumn,
} from "@/lib/table-layout";

const MAX_UNDO_STEPS = 50;

/** Everything a person can rearrange; only the layout outlives the page. */
interface TableView {
	layout: TableLayout;
	sorting: SortingState;
}

interface History {
	past: TableView[];
	present: TableView;
}

type HistoryAction =
	| {
			/** Folds into the previous step, so one drag is undone at once. */
			continues?: boolean;
			type: "change";
			update: (view: TableView) => TableView;
	  }
	| { type: "undo" };

const DEFAULT_VIEW: TableView = { layout: DEFAULT_LAYOUT, sorting: [] };

const isSameSort = (sorting: SortingState, sort?: ColumnSort) =>
	sorting.length === 1 &&
	sorting[0].id === sort?.id &&
	sorting[0].desc === sort.desc;

const isSameView = (left: TableView, right: TableView) =>
	JSON.stringify(left) === JSON.stringify(right);

function reduceHistory(history: History, action: HistoryAction): History {
	if (action.type === "undo") {
		const previous = history.past.at(-1);
		return previous
			? { past: history.past.slice(0, -1), present: previous }
			: history;
	}
	const present = action.update(history.present);
	if (isSameView(present, history.present)) {
		return history;
	}
	return {
		past: action.continues
			? history.past
			: [...history.past, history.present].slice(-MAX_UNDO_STEPS),
		present,
	};
}

const getStorageKey = (tableId: string) => `spendly:table-layout:${tableId}`;

// Storage can be blocked; the layout then simply lasts until the page closes.
function readLayout(tableId: string, columnIds: string[]) {
	try {
		return parseTableLayout(
			window.localStorage.getItem(getStorageKey(tableId)),
			columnIds
		);
	} catch {
		return DEFAULT_LAYOUT;
	}
}

function saveLayout(tableId: string, layout: TableLayout) {
	try {
		if (isDefaultLayout(layout)) {
			window.localStorage.removeItem(getStorageKey(tableId));
		} else {
			window.localStorage.setItem(
				getStorageKey(tableId),
				JSON.stringify(layout)
			);
		}
	} catch {
		// Keep the in-memory layout.
	}
}

/**
 * Sorting plus column order, visibility and widths, with undo. The column
 * layout is remembered per table in this browser.
 */
export function useTableLayout(
	tableId: string,
	columns: { id: string; width: number }[],
	/** The order rows arrive in, shown until another one is chosen. */
	defaultSort?: ColumnSort
) {
	const columnIds = columns.map(({ id }) => id);
	const [{ past, present }, dispatch] = useReducer(
		reduceHistory,
		undefined,
		() => ({
			past: [],
			present: { layout: readLayout(tableId, columnIds), sorting: [] },
		})
	);
	const { layout, sorting } = present;

	// Must keep its identity: the table goes back to page 1 when sorting changes.
	const shownSorting = useMemo(
		() => (sorting.length === 0 && defaultSort ? [defaultSort] : sorting),
		[defaultSort, sorting]
	);

	useEffect(() => saveLayout(tableId, layout), [tableId, layout]);

	const move = (columnId: string, target: MoveTarget) =>
		dispatch({
			type: "change",
			update: (view) => ({
				...view,
				layout: moveColumn(view.layout, columnIds, columnId, target),
			}),
		});
	const toggle = (columnId: string) =>
		dispatch({
			type: "change",
			update: (view) => {
				const next = toggleColumn(
					view.layout,
					columnIds,
					columnId,
					columns.find(({ id }) => id === columnId)?.width ?? 0
				);
				return {
					layout: next,
					// An invisible column should not keep deciding the row order.
					sorting: view.sorting.filter(({ id }) => !next.hidden.includes(id)),
				};
			},
		});
	const resize = useCallback(
		(widths: Record<string, number>, continues = false) =>
			dispatch({
				continues,
				type: "change",
				update: (view) => ({
					...view,
					layout: {
						...view.layout,
						widths: { ...view.layout.widths, ...widths },
					},
				}),
			}),
		[]
	);
	const setSorting = useCallback(
		(update: SortingState | ((sorting: SortingState) => SortingState)) =>
			dispatch({
				type: "change",
				update: (view) => {
					const next =
						typeof update === "function" ? update(view.sorting) : update;
					// Choosing the default order is the same as clearing the sorting.
					return {
						...view,
						sorting: isSameSort(next, defaultSort) ? [] : next,
					};
				},
			}),
		[defaultSort]
	);
	const reset = useCallback(
		() => dispatch({ type: "change", update: () => DEFAULT_VIEW }),
		[]
	);
	const undo = useCallback(() => dispatch({ type: "undo" }), []);

	return {
		canReset: !isSameView(present, DEFAULT_VIEW),
		canUndo: past.length > 0,
		defaultSortId: defaultSort?.id,
		isDefaultSort: sorting.length === 0,
		move,
		order: getColumnOrder(layout, columnIds),
		reset,
		resize,
		setSorting,
		sorting: shownSorting,
		toggle,
		undo,
		visible: getVisibleColumns(layout, columnIds),
		widths: layout.widths,
	};
}

export type TableLayoutControls = ReturnType<typeof useTableLayout>;
