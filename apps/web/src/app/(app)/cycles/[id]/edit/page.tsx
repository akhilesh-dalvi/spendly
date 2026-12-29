"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { ChevronLeft, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import React, { useCallback, useState } from "react";
import { CycleForm } from "@/components/cycle-form";
import { DeleteCycleDialog } from "@/components/delete-cycle-dialog";
import { Loader } from "@/components/loader";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { useDeleteCycle } from "@/hooks/use-delete-cycle";

export default function EditCyclePage({
	params,
}: {
	params: Promise<{ id: string }>;
}) {
	const router = useRouter();
	const { id } = React.use(params);
	const cycleId = id as Id<"expense_cycles">;

	const { deleteCycle, isDeleting } = useDeleteCycle(cycleId);
	const cycle = useQuery(api.cycles.get, isDeleting ? "skip" : { cycleId });
	const [isConfirming, setIsConfirming] = useState(false);
	const confirmDelete = useCallback(() => setIsConfirming(true), []);
	const goBack = useCallback(() => router.back(), [router]);
	const viewCycles = useCallback(() => router.push("/cycles"), [router]);
	const handleSuccess = useCallback(
		() => router.push(`/cycles/${cycleId}`),
		[router, cycleId]
	);

	if (cycle === undefined) {
		return <Loader />;
	}

	if (!cycle) {
		return (
			<div className="flex h-full flex-col items-center justify-center space-y-4">
				<h1 className="font-bold text-2xl">Cycle not found</h1>
				<Button onClick={viewCycles}>Back to Cycles</Button>
			</div>
		);
	}

	return (
		<div className="mx-auto w-full max-w-2xl space-y-8">
			<div className="flex items-center gap-4">
				<Button
					className="rounded-full"
					onClick={goBack}
					size="icon"
					variant="ghost"
				>
					<ChevronLeft className="h-6 w-6" />
				</Button>
				<div>
					<h1 className="font-bold text-3xl tracking-tight">Edit Cycle</h1>
					<p className="text-muted-foreground text-sm">
						Update the name or dates for this period.
					</p>
				</div>
			</div>

			<Card className="border-none bg-card/50 shadow-sm">
				<CardHeader>
					<CardTitle>Cycle details</CardTitle>
					<CardDescription>
						Expenses follow the dates. You&apos;ll be asked before any leave
						this cycle.
					</CardDescription>
				</CardHeader>
				<CardContent>
					<CycleForm
						cycleId={cycleId}
						defaultValues={{
							endDate: cycle.endDate,
							name: cycle.name,
							startDate: cycle.startDate,
						}}
						onSuccess={handleSuccess}
					/>
				</CardContent>
			</Card>

			<Card className="border-destructive/20 bg-destructive/5">
				<CardHeader>
					<CardTitle className="text-destructive">Danger zone</CardTitle>
					<CardDescription>
						Once deleted, you cannot recover this cycle and its category
						configuration.
					</CardDescription>
				</CardHeader>
				<CardContent>
					<Button
						className="w-full sm:w-auto"
						onClick={confirmDelete}
						variant="destructive"
					>
						<Trash2 data-icon="inline-start" />
						Delete cycle
					</Button>
					<DeleteCycleDialog
						cycleId={cycleId}
						name={cycle.name}
						onDelete={deleteCycle}
						onOpenChange={setIsConfirming}
						open={isConfirming}
					/>
				</CardContent>
			</Card>
		</div>
	);
}
