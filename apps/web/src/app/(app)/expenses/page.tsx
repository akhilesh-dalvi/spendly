"use client";

import { ChevronLeft, Plus } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { ExpenseList } from "@/components/expense-list";
import { Loader } from "@/components/loader";
import { Button } from "@/components/ui/button";

function ExpensesPageLoading() {
	return (
		<div className="flex h-full w-full items-center justify-center">
			<Loader />
		</div>
	);
}

export default function ExpensesPage() {
	return (
		<Suspense fallback={<ExpensesPageLoading />}>
			<div className="space-y-8 py-3">
				<div className="flex items-center justify-between gap-4">
					<div className="flex items-center gap-4">
						<Button asChild size="icon" variant="ghost">
							<Link aria-label="Back to dashboard" href="/dashboard">
								<ChevronLeft className="h-5 w-5" />
							</Link>
						</Button>
						<div>
							<h1 className="font-bold text-3xl tracking-tight">Expenses</h1>
							<p className="text-muted-foreground text-sm max-sm:hidden">
								Search and filter your expense history.
							</p>
						</div>
					</div>
					<Button asChild className="max-sm:size-9 max-sm:has-[>svg]:px-0">
						<Link href="/expenses/new">
							<Plus data-icon="inline-start" />
							<span className="max-sm:sr-only">Add Expense</span>
						</Link>
					</Button>
				</div>

				<ExpenseList path="/expenses" />
			</div>
		</Suspense>
	);
}
