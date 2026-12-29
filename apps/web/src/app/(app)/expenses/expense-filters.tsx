"use client";

import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { format } from "date-fns";
import { CalendarDays, Shapes, Tag, Wallet } from "lucide-react";
import { useCallback, useMemo } from "react";
import {
	FilterControl,
	findName,
	type NamedOption,
	OptionGroup,
	SelectFilter,
} from "@/components/select-filter";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SelectGroup, SelectItem, SelectLabel } from "@/components/ui/select";
import { ToolbarButton } from "@/components/ui/toolbar-button";
import type { ExpenseDateRange } from "./date-range";
import { ExpenseDateFilter } from "./expense-date-filter";

export const UNASSIGNED_ACCOUNT = "unassigned";
export const UNCATEGORIZED = "uncategorized";

export interface ExpenseFilterValues extends ExpenseDateRange {
	accountId: string;
	categoryId: string;
	cycleId: string;
	tagIds: string[];
}

export interface AccountFilterOption {
	_id: Id<"accounts">;
	accountTypeName: string;
	isArchived?: boolean;
	name: string;
}

interface CycleFilterOption extends NamedOption {
	endDate: string;
	startDate: string;
}

export interface ExpenseFilterOptions {
	accounts: AccountFilterOption[];
	/** Undefined until the selected cycle's categories arrive. */
	categories: NamedOption[] | undefined;
	cycles: CycleFilterOption[];
	tags: NamedOption[];
}

type ChangeFilters = (change: Partial<ExpenseFilterValues>) => void;

interface FilterProps<TOption, TValue> {
	onChange: ChangeFilters;
	options: TOption;
	value: TValue;
}

function CycleFilter({
	onChange,
	options: cycles,
	value,
}: FilterProps<CycleFilterOption[], string>) {
	const today = format(new Date(), "yyyy-MM-dd");
	const current = cycles.find(
		(cycle) => today >= cycle.startDate && today <= cycle.endDate
	);
	const change = useCallback(
		// Categories belong to a cycle, so they cannot outlast it.
		(cycleId: string) => onChange({ categoryId: "", cycleId }),
		[onChange]
	);
	return (
		<SelectFilter
			allLabel="All cycles"
			icon={CalendarDays}
			label="Cycle"
			name={findName(cycles, value)}
			onValueChange={change}
			removeLabel="Remove cycle filter"
			value={value}
		>
			<OptionGroup label="Current" options={current ? [current] : []} />
			<OptionGroup
				label="Upcoming"
				options={cycles.filter((cycle) => cycle.startDate > today)}
			/>
			<OptionGroup
				label="History"
				options={cycles.filter((cycle) => cycle.endDate < today)}
			/>
		</SelectFilter>
	);
}

function CategoryFilter({
	hasCycle,
	onChange,
	options: categories,
	value,
}: FilterProps<NamedOption[] | undefined, string> & { hasCycle: boolean }) {
	const change = useCallback(
		(categoryId: string) => onChange({ categoryId }),
		[onChange]
	);
	return (
		<SelectFilter
			allLabel="All categories"
			icon={Shapes}
			label="Category"
			name={
				value === UNCATEGORIZED ? "Uncategorized" : findName(categories, value)
			}
			onValueChange={change}
			removeLabel="Remove category filter"
			value={value}
		>
			<SelectGroup>
				<SelectItem value={UNCATEGORIZED}>Uncategorized</SelectItem>
				{categories?.map((category) => (
					<SelectItem key={category._id} value={category._id}>
						{category.name}
					</SelectItem>
				))}
				{hasCycle ? null : (
					<SelectLabel>Choose a cycle to see its categories</SelectLabel>
				)}
			</SelectGroup>
		</SelectFilter>
	);
}

function AccountFilter({
	onChange,
	options: accounts,
	value,
}: FilterProps<AccountFilterOption[], string>) {
	const change = useCallback(
		(accountId: string) => onChange({ accountId }),
		[onChange]
	);
	const describe = (isArchived: boolean) =>
		accounts
			.filter((account) => Boolean(account.isArchived) === isArchived)
			.map(({ _id, accountTypeName, name }) => ({
				_id,
				name: `${name} · ${accountTypeName}${isArchived ? " (Archived)" : ""}`,
			}));
	const selectedName =
		value === UNASSIGNED_ACCOUNT ? "Unassigned" : findName(accounts, value);
	return (
		<SelectFilter
			allLabel="All accounts"
			icon={Wallet}
			label="Account"
			name={selectedName}
			onValueChange={change}
			removeLabel={`Remove ${selectedName} account filter`}
			value={value}
		>
			<SelectGroup>
				<SelectItem value={UNASSIGNED_ACCOUNT}>Unassigned</SelectItem>
			</SelectGroup>
			<OptionGroup label="Active" options={describe(false)} />
			<OptionGroup label="Archived" options={describe(true)} />
		</SelectFilter>
	);
}

function keepMenuOpen(event: Event) {
	event.preventDefault();
}

function TagOption({
	isSelected,
	onToggle,
	tag,
}: {
	isSelected: boolean;
	onToggle: (id: string) => void;
	tag: NamedOption;
}) {
	const toggle = useCallback(() => onToggle(tag._id), [onToggle, tag._id]);
	return (
		<DropdownMenuCheckboxItem
			checked={isSelected}
			onCheckedChange={toggle}
			onSelect={keepMenuOpen}
		>
			{tag.name}
		</DropdownMenuCheckboxItem>
	);
}

function TagFilter({
	onChange,
	options: tags,
	value,
}: FilterProps<NamedOption[], string[]>) {
	const toggle = useCallback(
		(tagId: string) =>
			onChange({
				tagIds: value.includes(tagId)
					? value.filter((id) => id !== tagId)
					: [...value, tagId],
			}),
		[onChange, value]
	);
	const remove = useCallback(() => onChange({ tagIds: [] }), [onChange]);
	if (tags.length === 0) {
		return null;
	}
	const isActive = value.length > 0;
	const summary =
		value.length === 1 ? findName(tags, value[0]) : `${value.length} tags`;
	return (
		<FilterControl
			isActive={isActive}
			onRemove={remove}
			removeLabel="Remove tag filter"
		>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<ToolbarButton
						active={isActive}
						aria-label={
							isActive ? `Filter by tags: ${summary}` : "Filter by tags"
						}
						className="max-w-48"
					>
						<Tag data-icon="inline-start" />
						<span className="truncate">{isActive ? summary : "Tags"}</span>
					</ToolbarButton>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="start" className="w-48">
					<DropdownMenuGroup>
						{tags.map((tag) => (
							<TagOption
								isSelected={value.includes(tag._id)}
								key={tag._id}
								onToggle={toggle}
								tag={tag}
							/>
						))}
					</DropdownMenuGroup>
				</DropdownMenuContent>
			</DropdownMenu>
		</FilterControl>
	);
}

function DateFilter({
	onChange,
	value: { from, through },
}: {
	onChange: ChangeFilters;
	value: ExpenseDateRange;
}) {
	const range = useMemo(() => ({ from, through }), [from, through]);
	const remove = useCallback(
		() => onChange({ from: "", through: "" }),
		[onChange]
	);
	return (
		<FilterControl
			isActive={Boolean(from || through)}
			onRemove={remove}
			removeLabel="Remove date filter"
		>
			<ExpenseDateFilter onApply={onChange} value={range} />
		</FilterControl>
	);
}

/** Every filter one click away, in the toolbar beside the search. */
export function ExpenseFilters({
	onChange,
	onClear,
	options,
	values,
}: {
	onChange: ChangeFilters;
	onClear: () => void;
	options: ExpenseFilterOptions;
	values: ExpenseFilterValues;
}) {
	const isFiltered = [
		values.accountId,
		values.categoryId,
		values.cycleId,
		values.from,
		values.through,
		...values.tagIds,
	].some(Boolean);
	return (
		<>
			<CycleFilter
				onChange={onChange}
				options={options.cycles}
				value={values.cycleId}
			/>
			<CategoryFilter
				hasCycle={values.cycleId !== ""}
				onChange={onChange}
				options={options.categories}
				value={values.categoryId}
			/>
			<DateFilter onChange={onChange} value={values} />
			<AccountFilter
				onChange={onChange}
				options={options.accounts}
				value={values.accountId}
			/>
			<TagFilter
				onChange={onChange}
				options={options.tags}
				value={values.tagIds}
			/>
			{isFiltered ? (
				<ToolbarButton onClick={onClear}>Clear all</ToolbarButton>
			) : null}
		</>
	);
}
