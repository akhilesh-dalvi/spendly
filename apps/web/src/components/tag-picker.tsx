"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { X } from "lucide-react";
import { useCallback, useMemo, useRef } from "react";
import { toast } from "sonner";
import {
	isSameName,
	matchesQuery,
	Picker,
	PickerCreateOption,
	PickerMessage,
	PickerOption,
	usePicker,
} from "@/components/picker";
import { CommandGroup } from "@/components/ui/command";
import { reportError } from "@/lib/report-error";

interface Tag {
	_id: Id<"tags">;
	name: string;
}

function SelectedTag({
	onRemove,
	tag,
}: {
	onRemove: (id: string) => void;
	tag: Tag;
}) {
	const remove = useCallback(() => onRemove(tag._id), [onRemove, tag._id]);
	return (
		<span className="inline-flex items-center gap-1 rounded-full border border-primary/20 bg-primary/10 px-3 py-1 text-xs">
			{tag.name}
			<button
				aria-label={`Remove tag ${tag.name}`}
				className="rounded-full p-0.5 text-foreground/70 transition-colors hover:bg-primary/20 hover:text-foreground"
				onClick={remove}
				type="button"
			>
				<X className="size-3" />
			</button>
		</span>
	);
}

/** Picks any number of tags, and creates the ones that are missing. */
export function TagPicker({
	id,
	onChange,
	selectedTagIds,
	tags,
}: {
	id: string;
	onChange: (tagIds: string[]) => void;
	selectedTagIds: string[];
	tags: Tag[] | undefined;
}) {
	const picker = usePicker();
	const { query, setQuery } = picker;
	const createTag = useMutation(api.tags.create);
	const inputRef = useRef<HTMLInputElement>(null);
	const sortedTags = useMemo(
		() => [...(tags ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
		[tags]
	);
	const selected = new Set(selectedTagIds);
	const matches = sortedTags.filter((tag) => matchesQuery(tag.name, query));
	const canCreate =
		query.trim() !== "" &&
		!sortedTags.some((tag) => isSameName(tag.name, query));

	const toggleTag = useCallback(
		(tagId: string) =>
			onChange(
				selectedTagIds.includes(tagId)
					? selectedTagIds.filter((selectedId) => selectedId !== tagId)
					: [...selectedTagIds, tagId]
			),
		[onChange, selectedTagIds]
	);
	const create = useCallback(async () => {
		try {
			const createdId = await createTag({ name: query.trim() });
			onChange([...selectedTagIds, createdId]);
			setQuery("");
			toast.success("Tag created");
			setTimeout(() => inputRef.current?.focus(), 0);
		} catch (error) {
			reportError(error, { feature: "tags", operation: "create" });
			toast.error("Failed to create tag");
		}
	}, [query, createTag, onChange, selectedTagIds, setQuery]);

	return (
		<div className="space-y-2">
			{selected.size > 0 ? (
				<div className="flex flex-wrap gap-2">
					{sortedTags
						.filter((tag) => selected.has(tag._id))
						.map((tag) => (
							<SelectedTag key={tag._id} onRemove={toggleTag} tag={tag} />
						))}
				</div>
			) : null}
			<Picker
				id={id}
				inputRef={inputRef}
				isLoading={tags === undefined}
				picker={picker}
				searchPlaceholder="Search or create tags..."
				trigger={
					selected.size === 0
						? "Add tags..."
						: `${selected.size} ${selected.size === 1 ? "tag" : "tags"} selected`
				}
			>
				{matches.length > 0 || canCreate ? (
					<CommandGroup>
						{matches.map((tag) => (
							<PickerOption
								isSelected={selected.has(tag._id)}
								key={tag._id}
								onChoose={toggleTag}
								value={tag._id}
							>
								<span className="truncate">{tag.name}</span>
							</PickerOption>
						))}
						{canCreate ? (
							<PickerCreateOption name={query} onCreate={create} />
						) : null}
					</CommandGroup>
				) : (
					<PickerMessage>No tags yet. Type a name to create one.</PickerMessage>
				)}
			</Picker>
		</div>
	);
}
