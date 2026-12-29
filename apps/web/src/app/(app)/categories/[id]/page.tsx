"use client";

import { api } from "@spendly/backend/convex/_generated/api";
import type { Doc, Id } from "@spendly/backend/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import {
	ChevronLeft,
	Ellipsis,
	Eye,
	EyeOff,
	Pencil,
	Plus,
	Receipt,
	Trash2,
} from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useCallback, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AdjacentLink } from "@/components/adjacent-link";
import { BudgetSummary } from "@/components/budget-summary";
import { CategoryForm } from "@/components/category-form";
import { ExpenseForm } from "@/components/expense-form";
import { ExpenseList } from "@/components/expense-list";
import { Loader } from "@/components/loader";
import { StatusBadge } from "@/components/status-badge";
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
import { ButtonGroup } from "@/components/ui/button-group";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrency } from "@/hooks/use-currency";
import {
	describePace,
	getAdjacentCycles,
	getCyclePeriod,
} from "@/lib/cycle-dates";

interface HistoricalSpent {
	amount: number;
	cycleName: string;
}

interface CategoryDetailRecord {
	categoryTypeId?: Id<"category_types"> | null;
	cycleId: Id<"expense_cycles">;
	icon?: string | null;
	isHidden?: boolean;
	name: string;
	plannedAmount?: number | null;
}

type CategoryExpenses = NonNullable<
	Awaited<ReturnType<typeof useQuery<typeof api.expenses.list>>>
>;

function CategoryNotFoundState() {
	return (
		<div className="flex h-full flex-col items-center justify-center space-y-4">
			<h1 className="font-bold text-2xl">Category not found</h1>
			<Button asChild>
				<Link href="/cycles">Back to Cycles</Link>
			</Button>
		</div>
	);
}

/** As tall as the page it stands in for, so that nothing moves. */
function CategoryDetailLoading() {
	return (
		<div className="@container flex flex-col gap-8 py-3">
			<div className="flex @2xl:flex-row flex-col @2xl:items-center @2xl:justify-between gap-6">
				<div className="flex items-center gap-4">
					<Skeleton className="size-9 rounded-md" />
					<div className="flex flex-col gap-2">
						<Skeleton className="h-8 w-52" />
						<Skeleton className="h-4 w-32" />
					</div>
				</div>
				<Skeleton className="h-28 w-full @2xl:w-88" />
			</div>
			<div className="flex flex-col gap-4">
				<Skeleton className="h-9 w-32" />
				<Skeleton className="h-64 rounded-md" />
			</div>
		</div>
	);
}

const normalizeName = (name: string) => name.trim().toLowerCase();

/** The category of the same name in another cycle; each cycle has its own. */
function useCategoryInCycle(
	cycle: { _id: Id<"expense_cycles">; name: string } | undefined,
	name: string | undefined
) {
	const categories = useQuery(
		api.categories.list,
		cycle && name ? { cycleId: cycle._id } : "skip"
	);
	const match =
		name &&
		categories?.find(
			(category) => normalizeName(category.name) === normalizeName(name)
		);
	return cycle && match
		? {
				href: `/categories/${match._id}` as Route,
				title: `${match.name} in ${cycle.name}`,
			}
		: undefined;
}

function getHistoricalSpentValue(
	historicalStats:
		| {
				cycleName: string;
				stats: Record<string, number>;
		  }
		| undefined
		| null,
	categoryName: string
) {
	if (!historicalStats) {
		return;
	}

	const amount = historicalStats.stats[categoryName];
	return amount === undefined
		? undefined
		: {
				amount,
				cycleName: historicalStats.cycleName,
			};
}

async function deleteCategoryAndRedirect({
	categoryId,
	cycleId,
	removeCategory,
	router,
	setIsDeleting,
}: {
	categoryId: Id<"categories">;
	cycleId: Id<"expense_cycles">;
	removeCategory: (args: { categoryId: Id<"categories"> }) => Promise<unknown>;
	router: ReturnType<typeof useRouter>;
	setIsDeleting: (value: boolean) => void;
}) {
	try {
		setIsDeleting(true);
		const result = (await removeCategory({ categoryId })) as {
			affectedExpenses: number;
		};
		if (result.affectedExpenses > 0) {
			toast.success(
				`Category deleted. ${result.affectedExpenses} expenses moved to Uncategorized.`
			);
		} else {
			toast.success("Category deleted");
		}
		router.push(`/cycles/${cycleId}`);
	} catch {
		setIsDeleting(false);
		toast.error("Failed to delete category");
	}
}

async function toggleCategoryVisibility({
	category,
	categoryId,
	isDeleting,
	updateCategory,
}: {
	category: CategoryDetailRecord | null;
	categoryId: Id<"categories">;
	isDeleting: boolean;
	updateCategory: (args: {
		id: Id<"categories">;
		isHidden: boolean;
	}) => Promise<unknown>;
}) {
	if (!category || isDeleting) {
		return;
	}

	try {
		await updateCategory({
			id: categoryId,
			isHidden: !category.isHidden,
		});
		toast.success(
			category.isHidden
				? "Category now visible on dashboard"
				: "Category hidden from dashboard"
		);
	} catch {
		toast.error("Failed to update visibility");
	}
}

type CategoryDialog = "delete" | "edit";

/** Changes to the category itself, rather than to the money spent in it. */
function CategoryMenu({
	category,
	categoryId,
	hasExpenses,
	historicalSpent,
	onDelete,
	onToggleVisibility,
}: {
	category: CategoryDetailRecord;
	categoryId: Id<"categories">;
	hasExpenses: boolean;
	historicalSpent?: HistoricalSpent;
	onDelete: () => void;
	onToggleVisibility: () => void;
}) {
	const [dialog, setDialog] = useState<CategoryDialog>();
	const trigger = useRef<HTMLButtonElement>(null);
	const openEditor = useCallback(() => setDialog("edit"), []);
	const confirmDelete = useCallback(() => setDialog("delete"), []);
	const close = useCallback(() => setDialog(undefined), []);
	const changeOpen = useCallback(
		(open: boolean) => {
			if (!open) {
				close();
			}
		},
		[close]
	);
	const focusTrigger = useCallback((event: Event) => {
		event.preventDefault();
		trigger.current?.focus();
	}, []);
	return (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button
						aria-label="More actions"
						ref={trigger}
						size="icon-sm"
						variant="outline"
					>
						<Ellipsis />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end">
					<DropdownMenuGroup>
						<DropdownMenuItem onSelect={openEditor}>
							<Pencil />
							Edit category
						</DropdownMenuItem>
						<DropdownMenuItem onSelect={onToggleVisibility}>
							{category.isHidden ? <Eye /> : <EyeOff />}
							{category.isHidden ? "Show on dashboard" : "Hide from dashboard"}
						</DropdownMenuItem>
						<DropdownMenuItem onSelect={confirmDelete} variant="destructive">
							<Trash2 />
							Delete
						</DropdownMenuItem>
					</DropdownMenuGroup>
				</DropdownMenuContent>
			</DropdownMenu>
			<Dialog onOpenChange={changeOpen} open={dialog === "edit"}>
				<DialogContent
					className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
					onCloseAutoFocus={focusTrigger}
				>
					<DialogHeader>
						<DialogTitle>Edit Category: {category.name}</DialogTitle>
					</DialogHeader>
					<CategoryForm
						categoryId={categoryId}
						cycleId={category.cycleId}
						defaultValues={{
							categoryTypeId: category.categoryTypeId ?? undefined,
							icon: category.icon ?? undefined,
							name: category.name,
							plannedAmount: category.plannedAmount ?? undefined,
						}}
						historicalSpent={historicalSpent}
						onSuccess={close}
					/>
				</DialogContent>
			</Dialog>
			<AlertDialog onOpenChange={changeOpen} open={dialog === "delete"}>
				<AlertDialogContent onCloseAutoFocus={focusTrigger}>
					<AlertDialogHeader>
						<AlertDialogTitle>Delete {category.name}?</AlertDialogTitle>
						<AlertDialogDescription>
							This cannot be undone.
							{hasExpenses
								? " Its expenses are kept and become Uncategorized."
								: null}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction onClick={onDelete} variant="destructive">
							Delete category
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);
}

/** The budget, next to what the cycle before cost and the time left. */
function CategoryBudget({
	cycle,
	lastSpent,
	planned,
	spent,
}: {
	cycle: Doc<"expense_cycles"> | undefined;
	lastSpent: number | undefined;
	planned: number;
	spent: number;
}) {
	const { format } = useCurrency();
	return (
		<BudgetSummary
			comparison={
				lastSpent === undefined ? undefined : `${format(lastSpent)} last cycle`
			}
			format={format}
			isPlanOnly={
				spent === 0 &&
				cycle !== undefined &&
				getCyclePeriod(cycle) === "upcoming"
			}
			note={cycle && describePace(cycle, planned - spent, format)}
			planned={planned}
			spent={spent}
		/>
	);
}

function CategoryExpensesSection({
	categoryId,
	categoryName,
	cycle,
	expenses,
}: {
	categoryId: Id<"categories">;
	categoryName: string;
	cycle: Doc<"expense_cycles"> | undefined;
	expenses: CategoryExpenses;
}) {
	const scope = useMemo(() => ({ categoryId }), [categoryId]);
	const [isAdding, setIsAdding] = useState(false);
	const finishAdding = useCallback(() => setIsAdding(false), []);
	return (
		<section className="flex flex-col gap-4">
			<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
				<h2 className="font-bold text-xl tracking-tight">Expenses</h2>
				<Dialog onOpenChange={setIsAdding} open={isAdding}>
					<DialogTrigger asChild>
						<Button>
							<Plus data-icon="inline-start" />
							Add expense
						</Button>
					</DialogTrigger>
					<DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
						<DialogHeader>
							<DialogTitle>Add Expense to {categoryName}</DialogTitle>
						</DialogHeader>
						<ExpenseForm
							cycleId={
								cycle && getCyclePeriod(cycle) !== "current"
									? cycle._id
									: undefined
							}
							defaultValues={{ categoryId }}
							onSuccess={finishAdding}
						/>
					</DialogContent>
				</Dialog>
			</div>
			{expenses.length > 0 ? (
				<ExpenseList
					limitNotice="Showing up to 500 of the most recently added expenses. Amounts spent and left cover these expenses only."
					path={`/categories/${categoryId}`}
					scope={scope}
				/>
			) : (
				<EmptyState
					description="Expenses in this category will appear here."
					icon={<Receipt className="size-7" />}
					title="No expenses yet"
				/>
			)}
		</section>
	);
}

export default function CategoryDetailPage({
	params,
}: {
	params: Promise<{ id: string }>;
}) {
	const { id } = use(params);
	const categoryId = id as Id<"categories">;
	const router = useRouter();
	const [isDeleting, setIsDeleting] = useState(false);

	const category = useQuery(
		api.categories.get,
		isDeleting ? "skip" : { id: categoryId }
	);
	const updateCategory = useMutation(api.categories.update);
	const removeCategory = useMutation(api.categories.remove);
	const categoryTypes = useQuery(api.categories.listTypes);

	const cycles = useQuery(api.cycles.list);
	const cycle = cycles?.find(({ _id }) => _id === category?.cycleId);
	const { nextCycle, previousCycle } = getAdjacentCycles(
		cycles ?? [],
		category?.cycleId ?? ""
	);
	const previous = useCategoryInCycle(previousCycle, category?.name);
	const next = useCategoryInCycle(nextCycle, category?.name);

	const historicalStats = useQuery(
		api.aggregations.getHistoricalCategoryStats,
		category?.cycleId ? { currentCycleId: category.cycleId } : "skip"
	);

	const expenses = useQuery(
		api.expenses.list,
		isDeleting ? "skip" : { categoryId }
	);

	const categoryType = useMemo(() => {
		if (!(category && categoryTypes) || isDeleting) {
			return null;
		}
		return categoryTypes.find((t) => t._id === category.categoryTypeId) || null;
	}, [category, categoryTypes, isDeleting]);

	const totalSpent = useMemo(
		() => expenses?.reduce((acc, curr) => acc + curr.amount, 0) || 0,
		[expenses]
	);

	const cycleId = category?.cycleId;
	const handleDelete = useCallback(() => {
		if (cycleId) {
			deleteCategoryAndRedirect({
				categoryId,
				cycleId,
				removeCategory,
				router,
				setIsDeleting,
			});
		}
	}, [categoryId, cycleId, removeCategory, router]);
	const handleVisibility = useCallback(
		() =>
			toggleCategoryVisibility({
				category: category ?? null,
				categoryId,
				isDeleting,
				updateCategory,
			}),
		[category, categoryId, isDeleting, updateCategory]
	);

	if (isDeleting) {
		return <Loader />;
	}

	if (category === null) {
		return <CategoryNotFoundState />;
	}

	// All of it, or the header would fill in piece by piece.
	if (
		category === undefined ||
		categoryTypes === undefined ||
		cycles === undefined ||
		expenses === undefined ||
		historicalStats === undefined
	) {
		return <CategoryDetailLoading />;
	}

	const historicalSpent = getHistoricalSpentValue(
		historicalStats,
		category.name
	);
	const typeColor = categoryType?.color;
	return (
		<div className="@container flex flex-col gap-8 py-3">
			<header className="flex @2xl:flex-row flex-col @2xl:items-center @2xl:justify-between gap-6">
				<div className="flex min-w-0 items-start gap-2 sm:items-center sm:gap-4">
					<Button asChild size="icon" variant="ghost">
						<Link
							aria-label={`Back to ${cycle?.name ?? "its cycle"}`}
							href={`/cycles/${category.cycleId}`}
						>
							<ChevronLeft />
						</Link>
					</Button>
					<div
						className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-muted text-xl max-sm:hidden"
						style={
							typeColor ? { backgroundColor: `${typeColor}15` } : undefined
						}
					>
						{category.icon || "📦"}
					</div>
					<div className="min-w-0 max-sm:flex-1">
						<div className="flex items-start gap-3 max-sm:justify-between">
							<h1 className="wrap-break-word min-w-0 font-bold text-2xl tracking-tight sm:text-3xl">
								{category.name}
							</h1>
							<div className="flex shrink-0 gap-2 sm:mt-0.5">
								<ButtonGroup>
									<AdjacentLink
										direction="previous"
										href={previous?.href}
										label="Previous cycle"
										title={previous?.title}
									/>
									<AdjacentLink
										direction="next"
										href={next?.href}
										label="Next cycle"
										title={next?.title}
									/>
								</ButtonGroup>
								<CategoryMenu
									category={category}
									categoryId={categoryId}
									hasExpenses={expenses.length > 0}
									historicalSpent={historicalSpent}
									onDelete={handleDelete}
									onToggleVisibility={handleVisibility}
								/>
							</div>
						</div>
						<div className="flex flex-wrap items-center gap-2 text-muted-foreground text-sm">
							<p>
								{categoryType ? (
									<span style={typeColor ? { color: typeColor } : undefined}>
										{categoryType.name}
									</span>
								) : null}
								{categoryType && cycle ? " · " : null}
								{cycle ? (
									<Link
										className="underline-offset-4 hover:text-foreground hover:underline"
										href={`/cycles/${category.cycleId}`}
									>
										{cycle.name}
									</Link>
								) : null}
							</p>
							{category.isHidden ? <StatusBadge status="hidden" /> : null}
						</div>
					</div>
				</div>

				<CategoryBudget
					cycle={cycle}
					lastSpent={historicalSpent?.amount}
					planned={category.plannedAmount ?? 0}
					spent={totalSpent}
				/>
			</header>

			<CategoryExpensesSection
				categoryId={categoryId}
				categoryName={category.name}
				cycle={cycle}
				expenses={expenses}
			/>
		</div>
	);
}
