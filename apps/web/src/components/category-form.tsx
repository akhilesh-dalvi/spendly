"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Doc, Id } from "@spendly/backend/convex/_generated/dataModel";
import { useForm } from "@tanstack/react-form";
import { useMutation, useQuery } from "convex/react";
import { AlertCircle, Plus, Save, X } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { CategoryTypeModal } from "@/components/category-type-modal";
import { EmojiPicker } from "@/components/emoji-picker";
import { SubmitButton } from "@/components/submit-button";
import { Button } from "@/components/ui/button";
import { CurrencyInput } from "@/components/ui/currency-input";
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
import { cn } from "@/lib/utils";

interface CategoryFormProps {
	categoryId?: Id<"categories">;
	cycleId: Id<"expense_cycles">;
	defaultValues?: Partial<{
		name: string;
		categoryTypeId: string;
		plannedAmount: number;
		icon: string;
	}>;
	historicalSpent?: {
		amount: number;
		cycleName: string;
	};
	onSuccess?: () => void;
}

const createCategoryRow = (
	values?: Partial<{
		name: string;
		categoryTypeId: string;
		plannedAmount: number;
		icon: string;
	}>,
	clientId: string = crypto.randomUUID()
) => ({
	categoryTypeId: values?.categoryTypeId ?? "",
	clientId,
	icon: values?.icon ?? "📦",
	name: values?.name ?? "",
	plannedAmount: values?.plannedAmount,
});

type CategoryRow = ReturnType<typeof createCategoryRow>;

const normalizeName = (name: string) => name.trim().toLowerCase();

const isBlankRow = (row: CategoryRow) =>
	!(row.name.trim() || row.categoryTypeId) && row.plannedAmount === undefined;

/** What is wrong with each row's name, by the row's id. */
function getNameErrors(rows: CategoryRow[], takenNames: string[]) {
	const taken = new Set(takenNames);
	const errors: Record<string, string> = {};
	for (const row of rows) {
		const name = normalizeName(row.name);
		if (!name) {
			errors[row.clientId] = "Enter a name.";
		} else if (taken.has(name)) {
			errors[row.clientId] = `This cycle already has ${row.name.trim()}.`;
		}
		taken.add(name);
	}
	return errors;
}

const getAddLabel = (rows: CategoryRow[]) =>
	rows.filter(({ name }) => name.trim()).length > 1
		? "Add Categories"
		: "Add Category";

/** What to save of an existing category; null takes away what it had. */
function getChanges(
	row: CategoryRow,
	saved: CategoryFormProps["defaultValues"]
) {
	const typeId = row.categoryTypeId as Id<"category_types"> | "";
	return {
		categoryTypeId: typeId || (saved?.categoryTypeId ? null : undefined),
		icon: row.icon,
		name: row.name.trim(),
		plannedAmount:
			row.plannedAmount ??
			(saved?.plannedAmount === undefined ? undefined : null),
	};
}

interface CategoryRowFieldsProps {
	autoFocus: boolean;
	canRemove: boolean;
	category: CategoryRow;
	categoryTypes: Doc<"category_types">[] | undefined;
	historicalSpent?: CategoryFormProps["historicalSpent"];
	index: number;
	nameError?: string;
	onRemove: (id: string) => void;
	onUpdate: (id: string, updates: Partial<CategoryRow>) => void;
	setTypeDialogIndex: (index: number | null) => void;
	typeDialogIndex: number | null;
}

function CategoryRowFields({
	category,
	categoryTypes,
	canRemove,
	autoFocus,
	index,
	historicalSpent,
	nameError,
	typeDialogIndex,
	setTypeDialogIndex,
	onUpdate,
	onRemove,
}: CategoryRowFieldsProps) {
	const { currency, format: formatCurrency } = useCurrency();
	const iconId = useId();
	const nameId = useId();
	const typeId = useId();
	const plannedAmountId = useId();
	const update = useCallback(
		(updates: Partial<CategoryRow>) => onUpdate(category.clientId, updates),
		[onUpdate, category.clientId]
	);
	const remove = useCallback(
		() => onRemove(category.clientId),
		[onRemove, category.clientId]
	);
	const changeIcon = useCallback((icon: string) => update({ icon }), [update]);
	const changeName = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			update({ name: event.target.value }),
		[update]
	);
	const changeType = useCallback(
		(categoryTypeId: string) => update({ categoryTypeId }),
		[update]
	);
	const selectType = useCallback(
		(value: string) => changeType(value === "none" ? "" : value),
		[changeType]
	);
	const changeTypeDialog = useCallback(
		(open: boolean) => setTypeDialogIndex(open ? index : null),
		[setTypeDialogIndex, index]
	);
	const openTypeDialog = useCallback(
		() => setTypeDialogIndex(index),
		[setTypeDialogIndex, index]
	);
	const useHistoricalAmount = useCallback(() => {
		if (historicalSpent) {
			update({ plannedAmount: historicalSpent.amount });
		}
	}, [update, historicalSpent]);
	const changeAmount = useCallback(
		(plannedAmount: number | undefined) => update({ plannedAmount }),
		[update]
	);
	return (
		<div
			className={cn(
				"relative flex flex-col gap-5",
				// One category needs no frame to tell it from another.
				canRemove && "rounded-xl border p-4"
			)}
		>
			{Boolean(canRemove) && (
				<Button
					aria-label={`Remove ${category.name.trim() || "this category"}`}
					className="absolute top-2 right-2 text-muted-foreground"
					onClick={remove}
					size="icon-sm"
					type="button"
					variant="ghost"
				>
					<X />
				</Button>
			)}

			<div className="flex gap-4">
				<div className="space-y-2">
					<Label htmlFor={iconId}>Icon</Label>
					<EmojiPicker
						id={iconId}
						onChange={changeIcon}
						value={category.icon}
					/>
				</div>

				<div className="flex-1 space-y-2">
					<Label htmlFor={nameId}>Name</Label>
					<Input
						aria-describedby={nameError ? `${nameId}-error` : undefined}
						aria-invalid={nameError !== undefined}
						autoFocus={autoFocus}
						id={nameId}
						onChange={changeName}
						placeholder="Category name"
						value={category.name}
					/>
					{nameError === undefined ? null : (
						<p
							className="flex items-center gap-1 text-destructive text-sm"
							id={`${nameId}-error`}
							role="alert"
						>
							<AlertCircle className="size-3" />
							{nameError}
						</p>
					)}
				</div>
			</div>

			<div className="space-y-2">
				<Label htmlFor={typeId}>Type</Label>
				<CategoryTypeModal
					existingTypeNames={categoryTypes?.map((t) => t.name)}
					onOpenChange={changeTypeDialog}
					onSuccess={changeType}
					open={typeDialogIndex === index}
				/>
				<Select
					onValueChange={selectType}
					value={category.categoryTypeId || "none"}
				>
					<SelectTrigger className="w-full" id={typeId}>
						<SelectValue placeholder="Select type" />
					</SelectTrigger>
					<SelectContent className="max-h-[200px] overflow-y-auto">
						<div className="border-b p-1">
							<Button
								className="flex h-9 w-full items-center justify-start gap-2 rounded-sm px-2 text-sm transition-colors hover:bg-accent hover:text-accent-foreground"
								onClick={openTypeDialog}
								type="button"
								variant="ghost"
							>
								<Plus className="h-4 w-4" />
								<span>New type</span>
							</Button>
						</div>
						<SelectItem value="none">
							<span className="text-muted-foreground">No type</span>
						</SelectItem>
						{categoryTypes?.map((type) => (
							<SelectItem key={type._id} value={type._id}>
								<div className="flex items-center gap-2">
									{Boolean(type.color) && (
										<div
											className="h-2 w-2 rounded-full"
											style={{ backgroundColor: type.color }}
										/>
									)}
									{type.name}
								</div>
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</div>

			<div className="space-y-2">
				<div className="flex items-center justify-between">
					<Label htmlFor={plannedAmountId}>Planned amount</Label>
					{historicalSpent && index === 0 && (
						<button
							className="font-medium text-primary text-xs transition-all hover:underline"
							onClick={useHistoricalAmount}
							type="button"
						>
							Use last cycle ({formatCurrency(historicalSpent.amount)})
						</button>
					)}
				</div>
				<span className="sr-only" id={`${plannedAmountId}-currency`}>
					Planned amount in {currency}
				</span>
				<CurrencyInput
					aria-describedby={`${plannedAmountId}-currency`}
					currency={currency}
					id={plannedAmountId}
					onChange={changeAmount}
					placeholder="0.00"
					value={category.plannedAmount}
				/>
			</div>
		</div>
	);
}

function CategorySuggestion({
	category,
	onAdd,
}: {
	category: Doc<"categories">;
	onAdd: (category: Doc<"categories">) => void;
}) {
	const add = useCallback(() => onAdd(category), [onAdd, category]);
	return (
		<Button
			className="h-8 gap-1.5 rounded-full border-dashed px-3 text-xs"
			onClick={add}
			type="button"
			variant="outline"
		>
			{category.icon ?? "📦"} {category.name}
		</Button>
	);
}

/** What the last cycle had and this one does not, one tap away. */
function CategorySuggestions({
	added,
	onAdd,
	previous,
}: {
	added: CategoryRow[];
	onAdd: (category: Doc<"categories">) => void;
	previous: Doc<"categories">[] | undefined;
}) {
	const addedNames = new Set(added.map(({ name }) => normalizeName(name)));
	const suggestions = (previous ?? []).filter(
		({ name }) => !addedNames.has(normalizeName(name))
	);
	return suggestions.length > 0 ? (
		<div className="flex flex-col gap-3">
			<p className="font-medium text-sm">From the last cycle</p>
			<div className="flex flex-wrap gap-2">
				{suggestions.map((category) => (
					<CategorySuggestion
						category={category}
						key={category._id}
						onAdd={onAdd}
					/>
				))}
			</div>
		</div>
	) : null;
}

export function CategoryForm({
	cycleId,
	onSuccess,
	categoryId,
	historicalSpent,
	defaultValues,
}: CategoryFormProps) {
	const createCategory = useMutation(api.categories.create);
	const updateCategory = useMutation(api.categories.update);
	const categoryTypes = useQuery(api.categories.listTypes);
	const previousCycleCategories = useQuery(
		api.categories.listPreviousCycleUnused,
		{ currentCycleId: cycleId }
	);
	const cycleCategories = useQuery(api.categories.list, { cycleId });
	const isEditing = Boolean(categoryId);
	// A new id on every render would replace the fields someone is typing in.
	const [firstRowId] = useState(() => crypto.randomUUID());
	const [nameErrors, setNameErrors] = useState<Record<string, string>>({});
	const [typeDialogIndex, setTypeDialogIndex] = useState<number | null>(null);

	const form = useForm({
		defaultValues: {
			categories: [createCategoryRow(defaultValues, firstRowId)],
		},
		onSubmit: async ({ value }) => {
			const rows = value.categories.filter((row) => !isBlankRow(row));
			const savedName = normalizeName(defaultValues?.name ?? "");
			const errors = getNameErrors(
				rows,
				(cycleCategories ?? [])
					.map(({ name }) => normalizeName(name))
					// Keeping its name is fine, even if another category shares it.
					.filter((name) => !(isEditing && name === savedName))
			);
			setNameErrors(errors);
			if (Object.keys(errors).length > 0) {
				return;
			}
			try {
				if (isEditing && categoryId) {
					const [val] = rows;

					await updateCategory({
						id: categoryId,
						...getChanges(val, defaultValues),
					});
					toast.success("Category updated");
				} else {
					await Promise.all(
						rows.map((val) => {
							const resolvedTypeId = val.categoryTypeId
								? (val.categoryTypeId as Id<"category_types">)
								: undefined;
							return createCategory({
								categoryTypeId: resolvedTypeId,
								cycleId,
								icon: val.icon,
								name: val.name.trim(),
								plannedAmount: val.plannedAmount,
							});
						})
					);
					toast.success(
						rows.length > 1
							? "Categories added successfully"
							: "Category added successfully"
					);
				}

				form.reset();
				onSuccess?.();
			} catch (error) {
				console.error(error);
				toast.error(
					isEditing ? "Failed to update category" : "Failed to add categories"
				);
			}
		},
	});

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
	const updateRow = useCallback(
		(clientId: string, updates: Partial<CategoryRow>) => {
			if ("name" in updates) {
				setNameErrors(({ [clientId]: _fixed, ...others }) => others);
			}
			form.setFieldValue("categories", (rows) =>
				rows.map((row) =>
					row.clientId === clientId ? { ...row, ...updates } : row
				)
			);
		},
		[form]
	);
	const removeRow = useCallback(
		(clientId: string) => {
			form.setFieldValue("categories", (rows) =>
				rows.filter((row) => row.clientId !== clientId)
			);
		},
		[form]
	);
	const addRow = useCallback(
		() =>
			form.setFieldValue("categories", (rows) => [
				...rows,
				createCategoryRow(),
			]),
		[form]
	);
	const addSuggestion = useCallback(
		(cat: Doc<"categories">) => {
			const newCat = createCategoryRow({
				categoryTypeId: cat.categoryTypeId ?? "",
				icon: cat.icon ?? "📦",
				name: cat.name,
				plannedAmount: cat.plannedAmount,
			});
			form.setFieldValue("categories", (rows) => {
				const emptyIndex = rows.findIndex(
					(row) =>
						!row.name &&
						(row.plannedAmount === undefined || row.plannedAmount === 0)
				);
				return emptyIndex === -1
					? [...rows, newCat]
					: rows.map((row, index) => (index === emptyIndex ? newCat : row));
			});
		},
		[form]
	);
	const selectSubmission = useCallback(
		(state: {
			isSubmitting: boolean;
			values: { categories: CategoryRow[] };
		}) => ({ isSubmitting: state.isSubmitting, values: state.values }),
		[]
	);

	return (
		<div>
			<form className="space-y-6" onSubmit={handleSubmit}>
				<form.Field name="categories">
					{(field) => (
						<div className="flex flex-col gap-4">
							{field.state.value.map((category, index) => (
								<CategoryRowFields
									autoFocus={index === field.state.value.length - 1}
									canRemove={!isEditing && field.state.value.length > 1}
									category={category}
									categoryTypes={categoryTypes}
									historicalSpent={historicalSpent}
									index={index}
									key={category.clientId}
									nameError={nameErrors[category.clientId]}
									onRemove={removeRow}
									onUpdate={updateRow}
									setTypeDialogIndex={setTypeDialogIndex}
									typeDialogIndex={typeDialogIndex}
								/>
							))}

							{!isEditing && (
								<Button
									className="w-full border-dashed"
									onClick={addRow}
									type="button"
									variant="outline"
								>
									<Plus className="mr-2 h-4 w-4" />
									Add another category
								</Button>
							)}
						</div>
					)}
				</form.Field>

				<form.Subscribe selector={selectSubmission}>
					{({ values: { categories }, isSubmitting }) => (
						<>
							{isEditing ? null : (
								<CategorySuggestions
									added={categories}
									onAdd={addSuggestion}
									previous={previousCycleCategories}
								/>
							)}
							<SubmitButton
								busyLabel={isEditing ? "Saving..." : "Adding..."}
								icon={isEditing ? Save : Plus}
								isDisabled={!categories.some(({ name }) => name.trim())}
								isSubmitting={isSubmitting}
								label={isEditing ? "Save Changes" : getAddLabel(categories)}
							/>
						</>
					)}
				</form.Subscribe>
			</form>
		</div>
	);
}
