"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { use } from "react";
import { CycleForm } from "@/components/cycle-form";
import { RouteDialog } from "@/components/route-dialog";
import { Skeleton } from "@/components/ui/skeleton";

export default function EditCycleModal({
	params,
}: {
	params: Promise<{ id: string }>;
}) {
	const { id } = use(params);
	const cycleId = id as Id<"expense_cycles">;
	const cycle = useQuery(api.cycles.get, { cycleId });
	return (
		<RouteDialog
			description="Expenses follow the dates. You'll be asked before any leave this cycle."
			title="Edit cycle"
		>
			{(close) =>
				cycle ? (
					<CycleForm
						cycleId={cycleId}
						defaultValues={{
							endDate: cycle.endDate,
							name: cycle.name,
							startDate: cycle.startDate,
						}}
						onSuccess={close}
					/>
				) : (
					<Skeleton className="h-52 w-full" />
				)
			}
		</RouteDialog>
	);
}
