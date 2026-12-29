"use client";

import {
	type ChangeEvent,
	type InputHTMLAttributes,
	type Ref,
	useCallback,
	useEffect,
	useState,
} from "react";
import { Input } from "@/components/ui/input";
import { getCurrencySymbol } from "@/lib/currencies";
import { cn } from "@/lib/utils";

const DECIMAL_INPUT_REGEX = /^\d*\.?\d{0,2}$/;

/** What was typed so far, such as "12.", as the amount it stands for. */
const parseAmount = (text: string) => {
	const amount = Number.parseFloat(text);
	return Number.isNaN(amount) ? undefined : amount;
};

interface CurrencyInputProps
	extends Omit<InputHTMLAttributes<HTMLInputElement>, "onChange"> {
	currency?: string;
	onChange?: (value: number | undefined) => void;
	ref?: Ref<HTMLInputElement>;
	value?: number;
}

export function CurrencyInput({
	currency = "USD",
	value,
	onChange,
	className,
	ref,
	...props
}: CurrencyInputProps) {
	const symbol = getCurrencySymbol(currency);
	const [displayValue, setDisplayValue] = useState(value?.toString() || "");

	useEffect(() => {
		// Typing "12." or "12.50" is not another amount, so the text stays.
		setDisplayValue((text) =>
			parseAmount(text) === value ? text : (value?.toString() ?? "")
		);
	}, [value]);

	const handleChange = useCallback(
		(e: ChangeEvent<HTMLInputElement>) => {
			const inputValue = e.target.value;

			if (inputValue === "") {
				setDisplayValue("");
				onChange?.(undefined);
				return;
			}

			if (DECIMAL_INPUT_REGEX.test(inputValue)) {
				setDisplayValue(inputValue);
				onChange?.(parseAmount(inputValue));
			}
		},
		[onChange]
	);

	return (
		<div className="relative">
			<span
				aria-hidden="true"
				className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted-foreground text-sm"
			>
				{symbol}
			</span>
			<Input
				className={cn(
					symbol.length > 1 ? "pl-11" : "pl-7",
					"tabular-nums",
					className
				)}
				inputMode="decimal"
				onChange={handleChange}
				ref={ref}
				type="text"
				value={displayValue}
				{...props}
			/>
		</div>
	);
}
