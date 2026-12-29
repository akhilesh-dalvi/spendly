"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import Color from "color";
import { useMutation, useQuery } from "convex/react";
import { format } from "date-fns";
import {
	Calendar,
	Check,
	ChevronLeft,
	Layers,
	Pipette,
	Plus,
	Shapes,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { DeleteButton } from "@/components/delete-button";
import {
	ColorPicker,
	ColorPickerFormat,
	ColorPickerHue,
	ColorPickerOutput,
	ColorPickerSelection,
} from "@/components/kibo-ui/color-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import type { DataTableColumn } from "@/components/ui/data-table-columns";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { ItemActions, ItemContent } from "@/components/ui/item";
import { Label } from "@/components/ui/label";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { SearchInput } from "@/components/ui/search-input";
import { Skeleton } from "@/components/ui/skeleton";
import { useSavedSearch } from "@/hooks/use-saved-search";
import { cn } from "@/lib/utils";
import {
	matchesUsage,
	UsageFilter,
	type UsageFilterValue,
	UsageStatus,
} from "../usage";

const DEFAULT_TYPE_COLOR = "#3b82f6";
const PRESET_COLORS = [
	"#3b82f6",
	"#f59e0b",
	"#10b981",
	"#ef4444",
	"#8b5cf6",
	"#ec4899",
	"#6366f1",
	"#14b8a6",
	"#f97316",
	"#06b6d4",
] as const;
const SUGGESTED_TYPES = [
	{ color: "#3b82f6", name: "Needs" },
	{ color: "#f59e0b", name: "Wants" },
	{ color: "#10b981", name: "Savings" },
	{ color: "#6366f1", name: "Fixed" },
	{ color: "#ec4899", name: "Variable" },
	{ color: "#ef4444", name: "Debt" },
	{ color: "#8b5cf6", name: "Investments" },
	{ color: "#14b8a6", name: "Business" },
] as const;

const HEX_COLOR_REGEX = /^#([A-Fa-f0-9]{6})$/;

interface CategoryTypeItem {
	_id: Id<"category_types">;
	color?: string;
	createdAt: number;
	name: string;
	order?: number;
	usageCount: number;
}

interface TypeViewModel {
	createdAt: number;
	id: Id<"category_types">;
	name: string;
	normalizedColor: string;
	usageCount: number;
}

const normalizeColor = (color?: string) => {
	if (!color) {
		return "hsl(var(--muted))";
	}

	return HEX_COLOR_REGEX.test(color) ? color : "hsl(var(--muted))";
};

const getErrorMessage = (error: unknown, fallback: string) => {
	if (error instanceof Error && error.message.trim().length > 0) {
		return error.message.replace("ConvexError: ", "");
	}

	return fallback;
};

function TypesLoadingState() {
	return (
		<div className="space-y-4">
			<Skeleton className="h-10 w-full max-w-sm" />
			<Skeleton className="hidden h-64 w-full rounded-lg md:block" />
			<div className="space-y-3 md:hidden">
				<Skeleton className="h-24 w-full rounded-lg" />
				<Skeleton className="h-24 w-full rounded-lg" />
				<Skeleton className="h-24 w-full rounded-lg" />
			</div>
		</div>
	);
}

interface TypeFormFieldsProps {
	color: string;
	colorId: string;
	enablePopoverColorPicker?: boolean;
	name: string;
	nameId: string;
	onColorChange: (value: string) => void;
	onNameChange: (value: string) => void;
	onSuggestionClick?: (suggestion: { name: string; color: string }) => void;
	suggestions?: readonly { name: string; color: string }[];
}

function TypeSuggestion({
	suggestion,
	onSelect,
}: {
	suggestion: { name: string; color: string };
	onSelect: (value: { name: string; color: string }) => void;
}) {
	const select = useCallback(
		() => onSelect(suggestion),
		[onSelect, suggestion]
	);
	return (
		<Button
			className="h-8 gap-1.5 rounded-full border-dashed px-3 text-xs"
			onClick={select}
			type="button"
			variant="outline"
		>
			<span
				className="h-2 w-2 rounded-full"
				style={{ backgroundColor: suggestion.color }}
			/>
			{suggestion.name}
		</Button>
	);
}

function TypeColorPreset({
	color,
	selected,
	onSelect,
}: {
	color: string;
	selected: boolean;
	onSelect: (color: string) => void;
}) {
	const select = useCallback(() => onSelect(color), [onSelect, color]);
	return (
		<button
			aria-label={`Select ${color} color`}
			className={cn(
				"group relative flex h-6 w-6 items-center justify-center rounded-full border transition-transform hover:scale-105",
				selected
					? "ring-2 ring-foreground ring-offset-2 ring-offset-background"
					: ""
			)}
			onClick={select}
			style={{ backgroundColor: color }}
			type="button"
		>
			{selected === true && (
				<Check className="h-3 w-3 text-white drop-shadow-md" />
			)}
		</button>
	);
}

function TypeName({ type }: { type: TypeViewModel }) {
	const color = type.normalizedColor;
	return (
		<Badge
			className="max-w-full gap-1.5 rounded-md"
			style={{
				backgroundColor: `color-mix(in srgb, ${color} 15%, transparent)`,
				borderColor: `color-mix(in srgb, ${color} 35%, transparent)`,
			}}
			title={type.name}
			variant="outline"
		>
			<span
				aria-hidden="true"
				className="size-2 shrink-0 rounded-full"
				style={{ backgroundColor: color }}
			/>
			<span className="truncate">{type.name}</span>
		</Badge>
	);
}

const USAGE_NOUN = { one: "category", other: "categories" };
const formatCreated = (type: TypeViewModel) =>
	format(type.createdAt, "MMM d, yyyy");
/** The backend lists them in the order they were added. */
const DEFAULT_SORT = { desc: false, id: "createdAt" };
const ROW_NOUN = { one: "type", other: "types" };
const getLabel = (type: TypeViewModel) => type.name;
const getRowId = (type: TypeViewModel) => type.id;

const COLUMNS: DataTableColumn<TypeViewModel>[] = [
	{
		accessorKey: "name",
		cell: ({ row }) => <TypeName type={row.original} />,
		grow: true,
		header: "Type name",
		icon: Layers,
		id: "name",
		sortingFn: "text",
		sortLabels: { asc: "Name A–Z", desc: "Name Z–A" },
		width: 180,
	},
	{
		accessorKey: "usageCount",
		cell: ({ row }) => (
			<UsageStatus count={row.original.usageCount} noun={USAGE_NOUN} />
		),
		header: "Usage",
		icon: Shapes,
		id: "usageCount",
		sortLabels: { asc: "Least used", desc: "Most used" },
		width: 150,
	},
	{
		accessorKey: "createdAt",
		cell: ({ row }) => formatCreated(row.original),
		header: "Created",
		icon: Calendar,
		id: "createdAt",
		sortLabels: { asc: "Oldest first", desc: "Newest first" },
		width: 144,
	},
];

const renderTypeItem = (type: TypeViewModel) => (
	<>
		<ItemContent className="min-w-0 items-start">
			<TypeName type={type} />
		</ItemContent>
		<ItemActions>
			<UsageStatus count={type.usageCount} noun={USAGE_NOUN} />
		</ItemActions>
	</>
);

function getDeleteDescription({ name, usageCount }: TypeViewModel) {
	if (usageCount === 0) {
		return `"${name}" is not used by any categories. This action cannot be undone.`;
	}
	return `"${name}" is used by ${usageCount} ${usageCount === 1 ? "category" : "categories"}. Your categories and expenses are kept, without this type. This action cannot be undone.`;
}

function TypeFormFields({
	name,
	color,
	onNameChange,
	onColorChange,
	nameId,
	colorId,
	enablePopoverColorPicker = false,
	suggestions = [],
	onSuggestionClick,
}: TypeFormFieldsProps) {
	const changeName = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			onNameChange(event.target.value),
		[onNameChange]
	);
	const changeColor = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			onColorChange(event.target.value),
		[onColorChange]
	);
	const handleColorPickerChange = useCallback(
		(rgba: [number, number, number, number]) => {
			const hex = Color.rgb(rgba[0], rgba[1], rgba[2]).hex();
			onColorChange(hex);
		},
		[onColorChange]
	);

	return (
		<>
			<div className="space-y-2">
				<Label htmlFor={nameId}>Type name</Label>
				<Input
					autoFocus
					id={nameId}
					onChange={changeName}
					placeholder="e.g. Fixed costs, subscriptions"
					required
					value={name}
				/>
			</div>

			<div className="space-y-3">
				<Label htmlFor={colorId}>Color</Label>
				<div className="flex items-center gap-3">
					{enablePopoverColorPicker ? (
						<div aria-hidden="true" className="h-10 w-20 rounded-md border p-1">
							<div
								className="h-full w-full rounded-[4px]"
								style={{ backgroundColor: normalizeColor(color) }}
							/>
						</div>
					) : (
						<Input
							className="h-10 w-20 p-1"
							id={colorId}
							onChange={changeColor}
							type="color"
							value={color}
						/>
					)}
					<div className="flex items-center gap-2">
						<span
							className="h-4 w-4 rounded-full border"
							style={{ backgroundColor: normalizeColor(color) }}
						/>
						<span className="font-mono text-sm uppercase">{color}</span>
					</div>

					{enablePopoverColorPicker === true && (
						<Popover>
							<PopoverTrigger asChild>
								<Button
									className="h-8 w-8 rounded-full"
									size="icon"
									type="button"
									variant="outline"
								>
									<Pipette className="h-4 w-4 text-muted-foreground" />
								</Button>
							</PopoverTrigger>
							<PopoverContent className="w-80 p-4">
								<ColorPicker
									className="space-y-3"
									onChange={handleColorPickerChange}
									value={color}
								>
									<div className="flex h-32 gap-3">
										<ColorPickerSelection className="flex-1" />
										<div className="flex flex-col gap-2">
											<div
												className="h-10 w-10 rounded-xl border shadow-inner"
												style={{ backgroundColor: normalizeColor(color) }}
											/>
											<ColorPickerOutput />
										</div>
									</div>
									<ColorPickerHue />
									<ColorPickerFormat />
								</ColorPicker>
							</PopoverContent>
						</Popover>
					)}
				</div>

				<div className="flex flex-wrap gap-2">
					{PRESET_COLORS.map((presetColor) => (
						<TypeColorPreset
							color={presetColor}
							key={presetColor}
							onSelect={onColorChange}
							selected={color.toLowerCase() === presetColor.toLowerCase()}
						/>
					))}
				</div>

				{suggestions.length > 0 && onSuggestionClick && (
					<div className="space-y-2">
						<p className="flex select-none items-center gap-2 font-bold text-[10px] text-muted-foreground/60 uppercase tracking-widest">
							Suggestions
						</p>
						<div className="flex flex-wrap gap-2">
							{suggestions.map((suggestion) => (
								<TypeSuggestion
									key={suggestion.name}
									onSelect={onSuggestionClick}
									suggestion={suggestion}
								/>
							))}
						</div>
					</div>
				)}
			</div>
		</>
	);
}

export default function CategoryTypesPage() {
	const types = useQuery(api.categories.listTypesWithUsage) as
		| CategoryTypeItem[]
		| undefined;
	const createType = useMutation(api.categories.createType);
	const updateType = useMutation(api.categories.updateType);
	const deleteType = useMutation(api.categories.deleteType);

	const [isAddOpen, setIsAddOpen] = useState(false);
	const [isEditOpen, setIsEditOpen] = useState(false);
	const [editingType, setEditingType] = useState<{
		id: Id<"category_types">;
		name: string;
		color: string;
	} | null>(null);
	const [newTypeName, setNewTypeName] = useState("");
	const [newTypeColor, setNewTypeColor] = useState(DEFAULT_TYPE_COLOR);
	const [searchValue, setSearchValue] = useSavedSearch("category-types");
	const [filterMode, setFilterMode] = useState<UsageFilterValue>("all");
	const [isSubmitting, setIsSubmitting] = useState(false);

	const viewTypes = useMemo<TypeViewModel[]>(() => {
		if (!types) {
			return [];
		}

		return types.map((type) => ({
			createdAt: type.createdAt,
			id: type._id,
			name: type.name,
			normalizedColor: normalizeColor(type.color),
			usageCount: type.usageCount,
		}));
	}, [types]);

	const filteredTypes = useMemo(() => {
		const searchTerm = searchValue.trim().toLowerCase();

		return viewTypes.filter((type) => {
			const matchesFilter = matchesUsage(filterMode, type.usageCount);
			const matchesSearch =
				searchTerm.length === 0 || type.name.toLowerCase().includes(searchTerm);

			return matchesFilter && matchesSearch;
		});
	}, [filterMode, searchValue, viewTypes]);

	const createSuggestions = useMemo(() => {
		const existingTypeNames = new Set(
			viewTypes.map((type) => type.name.trim().toLowerCase())
		);

		return SUGGESTED_TYPES.filter(
			(suggestion) => !existingTypeNames.has(suggestion.name.toLowerCase())
		);
	}, [viewTypes]);

	const resetAddForm = useCallback(() => {
		setNewTypeName("");
		setNewTypeColor(DEFAULT_TYPE_COLOR);
	}, []);
	const openAdd = useCallback(() => setIsAddOpen(true), []);
	const changeAddOpen = useCallback(
		(open: boolean) => {
			setIsAddOpen(open);
			if (!open) {
				resetAddForm();
			}
		},
		[resetAddForm]
	);
	const changeEditOpen = useCallback((nextOpen: boolean) => {
		setIsEditOpen(nextOpen);
		if (!nextOpen) {
			setEditingType(null);
		}
	}, []);
	const changeEditName = useCallback(
		(value: string) =>
			setEditingType((prev) => (prev ? { ...prev, name: value } : null)),
		[]
	);
	const changeEditColor = useCallback(
		(value: string) =>
			setEditingType((prev) => (prev ? { ...prev, color: value } : null)),
		[]
	);
	const selectSuggestion = useCallback(
		(suggestion: { name: string; color: string }) => {
			setNewTypeName(suggestion.name);
			setNewTypeColor(suggestion.color);
		},
		[]
	);
	const handleAddType = async (e: React.FormEvent) => {
		e.preventDefault();
		const trimmedName = newTypeName.trim();
		if (!trimmedName) {
			return;
		}

		setIsSubmitting(true);
		try {
			await createType({
				color: newTypeColor,
				name: trimmedName,
			});
			resetAddForm();
			setIsAddOpen(false);
			toast.success("Category type created successfully");
		} catch (error) {
			toast.error(getErrorMessage(error, "Failed to create category type"));
		} finally {
			setIsSubmitting(false);
		}
	};

	const handleEditType = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!editingType) {
			return;
		}

		const trimmedName = editingType.name.trim();
		if (!trimmedName) {
			return;
		}

		setIsSubmitting(true);
		try {
			await updateType({
				color: editingType.color,
				id: editingType.id,
				name: trimmedName,
			});
			setEditingType(null);
			setIsEditOpen(false);
			toast.success("Category type updated successfully");
		} catch (error) {
			toast.error(getErrorMessage(error, "Failed to update category type"));
		} finally {
			setIsSubmitting(false);
		}
	};

	const handleDeleteType = useCallback(async () => {
		if (!editingType) {
			return;
		}
		try {
			await deleteType({ id: editingType.id });
			setEditingType(null);
			setIsEditOpen(false);
			toast.success("Category type deleted");
		} catch (error) {
			toast.error(getErrorMessage(error, "Failed to delete category type"));
		}
	}, [deleteType, editingType]);
	// The saved row, so the warning ignores unsaved edits in the form.
	const savedType = viewTypes.find((type) => type.id === editingType?.id);

	const openEditDialog = useCallback((type: TypeViewModel) => {
		setEditingType({
			color: HEX_COLOR_REGEX.test(type.normalizedColor)
				? type.normalizedColor
				: DEFAULT_TYPE_COLOR,
			id: type.id,
			name: type.name,
		});
		setIsEditOpen(true);
	}, []);

	const clearFilters = useCallback(() => {
		setSearchValue("");
		setFilterMode("all");
	}, [setSearchValue]);
	const hasNoTypes = types?.length === 0;

	let content: React.ReactNode = (
		<DataTable
			columns={COLUMNS}
			data={filteredTypes}
			defaultSort={DEFAULT_SORT}
			emptyAction={
				<Button onClick={clearFilters} size="sm" variant="outline">
					Clear filters
				</Button>
			}
			emptyMessage="No matching types"
			getLabel={getLabel}
			getRowId={getRowId}
			id="category-types"
			noun={ROW_NOUN}
			onOpen={openEditDialog}
			renderItem={renderTypeItem}
			toolbar={
				<>
					<SearchInput
						onValueChange={setSearchValue}
						placeholder="Search types..."
						value={searchValue}
					/>
					<UsageFilter
						items={viewTypes}
						onValueChange={setFilterMode}
						value={filterMode}
					/>
				</>
			}
		/>
	);

	if (hasNoTypes) {
		content = (
			<EmptyState
				action={
					<Button onClick={openAdd} variant="outline">
						<Plus className="mr-2 h-4 w-4" />
						Add your first type
					</Button>
				}
				description="You haven't created any category types yet. Use types to group your categories for better budgeting."
				icon={<Layers className="h-12 w-12" />}
				title="No category types found"
			/>
		);
	} else if (types === undefined) {
		content = <TypesLoadingState />;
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
						<h1 className="font-bold text-3xl tracking-tight">
							Category Types
						</h1>
						<p className="text-muted-foreground text-sm max-sm:hidden">
							Organize categories into broad buckets like Needs, Wants, and
							Savings.
						</p>
					</div>
				</div>
				<Dialog onOpenChange={changeAddOpen} open={isAddOpen}>
					<DialogTrigger asChild>
						<Button className="max-sm:size-9 max-sm:has-[>svg]:px-0">
							<Plus data-icon="inline-start" />
							<span className="max-sm:sr-only">New type</span>
						</Button>
					</DialogTrigger>
					<DialogContent>
						<DialogHeader>
							<DialogTitle>Create category type</DialogTitle>
							<DialogDescription>
								Add a new classification for your expense categories.
							</DialogDescription>
						</DialogHeader>
						<form className="space-y-4" onSubmit={handleAddType}>
							<TypeFormFields
								color={newTypeColor}
								colorId="create-type-color"
								enablePopoverColorPicker
								name={newTypeName}
								nameId="create-type-name"
								onColorChange={setNewTypeColor}
								onNameChange={setNewTypeName}
								onSuggestionClick={selectSuggestion}
								suggestions={createSuggestions}
							/>
							<DialogFooter>
								<Button
									disabled={isSubmitting || !newTypeName.trim()}
									type="submit"
								>
									{isSubmitting ? "Creating..." : "Create type"}
								</Button>
							</DialogFooter>
						</form>
					</DialogContent>
				</Dialog>
			</div>

			{content}

			<Dialog onOpenChange={changeEditOpen} open={isEditOpen}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>Edit category type</DialogTitle>
						<DialogDescription>
							Modify the name or color for this classification.
						</DialogDescription>
					</DialogHeader>
					<form className="space-y-4" onSubmit={handleEditType}>
						<TypeFormFields
							color={editingType?.color ?? DEFAULT_TYPE_COLOR}
							colorId="edit-type-color"
							name={editingType?.name ?? ""}
							nameId="edit-type-name"
							onColorChange={changeEditColor}
							onNameChange={changeEditName}
						/>
						<DialogFooter className="sm:justify-between">
							<DeleteButton
								description={savedType ? getDeleteDescription(savedType) : ""}
								disabled={isSubmitting}
								onDelete={handleDeleteType}
								title="Delete category type?"
							/>
							<Button
								disabled={isSubmitting || !editingType?.name.trim()}
								type="submit"
							>
								{isSubmitting ? "Saving..." : "Save Changes"}
							</Button>
						</DialogFooter>
					</form>
				</DialogContent>
			</Dialog>
		</div>
	);
}
