"use client";

import { format, parseISO } from "date-fns";
import { CalendarRange } from "lucide-react";
import {
	type ChangeEvent,
	type FormEvent,
	useCallback,
	useId,
	useMemo,
	useState,
} from "react";
import type { DateRange } from "react-day-picker";
import { FilterControl } from "@/components/select-filter";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
	Field,
	FieldDescription,
	FieldError,
	FieldGroup,
	FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ToolbarButton } from "@/components/ui/toolbar-button";
import { useIsMobile } from "@/hooks/use-mobile";
import {
	datePresetRange,
	datePresets,
	dateRangeError,
	dateRangeLabel,
	type FilterDateRange,
	isFilterDate,
} from "@/lib/date-range";

interface DateRangePickerProps {
	onApply: (range: FilterDateRange) => void;
	value: FilterDateRange;
}

export function DateRangePicker({ onApply, value }: DateRangePickerProps) {
	const [open, setOpen] = useState(false);
	const [draft, setDraft] = useState(value);
	const [selectedPreset, setSelectedPreset] = useState("");
	const id = useId();
	const isMobile = useIsMobile();
	const isActive = Boolean(value.from || value.through);
	const error = dateRangeError(draft);
	const from = isFilterDate(draft.from) ? parseISO(draft.from) : undefined;
	const to = isFilterDate(draft.through) ? parseISO(draft.through) : undefined;
	const [month, setMonth] = useState(from ?? to ?? new Date());
	const changeOpen = useCallback(
		(nextOpen: boolean) => {
			if (nextOpen) {
				setSelectedPreset("");
				setDraft(value);
				const firstDate = [value.from, value.through].find(isFilterDate);
				setMonth(firstDate ? parseISO(firstDate) : new Date());
			}
			setOpen(nextOpen);
		},
		[value]
	);
	const changeFrom = useCallback((event: ChangeEvent<HTMLInputElement>) => {
		setSelectedPreset("");
		const next = event.target.value;
		setDraft((current) => ({ ...current, from: next }));
		if (isFilterDate(next)) {
			setMonth(parseISO(next));
		}
	}, []);
	const changeThrough = useCallback((event: ChangeEvent<HTMLInputElement>) => {
		setSelectedPreset("");
		const next = event.target.value;
		setDraft((current) => ({ ...current, through: next }));
		if (isFilterDate(next)) {
			setMonth(parseISO(next));
		}
	}, []);
	const selectRange = useCallback((range: DateRange | undefined) => {
		setSelectedPreset("");
		setDraft({
			from: range?.from ? format(range.from, "yyyy-MM-dd") : "",
			through: range?.to ? format(range.to, "yyyy-MM-dd") : "",
		});
	}, []);
	const selectPreset = useCallback(
		(presetValue: string) => {
			const requestedPreset = presetValue || selectedPreset;
			const preset = datePresets.find(
				(option) => option.value === requestedPreset
			);
			if (!preset) {
				return;
			}
			const range = datePresetRange(preset.value);
			setDraft(range);
			setMonth(parseISO(range.from));
			setSelectedPreset(preset.value);
		},
		[selectedPreset]
	);
	const apply = useCallback(
		(event: FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			if (!dateRangeError(draft)) {
				onApply(draft);
				setOpen(false);
			}
		},
		[draft, onApply]
	);
	const clear = useCallback(() => {
		onApply({ from: "", through: "" });
		setOpen(false);
	}, [onApply]);

	return (
		<Popover onOpenChange={changeOpen} open={open}>
			<PopoverTrigger asChild>
				<ToolbarButton
					active={isActive}
					aria-label="Date range"
					className="max-w-full"
					type="button"
				>
					<CalendarRange data-icon="inline-start" />
					<span className="truncate">
						{isActive ? dateRangeLabel(value) : "Date"}
					</span>
				</ToolbarButton>
			</PopoverTrigger>
			<PopoverContent
				align="start"
				aria-label="Date range"
				className="max-h-[var(--radix-popover-content-available-height)] w-auto max-w-[calc(100vw-2rem)] overflow-auto"
				collisionPadding={16}
			>
				<form className="flex flex-col gap-3" onSubmit={apply}>
					<div className="flex flex-col gap-2">
						<ToggleGroup
							aria-describedby={`${id}-preset-help`}
							aria-label="Date presets"
							className="grid w-full grid-cols-2 gap-2 sm:grid-cols-3"
							onValueChange={selectPreset}
							size="sm"
							spacing={2}
							type="single"
							value={selectedPreset}
							variant="outline"
						>
							{datePresets.map((preset) => (
								<ToggleGroupItem
									key={preset.value}
									type="button"
									value={preset.value}
								>
									{preset.label}
								</ToggleGroupItem>
							))}
						</ToggleGroup>
						<FieldDescription id={`${id}-preset-help`}>
							Weeks start Monday. “To date” ends today. All ranges include both
							dates.
						</FieldDescription>
					</div>
					<FieldGroup className="grid grid-cols-2 gap-3">
						<Field data-invalid={Boolean(error)}>
							<FieldLabel htmlFor={`${id}-from`}>From</FieldLabel>
							<Input
								aria-describedby={`${id}-help${error ? ` ${id}-error` : ""}`}
								aria-invalid={Boolean(error)}
								autoComplete="off"
								id={`${id}-from`}
								onChange={changeFrom}
								placeholder="YYYY-MM-DD"
								value={draft.from}
							/>
						</Field>
						<Field data-invalid={Boolean(error)}>
							<FieldLabel htmlFor={`${id}-through`}>Through</FieldLabel>
							<Input
								aria-describedby={`${id}-help${error ? ` ${id}-error` : ""}`}
								aria-invalid={Boolean(error)}
								autoComplete="off"
								id={`${id}-through`}
								onChange={changeThrough}
								placeholder="YYYY-MM-DD"
								value={draft.through}
							/>
						</Field>
					</FieldGroup>
					<FieldDescription id={`${id}-help`}>
						Both dates included. Leave either blank for no limit.
					</FieldDescription>
					{error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
					<Calendar
						mode="range"
						month={month}
						numberOfMonths={isMobile ? 1 : 2}
						onMonthChange={setMonth}
						onSelect={selectRange}
						selected={{ from, to }}
					/>
					<div className="flex justify-between gap-2">
						<Button onClick={clear} type="button" variant="ghost">
							Clear
						</Button>
						<Button disabled={Boolean(error)} type="submit">
							Apply
						</Button>
					</div>
				</form>
			</PopoverContent>
		</Popover>
	);
}

/** The picker as a toolbar filter, which can be removed while it is used. */
export function DateFilter({
	onChange,
	value: { from, through },
}: {
	onChange: (range: FilterDateRange) => void;
	value: FilterDateRange;
}) {
	const range = useMemo(() => ({ from, through }), [from, through]);
	const remove = useCallback(
		() => onChange({ from: "", through: "" }),
		[onChange]
	);
	return (
		<FilterControl
			isActive={Boolean(from || through)}
			onRemove={remove}
			removeLabel="Remove date filter"
		>
			<DateRangePicker onApply={onChange} value={range} />
		</FilterControl>
	);
}
