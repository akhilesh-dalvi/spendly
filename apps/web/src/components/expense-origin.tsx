import { format } from "date-fns";
import {
	type ActionSource,
	ActionSourceIndicator,
} from "@/components/action-source-indicator";

/** When an expense was entered, which is not always the day it is for. */
export function ExpenseOrigin({
	expense,
}: {
	expense: {
		createdAt: number;
		createdSource?: ActionSource;
		lastModifiedSource?: ActionSource;
		revision?: number;
	};
}) {
	return (
		<span className="inline-flex items-center gap-1.5">
			Added on {format(expense.createdAt, "MMM d, yyyy")}
			<ActionSourceIndicator
				action={(expense.revision ?? 1) > 1 ? "updated" : "added"}
				source={expense.lastModifiedSource ?? expense.createdSource}
			/>
		</span>
	);
}
