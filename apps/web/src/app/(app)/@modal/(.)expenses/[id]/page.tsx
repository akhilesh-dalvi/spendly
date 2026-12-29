"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { parseISO } from "date-fns";
import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { type MouseEvent, use, useCallback, useState } from "react";
import { toast } from "sonner";
import { ExpenseForm } from "@/components/expense-form";
import { ExpenseOrigin } from "@/components/expense-origin";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { reportError } from "@/lib/report-error";

export default function ExpenseDetailModal({
	params,
}: {
	params: Promise<{ id: string }>;
}) {
	const router = useRouter();
	const { id } = use(params);
	const [open, setOpen] = useState(true);
	const [isDeleted, setIsDeleted] = useState(false);
	const expense = useQuery(
		api.expenses.get,
		isDeleted ? "skip" : { expenseId: id as Id<"expenses"> }
	);
	const removeExpense = useMutation(api.expenses.remove);

	const handleOpenChange = useCallback(
		(val: boolean) => {
			setOpen(val);
			if (!val) {
				router.back();
			}
		},
		[router]
	);
	const close = useCallback(() => handleOpenChange(false), [handleOpenChange]);

	const stopPropagation = useCallback(
		(event: MouseEvent<HTMLButtonElement>) => event.stopPropagation(),
		[]
	);
	const handleDelete = useCallback(
		async (event: MouseEvent<HTMLButtonElement>) => {
			event.stopPropagation();
			try {
				await removeExpense({ id: id as Id<"expenses"> });
				setIsDeleted(true);
				toast.success("Expense deleted");
				handleOpenChange(false);
			} catch (error) {
				reportError(error, { feature: "expenses", operation: "delete" });
				toast.error(
					error instanceof Error ? error.message : "Failed to delete expense"
				);
			}
		},
		[id, removeExpense, handleOpenChange]
	);

	return (
		<Dialog onOpenChange={handleOpenChange} open={open}>
			<DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
				<DialogHeader>
					<DialogTitle>Edit Expense</DialogTitle>
					<DialogDescription>
						{expense === undefined ? (
							"Loading expense details"
						) : (
							<ExpenseOrigin expense={expense} />
						)}
					</DialogDescription>
				</DialogHeader>
				{expense === undefined ? (
					// About as tall as the form, so that the dialog keeps its size.
					<Skeleton className="h-184 w-full" />
				) : (
					<ExpenseForm
						defaultValues={{
							accountId: expense.accountId ?? "",
							amount: expense.amount,
							categoryId: expense.categoryId ?? "",
							date: parseISO(expense.date),
							spentOn: expense.spentOn ?? "",
							tagIds: expense.tagIds ?? [],
						}}
						expenseId={expense._id}
						onCancel={close}
						onSuccess={close}
						secondaryAction={
							<AlertDialog>
								<AlertDialogTrigger asChild>
									<Button
										onClick={stopPropagation}
										type="button"
										variant="outline"
									>
										<Trash2 data-icon="inline-start" />
										Delete
									</Button>
								</AlertDialogTrigger>
								<AlertDialogContent>
									<AlertDialogHeader>
										<AlertDialogTitle>Delete expense?</AlertDialogTitle>
										<AlertDialogDescription>
											This action cannot be undone. This will permanently remove
											the expense.
										</AlertDialogDescription>
									</AlertDialogHeader>
									<AlertDialogFooter>
										<AlertDialogCancel>Cancel</AlertDialogCancel>
										<AlertDialogAction
											onClick={handleDelete}
											variant="destructive"
										>
											Delete
										</AlertDialogAction>
									</AlertDialogFooter>
								</AlertDialogContent>
							</AlertDialog>
						}
					/>
				)}
			</DialogContent>
		</Dialog>
	);
}
