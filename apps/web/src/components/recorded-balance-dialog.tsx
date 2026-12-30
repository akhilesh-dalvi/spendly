"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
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
		case "unknown":
			return `${balance.amount} · currency unknown`;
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
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Recorded balance</DialogTitle>
					<DialogDescription>
						This read-only check uses the account’s recorded currency, not your
						display preference. It does not verify past balances or ledger
						entries.
					</DialogDescription>
				</DialogHeader>
				<p className="font-medium tabular-nums" role="status">
					{describeRecordedBalance(balance)}
				</p>
			</DialogContent>
		</Dialog>
	);
}
