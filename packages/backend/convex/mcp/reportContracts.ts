import { z } from "zod";
import { trustedHttpsUrl } from "./config";
import { cycleDateSchema } from "./cycleContracts";
import {
	CYCLE_MONEY_REVIEW_LIMIT,
	cycleMoneyCurrencySchema,
	ownerCycleConfirmationSchema,
} from "./cycleMoneyReviewContracts";
import { listExpensesSchema } from "./expenseReadContracts";

const id = z.string().min(1).max(200);
const name = z
	.string()
	.min(1)
	.max(200)
	.refine((value) => value.trim().length > 0);
const currency = cycleMoneyCurrencySchema;
const pageInput = {
	cursor: z.string().min(1).max(8192).nullable().optional(),
	limit: z.number().int().min(1).max(50).default(20),
	referenceDate: cycleDateSchema.optional(),
};
const breakdownInput = {
	...pageInput,
	budgetStatus: z
		.enum(["no_plan", "under_budget", "at_budget", "overspent"])
		.optional(),
	query: z.string().max(200).trim().min(1).optional(),
	sort: z
		.enum([
			"name_asc",
			"name_desc",
			"spent_asc",
			"spent_desc",
			"planned_asc",
			"planned_desc",
			"remaining_asc",
			"remaining_desc",
		])
		.default("name_asc"),
	sortCurrency: currency
		.optional()
		.describe(
			"Required to rank amounts/status when the complete report contains multiple currency units. Does not filter global totals."
		),
	visibility: z.enum(["all", "visible", "hidden"]).default("all"),
};
const expenseFilters = listExpensesSchema.shape;
const filteredInput = {
	accountId: expenseFilters.accountId,
	currency: expenseFilters.currency,
	fromDate: expenseFilters.fromDate,
	query: expenseFilters.query,
	tagIds: expenseFilters.tagIds,
	toDate: expenseFilters.toDate,
};
const validRange = (input: { fromDate?: string; toDate?: string }) =>
	!(input.fromDate && input.toDate) || input.fromDate < input.toDate;
export const cycleReportInputSchema = z
	.strictObject({
		...breakdownInput,
		breakdown: z.enum(["category", "type"]).default("category"),
		cycleId: id,
		recentLimit: z.union([z.literal(5), z.literal(10)]).default(5),
	})
	.refine(
		(input) => input.breakdown !== "type" || input.visibility === "all",
		"Visibility applies only to category breakdowns"
	);
export const categoryReportInputSchema = z
	.strictObject({
		categoryId: id,
		referenceDate: cycleDateSchema.optional(),
		...filteredInput,
		recentLimit: z.union([z.literal(5), z.literal(10)]).default(5),
	})
	.refine(validRange, "fromDate must precede exclusive toDate");
export const expenseReportInputSchema = z
	.strictObject({
		...filteredInput,
		categoryId: expenseFilters.categoryId,
		cursor: pageInput.cursor,
		cycleId: expenseFilters.cycleId.describe(
			"Omitted: all; null: no effective cycle. Category-only legacy expenses belong to their owned category's cycle."
		),
		includeRecent: z
			.boolean()
			.default(true)
			.describe(
				"False requests counts/totals only; activity is empty and page is null."
			),
		limit: z.union([z.literal(5), z.literal(10)]).default(10),
		referenceDate: cycleDateSchema.optional(),
		sort: expenseFilters.sort,
	})
	.refine(validRange, "fromDate must precede exclusive toDate")
	.refine(
		(input) =>
			input.includeRecent ||
			input.cursor === null ||
			input.cursor === undefined,
		"A cursor requires includeRecent"
	)
	.refine(
		(input) =>
			!input.sort.startsWith("amount_") || input.currency !== undefined,
		"Amount sorting requires currency"
	);
export const compareCyclesInputSchema = z.strictObject({
	...breakdownInput,
	cycleIds: z
		.array(id)
		.min(2)
		.max(5)
		.refine(
			(ids) => new Set(ids).size === ids.length,
			"Choose unique owned cycles"
		),
});
const count = z.number().int().nonnegative().safe();
const amount = z.number().finite().nonnegative();
const recordUrl = z
	.url()
	.max(2048)
	.refine((value) => {
		const url = trustedHttpsUrl(value);
		return url !== null && !url.search;
	});
const ref = z.strictObject({ id, name, url: recordUrl });
const group = z.strictObject({
	budgetStatus: z.enum(["no_plan", "under_budget", "at_budget", "overspent"]),
	currency,
	over: amount.nullable(),
	planCount: count,
	planned: amount.nullable(),
	progressPercent: z.number().finite().nonnegative().nullable(),
	progressState: z.enum(["no_plan", "zero_plan", "unbounded", "percentage"]),
	remaining: z.number().finite().nullable(),
	spent: amount,
});
const metrics = z.strictObject({
	categoryCount: count,
	expenseCount: count,
	groups: z.array(group).max(8),
	plannedCategoryCount: count,
	planState: z.enum(["none", "partial", "complete"]),
	unplannedCategoryCount: count,
});
const cycle = z.strictObject({
	...ref.shape,
	dateProgressPercent: z.number().finite().min(0).max(100),
	daysRemaining: count,
	durationDays: count,
	elapsedDays: count,
	endDate: cycleDateSchema,
	startDate: cycleDateSchema,
	status: z.enum(["current", "upcoming", "history"]),
});
const recent = z.strictObject({
	account: ref.nullable(),
	amount,
	category: ref.nullable(),
	currency,
	currencySource: z.literal("expense_snapshot"),
	cycle: ref.nullable(),
	date: cycleDateSchema,
	id,
	note: z.string().max(2000).nullable(),
	tags: z.array(z.strictObject({ id, name })).max(20),
	url: recordUrl,
});
const coverage = z.strictObject({
	categoriesScanned: count,
	cyclesScanned: count,
	expensesScanned: count,
	full: z.literal(true),
	limits: z.strictObject({
		categories: z.literal(1000),
		cycles: z.literal(10_000),
		expenses: z.literal(5000),
		joinedRecords: z.literal(3000),
		queryRows: z.literal(20_000),
	}),
	scope: z.literal("complete_bounded_owned_sources"),
});
const context = {
	coverage,
	dateSource: z.enum(["explicit", "user_timezone"]),
	moneySource: z.literal("persisted_expense_and_plan_snapshots_only"),
	referenceDate: cycleDateSchema,
	text: z.string().max(12_000),
	timezone: z.string().max(100).nullable(),
};
const page = z.strictObject({
	countScope: z.literal("complete_filtered_breakdown"),
	isDone: z.boolean(),
	nextCursor: pageInput.cursor.unwrap().nullable(),
	pageCount: count.max(50),
	totalRows: count,
});
const breakdownRow = z.strictObject({
	isHidden: z.boolean(),
	key: z.string().min(1).max(409),
	kind: z.enum(["category", "type", "uncategorized", "no_type"]),
	metrics,
	name,
	sourceCategoryIds: z.array(id).max(1000),
	url: recordUrl.nullable(),
});
/** An error recovery view, not a partial financial report. No money totals. */
export const cycleCurrencyReviewSchema = z
	.strictObject({
		coverage,
		cycle,
		dateSource: context.dateSource,
		missingExpenseCount: count,
		missingPlanCount: count,
		referenceDate: cycleDateSchema,
		reviewLimit: z.literal(CYCLE_MONEY_REVIEW_LIMIT),
		reviewState: z.enum(["within_record_limit", "record_limit_exceeded"]),
		reviewUrl: recordUrl.nullable(),
		text: z.string().max(2000),
		timezone: context.timezone,
	})
	.refine((review) => {
		const withinRecordLimit =
			review.missingExpenseCount + review.missingPlanCount <=
			review.reviewLimit;
		return (
			(review.reviewState === "within_record_limit") === withinRecordLimit &&
			(withinRecordLimit
				? review.reviewUrl !== null
				: review.reviewUrl === null)
		);
	}, "Over-limit reviews must not advertise an actionable review link");
export const cycleReportSchema = z
	.strictObject({
		...context,
		breakdown: z.enum(["category", "type"]),
		breakdownScope: z.literal(
			"filters_affect_breakdown_only_not_global_totals"
		),
		cycle,
		moneySource: z.enum([
			"persisted_expense_and_plan_snapshots_only",
			"persisted_snapshots_and_owner_confirmation",
		]),
		ownerConfirmation: ownerCycleConfirmationSchema.optional(),
		page,
		recentActivity: z
			.array(
				recent.extend({
					currencySource: z.enum([
						"expense_snapshot",
						"cycle_owner_confirmation",
					]),
				})
			)
			.max(10),
		recentScope: z.literal("whole_cycle_latest_by_date"),
		rows: z.array(breakdownRow).max(50),
		totals: metrics,
		totalsScope: z.literal("whole_cycle_including_hidden_and_uncategorized"),
	})
	.refine(
		(report) =>
			(report.moneySource === "persisted_snapshots_and_owner_confirmation") ===
				(report.ownerConfirmation !== undefined) &&
			(report.ownerConfirmation !== undefined ||
				report.recentActivity.every(
					(row) => row.currencySource === "expense_snapshot"
				)),
		"Owner-confirmed money must be disclosed with its confirmation"
	);
export const cycleReportUnavailableSchema = z.strictObject({
	code: z.literal("MONEY_CURRENCY_UNKNOWN"),
	cycleCurrencyReview: cycleCurrencyReviewSchema,
	retryable: z.literal(false),
});
export const cycleReportResultSchema = z.union([
	cycleReportSchema,
	cycleReportUnavailableSchema,
]);
const prior = z.strictObject({
	actual: metrics.nullable(),
	cycle: cycle.nullable(),
	duplicateNamesMerged: z.boolean(),
	matching: z.literal("trim_case_insensitive_name"),
	sourceCategoryIds: z.array(id).max(1000),
	state: z.enum(["no_prior_cycle", "missing_category", "matched"]),
});
export const categoryReportSchema = z.strictObject({
	...context,
	actualAndPlan: metrics,
	category: z.strictObject({ ...ref.shape, cycle, isHidden: z.boolean() }),
	filteredExpenses: metrics,
	filteredScope: z.literal("all_matching_category_expenses_no_plan_metrics"),
	prior,
	recentActivity: z.array(recent).max(10),
});
export const expenseReportSchema = z.strictObject({
	...context,
	cycleSelection: z.literal("effective_cycle_explicit_or_owned_category_cycle"),
	page: page
		.extend({ countScope: z.literal("complete_filtered_expenses") })
		.nullable(),
	recentActivity: z.array(recent).max(10),
	totals: metrics,
	totalsScope: z.literal("all_matching_expenses_no_plan_metrics"),
});
export const cycleComparisonSchema = z.strictObject({
	...context,
	aggregate: metrics,
	breakdownScope: z.literal("filters_affect_breakdown_only_not_global_totals"),
	cycles: z
		.array(z.strictObject({ cycle, totals: metrics }))
		.min(2)
		.max(5),
	duplicateNamePolicy: z.literal(
		"merge_within_cycle_disclose_source_ids_no_identity_equivalence"
	),
	matching: z.literal("trim_case_insensitive_name"),
	page,
	rows: z
		.array(
			z.strictObject({
				aggregate: metrics,
				cycles: z
					.array(
						z.strictObject({
							cycleId: id,
							duplicateNamesMerged: z.boolean(),
							metrics,
							sourceCategoryIds: z.array(id).max(1000),
							state: z.enum(["present", "missing_category", "uncategorized"]),
						})
					)
					.min(2)
					.max(5),
				key: z.string().min(1).max(409),
				kind: z.enum(["category", "uncategorized"]),
				name,
			})
		)
		.max(50),
	totalsScope: z.literal(
		"all_selected_cycles_including_hidden_and_uncategorized"
	),
});
export type CycleReportInput = z.input<typeof cycleReportInputSchema>;
export type CategoryReportInput = z.input<typeof categoryReportInputSchema>;
export type ExpenseReportInput = z.input<typeof expenseReportInputSchema>;
export type CompareCyclesInput = z.input<typeof compareCyclesInputSchema>;
export type CycleReport = z.output<typeof cycleReportSchema>;
export type CycleReportResult = z.output<typeof cycleReportResultSchema>;
export type CategoryReport = z.output<typeof categoryReportSchema>;
export type ExpenseReport = z.output<typeof expenseReportSchema>;
export type CycleComparison = z.output<typeof cycleComparisonSchema>;
export type ReportMetrics = z.output<typeof metrics>;
export type ReportRow = z.output<typeof breakdownRow>;
export interface ReportBackend {
	categoryReport: (input: CategoryReportInput) => Promise<CategoryReport>;
	compareCycles: (input: CompareCyclesInput) => Promise<CycleComparison>;
	cycleReport: (input: CycleReportInput) => Promise<CycleReportResult>;
	expenseReport: (input: ExpenseReportInput) => Promise<ExpenseReport>;
}
