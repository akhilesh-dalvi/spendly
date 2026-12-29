"use client";

import { type LucideIcon, X } from "lucide-react";
import { type ReactNode, useCallback } from "react";
import { Button } from "@/components/ui/button";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

const ALL = "all";

export interface NamedOption {
	_id: string;
	name: string;
}

export const findName = (options: NamedOption[] | undefined, id: string) =>
	options?.find((option) => option._id === id)?.name ?? "…";

/** A filter in the toolbar. While it is used, it stands out and can be removed. */
export function FilterControl({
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

export function SelectFilter({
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
export function OptionGroup({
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
