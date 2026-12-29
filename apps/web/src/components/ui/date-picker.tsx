"use client";

import { format } from "date-fns";
import { Calendar as CalendarIcon } from "lucide-react";
import type { DateRange } from "react-day-picker";

import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";

interface DatePickerProps
	extends Pick<
		React.ComponentProps<"button">,
		"aria-describedby" | "aria-invalid" | "id"
	> {
	captionLayout?: React.ComponentProps<typeof Calendar>["captionLayout"];
	className?: string;
	date?: Date;
	/** The month to open on while no date is picked. */
	defaultMonth?: Date;
	disabled?: boolean;
	label?: string;
	maxDate?: Date;
	onDateChange: (date: Date | undefined) => void;
	placeholder?: string;
}

export function DatePicker({
	date,
	onDateChange,
	placeholder = "Pick a date",
	className,
	defaultMonth,
	disabled,
	captionLayout,
	label,
	maxDate,
	...triggerProps
}: DatePickerProps) {
	const displayDate = date ? format(date, "PPP") : placeholder;
	return (
		<Popover>
			<PopoverTrigger asChild>
				<Button
					{...triggerProps}
					aria-label={label ? `${label}: ${displayDate}` : undefined}
					className={cn(
						"w-full justify-start text-left font-normal",
						className
					)}
					data-empty={!date}
					disabled={disabled}
					type="button"
					variant="outline"
				>
					<CalendarIcon className="mr-2 h-4 w-4" />
					{displayDate}
				</Button>
			</PopoverTrigger>
			<PopoverContent align="start" className="w-auto p-0">
				<Calendar
					captionLayout={captionLayout}
					defaultMonth={date ?? defaultMonth}
					disabled={maxDate ? { after: maxDate } : undefined}
					endMonth={maxDate}
					initialFocus
					mode="single"
					onSelect={onDateChange}
					selected={date}
				/>
			</PopoverContent>
		</Popover>
	);
}

export function DatePickerWithRange({
	className,
	date,
	onDateChange,
	placeholder = "Pick a date",
	disabled,
	captionLayout,
	numberOfMonths = 2,
}: {
	className?: string;
	date: DateRange | undefined;
	onDateChange: (date: DateRange | undefined) => void;
	placeholder?: string;
	disabled?: boolean;
	captionLayout?: React.ComponentProps<typeof Calendar>["captionLayout"];
	numberOfMonths?: number;
}) {
	return (
		<div className={cn("grid gap-2", className)}>
			<Popover>
				<PopoverTrigger asChild>
					<Button
						className={cn(
							"w-full justify-start text-left font-normal",
							className
						)}
						data-empty={!date?.from}
						disabled={disabled}
						id="date"
						type="button"
						variant={"outline"}
					>
						<CalendarIcon className="mr-2 h-4 w-4" />
						{!date?.from && <span>{placeholder}</span>}
						{date?.from && !date.to && format(date.from, "LLL dd, y")}
						{date?.from !== undefined && date.to !== undefined && (
							<>
								{format(date.from, "LLL dd, y")} -{" "}
								{format(date.to, "LLL dd, y")}
							</>
						)}
					</Button>
				</PopoverTrigger>
				<PopoverContent
					align="start"
					className="w-auto max-w-[calc(100vw-2rem)] overflow-x-auto p-0"
				>
					<Calendar
						captionLayout={captionLayout}
						defaultMonth={date?.from}
						mode="range"
						numberOfMonths={numberOfMonths}
						onSelect={onDateChange}
						selected={date}
					/>
				</PopoverContent>
			</Popover>
		</div>
	);
}
