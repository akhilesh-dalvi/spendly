"use client";

import { Check, ChevronsUpDown, Plus } from "lucide-react";
import {
	type ReactNode,
	type Ref,
	useCallback,
	useState,
	type WheelEvent,
} from "react";
import { Button } from "@/components/ui/button";
import {
	Command,
	CommandInput,
	CommandItem,
	CommandList,
} from "@/components/ui/command";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** Whether a picker is open, and what is searched for while it is. */
export function usePicker() {
	const [isOpen, setIsOpen] = useState(false);
	const [query, setQuery] = useState("");
	const changeOpen = useCallback((next: boolean) => {
		setIsOpen(next);
		if (!next) {
			// A forgotten search would hide most of the list the next time.
			setQuery("");
		}
	}, []);
	return { changeOpen, isOpen, query, setQuery };
}

/** Whether a name contains what is searched for, in any case. */
export const matchesQuery = (name: string, query: string) =>
	name.toLowerCase().includes(query.trim().toLowerCase());

/** Whether a fixed choice is searched for, by the start of its name. */
export const startsWithQuery = (name: string, query: string) =>
	name.toLowerCase().startsWith(query.trim().toLowerCase());

export const isSameName = (name: string, other: string) =>
	name.trim().toLowerCase() === other.trim().toLowerCase();

// A dialog around the picker would otherwise swallow the scrolling.
const stopWheel = (event: WheelEvent<HTMLDivElement>) =>
	event.stopPropagation();

/** A field that opens a searchable list as wide as itself. */
export function Picker({
	align = "start",
	children,
	className,
	contentClassName,
	describedBy,
	id,
	inputRef,
	isLoading,
	labelledBy,
	picker,
	searchPlaceholder,
	selectedValue,
	trigger,
	triggerRef,
}: {
	/** The side of the field that the list lines up with. */
	align?: "end" | "start";
	children: ReactNode;
	className?: string;
	contentClassName?: string;
	describedBy?: string;
	id: string;
	inputRef?: Ref<HTMLInputElement>;
	isLoading: boolean;
	labelledBy?: string;
	picker: ReturnType<typeof usePicker>;
	searchPlaceholder: string;
	/** The option to open at. */
	selectedValue?: string;
	trigger: ReactNode;
	triggerRef?: Ref<HTMLButtonElement>;
}) {
	return (
		<Popover onOpenChange={picker.changeOpen} open={picker.isOpen}>
			<PopoverTrigger asChild>
				<Button
					aria-describedby={describedBy}
					aria-expanded={picker.isOpen}
					aria-labelledby={labelledBy}
					className={cn("w-full justify-between", className)}
					id={id}
					ref={triggerRef}
					role="combobox"
					type="button"
					variant="outline"
				>
					<span className="inline-flex min-w-0 items-center gap-2">
						{trigger}
					</span>
					<ChevronsUpDown className="opacity-50" />
				</Button>
			</PopoverTrigger>
			<PopoverContent
				align={align}
				className={cn(
					"w-(--radix-popover-trigger-width) p-0",
					contentClassName
				)}
			>
				<Command defaultValue={selectedValue} shouldFilter={false}>
					<CommandInput
						onValueChange={picker.setQuery}
						placeholder={searchPlaceholder}
						ref={inputRef}
						value={picker.query}
					/>
					<CommandList onWheel={stopWheel}>
						{isLoading ? (
							<div className="flex flex-col gap-2 p-3">
								<Skeleton className="h-4 w-full" />
								<Skeleton className="h-4 w-2/3" />
							</div>
						) : (
							children
						)}
					</CommandList>
				</Command>
			</PopoverContent>
		</Popover>
	);
}

export function PickerOption({
	children,
	isSelected,
	onChoose,
	value,
}: {
	children: ReactNode;
	isSelected: boolean;
	onChoose: (value: string) => void;
	value: string;
}) {
	const choose = useCallback(() => onChoose(value), [onChoose, value]);
	return (
		<CommandItem onSelect={choose} value={value}>
			<Check className={isSelected ? undefined : "opacity-0"} />
			{children}
		</CommandItem>
	);
}

/** Adds what was searched for, when nothing has that name yet. */
export function PickerCreateOption({
	icon,
	isCreating = false,
	name,
	onCreate,
}: {
	icon?: string;
	isCreating?: boolean;
	name: string;
	onCreate: () => void;
}) {
	return (
		<CommandItem disabled={isCreating} onSelect={onCreate} value="create">
			<Plus />
			{icon ? <span>{icon}</span> : null}
			<span className="truncate">Create &quot;{name.trim()}&quot;</span>
		</CommandItem>
	);
}

export function PickerMessage({ children }: { children: ReactNode }) {
	return (
		<p className="px-3 py-6 text-center text-muted-foreground text-sm">
			{children}
		</p>
	);
}
