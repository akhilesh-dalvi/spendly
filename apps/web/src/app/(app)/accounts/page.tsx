"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import {
	Banknote,
	ChevronLeft,
	CircleCheck,
	CircleDollarSign,
	Flag,
	Plus,
	Wallet,
	WalletCards,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs";
import { Suspense, useCallback, useMemo } from "react";
import { AccountTypeIcon } from "@/components/account-type-icon";
import { ActionSourceIndicator } from "@/components/action-source-indicator";
import { FilterDivider } from "@/components/filter-divider";
import {
	findName,
	OptionGroup,
	SelectFilter,
} from "@/components/select-filter";
import { StatusBadge } from "@/components/status-badge";
import {
	matchesStatus,
	StatusFilter,
	type StatusFilterValue,
} from "@/components/status-filter";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import type { DataTableColumn } from "@/components/ui/data-table-columns";
import { EmptyState } from "@/components/ui/empty-state";
import {
	ItemActions,
	ItemContent,
	ItemDescription,
	ItemMedia,
	ItemTitle,
} from "@/components/ui/item";
import { SearchInput } from "@/components/ui/search-input";
import { Skeleton } from "@/components/ui/skeleton";
import { useSavedSearch } from "@/hooks/use-saved-search";
import { formatAccountMoney, type ResolvedAccount } from "@/lib/accounts";

type AccountType = FunctionReturnType<typeof api.accountTypes.list>[number];

interface AccountRow extends ResolvedAccount {
	isDefault: boolean;
	/** An account keeps its type after the type itself is archived. */
	isTypeArchived: boolean;
}

const filterParsers = {
	status: parseAsStringLiteral(["all", "active", "archived"]).withDefault(
		"active"
	),
	typeId: parseAsString.withDefault(""),
};
const filterUrlKeys = { status: "status", typeId: "type" };
const ROW_NOUN = { one: "account", other: "accounts" };
/** The backend lists accounts by name. */
const DEFAULT_SORT = { desc: false, id: "name" };
const EMPTY_MESSAGES = {
	active: "No active accounts",
	all: "No accounts",
	archived: "No archived accounts",
} as const;
const getLabel = (account: AccountRow) => account.name;
const getRowId = (account: AccountRow) => account._id;
const isOwed = (account: AccountRow) =>
	account.accountTypeBalanceNature === "liability";

function matchesSearch(account: ResolvedAccount, search: string) {
	return `${account.name} ${account.accountTypeName}`
		.toLowerCase()
		.includes(search.trim().toLowerCase());
}

function AccountIcon({ account }: { account: AccountRow }) {
	const color = account.accountTypeColor;
	return (
		<span
			className="flex size-6 shrink-0 items-center justify-center rounded-md border bg-background"
			style={
				color
					? {
							backgroundColor: `${color}15`,
							borderColor: `${color}30`,
							color,
						}
					: undefined
			}
		>
			<AccountTypeIcon className="size-4" iconKey={account.accountTypeIcon} />
		</span>
	);
}

function AccountName({ account }: { account: AccountRow }) {
	return (
		<>
			<ActionSourceIndicator
				action={(account.revision ?? 1) > 1 ? "changed" : "added"}
				source={account.lastModifiedSource ?? account.createdSource}
			/>
			<span className="truncate font-medium" title={account.name}>
				{account.name}
			</span>
		</>
	);
}

function getStatus(account: AccountRow) {
	if (account.isArchived) {
		return "archived";
	}
	return account.isDefault ? "default" : "active";
}

const STATUS_RANKS = { active: 1, archived: 2, default: 0 } as const;

const renderAccountName = (account: AccountRow) => (
	<div className="flex items-center gap-2">
		<AccountIcon account={account} />
		<AccountName account={account} />
	</div>
);

function getColumns(
	formatMoney: (amount: number) => string
): DataTableColumn<AccountRow>[] {
	return [
		{
			accessorKey: "name",
			cell: ({ row }) => renderAccountName(row.original),
			grow: true,
			header: "Account",
			icon: Wallet,
			id: "name",
			sortingFn: "text",
			sortLabels: { asc: "Name A–Z", desc: "Name Z–A" },
			width: 220,
		},
		{
			accessorKey: "accountTypeName",
			cell: ({ row }) => (
				// What does not fit wraps out of sight, the least important part first.
				<div className="flex h-6 flex-wrap items-center gap-x-2 overflow-hidden">
					<span
						className="max-w-full truncate leading-6"
						title={row.original.accountTypeName}
					>
						{row.original.accountTypeName}
					</span>
					{row.original.isTypeArchived ? (
						<StatusBadge status="archived" />
					) : null}
					{isOwed(row.original) ? (
						<span className="text-muted-foreground text-xs leading-6">
							Money owed
						</span>
					) : null}
				</div>
			),
			header: "Type",
			icon: CircleDollarSign,
			id: "type",
			sortingFn: "text",
			width: 200,
		},
		{
			accessorFn: (account) => STATUS_RANKS[getStatus(account)],
			cell: ({ row }) => <StatusBadge status={getStatus(row.original)} />,
			header: "Status",
			icon: CircleCheck,
			id: "status",
			sortingFn: "basic",
			sortLabels: { asc: "Active first", desc: "Archived first" },
			width: 124,
		},
		{
			accessorKey: "startingBalance",
			align: "right",
			cell: ({ row }) => (
				<span className="text-muted-foreground tabular-nums">
					{formatMoney(row.original.startingBalance)}
				</span>
			),
			header: "Opened at",
			icon: Flag,
			id: "startingBalance",
			sortingFn: "basic",
			sortLabels: { asc: "Lowest opening", desc: "Highest opening" },
			width: 144,
		},
		// Last, so balances and their total line up along the right edge.
		{
			accessorKey: "currentBalance",
			align: "right",
			cell: ({ row }) => (
				<span className="font-medium tabular-nums">
					{formatMoney(row.original.currentBalance)}
				</span>
			),
			footer: ({ table }) => (
				<span className="tabular-nums">
					{formatMoney(
						table
							.getFilteredRowModel()
							.rows.reduce((sum, row) => sum + row.original.currentBalance, 0)
					)}
				</span>
			),
			header: "Balance",
			icon: Banknote,
			id: "currentBalance",
			sortingFn: "basic",
			sortLabels: { asc: "Lowest balance", desc: "Highest balance" },
			width: 144,
		},
	];
}

function AccountsTable({
	accounts,
	currency,
	types,
}: {
	accounts: AccountRow[];
	currency: string;
	/** Undefined while they load. */
	types: AccountType[] | undefined;
}) {
	const router = useRouter();
	const [search, setSearch] = useSavedSearch("accounts");
	const [{ status, typeId }, setFilters] = useQueryStates(filterParsers, {
		history: "push",
		scroll: false,
		shallow: true,
		urlKeys: filterUrlKeys,
	});

	const formatMoney = useCallback(
		(amount: number) => formatAccountMoney(amount, currency),
		[currency]
	);
	const columns = useMemo(() => getColumns(formatMoney), [formatMoney]);
	const typeAccounts = useMemo(
		() =>
			typeId
				? accounts.filter((account) => account.accountTypeId === typeId)
				: accounts,
		[accounts, typeId]
	);
	const visibleAccounts = useMemo(
		() =>
			typeAccounts.filter(
				(account) =>
					matchesStatus(status, account) && matchesSearch(account, search)
			),
		[search, status, typeAccounts]
	);
	const open = useCallback(
		(account: AccountRow) => router.push(`/accounts/${account._id}`),
		[router]
	);
	const changeStatus = useCallback(
		(next: StatusFilterValue) => {
			setFilters({ status: next });
		},
		[setFilters]
	);
	const changeType = useCallback(
		(next: string) => {
			setFilters({ typeId: next });
		},
		[setFilters]
	);
	const clearFilters = useCallback(() => {
		setSearch("");
		setFilters({ typeId: "" });
	}, [setFilters, setSearch]);
	const isNarrowed = search.trim() !== "" || typeId !== "";
	const renderItem = useCallback(
		(account: AccountRow) => (
			<>
				<ItemMedia>
					<AccountIcon account={account} />
				</ItemMedia>
				<ItemContent className="min-w-0 gap-0.5">
					<ItemTitle className="w-full min-w-0 gap-1.5">
						<AccountName account={account} />
						{getStatus(account) === "active" ? null : (
							<StatusBadge status={getStatus(account)} />
						)}
					</ItemTitle>
					<ItemDescription className="text-xs">
						{account.accountTypeName}
						{account.isTypeArchived ? " (archived type)" : null}
						{isOwed(account) ? " · Money owed" : null}
					</ItemDescription>
				</ItemContent>
				<ItemActions className="font-medium tabular-nums">
					{formatMoney(account.currentBalance)}
				</ItemActions>
			</>
		),
		[formatMoney]
	);

	return (
		<DataTable
			columns={columns}
			data={visibleAccounts}
			defaultSort={DEFAULT_SORT}
			emptyAction={
				isNarrowed ? (
					<Button onClick={clearFilters} size="sm" variant="outline">
						Clear filters
					</Button>
				) : null
			}
			emptyMessage={
				isNarrowed ? "No matching accounts" : EMPTY_MESSAGES[status]
			}
			getLabel={getLabel}
			getRowId={getRowId}
			id="accounts"
			noun={ROW_NOUN}
			onOpen={open}
			openLabel="Open"
			renderItem={renderItem}
			toolbar={
				<>
					<SearchInput
						onValueChange={setSearch}
						placeholder="Search accounts..."
						value={search}
					/>
					<StatusFilter
						items={typeAccounts}
						onValueChange={changeStatus}
						value={status}
					/>
					<FilterDivider />
					<SelectFilter
						allLabel="All types"
						icon={CircleDollarSign}
						label="Type"
						name={findName(types, typeId)}
						onValueChange={changeType}
						removeLabel="Remove type filter"
						value={typeId}
					>
						<OptionGroup
							label="Active"
							options={types?.filter((type) => !type.isArchived) ?? []}
						/>
						<OptionGroup
							label="Archived"
							options={types?.filter((type) => type.isArchived) ?? []}
						/>
					</SelectFilter>
				</>
			}
		/>
	);
}

function AccountsPageContent() {
	const accounts = useQuery(api.accounts.list, { includeArchived: true });
	const types = useQuery(api.accountTypes.list, { includeArchived: true });
	const user = useQuery(api.users.get);
	const defaultAccountId = user?.defaultAccountId;
	const rows = useMemo(() => {
		const archivedTypeIds = new Set(
			types?.filter((type) => type.isArchived).map((type) => type._id)
		);
		return accounts?.map((account) => ({
			...account,
			isDefault: account._id === defaultAccountId,
			isTypeArchived: archivedTypeIds.has(account.accountTypeId),
		}));
	}, [accounts, defaultAccountId, types]);

	let content: React.ReactNode;
	if (rows === undefined || user === undefined) {
		content = (
			<div className="flex flex-col gap-4">
				<Skeleton className="h-10 w-full max-w-sm" />
				<Skeleton className="h-64 w-full rounded-lg" />
			</div>
		);
	} else if (rows.length === 0) {
		content = (
			<EmptyState
				action={
					<Button asChild>
						<Link href="/accounts/new">Create your first account</Link>
					</Button>
				}
				description="Start with cash, checking, savings, a wallet, or a credit card."
				icon={<WalletCards className="size-8" />}
				title="No accounts yet"
			/>
		);
	} else {
		content = (
			<AccountsTable
				accounts={rows}
				currency={user.currency ?? "USD"}
				types={types}
			/>
		);
	}

	return (
		<div className="space-y-8 py-3">
			<div className="flex items-center justify-between gap-4">
				<div className="flex items-center gap-4">
					<Button asChild size="icon" variant="ghost">
						<Link aria-label="Back to dashboard" href="/dashboard">
							<ChevronLeft className="h-5 w-5" />
						</Link>
					</Button>
					<div>
						<h1 className="font-bold text-3xl tracking-tight">Accounts</h1>
						<p className="text-muted-foreground text-sm max-sm:hidden">
							Track where your money lives and which account paid each expense.
						</p>
					</div>
				</div>
				<Button asChild className="max-sm:size-9 max-sm:has-[>svg]:px-0">
					<Link href="/accounts/new">
						<Plus data-icon="inline-start" />
						<span className="max-sm:sr-only">Add account</span>
					</Link>
				</Button>
			</div>

			{content}
		</div>
	);
}

export default function AccountsPage() {
	return (
		<Suspense>
			<AccountsPageContent />
		</Suspense>
	);
}
