"use client";

import { useSearchParams } from "next/navigation";
import { ExpenseForm } from "@/components/expense-form";
import { getNewExpenseProps } from "@/lib/new-expense";

export default function NewExpensePage() {
	const props = getNewExpenseProps(useSearchParams());

	return (
		<div className="container mx-auto max-w-lg py-10">
			<h1 className="mb-6 font-bold text-2xl">Add New Expense</h1>
			<div className="rounded-lg border bg-card p-6 shadow-sm">
				<ExpenseForm {...props} />
			</div>
		</div>
	);
}
