"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Doc, Id } from "@spendly/backend/convex/_generated/dataModel";
import { useForm, useStore } from "@tanstack/react-form";
import { useMutation, useQueries, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { differenceInCalendarDays, format, parseISO } from "date-fns";
import { Loader2, Plus, Save } from "lucide-react";
import {
	type ChangeEvent,
	type FormEvent,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import type { DateRange } from "react-day-picker";
import { toast } from "sonner";
import { z } from "zod";
import { CopyCategories, useCategoryCopy } from "@/components/copy-categories";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DatePickerWithRange } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCurrency } from "@/hooks/use-currency";
import {
	countDays,
	findOverlap,
	formatCycleDates,
	getLastDay,
	suggestCycleDates,
} from "@/lib/cycle-dates";
import { exclusiveEndDate } from "@/lib/date-range";
import { reportError } from "@/lib/report-error";

const cycleSchema = z.object({
	/** The last day, as picked; it is saved as the day after. */
	endDate: z.string(),
	name: z.string().min(1, "Name is required"),
	startDate: z.string(),
});
type CycleFormValues = z.infer<typeof cycleSchema>;

interface CycleFormProps {
	cycleId?: Id<"expense_cycles">;
	/** Suggests dates around this day, rather than around today. */
	day?: string;
	defaultValues?: Partial<{
		name: string;
		startDate: string;
		/** As stored: the day after the last one. */
		endDate: string;
	}>;
	onSuccess?: (cycleId: string) => void;
}

function CycleNameInput({
	name,
	onBlur,
	onValueChange,
	value,
}: {
	name: string;
	onBlur: () => void;
	onValueChange: (value: string) => void;
	value: string;
}) {
	const handleChange = useCallback(
		(event: ChangeEvent<HTMLInputElement>) => onValueChange(event.target.value),
		[onValueChange]
	);
	return (
		<Input
			id={name}
			onBlur={onBlur}
			onChange={handleChange}
			placeholder="e.g. February 2026"
			value={value}
		/>
	);
}

const SAVE_ERROR_MESSAGES = {
	CYCLE_OVERLAP: "These dates overlap another cycle. Choose other dates.",
	INVALID_DATE_RANGE: "The end date must not be before the start date.",
} as const;

function getSaveErrorMessage(error: unknown) {
	const text = String(error);
	const known = Object.entries(SAVE_ERROR_MESSAGES).find(([code]) =>
		text.includes(code)
	);
	return known?.[1] ?? "Couldn't save the cycle. Try again.";
}

/** The picked dates, or until then the saved or suggested ones. */
function useCycleDates(
	cycles: Doc<"expense_cycles">[] | undefined,
	cycleId: Id<"expense_cycles"> | undefined,
	{ endDate, startDate }: CycleFormProps["defaultValues"] = {},
	day?: string
) {
	const [picked, setPicked] = useState<{ range: DateRange | undefined }>();
	const pickRange = useCallback(
		(range: DateRange | undefined) => setPicked({ range }),
		[]
	);
	const defaultRange = useMemo(() => {
		const suggested = suggestCycleDates(
			cycles ?? [],
			day ? parseISO(day) : undefined
		);
		return {
			from: startDate ? parseISO(startDate) : suggested.from,
			to: endDate ? getLastDay(endDate) : suggested.to,
		};
	}, [cycles, day, endDate, startDate]);
	const dateRange = picked ? picked.range : defaultRange;
	const from = dateRange?.from;
	const to = dateRange?.to;
	const dates = useMemo(
		() =>
			from && to
				? {
						endDate: exclusiveEndDate(format(to, "yyyy-MM-dd")),
						startDate: format(from, "yyyy-MM-dd"),
					}
				: undefined,
		[from, to]
	);
	const overlap = dates
		? findOverlap(
				(cycles ?? []).filter((cycle) => cycle._id !== cycleId),
				dates
			)
		: undefined;
	const hasNewDates =
		dates !== undefined &&
		overlap === undefined &&
		(dates.startDate !== startDate || dates.endDate !== endDate);
	const queries = useMemo(
		() =>
			Object.fromEntries(
				hasNewDates
					? [
							[
								"impact",
								{
									args: cycleId ? { ...dates, id: cycleId } : dates,
									query: api.cycles.previewDates,
								},
							],
						]
					: []
			),
		[cycleId, dates, hasNewDates]
	);
	// Unlike `useQuery`, a failed check does not take the whole form down. The
	// dates can still be saved then, and expenses stay in the cycle they are in.
	const { impact }: { impact?: DatesImpact | Error } = useQueries(queries);
	return {
		dateRange,
		defaultRange,
		/** Which expenses these dates would add or move out. */
		impact: impact instanceof Error ? undefined : impact,
		isCheckingImpact: hasNewDates && impact === undefined,
		overlap,
		pickRange,
	};
}

type DatesImpact = FunctionReturnType<typeof api.cycles.previewDates>;

const countExpenses = (count: number) =>
	`${count} ${count === 1 ? "expense" : "expenses"}`;

function JoiningExpenses({
	formatMoney,
	joining,
}: {
	formatMoney: (amount: number) => string;
	joining: DatesImpact["joining"] | undefined;
}) {
	return joining && joining.count > 0 ? (
		<p className="text-muted-foreground text-sm">
			{countExpenses(joining.count)} ({formatMoney(joining.amount)}) without a
			cycle {joining.count === 1 ? "falls" : "fall"} in these dates and will be
			added.
		</p>
	) : null;
}

function describeLeaving({ count, losingCategory }: DatesImpact["leaving"]) {
	const subject = count === 1 ? "It" : "They";
	if (losingCategory === 0) {
		return `${subject} will leave this cycle.`;
	}
	return losingCategory === count
		? `${subject} will leave this cycle and become Uncategorized.`
		: `${subject} will leave this cycle, and ${losingCategory} of them will become Uncategorized.`;
}

/** Asks first, as an expense cannot keep a category of a cycle it leaves. */
function MoveOutDialog({
	formatMoney,
	leaving,
	onConfirm,
	onOpenChange,
	open,
}: {
	formatMoney: (amount: number) => string;
	leaving: DatesImpact["leaving"];
	onConfirm: () => void;
	onOpenChange: (open: boolean) => void;
	open: boolean;
}) {
	return (
		<AlertDialog onOpenChange={onOpenChange} open={open}>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>
						{countExpenses(leaving.count)} ({formatMoney(leaving.amount)}){" "}
						{leaving.count === 1 ? "is" : "are"} outside the new dates
					</AlertDialogTitle>
					<AlertDialogDescription>
						{describeLeaving(leaving)} Amounts, dates and accounts stay the
						same.
					</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel>Cancel</AlertDialogCancel>
					<AlertDialogAction onClick={onConfirm}>
						Save and move out
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}

function OverlapError({ cycle }: { cycle: Doc<"expense_cycles"> | undefined }) {
	return cycle ? (
		<p className="text-destructive text-sm" role="alert">
			These dates overlap {cycle.name} ({formatCycleDates(cycle)}). Choose other
			dates.
		</p>
	) : null;
}

export function CycleForm({
	onSuccess,
	cycleId,
	day,
	defaultValues,
}: CycleFormProps) {
	const createCycle = useMutation(api.cycles.create);
	const updateCycle = useMutation(api.cycles.update);
	const allCycles = useQuery(api.cycles.list);
	const { format: formatMoney } = useCurrency();
	const isEditing = Boolean(cycleId);
	const {
		dateRange,
		defaultRange,
		impact,
		isCheckingImpact,
		overlap,
		pickRange,
	} = useCycleDates(allCycles, cycleId, defaultValues, day);
	const copy = useCategoryCopy(
		isEditing ? undefined : allCycles,
		dateRange?.from && format(dateRange.from, "yyyy-MM-dd")
	);
	const [isAsking, setIsAsking] = useState(false);
	const mayMoveOut = useRef<boolean>(false);
	const [isSaved, setIsSaved] = useState(false);
	/** Dates suggest a name only until someone types their own. */
	const isNamed = useRef(isEditing);

	const form = useForm({
		defaultValues: {
			endDate: format(defaultRange.to, "yyyy-MM-dd"),
			name: defaultValues?.name ?? format(defaultRange.from, "MMMM yyyy"),
			startDate: format(defaultRange.from, "yyyy-MM-dd"),
		},
		onSubmit: async ({ value }) => {
			if (impact?.leaving.count && !mayMoveOut.current) {
				setIsAsking(true);
				return;
			}
			// Saving changes the list, which must not suggest other dates meanwhile.
			pickRange(dateRange);
			try {
				if (isEditing && cycleId) {
					await handleUpdateCycle(value, cycleId);
					return;
				}
				await handleCreateCycle(value);
			} catch (error) {
				reportError(error, {
					feature: "cycles",
					operation: isEditing ? "update" : "create",
				});
				toast.error(getSaveErrorMessage(error));
			} finally {
				mayMoveOut.current = false;
			}
		},
		validators: {
			onChange: ({ value }) => {
				const result = cycleSchema.partial().safeParse(value);
				if (!result.success) {
					return result.error.flatten().fieldErrors;
				}
			},
		},
	});

	const isSubmitting = useStore(form.store, (state) => state.isSubmitting);
	const handleUpdateCycle = async (
		value: CycleFormValues,
		currentCycleId: Id<"expense_cycles">
	) => {
		await updateCycle({
			endDate: exclusiveEndDate(value.endDate),
			id: currentCycleId,
			name: value.name,
			startDate: value.startDate,
			...(mayMoveOut.current ? { moveOutExpenses: true } : {}),
		});
		setIsSaved(true);
		toast.success("Cycle updated successfully");
		onSuccess?.(currentCycleId);
	};

	const handleCreateCycle = async (value: CycleFormValues) => {
		if (copy.isLoading) {
			return;
		}
		const result = await createCycle({
			...copy.args,
			endDate: exclusiveEndDate(value.endDate),
			name: value.name,
			startDate: value.startDate,
		});
		setIsSaved(true);
		toast.success("Cycle created successfully");
		if (result?._id) {
			onSuccess?.(result._id);
		}
	};

	useEffect(() => {
		if (dateRange?.from) {
			form.setFieldValue("startDate", format(dateRange.from, "yyyy-MM-dd"));
			if (!isNamed.current) {
				form.setFieldValue("name", format(dateRange.from, "MMMM yyyy"));
			}
		}
		if (dateRange?.to) {
			form.setFieldValue("endDate", format(dateRange.to, "yyyy-MM-dd"));
		}
	}, [dateRange, form]);
	const changeName = useCallback(
		(name: string) => {
			// Clearing it asks for a suggestion again.
			isNamed.current = name !== "";
			form.setFieldValue("name", name);
		},
		[form]
	);

	const handleSubmit = useCallback(
		(event: FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			event.stopPropagation();
			// Resubmission in TanStack Form may revalidate even while a save is pending.
			if (!form.state.isSubmitting) {
				form.handleSubmit();
			}
		},
		[form]
	);
	const moveOutAndSave = useCallback(() => {
		mayMoveOut.current = true;
		form.handleSubmit();
	}, [form]);
	return (
		<form onSubmit={handleSubmit}>
			<div className="space-y-6">
				<form.Field name="name">
					{(field) => (
						<div className="space-y-2">
							<Label htmlFor={field.name}>Cycle name</Label>
							<CycleNameInput
								name={field.name}
								onBlur={field.handleBlur}
								onValueChange={changeName}
								value={field.state.value}
							/>
							{field.state.meta.isTouched &&
								field.state.meta.errors.length > 0 && (
									<p className="text-destructive text-xs italic">
										{field.state.meta.errors.join(", ")}
									</p>
								)}
						</div>
					)}
				</form.Field>

				<div className="space-y-2">
					<div className="flex items-center justify-between text-sm leading-none">
						<p className="select-none font-medium">Date range</p>
						{dateRange?.from && dateRange.to ? (
							<p className="text-muted-foreground">
								{countDays(
									differenceInCalendarDays(dateRange.to, dateRange.from) + 1
								)}
							</p>
						) : null}
					</div>
					<DatePickerWithRange date={dateRange} onDateChange={pickRange} />
					{/* The new cycle joins the list before the form closes. */}
					{isSubmitting || isSaved ? null : (
						<>
							<OverlapError cycle={overlap} />
							<JoiningExpenses
								formatMoney={formatMoney}
								joining={impact?.joining}
							/>
						</>
					)}
				</div>

				{isEditing ? null : <CopyCategories copy={copy} cycles={allCycles} />}

				<Button
					className="w-full"
					disabled={
						isSubmitting ||
						copy.isLoading ||
						Boolean(overlap) ||
						(isEditing && isCheckingImpact)
					}
					size="lg"
					type="submit"
				>
					{isSubmitting ? (
						<>
							<Loader2 className="mr-2 h-4 w-4 animate-spin" />
							{isEditing ? "Saving..." : "Creating..."}
						</>
					) : (
						<>
							{isEditing ? (
								<Save className="mr-2 h-4 w-4" />
							) : (
								<Plus className="mr-2 h-4 w-4" />
							)}
							{isEditing ? "Save Changes" : "Create Cycle"}
						</>
					)}
				</Button>
			</div>
			{impact ? (
				<MoveOutDialog
					formatMoney={formatMoney}
					leaving={impact.leaving}
					onConfirm={moveOutAndSave}
					onOpenChange={setIsAsking}
					open={isAsking}
				/>
			) : null}
		</form>
	);
}
