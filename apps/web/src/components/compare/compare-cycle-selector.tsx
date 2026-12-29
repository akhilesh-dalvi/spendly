"use client";

import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { CalendarDays, Check, ChevronsUpDown } from "lucide-react";
import { useCallback, useState } from "react";
import { MAX_CYCLES } from "@/components/compare/selection";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import {
	Command,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
} from "@/components/ui/command";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { formatCycleDates, getCyclePeriod } from "@/lib/cycle-dates";

type CycleId = Id<"expense_cycles">;

interface CycleOption {
	_id: CycleId;
	endDate: string;
	name: string;
	startDate: string;
}

function CycleSelectionOption({
	cycle,
	isDisabled,
	isSelected,
	onToggle,
}: {
	cycle: CycleOption;
	isDisabled: boolean;
	isSelected: boolean;
	onToggle: (id: CycleId) => void;
}) {
	const toggle = useCallback(() => onToggle(cycle._id), [onToggle, cycle._id]);
	const period = getCyclePeriod(cycle);
	const dates = formatCycleDates(cycle);
	return (
		<CommandItem
			disabled={isDisabled}
			keywords={[cycle.name, dates]}
			onSelect={toggle}
			value={cycle._id}
		>
			<Check className={isSelected ? undefined : "opacity-0"} />
			<div className="min-w-0 flex-1">
				<p className="truncate font-medium">{cycle.name}</p>
				<p className="text-muted-foreground text-xs">{dates}</p>
			</div>
			{period === "past" ? null : <StatusBadge status={period} />}
		</CommandItem>
	);
}

/** Matches names and dates, rather than the ids that tell cycles apart. */
const filterByKeywords = (_id: string, search: string, keywords?: string[]) =>
	keywords?.join(" ").toLowerCase().includes(search.trim().toLowerCase())
		? 1
		: 0;

/** Picks the cycles to compare, and stays open until all are picked. */
export function CompareCycleSelector({
	cycles,
	onChange,
	selectedIds,
}: {
	cycles: CycleOption[];
	onChange: (ids: CycleId[]) => void;
	selectedIds: CycleId[];
}) {
	const [isOpen, setIsOpen] = useState(false);
	const isFull = selectedIds.length >= MAX_CYCLES;
	const toggle = useCallback(
		(id: CycleId) =>
			onChange(
				selectedIds.includes(id)
					? selectedIds.filter((selectedId) => selectedId !== id)
					: [...selectedIds, id]
			),
		[onChange, selectedIds]
	);
	const count = selectedIds.length;
	return (
		<Popover onOpenChange={setIsOpen} open={isOpen}>
			<PopoverTrigger asChild>
				<Button
					aria-expanded={isOpen}
					aria-label="Cycles to compare"
					className="justify-between max-sm:w-full"
					role="combobox"
					variant="outline"
				>
					<span className="flex items-center gap-2">
						<CalendarDays className="text-muted-foreground" />
						{count === 0
							? "Choose cycles"
							: `${count} ${count === 1 ? "cycle" : "cycles"} selected`}
					</span>
					<ChevronsUpDown className="opacity-50" />
				</Button>
			</PopoverTrigger>
			<PopoverContent
				align="end"
				className="w-[min(24rem,calc(100vw-2rem))] p-0"
			>
				<Command filter={filterByKeywords}>
					<CommandInput placeholder="Search cycles..." />
					<CommandList>
						<CommandEmpty>No cycles found.</CommandEmpty>
						<CommandGroup>
							{cycles.map((cycle) => {
								const isSelected = selectedIds.includes(cycle._id);
								return (
									<CycleSelectionOption
										cycle={cycle}
										isDisabled={isFull && !isSelected}
										isSelected={isSelected}
										key={cycle._id}
										onToggle={toggle}
									/>
								);
							})}
						</CommandGroup>
					</CommandList>
					<p className="border-t px-3 py-2 text-muted-foreground text-xs">
						{isFull
							? `That's all ${MAX_CYCLES}. Remove one to pick another.`
							: `Choose up to ${MAX_CYCLES} cycles.`}
					</p>
				</Command>
			</PopoverContent>
		</Popover>
	);
}
