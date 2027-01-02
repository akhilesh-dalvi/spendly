"use client";

import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import {
	MAX_INLINE_TAG_NAMES,
	MAX_TAG_NAME_LENGTH,
	tagNameIssue,
	tagNameKey,
} from "@spendly/backend/convex/domain/tagNames";
import { X } from "lucide-react";
import { useCallback, useMemo, useRef } from "react";
import {
	matchesQuery,
	Picker,
	PickerCreateOption,
	PickerMessage,
	PickerOption,
	usePicker,
} from "@/components/picker";
import { CommandGroup } from "@/components/ui/command";
import { FieldDescription } from "@/components/ui/field";
import { cn } from "@/lib/utils";

interface Tag {
	_id: Id<"tags">;
	name: string;
}

function SelectedTag({
	isNew = false,
	name,
	onRemove,
	value,
}: {
	isNew?: boolean;
	name: string;
	onRemove: (value: string) => void;
	value: string;
}) {
	const remove = useCallback(() => onRemove(value), [onRemove, value]);
	return (
		<span
			className={cn(
				"inline-flex max-w-full items-center gap-1 rounded-full border border-primary/20 bg-primary/10 px-3 py-1 text-xs",
				isNew && "border-dashed bg-transparent"
			)}
		>
			<span className="truncate">{name}</span>
			{isNew ? <span className="text-muted-foreground">New</span> : null}
			<button
				aria-label={`Remove tag ${name}`}
				className="shrink-0 rounded-full p-0.5 text-foreground/70 transition-colors hover:bg-primary/20 hover:text-foreground"
				onClick={remove}
				type="button"
			>
				<X className="size-3" />
			</button>
		</span>
	);
}

function draftIssue(query: string, draftCount: number) {
	const issue = tagNameIssue(query);
	if (issue === "control") {
		return "Tag names can’t contain line breaks or other control characters.";
	}
	if (issue === "length") {
		return `Tag names can be at most ${MAX_TAG_NAME_LENGTH} characters.`;
	}
	if (draftCount >= MAX_INLINE_TAG_NAMES) {
		return `You can add up to ${MAX_INLINE_TAG_NAMES} new tags to an expense.`;
	}
	return null;
}

/** Picks existing tags and stages new names for the expense save. */
export function TagPicker({
	id,
	newTagNames,
	onChange,
	onNewTagsChange,
	selectedTagIds,
	tags,
}: {
	id: string;
	newTagNames: string[];
	onChange: (tagIds: string[]) => void;
	onNewTagsChange: (names: string[]) => void;
	selectedTagIds: string[];
	tags: Tag[] | undefined;
}) {
	const picker = usePicker();
	const { query, setQuery } = picker;
	const inputRef = useRef<HTMLInputElement>(null);
	const sortedTags = useMemo(
		() => [...(tags ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
		[tags]
	);
	const selected = new Set(selectedTagIds);
	const count = selected.size + newTagNames.length;
	const matches = sortedTags.filter((tag) => matchesQuery(tag.name, query));
	const pendingMatches = newTagNames.filter((name) =>
		matchesQuery(name, query)
	);
	const nameKey = tagNameKey(query);
	const isDuplicate =
		sortedTags.some((tag) => tagNameKey(tag.name) === nameKey) ||
		newTagNames.some((name) => tagNameKey(name) === nameKey);
	const issue =
		!isDuplicate && query !== "" ? draftIssue(query, newTagNames.length) : null;
	const canCreate = nameKey !== "" && !isDuplicate && !issue;
	const descriptionId = `${id}-new-tags-description`;

	const toggleTag = useCallback(
		(tagId: string) =>
			onChange(
				selectedTagIds.includes(tagId)
					? selectedTagIds.filter((selectedId) => selectedId !== tagId)
					: [...selectedTagIds, tagId]
			),
		[onChange, selectedTagIds]
	);
	const removeDraft = useCallback(
		(name: string) =>
			onNewTagsChange(newTagNames.filter((draft) => draft !== name)),
		[newTagNames, onNewTagsChange]
	);
	const removeDraftOption = useCallback(
		(value: string) => removeDraft(value.slice("draft:".length)),
		[removeDraft]
	);
	const create = useCallback(() => {
		if (canCreate) {
			onNewTagsChange([...newTagNames, query.trim()]);
			setQuery("");
			inputRef.current?.focus();
		}
	}, [canCreate, newTagNames, onNewTagsChange, query, setQuery]);

	return (
		<div className="flex min-w-0 flex-col gap-2">
			{count > 0 ? (
				<div className="flex flex-wrap gap-2">
					{sortedTags
						.filter((tag) => selected.has(tag._id))
						.map((tag) => (
							<SelectedTag
								key={tag._id}
								name={tag.name}
								onRemove={toggleTag}
								value={tag._id}
							/>
						))}
					{newTagNames.map((name) => (
						<SelectedTag
							isNew
							key={name}
							name={name}
							onRemove={removeDraft}
							value={name}
						/>
					))}
				</div>
			) : null}
			<Picker
				describedBy={newTagNames.length ? descriptionId : undefined}
				id={id}
				inputRef={inputRef}
				isLoading={tags === undefined}
				picker={picker}
				searchPlaceholder="Search or create tags..."
				trigger={
					count === 0
						? "Add tags..."
						: `${count} ${count === 1 ? "tag" : "tags"} selected`
				}
			>
				{matches.length > 0 || pendingMatches.length > 0 || canCreate ? (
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
						{pendingMatches.map((name) => (
							<PickerOption
								isSelected
								key={name}
								onChoose={removeDraftOption}
								value={`draft:${name}`}
							>
								<span className="truncate">{name}</span>{" "}
								<span className="text-muted-foreground text-xs">New</span>{" "}
								<span className="sr-only">Selected</span>
							</PickerOption>
						))}
						{canCreate ? (
							<PickerCreateOption name={query} onCreate={create} />
						) : null}
					</CommandGroup>
				) : null}
				{issue ? <PickerMessage>{issue}</PickerMessage> : null}
				{issue ||
				matches.length ||
				pendingMatches.length ||
				canCreate ? null : (
					<PickerMessage>No tags yet. Type a name to create one.</PickerMessage>
				)}
			</Picker>
			{newTagNames.length ? (
				<FieldDescription id={descriptionId}>
					New tags are saved with the expense.
				</FieldDescription>
			) : null}
		</div>
	);
}
