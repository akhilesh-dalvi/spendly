import { z } from "zod";

export const MIN_COLUMN_WIDTH = 80;
/** Wide enough for most notes; beyond it a lone text column looks empty. */
const COMFORTABLE_TEXT_WIDTH = 320;

const layoutSchema = z.object({
	hidden: z.array(z.string()),
	order: z.array(z.string()),
	widths: z.record(z.string(), z.number().min(MIN_COLUMN_WIDTH)),
});

export type TableLayout = z.infer<typeof layoutSchema>;
export type MoveTarget = "end" | "left" | "right" | "start";

export const DEFAULT_LAYOUT: TableLayout = {
	hidden: [],
	order: [],
	widths: {},
};

/** Every current column once; columns added since the layout was saved go last. */
export function getColumnOrder(layout: TableLayout, columnIds: string[]) {
	const saved = new Set(
		layout.order.filter((columnId) => columnIds.includes(columnId))
	);
	return [...saved, ...columnIds.filter((columnId) => !saved.has(columnId))];
}

export function getVisibleColumns(layout: TableLayout, columnIds: string[]) {
	return getColumnOrder(layout, columnIds).filter(
		(columnId) => !layout.hidden.includes(columnId)
	);
}

export function isDefaultLayout(layout: TableLayout) {
	return (
		layout.hidden.length === 0 &&
		layout.order.length === 0 &&
		Object.keys(layout.widths).length === 0
	);
}

/** Falls back to the default for missing, malformed or unusable saved layouts. */
export function parseTableLayout(
	saved: string | null,
	columnIds: string[]
): TableLayout {
	if (!saved) {
		return DEFAULT_LAYOUT;
	}
	try {
		const { data } = layoutSchema.safeParse(JSON.parse(saved));
		return data && getVisibleColumns(data, columnIds).length > 0
			? data
			: DEFAULT_LAYOUT;
	} catch {
		return DEFAULT_LAYOUT;
	}
}

/** Moves relative to what the user sees, stepping over hidden columns. */
export function moveColumn(
	layout: TableLayout,
	columnIds: string[],
	columnId: string,
	target: MoveTarget
): TableLayout {
	const visible = getVisibleColumns(layout, columnIds);
	const from = visible.indexOf(columnId);
	const to = {
		end: visible.length - 1,
		left: from - 1,
		right: from + 1,
		start: 0,
	}[target];
	const neighbor = visible[to];
	if (from === -1 || neighbor === undefined || to === from) {
		return layout;
	}
	const order = getColumnOrder(layout, columnIds).filter(
		(id) => id !== columnId
	);
	order.splice(order.indexOf(neighbor) + (to > from ? 1 : 0), 0, columnId);
	return { ...layout, order };
}

/** Scales resized columns by a shared factor so they add up to `change` more. */
function growColumns(
	layout: TableLayout,
	columnIds: string[],
	change: number
): TableLayout["widths"] {
	const total = columnIds.reduce(
		(sum, columnId) => sum + (layout.widths[columnId] ?? 0),
		0
	);
	if (total === 0) {
		return layout.widths;
	}
	const resized = columnIds
		.filter((columnId) => layout.widths[columnId] !== undefined)
		.map((columnId) => [
			columnId,
			Math.max(
				MIN_COLUMN_WIDTH,
				Math.round((layout.widths[columnId] * (total + change)) / total)
			),
		]);
	return { ...layout.widths, ...Object.fromEntries(resized) };
}

/**
 * Shows or hides a column, always leaving at least one visible. Once columns
 * are resized the others trade width with it, so the table keeps its size.
 */
export function toggleColumn(
	layout: TableLayout,
	columnIds: string[],
	columnId: string,
	preferredWidth: number
): TableLayout {
	const width = layout.widths[columnId] ?? preferredWidth;
	const visible = getVisibleColumns(layout, columnIds);
	const others = visible.filter((id) => id !== columnId);
	if (layout.hidden.includes(columnId)) {
		return {
			...layout,
			hidden: layout.hidden.filter((id) => id !== columnId),
			widths: growColumns(layout, others, -width),
		};
	}
	return others.length > 0
		? {
				...layout,
				hidden: [...layout.hidden, columnId],
				widths: growColumns(layout, others, width),
			}
		: layout;
}

/**
 * Fills the available width: text columns grow to a comfortable size first,
 * then every column shares the rest, so tables with few columns stay balanced.
 */
export function distributeWidths(
	columns: { grow?: boolean; width: number }[],
	available: number
) {
	const slack =
		available - columns.reduce((total, { width }) => total + width, 0);
	if (!(Number.isFinite(slack) && slack > 0)) {
		return columns.map(({ width }) => width);
	}
	const share = slack / columns.filter(({ grow }) => grow).length;
	const growth = columns.map(({ grow, width }) =>
		grow ? Math.min(share, Math.max(0, COMFORTABLE_TEXT_WIDTH - width)) : 0
	);
	const rest =
		(slack - growth.reduce((total, extra) => total + extra, 0)) /
		columns.length;
	return columns.map(({ width }, index) => width + growth[index] + rest);
}
