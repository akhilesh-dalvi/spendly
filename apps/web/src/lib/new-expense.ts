import { isValid, parseISO } from "date-fns";

/** What a link to the new expense form already fills in. */
export function getNewExpenseDefaults(searchParams: {
	get: (name: string) => string | null;
}) {
	const date = parseISO(searchParams.get("date") ?? "");
	return {
		accountId: searchParams.get("accountId") ?? undefined,
		categoryId: searchParams.get("categoryId") ?? undefined,
		date: isValid(date) ? date : undefined,
	};
}
