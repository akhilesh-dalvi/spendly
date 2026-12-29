"use client";

import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { Plus, Wallet } from "lucide-react";
import { useCallback, useState } from "react";
import { AccountForm } from "@/components/account-form";
import { AccountTypeIcon } from "@/components/account-type-icon";
import {
	matchesQuery,
	Picker,
	PickerMessage,
	PickerOption,
	startsWithQuery,
	usePicker,
} from "@/components/picker";
import { Button } from "@/components/ui/button";
import { CommandGroup } from "@/components/ui/command";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { useCurrency } from "@/hooks/use-currency";

export interface AccountItem {
	_id: Id<"accounts">;
	accountTypeBalanceNature: "asset" | "liability";
	accountTypeColor: string | null;
	accountTypeIcon: string | null;
	accountTypeName: string;
	currency?: string;
	currentBalance: number;
	isArchived?: boolean;
	name: string;
}

const UNASSIGNED = "unassigned";

function AccountIcon({ account }: { account: AccountItem }) {
	return (
		<span
			className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted"
			style={
				account.accountTypeColor
					? { color: account.accountTypeColor }
					: undefined
			}
		>
			<AccountTypeIcon iconKey={account.accountTypeIcon} />
		</span>
	);
}

const describeAccount = (account: AccountItem) =>
	[
		account.accountTypeName,
		account.accountTypeBalanceNature === "liability" ? "Money owed" : null,
		account.isArchived ? "Archived" : null,
	]
		.filter(Boolean)
		.join(" · ");

/** Adds the first account without leaving what it is picked for. */
function NewAccountDialog({
	onCreate,
	onOpenChange,
	open,
}: {
	onCreate: (accountId: Id<"accounts">) => void;
	onOpenChange: (open: boolean) => void;
	open: boolean;
}) {
	const { currency } = useCurrency();
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
				<DialogHeader>
					<DialogTitle>New account</DialogTitle>
					<DialogDescription>
						Expenses and transfers keep its balance up to date.
					</DialogDescription>
				</DialogHeader>
				<AccountForm
					allowAccountTypeManagement
					defaultCurrency={currency}
					onSuccess={onCreate}
				/>
			</DialogContent>
		</Dialog>
	);
}

/** Picks the account an expense is paid from, if any. */
export function AccountPicker({
	accounts,
	descriptionId,
	id,
	onChange,
	savedAccountId,
	selectedAccountId,
}: {
	accounts: AccountItem[] | undefined;
	descriptionId: string;
	id: string;
	onChange: (accountId: string) => void;
	/** The account an existing expense is already paid from. */
	savedAccountId?: string;
	selectedAccountId: string;
}) {
	const picker = usePicker();
	const { changeOpen, query } = picker;
	const { format } = useCurrency();
	const [isCreating, setIsCreating] = useState(false);
	const selected = accounts?.find(({ _id }) => _id === selectedAccountId);
	const saved = accounts?.find(({ _id }) => _id === savedAccountId);
	// An archived account takes no new expenses, but keeps the ones it has.
	const available = (accounts ?? []).filter(
		(account) => !account.isArchived || account._id === savedAccountId
	);
	const matches = available.filter((account) =>
		matchesQuery(`${account.name} ${account.accountTypeName}`, query)
	);
	const hasUnassigned = startsWithQuery("Unassigned", query);

	const choose = useCallback(
		(value: string) => {
			onChange(value === UNASSIGNED ? "" : value);
			changeOpen(false);
		},
		[onChange, changeOpen]
	);
	const startCreating = useCallback(() => {
		changeOpen(false);
		setIsCreating(true);
	}, [changeOpen]);
	const finishCreating = useCallback(
		(accountId: Id<"accounts">) => {
			setIsCreating(false);
			onChange(accountId);
		},
		[onChange]
	);

	return (
		<>
			<Picker
				describedBy={descriptionId}
				id={id}
				isLoading={accounts === undefined}
				picker={picker}
				searchPlaceholder="Search accounts..."
				selectedValue={selectedAccountId || UNASSIGNED}
				trigger={
					<>
						{selected ? (
							<AccountIcon account={selected} />
						) : (
							<Wallet className="text-muted-foreground" />
						)}
						<span className="truncate">{selected?.name ?? "Unassigned"}</span>
					</>
				}
			>
				{hasUnassigned || matches.length > 0 ? (
					<CommandGroup>
						{hasUnassigned ? (
							<PickerOption
								isSelected={!selectedAccountId}
								onChoose={choose}
								value={UNASSIGNED}
							>
								<div className="flex min-w-0 flex-col">
									<span>Unassigned</span>
									<span className="text-muted-foreground text-xs">
										{savedAccountId
											? `Saving will add this expense’s original amount back to ${saved?.name ?? "the previous account"} in Spendly.`
											: "This expense won’t affect any account balance."}
									</span>
								</div>
							</PickerOption>
						) : null}
						{matches.map((account) => (
							<PickerOption
								isSelected={selectedAccountId === account._id}
								key={account._id}
								onChoose={choose}
								value={account._id}
							>
								<AccountIcon account={account} />
								<div className="flex min-w-0 flex-1 flex-col">
									<span className="truncate">{account.name}</span>
									<span className="truncate text-muted-foreground text-xs">
										{describeAccount(account)}
									</span>
								</div>
								<span className="shrink-0 text-muted-foreground text-xs tabular-nums">
									{format(account.currentBalance)}
								</span>
							</PickerOption>
						))}
					</CommandGroup>
				) : null}
				{available.length === 0 ? (
					<div className="flex flex-col items-center gap-3 px-3 py-5 text-center text-sm">
						<div>
							<p className="font-medium">No accounts yet</p>
							<p className="mt-1 text-muted-foreground text-xs">
								Add one to keep this expense connected to a balance.
							</p>
						</div>
						<Button
							onClick={startCreating}
							size="sm"
							type="button"
							variant="outline"
						>
							<Plus data-icon="inline-start" />
							Create account
						</Button>
					</div>
				) : null}
				{available.length > 0 && matches.length === 0 && !hasUnassigned ? (
					<PickerMessage>No matching accounts.</PickerMessage>
				) : null}
			</Picker>
			<NewAccountDialog
				onCreate={finishCreating}
				onOpenChange={setIsCreating}
				open={isCreating}
			/>
		</>
	);
}
