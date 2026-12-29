"use client";

import { useSearchParams } from "next/navigation";
import { ExpenseForm } from "@/components/expense-form";
import { RouteDialog } from "@/components/route-dialog";
import { getNewExpenseProps } from "@/lib/new-expense";

export default function NewExpenseModal() {
	const props = getNewExpenseProps(useSearchParams());
	return (
		<RouteDialog
			description="Log an expense in a few quick steps."
			title="Add Expense"
		>
			{(close) => <ExpenseForm {...props} onSuccess={close} />}
		</RouteDialog>
	);
}
