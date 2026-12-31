"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import {
	CURRENCY_DECIMALS,
	type SupportedCurrency,
} from "@spendly/backend/convex/domain/currencies";
import { useMutation, useQuery } from "convex/react";
import { format, parseISO } from "date-fns";
import {
	ArrowLeftRight,
	HandCoins,
	LoaderCircle,
	SlidersHorizontal,
	TriangleAlert,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { AccountTypeIcon } from "@/components/account-type-icon";
import { BalanceInput } from "@/components/balance-input";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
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
	FieldError,
	FieldGroup,
	FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	describeBalance,
	flipIfOwed,
	formatAccountMoney,
	getAccountActionErrorMessage,
	isOwedAccount,
	type ResolvedAccount,
} from "@/lib/accounts";
import { reportError } from "@/lib/report-error";

type Account = ResolvedAccount;
type ActiveDialog = "adjust" | "payment" | "transfer";

interface AccountActionDialogsProps {
	account: Account;
	accounts: Account[];
	defaultCurrency: string;
}

interface DialogControlProps {
	onOpenChange: (open: boolean) => void;
	open: boolean;
}

interface BalanceAdjustmentDialogProps extends DialogControlProps {
	account: Account;
	preferredCurrency: string;
}

interface MoveMoneyDialogProps extends DialogControlProps {
	account: Account;
	accounts: Account[];
	currency: string;
	direction: Direction;
}

const getEligibleTransferAccounts = (account: Account, accounts: Account[]) =>
	accounts
		.filter(
			(candidate) => candidate._id !== account._id && !candidate.isArchived
		)
		// Money you have comes before money you owe.
		.sort((a, b) => Number(isOwedAccount(a)) - Number(isOwedAccount(b)));

/** Adding up many amounts leaves tiny errors, which are not a difference. */
const roundToCents = (amount: number) => Math.round(amount * 100) / 100;

/** What is recorded now, and how the entered balance changes it. */
function describeAdjustment(
	account: Account,
	adjustment: number | undefined,
	currency: string
) {
	const isOwed = isOwedAccount(account);
	const current = `Spendly has ${describeBalance(account.currentBalance, currency, isOwed)}.`;
	if (!adjustment) {
		return current;
	}
	const amount = formatAccountMoney(Math.abs(adjustment), currency);
	const goesUp = adjustment > 0;
	if (isOwed) {
		return `${current} This ${goesUp ? `takes ${amount} off` : `adds ${amount} to`} what you owe.`;
	}
	return `${current} This ${goesUp ? "adds" : "takes off"} ${amount}.`;
}

function NegativeBalanceWarning({
	balance,
	currency,
	name = "This account",
}: {
	balance: number;
	currency: string;
	name?: string;
}) {
	return (
		<Alert>
			<TriangleAlert />
			<AlertTitle>{name} will have a negative balance</AlertTitle>
			<AlertDescription>
				The resulting balance will be {formatAccountMoney(balance, currency)}.
				Spendly will record it without blocking the change.
			</AlertDescription>
		</Alert>
	);
}

function BalanceAdjustmentDialog({
	account,
	onOpenChange,
	open,
	preferredCurrency,
}: BalanceAdjustmentDialogProps) {
	const balance = useQuery(api.accounts.getBalanceAdjustmentContext, {
		accountId: account._id,
	});
	const known = balance?.status === "recorded";
	const currency = known ? balance.currency : preferredCurrency;
	const canAdjust = known || balance?.status === "legacy";
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Adjust {account.name}</DialogTitle>
					<DialogDescription>
						{isOwedAccount(account)
							? "Enter what you owe right now, as your bank shows it."
							: "Enter the balance your bank or wallet shows."}{" "}
						Spendly records the difference.
						{known && currency !== preferredCurrency
							? ` This account is in ${currency}.`
							: null}
					</DialogDescription>
				</DialogHeader>
				{canAdjust ? (
					<BalanceAdjustmentForm
						account={
							known ? { ...account, currentBalance: balance.amount } : account
						}
						currency={currency}
						key={
							known
								? `recorded:${balance.currency}`
								: `legacy:${preferredCurrency}`
						}
						onOpenChange={onOpenChange}
						recordedCurrency={known ? balance.currency : undefined}
					/>
				) : null}
				{balance && !canAdjust ? (
					<Alert>
						<TriangleAlert />
						<AlertTitle>This balance can’t be adjusted</AlertTitle>
						<AlertDescription>
							The saved balance or its currency can’t be read.
						</AlertDescription>
					</Alert>
				) : null}
				{balance ? null : (
					<p className="text-muted-foreground text-sm" role="status">
						Checking saved balance…
					</p>
				)}
			</DialogContent>
		</Dialog>
	);
}

function BalanceAdjustmentForm({
	account,
	currency,
	onOpenChange,
	recordedCurrency,
}: {
	account: Account;
	currency: string;
	onOpenChange: DialogControlProps["onOpenChange"];
	recordedCurrency?: SupportedCurrency;
}) {
	const updateBalance = useMutation(api.accounts.updateBalance);
	const isOwed = isOwedAccount(account);
	const [enteredBalance, setEnteredBalance] = useState(() =>
		flipIfOwed(
			recordedCurrency
				? account.currentBalance
				: roundToCents(account.currentBalance),
			isOwed
		).toString()
	);
	const [date, setDate] = useState(format(new Date(), "yyyy-MM-dd"));
	const [note, setNote] = useState("");
	const [balanceError, setBalanceError] = useState<string>();
	const [isSubmitting, setIsSubmitting] = useState(false);
	const newBalance = flipIfOwed(Number(enteredBalance), isOwed);
	const hasValidBalance =
		enteredBalance.trim().length > 0 && Number.isFinite(newBalance);
	const adjustment = hasValidBalance
		? roundToCents(newBalance - account.currentBalance)
		: undefined;

	const changeBalance = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setEnteredBalance(event.target.value),
		[]
	);
	const changeDate = useCallback(
		(day: Date) => setDate(format(day, "yyyy-MM-dd")),
		[]
	);
	const changeNote = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => setNote(event.target.value),
		[]
	);
	const close = useCallback(() => onOpenChange(false), [onOpenChange]);
	const handleSubmit = useCallback(
		async (event: React.FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			if (!hasValidBalance) {
				setBalanceError(
					isOwed
						? "Enter the amount you owe."
						: "Enter a valid account balance."
				);
				return;
			}

			setBalanceError(undefined);
			if (
				recordedCurrency
					? newBalance === account.currentBalance
					: adjustment === 0
			) {
				toast.info("The account balance already matches");
				onOpenChange(false);
				return;
			}

			setIsSubmitting(true);
			try {
				await updateBalance({
					accountId: account._id,
					date,
					...(recordedCurrency
						? { expectedRecordedCurrency: recordedCurrency }
						: {}),
					newBalance,
					note: note.trim() || undefined,
				});
				toast.success("Balance updated", {
					description: `${account.name} now matches ${describeBalance(
						newBalance,
						currency,
						isOwed
					)}.`,
				});
				onOpenChange(false);
			} catch (error) {
				reportError(error, {
					feature: "accounts",
					operation: "adjust-balance",
				});
				toast.error(
					getAccountActionErrorMessage(error, "Failed to update the balance")
				);
			} finally {
				setIsSubmitting(false);
			}
		},
		[
			hasValidBalance,
			adjustment,
			updateBalance,
			account._id,
			account.currentBalance,
			account.name,
			date,
			isOwed,
			newBalance,
			note,
			currency,
			onOpenChange,
			recordedCurrency,
		]
	);

	return (
		<form className="flex flex-col gap-6" onSubmit={handleSubmit}>
			<FieldGroup>
				<Field data-invalid={Boolean(balanceError)}>
					<FieldLabel htmlFor="adjusted-balance">
						{isOwed ? "Amount owed" : "Actual balance"} ({currency})
					</FieldLabel>
					<BalanceInput
						aria-describedby="adjusted-balance-description"
						aria-invalid={Boolean(balanceError)}
						autoFocus
						currency={currency}
						id="adjusted-balance"
						onChange={changeBalance}
						step={
							recordedCurrency && CURRENCY_DECIMALS[recordedCurrency] === 0
								? "1"
								: "0.01"
						}
						value={enteredBalance}
					/>
					<FieldDescription id="adjusted-balance-description">
						{describeAdjustment(account, adjustment, currency)}
					</FieldDescription>
					<FieldError>{balanceError}</FieldError>
				</Field>

				<Field>
					<FieldLabel htmlFor="adjustment-date">Date</FieldLabel>
					<DatePicker
						date={parseISO(date)}
						hasShortcuts
						id="adjustment-date"
						label="Date"
						maxDate={new Date()}
						onDateChange={changeDate}
					/>
				</Field>

				<Field>
					<FieldLabel htmlFor="adjustment-note">
						Note <span className="text-muted-foreground">(optional)</span>
					</FieldLabel>
					<Input
						id="adjustment-note"
						onChange={changeNote}
						placeholder="ATM correction, bank reconciliation…"
						value={note}
					/>
				</Field>
			</FieldGroup>

			{hasValidBalance && newBalance < 0 && !isOwed ? (
				<NegativeBalanceWarning balance={newBalance} currency={currency} />
			) : null}

			<DialogFooter>
				<Button
					disabled={isSubmitting}
					onClick={close}
					type="button"
					variant="outline"
				>
					Cancel
				</Button>
				<Button disabled={isSubmitting} type="submit">
					{isSubmitting ? (
						<LoaderCircle className="animate-spin" data-icon="inline-start" />
					) : (
						<SlidersHorizontal data-icon="inline-start" />
					)}
					Update balance
				</Button>
			</DialogFooter>
		</form>
	);
}

/** Money leaves the account in a transfer, and reaches it in a payment. */
type Direction = "payment" | "transfer";

const MOVE_TEXTS = {
	payment: {
		chooseError: "Choose the account you pay from.",
		chooseLabel: "Pay from",
		description: "Records the payment in both accounts.",
		done: "Payment recorded",
		failure: "Failed to record the payment",
		icon: HandCoins,
		notePlaceholder: "December statement…",
		submit: "Record payment",
	},
	transfer: {
		chooseError: "Choose a destination account.",
		chooseLabel: "Destination account",
		description:
			"Move money between active accounts. Both account balances will update together.",
		done: "Transfer recorded",
		failure: "Failed to record the transfer",
		icon: ArrowLeftRight,
		notePlaceholder: "Emergency fund, rent transfer…",
		submit: "Record transfer",
	},
} as const;

/** What is owed now, and what a payment of an amount makes of it. */
function describePayment(
	balance: number,
	amount: number | undefined,
	currency: string
) {
	const money = (value: number) =>
		formatAccountMoney(Math.abs(value), currency);
	let current = "Nothing is owed right now.";
	if (balance < 0) {
		current = `You owe ${money(balance)}.`;
	} else if (balance > 0) {
		current = `${money(balance)} in credit.`;
	}
	if (amount === undefined) {
		return current;
	}
	const rest = roundToCents(balance + amount);
	return rest === 0
		? `${current} This pays it off.`
		: `${current} This leaves ${describeBalance(rest, currency, true)}.`;
}

function AccountOption({
	account,
	currency,
}: {
	account: Account;
	currency: string;
}) {
	return (
		<SelectItem value={account._id}>
			<span className="flex items-center gap-2">
				<span
					className="flex size-6 items-center justify-center rounded-md bg-muted"
					style={
						account.accountTypeColor
							? { color: account.accountTypeColor }
							: undefined
					}
				>
					<AccountTypeIcon iconKey={account.accountTypeIcon} />
				</span>
				<span>
					{account.name} · {account.accountTypeName} ·{" "}
					{describeBalance(
						account.currentBalance,
						currency,
						isOwedAccount(account)
					)}
				</span>
			</span>
		</SelectItem>
	);
}

/** Moves money out of an account, or into one to pay what is owed on it. */
function MoveMoneyDialog({
	account,
	accounts,
	currency,
	direction,
	onOpenChange,
	open,
}: MoveMoneyDialogProps) {
	const router = useRouter();
	const transfer = useMutation(api.accounts.transfer);
	const texts = MOVE_TEXTS[direction];
	const isPayment = direction === "payment";
	const [otherId, setOtherId] = useState("");
	const [amount, setAmount] = useState(() =>
		isPayment && account.currentBalance < 0
			? roundToCents(-account.currentBalance).toString()
			: ""
	);
	const [date, setDate] = useState(format(new Date(), "yyyy-MM-dd"));
	const [note, setNote] = useState("");
	const [amountError, setAmountError] = useState<string>();
	const [otherError, setOtherError] = useState<string>();
	const [isSubmitting, setIsSubmitting] = useState(false);
	const eligibleAccounts = useMemo(
		() => getEligibleTransferAccounts(account, accounts),
		[account, accounts]
	);
	const other = eligibleAccounts.find(({ _id }) => _id === otherId);
	const source = isPayment ? other : account;
	const destination = isPayment ? account : other;
	const parsedAmount = Number(amount);
	const hasValidAmount =
		amount.trim().length > 0 &&
		Number.isFinite(parsedAmount) &&
		parsedAmount > 0;
	const sourceBalance =
		source && hasValidAmount && !isOwedAccount(source)
			? roundToCents(source.currentBalance - parsedAmount)
			: undefined;

	const changeDate = useCallback(
		(day: Date) => setDate(format(day, "yyyy-MM-dd")),
		[]
	);
	const changeNote = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => setNote(event.target.value),
		[]
	);
	const changeAmount = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => {
			setAmount(event.target.value);
			setAmountError(undefined);
		},
		[]
	);
	const selectOther = useCallback((value: string) => {
		setOtherId(value);
		setOtherError(undefined);
	}, []);
	const close = useCallback(() => onOpenChange(false), [onOpenChange]);
	const handleSubmit = useCallback(
		async (event: React.FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			setAmountError(
				hasValidAmount ? undefined : "Enter an amount greater than zero."
			);
			setOtherError(other ? undefined : texts.chooseError);
			if (!(hasValidAmount && other && source && destination)) {
				return;
			}

			setIsSubmitting(true);
			try {
				await transfer({
					amount: parsedAmount,
					date,
					fromAccountId: source._id,
					note: note.trim() || undefined,
					toAccountId: destination._id,
				});
				toast.success(texts.done, {
					action: {
						label: `View ${other.name}`,
						onClick: () => router.push(`/accounts/${other._id}`),
					},
					description: `${formatAccountMoney(parsedAmount, currency)} moved from ${source.name} to ${destination.name} (${destination.accountTypeName}).`,
				});
				onOpenChange(false);
			} catch (error) {
				reportError(error, { feature: "accounts", operation: "transfer" });
				toast.error(getAccountActionErrorMessage(error, texts.failure));
			} finally {
				setIsSubmitting(false);
			}
		},
		[
			hasValidAmount,
			other,
			source,
			destination,
			texts,
			transfer,
			parsedAmount,
			date,
			note,
			router,
			currency,
			onOpenChange,
		]
	);

	const Icon = isSubmitting ? LoaderCircle : texts.icon;
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
				<DialogHeader>
					<DialogTitle>
						{isPayment ? "Pay" : "Transfer from"} {account.name}
					</DialogTitle>
					<DialogDescription>{texts.description}</DialogDescription>
				</DialogHeader>

				<form className="flex flex-col gap-6" onSubmit={handleSubmit}>
					<FieldGroup>
						<Field data-invalid={Boolean(otherError)}>
							<FieldLabel htmlFor="transfer-account">
								{texts.chooseLabel}
							</FieldLabel>
							<Select onValueChange={selectOther} value={otherId}>
								<SelectTrigger
									aria-invalid={Boolean(otherError)}
									className="w-full"
									id="transfer-account"
								>
									<SelectValue placeholder="Choose an account" />
								</SelectTrigger>
								<SelectContent>
									<SelectGroup>
										{eligibleAccounts.map((candidate) => (
											<AccountOption
												account={candidate}
												currency={currency}
												key={candidate._id}
											/>
										))}
									</SelectGroup>
								</SelectContent>
							</Select>
							{eligibleAccounts.length === 0 ? (
								<FieldDescription>
									{isPayment
										? "Create the account you pay from first."
										: "Create another active account before transferring."}
								</FieldDescription>
							) : null}
							<FieldError>{otherError}</FieldError>
						</Field>

						<Field data-invalid={Boolean(amountError)}>
							<FieldLabel htmlFor="transfer-amount">
								Amount ({currency})
							</FieldLabel>
							<BalanceInput
								aria-describedby="transfer-amount-description"
								aria-invalid={Boolean(amountError)}
								currency={currency}
								id="transfer-amount"
								min="0.01"
								onChange={changeAmount}
								value={amount}
							/>
							<FieldDescription id="transfer-amount-description">
								{isPayment
									? describePayment(
											roundToCents(account.currentBalance),
											hasValidAmount ? parsedAmount : undefined,
											currency
										)
									: `In ${account.name}: ${describeBalance(
											account.currentBalance,
											currency,
											isOwedAccount(account)
										)}`}
							</FieldDescription>
							<FieldError>{amountError}</FieldError>
						</Field>

						<Field>
							<FieldLabel htmlFor="transfer-date">Date</FieldLabel>
							<DatePicker
								date={parseISO(date)}
								hasShortcuts
								id="transfer-date"
								label="Date"
								onDateChange={changeDate}
							/>
						</Field>

						<Field>
							<FieldLabel htmlFor="transfer-note">
								Note <span className="text-muted-foreground">(optional)</span>
							</FieldLabel>
							<Input
								id="transfer-note"
								onChange={changeNote}
								placeholder={texts.notePlaceholder}
								value={note}
							/>
						</Field>
					</FieldGroup>

					{sourceBalance !== undefined && sourceBalance < 0 ? (
						<NegativeBalanceWarning
							balance={sourceBalance}
							currency={currency}
							name={isPayment ? source?.name : undefined}
						/>
					) : null}

					<DialogFooter>
						<Button
							disabled={isSubmitting}
							onClick={close}
							type="button"
							variant="outline"
						>
							Cancel
						</Button>
						<Button
							disabled={isSubmitting || eligibleAccounts.length === 0}
							type="submit"
						>
							<Icon
								className={isSubmitting ? "animate-spin" : undefined}
								data-icon="inline-start"
							/>
							{texts.submit}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

export function AccountActionDialogs({
	account,
	accounts,
	defaultCurrency,
}: AccountActionDialogsProps) {
	const [activeDialog, setActiveDialog] = useState<ActiveDialog>();
	const currency = defaultCurrency;
	const openAdjust = useCallback(() => setActiveDialog("adjust"), []);
	const openPayment = useCallback(() => setActiveDialog("payment"), []);
	const openTransfer = useCallback(() => setActiveDialog("transfer"), []);
	const closeDialog = useCallback((open: boolean) => {
		if (!open) {
			setActiveDialog(undefined);
		}
	}, []);

	if (account.isArchived) {
		return null;
	}

	return (
		<>
			{isOwedAccount(account) ? (
				<Button onClick={openPayment} variant="outline">
					<HandCoins data-icon="inline-start" />
					Pay bill
				</Button>
			) : null}
			<Button onClick={openTransfer} variant="outline">
				<ArrowLeftRight data-icon="inline-start" />
				Transfer
			</Button>
			<Button onClick={openAdjust} variant="outline">
				<SlidersHorizontal data-icon="inline-start" />
				Adjust balance
			</Button>

			{activeDialog === "adjust" ? (
				<BalanceAdjustmentDialog
					account={account}
					onOpenChange={closeDialog}
					open
					preferredCurrency={currency}
				/>
			) : null}

			{activeDialog === "transfer" || activeDialog === "payment" ? (
				<MoveMoneyDialog
					account={account}
					accounts={accounts}
					currency={currency}
					direction={activeDialog}
					onOpenChange={closeDialog}
					open
				/>
			) : null}
		</>
	);
}
