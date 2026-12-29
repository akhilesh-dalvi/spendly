"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Doc } from "@spendly/backend/convex/_generated/dataModel";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import {
	Archive,
	ArchiveRestore,
	Info,
	LoaderCircle,
	Pencil,
	Plus,
} from "lucide-react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { ACCOUNT_TYPE_ICON_OPTIONS } from "@/components/account-type-icon";
import { ConfirmButton } from "@/components/confirm-button";
import { DeleteButton } from "@/components/delete-button";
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
import { getAccountActionErrorMessage } from "@/lib/accounts";

export type AccountTypeItem = Doc<"account_types">;
export type AccountTypeUsage = FunctionReturnType<
	typeof api.accountTypes.getUsage
>;
type BalanceNature = AccountTypeItem["balanceNature"];

interface AccountTypeFormState {
	balanceNature: BalanceNature;
	color: string;
	icon: string;
	name: string;
}

const DEFAULT_CUSTOM_COLOR = "#6366F1";
const HEX_COLOR_PATTERN = /^#[\dA-Fa-f]{6}$/;
const COLOR_PRESETS = [
	"#6366F1",
	"#0EA5E9",
	"#14B8A6",
	"#22C55E",
	"#F59E0B",
	"#F97316",
	"#EF4444",
	"#A855F7",
] as const;

const EMPTY_FORM: AccountTypeFormState = {
	balanceNature: "asset",
	color: DEFAULT_CUSTOM_COLOR,
	icon: "circle-dollar-sign",
	name: "",
};

const getInitialFormState = (
	accountType: AccountTypeItem | null
): AccountTypeFormState => {
	if (!accountType) {
		return EMPTY_FORM;
	}

	return {
		balanceNature: accountType.balanceNature,
		color: accountType.color ?? "",
		icon: accountType.icon ?? "",
		name: accountType.name,
	};
};

const getNatureDescription = (balanceNature: BalanceNature): string => {
	if (balanceNature === "liability") {
		return "Negative balances represent money owed, such as credit cards or loans.";
	}
	return "Positive balances represent money available, such as cash or savings.";
};

interface AccountTypeEditorDialogProps {
	accountType: AccountTypeItem | null;
	onOpenChange: (open: boolean) => void;
	/** Undefined while it loads, or when there is no saved type yet. */
	usage: AccountTypeUsage | undefined;
}

function ColorPreset({
	color,
	selected,
	onSelect,
}: {
	color: string;
	selected: boolean;
	onSelect: (color: string) => void;
}) {
	const select = useCallback(() => onSelect(color), [onSelect, color]);
	return (
		<button
			aria-label={`Use ${color}`}
			aria-pressed={selected}
			className="size-7 rounded-full border ring-offset-background transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 aria-pressed:ring-2 aria-pressed:ring-ring aria-pressed:ring-offset-2"
			onClick={select}
			style={{ backgroundColor: color }}
			type="button"
		/>
	);
}

export function AccountTypeEditorDialog({
	accountType,
	onOpenChange,
	usage,
}: AccountTypeEditorDialogProps) {
	const createAccountType = useMutation(api.accountTypes.create);
	const updateAccountType = useMutation(api.accountTypes.update);
	const archiveAccountType = useMutation(api.accountTypes.archive);
	const removeAccountType = useMutation(api.accountTypes.remove);
	const [form, setForm] = useState<AccountTypeFormState>(() =>
		getInitialFormState(accountType)
	);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [nameError, setNameError] = useState<string>();

	const isEditing = accountType !== null;
	const isColorValid =
		form.color.length === 0 || HEX_COLOR_PATTERN.test(form.color);
	const isBalanceNatureLocked =
		isEditing && (usage === undefined || usage.accountCount > 0);
	const formPrefix = isEditing ? "edit-account-type" : "create-account-type";
	let submitIcon = <Plus data-icon="inline-start" />;
	if (isEditing) {
		submitIcon = <Pencil data-icon="inline-start" />;
	}
	if (isSubmitting) {
		submitIcon = (
			<LoaderCircle className="animate-spin" data-icon="inline-start" />
		);
	}

	const updateForm = useCallback(
		<Key extends keyof AccountTypeFormState>(
			key: Key,
			value: AccountTypeFormState[Key]
		) => {
			setForm((current) => ({ ...current, [key]: value }));
		},
		[]
	);
	const changeName = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => {
			updateForm("name", event.target.value);
			setNameError(undefined);
		},
		[updateForm]
	);
	const changeIcon = useCallback(
		(value: string) => updateForm("icon", value === "none" ? "" : value),
		[updateForm]
	);
	const changeColor = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			updateForm("color", event.target.value),
		[updateForm]
	);
	const selectColor = useCallback(
		(color: string) => updateForm("color", color),
		[updateForm]
	);
	const clearColor = useCallback(() => updateForm("color", ""), [updateForm]);
	const changeNature = useCallback(
		(value: string) => {
			if (value === "asset" || value === "liability") {
				updateForm("balanceNature", value);
			}
		},
		[updateForm]
	);
	const close = useCallback(() => onOpenChange(false), [onOpenChange]);

	// Archiving leaves the editor open, so unsaved edits are not lost with it.
	const setArchived = useCallback(
		async (isArchived: boolean) => {
			if (!accountType) {
				return;
			}
			setIsSubmitting(true);
			try {
				await archiveAccountType({
					accountTypeId: accountType._id,
					isArchived,
				});
				toast.success(
					isArchived ? "Account type archived" : "Account type reactivated"
				);
			} catch (error) {
				toast.error(
					getAccountActionErrorMessage(
						error,
						isArchived
							? "Failed to archive the account type"
							: "Failed to reactivate the account type"
					)
				);
			} finally {
				setIsSubmitting(false);
			}
		},
		[accountType, archiveAccountType]
	);
	const archive = useCallback(() => setArchived(true), [setArchived]);
	const reactivate = useCallback(() => setArchived(false), [setArchived]);
	const remove = useCallback(async () => {
		if (!accountType) {
			return;
		}
		setIsSubmitting(true);
		try {
			await removeAccountType({ accountTypeId: accountType._id });
			toast.success("Account type deleted");
			onOpenChange(false);
		} catch (error) {
			toast.error(
				getAccountActionErrorMessage(error, "Failed to delete the account type")
			);
		} finally {
			setIsSubmitting(false);
		}
	}, [accountType, onOpenChange, removeAccountType]);

	const handleSubmit = useCallback(
		async (event: React.FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			const name = form.name.trim();
			if (!name) {
				setNameError("Enter an account type name.");
				return;
			}
			if (!isColorValid) {
				return;
			}

			setNameError(undefined);
			setIsSubmitting(true);
			try {
				if (accountType) {
					await updateAccountType({
						accountTypeId: accountType._id,
						balanceNature: form.balanceNature,
						color: form.color || null,
						icon: form.icon || null,
						name,
					});
					toast.success("Account type updated");
				} else {
					await createAccountType({
						balanceNature: form.balanceNature,
						color: form.color || undefined,
						icon: form.icon || undefined,
						name,
					});
					toast.success("Account type created");
				}
				onOpenChange(false);
			} catch (error) {
				toast.error(
					getAccountActionErrorMessage(
						error,
						isEditing
							? "Failed to update the account type"
							: "Failed to create the account type"
					)
				);
			} finally {
				setIsSubmitting(false);
			}
		},
		[
			form,
			isColorValid,
			accountType,
			updateAccountType,
			createAccountType,
			onOpenChange,
			isEditing,
		]
	);

	return (
		<Dialog onOpenChange={onOpenChange} open>
			<DialogContent className="max-h-[calc(100vh-2rem)] overflow-y-auto sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>
						{isEditing ? "Edit account type" : "Create account type"}
					</DialogTitle>
					<DialogDescription>
						Choose how this type looks and whether it represents available money
						or money owed.
					</DialogDescription>
				</DialogHeader>

				<form className="flex flex-col gap-6" onSubmit={handleSubmit}>
					<FieldGroup>
						<Field data-invalid={Boolean(nameError)}>
							<FieldLabel htmlFor={`${formPrefix}-name`}>Name</FieldLabel>
							<Input
								aria-invalid={Boolean(nameError)}
								autoFocus
								id={`${formPrefix}-name`}
								onChange={changeName}
								placeholder="Brokerage, mortgage, travel wallet…"
								value={form.name}
							/>
							<FieldDescription>
								Names are unique in your account, ignoring capitalization.
							</FieldDescription>
							<FieldError>{nameError}</FieldError>
						</Field>

						<Field>
							<FieldLabel htmlFor={`${formPrefix}-icon`}>Icon</FieldLabel>
							<Select onValueChange={changeIcon} value={form.icon || "none"}>
								<SelectTrigger className="w-full" id={`${formPrefix}-icon`}>
									<SelectValue placeholder="Choose an icon" />
								</SelectTrigger>
								<SelectContent>
									<SelectGroup>
										<SelectItem value="none">No icon</SelectItem>
										{ACCOUNT_TYPE_ICON_OPTIONS.map((option) => (
											<SelectItem key={option.key} value={option.key}>
												<option.icon />
												{option.label}
											</SelectItem>
										))}
									</SelectGroup>
								</SelectContent>
							</Select>
						</Field>

						<Field data-invalid={!isColorValid}>
							<FieldLabel htmlFor={`${formPrefix}-color`}>Color</FieldLabel>
							<div className="flex flex-wrap items-center gap-2">
								<Input
									aria-label="Choose account type color"
									className="size-9 p-1"
									onChange={changeColor}
									type="color"
									value={form.color || DEFAULT_CUSTOM_COLOR}
								/>
								<Input
									aria-invalid={!isColorValid}
									className="w-32 font-mono uppercase"
									id={`${formPrefix}-color`}
									onChange={changeColor}
									placeholder="#6366F1"
									value={form.color}
								/>
								<Button
									onClick={clearColor}
									size="sm"
									type="button"
									variant="ghost"
								>
									Use default
								</Button>
							</div>
							<div className="flex flex-wrap gap-2">
								{COLOR_PRESETS.map((color) => (
									<ColorPreset
										color={color}
										key={color}
										onSelect={selectColor}
										selected={form.color.toUpperCase() === color}
									/>
								))}
							</div>
							<FieldDescription>
								Color is optional and is used as a visual marker throughout
								Spendly.
							</FieldDescription>
							<FieldError>
								{isColorValid ? undefined : "Enter a six-digit hex color."}
							</FieldError>
						</Field>

						<Field data-disabled={isBalanceNatureLocked}>
							<FieldLabel htmlFor={`${formPrefix}-nature`}>
								Balance nature
							</FieldLabel>
							<Select
								disabled={isBalanceNatureLocked}
								onValueChange={changeNature}
								value={form.balanceNature}
							>
								<SelectTrigger className="w-full" id={`${formPrefix}-nature`}>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectGroup>
										<SelectItem value="asset">
											Asset · money available
										</SelectItem>
										<SelectItem value="liability">
											Liability · money owed
										</SelectItem>
									</SelectGroup>
								</SelectContent>
							</Select>
							<FieldDescription>
								{getNatureDescription(form.balanceNature)}
							</FieldDescription>
						</Field>
					</FieldGroup>

					{isBalanceNatureLocked ? (
						<Alert>
							<Info />
							<AlertTitle>Balance nature is locked</AlertTitle>
							<AlertDescription>
								This type is assigned to {usage?.accountCount ?? "one or more"}{" "}
								accounts. Reassign them before changing asset or liability
								behavior, or deleting this type.
							</AlertDescription>
						</Alert>
					) : null}

					<DialogFooter className="sm:justify-between">
						<div className="flex gap-2 max-sm:*:flex-1">
							{accountType ? (
								<>
									<DeleteButton
										description="This cannot be undone. Archive it instead if you may need it again."
										disabled={isSubmitting || !usage?.canDelete}
										onDelete={remove}
										title={`Delete ${accountType.name} permanently?`}
									/>
									{accountType.isArchived ? (
										<Button
											disabled={isSubmitting}
											onClick={reactivate}
											type="button"
											variant="outline"
										>
											<ArchiveRestore data-icon="inline-start" />
											Reactivate
										</Button>
									) : (
										<ConfirmButton
											actionLabel="Archive type"
											description="Existing accounts and history will keep this type, but it will no longer be available for new account assignments until reactivated."
											disabled={isSubmitting}
											onConfirm={archive}
											title={`Archive ${accountType.name}?`}
										>
											<Archive data-icon="inline-start" />
											Archive
										</ConfirmButton>
									)}
								</>
							) : (
								<Button
									disabled={isSubmitting}
									onClick={close}
									type="button"
									variant="outline"
								>
									Cancel
								</Button>
							)}
						</div>
						<Button
							disabled={isSubmitting || !form.name.trim() || !isColorValid}
							type="submit"
						>
							{submitIcon}
							{isEditing ? "Save changes" : "Create type"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
