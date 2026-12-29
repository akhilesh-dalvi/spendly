"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import {
	Archive,
	ArchiveRestore,
	ChevronLeft,
	CircleCheck,
} from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { AccountActionDialogs } from "@/components/account-actions";
import { AccountActivity } from "@/components/account-activity";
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
	AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { formatAccountMoney } from "@/lib/accounts";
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
			<Skeleton className="h-44 rounded-xl" />
			<Skeleton className="h-64 rounded-lg" />
		</div>
	);
}

export default function AccountDetailPage() {
	const params = useParams<{ id: string }>();
	const router = useRouter();
	const accountId = params.id as Id<"accounts">;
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
	const loadTransactions = useCallback(
		() => loadMore(TRANSACTION_PAGE_SIZE),
		[loadMore]
	);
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
	const handleSuccess = useCallback(() => undefined, []);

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
		<div className="flex flex-col gap-8 py-3">
			<header className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
				<div className="flex min-w-0 items-center gap-4">
					<Button
						aria-label="Back to accounts"
						onClick={goBack}
						size="icon"
						variant="ghost"
					>
						<ChevronLeft />
					</Button>
					<div
						className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-muted"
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
					<div className="min-w-0">
						<h1 className="wrap-break-word font-bold text-3xl tracking-tight">
							{account.name}
						</h1>
						<div className="flex flex-wrap items-center gap-2">
							<ActionSourceIndicator
								action={(account.revision ?? 1) > 1 ? "changed" : "added"}
								source={account.lastModifiedSource ?? account.createdSource}
							/>
							<p className="text-muted-foreground text-sm">
								{account.accountTypeName} ·{" "}
								{account.accountTypeBalanceNature === "liability"
									? "Money owed"
									: "Money available"}{" "}
								· {currency}
							</p>
							{isDefault ? <StatusBadge status="default" /> : null}
							{account.isArchived ? <StatusBadge status="archived" /> : null}
						</div>
					</div>
				</div>

				<div className="flex flex-wrap gap-2 sm:justify-end">
					{account.isArchived ? (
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
							<AccountActionDialogs
								account={account}
								accounts={accounts}
								defaultCurrency={user.currency ?? "USD"}
							/>
							<Button
								disabled={isDefault || isActionPending}
								onClick={handleDefaultAccount}
								variant="outline"
							>
								<CircleCheck data-icon="inline-start" />
								{isDefault ? "Default account" : "Make default"}
							</Button>
							<AlertDialog>
								<AlertDialogTrigger asChild>
									<Button disabled={isActionPending} variant="outline">
										<Archive data-icon="inline-start" />
										Archive
									</Button>
								</AlertDialogTrigger>
								<AlertDialogContent>
									<AlertDialogHeader>
										<AlertDialogTitle>Archive {account.name}?</AlertDialogTitle>
										<AlertDialogDescription>
											The account will be hidden from new expenses and
											transfers. Existing history and balances will remain
											available.
										</AlertDialogDescription>
									</AlertDialogHeader>
									<AlertDialogFooter>
										<AlertDialogCancel>Cancel</AlertDialogCancel>
										<AlertDialogAction onClick={archive} variant="destructive">
											Archive account
										</AlertDialogAction>
									</AlertDialogFooter>
								</AlertDialogContent>
							</AlertDialog>
						</>
					)}
				</div>
			</header>

			<Card className="bg-muted/30">
				<CardHeader>
					<CardTitle>Balance</CardTitle>
					<CardDescription>
						The balance now, and when the account was opened.
					</CardDescription>
				</CardHeader>
				<CardContent className="grid gap-6 sm:grid-cols-2">
					<div className="flex flex-col gap-1">
						<span className="text-muted-foreground text-xs uppercase tracking-wide">
							Current
						</span>
						<span className="font-semibold text-4xl tabular-nums tracking-tight">
							{formatAccountMoney(account.currentBalance, currency)}
						</span>
					</div>
					<div className="flex flex-col gap-1 sm:items-end">
						<span className="text-muted-foreground text-xs uppercase tracking-wide">
							Opening
						</span>
						<span className="font-medium text-xl tabular-nums">
							{formatAccountMoney(account.startingBalance, currency)}
						</span>
					</div>
				</CardContent>
			</Card>

			<AccountActivity
				currency={currency}
				onLoadMore={loadTransactions}
				status={transactionStatus}
				transactions={transactions}
			/>

			<Card className="w-full lg:max-w-2xl">
				<CardHeader>
					<CardTitle>Edit account</CardTitle>
					<CardDescription>
						The opening balance cannot be changed.
					</CardDescription>
				</CardHeader>
				<CardContent>
					<AccountForm
						accountId={account._id}
						defaultCurrency={currency}
						defaultValues={{
							accountTypeId: account.accountTypeId,
							name: account.name,
						}}
						onSuccess={handleSuccess}
					/>
				</CardContent>
			</Card>
		</div>
	);
}
