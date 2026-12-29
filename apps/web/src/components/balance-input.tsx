import type { ComponentProps, FocusEvent } from "react";
import { Input } from "@/components/ui/input";
import { getCurrencySymbol } from "@/lib/currencies";

// What is filled in is there to be replaced, not added to.
const selectAll = (event: FocusEvent<HTMLInputElement>) =>
	event.target.select();

/** An amount that can be below zero, with its currency in front. */
export function BalanceInput({
	currency,
	...props
}: Omit<ComponentProps<typeof Input>, "className" | "type"> & {
	currency: string;
}) {
	const symbol = getCurrencySymbol(currency);
	return (
		<div className="relative">
			<span
				aria-hidden="true"
				className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted-foreground text-sm"
			>
				{symbol}
			</span>
			<Input
				className={
					symbol.length > 1 ? "pl-11 tabular-nums" : "pl-7 tabular-nums"
				}
				inputMode="decimal"
				onFocus={selectAll}
				placeholder="0.00"
				step="0.01"
				type="number"
				{...props}
			/>
		</div>
	);
}
