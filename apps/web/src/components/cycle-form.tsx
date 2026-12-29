"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Doc, Id } from "@spendly/backend/convex/_generated/dataModel";
import { useForm, useStore } from "@tanstack/react-form";
import { useMutation, useQueries, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { format, parseISO } from "date-fns";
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
import { Checkbox } from "@/components/ui/checkbox";
import { CurrencyInput } from "@/components/ui/currency-input";
import { DatePickerWithRange } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { useCurrency } from "@/hooks/use-currency";
import {
	findOverlap,
	formatCycleDates,
	getLastDay,
	suggestCycleDates,
} from "@/lib/cycle-dates";
import { exclusiveEndDate } from "@/lib/date-range";
import { reportError } from "@/lib/report-error";

const cycleSchema = z.object({
	categoryPlannedOverrides: z
		.array(
			z.object({
				id: z.string(),
				plannedAmount: z.number().optional(),
			})
		)
		.optional(),
	copyCategoryIds: z.array(z.string()).optional(),
	copyFromCycleId: z.string().optional(),
	/** The last day, as picked; it is saved as the day after. */
	endDate: z.string(),
	includePlannedAmounts: z.boolean().optional(),
	name: z.string().min(1, "Name is required"),
	startDate: z.string(),
});
type CycleFormValues = z.infer<typeof cycleSchema>;

interface CycleFormProps {
	className?: string;
	cycleId?: Id<"expense_cycles">;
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

function IncludePlannedCheckbox({
	checked,
	onValueChange,
}: {
	checked: boolean;
	onValueChange: (checked: boolean) => void;
}) {
	const handleChange = useCallback(
		(nextChecked: boolean | "indeterminate") =>
			onValueChange(Boolean(nextChecked)),
		[onValueChange]
	);
	return (
		<Checkbox
			checked={checked}
			id="include-planned"
			onCheckedChange={handleChange}
		/>
	);
}

function CopySourceNotice({
	loading,
	total,
}: {
	loading: boolean;
	total: number | undefined;
}) {
	if (loading) {
		return (
			<p aria-live="polite" className="text-muted-foreground text-sm">
				Loading source categories…
			</p>
		);
	}
	if (total === 0) {
		return (
			<p className="text-muted-foreground text-xs">
				This cycle has no categories to copy.
			</p>
		);
	}
	return null;
}

function CopySelectionSummary({
	selected,
	total,
}: {
	selected: number;
	total: number;
}) {
	return (
		<p aria-live="polite" className="text-muted-foreground text-sm">
			{selected} of {total} selected
			{selected === 0 && " — No categories will be copied."}
		</p>
	);
}

type SourceCategory = FunctionReturnType<typeof api.categories.list>[number];

function SourceCategoryRow({
	category,
	currency,
	onPlannedAmountChange,
	onSelectedChange,
	plannedAmount,
	selected,
}: {
	category: SourceCategory;
	currency: string;
	onPlannedAmountChange: (
		id: Id<"categories">,
		value: number | undefined
	) => void;
	onSelectedChange: (id: Id<"categories">, selected: boolean) => void;
	plannedAmount: number | undefined;
	selected: boolean;
}) {
	const categoryId = category._id;
	const handleSelectedChange = useCallback(
		(checked: boolean | "indeterminate") =>
			onSelectedChange(categoryId, Boolean(checked)),
		[categoryId, onSelectedChange]
	);
	const handlePlannedAmountChange = useCallback(
		(value: number | undefined) => onPlannedAmountChange(categoryId, value),
		[categoryId, onPlannedAmountChange]
	);
	return (
		<div className="flex flex-col gap-3 rounded-md border bg-background/40 p-3 sm:flex-row sm:items-center sm:justify-between">
			<div className="flex items-start gap-3">
				<Checkbox
					checked={selected}
					id={`category-${categoryId}`}
					onCheckedChange={handleSelectedChange}
				/>
				<div className="space-y-1">
					<Label htmlFor={`category-${categoryId}`}>{category.name}</Label>
					{Boolean(category.typeName) && (
						<p className="text-muted-foreground text-xs">{category.typeName}</p>
					)}
				</div>
			</div>
			<div className="w-full sm:w-48">
				<CurrencyInput
					aria-label={`Planned amount for ${category.name} (${currency})`}
					currency={currency}
					disabled={!selected}
					onChange={handlePlannedAmountChange}
					placeholder="Planned amount"
					value={plannedAmount}
				/>
			</div>
		</div>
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
	{ endDate, startDate }: CycleFormProps["defaultValues"] = {}
) {
	const [picked, setPicked] = useState<{ range: DateRange | undefined }>();
	const pickRange = useCallback(
		(range: DateRange | undefined) => setPicked({ range }),
		[]
	);
	const defaultRange = useMemo(() => {
		const suggested = suggestCycleDates(cycles ?? []);
		return {
			from: startDate ? parseISO(startDate) : suggested.from,
			to: endDate ? getLastDay(endDate) : suggested.to,
		};
	}, [cycles, endDate, startDate]);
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
	className,
	cycleId,
	defaultValues,
}: CycleFormProps) {
	const createCycle = useMutation(api.cycles.create);
	const updateCycle = useMutation(api.cycles.update);
	const allCycles = useQuery(api.cycles.list);
	const { currency, format: formatMoney } = useCurrency();
	const isEditing = Boolean(cycleId);
	const [copyFromCycleId, setCopyFromCycleId] = useState<
		Id<"expense_cycles"> | ""
	>("");
	const initializedCopySource = useRef<Id<"expense_cycles"> | null>(null);
	const previousIncludePlanned = useRef(true);
	const [selectedCategoryIds, setSelectedCategoryIds] = useState<
		Id<"categories">[]
	>([]);
	const [plannedAmounts, setPlannedAmounts] = useState<
		Record<string, number | undefined>
	>({});

	const {
		dateRange,
		defaultRange,
		impact,
		isCheckingImpact,
		overlap,
		pickRange,
	} = useCycleDates(allCycles, cycleId, defaultValues);
	const [isAsking, setIsAsking] = useState(false);
	const mayMoveOut = useRef<boolean>(false);
	const [isSaved, setIsSaved] = useState(false);

	const form = useForm({
		defaultValues: {
			categoryPlannedOverrides: [],
			copyCategoryIds: [],
			copyFromCycleId: "",
			endDate: format(defaultRange.to, "yyyy-MM-dd"),
			includePlannedAmounts: true,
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
		if (isCopyLoading) {
			return;
		}
		const copyCategoryIds = copyFromCycleId ? selectedCategoryIds : undefined;
		const categoryPlannedOverrides = copyCategoryIds?.map((id) => ({
			id,
			plannedAmount: plannedAmounts[id],
		}));
		const result = await createCycle({
			categoryPlannedOverrides: categoryPlannedOverrides?.length
				? categoryPlannedOverrides
				: undefined,
			copyCategoryIds,
			copyFromCycleId: copyFromCycleId || undefined,
			endDate: exclusiveEndDate(value.endDate),
			includePlannedAmounts: value.includePlannedAmounts,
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
			if (!isEditing) {
				form.setFieldValue("name", format(dateRange.from, "MMMM yyyy"));
			}
		}
		if (dateRange?.to) {
			form.setFieldValue("endDate", format(dateRange.to, "yyyy-MM-dd"));
		}
	}, [dateRange, form, isEditing]);

	useEffect(() => {
		form.setFieldValue("copyFromCycleId", copyFromCycleId);
	}, [copyFromCycleId, form]);

	const sourceCategories = useQuery(
		api.categories.list,
		copyFromCycleId
			? { cycleId: copyFromCycleId as Id<"expense_cycles"> }
			: "skip"
	);

	const isCopyLoading = Boolean(
		copyFromCycleId &&
			(sourceCategories === undefined ||
				initializedCopySource.current !== copyFromCycleId)
	);
	const includePlannedAmounts = useStore(
		form.store,
		(state) => state.values.includePlannedAmounts
	);
	useEffect(() => {
		if (!(copyFromCycleId && sourceCategories)) {
			return;
		}
		const isInitialSelection =
			initializedCopySource.current !== copyFromCycleId;
		const availableIds = new Set(
			sourceCategories.map((category) => category._id)
		);
		if (isInitialSelection) {
			initializedCopySource.current = copyFromCycleId;
			setSelectedCategoryIds([...availableIds]);
		} else {
			// Refreshes may remove unavailable choices, but never select new ones.
			setSelectedCategoryIds((previous) =>
				previous.filter((id) => availableIds.has(id))
			);
		}
		if (
			isInitialSelection ||
			previousIncludePlanned.current !== includePlannedAmounts
		) {
			const nextAmounts: Record<string, number | undefined> = {};
			for (const category of sourceCategories) {
				nextAmounts[category._id] = includePlannedAmounts
					? category.plannedAmount
					: undefined;
			}
			setPlannedAmounts(nextAmounts);
		} else {
			setPlannedAmounts((previous) => {
				const next = { ...previous };
				for (const category of sourceCategories) {
					if (!Object.hasOwn(next, category._id)) {
						next[category._id] = includePlannedAmounts
							? category.plannedAmount
							: undefined;
					}
				}
				return next;
			});
		}
		previousIncludePlanned.current = includePlannedAmounts;
	}, [copyFromCycleId, includePlannedAmounts, sourceCategories]);

	useEffect(() => {
		form.setFieldValue(
			"copyCategoryIds" as never,
			selectedCategoryIds as never
		);
		form.setFieldValue(
			"categoryPlannedOverrides" as never,
			selectedCategoryIds.map((id) => ({
				id,
				plannedAmount: plannedAmounts[id],
			})) as never
		);
	}, [form, plannedAmounts, selectedCategoryIds]);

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
	const handleCopySourceChange = useCallback((value: string) => {
		initializedCopySource.current = null;
		setSelectedCategoryIds([]);
		setPlannedAmounts({});
		setCopyFromCycleId(value === "none" ? "" : (value as Id<"expense_cycles">));
	}, []);
	const handleSelectAllChange = useCallback(
		(checked: boolean | "indeterminate") => {
			setSelectedCategoryIds(
				checked && sourceCategories
					? sourceCategories.map((category) => category._id)
					: []
			);
		},
		[sourceCategories]
	);
	const handleCategorySelectedChange = useCallback(
		(id: Id<"categories">, selected: boolean) => {
			setSelectedCategoryIds((previous) =>
				selected
					? [...previous, id]
					: previous.filter((categoryId) => categoryId !== id)
			);
		},
		[]
	);
	const handleCategoryPlannedAmountChange = useCallback(
		(id: Id<"categories">, value: number | undefined) => {
			setPlannedAmounts((previous) => ({ ...previous, [id]: value }));
		},
		[]
	);

	return (
		<form className={className} onSubmit={handleSubmit}>
			<div className="space-y-6">
				<form.Field name="name">
					{(field) => (
						<div className="space-y-2">
							<Label htmlFor={field.name}>Cycle name</Label>
							<CycleNameInput
								name={field.name}
								onBlur={field.handleBlur}
								onValueChange={field.handleChange}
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
					<p className="flex select-none items-center gap-2 font-medium text-sm leading-none">
						Date range
					</p>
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

				{!isEditing && allCycles && allCycles.length > 0 && (
					<div className="space-y-4 rounded-lg border bg-muted/30 p-4">
						<div className="space-y-2">
							<Label htmlFor="copy-from-cycle">Copy from previous cycle</Label>
							<Select
								onValueChange={handleCopySourceChange}
								value={copyFromCycleId || "none"}
							>
								<SelectTrigger id="copy-from-cycle">
									<SelectValue placeholder="Choose a cycle to copy" />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="none">Do not copy</SelectItem>
									{allCycles.map((cycle) => (
										<SelectItem key={cycle._id} value={cycle._id}>
											{cycle.name}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>

						{copyFromCycleId &&
							sourceCategories &&
							sourceCategories.length > 0 && (
								<div className="space-y-4">
									<div className="flex flex-wrap items-center justify-between gap-2">
										<div className="flex items-center gap-2">
											<Checkbox
												checked={
													selectedCategoryIds.length === sourceCategories.length
												}
												id="select-all-categories"
												onCheckedChange={handleSelectAllChange}
											/>
											<Label htmlFor="select-all-categories">
												Select all categories
											</Label>
										</div>

										<form.Field name="includePlannedAmounts">
											{(innerField) => (
												<div className="flex items-center gap-2">
													<IncludePlannedCheckbox
														checked={innerField.state.value}
														onValueChange={innerField.handleChange}
													/>
													<Label
														className="text-muted-foreground text-xs"
														htmlFor="include-planned"
													>
														Prefill planned amounts
													</Label>
												</div>
											)}
										</form.Field>
									</div>

									<CopySelectionSummary
										selected={selectedCategoryIds.length}
										total={sourceCategories.length}
									/>

									<div className="space-y-3">
										{sourceCategories.map((category) => (
											<SourceCategoryRow
												category={category}
												currency={currency}
												key={category._id}
												onPlannedAmountChange={
													handleCategoryPlannedAmountChange
												}
												onSelectedChange={handleCategorySelectedChange}
												plannedAmount={plannedAmounts[category._id]}
												selected={selectedCategoryIds.includes(category._id)}
											/>
										))}
									</div>
								</div>
							)}

						<CopySourceNotice
							loading={isCopyLoading}
							total={sourceCategories?.length}
						/>
					</div>
				)}

				<Button
					className="w-full"
					disabled={
						isSubmitting ||
						isCopyLoading ||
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
