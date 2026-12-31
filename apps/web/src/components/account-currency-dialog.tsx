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
import { format, isValid, parseISO } from "date-fns";
import { ChevronDown, LoaderCircle, TriangleAlert } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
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
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import {
	Field,
	FieldDescription,
	FieldGroup,
	FieldLabel,
} from "@/components/ui/field";
import {
	formatAccountMoney,
	formatTransactionType,
	getAccountActionErrorMessage,
} from "@/lib/accounts";
import { reportError } from "@/lib/report-error";

type RecordedBalance = FunctionReturnType<
	typeof api.accounts.getRecordedBalance
>;
type Review = FunctionReturnType<typeof api.accounts.getLegacyCurrencyReview>;
type Preview = Extract<Review, { status: "preview" }>;
type SavedMoney = Preview["account"]["current"];
type Choice = SupportedCurrency | "";

const LIMITATIONS: Record<Preview["limitations"][number], string> = {
	expense_links_incomplete:
		"Some expenses don’t match this account’s activity.",
	opening_incomplete: "The opening balance doesn’t match the first entry.",
	transfer_counterparts_not_reviewed:
		"It has transfers, and the other accounts can’t be checked here.",
};

const plainNumber = new Intl.NumberFormat("en-US", {
	maximumFractionDigits: 20,
});

/** An amount with its saved currency, or a bare number when it has none. */
function formatSaved({ amount, currency }: SavedMoney) {
	if (amount === null) {
		return "Can’t be read";
	}
	return currency
		? formatAccountMoney(amount, currency)
		: plainNumber.format(amount);
}

function formatDay(day: string) {
	const date = parseISO(day);
	return isValid(date) ? format(date, "MMM d, yyyy") : "No date";
}

function SavedBalance({ badge, value }: { badge: string; value: string }) {
	return (
		<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
			<span className="text-muted-foreground text-sm">Current balance</span>
			<span className="flex min-w-0 flex-wrap items-center justify-end gap-2">
				<span className="break-all font-semibold text-xl tabular-nums tracking-tight">
					{value}
				</span>
				<Badge variant="outline">{badge}</Badge>
			</span>
		</div>
	);
}

/** Why the chosen currency cannot be this account's, in plain words. */
function describeProblems(
	preview: Preview,
	currency: SupportedCurrency,
	comparison: ReturnType<typeof compareAccountCurrency>
) {
	const { conflictingCurrencies, invalidAmounts, unsupportedUnits } =
		comparison;
	return [
		...(conflictingCurrencies.length > 0
			? [`Some entries are saved in ${conflictingCurrencies.join(" and ")}.`]
			: []),
		...(unsupportedUnits
			? ["Some entries use a currency Spendly doesn’t support."]
			: []),
		...(invalidAmounts ? [`Some amounts aren’t possible in ${currency}.`] : []),
		...preview.limitations.map((code) => LIMITATIONS[code]),
	];
}

function ProblemAlert({
	problems,
	title,
}: {
	problems: string[];
	title: string;
}) {
	return (
		<Alert role="group">
			<TriangleAlert aria-hidden="true" />
			<AlertTitle className="line-clamp-none">{title}</AlertTitle>
			<AlertDescription>
				{problems.map((problem) => (
					<p key={problem}>{problem}</p>
				))}
			</AlertDescription>
		</Alert>
	);
}

function SavedEntry({
	balance,
	choice,
	date,
	label,
	money,
}: {
	balance?: SavedMoney;
	choice: Choice;
	date: string;
	label: string;
	money: SavedMoney;
}) {
	const differs =
		choice !== "" &&
		[money, balance].some(
			(saved) => saved?.currency && saved.currency !== choice
		);
	return (
		<li className="flex items-start justify-between gap-4 px-3 py-2">
			<div className="min-w-0">
				<p className="font-medium">{label}</p>
				<p className="text-muted-foreground">{formatDay(date)}</p>
			</div>
			<div className="flex flex-col items-end text-right tabular-nums">
				<span className="flex items-center gap-2">
					{differs ? <Badge variant="outline">Not {choice}</Badge> : null}
					<span className="font-medium">{formatSaved(money)}</span>
				</span>
				{balance ? (
					<span className="text-muted-foreground">
						Balance {formatSaved(balance)}
					</span>
				) : null}
			</div>
		</li>
	);
}

function SavedEntries({
	choice,
	preview,
}: {
	choice: Choice;
	preview: Preview;
}) {
	// The other expenses have nothing to add to their own entry in the ledger.
	const expenses = preview.expenses.filter(
		({ money }) => money.moneyStatus !== "unknown"
	);
	return (
		<Collapsible className="flex flex-col gap-2">
			<CollapsibleTrigger asChild>
				<Button className="group -ml-2.5 self-start" size="sm" variant="ghost">
					Saved entries ({preview.ledger.length})
					<ChevronDown
						aria-hidden="true"
						className="transition-transform group-data-[state=open]:rotate-180"
						data-icon="inline-end"
					/>
				</Button>
			</CollapsibleTrigger>
			<CollapsibleContent className="flex flex-col gap-2 text-sm">
				<p className="text-muted-foreground">
					Amounts without a currency sign were saved without one.
				</p>
				<ul className="divide-y rounded-lg border">
					{preview.ledger.map((entry) => (
						<SavedEntry
							balance={entry.balanceAfter}
							choice={choice}
							date={entry.date}
							key={entry.id}
							label={formatTransactionType(entry.type)}
							money={entry.amount}
						/>
					))}
					{expenses.map((expense) => (
						<SavedEntry
							choice={choice}
							date={expense.date}
							key={expense.id}
							label="Expense details"
							money={expense.money}
						/>
					))}
				</ul>
			</CollapsibleContent>
		</Collapsible>
	);
}

/** What stands in the way of confirming, if anything does. */
function ReviewResult({
	choice,
	hasChanged,
	preview,
}: {
	choice: Choice;
	hasChanged: boolean;
	preview: Preview;
}) {
	if (choice) {
		const comparison = compareAccountCurrency(preview, choice);
		return comparison.canConfirm ? null : (
			<ProblemAlert
				problems={describeProblems(preview, choice, comparison)}
				title={
					comparison.conflictingCurrencies.length > 0
						? `${choice} doesn’t match this account`
						: `${choice} can’t be confirmed`
				}
			/>
		);
	}
	if (preview.limitations.length > 0) {
		return (
			<ProblemAlert
				problems={preview.limitations.map((code) => LIMITATIONS[code])}
				title="This account’s currency can’t be confirmed"
			/>
		);
	}
	return hasChanged ? (
		<FieldDescription>
			This account changed. Choose its currency again.
		</FieldDescription>
	) : null;
}

function CurrencyForm({
	accountId,
	name,
	onClose,
	preview,
}: {
	accountId: Id<"accounts">;
	name: string;
	onClose: () => void;
	preview: Preview;
}) {
	const confirm = useMutation(api.accounts.confirmLegacyCurrency);
	const pickerId = useId();
	const checkId = useId();
	const [choice, setChoice] = useState<Choice>("");
	const [isChecked, setIsChecked] = useState(false);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [reviewed, setReviewed] = useState(preview.reviewVersion);
	const [wasReset, setWasReset] = useState(false);
	// A choice only holds for the entries it was checked against. Clearing it
	// here, rather than remounting, keeps the focus where it is.
	if (reviewed !== preview.reviewVersion) {
		setReviewed(preview.reviewVersion);
		setWasReset(choice !== "" && !isSubmitting);
		setChoice("");
		setIsChecked(false);
	}
	const { confirmation } = preview;
	const { amount } = preview.account.current;
	const confirmed =
		confirmation?.status === "current" ? confirmation.currency : undefined;
	const comparison = choice
		? compareAccountCurrency(preview, choice)
		: undefined;
	const canConfirm =
		comparison?.canConfirm && amount !== null && choice !== confirmed;

	const changeChoice = useCallback((value: string) => {
		if (isSupportedCurrency(value)) {
			setChoice(value);
			setIsChecked(false);
			setWasReset(false);
		}
	}, []);
	const changeChecked = useCallback(
		(value: boolean | "indeterminate") => setIsChecked(value === true),
		[]
	);
	const handleSubmit = useCallback(
		async (event: React.FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			if (!(canConfirm && choice && isChecked) || isSubmitting) {
				return;
			}
			setIsSubmitting(true);
			try {
				await confirm({
					accountId,
					checkedOwnRecords: true,
					currency: choice,
					reviewVersion: preview.reviewVersion,
				});
				toast.success("Currency confirmed", {
					description: `${name} has ${formatAccountMoney(amount, choice)}.`,
				});
				onClose();
			} catch (error) {
				reportError(error, {
					feature: "accounts",
					operation: "confirm-currency",
				});
				toast.error(
					getAccountActionErrorMessage(error, "Failed to confirm the currency")
				);
			} finally {
				setIsSubmitting(false);
			}
		},
		[
			accountId,
			amount,
			canConfirm,
			choice,
			confirm,
			isChecked,
			isSubmitting,
			name,
			onClose,
			preview.reviewVersion,
		]
	);

	return (
		<form className="flex flex-col gap-6" onSubmit={handleSubmit}>
			<SavedBalance
				badge={confirmed ? "Confirmed by you" : "No currency saved"}
				value={
					confirmed && amount !== null
						? formatAccountMoney(amount, confirmed)
						: formatSaved(preview.account.current)
				}
			/>
			<FieldGroup>
				<Field>
					<FieldLabel htmlFor={pickerId} id={`${pickerId}-label`}>
						Currency
					</FieldLabel>
					<CurrencyPicker
						id={pickerId}
						labelledBy={`${pickerId}-label`}
						onChange={changeChoice}
						placeholder="Choose a currency"
						value={choice}
					/>
					<div className="empty:hidden" role="status">
						<ReviewResult
							choice={choice}
							hasChanged={wasReset || confirmation?.status === "stale"}
							preview={preview}
						/>
					</div>
				</Field>
				{canConfirm && choice ? (
					<Field orientation="horizontal">
						<Checkbox
							checked={isChecked}
							disabled={isSubmitting}
							id={checkId}
							onCheckedChange={changeChecked}
						/>
						<FieldLabel htmlFor={checkId}>
							My own records show {formatAccountMoney(amount, choice)}
						</FieldLabel>
					</Field>
				) : null}
			</FieldGroup>
			<SavedEntries choice={choice} preview={preview} />
			<DialogFooter>
				<Button
					disabled={isSubmitting}
					onClick={onClose}
					type="button"
					variant="outline"
				>
					Cancel
				</Button>
				<Button
					disabled={!(canConfirm && isChecked) || isSubmitting}
					type="submit"
				>
					{isSubmitting ? (
						<LoaderCircle className="animate-spin" data-icon="inline-start" />
					) : null}
					Confirm currency
				</Button>
			</DialogFooter>
		</form>
	);
}

function MissingCurrency({
	accountId,
	balance,
	name,
	onClose,
}: {
	accountId: Id<"accounts">;
	balance: RecordedBalance;
	name: string;
	onClose: () => void;
}) {
	const review = useQuery(api.accounts.getLegacyCurrencyReview, { accountId });
	switch (review?.status) {
		case "preview":
			return (
				<CurrencyForm
					accountId={accountId}
					name={name}
					onClose={onClose}
					preview={review}
				/>
			);
		case "row_limit":
		case "invalid_links":
			return (
				<>
					<SavedBalance
						badge="No currency saved"
						value={formatSaved(balance)}
					/>
					<ProblemAlert
						problems={[
							review.status === "row_limit"
								? `It has more than ${review.rowLimit} entries, too many to check here.`
								: "Some of its entries can’t be read.",
						]}
						title="This account’s currency can’t be confirmed"
					/>
				</>
			);
		default:
			return <Checking />;
	}
}

function Checking() {
	return (
		<p className="text-muted-foreground text-sm" role="status">
			Checking saved currency…
		</p>
	);
}

function describePurpose(balance: RecordedBalance | undefined) {
	switch (balance?.moneyStatus) {
		case "known":
			return "This is the currency saved with the account. Your preferred currency only changes how amounts look.";
		case "unknown":
			return "This account was saved without a currency. You can confirm the one it is in. Your balance and activity stay the same.";
		default:
			return "The currency saved with this account.";
	}
}

interface AccountCurrencyProps {
	accountId: Id<"accounts">;
	name: string;
	onClose: () => void;
}

function AccountCurrency({ accountId, name, onClose }: AccountCurrencyProps) {
	const balance = useQuery(api.accounts.getRecordedBalance, { accountId });
	let content = <Checking />;
	if (balance?.moneyStatus === "unknown") {
		content = (
			<MissingCurrency
				accountId={accountId}
				balance={balance}
				name={name}
				onClose={onClose}
			/>
		);
	} else if (balance?.moneyStatus === "known") {
		content = (
			<SavedBalance badge={balance.currency} value={formatSaved(balance)} />
		);
	} else if (balance) {
		content = (
			<ProblemAlert
				problems={[
					balance.moneyStatus === "unsupported"
						? "It uses a currency Spendly doesn’t support."
						: "The saved balance or its currency can’t be read.",
				]}
				title="This account’s currency can’t be shown"
			/>
		);
	}
	return (
		<>
			<DialogHeader>
				<DialogTitle>{name} currency</DialogTitle>
				<DialogDescription>{describePurpose(balance)}</DialogDescription>
			</DialogHeader>
			{content}
		</>
	);
}

/** Shows an account's own currency, or asks for it where none was saved. */
export function AccountCurrencyDialog({
	onCloseAutoFocus,
	onOpenChange,
	open,
	...props
}: AccountCurrencyProps & {
	onCloseAutoFocus: (event: Event) => void;
	onOpenChange: (open: boolean) => void;
	open: boolean;
}) {
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent
				className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
				onCloseAutoFocus={onCloseAutoFocus}
			>
				<AccountCurrency {...props} />
			</DialogContent>
		</Dialog>
	);
}
