"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { format } from "date-fns";
import {
	ArrowLeftRight,
	LoaderCircle,
	MoreHorizontal,
	SlidersHorizontal,
	TriangleAlert,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { AccountTypeIcon } from "@/components/account-type-icon";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
	formatAccountMoney,
	getAccountActionErrorMessage,
	type ResolvedAccount,
} from "@/lib/accounts";
import { getCurrencySymbol } from "@/lib/currencies";
import { reportError } from "@/lib/report-error";

type Account = ResolvedAccount;
type ActiveDialog = "adjust" | "transfer";

interface AccountActionDialogsProps {
	account: Account;
	accounts: Account[];
	defaultCurrency: string;
	presentation: "buttons" | "menu";
}

interface DialogControlProps {
	onOpenChange: (open: boolean) => void;
	open: boolean;
}

interface BalanceAdjustmentDialogProps extends DialogControlProps {
	account: Account;
	currency: string;
}

interface TransferDialogProps extends DialogControlProps {
	account: Account;
	accounts: Account[];
	defaultCurrency: string;
}

const getEligibleTransferAccounts = (account: Account, accounts: Account[]) =>
	accounts.filter(
		(candidate) => candidate._id !== account._id && !candidate.isArchived
	);

function NegativeBalanceWarning({
	balance,
	currency,
}: {
	balance: number;
	currency: string;
}) {
	return (
		<Alert>
			<TriangleAlert />
			<AlertTitle>This account will have a negative balance</AlertTitle>
			<AlertDescription>
				The resulting balance will be {formatAccountMoney(balance, currency)}.
				Spendly will record it without blocking the change.
			</AlertDescription>
		</Alert>
	);
}

function BalanceAdjustmentDialog({
	account,
	currency,
	onOpenChange,
	open,
}: BalanceAdjustmentDialogProps) {
	const updateBalance = useMutation(api.accounts.updateBalance);
	const [newBalance, setNewBalance] = useState(
		account.currentBalance.toString()
	);
	const [date, setDate] = useState(format(new Date(), "yyyy-MM-dd"));
	const [note, setNote] = useState("");
	const [balanceError, setBalanceError] = useState<string>();
	const [isSubmitting, setIsSubmitting] = useState(false);
	const parsedBalance = Number(newBalance);
	const hasValidBalance =
		newBalance.trim().length > 0 && Number.isFinite(parsedBalance);
	const adjustment = hasValidBalance
		? parsedBalance - account.currentBalance
		: undefined;

	const changeBalance = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setNewBalance(event.target.value),
		[]
	);
	const changeDate = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => setDate(event.target.value),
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
				setBalanceError("Enter a valid account balance.");
				return;
			}

			setBalanceError(undefined);
			if (adjustment === 0) {
				toast.info("The account balance already matches");
				onOpenChange(false);
				return;
			}

			setIsSubmitting(true);
			try {
				await updateBalance({
					accountId: account._id,
					date,
					newBalance: parsedBalance,
					note: note.trim() || undefined,
				});
				toast.success("Balance updated", {
					description: `${account.name} now matches ${formatAccountMoney(
						parsedBalance,
						currency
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
			account.name,
			date,
			parsedBalance,
			note,
			currency,
			onOpenChange,
		]
	);

	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Adjust {account.name}</DialogTitle>
					<DialogDescription>
						Enter the balance shown by your bank or wallet. Spendly will record
						the difference as a ledger adjustment.
					</DialogDescription>
				</DialogHeader>

				<form className="flex flex-col gap-6" onSubmit={handleSubmit}>
					<FieldGroup>
						<Field data-invalid={Boolean(balanceError)}>
							<FieldLabel htmlFor="adjusted-balance">
								Actual balance ({currency})
							</FieldLabel>
							<div className="relative">
								<span
									aria-hidden="true"
									className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted-foreground text-sm"
								>
									{getCurrencySymbol(currency)}
								</span>
								<Input
									aria-invalid={Boolean(balanceError)}
									autoFocus
									className={
										getCurrencySymbol(currency).length > 1
											? "pl-11 tabular-nums"
											: "pl-7 tabular-nums"
									}
									id="adjusted-balance"
									inputMode="decimal"
									onChange={changeBalance}
									step="0.01"
									type="number"
									value={newBalance}
								/>
							</div>
							<FieldDescription>
								Current Spendly balance:{" "}
								{formatAccountMoney(account.currentBalance, currency)}
								{adjustment === undefined || adjustment === 0
									? null
									: ` · Adjustment ${
											adjustment > 0 ? "+" : ""
										}${formatAccountMoney(adjustment, currency)}`}
							</FieldDescription>
							<FieldError>{balanceError}</FieldError>
						</Field>

						<Field>
							<FieldLabel htmlFor="adjustment-date">Date</FieldLabel>
							<Input
								id="adjustment-date"
								onChange={changeDate}
								required
								type="date"
								value={date}
							/>
						</Field>

						<Field>
							<FieldLabel htmlFor="adjustment-note">Note</FieldLabel>
							<Input
								id="adjustment-note"
								onChange={changeNote}
								placeholder="ATM correction, bank reconciliation…"
								value={note}
							/>
							<FieldDescription>Optional</FieldDescription>
						</Field>
					</FieldGroup>

					{hasValidBalance && parsedBalance < 0 ? (
						<NegativeBalanceWarning
							balance={parsedBalance}
							currency={currency}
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
						<Button disabled={isSubmitting} type="submit">
							{isSubmitting ? (
								<LoaderCircle
									className="animate-spin"
									data-icon="inline-start"
								/>
							) : (
								<SlidersHorizontal data-icon="inline-start" />
							)}
							Update balance
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

function TransferDialog({
	account,
	accounts,
	defaultCurrency,
	onOpenChange,
	open,
}: TransferDialogProps) {
	const router = useRouter();
	const transfer = useMutation(api.accounts.transfer);
	const [destinationId, setDestinationId] = useState<Id<"accounts">>();
	const [amount, setAmount] = useState("");
	const [date, setDate] = useState(format(new Date(), "yyyy-MM-dd"));
	const [note, setNote] = useState("");
	const [amountError, setAmountError] = useState<string>();
	const [destinationError, setDestinationError] = useState<string>();
	const [isSubmitting, setIsSubmitting] = useState(false);
	const currency = defaultCurrency;
	const eligibleAccounts = useMemo(
		() => getEligibleTransferAccounts(account, accounts),
		[account, accounts]
	);
	const parsedAmount = Number(amount);
	const hasValidAmount =
		amount.trim().length > 0 &&
		Number.isFinite(parsedAmount) &&
		parsedAmount > 0;
	const projectedBalance = hasValidAmount
		? account.currentBalance - parsedAmount
		: undefined;

	const changeDate = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => setDate(event.target.value),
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
	const selectDestination = useCallback(
		(value: string) => {
			const destination = eligibleAccounts.find(
				(candidate) => candidate._id === value
			);
			if (destination) {
				setDestinationId(destination._id);
			}
			setDestinationError(undefined);
		},
		[eligibleAccounts]
	);
	const close = useCallback(() => onOpenChange(false), [onOpenChange]);
	const handleSubmit = useCallback(
		async (event: React.FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			const nextAmountError = hasValidAmount
				? undefined
				: "Enter an amount greater than zero.";
			const nextDestinationError = destinationId
				? undefined
				: "Choose a destination account.";
			setAmountError(nextAmountError);
			setDestinationError(nextDestinationError);
			if (nextAmountError || nextDestinationError || !destinationId) {
				return;
			}

			setIsSubmitting(true);
			try {
				await transfer({
					amount: parsedAmount,
					date,
					fromAccountId: account._id,
					note: note.trim() || undefined,
					toAccountId: destinationId,
				});
				const destination = eligibleAccounts.find(
					(candidate) => candidate._id === destinationId
				);
				toast.success("Transfer recorded", {
					action: destination
						? {
								label: `View ${destination.name}`,
								onClick: () => router.push(`/accounts/${destination._id}`),
							}
						: undefined,
					description: destination
						? `${formatAccountMoney(parsedAmount, currency)} moved from ${account.name} to ${destination.name} (${destination.accountTypeName}).`
						: `${formatAccountMoney(parsedAmount, currency)} moved from ${account.name}.`,
				});
				onOpenChange(false);
			} catch (error) {
				reportError(error, { feature: "accounts", operation: "transfer" });
				toast.error(
					getAccountActionErrorMessage(error, "Failed to record the transfer")
				);
			} finally {
				setIsSubmitting(false);
			}
		},
		[
			hasValidAmount,
			destinationId,
			transfer,
			parsedAmount,
			date,
			account._id,
			account.name,
			note,
			eligibleAccounts,
			router,
			currency,
			onOpenChange,
		]
	);

	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Transfer from {account.name}</DialogTitle>
					<DialogDescription>
						Move money between active accounts. Both account balances will
						update together.
					</DialogDescription>
				</DialogHeader>

				<form className="flex flex-col gap-6" onSubmit={handleSubmit}>
					<FieldGroup>
						<Field data-invalid={Boolean(destinationError)}>
							<FieldLabel htmlFor="transfer-destination">
								Destination account
							</FieldLabel>
							<Select onValueChange={selectDestination} value={destinationId}>
								<SelectTrigger
									aria-invalid={Boolean(destinationError)}
									className="w-full"
									id="transfer-destination"
								>
									<SelectValue placeholder="Choose an account" />
								</SelectTrigger>
								<SelectContent>
									<SelectGroup>
										{eligibleAccounts.map((candidate) => (
											<SelectItem key={candidate._id} value={candidate._id}>
												<span className="flex items-center gap-2">
													<span
														className="flex size-6 items-center justify-center rounded-md bg-muted"
														style={
															candidate.accountTypeColor
																? { color: candidate.accountTypeColor }
																: undefined
														}
													>
														<AccountTypeIcon
															iconKey={candidate.accountTypeIcon}
														/>
													</span>
													<span>
														{candidate.name} · {candidate.accountTypeName} ·{" "}
														{formatAccountMoney(
															candidate.currentBalance,
															currency
														)}
													</span>
												</span>
											</SelectItem>
										))}
									</SelectGroup>
								</SelectContent>
							</Select>
							{eligibleAccounts.length === 0 ? (
								<FieldDescription>
									Create another active account before transferring.
								</FieldDescription>
							) : null}
							<FieldError>{destinationError}</FieldError>
						</Field>

						<Field data-invalid={Boolean(amountError)}>
							<FieldLabel htmlFor="transfer-amount">
								Amount ({currency})
							</FieldLabel>
							<div className="relative">
								<span
									aria-hidden="true"
									className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted-foreground text-sm"
								>
									{getCurrencySymbol(currency)}
								</span>
								<Input
									aria-invalid={Boolean(amountError)}
									className={
										getCurrencySymbol(currency).length > 1
											? "pl-11 tabular-nums"
											: "pl-7 tabular-nums"
									}
									id="transfer-amount"
									inputMode="decimal"
									min="0.01"
									onChange={changeAmount}
									step="0.01"
									type="number"
									value={amount}
								/>
							</div>
							<FieldDescription>
								Available balance:{" "}
								{formatAccountMoney(account.currentBalance, currency)}
							</FieldDescription>
							<FieldError>{amountError}</FieldError>
						</Field>

						<Field>
							<FieldLabel htmlFor="transfer-date">Date</FieldLabel>
							<Input
								id="transfer-date"
								onChange={changeDate}
								required
								type="date"
								value={date}
							/>
						</Field>

						<Field>
							<FieldLabel htmlFor="transfer-note">Note</FieldLabel>
							<Input
								id="transfer-note"
								onChange={changeNote}
								placeholder="Emergency fund, rent transfer…"
								value={note}
							/>
							<FieldDescription>Optional</FieldDescription>
						</Field>
					</FieldGroup>

					{projectedBalance !== undefined && projectedBalance < 0 ? (
						<NegativeBalanceWarning
							balance={projectedBalance}
							currency={currency}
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
							{isSubmitting ? (
								<LoaderCircle
									className="animate-spin"
									data-icon="inline-start"
								/>
							) : (
								<ArrowLeftRight data-icon="inline-start" />
							)}
							Record transfer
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
	presentation,
}: AccountActionDialogsProps) {
	const [activeDialog, setActiveDialog] = useState<ActiveDialog>();
	const currency = defaultCurrency;
	const openAdjust = useCallback(() => setActiveDialog("adjust"), []);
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
			{presentation === "menu" ? (
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<Button
							aria-label={`Actions for ${account.name}`}
							size="icon-sm"
							variant="ghost"
						>
							<MoreHorizontal />
						</Button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end">
						<DropdownMenuGroup>
							<DropdownMenuItem onSelect={openAdjust}>
								<SlidersHorizontal />
								Adjust balance
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={openTransfer}>
								<ArrowLeftRight />
								Transfer
							</DropdownMenuItem>
						</DropdownMenuGroup>
					</DropdownMenuContent>
				</DropdownMenu>
			) : (
				<>
					<Button onClick={openAdjust} variant="outline">
						<SlidersHorizontal data-icon="inline-start" />
						Adjust balance
					</Button>
					<Button onClick={openTransfer} variant="outline">
						<ArrowLeftRight data-icon="inline-start" />
						Transfer
					</Button>
				</>
			)}

			{activeDialog === "adjust" ? (
				<BalanceAdjustmentDialog
					account={account}
					currency={currency}
					onOpenChange={closeDialog}
					open
				/>
			) : null}

			{activeDialog === "transfer" ? (
				<TransferDialog
					account={account}
					accounts={accounts}
					defaultCurrency={defaultCurrency}
					onOpenChange={closeDialog}
					open
				/>
			) : null}
		</>
	);
}
