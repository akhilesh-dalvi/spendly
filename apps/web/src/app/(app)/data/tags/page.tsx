"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { format } from "date-fns";
import { Calendar, ChevronLeft, Plus, ReceiptText, Tag } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { DeleteButton } from "@/components/delete-button";
import { TagBadge } from "@/components/tag-badge";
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
import { SearchInput } from "@/components/ui/search-input";
import { Skeleton } from "@/components/ui/skeleton";
import { useSavedSearch } from "@/hooks/use-saved-search";
import { getConvexCode } from "@/lib/sentry-errors";
import {
	matchesUsage,
	UsageFilter,
	type UsageFilterValue,
	UsageStatus,
} from "../usage";

interface TagItem {
	_id: Id<"tags">;
	createdAt: number;
	name: string;
	usageCount: number;
}

interface TagViewModel {
	createdAt: number;
	id: Id<"tags">;
	name: string;
	usageCount: number;
}
const SUGGESTED_TAGS = [
	"Groceries",
	"Recurring",
	"Work",
	"Family",
	"Travel",
	"Health",
	"Entertainment",
	"Utilities",
] as const;

interface TagFormFieldsProps {
	name: string;
	nameId: string;
	onNameChange: (value: string) => void;
	onSuggestionClick?: (suggestion: string) => void;
	suggestions?: readonly string[];
}

const getErrorMessage = (error: unknown, fallback: string) => {
	if (error instanceof Error && error.message.trim().length > 0) {
		return error.message.replace("ConvexError: ", "");
	}

	return fallback;
};

const getSaveErrorMessage = (error: unknown, name: string, fallback: string) =>
	getConvexCode(error) === "TAG_NAME_CONFLICT"
		? `A tag named “${name}” already exists.`
		: getErrorMessage(error, fallback);

function TagsLoadingState() {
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

function SuggestionButton({
	suggestion,
	onSelect,
}: {
	suggestion: string;
	onSelect: (value: string) => void;
}) {
	const select = useCallback(
		() => onSelect(suggestion),
		[onSelect, suggestion]
	);
	return (
		<Button
			className="h-8 rounded-full border-dashed px-3 text-xs"
			onClick={select}
			type="button"
			variant="outline"
		>
			{suggestion}
		</Button>
	);
}

function TagFormFields({
	name,
	nameId,
	onNameChange,
	suggestions = [],
	onSuggestionClick,
}: TagFormFieldsProps) {
	const changeName = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			onNameChange(event.target.value),
		[onNameChange]
	);
	return (
		<div className="space-y-3">
			<div className="space-y-2">
				<Label htmlFor={nameId}>Tag name</Label>
				<Input
					autoFocus
					id={nameId}
					onChange={changeName}
					placeholder="e.g. Work trip, recurring"
					required
					value={name}
				/>
			</div>

			{suggestions.length > 0 && onSuggestionClick && (
				<div className="space-y-2">
					<p className="flex select-none items-center gap-2 font-bold text-[10px] text-muted-foreground/60 uppercase tracking-widest">
						Suggestions
					</p>
					<div className="flex flex-wrap gap-2">
						{suggestions.map((suggestion) => (
							<SuggestionButton
								key={suggestion}
								onSelect={onSuggestionClick}
								suggestion={suggestion}
							/>
						))}
					</div>
				</div>
			)}
		</div>
	);
}

const getExpensesHref = (tag: TagViewModel): Route => `/expenses?tag=${tag.id}`;
const USAGE_NOUN = { one: "expense", other: "expenses" };
const formatCreated = (tag: TagViewModel) =>
	format(tag.createdAt, "MMM d, yyyy");
/** The backend lists them in the order they were added. */
const DEFAULT_SORT = { desc: false, id: "createdAt" };
const ROW_NOUN = { one: "tag", other: "tags" };
const getLabel = (tag: TagViewModel) => tag.name;
const getRowId = (tag: TagViewModel) => tag.id;

const COLUMNS: DataTableColumn<TagViewModel>[] = [
	{
		accessorKey: "name",
		cell: ({ row }) => <TagBadge name={row.original.name} />,
		grow: true,
		header: "Tag name",
		icon: Tag,
		id: "name",
		sortingFn: "text",
		sortLabels: { asc: "Name A–Z", desc: "Name Z–A" },
		width: 180,
	},
	{
		accessorKey: "usageCount",
		cell: ({ row }) => (
			<UsageStatus
				count={row.original.usageCount}
				href={getExpensesHref(row.original)}
				noun={USAGE_NOUN}
			/>
		),
		header: "Usage",
		icon: ReceiptText,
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

const renderTagItem = (tag: TagViewModel) => (
	<>
		<ItemContent className="min-w-0 items-start">
			<TagBadge name={tag.name} />
		</ItemContent>
		<ItemActions>
			<UsageStatus
				count={tag.usageCount}
				href={getExpensesHref(tag)}
				noun={USAGE_NOUN}
			/>
		</ItemActions>
	</>
);

function getDeleteDescription({ name, usageCount }: TagViewModel) {
	if (usageCount === 0) {
		return `"${name}" is not on any expenses. This action cannot be undone.`;
	}
	return `"${name}" is on ${usageCount} ${usageCount === 1 ? "expense" : "expenses"}. Your expenses are kept, without this tag. This action cannot be undone.`;
}

export default function TagsPage() {
	const tags = useQuery(api.tags.listWithUsage) as TagItem[] | undefined;
	const createTag = useMutation(api.tags.create);
	const updateTag = useMutation(api.tags.update);
	const deleteTag = useMutation(api.tags.remove);

	const [isAddOpen, setIsAddOpen] = useState(false);
	const [isEditOpen, setIsEditOpen] = useState(false);
	const [editingTag, setEditingTag] = useState<{
		id: Id<"tags">;
		name: string;
	} | null>(null);
	const [newTagName, setNewTagName] = useState("");
	const [searchValue, setSearchValue] = useSavedSearch("tags");
	const [filterMode, setFilterMode] = useState<UsageFilterValue>("all");
	const [isSubmitting, setIsSubmitting] = useState(false);

	const viewTags = useMemo<TagViewModel[]>(() => {
		if (!tags) {
			return [];
		}

		return tags.map((tag) => ({
			createdAt: tag.createdAt,
			id: tag._id,
			name: tag.name,
			usageCount: tag.usageCount,
		}));
	}, [tags]);

	const filteredTags = useMemo(() => {
		const searchTerm = searchValue.trim().toLowerCase();

		return viewTags.filter((tag) => {
			const matchesFilter = matchesUsage(filterMode, tag.usageCount);
			const matchesSearch =
				searchTerm.length === 0 || tag.name.toLowerCase().includes(searchTerm);

			return matchesFilter && matchesSearch;
		});
	}, [filterMode, searchValue, viewTags]);

	const createSuggestions = useMemo(() => {
		const existingTagNames = new Set(
			viewTags.map((tag) => tag.name.trim().toLowerCase())
		);

		return SUGGESTED_TAGS.filter(
			(suggestion) => !existingTagNames.has(suggestion.toLowerCase())
		);
	}, [viewTags]);

	const resetAddForm = useCallback(() => setNewTagName(""), []);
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
			setEditingTag(null);
		}
	}, []);
	const changeEditName = useCallback(
		(value: string) =>
			setEditingTag((prev) => (prev ? { ...prev, name: value } : null)),
		[]
	);

	const handleAddTag = async (e: React.FormEvent) => {
		e.preventDefault();
		const trimmedName = newTagName.trim();
		if (!trimmedName) {
			return;
		}

		setIsSubmitting(true);
		try {
			await createTag({
				name: trimmedName,
			});
			resetAddForm();
			setIsAddOpen(false);
			toast.success("Tag created successfully");
		} catch (error) {
			toast.error(
				getSaveErrorMessage(error, trimmedName, "Failed to create tag")
			);
		} finally {
			setIsSubmitting(false);
		}
	};

	const handleEditTag = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!editingTag) {
			return;
		}

		const trimmedName = editingTag.name.trim();
		if (!trimmedName) {
			return;
		}

		setIsSubmitting(true);
		try {
			await updateTag({
				name: trimmedName,
				tagId: editingTag.id,
			});
			setEditingTag(null);
			setIsEditOpen(false);
			toast.success("Tag updated successfully");
		} catch (error) {
			toast.error(
				getSaveErrorMessage(error, trimmedName, "Failed to update tag")
			);
		} finally {
			setIsSubmitting(false);
		}
	};

	const handleDeleteTag = useCallback(async () => {
		if (!editingTag) {
			return;
		}
		try {
			await deleteTag({ tagId: editingTag.id });
			setEditingTag(null);
			setIsEditOpen(false);
			toast.success("Tag deleted");
		} catch (error) {
			toast.error(getErrorMessage(error, "Failed to delete tag"));
		}
	}, [deleteTag, editingTag]);
	// The saved row, so the warning ignores unsaved edits in the form.
	const savedTag = viewTags.find((tag) => tag.id === editingTag?.id);

	const openEditDialog = useCallback((tag: TagViewModel) => {
		setEditingTag({
			id: tag.id,
			name: tag.name,
		});
		setIsEditOpen(true);
	}, []);

	const clearFilters = useCallback(() => {
		setSearchValue("");
		setFilterMode("all");
	}, [setSearchValue]);
	const hasNoTags = tags?.length === 0;

	let content: React.ReactNode = (
		<DataTable
			columns={COLUMNS}
			data={filteredTags}
			defaultSort={DEFAULT_SORT}
			emptyAction={
				<Button onClick={clearFilters} size="sm" variant="outline">
					Clear filters
				</Button>
			}
			emptyMessage="No matching tags"
			getLabel={getLabel}
			getRowId={getRowId}
			id="tags"
			noun={ROW_NOUN}
			onOpen={openEditDialog}
			renderItem={renderTagItem}
			toolbar={
				<>
					<SearchInput
						onValueChange={setSearchValue}
						placeholder="Search tags..."
						value={searchValue}
					/>
					<UsageFilter
						items={viewTags}
						onValueChange={setFilterMode}
						value={filterMode}
					/>
				</>
			}
		/>
	);

	if (hasNoTags) {
		content = (
			<EmptyState
				action={
					<Button onClick={openAdd} variant="outline">
						<Plus className="mr-2 h-4 w-4" />
						Add your first tag
					</Button>
				}
				description="You haven't created any tags yet. Tags help you organize and filter your expenses across different categories."
				icon={<Tag className="h-12 w-12" />}
				title="No tags found"
			/>
		);
	} else if (tags === undefined) {
		content = <TagsLoadingState />;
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
						<h1 className="font-bold text-3xl tracking-tight">Tags</h1>
						<p className="text-muted-foreground text-sm max-sm:hidden">
							Manage global tags for adding context to your expenses.
						</p>
					</div>
				</div>

				<Dialog onOpenChange={changeAddOpen} open={isAddOpen}>
					<DialogTrigger asChild>
						<Button className="max-sm:size-9 max-sm:has-[>svg]:px-0">
							<Plus data-icon="inline-start" />
							<span className="max-sm:sr-only">New tag</span>
						</Button>
					</DialogTrigger>
					<DialogContent>
						<DialogHeader>
							<DialogTitle>Create tag</DialogTitle>
							<DialogDescription>
								Add a new global tag for your expenses.
							</DialogDescription>
						</DialogHeader>
						<form className="space-y-4" onSubmit={handleAddTag}>
							<TagFormFields
								name={newTagName}
								nameId="create-tag-name"
								onNameChange={setNewTagName}
								onSuggestionClick={setNewTagName}
								suggestions={createSuggestions}
							/>
							<DialogFooter>
								<Button
									disabled={isSubmitting || !newTagName.trim()}
									type="submit"
								>
									{isSubmitting ? "Creating..." : "Create tag"}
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
						<DialogTitle>Edit tag</DialogTitle>
						<DialogDescription>Rename this global tag.</DialogDescription>
					</DialogHeader>
					<form className="space-y-4" onSubmit={handleEditTag}>
						<TagFormFields
							name={editingTag?.name ?? ""}
							nameId="edit-tag-name"
							onNameChange={changeEditName}
						/>
						<DialogFooter className="sm:justify-between">
							<DeleteButton
								description={savedTag ? getDeleteDescription(savedTag) : ""}
								disabled={isSubmitting}
								onDelete={handleDeleteTag}
								title="Delete tag?"
							/>
							<Button
								disabled={isSubmitting || !editingTag?.name.trim()}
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
