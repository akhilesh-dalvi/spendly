"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { Shapes } from "lucide-react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import {
	isSameName,
	matchesQuery,
	Picker,
	PickerCreateOption,
	PickerMessage,
	PickerOption,
	startsWithQuery,
	usePicker,
} from "@/components/picker";
import { CommandGroup } from "@/components/ui/command";
import { useCurrency } from "@/hooks/use-currency";
import { reportError } from "@/lib/report-error";

export interface CategoryItem {
	_id: Id<"categories">;
	categoryTypeId?: Id<"category_types">;
	icon?: string;
	name: string;
	plannedAmount?: number;
}

const UNCATEGORIZED = "uncategorized";
const DEFAULT_ICON = "📦";

/** The categories by type, in the types' order, with the rest at the end. */
function groupByType(
	categories: CategoryItem[],
	types: { _id: Id<"category_types">; name: string }[]
) {
	const typeIds = new Set<string>(types.map(({ _id }) => _id));
	return [
		...types.map(({ _id, name }) => ({
			categories: categories.filter(
				({ categoryTypeId }) => categoryTypeId === _id
			),
			key: _id as string,
			name,
		})),
		{
			categories: categories.filter(
				({ categoryTypeId }) => !(categoryTypeId && typeIds.has(categoryTypeId))
			),
			key: "none",
			name: "No type",
		},
	].filter((group) => group.categories.length > 0);
}

/** What each planned category still has, looked up only while it is shown. */
function useAmountsLeft(cycleId: Id<"expense_cycles">, isOpen: boolean) {
	const { format } = useCurrency();
	const summary = useQuery(
		api.aggregations.getCycleSummary,
		isOpen ? { cycleId } : "skip"
	);
	return new Map<string, string>(
		(summary?.categoryStats ?? []).flatMap(({ categoryId, diff }) =>
			diff === null
				? []
				: [
						[
							categoryId,
							`${format(Math.abs(diff))} ${diff < 0 ? "over" : "left"}`,
						],
					]
		)
	);
}

/** Adds a category to the cycle, as the last cycle had it if it did. */
function useCreateCategory(
	cycle: { _id: Id<"expense_cycles">; name: string },
	{ isOpen, query }: ReturnType<typeof usePicker>,
	onCreate: (categoryId: string) => void
) {
	const createCategory = useMutation(api.categories.create);
	const previous = useQuery(
		api.categories.listPreviousCycleUnused,
		isOpen ? { currentCycleId: cycle._id } : "skip"
	);
	const [isCreating, setIsCreating] = useState(false);
	const match = previous?.find((category) => isSameName(category.name, query));
	const name = match?.name ?? query.trim();
	const icon = match?.icon ?? DEFAULT_ICON;
	const categoryTypeId = match?.categoryTypeId;
	const create = useCallback(async () => {
		setIsCreating(true);
		try {
			const created = await createCategory({
				categoryTypeId,
				cycleId: cycle._id,
				icon,
				name,
			});
			if (created) {
				onCreate(created._id);
			}
			toast.success(`${name} added to ${cycle.name}`);
		} catch (error) {
			reportError(error, { feature: "categories", operation: "create" });
			toast.error("Failed to create category");
		} finally {
			setIsCreating(false);
		}
	}, [
		categoryTypeId,
		createCategory,
		cycle._id,
		cycle.name,
		icon,
		name,
		onCreate,
	]);
	return { create, icon, isCreating, name };
}

function getTriggerText(
	selectedCategoryId: string,
	isChosen: boolean,
	categories: CategoryItem[] | undefined
) {
	if (categories === undefined) {
		return "Loading categories...";
	}
	if (selectedCategoryId) {
		return "Previous category (unavailable)";
	}
	return isChosen ? "Uncategorized" : "Choose a category";
}

/** Picks a category of one cycle, or creates the one that is missing. */
export function CategoryPicker({
	categories,
	cycle,
	id,
	isChosen,
	onChange,
	selectedCategoryId,
	types = [],
}: {
	categories: CategoryItem[] | undefined;
	cycle: { _id: Id<"expense_cycles">; name: string };
	id: string;
	/** Tells leaving it empty on purpose from not having looked yet. */
	isChosen: boolean;
	onChange: (categoryId: string) => void;
	selectedCategoryId: string;
	types?: { _id: Id<"category_types">; name: string }[];
}) {
	const picker = usePicker();
	const { changeOpen, isOpen, query } = picker;
	const amountsLeft = useAmountsLeft(cycle._id, isOpen);
	const choose = useCallback(
		(value: string) => {
			onChange(value === UNCATEGORIZED ? "" : value);
			changeOpen(false);
		},
		[onChange, changeOpen]
	);
	const creation = useCreateCategory(cycle, picker, choose);
	const selected = categories?.find(({ _id }) => _id === selectedCategoryId);
	const hasUncategorized = startsWithQuery("Uncategorized", query);
	const canCreate =
		query.trim() !== "" &&
		!isSameName("Uncategorized", query) &&
		!categories?.some(({ name }) => isSameName(name, query));
	const groups = groupByType(
		(categories ?? []).filter(({ name }) => matchesQuery(name, query)),
		types
	);

	return (
		<Picker
			id={id}
			isLoading={categories === undefined}
			picker={picker}
			searchPlaceholder="Search or create a category..."
			selectedValue={selectedCategoryId || UNCATEGORIZED}
			trigger={
				selected ? (
					<>
						<span>{selected.icon ?? DEFAULT_ICON}</span>
						<span className="truncate">{selected.name}</span>
					</>
				) : (
					<>
						<Shapes className="text-muted-foreground" />
						<span className="truncate">
							{getTriggerText(selectedCategoryId, isChosen, categories)}
						</span>
					</>
				)
			}
		>
			{hasUncategorized ? (
				<CommandGroup>
					<PickerOption
						isSelected={isChosen && !selectedCategoryId}
						onChoose={choose}
						value={UNCATEGORIZED}
					>
						<span>❓</span>
						Uncategorized
					</PickerOption>
				</CommandGroup>
			) : null}
			{groups.map((group) => (
				<CommandGroup heading={group.name} key={group.key}>
					{group.categories.map((category) => (
						<PickerOption
							isSelected={selectedCategoryId === category._id}
							key={category._id}
							onChoose={choose}
							value={category._id}
						>
							<span>{category.icon ?? DEFAULT_ICON}</span>
							<span className="min-w-0 flex-1 truncate">{category.name}</span>
							<span className="shrink-0 text-muted-foreground text-xs tabular-nums">
								{amountsLeft.get(category._id)}
							</span>
						</PickerOption>
					))}
				</CommandGroup>
			))}
			{categories?.length === 0 && !canCreate ? (
				<PickerMessage>
					No categories in this cycle yet. Type a name to create one.
				</PickerMessage>
			) : null}
			{canCreate ? (
				<CommandGroup>
					<PickerCreateOption
						icon={creation.icon}
						isCreating={creation.isCreating}
						name={creation.name}
						onCreate={creation.create}
					/>
				</CommandGroup>
			) : null}
		</Picker>
	);
}
