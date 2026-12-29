import { format, parseISO, subDays } from "date-fns";

export type CyclePeriod = "current" | "past" | "upcoming";

/** Cycles are stored with the day after they end; people read their last day. */
export const getLastDay = (endDate: string) => subDays(parseISO(endDate), 1);

/** Where today falls for a cycle, whose own end date is no longer part of it. */
export function getCyclePeriod(
	cycle: { endDate: string; startDate: string },
	today = format(new Date(), "yyyy-MM-dd")
): CyclePeriod {
	if (cycle.startDate > today) {
		return "upcoming";
	}
	return today < cycle.endDate ? "current" : "past";
}
