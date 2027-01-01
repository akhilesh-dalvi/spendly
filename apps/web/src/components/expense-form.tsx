"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { tagNameKey } from "@spendly/backend/convex/domain/tagNames";
import { useForm, useStore } from "@tanstack/react-form";
import { useMutation, useQuery } from "convex/react";
import {
	differenceInCalendarDays,
	differenceInDays,
	format,
	formatDistanceToNow,
	parseISO,
} from "date-fns";
import { AlertCircle, Info, Plus, Save } from "lucide-react";
import {
	type ComponentProps,
	type ReactNode,
	useCallback,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";
import { z } from "zod";
import { type AccountItem, AccountPicker } from "@/components/account-picker";
import { useExpenseCreationAnalytics } from "@/components/analytics-consent-provider";
import {
	type CategoryItem,
	CategoryPicker,
} from "@/components/category-picker";
import { CycleForm } from "@/components/cycle-form";
import { StatusBadge } from "@/components/status-badge";
import { SubmitButton } from "@/components/submit-button";
import { TagPicker } from "@/components/tag-picker";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { CurrencyInput } from "@/components/ui/currency-input";
import { DatePicker } from "@/components/ui/date-picker";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useCurrency } from "@/hooks/use-currency";
import { getCyclePeriod, getLastDay } from "@/lib/cycle-dates";
import { reportError } from "@/lib/report-error";
import { getConvexCode } from "@/lib/sentry-errors";

const expenseSchema = z.object({
	accountId: z.string().optional(),
	amount: z.number().min(0.01, "Amount must be greater than 0"),
	categoryId: z.string().optional(),
	date: z.date(),
	newTagNames: z.array(z.string()),
	spentOn: z.string(),
	tagIds: z.array(z.string()),
});

interface ExpenseFormValues {
	accountId: string;
	amount: number | undefined;
	categoryId: string;
	/** Missing until a day is chosen in a cycle that today is not part of. */
	date: Date | undefined;
	newTagNames: string[];
	spentOn: string;
	tagIds: string[];
}

interface CyclePreviewData {
	_id: Id<"expense_cycles">;
	endDate: string;
	name: string;
	startDate: string;
}

interface ExpenseFormProps {
	/**
	 * A past or upcoming cycle to add to. Today would put the expense in another
	 * one, so the date starts empty.
	 */
	cycleId?: Id<"expense_cycles">;
	defaultValues?: Partial<{
		amount: number;
		accountId: string;
		categoryId: string;
		date: Date;
		spentOn: string;
		tagIds: string[];
	}>;
	expenseId?: Id<"expenses"> | string;
	onCancel?: () => void;
	onSuccess?: () => void;
	/** Shown beside Cancel, such as deleting the expense. */
	secondaryAction?: ReactNode;
}

function resolveDefaultAccountId(
	user: { defaultAccountId?: Id<"accounts"> } | undefined,
	recentExpenses: { accountId?: Id<"accounts"> }[] | undefined,
	accounts: AccountItem[] | undefined
): string | undefined {
	if (user === undefined || accounts === undefined) {
		return undefined;
	}

	const isActiveAccount = (accountId?: Id<"accounts">) =>
		Boolean(
			accountId &&
				accounts.some(
					(account) => account._id === accountId && !account.isArchived
				)
		);

	if (isActiveAccount(user.defaultAccountId)) {
		return user.defaultAccountId;
	}

	if (recentExpenses === undefined) {
		return undefined;
	}

	const recentAccountId = recentExpenses[0]?.accountId;
	return isActiveAccount(recentAccountId) ? recentAccountId : "";
}

function getExpenseNoteUpdate(draft: string, saved: string) {
	if (draft === saved) {
		return;
	}
	return draft.trim() || null;
}

type CategorySelectionIssue = "loading" | "incompatible";

const CATEGORY_SELECTION_ERRORS: Record<CategorySelectionIssue, string> = {
	incompatible: "Resolve the previous category before saving.",
	loading: "Wait for cycle and categories to finish loading.",
};

function getExpenseCategorySelection(
	categoryId: string,
	cycle: CyclePreviewData | null | undefined,
	categories: CategoryItem[] | undefined
): { categoryId?: Id<"categories">; issue: CategorySelectionIssue | null } {
	if (cycle === undefined || (cycle !== null && categories === undefined)) {
		return { issue: "loading" };
	}
	const category = cycle
		? categories?.find((item) => item._id === categoryId)
		: undefined;
	if (categoryId && !category) {
		return { issue: "incompatible" };
	}
	return { categoryId: category?._id, issue: null };
}

/** Adds the cycle a date is missing without leaving the expense. */
function NewCycleDialog({
	day,
	onOpenChange,
	open,
}: {
	day: string;
	onOpenChange: (open: boolean) => void;
	open: boolean;
}) {
	const close = useCallback(() => onOpenChange(false), [onOpenChange]);
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
				<DialogHeader>
					<DialogTitle>New cycle</DialogTitle>
					<DialogDescription>
						Set up the period this expense belongs to.
					</DialogDescription>
				</DialogHeader>
				<CycleForm day={day} onSuccess={close} />
			</DialogContent>
		</Dialog>
	);
}

function MissingCycleNotice({
	date,
	isEditing,
}: {
	date: Date;
	isEditing: boolean;
}) {
	const [isCreating, setIsCreating] = useState(false);
	const startCreating = useCallback(() => setIsCreating(true), []);
	return (
		<Alert role="status">
			<Info />
			<AlertTitle>No cycle for this date</AlertTitle>
			<AlertDescription>
				<p>
					{isEditing
						? "This expense won’t count toward a cycle budget."
						: "This expense will appear in your expense history but won’t count toward a cycle budget."}
				</p>
				{isEditing ? null : (
					<>
						<Button
							className="px-0"
							onClick={startCreating}
							size="sm"
							type="button"
							variant="link"
						>
							Create cycle
						</Button>
						<NewCycleDialog
							day={format(date, "yyyy-MM-dd")}
							onOpenChange={setIsCreating}
							open={isCreating}
						/>
					</>
				)}
			</AlertDescription>
		</Alert>
	);
}

function IncompatibleCategoryNotice({
	issue,
	onChange,
}: {
	issue: CategorySelectionIssue | null;
	onChange: (categoryId: string) => void;
}) {
	const remove = useCallback(() => onChange(""), [onChange]);
	if (issue !== "incompatible") {
		return null;
	}
	return (
		<Alert>
			<AlertCircle />
			<AlertTitle>Previous category unavailable</AlertTitle>
			<AlertDescription>
				<p>
					The selected category isn’t available for this date. Choose another
					category, remove it, or change the date back.
				</p>
				<Button onClick={remove} size="sm" type="button" variant="outline">
					Remove previous category
				</Button>
			</AlertDescription>
		</Alert>
	);
}

function ExpenseNoteField(
	props: Pick<ComponentProps<typeof Input>, "onBlur" | "onChange" | "value">
) {
	return (
		<Field>
			<FieldLabel htmlFor="spentOn">
				Note <span className="text-muted-foreground">(optional)</span>
			</FieldLabel>
			<Input
				id="spentOn"
				placeholder="What was this for? e.g. Lunch, Uber, groceries"
				{...props}
			/>
		</Field>
	);
}

/** What the chosen date does to the expense, before the name of its cycle. */
function describeCycleChange(
	cycle: CyclePreviewData,
	date: Date | undefined,
	savedDate: Date | undefined
) {
	if (!date) {
		return "Choose a day in";
	}
	if (!savedDate) {
		return "Will be added to";
	}
	const day = format(savedDate, "yyyy-MM-dd");
	return day >= cycle.startDate && day < cycle.endDate ? "In" : "Will move to";
}

/** The date decides the cycle; until there is one, the intended cycle does. */
function useExpenseCycle(
	date: Date | undefined,
	intendedId: Id<"expense_cycles"> | undefined
) {
	const cycleOfDate = useQuery(
		api.cycles.getCurrent,
		date ? { date: format(date, "yyyy-MM-dd") } : "skip"
	);
	const cycles = useQuery(api.cycles.list, intendedId ? {} : "skip");
	const intendedCycle =
		cycles && (cycles.find(({ _id }) => _id === intendedId) ?? null);
	const cycle = date ? cycleOfDate : intendedCycle;
	const categories = useQuery(
		api.categories.list,
		cycle ? { cycleId: cycle._id } : "skip"
	);
	return { categories, cycle, intendedCycle };
}

function ExpenseDateField({
	cycle,
	date,
	hasShortcuts,
	intendedCycle,
	onDateChange,
	savedDate,
}: {
	cycle: CyclePreviewData | null | undefined;
	date: Date | undefined;
	/** Not for another cycle than the one that today is in. */
	hasShortcuts: boolean;
	intendedCycle: CyclePreviewData | null | undefined;
	onDateChange: (date: Date) => void;
	/** The day an existing expense is on. */
	savedDate: Date | undefined;
}) {
	return (
		<div className="space-y-2">
			<p className="flex select-none items-center gap-2 font-medium text-sm leading-none">
				Date
			</p>
			<DatePicker
				date={date}
				defaultMonth={
					intendedCycle ? parseISO(intendedCycle.startDate) : undefined
				}
				hasShortcuts={hasShortcuts}
				onDateChange={onDateChange}
			/>
			{cycle === undefined ? (
				// As tall as the preview, so that nothing below it moves.
				<Skeleton className="h-17 w-full rounded-lg" />
			) : (
				<CyclePreview
					cycle={cycle}
					prefix={cycle ? describeCycleChange(cycle, date, savedDate) : ""}
				/>
			)}
			{cycle === null && date ? (
				<MissingCycleNotice date={date} isEditing={savedDate !== undefined} />
			) : null}
		</div>
	);
}

function ExpenseFormActions({
	isBlocked,
	isEditing,
	isSubmitting,
	onCancel,
	secondaryAction,
}: Pick<ExpenseFormProps, "onCancel" | "secondaryAction"> & {
	isBlocked: boolean;
	isEditing: boolean;
	isSubmitting: boolean;
}) {
	return (
		<>
			<SubmitButton
				busyLabel={isEditing ? "Saving..." : "Adding..."}
				icon={isEditing ? Save : Plus}
				isDisabled={isBlocked}
				isSubmitting={isSubmitting}
				label={isEditing ? "Save Changes" : "Add Expense"}
			/>
			{onCancel || secondaryAction ? (
				<div className="flex gap-3 *:flex-1">
					{secondaryAction}
					{onCancel ? (
						<Button
							disabled={isSubmitting}
							onClick={onCancel}
							type="button"
							variant="outline"
						>
							Cancel
						</Button>
					) : null}
				</div>
			) : null}
		</>
	);
}

function conflictingTagName(
	newTagNames: string[],
	tags: { name: string }[] | undefined
) {
	if (!(newTagNames.length && tags)) {
		return;
	}
	const usedNames = new Set(tags.map((tag) => tagNameKey(tag.name)));
	return newTagNames.find((name) => usedNames.has(tagNameKey(name)));
}

function showTagConflict(name: string | undefined) {
	toast.error(
		name
			? `“${name}” already exists. Remove the new one, then choose it from the list.`
			: "A new tag already exists. Remove the new one, then choose it from the list."
	);
}

export function ExpenseForm({
	cycleId,
	onCancel,
	onSuccess,
	expenseId,
	defaultValues,
	secondaryAction,
}: ExpenseFormProps) {
	const createExpense = useMutation(api.expenses.create);
	const updateExpense = useMutation(api.expenses.update);
	const tags = useQuery(api.tags.list);
	const user = useQuery(api.users.get);
	const { currency } = useCurrency();
	const isEditing = Boolean(expenseId);
	useExpenseCreationAnalytics(isEditing);
	const accountSelectionExplicit = useRef(
		defaultValues?.accountId !== undefined
	);
	const accountDescriptionId = useId();
	const [initialDate] = useState(() => new Date());
	const [initialNote] = useState(() => defaultValues?.spentOn ?? "");
	const accounts = useQuery(
		api.accounts.list,
		isEditing ? { includeArchived: true } : {}
	);
	const [addAnother, setAddAnother] = useState(false);
	const hasCategoryChoice = isEditing || Boolean(defaultValues?.categoryId);
	const [isCategoryChosen, setIsCategoryChosen] = useState(hasCategoryChoice);

	const categoryTypes = useQuery(api.categories.listTypes);

	const recentExpenses = useQuery(api.expenses.listRecent, { limit: 1 });
	const defaultAccountId = resolveDefaultAccountId(
		user,
		recentExpenses,
		accounts
	);

	const submitExpense = async (
		value: ExpenseFormValues
	): Promise<string[] | null> => {
		const selection = getExpenseCategorySelection(
			value.categoryId,
			cycle,
			categories
		);
		if (selection.issue !== null) {
			toast.error(CATEGORY_SELECTION_ERRORS[selection.issue]);
			return null;
		}

		if (!value.amount || value.amount <= 0) {
			toast.error("Please enter a valid amount");
			return null;
		}
		if (!value.date) {
			toast.error("Please choose a date");
			return null;
		}

		const inlineTags = value.newTagNames.length
			? { newTagNames: value.newTagNames }
			: {};

		const warnings = getSoftWarnings(value.amount, value.date);
		for (const warning of warnings) {
			toast.warning(warning);
		}

		const base = {
			accountId: (value.accountId as Id<"accounts">) || null,
			amount: Number(value.amount),
			date: format(value.date, "yyyy-MM-dd"),
			...inlineTags,
			tagIds: value.tagIds as Id<"tags">[],
		};
		if (isEditing) {
			await updateExpense({
				...base,
				categoryId: selection.categoryId ?? null,
				id: expenseId as Id<"expenses">,
				spentOn: getExpenseNoteUpdate(value.spentOn, initialNote),
			});
			toast.success("Expense updated");
			return value.tagIds;
		}

		const created = await createExpense({
			...base,
			categoryId: selection.categoryId,
			spentOn: value.spentOn || undefined,
		});
		toast.success("Expense added successfully");
		return value.newTagNames.length
			? (created.tagIds ?? value.tagIds)
			: value.tagIds;
	};

	const form = useForm({
		defaultValues: {
			accountId: defaultValues?.accountId ?? "",
			amount: defaultValues?.amount ?? (undefined as number | undefined),
			categoryId: defaultValues?.categoryId ?? "",
			date: defaultValues?.date ?? (cycleId ? undefined : initialDate),
			newTagNames: [] as string[],
			spentOn: initialNote,
			tagIds: defaultValues?.tagIds ?? ([] as string[]),
		},
		onSubmit: async ({ value }) => {
			const conflictingName = conflictingTagName(value.newTagNames, tags);
			if (conflictingName !== undefined) {
				showTagConflict(conflictingName);
				return;
			}
			try {
				const savedTagIds = await submitExpense(value);
				if (savedTagIds === null) {
					return;
				}

				if (!isEditing && addAnother) {
					// Retain the submitted account choice, including Unassigned.
					accountSelectionExplicit.current = true;
					form.reset(
						{
							...value,
							amount: undefined,
							newTagNames: [],
							spentOn: "",
							tagIds: savedTagIds,
						},
						{ keepDefaultValues: true }
					);
				} else {
					accountSelectionExplicit.current =
						defaultValues?.accountId !== undefined;
					setIsCategoryChosen(hasCategoryChoice);
					form.reset();
					onSuccess?.();
				}
			} catch (error) {
				if (getConvexCode(error) === "TAG_NAME_CONFLICT") {
					showTagConflict(
						value.newTagNames.length === 1 ? value.newTagNames[0] : undefined
					);
					return;
				}
				reportError(error, {
					feature: "expenses",
					operation: isEditing ? "update" : "create",
				});
				toast.error(
					isEditing ? "Failed to update expense" : "Failed to add expense"
				);
			}
		},
		validators: {
			onChange: ({ value }) => {
				const result = expenseSchema.partial().safeParse(value);
				if (!result.success) {
					return result.error.flatten().fieldErrors;
				}
			},
		},
	});

	const selectedDate = useStore(form.store, (state) => state.values.date);
	const { categories, cycle, intendedCycle } = useExpenseCycle(
		selectedDate,
		cycleId
	);

	const isSubmitting = useStore(form.store, (state) => state.isSubmitting);
	const newTagNames = useStore(form.store, (state) => state.values.newTagNames);
	const changeNewTags = useCallback(
		(names: string[]) => form.setFieldValue("newTagNames", names),
		[form]
	);
	const draftCategoryId = useStore(
		form.store,
		(state) => state.values.categoryId
	);
	const categorySelection = getExpenseCategorySelection(
		draftCategoryId,
		cycle,
		categories
	);
	useEffect(() => {
		if (
			!(isEditing || accountSelectionExplicit.current) &&
			defaultAccountId &&
			!form.state.values.accountId
		) {
			form.setFieldValue("accountId", defaultAccountId);
		}
	}, [defaultAccountId, isEditing, form]);

	const handleSubmit = useCallback(
		(event: React.FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			event.stopPropagation();
			if (!form.state.isSubmitting) {
				return form.handleSubmit();
			}
		},
		[form]
	);
	const changeAccount = useCallback(
		(accountId: string) => {
			accountSelectionExplicit.current = true;
			form.setFieldValue("accountId", accountId);
		},
		[form]
	);
	const changeCategory = useCallback(
		(categoryId: string) => {
			setIsCategoryChosen(true);
			form.setFieldValue("categoryId", categoryId);
		},
		[form]
	);
	const changeDate = useCallback(
		(date: Date) => form.setFieldValue("date", date),
		[form]
	);
	const changeNote = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			form.setFieldValue("spentOn", event.target.value),
		[form]
	);

	return (
		<div>
			<form className="space-y-5" onSubmit={handleSubmit}>
				<form.Field name="amount">
					{(field) => (
						<div className="space-y-2">
							<Label htmlFor={field.name}>Amount</Label>
							<span className="sr-only" id={`${field.name}-currency`}>
								Amount in {currency}
							</span>
							<CurrencyInput
								aria-describedby={`${field.name}-currency`}
								autoFocus
								currency={currency}
								id={field.name}
								onBlur={field.handleBlur}
								onChange={field.handleChange}
								placeholder="0.00"
								value={field.state.value}
							/>
							{field.state.meta.isTouched &&
								field.state.meta.errors.length > 0 && (
									<p className="flex items-center gap-1 text-destructive text-sm">
										<AlertCircle className="h-3 w-3" />
										{field.state.meta.errors.join(", ")}
									</p>
								)}
						</div>
					)}
				</form.Field>

				<form.Field name="date">
					{(field) => (
						<ExpenseDateField
							cycle={cycle}
							date={field.state.value}
							hasShortcuts={cycleId === undefined}
							intendedCycle={intendedCycle}
							onDateChange={changeDate}
							savedDate={isEditing ? defaultValues?.date : undefined}
						/>
					)}
				</form.Field>

				<form.Field name="accountId">
					{(field) => (
						<Field className="gap-2">
							<FieldLabel htmlFor={field.name}>
								Account{" "}
								<span className="text-muted-foreground">(optional)</span>
							</FieldLabel>
							<FieldDescription id={accountDescriptionId}>
								Choose where this expense was paid from.
							</FieldDescription>
							<AccountPicker
								accounts={accounts}
								descriptionId={accountDescriptionId}
								id={field.name}
								onChange={changeAccount}
								savedAccountId={
									isEditing ? defaultValues?.accountId : undefined
								}
								selectedAccountId={field.state.value}
							/>
						</Field>
					)}
				</form.Field>

				<form.Field name="categoryId">
					{(field) => (
						<div className="space-y-2">
							<Label htmlFor={field.name}>Category</Label>
							{cycle === null ? (
								<p className="text-muted-foreground text-xs">
									Categories are unavailable without a cycle.
								</p>
							) : null}
							{cycle === undefined && <Skeleton className="h-9 w-full" />}
							{cycle ? (
								<CategoryPicker
									categories={categories}
									cycle={cycle}
									id={field.name}
									isChosen={isCategoryChosen}
									onChange={changeCategory}
									selectedCategoryId={field.state.value}
									types={categoryTypes}
								/>
							) : null}
							<IncompatibleCategoryNotice
								issue={categorySelection.issue}
								onChange={changeCategory}
							/>
						</div>
					)}
				</form.Field>

				<form.Field name="spentOn">
					{(field) => (
						<ExpenseNoteField
							onBlur={field.handleBlur}
							onChange={changeNote}
							value={field.state.value || ""}
						/>
					)}
				</form.Field>

				<form.Field name="tagIds">
					{(field) => (
						<div className="space-y-2">
							<Label htmlFor={field.name}>
								Tags <span className="text-muted-foreground">(optional)</span>
							</Label>
							<TagPicker
								id={field.name}
								newTagNames={newTagNames}
								onChange={field.handleChange}
								onNewTagsChange={changeNewTags}
								selectedTagIds={field.state.value || []}
								tags={tags}
							/>
						</div>
					)}
				</form.Field>

				<div className="flex flex-col gap-4">
					{!isEditing && (
						<div className="flex items-center space-x-2 px-1">
							<Switch
								checked={addAnother}
								id="add-multiple"
								onCheckedChange={setAddAnother}
							/>
							<Label
								className="cursor-pointer font-normal text-foreground text-sm"
								htmlFor="add-multiple"
							>
								Add another expense
							</Label>
						</div>
					)}
					<ExpenseFormActions
						isBlocked={categorySelection.issue !== null}
						isEditing={isEditing}
						isSubmitting={isSubmitting}
						onCancel={onCancel}
						secondaryAction={secondaryAction}
					/>
				</div>
			</form>
		</div>
	);
}

function CyclePreview({
	cycle,
	prefix,
}: {
	cycle: CyclePreviewData | null | undefined;
	prefix: string;
}) {
	if (!cycle) {
		return null;
	}

	// The end date is the day after the cycle, so today counts as a day left.
	const daysRemaining = differenceInCalendarDays(
		parseISO(cycle.endDate),
		new Date()
	);
	const isActive = getCyclePeriod(cycle) === "current";

	return (
		<div className="flex items-start gap-2 rounded-lg border bg-muted/50 p-3 text-sm">
			<Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
			<div className="flex-1 space-y-1">
				<div className="flex min-h-5.5 items-center gap-2">
					<p className="font-medium">
						{prefix} {cycle.name}
					</p>
					{Boolean(isActive) && (
						// On a phone it would push the name onto a second line.
						<span className="max-sm:hidden">
							<StatusBadge status="current" />
						</span>
					)}
				</div>
				<p className="text-muted-foreground text-xs">
					{format(parseISO(cycle.startDate), "MMM d")} –{" "}
					{format(getLastDay(cycle.endDate), "MMM d, yyyy")}
					{isActive && daysRemaining > 0 && (
						<span className="ml-2">• {daysRemaining} days remaining</span>
					)}
				</p>
			</div>
		</div>
	);
}

function getSoftWarnings(amount: number, date: Date): string[] {
	const warnings: string[] = [];
	const today = new Date();
	const daysDiff = differenceInDays(date, today);

	if (amount > 10_000) {
		warnings.push("That's a big expense! Double-check the amount.");
	}

	if (daysDiff < -90) {
		const timeAgo = formatDistanceToNow(date, { addSuffix: true });
		warnings.push(`This expense is from ${timeAgo}. Is this correct?`);
	}

	if (daysDiff > 30) {
		warnings.push("This is a future expense.");
	}

	return warnings;
}
