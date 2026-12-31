"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { AccountCurrencyReview } from "@/components/account-currency-review";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/dialog";

type RecordedBalance = FunctionReturnType<
	typeof api.accounts.getRecordedBalance
>;

function describeRecordedBalance(balance: RecordedBalance | undefined) {
	switch (balance?.moneyStatus) {
		case "known":
			return `${balance.amount} ${balance.currency}`;
		case "unsupported":
			return `${balance.amount} · unsupported currency`;
		case "unavailable":
			return "Unavailable — stored values cannot be verified";
		default:
			return "Checking recorded balance…";
	}
}

export function RecordedBalanceDialog({
	accountId,
}: {
	accountId: Id<"accounts">;
}) {
	const [open, setOpen] = useState(false);
	const balance = useQuery(
		api.accounts.getRecordedBalance,
		open ? { accountId } : "skip"
	);
	const needsReview = balance?.moneyStatus === "unknown";
	return (
		<Dialog onOpenChange={setOpen} open={open}>
			<DialogTrigger asChild>
				<Button
					className="self-start @2xl:self-end"
					size="sm"
					variant="outline"
				>
					Check recorded balance
				</Button>
			</DialogTrigger>
			<DialogContent className="max-h-[calc(100dvh-2rem)] gap-5 overflow-y-auto max-sm:p-4">
				<DialogHeader className="pr-7 text-left">
					<DialogTitle>Recorded balance</DialogTitle>
					<DialogDescription>
						{needsReview
							? "Compare with your own records. This does not change your balance or history."
							: "Uses the account’s saved currency, not your display preference."}
					</DialogDescription>
				</DialogHeader>
				{balance?.moneyStatus === "unknown" ? (
					<AccountCurrencyReview
						accountId={accountId}
						currentBalance={balance.amount}
					/>
				) : (
					<p className="font-medium tabular-nums" role="status">
						{describeRecordedBalance(balance)}
					</p>
				)}
			</DialogContent>
		</Dialog>
	);
}
