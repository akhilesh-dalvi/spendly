"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { useMutation, useQueries, useQuery } from "convex/react";
import { format } from "date-fns";
import {
	Calendar,
	ChevronLeft,
	CircleCheck,
	CircleDollarSign,
	LoaderCircle,
	Plus,
	RotateCcw,
	Scale,
	Wallet,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { AccountTypeIcon } from "@/components/account-type-icon";
import { FilterDivider } from "@/components/filter-divider";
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
import { ToolbarButton } from "@/components/ui/toolbar-button";
import { useSavedSearch } from "@/hooks/use-saved-search";
import { getAccountActionErrorMessage } from "@/lib/accounts";
import {
	matchesUsage,
	UsageFilter,
	type UsageFilterValue,
	UsageStatus,
} from "../usage";
import {
	AccountTypeEditorDialog,
	type AccountTypeItem,
	type AccountTypeUsage,
} from "./editor-dialog";

interface AccountTypeRow extends AccountTypeItem {
	/** Undefined while it loads. */
	usage: AccountTypeUsage | undefined;
	usageCount: number;
}

const ROW_NOUN = { one: "type", other: "types" };
const USAGE_NOUN = { one: "account", other: "accounts" };
const NATURE_LABELS = { asset: "Asset", liability: "Liability" } as const;
const getLabel = (type: AccountTypeRow) => type.name;
const getRowId = (type: AccountTypeRow) => type._id;

function TypeIcon({ type }: { type: AccountTypeRow }) {
	const { color } = type;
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
			<AccountTypeIcon className="size-4" iconKey={type.icon} />
		</span>
	);
}

function TypeUsage({ type: { _id, usage } }: { type: AccountTypeRow }) {
	return usage ? (
		<UsageStatus
			count={usage.accountCount}
			hasMore={usage.hasMoreAccounts}
			// The count includes archived accounts, which Accounts hides at first.
			href={`/accounts?type=${_id}&status=all`}
			noun={USAGE_NOUN}
		/>
	) : (
		<Skeleton className="h-5 w-20" />
	);
}

const COLUMNS: DataTableColumn<AccountTypeRow>[] = [
	{
		accessorKey: "name",
		cell: ({ row }) => (
			<div className="flex items-center gap-2">
				<TypeIcon type={row.original} />
				<span className="truncate font-medium" title={row.original.name}>
					{row.original.name}
				</span>
			</div>
		),
		grow: true,
		header: "Type name",
		icon: CircleDollarSign,
		id: "name",
		sortingFn: "text",
		sortLabels: { asc: "Name A–Z", desc: "Name Z–A" },
		width: 180,
	},
	{
		accessorKey: "balanceNature",
		cell: ({ row }) => NATURE_LABELS[row.original.balanceNature],
		header: "Balance",
		icon: Scale,
		id: "balanceNature",
		sortingFn: "text",
		sortLabels: { asc: "Assets first", desc: "Liabilities first" },
		width: 130,
	},
	{
		accessorKey: "usageCount",
		cell: ({ row }) => <TypeUsage type={row.original} />,
		header: "Usage",
		icon: Wallet,
		id: "usageCount",
		sortLabels: { asc: "Least used", desc: "Most used" },
		width: 150,
	},
	{
		accessorFn: (type) => Number(type.isArchived ?? false),
		cell: ({ row }) => (
			<StatusBadge status={row.original.isArchived ? "archived" : "active"} />
		),
		header: "Status",
		icon: CircleCheck,
		id: "status",
		sortingFn: "basic",
		sortLabels: { asc: "Active first", desc: "Archived first" },
		width: 124,
	},
	{
		accessorKey: "createdAt",
		cell: ({ row }) => format(row.original.createdAt, "MMM d, yyyy"),
		header: "Created",
		icon: Calendar,
		id: "createdAt",
		sortLabels: { asc: "Oldest first", desc: "Newest first" },
		width: 144,
	},
];

const renderTypeItem = (type: AccountTypeRow) => (
	<>
		<ItemMedia>
			<TypeIcon type={type} />
		</ItemMedia>
		<ItemContent className="min-w-0 gap-0.5">
			<ItemTitle className="min-w-0">
				<span className="truncate">{type.name}</span>
				{type.isArchived ? <StatusBadge status="archived" /> : null}
			</ItemTitle>
			<ItemDescription className="text-xs">
				{NATURE_LABELS[type.balanceNature]}
			</ItemDescription>
		</ItemContent>
		<ItemActions>
			<TypeUsage type={type} />
		</ItemActions>
	</>
);

/** Finds types by name, and by "asset" or "liability". */
function matchesSearch(type: AccountTypeRow, search: string) {
	return `${type.name} ${type.balanceNature}`
		.toLowerCase()
		.includes(search.trim().toLowerCase());
}

function useAccountTypeRows() {
	const types = useQuery(api.accountTypes.list, { includeArchived: true });
	const queries = useMemo(
		() =>
			Object.fromEntries(
				(types ?? []).map(({ _id }) => [
					_id,
					{ args: { accountTypeId: _id }, query: api.accountTypes.getUsage },
				])
			),
		[types]
	);
	const usages: Record<string, AccountTypeUsage | Error | undefined> =
		useQueries(queries);
	return useMemo(
		() =>
			types?.map((type): AccountTypeRow => {
				const result = usages[type._id];
				// A type deleted elsewhere fails here just before it leaves the list.
				const usage = result instanceof Error ? undefined : result;
				return { ...type, usage, usageCount: usage?.accountCount ?? 0 };
			}),
		[types, usages]
	);
}

export default function AccountTypesPage() {
	const types = useAccountTypeRows();
	const seedDefaults = useMutation(api.accountTypes.seedDefaults);
	const [createOpen, setCreateOpen] = useState(false);
	const [editingId, setEditingId] = useState<Id<"account_types">>();
	const [isSeeding, setIsSeeding] = useState(false);
	const [search, setSearch] = useSavedSearch("account-types");
	const [usageFilter, setUsageFilter] = useState<UsageFilterValue>("all");
	const [status, setStatus] = useState<StatusFilterValue>("all");

	const editingType = types?.find((type) => type._id === editingId);
	const visibleTypes = useMemo(
		() =>
			(types ?? []).filter(
				(type) =>
					matchesUsage(usageFilter, type.usageCount) &&
					matchesStatus(status, type) &&
					matchesSearch(type, search)
			),
		[search, status, types, usageFilter]
	);
	const openCreate = useCallback(() => setCreateOpen(true), []);
	const openEditor = useCallback(
		(type: AccountTypeRow) => setEditingId(type._id),
		[]
	);
	const closeEditor = useCallback(() => setEditingId(undefined), []);
	const showAll = useCallback(() => {
		setUsageFilter("all");
		setStatus("all");
	}, []);
	const clearFilters = useCallback(() => {
		setSearch("");
		showAll();
	}, [setSearch, showAll]);
	const isShowingAll = usageFilter === "all" && status === "all";

	const handleSeedDefaults = async () => {
		setIsSeeding(true);
		try {
			const result = await seedDefaults({});
			toast.success(
				result.createdCount === 0
					? "All default account types already exist"
					: `${result.createdCount} default ${
							result.createdCount === 1 ? "type" : "types"
						} restored`
			);
		} catch (error) {
			toast.error(
				getAccountActionErrorMessage(error, "Failed to restore default types")
			);
		} finally {
			setIsSeeding(false);
		}
	};

	let content: React.ReactNode = (
		<DataTable
			columns={COLUMNS}
			data={visibleTypes}
			emptyAction={
				<Button onClick={clearFilters} size="sm" variant="outline">
					Clear filters
				</Button>
			}
			emptyMessage="No matching types"
			getLabel={getLabel}
			getRowId={getRowId}
			id="account-types"
			noun={ROW_NOUN}
			onOpen={openEditor}
			renderItem={renderTypeItem}
			toolbar={
				<>
					<SearchInput
						onValueChange={setSearch}
						placeholder="Search types..."
						value={search}
					/>
					<ToolbarButton
						active={isShowingAll}
						aria-pressed={isShowingAll}
						className="px-3"
						onClick={showAll}
					>
						All <span className="tabular-nums opacity-60">{types?.length}</span>
					</ToolbarButton>
					<FilterDivider />
					{/* Each count covers what the other filter leaves. */}
					<UsageFilter
						hasAll={false}
						items={(types ?? []).filter((type) => matchesStatus(status, type))}
						onValueChange={setUsageFilter}
						value={usageFilter}
					/>
					<FilterDivider />
					<StatusFilter
						hasAll={false}
						items={(types ?? []).filter((type) =>
							matchesUsage(usageFilter, type.usageCount)
						)}
						onValueChange={setStatus}
						value={status}
					/>
				</>
			}
		/>
	);
	if (types === undefined) {
		content = (
			<div className="flex flex-col gap-4">
				<Skeleton className="h-10 w-full max-w-sm" />
				<Skeleton className="h-64 w-full rounded-lg" />
			</div>
		);
	} else if (types.length === 0) {
		content = (
			<EmptyState
				action={
					<div className="flex flex-wrap justify-center gap-2">
						<Button onClick={handleSeedDefaults} variant="outline">
							<RotateCcw data-icon="inline-start" />
							Restore defaults
						</Button>
						<Button onClick={openCreate}>
							<Plus data-icon="inline-start" />
							Create a type
						</Button>
					</div>
				}
				className="min-h-72"
				description="Create a custom type or restore Spendly's standard Cash, Checking, Savings, Credit Card, Wallet, and Other templates."
				icon={<CircleDollarSign className="size-10" />}
				title="No account types yet"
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
						<h1 className="font-bold text-3xl tracking-tight">Account Types</h1>
						<p className="text-muted-foreground text-sm max-sm:hidden">
							Control the names, icons, colors, and balance behavior used to
							classify your accounts.
						</p>
					</div>
				</div>
				<div className="flex shrink-0 gap-2">
					<Button
						className="max-lg:size-9 max-lg:has-[>svg]:px-0"
						disabled={isSeeding}
						onClick={handleSeedDefaults}
						title="Restore defaults"
						variant="outline"
					>
						{isSeeding ? (
							<LoaderCircle className="animate-spin" data-icon="inline-start" />
						) : (
							<RotateCcw data-icon="inline-start" />
						)}
						<span className="max-lg:sr-only">Restore defaults</span>
					</Button>
					<Button
						className="max-sm:size-9 max-sm:has-[>svg]:px-0"
						onClick={openCreate}
					>
						<Plus data-icon="inline-start" />
						<span className="max-sm:sr-only">New type</span>
					</Button>
				</div>
			</div>

			{content}

			{createOpen ? (
				<AccountTypeEditorDialog
					accountType={null}
					onOpenChange={setCreateOpen}
					usage={undefined}
				/>
			) : null}
			{editingType ? (
				<AccountTypeEditorDialog
					accountType={editingType}
					key={editingType._id}
					onOpenChange={closeEditor}
					usage={editingType.usage}
				/>
			) : null}
		</div>
	);
}
