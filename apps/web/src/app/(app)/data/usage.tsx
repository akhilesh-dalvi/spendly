"use client";

import type { Route } from "next";
import Link from "next/link";
import { CountFilter } from "@/components/count-filter";
import { Button } from "@/components/ui/button";

const FILTERS = [
	{ label: "All", value: "all" },
	{ label: "In use", value: "inUse" },
	{ label: "Unused", value: "unused" },
] as const;

export type UsageFilterValue = (typeof FILTERS)[number]["value"];

export function matchesUsage(filter: UsageFilterValue, usageCount: number) {
	if (filter === "all") {
		return true;
	}
	return filter === "inUse" ? usageCount > 0 : usageCount === 0;
}

export function UsageFilter({
	hasAll = true,
	items,
	onValueChange,
	value,
}: {
	/** Off beside a shared "All"; pressing the picked usage then clears it. */
	hasAll?: boolean;
	/** Everything there is, so each count ignores the current search. */
	items: { usageCount: number }[];
	onValueChange: (value: UsageFilterValue) => void;
	value: UsageFilterValue;
}) {
	return (
		<CountFilter
			clearedValue={hasAll ? undefined : "all"}
			label="Filter by usage"
			onValueChange={onValueChange}
			options={FILTERS.filter(
				({ value: option }) => hasAll || option !== "all"
			).map((filter) => ({
				...filter,
				count: items.filter((item) =>
					matchesUsage(filter.value, item.usageCount)
				).length,
			}))}
			value={value}
		/>
	);
}

function openLinkOnly(event: React.MouseEvent) {
	event.stopPropagation();
}

export function UsageStatus({
	count,
	hasMore = false,
	href,
	noun,
}: {
	count: number;
	/** The count stopped at a limit, so there are at least this many. */
	hasMore?: boolean;
	/** Where to see what uses this row, when there is such a page. */
	href?: Route;
	noun: { one: string; other: string };
}) {
	const label = `${count}${hasMore ? "+" : ""} ${count === 1 ? noun.one : noun.other}`;
	if (count === 0) {
		return <span className="text-muted-foreground text-sm">{label}</span>;
	}
	if (!href) {
		return <span className="text-sm">{label}</span>;
	}
	return (
		<Button asChild className="-my-2 h-auto px-0 py-2 underline" variant="link">
			<Link href={href} onClick={openLinkOnly}>
				{label}
			</Link>
		</Button>
	);
}
