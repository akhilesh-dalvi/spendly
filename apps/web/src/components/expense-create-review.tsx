"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import { useQuery_experimental as useQuery } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { formatAccountMoney } from "@/lib/accounts";

export type ExpenseCreateInput = FunctionArgs<
	typeof api.expenses.previewCreate
>;
export type ExpenseReviewConfirmation = NonNullable<
	FunctionArgs<typeof api.expenses.create>["review"]
>;
export type ExpenseReviewSaveResult = "saved" | "changed" | "failed";

type Projection = NonNullable<
	FunctionReturnType<typeof api.expenses.previewCreate>
>;

function CategoryImpact({ projection }: { projection: Projection }) {
	const { category, currency, preferredCurrency } = projection;
	if (!category) {
		return null;
	}
	const money = (value: number) => formatAccountMoney(value, preferredCurrency);
	const remaining = (planned: number, spent: number) => {
		const difference = planned - spent;
		return difference < 0 && money(-difference) !== money(0)
			? `${money(-difference)} over budget`
			: `${money(Math.max(0, difference))} remaining`;
	};
	return (
		<section className="flex flex-col gap-1 border-t pt-3 text-sm">
			<h4 className="font-medium">Category impact</h4>
			<p>
				Spending: {money(category.spentBefore)} → {money(category.spentAfter)}
			</p>
			{category.plannedAmount === undefined ? (
				<p className="text-muted-foreground">No amount planned.</p>
			) : (
				<>
					<p className="text-muted-foreground">
						Planned: {money(category.plannedAmount)}
					</p>
					<p>
						{remaining(category.plannedAmount, category.spentBefore)} →{" "}
						{remaining(category.plannedAmount, category.spentAfter)}
					</p>
				</>
			)}
			{currency !== preferredCurrency && (
				<p className="text-muted-foreground">
					Category totals use {preferredCurrency}. Spendly does not convert
					amounts between currencies.
				</p>
			)}
		</section>
	);
}

function ReviewDetails({ projection }: { projection: Projection }) {
	const {
		account,
		amount,
		category,
		categorySource,
		currency,
		cycleName,
		date,
		spentOn,
		tagNames,
	} = projection;
	return (
		<>
			<div className="rounded-lg bg-muted p-3">
				<p className="font-semibold text-xl tabular-nums">
					{formatAccountMoney(amount, currency)}
				</p>
				{spentOn ? <p className="wrap-break-word text-sm">{spentOn}</p> : null}
			</div>
			<dl className="[&_dd]:wrap-break-word grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm [&_dd]:text-right [&_dt]:text-muted-foreground">
				<dt>Date</dt>
				<dd>{date}</dd>
				<dt>Cycle</dt>
				<dd>{cycleName ?? "No cycle"}</dd>
				<dt>Category</dt>
				<dd>
					{category?.name ?? "Uncategorized"}
					{categorySource === "history" && (
						<span className="block text-muted-foreground">
							Inferred from history
						</span>
					)}
				</dd>
				<dt>Tags</dt>
				<dd>{tagNames.join(", ") || "None"}</dd>
			</dl>
			<section className="flex flex-col gap-1 border-t pt-3 text-sm">
				<h4 className="font-medium">
					Account: {account?.name ?? "Unassigned"}
				</h4>
				{account ? (
					<p>
						Projected balance:{" "}
						{formatAccountMoney(account.balanceBefore, currency)} →{" "}
						{formatAccountMoney(account.balanceAfter, currency)}
					</p>
				) : (
					<p className="text-muted-foreground">
						No account balance will change.
					</p>
				)}
			</section>
			<CategoryImpact projection={projection} />
			{!cycleName && (
				<p className="text-muted-foreground text-sm">
					This expense won’t count toward a cycle budget.
				</p>
			)}
		</>
	);
}

export function ExpenseCreateReview({
	addAnother,
	input,
	onEdit,
	onSave,
}: {
	addAnother: boolean;
	input: ExpenseCreateInput;
	onEdit: () => void;
	onSave: (
		review: ExpenseReviewConfirmation
	) => Promise<ExpenseReviewSaveResult>;
}) {
	const query = useQuery({ args: input, query: api.expenses.previewCreate });
	let latest: Projection | null | undefined;
	if (query.status === "success") {
		latest = query.data;
	} else if (query.status === "error") {
		latest = null;
	}
	const [accepted, setAccepted] = useState<Projection>();
	const [rejectedSnapshot, setRejectedSnapshot] = useState<string>();
	const [retry, setRetry] = useState<ExpenseReviewConfirmation>();
	const [saving, setSaving] = useState(false);
	const requestId = useRef<string | null>(null);
	const heading = useRef<HTMLHeadingElement>(null);
	useEffect(() => heading.current?.focus(), []);
	useEffect(() => {
		if (latest && !accepted) {
			setAccepted(latest);
		}
	}, [accepted, latest]);

	const stale =
		accepted &&
		(latest?.snapshot !== accepted.snapshot ||
			rejectedSnapshot === accepted.snapshot);
	const refresh = useCallback(() => {
		if (latest && latest.snapshot !== rejectedSnapshot) {
			requestId.current = null;
			setAccepted(latest);
		}
	}, [latest, rejectedSnapshot]);
	const save = useCallback(async () => {
		if (saving || !(retry || (accepted && !stale))) {
			return;
		}
		requestId.current ??= crypto.randomUUID();
		const confirmation =
			retry ??
			(accepted && {
				requestId: requestId.current,
				snapshot: accepted.snapshot,
			});
		if (!confirmation) {
			return;
		}
		setSaving(true);
		try {
			const result = await onSave(confirmation);
			if (result === "changed") {
				setRetry(undefined);
				setRejectedSnapshot(confirmation.snapshot);
			} else if (result === "failed") {
				setRetry(confirmation);
			}
		} finally {
			setSaving(false);
		}
	}, [accepted, onSave, retry, saving, stale]);
	let saveLabel = retry ? "Retry save" : "Add Expense";
	if (saving) {
		saveLabel = "Adding…";
	}

	return (
		<div className="flex max-h-[65dvh] flex-col gap-3 overflow-y-auto p-1">
			<div className="flex items-center justify-between gap-2">
				<h3 className="font-semibold text-lg" ref={heading} tabIndex={-1}>
					Review expense
				</h3>
				<span className="text-muted-foreground text-sm">
					{retry ? "Save not confirmed" : "Not saved"}
				</span>
			</div>
			{latest === undefined && !accepted && (
				<p role="status">Preparing review…</p>
			)}
			{latest === null && !retry && (
				<Alert role="status">
					<AlertDescription>
						Review is unavailable. Return to the draft to check your selections.
					</AlertDescription>
				</Alert>
			)}
			{stale && latest && !saving && !retry && (
				<Alert role="status">
					<AlertDescription>
						Expense details or projections changed. Review the updated details
						before adding this expense.
					</AlertDescription>
				</Alert>
			)}
			{retry ? (
				<Alert role="status">
					<AlertDescription>
						We couldn’t confirm the save. Retry the same submission to avoid
						adding it twice.
					</AlertDescription>
				</Alert>
			) : null}
			{accepted ? <ReviewDetails projection={accepted} /> : null}
			{addAnother ? (
				<p className="text-muted-foreground text-sm">
					Add another expense is on.
				</p>
			) : null}
			<div className="flex flex-wrap justify-end gap-2">
				<Button
					disabled={saving || Boolean(retry)}
					onClick={onEdit}
					type="button"
					variant="outline"
				>
					Edit draft
				</Button>
				{stale && !retry ? (
					<Button
						disabled={saving || !latest || latest.snapshot === rejectedSnapshot}
						onClick={refresh}
						type="button"
					>
						Review changes
					</Button>
				) : (
					<Button
						disabled={saving || !(accepted || retry)}
						onClick={save}
						type="button"
					>
						{saveLabel}
					</Button>
				)}
			</div>
		</div>
	);
}
