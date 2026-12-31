"use client";

import { type ComponentProps, useCallback } from "react";
import {
	matchesQuery,
	Picker,
	PickerMessage,
	PickerOption,
	usePicker,
} from "@/components/picker";
import { CommandGroup } from "@/components/ui/command";
import { getCurrencySymbol, SUPPORTED_CURRENCIES } from "@/lib/currencies";

/** Picks one of the supported currencies, by name or code. */
export function CurrencyPicker({
	onChange,
	placeholder,
	value,
	...props
}: Pick<
	ComponentProps<typeof Picker>,
	"align" | "className" | "describedBy" | "id" | "labelledBy" | "triggerRef"
> & {
	onChange: (currency: string) => void;
	placeholder?: string;
	value: string;
}) {
	const picker = usePicker();
	const { changeOpen, query } = picker;
	const matches = SUPPORTED_CURRENCIES.filter((item) =>
		matchesQuery(`${item.label} ${item.value}`, query)
	);
	const choose = useCallback(
		(currency: string) => {
			changeOpen(false);
			onChange(currency);
		},
		[changeOpen, onChange]
	);

	return (
		<Picker
			{...props}
			contentClassName="w-72 max-w-(--radix-popover-content-available-width)"
			isLoading={false}
			picker={picker}
			searchPlaceholder="Search currencies..."
			selectedValue={value}
			trigger={
				!value && placeholder ? (
					<span className="truncate text-muted-foreground">{placeholder}</span>
				) : (
					<>
						<span aria-hidden="true" className="text-muted-foreground">
							{getCurrencySymbol(value)}
						</span>
						<span className="truncate">
							{SUPPORTED_CURRENCIES.find((item) => item.value === value)
								?.label ?? value}
						</span>
					</>
				)
			}
		>
			{matches.length === 0 ? (
				<PickerMessage>No currencies found.</PickerMessage>
			) : (
				<CommandGroup>
					{matches.map((item) => (
						<PickerOption
							isSelected={item.value === value}
							key={item.value}
							onChoose={choose}
							value={item.value}
						>
							<span
								aria-hidden="true"
								className="w-7 shrink-0 text-center text-muted-foreground"
							>
								{item.symbol}
							</span>
							<span className="truncate">{item.label}</span>{" "}
							<span className="ml-auto text-muted-foreground text-xs">
								{item.value}
							</span>
						</PickerOption>
					))}
				</CommandGroup>
			)}
		</Picker>
	);
}
