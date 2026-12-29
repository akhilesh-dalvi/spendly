import { api } from "@spendly/backend/convex/_generated/api";
import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { reportError } from "@/lib/report-error";

/** Deletes a cycle and returns to the list. */
export function useDeleteCycle(cycleId: Id<"expense_cycles">) {
	const router = useRouter();
	const removeCycle = useMutation(api.cycles.remove);
	/** Stays on after it worked: asking for a deleted cycle is an error. */
	const [isDeleting, setIsDeleting] = useState(false);
	const deleteCycle = useCallback(async () => {
		setIsDeleting(true);
		try {
			await removeCycle({ id: cycleId });
			toast.success("Cycle deleted");
			router.push("/cycles");
		} catch (error) {
			setIsDeleting(false);
			// An expense was added since the dialog looked.
			if (error instanceof ConvexError && error.data === "CYCLE_HAS_EXPENSES") {
				toast.error("This cycle has expenses, so it can't be deleted");
				return;
			}
			reportError(error, { feature: "cycles", operation: "delete" });
			toast.error("Failed to delete cycle");
		}
	}, [cycleId, removeCycle, router]);
	return { deleteCycle, isDeleting };
}
