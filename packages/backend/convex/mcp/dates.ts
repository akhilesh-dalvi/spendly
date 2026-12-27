import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { validateLocalDate } from "../domain/dates";
import { fail } from "./errors";

export const validateTimezone = (value: string): string => {
	if (!value || value.length > 100 || value.trim() !== value) {
		return fail("INVALID_INPUT");
	}
	try {
		return new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions()
			.timeZone;
	} catch {
		return fail("INVALID_INPUT");
	}
};

/** Filter before bounding results: newer, ended cycles must not hide an older match. */
export const matchingCyclesForDate = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	date: string
): Promise<Doc<"expense_cycles">[]> => {
	const matches = await ctx.db
		.query("expense_cycles")
		.withIndex("by_userId_dates", (q) =>
			q.eq("userId", userId).lte("startDate", date)
		)
		.filter((q) => q.gt(q.field("endDate"), date))
		.take(2);
	try {
		for (const cycle of matches) {
			validateLocalDate(cycle.startDate);
			validateLocalDate(cycle.endDate);
		}
	} catch {
		return fail("DATA_INTEGRITY_ERROR");
	}
	return matches;
};

export const resolveDate = (
	date: string | undefined,
	timezone: string | undefined,
	now = Date.now()
): string => {
	if (date !== undefined) {
		try {
			return validateLocalDate(date);
		} catch {
			return fail("INVALID_INPUT");
		}
	}
	if (!timezone) {
		return fail("TIMEZONE_REQUIRED");
	}
	const parts = new Intl.DateTimeFormat("en", {
		day: "2-digit",
		month: "2-digit",
		timeZone: validateTimezone(timezone),
		year: "numeric",
	}).formatToParts(new Date(now));
	const values = new Map(parts.map((part) => [part.type, part.value]));
	return validateLocalDate(
		`${values.get("year")}-${values.get("month")}-${values.get("day")}`
	);
};
