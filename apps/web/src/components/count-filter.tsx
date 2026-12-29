"use client";

import { Fragment, useCallback } from "react";
import { FilterDivider } from "@/components/filter-divider";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

/** Picks one group of rows, showing how many each group holds. */
export function CountFilter<TValue extends string>({
	clearedValue,
	label,
	onValueChange,
	options,
	value,
}: {
	/** What pressing the picked option goes back to; without it, it stays. */
	clearedValue?: TValue;
	label: string;
	onValueChange: (value: TValue) => void;
	options: { count: number; label: string; value: TValue }[];
	value: TValue;
}) {
	const change = useCallback(
		(next: string) => {
			// Pressing the picked option reports an empty value.
			const picked =
				options.find((option) => option.value === next)?.value ?? clearedValue;
			if (picked !== undefined) {
				onValueChange(picked);
			}
		},
		[clearedValue, onValueChange, options]
	);
	return (
		<ToggleGroup
			aria-label={label}
			onValueChange={change}
			spacing={1}
			type="single"
			value={value}
		>
			{options.map((option) => (
				<Fragment key={option.value}>
					<ToggleGroupItem
						className="font-normal text-muted-foreground"
						value={option.value}
					>
						{option.label}{" "}
						<span className="tabular-nums opacity-60">{option.count}</span>
					</ToggleGroupItem>
					{/* "All" lifts the filter; the rest are what it can narrow to. */}
					{option.value === "all" ? <FilterDivider /> : null}
				</Fragment>
			))}
		</ToggleGroup>
	);
}
