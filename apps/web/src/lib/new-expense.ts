import type { Id } from "@spendly/backend/convex/_generated/dataModel";

/** What a link to the new expense form already settles. */
export function getNewExpenseProps(searchParams: {
	get: (name: string) => string | null;
}) {
	return {
		cycleId: (searchParams.get("cycle") || undefined) as
			| Id<"expense_cycles">
			| undefined,
		defaultValues: {
			accountId: searchParams.get("accountId") ?? undefined,
			categoryId: searchParams.get("categoryId") ?? undefined,
		},
	};
}
