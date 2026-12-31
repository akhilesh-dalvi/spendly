"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { compareAccountCurrency } from "@spendly/backend/convex/domain/accountCurrencyComparison";
import {
	isSupportedCurrency,
	type SupportedCurrency,
} from "@spendly/backend/convex/domain/currencies";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { ChevronDown, Info, TriangleAlert } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { CurrencyPicker } from "@/components/currency-picker";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Separator } from "@/components/ui/separator";

type Review = FunctionReturnType<typeof api.accounts.getLegacyCurrencyReview>;
type Preview = Extract<Review, { status: "preview" }>;
type ReviewMoney = Preview["account"]["current"];
type Candidate = SupportedCurrency | "";

const limitations: Record<Preview["limitations"][number], string> = {
	expense_links_incomplete: "Some expenses could not be matched to the ledger.",
	opening_incomplete: "The opening amount and ledger entry do not match.",
	transfer_counterparts_not_reviewed:
		"Only this side of each transfer was checked.",
};
const dates = new Intl.DateTimeFormat(undefined, {
	dateStyle: "medium",
	timeZone: "UTC",
});
const entryLabels = new Map([
	["opening_balance", "Opening balance"],
	["manual_adjustment", "Balance adjustment"],
	["expense", "Expense"],
	["transfer_in", "Transfer in"],
	["transfer_out", "Transfer out"],
]);

function displayDate(saved: string) {
	const date = new Date(`${saved}T00:00:00Z`);
	return !Number.isNaN(date.getTime()) &&
		date.toISOString().slice(0, 10) === saved
		? dates.format(date)
		: "Date unavailable";
}

function moneyConflicts(money: ReviewMoney, candidate: Candidate) {
	return (
		candidate !== "" && money.currency !== null && money.currency !== candidate
	);
}

function SavedValue({ money }: { money: ReviewMoney }) {
	if (money.amount === null) {
		return <span className="text-muted-foreground">Unavailable</span>;
	}
	const unit =
		money.moneyStatus === "unsupported"
			? "Unsupported unit"
			: (money.currency ?? "Unit unknown");
	return (
		<span className="inline-flex flex-wrap items-baseline justify-end gap-x-1.5 tabular-nums">
			<span>{money.amount}</span>
			<span className="text-muted-foreground">{unit}</span>
		</span>
	);
}

function ComparisonResult({
	assessment,
	candidate,
	preview,
}: {
	assessment: ReturnType<typeof compareAccountCurrency>;
	candidate: SupportedCurrency;
	preview: Preview;
}) {
	const { conflictingCurrencies, invalidAmounts, unsupportedUnits } =
		assessment;
	const [differentCurrency] = conflictingCurrencies;
	const otherIssues = preview.limitations.map((code) => limitations[code]);
	if (unsupportedUnits) {
		otherIssues.push("Some entries have an unsupported currency.");
	}
	if (invalidAmounts) {
		otherIssues.push(`Some amounts cannot be checked exactly in ${candidate}.`);
	}
	const hasConflict = conflictingCurrencies.length > 0;
	const hasIssues = !assessment.canConfirm;
	let title = "No conflict found in these records";
	if (hasConflict) {
		title =
			conflictingCurrencies.length === 1
				? `${candidate} conflicts with saved ${differentCurrency} entries`
				: `${candidate} conflicts with recorded currencies`;
	} else if (otherIssues.length > 0) {
		title = "This comparison is incomplete";
	}
	return (
		<Alert role="group" variant={hasIssues ? "destructive" : "default"}>
			{hasIssues ? (
				<TriangleAlert aria-hidden="true" />
			) : (
				<Info aria-hidden="true" />
			)}
			<AlertTitle className="line-clamp-none">{title}</AlertTitle>
			<AlertDescription>
				{(hasConflict || otherIssues.length === 0) && (
					<p>
						{hasConflict
							? "The account’s recorded currency is still unknown."
							: "This does not establish the account’s currency."}
					</p>
				)}
				{otherIssues.map((issue) => (
					<p key={issue}>{issue}</p>
				))}
			</AlertDescription>
		</Alert>
	);
}

function ConfirmationControls({
	accountId,
	amount,
	currency,
	reviewVersion,
}: {
	accountId: Id<"accounts">;
	amount: number;
	currency: SupportedCurrency;
	reviewVersion: string;
}) {
	const checkId = useId();
	const confirm = useMutation(api.accounts.confirmLegacyCurrency);
	const [checked, setChecked] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const changeChecked = useCallback((value: boolean | "indeterminate") => {
		setChecked(value === true);
	}, []);
	const save = useCallback(async () => {
		if (!checked || saving) {
			return;
		}
		setSaving(true);
		setError(null);
		try {
			await confirm({
				accountId,
				checkedOwnRecords: true,
				currency,
				reviewVersion,
			});
		} catch (cause) {
			setError(
				cause instanceof ConvexError &&
					cause.data === "LEGACY_CURRENCY_REVIEW_STALE"
					? "The review changed. Check the current records before saving."
					: "Couldn’t save the confirmation. Check the records and try again."
			);
		} finally {
			setChecked(false);
			setSaving(false);
		}
	}, [accountId, checked, confirm, currency, reviewVersion, saving]);
	return (
		<FieldGroup className="gap-3">
			<Field data-disabled={saving} orientation="horizontal">
				<Checkbox
					checked={checked}
					disabled={saving}
					id={checkId}
					onCheckedChange={changeChecked}
				/>
				<FieldLabel htmlFor={checkId}>
					I checked that this balance is {amount} {currency} against my own
					records.
				</FieldLabel>
			</Field>
			<Button disabled={!checked || saving} onClick={save} type="button">
				{saving ? "Saving…" : "Save confirmation"}
			</Button>
			{error ? (
				<p className="text-destructive text-sm" role="alert">
					{error}
				</p>
			) : null}
		</FieldGroup>
	);
}

function EvidenceRow({
	label,
	date,
	money,
	balanceAfter,
	candidate,
}: {
	label: string;
	date: string;
	money: ReviewMoney;
	balanceAfter?: ReviewMoney;
	candidate: Candidate;
}) {
	const conflict =
		moneyConflicts(money, candidate) ||
		(balanceAfter !== undefined && moneyConflicts(balanceAfter, candidate));
	return (
		<li className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 px-3 py-2.5">
			<div>
				<p className="font-medium">{label}</p>
				<p className="text-muted-foreground">{displayDate(date)}</p>
			</div>
			<div className="flex flex-col items-end gap-1 text-right">
				<SavedValue money={money} />
				{conflict ? <Badge variant="outline">Currency differs</Badge> : null}
			</div>
			{balanceAfter ? (
				<div className="col-span-2 flex flex-wrap justify-between gap-x-3 text-muted-foreground">
					<span>Balance after entry</span>
					<SavedValue money={balanceAfter} />
				</div>
			) : null}
		</li>
	);
}

function SavedRecords({
	candidate,
	preview,
}: {
	candidate: Candidate;
	preview: Preview;
}) {
	const count = preview.ledger.length + preview.expenses.length;
	return (
		<Collapsible className="flex flex-col gap-3">
			<CollapsibleTrigger asChild>
				<Button
					className="group h-auto min-h-10 w-full justify-between py-2"
					variant="outline"
				>
					<span>View saved records</span>
					<span className="flex items-center gap-2">
						<Badge variant="secondary">{count}</Badge>
						<ChevronDown
							aria-hidden="true"
							className="transition-transform group-data-[state=open]:rotate-180"
							data-icon="inline-end"
						/>
					</span>
				</Button>
			</CollapsibleTrigger>
			<CollapsibleContent className="flex flex-col gap-4 text-sm">
				<dl className="flex flex-wrap items-baseline justify-between gap-x-3 rounded-lg border px-3 py-2.5">
					<dt className="font-medium">Opening amount</dt>
					<dd>
						<SavedValue money={preview.account.opening} />
					</dd>
				</dl>
				<div className="flex flex-col gap-2">
					<h3 className="font-medium">Ledger entries</h3>
					{preview.ledger.length ? (
						<ul className="divide-y rounded-lg border">
							{preview.ledger.map((row) => (
								<EvidenceRow
									balanceAfter={row.balanceAfter}
									candidate={candidate}
									date={row.date}
									key={row.id}
									label={entryLabels.get(row.type) ?? "Ledger entry"}
									money={row.amount}
								/>
							))}
						</ul>
					) : (
						<p className="text-muted-foreground">No ledger entries found.</p>
					)}
				</div>
				<div className="flex flex-col gap-2">
					<h3 className="font-medium">Linked expenses</h3>
					{preview.expenses.length ? (
						<ul className="divide-y rounded-lg border">
							{preview.expenses.map((row) => (
								<EvidenceRow
									candidate={candidate}
									date={row.date}
									key={row.id}
									label="Expense"
									money={row.money}
								/>
							))}
						</ul>
					) : (
						<p className="text-muted-foreground">No linked expenses found.</p>
					)}
				</div>
			</CollapsibleContent>
		</Collapsible>
	);
}

interface Comparison {
	candidate: Candidate;
	reset: boolean;
	snapshot: string;
}

function EvidenceComparison({
	accountId,
	preview,
}: {
	accountId: Id<"accounts">;
	preview: Preview;
}) {
	const [comparison, setComparison] = useState<Comparison>({
		candidate: "",
		reset: false,
		snapshot: preview.snapshot,
	});
	const pickerId = useId();
	const snapshotChanged = comparison.snapshot !== preview.snapshot;
	const candidate = snapshotChanged ? "" : comparison.candidate;
	const assessment = candidate
		? compareAccountCurrency(preview, candidate)
		: null;
	const { amount } = preview.account.current;
	const currentCurrency =
		preview.confirmation?.status === "current"
			? preview.confirmation.currency
			: null;
	// Clear the old choice without remounting the picker or losing keyboard focus.
	if (snapshotChanged) {
		setComparison({
			candidate: "",
			reset: comparison.reset || comparison.candidate !== "",
			snapshot: preview.snapshot,
		});
	}
	const changeCandidate = useCallback(
		(value: string) => {
			if (isSupportedCurrency(value)) {
				setComparison({
					candidate: value,
					reset: false,
					snapshot: preview.snapshot,
				});
			}
		},
		[preview.snapshot]
	);
	return (
		<>
			<FieldGroup className="gap-3">
				<Field className="gap-2">
					<FieldLabel htmlFor={pickerId} id={`${pickerId}-label`}>
						Compare with
					</FieldLabel>
					<CurrencyPicker
						id={pickerId}
						labelledBy={`${pickerId}-label`}
						onChange={changeCandidate}
						placeholder="Choose a currency"
						value={candidate}
					/>
				</Field>
				<div role="status">
					{candidate && assessment ? (
						<ComparisonResult
							assessment={assessment}
							candidate={candidate}
							preview={preview}
						/>
					) : null}
					{candidate === "" && comparison.reset ? (
						<p className="text-muted-foreground text-sm">
							Saved records changed. Choose a currency again.
						</p>
					) : null}
				</div>
				{candidate === "" && preview.limitations.length > 0 ? (
					<Alert>
						<Info aria-hidden="true" />
						<AlertTitle className="line-clamp-none">
							Some records could not be checked
						</AlertTitle>
						<AlertDescription>
							{preview.limitations.map((code) => (
								<p key={code}>{limitations[code]}</p>
							))}
						</AlertDescription>
					</Alert>
				) : null}
			</FieldGroup>
			{candidate &&
			assessment?.canConfirm &&
			amount !== null &&
			candidate !== currentCurrency ? (
				<ConfirmationControls
					accountId={accountId}
					amount={amount}
					currency={candidate}
					key={`${preview.reviewVersion}:${candidate}`}
					reviewVersion={preview.reviewVersion}
				/>
			) : null}
			<Separator />
			<SavedRecords candidate={candidate} preview={preview} />
		</>
	);
}

function unavailableMessage(review: Review | undefined): string {
	switch (review?.status) {
		case "row_limit":
			return `More than ${review.rowLimit} saved records. A partial comparison would be misleading.`;
		case "invalid_links":
			return "Some saved records could not be checked. No comparison is shown.";
		case "not_legacy":
			return "A currency is now recorded for this account.";
		default:
			return "Checking saved records…";
	}
}

export function AccountCurrencyReview({
	accountId,
	currentBalance,
}: {
	accountId: Id<"accounts">;
	currentBalance: number;
}) {
	const review = useQuery(api.accounts.getLegacyCurrencyReview, { accountId });
	const amount =
		review?.status === "preview"
			? review.account.current.amount
			: currentBalance;
	const evidence = review?.status === "preview" ? review.confirmation : null;
	const confirmedCurrency =
		evidence?.status === "current" && amount !== null
			? evidence.currency
			: null;
	return (
		<section
			aria-label="Currency evidence preview"
			className="flex min-w-0 flex-col gap-4"
		>
			{review?.status === "not_legacy" ? null : (
				<dl className="flex flex-col gap-1.5 rounded-lg border bg-muted/40 px-4 py-3">
					<dt className="text-muted-foreground text-sm">
						Current saved balance
					</dt>
					<dd className="flex flex-wrap items-center gap-x-3 gap-y-1">
						<span className="break-all font-semibold text-3xl tabular-nums tracking-tight">
							{confirmedCurrency
								? `${amount} ${confirmedCurrency}`
								: (amount ?? "Unavailable")}
						</span>
						<Badge variant="outline">
							{confirmedCurrency ? "Owner confirmed" : "Currency not recorded"}
						</Badge>
					</dd>
					{confirmedCurrency ? (
						<dd className="text-muted-foreground text-sm">
							For this balance only. History is unchanged.
						</dd>
					) : null}
					{evidence?.status === "stale" ? (
						<dd className="text-muted-foreground text-sm">
							Saved records changed. The previous confirmation no longer
							applies.
						</dd>
					) : null}
				</dl>
			)}
			{review?.status === "preview" ? (
				<EvidenceComparison accountId={accountId} preview={review} />
			) : (
				<p className="text-muted-foreground text-sm" role="status">
					{unavailableMessage(review)}
				</p>
			)}
		</section>
	);
}
