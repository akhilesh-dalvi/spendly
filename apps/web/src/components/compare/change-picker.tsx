import { useCallback, useMemo } from "react";
import {
	type ComparedCycle,
	type Comparison,
	isCounted,
} from "@/components/compare/comparison";
import type { ChangePair } from "@/components/compare/selection";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";

function CycleSelect({
	cycles,
	excludedId,
	label,
	onChange,
	value,
}: {
	cycles: ComparedCycle[];
	/** The one that leaves nothing to pick on the other side. */
	excludedId: string | undefined;
	label: string;
	onChange: (id: string) => void;
	value: string;
}) {
	return (
		<Select onValueChange={onChange} value={value}>
			<SelectTrigger
				aria-label={label}
				className="min-w-0 text-foreground max-sm:flex-1 sm:max-w-48"
				size="sm"
			>
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				<SelectGroup>
					{cycles.map((cycle) => (
						<SelectItem
							disabled={!isCounted(cycle) || cycle.id === excludedId}
							key={cycle.id}
							value={cycle.id}
						>
							{cycle.name}
						</SelectItem>
					))}
				</SelectGroup>
			</SelectContent>
		</Select>
	);
}

/**
 * Picks the two cycles the change is between, always from an older one to a
 * newer one: choosing past the other side moves that along.
 */
export function ChangePicker({
	comparison: { cycles, from, to },
	onChange,
}: {
	comparison: Comparison;
	onChange: (pair: ChangePair) => void;
}) {
	const fromId = from?.id;
	const toId = to?.id;
	const counted = useMemo(
		() => cycles.filter(isCounted).map(({ id }) => id as string),
		[cycles]
	);
	const changeFrom = useCallback(
		(id: string) => {
			const index = counted.indexOf(id);
			const next = Math.max(counted.indexOf(toId ?? ""), index + 1);
			onChange({ from: id, to: counted[next] });
		},
		[counted, onChange, toId]
	);
	const changeTo = useCallback(
		(id: string) => {
			const index = counted.indexOf(id);
			const next = Math.min(counted.indexOf(fromId ?? ""), index - 1);
			onChange({ from: counted[next], to: id });
		},
		[counted, fromId, onChange]
	);
	// With two cycles there is only one change to show.
	if (!(fromId && toId) || counted.length < 3) {
		return null;
	}
	return (
		<fieldset className="flex flex-wrap items-center gap-2 text-muted-foreground text-sm max-sm:w-full">
			<legend className="sr-only">Cycles to show the change between</legend>
			<span className="max-sm:w-full">Change from</span>
			<CycleSelect
				cycles={cycles}
				excludedId={counted.at(-1)}
				label="Change from"
				onChange={changeFrom}
				value={fromId}
			/>
			<span>to</span>
			<CycleSelect
				cycles={cycles}
				excludedId={counted[0]}
				label="Change to"
				onChange={changeTo}
				value={toId}
			/>
		</fieldset>
	);
}
