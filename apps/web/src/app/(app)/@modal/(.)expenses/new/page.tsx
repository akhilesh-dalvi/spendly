"use client";

import { useSearchParams } from "next/navigation";
import { ExpenseForm } from "@/components/expense-form";
import { RouteDialog } from "@/components/route-dialog";
import { getNewExpenseDefaults } from "@/lib/new-expense";

export default function NewExpenseModal() {
	const defaultValues = getNewExpenseDefaults(useSearchParams());
	return (
		<RouteDialog
			description="Log an expense in a few quick steps."
			title="Add Expense"
		>
			{(close) => (
				<ExpenseForm defaultValues={defaultValues} onSuccess={close} />
			)}
		</RouteDialog>
	);
}
