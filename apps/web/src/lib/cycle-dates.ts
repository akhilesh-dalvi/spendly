import {
	addDays,
	addMonths,
	differenceInCalendarDays,
	endOfMonth,
	format,
	isFirstDayOfMonth,
	isSameYear,
	min,
	parseISO,
	startOfMonth,
	subDays,
} from "date-fns";

interface CycleDates {
	/** As stored: the day after the last one. */
	endDate: string;
	startDate: string;
}

const toDay = (date: Date) => format(date, "yyyy-MM-dd");

export type CyclePeriod = "current" | "past" | "upcoming";

/** Cycles are stored with the day after they end; people read their last day. */
export const getLastDay = (endDate: string) => subDays(parseISO(endDate), 1);

/** Where today falls for a cycle, whose own end date is no longer part of it. */
export function getCyclePeriod(
	cycle: CycleDates,
	today = toDay(new Date())
): CyclePeriod {
	if (cycle.startDate > today) {
		return "upcoming";
	}
	return today < cycle.endDate ? "current" : "past";
}

export const countDays = (days: number) =>
	`${days} ${days === 1 ? "day" : "days"}`;

export const getCycleLength = ({ endDate, startDate }: CycleDates) =>
	differenceInCalendarDays(parseISO(endDate), parseISO(startDate));

/** Counts today, so the last day of a cycle still has one day left. */
export const getDaysLeft = (cycle: CycleDates, today = new Date()) =>
	Math.max(0, differenceInCalendarDays(parseISO(cycle.endDate), today));

/** Such as "Dec 1 – Dec 31, 2026". */
export function formatCycleDates(cycle: CycleDates) {
	const start = parseISO(cycle.startDate);
	const end = getLastDay(cycle.endDate);
	const startFormat = isSameYear(start, end) ? "MMM d" : "MMM d, yyyy";
	return `${format(start, startFormat)} – ${format(end, "MMM d, yyyy")}`;
}

export const findOverlap = <TCycle extends CycleDates>(
	cycles: TCycle[],
	{ endDate, startDate }: CycleDates
) =>
	cycles.find(
		(cycle) => startDate < cycle.endDate && cycle.startDate < endDate
	);

/** The last day of a cycle from `from`, as long as the one before it. */
function getLikelyLastDay(from: Date, previous: CycleDates | undefined) {
	if (!previous || isFirstDayOfMonth(from)) {
		return endOfMonth(from);
	}
	const previousStart = parseISO(previous.startDate);
	return toDay(addMonths(previousStart, 1)) === previous.endDate
		? subDays(addMonths(from, 1), 1)
		: addDays(from, differenceInCalendarDays(from, previousStart) - 1);
}

/** The first free period from now on: this month, or what follows a cycle. */
export function suggestCycleDates(cycles: CycleDates[], today = new Date()) {
	const byDate = [...cycles].sort((a, b) =>
		a.startDate.localeCompare(b.startDate)
	);
	const isCovered = byDate.some(
		(cycle) => getCyclePeriod(cycle, toDay(today)) === "current"
	);
	let start = toDay(isCovered ? today : startOfMonth(today));
	let previous: CycleDates | undefined;
	for (const cycle of byDate) {
		if (getCyclePeriod(cycle, start) === "current") {
			start = cycle.endDate;
			previous = cycle;
		}
	}
	const from = parseISO(start);
	const lastDay = getLikelyLastDay(from, previous);
	const next = byDate.find((cycle) => cycle.startDate > start);
	return {
		from,
		to: next ? min([lastDay, getLastDay(next.startDate)]) : lastDay,
	};
}

/** Long enough to plan the next cycle, short enough not to nag. */
const REMINDER_DAYS = 7;

/**
 * The cycle about to end with nothing after it, `null` when no cycle covers
 * today, or undefined when there is nothing to remind of.
 */
export function findEndingCycle<TCycle extends CycleDates>(
	cycles: TCycle[],
	today = new Date()
): TCycle | null | undefined {
	const current = cycles.find(
		(cycle) => getCyclePeriod(cycle, toDay(today)) === "current"
	);
	if (!current) {
		return null;
	}
	const isFollowed = cycles.some(
		(cycle) => cycle.startDate === current.endDate
	);
	return isFollowed || getDaysLeft(current, today) > REMINDER_DAYS
		? undefined
		: current;
}

/** The cycles around one, from a list that has the latest first. */
export function getAdjacentCycles<TCycle extends { _id: string }>(
	cycles: TCycle[],
	cycleId: string
): { nextCycle?: TCycle; previousCycle?: TCycle } {
	const index = cycles.findIndex(({ _id }) => _id === cycleId);
	return index === -1
		? {}
		: { nextCycle: cycles[index - 1], previousCycle: cycles[index + 1] };
}

/** How long what is left has to last, while the cycle runs. */
export function describePace(
	cycle: CycleDates,
	left: number,
	formatMoney: (amount: number) => string
) {
	if (getCyclePeriod(cycle) !== "current") {
		return;
	}
	const days = getDaysLeft(cycle);
	const daysLeft = `${countDays(days)} left`;
	return left > 0 && days > 1
		? `${daysLeft} · ${formatMoney(left / days)} a day`
		: daysLeft;
}
