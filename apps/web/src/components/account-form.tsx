"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Doc, Id } from "@spendly/backend/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { format, parseISO } from "date-fns";
import { CircleAlert, Info, Pencil, Plus, Save } from "lucide-react";
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { AccountTypeEditorDialog } from "@/components/account-type-editor-dialog";
import { AccountTypeIcon } from "@/components/account-type-icon";
import { BalanceInput } from "@/components/balance-input";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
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
	flipIfOwed,
	formatAccountMoney,
	getAccountActionErrorMessage,
} from "@/lib/accounts";
import { reportError } from "@/lib/report-error";

const getLocalToday = () => format(new Date(), "yyyy-MM-dd");

const getOpeningEntryErrors = (balance: number, date: string) => ({
	balanceError: Number.isFinite(balance)
		? undefined
		: "Enter a valid opening balance.",
	openingDateError:
		date > getLocalToday() ? "Choose today or an earlier date." : undefined,
});

interface AccountFormDefaults {
	accountTypeId: Id<"account_types">;
	name: string;
}

interface AccountFormProps {
	accountId?: Id<"accounts">;
	allowAccountTypeManagement?: boolean;
	defaultCurrency: string;
	defaultValues?: AccountFormDefaults;
	onSuccess: (accountId: Id<"accounts">) => void;
}

interface AccountTypeFieldProps {
	accountTypeError?: string;
	accountTypesLoading: boolean;
	allowManagement: boolean;
	isOpen: boolean;
	onManage: (mode: "create" | "edit") => void;
	onOpenChange: (open: boolean) => void;
	onSelect: (accountTypeId: Id<"account_types">) => void;
	selectableAccountTypes: Doc<"account_types">[];
	selectedAccountType?: Doc<"account_types">;
	value?: Id<"account_types">;
}

function AccountTypeField({
	accountTypeError,
	accountTypesLoading,
	allowManagement,
	isOpen,
	onManage,
	onOpenChange,
	onSelect,
	selectableAccountTypes,
	selectedAccountType,
	value,
}: AccountTypeFieldProps) {
	const selectType = useCallback(
		(nextValue: string) => {
			const selected = selectableAccountTypes.find(
				(type) => type._id === nextValue
			);
			if (selected) {
				onSelect(selected._id);
			}
		},
		[onSelect, selectableAccountTypes]
	);
	const createType = useCallback(() => onManage("create"), [onManage]);
	const editType = useCallback(() => onManage("edit"), [onManage]);
	return (
		<Field data-invalid={Boolean(accountTypeError)}>
			<FieldLabel htmlFor="account-type">Account type</FieldLabel>
			<Select
				disabled={
					accountTypesLoading ||
					(!allowManagement && selectableAccountTypes.length === 0)
				}
				onOpenChange={onOpenChange}
				onValueChange={selectType}
				open={isOpen}
				value={value ?? ""}
			>
				<SelectTrigger
					aria-invalid={Boolean(accountTypeError)}
					className="w-full"
					id="account-type"
				>
					<SelectValue placeholder="Choose an account type" />
				</SelectTrigger>
				<SelectContent>
					{allowManagement ? (
						<div className="grid grid-cols-2 gap-1 border-b p-1">
							<Button
								className="justify-start"
								onClick={createType}
								size="sm"
								type="button"
								variant="ghost"
							>
								<Plus data-icon="inline-start" />
								New type
							</Button>
							<Button
								className="justify-start"
								disabled={!selectedAccountType}
								onClick={editType}
								size="sm"
								type="button"
								variant="ghost"
							>
								<Pencil data-icon="inline-start" />
								Edit selected
							</Button>
						</div>
					) : null}
					<SelectGroup>
						{selectableAccountTypes.length === 0 ? (
							<p className="px-2 py-3 text-muted-foreground text-sm">
								No active account types yet.
							</p>
						) : null}
						{selectableAccountTypes.map((accountType) => (
							<SelectItem key={accountType._id} value={accountType._id}>
								<span className="flex items-center gap-2">
									<span
										className="flex size-6 items-center justify-center rounded-md bg-muted"
										style={
											accountType.color
												? { color: accountType.color }
												: undefined
										}
									>
										<AccountTypeIcon iconKey={accountType.icon} />
									</span>
									<span>{accountType.name}</span>
									{accountType.isArchived ? (
										<span className="text-muted-foreground">(Archived)</span>
									) : null}
								</span>
							</SelectItem>
						))}
					</SelectGroup>
				</SelectContent>
			</Select>
			<FieldDescription>
				{selectedAccountType?.balanceNature === "liability"
					? "Tracks money owed, such as credit cards or loans."
					: "Tracks money available, such as cash, checking, or savings."}
			</FieldDescription>
			<FieldError>{accountTypeError}</FieldError>
		</Field>
	);
}

function OpeningBalanceField({
	currency,
	error,
	isOwed,
	onChange,
	value,
}: {
	currency: string;
	error?: string;
	isOwed: boolean;
	onChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
	value: string;
}) {
	const balance = flipIfOwed(Number(value), isOwed);
	return (
		<Field data-invalid={Boolean(error)}>
			<FieldLabel htmlFor="starting-balance">
				{isOwed ? "Amount owed" : "Opening balance"} ({currency})
			</FieldLabel>
			<BalanceInput
				aria-describedby="starting-balance-description"
				aria-invalid={Boolean(error)}
				currency={currency}
				id="starting-balance"
				onChange={onChange}
				value={value}
			/>
			<FieldDescription id="starting-balance-description">
				{isOwed && balance !== 0
					? `Shows as ${formatAccountMoney(balance, currency)} in your accounts.`
					: "You can't edit this later, only adjust the balance."}
			</FieldDescription>
			<FieldError>{error}</FieldError>
		</Field>
	);
}

function OpeningDateField({
	error,
	onChange,
	value,
}: {
	error?: string;
	onChange: (date: Date) => void;
	value: string;
}) {
	return (
		<Field data-invalid={Boolean(error)}>
			<FieldLabel htmlFor="opening-date">Opening date</FieldLabel>
			<DatePicker
				aria-describedby="opening-date-description"
				aria-invalid={Boolean(error)}
				date={parseISO(value)}
				id="opening-date"
				label="Opening date"
				maxDate={new Date()}
				onDateChange={onChange}
			/>
			<FieldDescription id="opening-date-description">
				The day this balance is from.
			</FieldDescription>
			<FieldError>{error}</FieldError>
		</Field>
	);
}

export function AccountForm({
	accountId,
	allowAccountTypeManagement = false,
	defaultCurrency,
	defaultValues,
	onSuccess,
}: AccountFormProps) {
	const createAccount = useMutation(api.accounts.create);
	const updateAccount = useMutation(api.accounts.update);
	const accountTypes = useQuery(api.accountTypes.list, {
		includeArchived: true,
	});
	const [name, setName] = useState(defaultValues?.name ?? "");
	const [accountTypeId, setAccountTypeId] = useState<
		Id<"account_types"> | undefined
	>(undefined);
	const [startingBalance, setStartingBalance] = useState("");
	const [openingDate, setOpeningDate] = useState(getLocalToday);
	const [nameError, setNameError] = useState<string>();
	const [accountTypeError, setAccountTypeError] = useState<string>();
	const [balanceError, setBalanceError] = useState<string>();
	const [openingDateError, setOpeningDateError] = useState<string>();
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [isAccountTypeSelectOpen, setIsAccountTypeSelectOpen] = useState(false);
	const [accountTypeDialogMode, setAccountTypeDialogMode] = useState<
		"create" | "edit" | null
	>(null);
	const isEditing = Boolean(accountId);
	const activeAccountTypes =
		accountTypes?.filter((accountType) => !accountType.isArchived) ?? [];
	const currentAccountType = accountTypes?.find(
		(accountType) => accountType._id === defaultValues?.accountTypeId
	);
	const selectableAccountTypes = useMemo(
		() =>
			accountTypes?.filter(
				(accountType) =>
					!accountType.isArchived ||
					accountType._id === defaultValues?.accountTypeId
			) ?? [],
		[accountTypes, defaultValues?.accountTypeId]
	);
	const resolvedAccountTypeId =
		accountTypeId ?? defaultValues?.accountTypeId ?? activeAccountTypes[0]?._id;
	const selectedAccountType = selectableAccountTypes.find(
		(accountType) => accountType._id === resolvedAccountTypeId
	);
	const hasNoActiveAccountTypes =
		accountTypes !== undefined && activeAccountTypes.length === 0;
	const isCurrentTypeArchived = Boolean(currentAccountType?.isArchived);
	const openAccountTypeDialog = useCallback((mode: "create" | "edit") => {
		setIsAccountTypeSelectOpen(false);
		setAccountTypeDialogMode(mode);
	}, []);
	const createType = useCallback(
		() => openAccountTypeDialog("create"),
		[openAccountTypeDialog]
	);
	const changeName = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => setName(event.target.value),
		[]
	);
	const changeBalance = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setStartingBalance(event.target.value),
		[]
	);
	const changeOpeningDate = useCallback((date: Date) => {
		setOpeningDate(format(date, "yyyy-MM-dd"));
		setOpeningDateError(undefined);
	}, []);
	const selectType = useCallback((id: Id<"account_types">) => {
		setAccountTypeId(id);
		setAccountTypeError(undefined);
	}, []);
	const closeTypeDialog = useCallback((open: boolean) => {
		if (!open) {
			setAccountTypeDialogMode(null);
		}
	}, []);
	const saveType = useCallback(
		(saved: Doc<"account_types">) => selectType(saved._id),
		[selectType]
	);

	const isOwed = selectedAccountType?.balanceNature === "liability";
	const openingBalance = flipIfOwed(Number(startingBalance), isOwed);

	const saveOperation = isEditing ? "update" : "create";

	const handleSubmit = useCallback(
		async (event: React.FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			// It can be open over another form, which must not be saved with it.
			event.stopPropagation();
			const normalizedName = name.trim();
			const nextNameError = normalizedName
				? undefined
				: "Enter an account name.";
			const nextAccountTypeError = resolvedAccountTypeId
				? undefined
				: "Choose an account type.";
			const {
				balanceError: nextBalanceError,
				openingDateError: nextOpeningDateError,
			} = isEditing ? {} : getOpeningEntryErrors(openingBalance, openingDate);

			setNameError(nextNameError);
			setAccountTypeError(nextAccountTypeError);
			setBalanceError(nextBalanceError);
			setOpeningDateError(nextOpeningDateError);
			if (
				nextNameError ||
				nextBalanceError ||
				nextOpeningDateError ||
				!resolvedAccountTypeId
			) {
				return;
			}

			setIsSubmitting(true);
			try {
				if (accountId) {
					await updateAccount({
						accountId,
						accountTypeId: resolvedAccountTypeId,
						name: normalizedName,
					});
					toast.success("Account updated");
					onSuccess(accountId);
					return;
				}

				const account = await createAccount({
					accountTypeId: resolvedAccountTypeId,
					date: openingDate,
					name: normalizedName,
					startingBalance: openingBalance,
				});
				if (!account) {
					throw new Error("Account could not be loaded after creation");
				}
				toast.success("Account created");
				onSuccess(account._id);
			} catch (error) {
				reportError(error, {
					feature: "accounts",
					operation: saveOperation,
				});
				toast.error(
					getAccountActionErrorMessage(
						error,
						isEditing ? "Failed to update account" : "Failed to create account"
					)
				);
			} finally {
				setIsSubmitting(false);
			}
		},
		[
			name,
			openingBalance,
			openingDate,
			resolvedAccountTypeId,
			isEditing,
			accountId,
			updateAccount,
			createAccount,
			onSuccess,
			saveOperation,
		]
	);

	return (
		<>
			<form className="flex flex-col gap-6" onSubmit={handleSubmit}>
				<FieldGroup>
					<Field data-invalid={Boolean(nameError)}>
						<FieldLabel htmlFor="account-name">Account name</FieldLabel>
						<Input
							aria-invalid={Boolean(nameError)}
							autoComplete="off"
							id="account-name"
							onChange={changeName}
							placeholder="Everyday checking"
							value={name}
						/>
						<FieldError>{nameError}</FieldError>
					</Field>

					<AccountTypeField
						accountTypeError={accountTypeError}
						accountTypesLoading={accountTypes === undefined}
						allowManagement={allowAccountTypeManagement}
						isOpen={isAccountTypeSelectOpen}
						onManage={openAccountTypeDialog}
						onOpenChange={setIsAccountTypeSelectOpen}
						onSelect={selectType}
						selectableAccountTypes={selectableAccountTypes}
						selectedAccountType={selectedAccountType}
						value={resolvedAccountTypeId}
					/>

					{isEditing ? null : (
						<>
							<OpeningBalanceField
								currency={defaultCurrency}
								error={balanceError}
								isOwed={isOwed}
								onChange={changeBalance}
								value={startingBalance}
							/>
							<OpeningDateField
								error={openingDateError}
								onChange={changeOpeningDate}
								value={openingDate}
							/>
						</>
					)}
				</FieldGroup>

				{hasNoActiveAccountTypes && !isEditing ? (
					<Alert variant="destructive">
						<CircleAlert />
						<AlertTitle>Create an account type first</AlertTitle>
						<AlertDescription className="flex flex-col items-start gap-3">
							<span>
								Accounts need an active type before they can be created.
							</span>
							{allowAccountTypeManagement ? (
								<Button
									onClick={createType}
									size="sm"
									type="button"
									variant="outline"
								>
									<Plus data-icon="inline-start" />
									Create account type
								</Button>
							) : (
								<Button asChild size="sm" variant="outline">
									<Link href="/data/account-types">Manage account types</Link>
								</Button>
							)}
						</AlertDescription>
					</Alert>
				) : null}

				{isCurrentTypeArchived ? (
					<Alert>
						<Info />
						<AlertTitle>Current type is archived</AlertTitle>
						<AlertDescription>
							{currentAccountType?.name} remains selected so this account can be
							saved without changing its history. Choose an active type to
							reassign it.
						</AlertDescription>
					</Alert>
				) : null}

				<SubmitButton
					busyLabel={isEditing ? "Saving..." : "Creating..."}
					icon={isEditing ? Save : Plus}
					isDisabled={
						accountTypes === undefined ||
						!resolvedAccountTypeId ||
						(!isEditing && hasNoActiveAccountTypes)
					}
					isSubmitting={isSubmitting}
					label={isEditing ? "Save changes" : "Create account"}
				/>
			</form>

			<AccountTypeEditorDialog
				accountType={
					accountTypeDialogMode === "edit"
						? (selectedAccountType ?? null)
						: null
				}
				key={accountTypeDialogMode ?? "closed"}
				onOpenChange={closeTypeDialog}
				onSuccess={saveType}
				open={allowAccountTypeManagement && accountTypeDialogMode !== null}
			/>
		</>
	);
}
