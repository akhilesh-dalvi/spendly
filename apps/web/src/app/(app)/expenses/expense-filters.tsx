"use client";

import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { format } from "date-fns";
import {
	CalendarDays,
	type LucideIcon,
	Shapes,
	Tag,
	Wallet,
	X,
} from "lucide-react";
import { type ReactNode, useCallback, useMemo } from "react";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { ToolbarButton } from "@/components/ui/toolbar-button";
import { cn } from "@/lib/utils";
import type { ExpenseDateRange } from "./date-range";
import { ExpenseDateFilter } from "./expense-date-filter";

const ALL = "all";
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

interface NamedOption {
	_id: string;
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

const findName = (options: NamedOption[] | undefined, id: string) =>
	options?.find((option) => option._id === id)?.name ?? "…";

/** A filter in the toolbar. While it is used, it stands out and can be removed. */
function FilterControl({
	children,
	isActive,
	onRemove,
	removeLabel,
}: {
	children: ReactNode;
	isActive: boolean;
	onRemove: () => void;
	removeLabel: string;
}) {
	return (
		<div
			className={cn(
				"flex max-w-full shrink-0 items-center rounded-md",
				isActive && "bg-accent"
			)}
		>
			{children}
			{isActive ? (
				<Button
					aria-label={removeLabel}
					className="mr-1.5 -ml-1.5 text-muted-foreground"
					onClick={onRemove}
					size="icon-xs"
					variant="ghost"
				>
					<X />
				</Button>
			) : null}
		</div>
	);
}

function SelectFilter({
	allLabel,
	children,
	icon: Icon,
	label,
	name,
	onValueChange,
	removeLabel,
	value,
}: {
	allLabel: string;
	children: ReactNode;
	icon: LucideIcon;
	label: string;
	/** What the current value is called; unused without a value. */
	name: string;
	onValueChange: (value: string) => void;
	removeLabel: string;
	value: string;
}) {
	const change = useCallback(
		(next: string) => onValueChange(next === ALL ? "" : next),
		[onValueChange]
	);
	const remove = useCallback(() => onValueChange(""), [onValueChange]);
	const isActive = value !== "";
	const text = isActive ? name : label;
	return (
		<FilterControl
			isActive={isActive}
			onRemove={remove}
			removeLabel={removeLabel}
		>
			<Select onValueChange={change} value={value || ALL}>
				{/* Drops the field look, chevron included, to match the toolbar buttons. */}
				<SelectTrigger
					aria-label={label}
					className={cn(
						"max-w-48 border-0 bg-transparent shadow-none hover:bg-accent data-[state=open]:bg-accent data-[state=open]:text-foreground dark:bg-transparent dark:data-[state=open]:bg-accent dark:hover:bg-accent/50 [&>svg:last-child]:hidden",
						isActive ? "text-foreground" : "text-muted-foreground"
					)}
				>
					<Icon />
					<SelectValue>{text}</SelectValue>
				</SelectTrigger>
				<SelectContent>
					<SelectGroup>
						<SelectItem value={ALL}>{allLabel}</SelectItem>
					</SelectGroup>
					{children}
				</SelectContent>
			</Select>
		</FilterControl>
	);
}

/** A titled part of a filter's options; left out when it has none. */
function OptionGroup({
	label,
	options,
}: {
	label: string;
	options: NamedOption[];
}) {
	if (options.length === 0) {
		return null;
	}
	return (
		<SelectGroup>
			<SelectLabel>{label}</SelectLabel>
			{options.map((option) => (
				<SelectItem key={option._id} value={option._id}>
					{option.name}
				</SelectItem>
			))}
		</SelectGroup>
	);
}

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
