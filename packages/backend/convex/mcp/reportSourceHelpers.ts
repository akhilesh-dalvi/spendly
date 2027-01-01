import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import {
	resolvePreferredCurrency,
	type SupportedCurrency,
} from "../domain/currencies";
import { validateLocalDate } from "../domain/dates";
import { fail } from "./errors";
import {
	boundedText,
	expenseCursorBinding,
	ownedExpenseEntity,
} from "./expenseReadHelpers";

const REPORT_LIMITS = {
	categories: 1000,
	cycles: 10_000,
	expenses: 5000,
	joinedRecords: 3000,
	queryRows: 20_000,
} as const;
type JoinTable = "accounts" | "account_types" | "category_types" | "tags";
export interface ReportSource {
	categories: Doc<"categories">[];
	categoryMap: Map<string, Doc<"categories">>;
	currency: SupportedCurrency;
	cycleMap: Map<string, Doc<"expense_cycles">>;
	cycles: Doc<"expense_cycles">[];
	expenses: Doc<"expenses">[];
	join: {
		(
			table: "accounts",
			value: string,
			stored?: boolean
		): Promise<Doc<"accounts">>;
		(
			table: "account_types",
			value: string,
			stored?: boolean
		): Promise<Doc<"account_types">>;
		(
			table: "category_types",
			value: string,
			stored?: boolean
		): Promise<Doc<"category_types">>;
		(table: "tags", value: string, stored?: boolean): Promise<Doc<"tags">>;
	};
	joins: Map<string, Doc<JoinTable>>;
}
const storedDate = (value: string) => {
	try {
		validateLocalDate(value);
	} catch {
		return fail("DATA_INTEGRITY_ERROR");
	}
};
const reportName = (value: string) => {
	boundedText(value, 200);
	if (!value.trim()) {
		return fail("DATA_INTEGRITY_ERROR");
	}
	return value;
};
export const normalizeReportName = (value: string) =>
	value.trim().toLowerCase();
const requireStored = <T>(value: T | undefined): T =>
	value ?? fail("DATA_INTEGRITY_ERROR");
const validateSourceCycles = (
	cycles: Doc<"expense_cycles">[],
	userId: Id<"users">
) => {
	for (const row of cycles) {
		if (row.userId !== userId) {
			return fail("DATA_INTEGRITY_ERROR");
		}
		reportName(row.name);
		storedDate(row.startDate);
		storedDate(row.endDate);
		if (row.startDate >= row.endDate) {
			return fail("DATA_INTEGRITY_ERROR");
		}
	}
};
const validateSourceCategory = async (
	source: ReportSource,
	row: Doc<"categories">,
	userId: Id<"users">
) => {
	if (row.userId !== userId) {
		return fail("DATA_INTEGRITY_ERROR");
	}
	reportName(row.name);
	requireStored(source.cycleMap.get(row.cycleId));
	if (row.categoryTypeId) {
		await source.join("category_types", row.categoryTypeId);
	}
};
const validateSourceExpense = async (
	source: ReportSource,
	row: Doc<"expenses">,
	userId: Id<"users">
) => {
	if (row.userId !== userId) {
		return fail("DATA_INTEGRITY_ERROR");
	}
	storedDate(row.date);
	if (row.spentOn !== undefined) {
		boundedText(row.spentOn, 2000);
	}
	if (row.cycleId) {
		requireStored(source.cycleMap.get(row.cycleId));
	}
	if (row.categoryId) {
		const category = requireStored(source.categoryMap.get(row.categoryId));
		if (row.cycleId !== undefined && row.cycleId !== category.cycleId) {
			return fail("DATA_INTEGRITY_ERROR");
		}
	}
	if (row.accountId) {
		const account = await source.join("accounts", row.accountId);
		await source.join("account_types", account.accountTypeId);
	}
	if ((row.tagIds?.length ?? 0) > 20) {
		return fail("RESOURCE_LIMIT_EXCEEDED");
	}
	if (new Set(row.tagIds).size !== (row.tagIds?.length ?? 0)) {
		return fail("DATA_INTEGRITY_ERROR");
	}
	for (const tag of row.tagIds ?? []) {
		// biome-ignore lint/performance/noAwaitInLoops: Use the shared source cache and validation budget in tag order.
		await source.join("tags", tag);
	}
};
/** Three complete owner-index scans, each with a sentinel. There is no 500-row
 * sample, per-category fanout, unbounded collect, or cross-user scan. */
export const loadReportSource = async (
	ctx: QueryCtx,
	user: Doc<"users">
): Promise<ReportSource> => {
	const userId = user._id;
	const cycles = await ctx.db
		.query("expense_cycles")
		.withIndex("by_userId", (q) => q.eq("userId", userId))
		.take(REPORT_LIMITS.cycles + 1);
	if (cycles.length > REPORT_LIMITS.cycles) {
		return fail("RESOURCE_LIMIT_EXCEEDED");
	}
	const categories = await ctx.db
		.query("categories")
		.withIndex("by_userId", (q) => q.eq("userId", userId))
		.take(REPORT_LIMITS.categories + 1);
	if (categories.length > REPORT_LIMITS.categories) {
		return fail("RESOURCE_LIMIT_EXCEEDED");
	}
	const expenses = await ctx.db
		.query("expenses")
		.withIndex("by_userId_date", (q) => q.eq("userId", userId))
		.take(REPORT_LIMITS.expenses + 1);
	if (expenses.length > REPORT_LIMITS.expenses) {
		return fail("RESOURCE_LIMIT_EXCEEDED");
	}
	const cycleMap = new Map<string, Doc<"expense_cycles">>(
		cycles.map((row) => [row._id, row])
	);
	const categoryMap = new Map<string, Doc<"categories">>(
		categories.map((row) => [row._id, row])
	);
	const joins = new Map<string, Doc<JoinTable>>();
	async function join(
		table: "accounts",
		value: string,
		stored?: boolean
	): Promise<Doc<"accounts">>;
	async function join(
		table: "account_types",
		value: string,
		stored?: boolean
	): Promise<Doc<"account_types">>;
	async function join(
		table: "category_types",
		value: string,
		stored?: boolean
	): Promise<Doc<"category_types">>;
	async function join(
		table: "tags",
		value: string,
		stored?: boolean
	): Promise<Doc<"tags">>;
	async function join(
		table: JoinTable,
		value: string,
		stored = true
	): Promise<Doc<JoinTable>> {
		const key = `${table}:${value}`;
		const cached = joins.get(key);
		if (cached) {
			return cached;
		}
		if (joins.size >= REPORT_LIMITS.joinedRecords) {
			return fail("RESOURCE_LIMIT_EXCEEDED");
		}
		const row = await ownedExpenseEntity(ctx, userId, table, value, stored);
		reportName(row.name);
		joins.set(key, row);
		return row;
	}
	const source = {
		categories,
		categoryMap,
		currency: resolvePreferredCurrency(user.currency),
		cycleMap,
		cycles,
		expenses,
		join,
		joins,
	};
	validateSourceCycles(cycles, userId);
	for (const row of categories) {
		// biome-ignore lint/performance/noAwaitInLoops: Validate each category against the shared source budget before the next read.
		await validateSourceCategory(source, row, userId);
	}
	for (const row of expenses) {
		// biome-ignore lint/performance/noAwaitInLoops: Validate each expense against the shared source budget before the next read.
		await validateSourceExpense(source, row, userId);
	}
	return source;
};
export const effectiveCycleId = (
	source: ReportSource,
	row: Doc<"expenses">
): string | null =>
	row.cycleId ??
	(row.categoryId
		? source.categoryMap.get(row.categoryId)?.cycleId
		: undefined) ??
	null;
export const cycleSources = (source: ReportSource, cycleId: string) => ({
	categories: source.categories.filter((row) => row.cycleId === cycleId),
	expenses: source.expenses.filter(
		(row) => effectiveCycleId(source, row) === cycleId
	),
});
export const ownedSourceCycle = (source: ReportSource, value: string) =>
	source.cycleMap.get(value) ?? fail("RESOURCE_NOT_FOUND");
export const ownedSourceCategory = (source: ReportSource, value: string) =>
	source.categoryMap.get(value) ?? fail("RESOURCE_NOT_FOUND");
export const sourceCoverage = (source: ReportSource) => ({
	categoriesScanned: source.categories.length,
	cyclesScanned: source.cycles.length,
	expensesScanned: source.expenses.length,
	full: true as const,
	limits: REPORT_LIMITS,
	scope: "complete_bounded_owned_sources" as const,
});
export const reportSnapshotDigest = async (source: ReportSource) =>
	await expenseCursorBinding([
		source.currency,
		source.cycles,
		source.categories.map(({ planCurrencySnapshot: _unused, ...row }) => row),
		source.expenses.map(({ currencySnapshot: _unused, ...row }) => row),
		[...source.joins.entries()]
			.sort(([left], [right]) => left.localeCompare(right))
			.map(([key, row]) => {
				if ("currency" in row) {
					const { currency: _unused, ...fields } = row;
					return [key, fields];
				}
				return [key, row];
			}),
	]);
export interface ReportExpenseFilters {
	accountId?: string | null;
	categoryId?: string | null;
	cycleId?: string | null;
	fromDate?: string;
	query?: string;
	tagIds?: string[];
	toDate?: string;
}
export const validateReportFilters = async (
	source: ReportSource,
	input: ReportExpenseFilters
) => {
	if (input.cycleId !== null && input.cycleId !== undefined) {
		ownedSourceCycle(source, input.cycleId);
	}
	if (input.categoryId !== null && input.categoryId !== undefined) {
		const category = ownedSourceCategory(source, input.categoryId);
		if (input.cycleId !== undefined && input.cycleId !== category.cycleId) {
			return fail("CATEGORY_CYCLE_MISMATCH");
		}
	}
	if (input.accountId !== null && input.accountId !== undefined) {
		const account = await source.join("accounts", input.accountId, false);
		await source.join("account_types", account.accountTypeId);
	}
	for (const tag of [...new Set(input.tagIds ?? [])].sort()) {
		// biome-ignore lint/performance/noAwaitInLoops: Resolve explicit tag selectors in deterministic order against one shared budget.
		await source.join("tags", tag, false);
	}
};
export const matchesReportExpense = (
	source: ReportSource,
	row: Doc<"expenses">,
	input: ReportExpenseFilters
): boolean =>
	(input.cycleId === undefined ||
		effectiveCycleId(source, row) === input.cycleId) &&
	(input.categoryId === undefined ||
		(row.categoryId ?? null) === input.categoryId) &&
	(input.accountId === undefined ||
		(row.accountId ?? null) === input.accountId) &&
	(input.fromDate === undefined || row.date >= input.fromDate) &&
	(input.toDate === undefined || row.date < input.toDate) &&
	(input.query === undefined ||
		(row.spentOn ?? "")
			.toLowerCase()
			.includes(normalizeReportName(input.query))) &&
	(input.tagIds ?? []).every((tag) =>
		row.tagIds?.some((stored) => stored === tag)
	);
