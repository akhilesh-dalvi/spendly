"use client";

import { Clock3 } from "lucide-react";
import { type FormEvent, useCallback } from "react";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import {
	HIGH_IMPACT_TITLES,
	type HighImpactApprovalView,
} from "@/lib/high-impact-approval";
import { OperationEffects } from "./operation-effects";

const expiryFormat = new Intl.DateTimeFormat("en", {
	dateStyle: "medium",
	timeStyle: "short",
	timeZone: "UTC",
});

type Proposal = HighImpactApprovalView["proposal"];

function approvalCopy({ operation, archive }: Proposal) {
	const title = HIGH_IMPACT_TITLES[operation];
	if (archive) {
		const target =
			operation === "set_account_type_archived" ? "account type" : "account";
		return archive.after
			? { confirm: "Approve archiving", title: `Archive ${target}` }
			: { confirm: "Approve reactivation", title: `Reactivate ${target}` };
	}
	if (operation === "transfer") {
		return { confirm: "Approve transfer", title: "Record a transfer" };
	}
	if (operation === "reconcile_account") {
		return {
			confirm: "Approve adjustment",
			title: "Adjust an account balance",
		};
	}
	return {
		confirm: operation.startsWith("delete_")
			? "Approve deletion"
			: "Approve action",
		title,
	};
}

export function ApprovalForm({
	view,
	pending,
	onDecision,
}: {
	view: HighImpactApprovalView;
	pending: boolean;
	onDecision: (decision: "approve" | "deny") => Promise<void>;
}) {
	const { title, confirm } = approvalCopy(view.proposal);
	const expires = new Date(view.preparedExpiresAt);
	const submitLabel = pending ? "Saving…" : confirm;
	const handleSubmit = useCallback(
		async (event: FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			if (!pending) {
				await onDecision("approve");
			}
		},
		[onDecision, pending]
	);
	const handleDeny = useCallback(() => onDecision("deny"), [onDecision]);
	return (
		<form className="mx-auto w-full max-w-3xl" onSubmit={handleSubmit}>
			<Card className="gap-5">
				<CardHeader className="gap-2">
					<CardTitle>
						<h1 className="font-semibold text-2xl tracking-tight sm:text-3xl">
							{title}
						</h1>
					</CardTitle>
					<CardDescription className="break-words">
						Requested by{" "}
						<bdi className="font-medium text-foreground">
							{view.connectionName}
						</bdi>
					</CardDescription>
				</CardHeader>
				<CardContent className="flex flex-col gap-5">
					<OperationEffects proposal={view.proposal} />
					<Separator />
				</CardContent>
				<CardFooter className="flex flex-col items-stretch gap-4 sm:flex-row sm:items-center sm:justify-between">
					<div className="flex min-w-0 flex-col gap-1 text-muted-foreground text-xs">
						<p className="flex items-center gap-1.5">
							<Clock3 aria-hidden="true" className="size-3.5 shrink-0" />
							<span>
								Review by{" "}
								<time dateTime={expires.toISOString()}>
									{expiryFormat.format(expires)} UTC
								</time>
							</span>
						</p>
						<p>After approval, return to your AI app to finish.</p>
					</div>
					<div className="flex flex-wrap gap-2 sm:justify-end">
						<Button
							disabled={pending}
							onClick={handleDeny}
							type="button"
							variant="outline"
						>
							Cancel
						</Button>
						<Button disabled={pending} type="submit">
							{submitLabel}
						</Button>
					</div>
				</CardFooter>
			</Card>
		</form>
	);
}
