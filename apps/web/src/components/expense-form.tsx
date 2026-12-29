"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { useForm, useStore } from "@tanstack/react-form";
import { useMutation, useQuery } from "convex/react";
import {
	differenceInCalendarDays,
	differenceInDays,
	format,
	formatDistanceToNow,
	parseISO,
} from "date-fns";
import {
	AlertCircle,
	Check,
	ChevronsUpDown,
	Info,
	Loader2,
	Plus,
	Save,
	Wallet,
	X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
	type ComponentProps,
	useCallback,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";
import { z } from "zod";
import { AccountTypeIcon } from "@/components/account-type-icon";
import { useExpenseCreationAnalytics } from "@/components/analytics-consent-provider";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Command,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
} from "@/components/ui/command";
import { DatePicker } from "@/components/ui/date-picker";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useCurrency } from "@/hooks/use-currency";
import { getCurrencySymbol } from "@/lib/currencies";
import { getCyclePeriod, getLastDay } from "@/lib/cycle-dates";
import { reportError } from "@/lib/report-error";

const expenseSchema = z.object({
	accountId: z.string().optional(),
	amount: z.number().min(0.01, "Amount must be greater than 0"),
	categoryId: z.string().optional(),
	date: z.date(),
	spentOn: z.string(),
	tagIds: z.array(z.string()),
});

const AMOUNT_REGEX = /^\d*\.?\d{0,2}$/;

interface ExpenseFormValues {
	accountId: string;
	amount: number | undefined;
	categoryId: string;
	/** Missing until a day is chosen in a cycle that today is not part of. */
	date: Date | undefined;
	spentOn: string;
	tagIds: string[];
}

interface CyclePreviewData {
	_id: Id<"expense_cycles">;
	endDate: string;
	name: string;
	startDate: string;
}

interface CategoryTypeItem {
	_id: Id<"category_types">;
	color?: string;
	name: string;
}

interface CategoryItem {
	_id: Id<"categories">;
	categoryTypeId?: Id<"category_types">;
	icon?: string;
	name: string;
	plannedAmount?: number;
}

interface AccountItem {
	_id: Id<"accounts">;
	accountTypeBalanceNature: "asset" | "liability";
	accountTypeColor: string | null;
	accountTypeIcon: string | null;
	accountTypeName: string;
	currency?: string;
	currentBalance: number;
	isArchived?: boolean;
	name: string;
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

function ExpenseOption({
	itemId,
	onChoose,
	...props
}: Omit<ComponentProps<typeof CommandItem>, "onSelect"> & {
	itemId: string;
	onChoose: (id: string) => void;
}) {
	const select = useCallback(() => onChoose(itemId), [onChoose, itemId]);
	return <CommandItem {...props} onSelect={select} />;
}

function SelectedTag({
	tag,
	onRemove,
}: {
	tag: { _id: string; name: string };
	onRemove: (id: string) => void;
}) {
	const remove = useCallback(() => onRemove(tag._id), [onRemove, tag._id]);
	return (
		<span className="inline-flex items-center gap-1 rounded-full border border-primary/20 bg-primary/10 px-3 py-1 text-xs">
			{tag.name}
			<button
				aria-label={`Remove tag ${tag.name}`}
				className="rounded-full p-0.5 text-foreground/70 transition-colors hover:bg-primary/20 hover:text-foreground"
				onClick={remove}
				type="button"
			>
				<X className="h-3 w-3" />
			</button>
		</span>
	);
}

function stopWheel(event: React.WheelEvent<HTMLDivElement>) {
	event.stopPropagation();
}

function getCategoryPlaceholder(
	categoryId: string,
	categories: CategoryItem[] | undefined
) {
	if (categories === undefined) {
		return "Loading categories...";
	}
	return categoryId ? "Previous category (unavailable)" : "Uncategorized";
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

function MissingCycleNotice({ isEditing }: { isEditing: boolean }) {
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
				{!isEditing && (
					<Button asChild className="px-0" size="sm" variant="link">
						<Link href="/cycles/new">Create cycle</Link>
					</Button>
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

function ExpenseNoteField({
	isEditing,
	...props
}: Pick<ComponentProps<typeof Input>, "onBlur" | "onChange" | "value"> & {
	isEditing: boolean;
}) {
	const descriptionId = useId();
	return (
		<Field>
			<FieldLabel htmlFor="spentOn">
				Note <span className="text-muted-foreground">(optional)</span>
			</FieldLabel>
			<Input
				aria-describedby={isEditing ? descriptionId : undefined}
				id="spentOn"
				placeholder="What was this for? e.g. Lunch, Uber, groceries"
				{...props}
			/>
			{Boolean(isEditing) && (
				<FieldDescription id={descriptionId}>
					Leave blank to clear the saved note.
				</FieldDescription>
			)}
		</Field>
	);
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
	intendedCycle,
	isEditing,
	onDateChange,
}: {
	cycle: CyclePreviewData | null | undefined;
	date: Date | undefined;
	intendedCycle: CyclePreviewData | null | undefined;
	isEditing: boolean;
	onDateChange: (date: Date | undefined) => void;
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
				onDateChange={onDateChange}
			/>
			{cycle === undefined ? (
				// As tall as the preview, so that nothing below it moves.
				<Skeleton className="h-17 w-full rounded-lg" />
			) : (
				<CyclePreview cycle={cycle} hasDate={date !== undefined} />
			)}
			{cycle === null && date ? (
				<MissingCycleNotice isEditing={isEditing} />
			) : null}
		</div>
	);
}

export function ExpenseForm({
	cycleId,
	onCancel,
	onSuccess,
	expenseId,
	defaultValues,
}: ExpenseFormProps) {
	const createExpense = useMutation(api.expenses.create);
	const updateExpense = useMutation(api.expenses.update);
	const tags = useQuery(api.tags.list);
	const user = useQuery(api.users.get);
	const { currency, format: formatCurrency } = useCurrency();
	const currencySymbol = getCurrencySymbol(currency);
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

	const categoryTypes = useQuery(api.categories.listTypes);

	const recentExpenses = useQuery(api.expenses.listRecent, { limit: 1 });
	const defaultAccountId = resolveDefaultAccountId(
		user,
		recentExpenses,
		accounts
	);
	const defaultCategoryId = recentExpenses?.[0]?.categoryId || "";

	const submitExpense = async (value: ExpenseFormValues) => {
		const selection = getExpenseCategorySelection(
			value.categoryId,
			cycle,
			categories
		);
		if (selection.issue !== null) {
			toast.error(CATEGORY_SELECTION_ERRORS[selection.issue]);
			return false;
		}

		if (!value.amount || value.amount <= 0) {
			toast.error("Please enter a valid amount");
			return false;
		}
		if (!value.date) {
			toast.error("Please choose a date");
			return false;
		}

		const warnings = getSoftWarnings(value.amount, value.date);
		for (const warning of warnings) {
			toast.warning(warning);
		}

		const resolvedCategoryId = selection.categoryId;
		const resolvedAccountId = value.accountId
			? (value.accountId as Id<"accounts">)
			: undefined;

		if (isEditing) {
			await updateExpense({
				accountId: resolvedAccountId ?? null,
				amount: Number(value.amount),
				categoryId: resolvedCategoryId ?? null,
				date: format(value.date, "yyyy-MM-dd"),
				id: expenseId as Id<"expenses">,
				spentOn: getExpenseNoteUpdate(value.spentOn, initialNote),
				tagIds: value.tagIds as Id<"tags">[],
			});
			toast.success("Expense updated");
			return true;
		}

		await createExpense({
			accountId: resolvedAccountId ?? null,
			amount: Number(value.amount),
			categoryId: resolvedCategoryId,
			date: format(value.date, "yyyy-MM-dd"),
			spentOn: value.spentOn || undefined,
			tagIds: value.tagIds as Id<"tags">[],
		});
		toast.success("Expense added successfully");
		return true;
	};

	const form = useForm({
		defaultValues: {
			accountId: defaultValues?.accountId ?? "",
			amount: defaultValues?.amount ?? (undefined as number | undefined),
			categoryId: defaultValues?.categoryId ?? "",
			date: defaultValues?.date ?? (cycleId ? undefined : initialDate),
			spentOn: initialNote,
			tagIds: defaultValues?.tagIds ?? ([] as string[]),
		},
		onSubmit: async ({ value }) => {
			try {
				const success = await submitExpense(value);
				if (!success) {
					return;
				}

				if (!isEditing && addAnother) {
					// Retain the submitted account choice, including Unassigned.
					accountSelectionExplicit.current = true;
					form.reset(
						{ ...value, amount: undefined, spentOn: "" },
						{ keepDefaultValues: true }
					);
				} else {
					accountSelectionExplicit.current =
						defaultValues?.accountId !== undefined;
					form.reset();
					onSuccess?.();
				}
			} catch (error) {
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
	const draftCategoryId = useStore(
		form.store,
		(state) => state.values.categoryId
	);
	const categorySelection = getExpenseCategorySelection(
		draftCategoryId,
		cycle,
		categories
	);
	const categoryDefaultResolved = useRef(
		isEditing || Boolean(defaultValues?.categoryId)
	);

	useEffect(() => {
		if (categoryDefaultResolved.current || !categories || !recentExpenses) {
			return;
		}
		categoryDefaultResolved.current = true;
		if (
			!form.state.values.categoryId &&
			categories.some((category) => category._id === defaultCategoryId)
		) {
			form.setFieldValue("categoryId", defaultCategoryId);
		}
	}, [categories, defaultCategoryId, recentExpenses, form]);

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
			categoryDefaultResolved.current = true;
			form.setFieldValue("categoryId", categoryId);
		},
		[form]
	);
	const changeAmount = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => {
			const { value } = event.target;
			if (value === "" || AMOUNT_REGEX.test(value)) {
				form.setFieldValue("amount", value === "" ? undefined : Number(value));
			}
		},
		[form]
	);
	const changeDate = useCallback(
		(date: Date | undefined) => {
			if (date) {
				form.setFieldValue("date", date);
			}
		},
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
							<div className="relative">
								<span
									aria-hidden="true"
									className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted-foreground text-sm"
								>
									{currencySymbol}
								</span>
								<span className="sr-only" id={`${field.name}-currency`}>
									Amount in {currency}
								</span>
								<Input
									aria-describedby={`${field.name}-currency`}
									autoFocus
									className={
										currencySymbol.length > 1
											? "pl-11 tabular-nums"
											: "pl-7 tabular-nums"
									}
									id={field.name}
									inputMode="decimal"
									onBlur={field.handleBlur}
									onChange={changeAmount}
									placeholder="0.00"
									type="text"
									value={
										field.state.value === undefined
											? ""
											: field.state.value.toString()
									}
								/>
							</div>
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
							intendedCycle={intendedCycle}
							isEditing={isEditing}
							onDateChange={changeDate}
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
							<AccountCombobox
								accounts={accounts}
								descriptionId={accountDescriptionId}
								formatCurrency={formatCurrency}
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
							<p className="text-muted-foreground text-xs">
								{cycle === null
									? "Categories are unavailable without a cycle."
									: "Search categories or create a new one for this cycle."}
							</p>
							{cycle === undefined && <Skeleton className="h-9 w-full" />}
							{cycle ? (
								<CategoryCombobox
									categories={categories}
									cycle={cycle}
									formatCurrency={formatCurrency}
									id={field.name}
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
							isEditing={isEditing}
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
							<p className="text-muted-foreground text-xs">
								Use tags like &quot;Work&quot;, &quot;Travel&quot;, or
								&quot;Recurring&quot;.
							</p>
							<TagMultiSelect
								id={field.name}
								onChange={field.handleChange}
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
					<Button
						className="w-full"
						disabled={isSubmitting || categorySelection.issue !== null}
						size="lg"
						type="submit"
					>
						{isSubmitting ? (
							<>
								<Loader2 className="mr-2 h-4 w-4 animate-spin" />
								{isEditing ? "Saving..." : "Adding..."}
							</>
						) : (
							<>
								{isEditing ? (
									<Save className="mr-2 h-4 w-4" />
								) : (
									<Plus className="mr-2 h-4 w-4" />
								)}
								{isEditing ? "Save Changes" : "Add Expense"}
							</>
						)}
					</Button>
					{Boolean(onCancel) && (
						<Button
							disabled={isSubmitting}
							onClick={onCancel}
							size="lg"
							type="button"
							variant="outline"
						>
							Cancel
						</Button>
					)}
				</div>
			</form>
		</div>
	);
}

interface TagMultiSelectProps {
	id: string;
	onChange: (tagIds: string[]) => void;
	selectedTagIds: string[];
	tags:
		| Array<{
				_id: Id<"tags">;
				name: string;
		  }>
		| undefined;
}

function TagMultiSelect({
	id,
	tags,
	selectedTagIds,
	onChange,
}: TagMultiSelectProps) {
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const createTag = useMutation(api.tags.create);
	const inputRef = useRef<HTMLInputElement | null>(null);

	const sortedTags = useMemo(
		() => [...(tags || [])].sort((a, b) => a.name.localeCompare(b.name)),
		[tags]
	);

	const selectedSet = useMemo(() => new Set(selectedTagIds), [selectedTagIds]);

	const selectedTags = useMemo(
		() => sortedTags.filter((tag) => selectedSet.has(tag._id)),
		[sortedTags, selectedSet]
	);

	const unselectedTags = useMemo(
		() => sortedTags.filter((tag) => !selectedSet.has(tag._id)),
		[sortedTags, selectedSet]
	);

	const normalizedQuery = query.trim().toLowerCase();

	const filteredSelected = useMemo(() => {
		if (normalizedQuery.length === 0) {
			return selectedTags;
		}
		return selectedTags.filter((tag) =>
			tag.name.toLowerCase().includes(normalizedQuery)
		);
	}, [normalizedQuery, selectedTags]);

	const filteredUnselected = useMemo(() => {
		if (normalizedQuery.length === 0) {
			return unselectedTags;
		}
		return unselectedTags.filter((tag) =>
			tag.name.toLowerCase().includes(normalizedQuery)
		);
	}, [normalizedQuery, unselectedTags]);

	const hasExactMatch = useMemo(() => {
		if (normalizedQuery.length === 0) {
			return false;
		}
		return sortedTags.some(
			(tag) => tag.name.trim().toLowerCase() === normalizedQuery
		);
	}, [normalizedQuery, sortedTags]);

	const canCreate = normalizedQuery.length > 0 && !hasExactMatch;

	const toggleTag = useCallback(
		(tagId: string) => {
			if (selectedSet.has(tagId)) {
				onChange(selectedTagIds.filter((selectedId) => selectedId !== tagId));
				return;
			}
			onChange([...selectedTagIds, tagId]);
		},
		[selectedSet, onChange, selectedTagIds]
	);

	const handleCreateTag = useCallback(async () => {
		const nextName = query.trim();
		if (nextName.length === 0) {
			return;
		}
		const nextNameLower = nextName.toLowerCase();
		const duplicate = sortedTags.some(
			(tag) => tag.name.trim().toLowerCase() === nextNameLower
		);
		if (duplicate) {
			toast.error("Tag already exists");
			return;
		}

		try {
			const createdId = await createTag({ name: nextName });
			onChange([...selectedTagIds, createdId]);
			setQuery("");
			toast.success("Tag created");
			setTimeout(() => {
				inputRef.current?.focus();
			}, 0);
		} catch (error) {
			reportError(error, { feature: "tags", operation: "create" });
			toast.error("Failed to create tag");
		}
	}, [query, sortedTags, createTag, onChange, selectedTagIds]);

	const triggerLabel =
		selectedTagIds.length === 0
			? "Add tags..."
			: `${selectedTagIds.length} tag${selectedTagIds.length === 1 ? "" : "s"} selected`;

	return (
		<div className="space-y-2">
			{selectedTags.length > 0 && (
				<div className="flex flex-wrap gap-2">
					{selectedTags.map((tag) => (
						<SelectedTag key={tag._id} onRemove={toggleTag} tag={tag} />
					))}
				</div>
			)}

			<Popover onOpenChange={setOpen} open={open}>
				<PopoverTrigger asChild>
					<Button
						aria-expanded={open}
						className="w-full justify-between"
						id={id}
						role="combobox"
						type="button"
						variant="outline"
					>
						{triggerLabel}
						<ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
					</Button>
				</PopoverTrigger>
				<PopoverContent
					align="start"
					className="w-[--radix-popover-trigger-width] p-0"
				>
					<Command>
						<CommandInput
							onValueChange={setQuery}
							placeholder="Search tags..."
							ref={inputRef}
							value={query}
						/>
						<CommandList onWheel={stopWheel}>
							{tags === undefined ? (
								<div className="space-y-2 p-3">
									<div className="h-4 animate-pulse rounded bg-muted" />
									<div className="h-4 w-2/3 animate-pulse rounded bg-muted" />
								</div>
							) : (
								<>
									<div className="border-b px-3 py-2 text-muted-foreground text-xs">
										Type to search tags. To create a new one, type a name and
										choose{" "}
										<span className="font-medium">Create &quot;...&quot;</span>.
									</div>
									<CommandEmpty>
										{normalizedQuery.length > 0
											? "No matching tags."
											: "No tags yet. Create your first tag."}
									</CommandEmpty>
									{filteredSelected.length > 0 && (
										<CommandGroup heading="Selected">
											{filteredSelected.map((tag) => (
												<ExpenseOption
													itemId={tag._id}
													key={tag._id}
													onChoose={toggleTag}
													value={tag.name}
												>
													<Check className="mr-2 h-4 w-4 opacity-100" />
													{tag.name}
												</ExpenseOption>
											))}
										</CommandGroup>
									)}
									{filteredUnselected.length > 0 && (
										<CommandGroup heading="Available">
											{filteredUnselected.map((tag) => (
												<ExpenseOption
													itemId={tag._id}
													key={tag._id}
													onChoose={toggleTag}
													value={tag.name}
												>
													<Check className="mr-2 h-4 w-4 opacity-0" />
													{tag.name}
												</ExpenseOption>
											))}
										</CommandGroup>
									)}
									{Boolean(canCreate) && (
										<CommandGroup heading="Actions">
											<CommandItem
												onSelect={handleCreateTag}
												value={`create-${query}`}
											>
												<Plus className="mr-2 h-4 w-4" />
												Create &quot;{query.trim()}&quot;
											</CommandItem>
										</CommandGroup>
									)}
								</>
							)}
						</CommandList>
					</Command>
				</PopoverContent>
			</Popover>
		</div>
	);
}

interface AccountComboboxProps {
	accounts: AccountItem[] | undefined;
	descriptionId: string;
	formatCurrency: (amount: number) => string;
	id: string;
	onChange: (accountId: string) => void;
	savedAccountId?: string;
	selectedAccountId: string;
}

function AccountCombobox({
	accounts,
	descriptionId,
	id,
	savedAccountId,
	selectedAccountId,
	onChange,
	formatCurrency,
}: AccountComboboxProps) {
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");

	const normalizedQuery = query.trim().toLowerCase();
	const allAccounts = accounts || [];
	const savedAccountName = allAccounts.find(
		(account) => account._id === savedAccountId
	)?.name;
	const selectedAccount = useMemo(
		() => allAccounts.find((account) => account._id === selectedAccountId),
		[allAccounts, selectedAccountId]
	);
	const filteredAccounts = useMemo(() => {
		if (normalizedQuery.length === 0) {
			return allAccounts;
		}
		return allAccounts.filter((account) =>
			`${account.name} ${account.accountTypeName}`
				.toLowerCase()
				.includes(normalizedQuery)
		);
	}, [allAccounts, normalizedQuery]);

	const handleSelectAccount = useCallback(
		(accountId: string) => {
			onChange(accountId);
			setOpen(false);
		},
		[onChange]
	);

	return (
		<Popover onOpenChange={setOpen} open={open}>
			<PopoverTrigger asChild>
				<Button
					aria-describedby={descriptionId}
					aria-expanded={open}
					className="w-full justify-between"
					id={id}
					role="combobox"
					type="button"
					variant="outline"
				>
					<span className="inline-flex max-w-[85%] items-center gap-2 truncate">
						{selectedAccount ? (
							<span
								className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted"
								style={
									selectedAccount.accountTypeColor
										? { color: selectedAccount.accountTypeColor }
										: undefined
								}
							>
								<AccountTypeIcon iconKey={selectedAccount.accountTypeIcon} />
							</span>
						) : (
							<Wallet className="h-4 w-4 shrink-0 text-muted-foreground" />
						)}
						<span className="truncate">
							{selectedAccount ? selectedAccount.name : "Unassigned"}
						</span>
					</span>
					<ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
				</Button>
			</PopoverTrigger>
			<PopoverContent
				align="start"
				className="w-[--radix-popover-trigger-width] p-0"
			>
				<Command shouldFilter={false}>
					<CommandInput
						onValueChange={setQuery}
						placeholder="Search accounts..."
						value={query}
					/>
					<CommandList onWheel={stopWheel}>
						{accounts === undefined ? (
							<div className="flex flex-col gap-2 p-3">
								<Skeleton className="h-4 w-full" />
								<Skeleton className="h-4 w-2/3" />
							</div>
						) : (
							<>
								<CommandGroup heading="General">
									<ExpenseOption
										itemId={""}
										onChoose={handleSelectAccount}
										value="no-account"
									>
										<Check
											className={`mr-2 h-4 w-4 ${
												selectedAccountId ? "opacity-0" : "opacity-100"
											}`}
										/>
										<div className="flex min-w-0 flex-col">
											<span>Unassigned</span>
											<span className="text-muted-foreground text-xs">
												{savedAccountId
													? `Saving will add this expense’s original amount back to ${savedAccountName ?? "the previous account"} in Spendly.`
													: "This expense won’t affect any account balance."}
											</span>
										</div>
									</ExpenseOption>
								</CommandGroup>

								{filteredAccounts.length > 0 ? (
									<CommandGroup heading="Accounts">
										{filteredAccounts.map((account) => (
											<ExpenseOption
												itemId={account._id}
												key={account._id}
												onChoose={handleSelectAccount}
												value={`${account.name}-${account.accountTypeName}`}
											>
												<Check
													className={`mr-2 h-4 w-4 ${
														selectedAccountId === account._id
															? "opacity-100"
															: "opacity-0"
													}`}
												/>
												<div className="flex w-full min-w-0 items-center justify-between gap-2">
													<div className="flex min-w-0 items-center gap-2">
														<span
															className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted"
															style={
																account.accountTypeColor
																	? { color: account.accountTypeColor }
																	: undefined
															}
														>
															<AccountTypeIcon
																iconKey={account.accountTypeIcon}
															/>
														</span>
														<div className="flex min-w-0 flex-col">
															<span className="truncate">{account.name}</span>
															<span className="text-muted-foreground text-xs">
																{account.accountTypeName} ·{" "}
																{account.accountTypeBalanceNature ===
																"liability"
																	? "Money owed"
																	: "Money available"}
															</span>
														</div>
													</div>
													<span className="shrink-0 text-muted-foreground text-xs tabular-nums">
														{formatCurrency(account.currentBalance)}
													</span>
												</div>
											</ExpenseOption>
										))}
									</CommandGroup>
								) : null}

								{filteredAccounts.length === 0 && allAccounts.length === 0 ? (
									<div className="flex flex-col items-center gap-3 px-3 py-5 text-center text-sm">
										<div>
											<p className="font-medium">No accounts yet</p>
											<p className="mt-1 text-muted-foreground text-xs">
												Add one to keep this expense connected to a balance.
											</p>
										</div>
										<Button asChild size="sm" variant="outline">
											<Link href="/accounts/new">
												<Plus data-icon="inline-start" />
												Create account
											</Link>
										</Button>
									</div>
								) : null}
								{filteredAccounts.length === 0 && allAccounts.length > 0 ? (
									<p className="px-3 py-6 text-center text-muted-foreground text-sm">
										No matching accounts.
									</p>
								) : null}
							</>
						)}
					</CommandList>
				</Command>
			</PopoverContent>
		</Popover>
	);
}

interface CategoryComboboxProps {
	categories: CategoryItem[] | undefined;
	cycle: CyclePreviewData;
	formatCurrency: (amount: number) => string;
	id: string;
	onChange: (categoryId: string) => void;
	selectedCategoryId: string;
	types: CategoryTypeItem[] | undefined;
}

function CategoryCombobox({
	id,
	cycle,
	categories,
	types,
	selectedCategoryId,
	onChange,
	formatCurrency,
}: CategoryComboboxProps) {
	const router = useRouter();
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");

	const normalizedQuery = query.trim().toLowerCase();
	const allCategories = categories || [];
	const filteredCategories = useMemo(() => {
		if (normalizedQuery.length === 0) {
			return allCategories;
		}
		return allCategories.filter((category) =>
			category.name.toLowerCase().includes(normalizedQuery)
		);
	}, [allCategories, normalizedQuery]);

	const selectedCategory = useMemo(
		() => allCategories.find((category) => category._id === selectedCategoryId),
		[allCategories, selectedCategoryId]
	);

	const grouped = useMemo(() => {
		const byType = new Map<string, CategoryItem[]>();
		const untyped: CategoryItem[] = [];

		for (const category of filteredCategories) {
			if (category.categoryTypeId) {
				const typeId = category.categoryTypeId;
				if (!byType.has(typeId)) {
					byType.set(typeId, []);
				}
				byType.get(typeId)?.push(category);
				continue;
			}
			untyped.push(category);
		}

		return { byType, untyped };
	}, [filteredCategories]);

	const hasAnyResults = filteredCategories.length > 0;

	const handleSelectCategory = useCallback(
		(categoryId: string) => {
			onChange(categoryId);
			setOpen(false);
		},
		[onChange]
	);
	const createCategory = useCallback(() => {
		setOpen(false);
		router.push(`/categories/new?id=${cycle._id}`);
	}, [router, cycle._id]);

	return (
		<Popover onOpenChange={setOpen} open={open}>
			<PopoverTrigger asChild>
				<Button
					aria-expanded={open}
					className="w-full justify-between"
					id={id}
					role="combobox"
					type="button"
					variant="outline"
				>
					<span className="inline-flex max-w-[85%] items-center gap-2 truncate">
						<span>{selectedCategory?.icon || "❓"}</span>
						<span className="truncate">
							{selectedCategory?.name ??
								getCategoryPlaceholder(selectedCategoryId, categories)}
						</span>
					</span>
					<ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
				</Button>
			</PopoverTrigger>
			<PopoverContent
				align="start"
				className="w-[--radix-popover-trigger-width] p-0"
			>
				<Command shouldFilter={false}>
					<CommandInput
						onValueChange={setQuery}
						placeholder="Search categories..."
						value={query}
					/>
					<CommandList onWheel={stopWheel}>
						<div className="border-b px-3 py-2 text-muted-foreground text-xs">
							Type to search. Can&apos;t find one? Create a new category.
						</div>
						{categories === undefined ? (
							<div className="space-y-2 p-3">
								<div className="h-4 animate-pulse rounded bg-muted" />
								<div className="h-4 w-2/3 animate-pulse rounded bg-muted" />
							</div>
						) : (
							<>
								<CommandGroup heading="General">
									<ExpenseOption
										itemId={""}
										onChoose={handleSelectCategory}
										value="uncategorized"
									>
										<Check
											className={`mr-2 h-4 w-4 ${
												selectedCategoryId ? "opacity-0" : "opacity-100"
											}`}
										/>
										<div className="flex items-center gap-2">
											<span>❓</span>
											<span>Uncategorized</span>
										</div>
									</ExpenseOption>
								</CommandGroup>

								{types?.map((type) => {
									const typeCategories = grouped.byType.get(type._id);
									if (!typeCategories || typeCategories.length === 0) {
										return null;
									}

									return (
										<CommandGroup heading={type.name} key={type._id}>
											{typeCategories.map((category) => (
												<ExpenseOption
													itemId={category._id}
													key={category._id}
													onChoose={handleSelectCategory}
													value={category.name}
												>
													<Check
														className={`mr-2 h-4 w-4 ${
															selectedCategoryId === category._id
																? "opacity-100"
																: "opacity-0"
														}`}
													/>
													<div className="flex w-full min-w-0 items-center justify-between gap-2">
														<div className="flex min-w-0 items-center gap-2">
															<span>{category.icon || "📦"}</span>
															<span className="truncate">{category.name}</span>
														</div>
														{category.plannedAmount !== undefined && (
															<span className="shrink-0 text-muted-foreground text-xs tabular-nums">
																{formatCurrency(category.plannedAmount)}
															</span>
														)}
													</div>
												</ExpenseOption>
											))}
										</CommandGroup>
									);
								})}

								{grouped.untyped.length > 0 && (
									<CommandGroup heading="Other">
										{grouped.untyped.map((category) => (
											<ExpenseOption
												itemId={category._id}
												key={category._id}
												onChoose={handleSelectCategory}
												value={category.name}
											>
												<Check
													className={`mr-2 h-4 w-4 ${
														selectedCategoryId === category._id
															? "opacity-100"
															: "opacity-0"
													}`}
												/>
												<div className="flex w-full min-w-0 items-center justify-between gap-2">
													<div className="flex min-w-0 items-center gap-2">
														<span>{category.icon || "📦"}</span>
														<span className="truncate">{category.name}</span>
													</div>
													{category.plannedAmount !== undefined && (
														<span className="shrink-0 text-muted-foreground text-xs tabular-nums">
															{formatCurrency(category.plannedAmount)}
														</span>
													)}
												</div>
											</ExpenseOption>
										))}
									</CommandGroup>
								)}

								{!hasAnyResults && (
									<CommandEmpty>
										{normalizedQuery.length > 0
											? "No matching categories."
											: "No categories in this cycle yet."}
									</CommandEmpty>
								)}

								<CommandGroup heading="Actions">
									<CommandItem
										onSelect={createCategory}
										value="create-new-category"
									>
										<Plus className="mr-2 h-4 w-4" />
										Create new category
									</CommandItem>
								</CommandGroup>
							</>
						)}
					</CommandList>
				</Command>
			</PopoverContent>
		</Popover>
	);
}

function CyclePreview({
	cycle,
	hasDate,
}: {
	cycle: CyclePreviewData | null | undefined;
	hasDate: boolean;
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
						{hasDate ? "Will be added to" : "Choose a day in"}{" "}
						<span className="text-foreground">{cycle.name}</span>
					</p>
					{Boolean(isActive) && (
						// On a phone it would push the name onto a second line.
						<Badge className="text-xs max-sm:hidden" variant="secondary">
							Active
						</Badge>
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
