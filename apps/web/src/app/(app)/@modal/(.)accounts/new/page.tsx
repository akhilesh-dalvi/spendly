"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import { useQuery } from "convex/react";
import { AccountForm } from "@/components/account-form";
import { RouteDialog } from "@/components/route-dialog";
import { Skeleton } from "@/components/ui/skeleton";

export default function NewAccountModal() {
	const user = useQuery(api.users.get);
	return (
		<RouteDialog
			description="Expenses and transfers keep its balance up to date."
			title="New account"
		>
			{(close) =>
				user === undefined ? (
					<Skeleton className="h-96 w-full" />
				) : (
					<AccountForm
						defaultCurrency={user.currency ?? "USD"}
						onSuccess={close}
					/>
				)
			}
		</RouteDialog>
	);
}
