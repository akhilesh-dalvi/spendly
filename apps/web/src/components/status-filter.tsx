import { CountFilter } from "@/components/count-filter";

const FILTERS = [
	{ label: "All", value: "all" },
	{ label: "Active", value: "active" },
	{ label: "Archived", value: "archived" },
] as const;

export type StatusFilterValue = (typeof FILTERS)[number]["value"];

interface Archivable {
	isArchived?: boolean;
}

export function matchesStatus(
	filter: StatusFilterValue,
	{ isArchived = false }: Archivable
) {
	return filter === "all" || isArchived === (filter === "archived");
}

export function StatusFilter({
	hasAll = true,
	items,
	onValueChange,
	value,
}: {
	/** Off beside a shared "All"; pressing the picked status then clears it. */
	hasAll?: boolean;
	/** What the counts cover, whichever status is picked. */
	items: Archivable[];
	onValueChange: (value: StatusFilterValue) => void;
	value: StatusFilterValue;
}) {
	return (
		<CountFilter
			clearedValue={hasAll ? undefined : "all"}
			label="Filter by status"
			onValueChange={onValueChange}
			options={FILTERS.filter(
				({ value: option }) => hasAll || option !== "all"
			).map((filter) => ({
				...filter,
				count: items.filter((item) => matchesStatus(filter.value, item)).length,
			}))}
			value={value}
		/>
	);
}
