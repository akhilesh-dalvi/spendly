"use client";

import { useSearchParams } from "next/navigation";
import { ExpenseForm } from "@/components/expense-form";
import { RouteDialog } from "@/components/route-dialog";

export default function NewExpenseModal() {
	const searchParams = useSearchParams();
	const defaultValues = {
		accountId: searchParams.get("accountId") ?? undefined,
		categoryId: searchParams.get("categoryId") ?? undefined,
	};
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
