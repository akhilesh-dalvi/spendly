"use client";

import { CycleForm } from "@/components/cycle-form";
import { RouteDialog } from "@/components/route-dialog";

export default function NewCycleModal() {
	return (
		<RouteDialog
			description="Set up the next period you want to track."
			title="New cycle"
		>
			{(close) => <CycleForm onSuccess={close} />}
		</RouteDialog>
	);
}
