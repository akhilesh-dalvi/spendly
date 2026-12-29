"use client";

import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { useSearchParams } from "next/navigation";
import { CategoryForm } from "@/components/category-form";
import { RouteDialog } from "@/components/route-dialog";

export default function NewCategoryModal() {
	const cycleId = useSearchParams().get("id") as Id<"expense_cycles"> | null;
	return cycleId ? (
		<RouteDialog
			description="Create a new spending category for this cycle."
			title="Add Category"
		>
			{(close) => <CategoryForm cycleId={cycleId} onSuccess={close} />}
		</RouteDialog>
	) : null;
}
