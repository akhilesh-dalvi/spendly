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
			description="Start with its balance today. Future activity will keep it current."
			title="New account"
		>
			{(close) =>
				user === undefined ? (
					<Skeleton className="h-64 w-full" />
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
