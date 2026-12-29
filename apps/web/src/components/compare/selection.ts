import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { format } from "date-fns";
import { getCycleLength, getCyclePeriod, getDaysLeft } from "@/lib/cycle-dates";

export const MIN_CYCLES = 2;
export const MAX_CYCLES = 5;

interface Cycle {
	_id: Id<"expense_cycles">;
	endDate: string;
	startDate: string;
}

const byDate = (a: Cycle, b: Cycle) => a.startDate.localeCompare(b.startDate);

/** A few days against a whole cycle would always look like a saving. */
const isHalfOver = (cycle: Cycle, today: Date) =>
	getDaysLeft(cycle, today) <= getCycleLength(cycle) / 2;

/**
 * The last two cycles worth comparing: the current one joins once half of it
 * is over. With fewer finished ones, the current and next ones fill in.
 */
export function getDefaultCycleIds(cycles: Cycle[], today = new Date()) {
	const sorted = [...cycles].sort(byDate);
	const periodOf = (cycle: Cycle) =>
		getCyclePeriod(cycle, format(today, "yyyy-MM-dd"));
	const candidates = [
		sorted.filter(
			(cycle) =>
				periodOf(cycle) === "past" ||
				(periodOf(cycle) === "current" && isHalfOver(cycle, today))
		),
		sorted.filter((cycle) => periodOf(cycle) !== "upcoming"),
	].find((list) => list.length >= MIN_CYCLES);
	return (candidates?.slice(-MIN_CYCLES) ?? sorted.slice(0, MIN_CYCLES)).map(
		({ _id }) => _id
	);
}

/** The cycles in a link, as far as they still exist and fit. */
export function readSelection(param: string, cycles: Cycle[]) {
	const wanted = new Set(
		param
			.split(",")
			.map((id) => id.trim())
			.filter(Boolean)
	);
	const found = [...wanted].flatMap(
		(id) => cycles.find(({ _id }) => _id === id)?._id ?? []
	);
	return {
		hasMissing: found.length < wanted.size,
		ids: found.slice(0, MAX_CYCLES),
		isTooLong: found.length > MAX_CYCLES,
	};
}

/** The two cycles to show the change between, when they are picked. */
export interface ChangePair {
	from?: string;
	to?: string;
}

export type CompareView = "chart" | "table";

/** How to show the comparison, as kept in the address. */
export interface CompareOptions extends ChangePair {
	view?: CompareView;
}

/**
 * Stays in the address when empty, unlike a page that is opened afresh. The
 * pair lasts for as long as its cycles are compared.
 */
export function getCompareHref(ids: string[], options: CompareOptions = {}) {
	const parts = [`cycles=${ids.join(",")}`];
	for (const key of ["from", "to"] as const) {
		const id = options[key];
		if (id && ids.includes(id)) {
			parts.push(`${key}=${id}`);
		}
	}
	if (options.view === "chart") {
		parts.push("view=chart");
	}
	return `/compare?${parts.join("&")}`;
}
