"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import {
	Archive,
	ArchiveRestore,
	ChevronLeft,
	CircleCheck,
	Coins,
	Ellipsis,
	Pencil,
	Plus,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { AccountActionDialogs } from "@/components/account-actions";
import { AccountActivity } from "@/components/account-activity";
import { AccountCurrencyDialog } from "@/components/account-currency-dialog";
import { AccountForm } from "@/components/account-form";
import { AccountTypeIcon } from "@/components/account-type-icon";
import { ActionSourceIndicator } from "@/components/action-source-indicator";
import { StatusBadge } from "@/components/status-badge";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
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
import { Skeleton } from "@/components/ui/skeleton";
import { formatAccountMoney, type ResolvedAccount } from "@/lib/accounts";
import { reportError } from "@/lib/report-error";

const TRANSACTION_PAGE_SIZE = 50;

function AccountDetailLoading() {
	return (
		<div className="flex flex-col gap-8 py-3">
			<div className="flex items-center gap-4">
				<Skeleton className="size-9 rounded-md" />
				<div className="flex flex-col gap-2">
					<Skeleton className="h-9 w-52" />
					<Skeleton className="h-4 w-32" />
				</div>
			</div>
			<Skeleton className="h-64 rounded-lg" />
		</div>
	);
}

/** How far the balance moved since the opening one, such as "down $5.00". */
function describeChange(account: ResolvedAccount, currency: string) {
	const change = account.currentBalance - account.startingBalance;
	const amount = formatAccountMoney(Math.abs(change), currency);
	if (amount === formatAccountMoney(0, currency)) {
		return;
	}
	// "Down" would read as good news for a debt that grew.
	if (account.accountTypeBalanceNature === "liability") {
		return `${amount} ${change < 0 ? "more" : "less"} owed since`;
	}
	return `${change < 0 ? "down" : "up"} ${amount} since`;
}

function AccountBalance({
	account,
	currency,
}: {
	account: ResolvedAccount;
	currency: string;
}) {
	const change = describeChange(account, currency);
	return (
		<div className="flex shrink-0 flex-col gap-1 @2xl:text-right">
			<p className="flex flex-wrap items-baseline @2xl:justify-end gap-x-3 max-sm:justify-between">
				<span className="text-muted-foreground text-sm">Current balance</span>
				<span className="font-semibold text-3xl tabular-nums tracking-tight sm:text-4xl">
					{formatAccountMoney(account.currentBalance, currency)}
				</span>
			</p>
			<span className="text-muted-foreground text-sm tabular-nums">
				Opened at {formatAccountMoney(account.startingBalance, currency)}
				{change ? ` · ${change}` : null}
			</span>
		</div>
	);
}

type AccountDialog = "archive" | "currency" | "edit";

/** Changes to the account itself, rather than to the money in it. */
function AccountMenu({
	account,
	currency,
	isDefault,
	isDisabled,
	onArchive,
	onMakeDefault,
}: {
	account: ResolvedAccount;
	currency: string;
	isDefault: boolean;
	isDisabled: boolean;
	onArchive: () => void;
	onMakeDefault: () => void;
}) {
	const [dialog, setDialog] = useState<AccountDialog>();
	const trigger = useRef<HTMLButtonElement>(null);
	const openEditor = useCallback(() => setDialog("edit"), []);
	const openCurrency = useCallback(() => setDialog("currency"), []);
	const confirmArchive = useCallback(() => setDialog("archive"), []);
	const close = useCallback(() => setDialog(undefined), []);
	const changeOpen = useCallback(
		(open: boolean) => {
			if (!open) {
				close();
			}
		},
		[close]
	);
	const focusTrigger = useCallback((event: Event) => {
		event.preventDefault();
		trigger.current?.focus();
	}, []);
	return (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button
						aria-label="More actions"
						className="sm:mt-0.5"
						disabled={isDisabled}
						ref={trigger}
						size="icon-sm"
						variant="outline"
					>
						<Ellipsis />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end">
					<DropdownMenuGroup>
						<DropdownMenuItem onSelect={openEditor}>
							<Pencil />
							Edit account
						</DropdownMenuItem>
						<DropdownMenuItem onSelect={openCurrency}>
							<Coins />
							Check currency
						</DropdownMenuItem>
						{isDefault || account.isArchived ? null : (
							<DropdownMenuItem onSelect={onMakeDefault}>
								<CircleCheck />
								Make default
							</DropdownMenuItem>
						)}
						{account.isArchived ? null : (
							<DropdownMenuItem onSelect={confirmArchive}>
								<Archive />
								Archive
							</DropdownMenuItem>
						)}
					</DropdownMenuGroup>
				</DropdownMenuContent>
			</DropdownMenu>
			<Dialog onOpenChange={changeOpen} open={dialog === "edit"}>
				<DialogContent
					className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
					onCloseAutoFocus={focusTrigger}
				>
					<DialogHeader>
						<DialogTitle>Edit account</DialogTitle>
						<DialogDescription>
							The opening balance cannot be changed.
						</DialogDescription>
					</DialogHeader>
					<AccountForm
						accountId={account._id}
						defaultCurrency={currency}
						defaultValues={{
							accountTypeId: account.accountTypeId,
							name: account.name,
						}}
						onSuccess={close}
					/>
				</DialogContent>
			</Dialog>
			<AccountCurrencyDialog
				accountId={account._id}
				name={account.name}
				onClose={close}
				onCloseAutoFocus={focusTrigger}
				onOpenChange={changeOpen}
				open={dialog === "currency"}
			/>
			<AlertDialog onOpenChange={changeOpen} open={dialog === "archive"}>
				<AlertDialogContent onCloseAutoFocus={focusTrigger}>
					<AlertDialogHeader>
						<AlertDialogTitle>Archive {account.name}?</AlertDialogTitle>
						<AlertDialogDescription>
							The account will be hidden from new expenses and transfers.
							Existing history and balances will remain available.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction onClick={onArchive} variant="destructive">
							Archive account
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);
}

export default function AccountDetailPage({
	params,
}: {
	params: Promise<{ id: string }>;
}) {
	// `useParams` would turn into the id of an expense opened over this page.
	const { id } = use(params);
	const accountId = id as Id<"accounts">;
	const router = useRouter();
	const account = useQuery(api.accounts.get, { accountId });
	const {
		loadMore,
		results: transactions,
		status: transactionStatus,
	} = usePaginatedQuery(
		api.accounts.listTransactionsPaginated,
		{ accountId },
		{ initialNumItems: TRANSACTION_PAGE_SIZE }
	);
	const accounts = useQuery(api.accounts.list, { includeArchived: true });
	const user = useQuery(api.users.get);
	const archiveAccount = useMutation(api.accounts.archive);
	const updateDefaultAccount = useMutation(api.users.updateDefaultAccount);
	const [isActionPending, setIsActionPending] = useState(false);

	const goBack = useCallback(() => router.push("/accounts"), [router]);
	const handleArchiveChange = useCallback(
		async (isArchived: boolean) => {
			setIsActionPending(true);
			try {
				await archiveAccount({ accountId, isArchived });
				toast.success(isArchived ? "Account archived" : "Account reactivated");
			} catch (error) {
				reportError(error, {
					feature: "accounts",
					operation: isArchived ? "archive" : "reactivate",
				});
				toast.error(
					isArchived
						? "Failed to archive account"
						: "Failed to reactivate account"
				);
			} finally {
				setIsActionPending(false);
			}
		},
		[archiveAccount, accountId]
	);
	const archive = useCallback(
		() => handleArchiveChange(true),
		[handleArchiveChange]
	);
	const reactivate = useCallback(
		() => handleArchiveChange(false),
		[handleArchiveChange]
	);

	if (
		account === undefined ||
		accounts === undefined ||
		transactionStatus === "LoadingFirstPage" ||
		user === undefined
	) {
		return <AccountDetailLoading />;
	}

	const currency = user.currency ?? "USD";
	const isDefault = user.defaultAccountId === account._id;

	const handleDefaultAccount = async () => {
		setIsActionPending(true);
		try {
			await updateDefaultAccount({ accountId });
			toast.success(`${account.name} is now your default account`);
		} catch (error) {
			reportError(error, { feature: "accounts", operation: "set-default" });
			toast.error("Failed to update the default account");
		} finally {
			setIsActionPending(false);
		}
	};

	return (
		<div className="@container flex flex-col gap-8 py-3">
			<header className="flex @2xl:flex-row flex-col @2xl:items-center @2xl:justify-between gap-6">
				<div className="flex min-w-0 items-start gap-2 sm:items-center sm:gap-4">
					<Button
						aria-label="Back to accounts"
						onClick={goBack}
						size="icon"
						variant="ghost"
					>
						<ChevronLeft />
					</Button>
					<div
						className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-muted max-sm:hidden"
						style={
							account.accountTypeColor
								? { color: account.accountTypeColor }
								: undefined
						}
					>
						<AccountTypeIcon
							className="size-5"
							iconKey={account.accountTypeIcon}
						/>
					</div>
					<div className="min-w-0 max-sm:flex-1">
						<div className="flex items-start gap-3 max-sm:justify-between">
							<h1 className="wrap-break-word min-w-0 font-bold text-2xl tracking-tight sm:text-3xl">
								{account.name}
							</h1>
							<AccountMenu
								account={account}
								currency={currency}
								isDefault={isDefault}
								isDisabled={isActionPending}
								onArchive={archive}
								onMakeDefault={handleDefaultAccount}
							/>
						</div>
						<div className="flex flex-wrap items-center gap-2">
							<div className="flex min-w-0 items-center gap-2">
								<ActionSourceIndicator
									action={(account.revision ?? 1) > 1 ? "changed" : "added"}
									source={account.lastModifiedSource ?? account.createdSource}
								/>
								<p className="text-muted-foreground text-sm">
									{account.accountTypeName}
									{account.accountTypeBalanceNature === "liability"
										? " · Money owed"
										: null}
								</p>
							</div>
							{isDefault ? <StatusBadge status="default" /> : null}
							{account.isArchived ? <StatusBadge status="archived" /> : null}
						</div>
					</div>
				</div>

				<AccountBalance account={account} currency={currency} />
			</header>

			<AccountActivity
				accountId={account._id}
				actions={
					account.isArchived ? (
						<Button
							disabled={isActionPending}
							onClick={reactivate}
							variant="outline"
						>
							<ArchiveRestore data-icon="inline-start" />
							Reactivate
						</Button>
					) : (
						<>
							<Button asChild>
								<Link href={`/expenses/new?accountId=${account._id}`}>
									<Plus data-icon="inline-start" />
									Add expense
								</Link>
							</Button>
							<AccountActionDialogs
								account={account}
								accounts={accounts}
								defaultCurrency={currency}
							/>
						</>
					)
				}
				currency={currency}
				currentBalance={account.currentBalance}
				onLoadMore={loadMore}
				status={transactionStatus}
				transactions={transactions}
			/>
		</div>
	);
}
