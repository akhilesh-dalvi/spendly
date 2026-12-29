import { api } from "@spendly/backend/convex/_generated/api";
import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";

/** Asks before deleting a cycle, or says why it can't be deleted. */
export function DeleteCycleDialog({
	cycleId,
	name,
	onCloseAutoFocus,
	onDelete,
	onOpenChange,
	open,
}: {
	cycleId: Id<"expense_cycles">;
	name: string;
	onCloseAutoFocus?: (event: Event) => void;
	onDelete: () => void;
	onOpenChange: (open: boolean) => void;
	open: boolean;
}) {
	const expenses = useQuery(api.expenses.list, open ? { cycleId } : "skip");
	const hasExpenses = expenses !== undefined && expenses.length > 0;
	return (
		<AlertDialog onOpenChange={onOpenChange} open={open}>
			<AlertDialogContent onCloseAutoFocus={onCloseAutoFocus}>
				<AlertDialogHeader>
					<AlertDialogTitle>
						{hasExpenses ? `${name} has expenses` : `Delete ${name}?`}
					</AlertDialogTitle>
					<AlertDialogDescription>
						{hasExpenses
							? "Only a cycle without expenses can be deleted. Delete its expenses first, or change their dates to another cycle."
							: "This also deletes its categories and their budgets. It cannot be undone."}
					</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel>
						{hasExpenses ? "Close" : "Cancel"}
					</AlertDialogCancel>
					{hasExpenses ? null : (
						<AlertDialogAction
							disabled={expenses === undefined}
							onClick={onDelete}
							variant="destructive"
						>
							Delete cycle
						</AlertDialogAction>
					)}
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}
