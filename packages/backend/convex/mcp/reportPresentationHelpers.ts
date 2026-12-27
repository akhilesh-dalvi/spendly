import type { z } from "zod";
import type { Doc } from "../_generated/dataModel";
import { requireMcpConfig } from "./config";
import { fail } from "./errors";
import type {
	compareCyclesInputSchema,
	cycleReportInputSchema,
	ReportMetrics,
	ReportRow,
} from "./reportContracts";
import { reportLink } from "./reportLinkHelpers";
import { reportMetrics } from "./reportMoneyHelpers";
import {
	cycleSources,
	effectiveCycleId,
	normalizeReportName,
	type ReportSource,
} from "./reportSourceHelpers";

export const reportRef = (
	row: { _id: string; name: string },
	kind: "cycles" | "categories" | "accounts"
) => ({
	id: row._id,
	name: row.name,
	url: reportLink(requireMcpConfig().webOrigin, kind, row._id),
});
const DAY_MS = 86_400_000;
export const reportCycle = (
	cycle: Doc<"expense_cycles">,
	referenceDate: string
) => {
	const start = Date.parse(`${cycle.startDate}T00:00:00Z`);
	const end = Date.parse(`${cycle.endDate}T00:00:00Z`);
	const today = Date.parse(`${referenceDate}T00:00:00Z`);
	const durationDays = (end - start) / DAY_MS;
	const elapsedDays = Math.max(
		0,
		Math.min(durationDays, (today - start) / DAY_MS)
	);
	let status: "current" | "upcoming" | "history" = "current";
	if (referenceDate < cycle.startDate) {
		status = "upcoming";
	} else if (referenceDate >= cycle.endDate) {
		status = "history";
	}
	return {
		...reportRef(cycle, "cycles"),
		dateProgressPercent: (elapsedDays / durationDays) * 100,
		daysRemaining: Math.max(0, (end - today) / DAY_MS),
		durationDays,
		elapsedDays,
		endDate: cycle.endDate,
		startDate: cycle.startDate,
		status,
	};
};
export const reportRecent = (
	source: ReportSource,
	rows: Doc<"expenses">[],
	limit: number
) => {
	const origin = requireMcpConfig().webOrigin;
	return rows.slice(0, limit).map((row) => {
		// Verify even zero/legacy amounts; there is no guessed unit in activity.
		const currency =
			reportMetrics([row]).groups[0]?.currency ??
			fail("MONEY_CURRENCY_UNKNOWN");
		const cycleId = effectiveCycleId(source, row);
		const cycle = cycleId ? source.cycleMap.get(cycleId) : undefined;
		const category = row.categoryId
			? source.categoryMap.get(row.categoryId)
			: undefined;
		const account = row.accountId
			? source.joins.get(`accounts:${row.accountId}`)
			: undefined;
		return {
			account: account ? reportRef(account, "accounts") : null,
			amount: row.amount,
			category: category ? reportRef(category, "categories") : null,
			currency,
			currencySource: "expense_snapshot" as const,
			cycle: cycle ? reportRef(cycle, "cycles") : null,
			date: row.date,
			id: row._id,
			note: row.spentOn ?? null,
			tags: (row.tagIds ?? []).map((id) => {
				const tag =
					source.joins.get(`tags:${id}`) ?? fail("DATA_INTEGRITY_ERROR");
				return { id: tag._id, name: tag.name };
			}),
			url: reportLink(origin, "expenses", row._id),
		};
	});
};
export const sortedReportExpenses = (
	rows: Doc<"expenses">[],
	sort = "date_desc"
) =>
	[...rows].sort((left, right) => {
		const direction = sort.endsWith("asc") ? 1 : -1;
		const primary = sort.startsWith("amount_")
			? left.amount - right.amount
			: left.date.localeCompare(right.date);
		return (
			direction *
			(primary ||
				left.date.localeCompare(right.date) ||
				left.createdAt - right.createdAt ||
				left._id.localeCompare(right._id))
		);
	});
export const cycleBreakdown = (
	source: ReportSource,
	cycleId: string,
	kind: "category" | "type"
): ReportRow[] => {
	const { categories, expenses } = cycleSources(source, cycleId);
	const uncategorized = expenses.filter((row) => row.categoryId === undefined);
	if (kind === "category") {
		const rows: ReportRow[] = categories.map((category) => ({
			isHidden: category.isHidden ?? false,
			key: category._id,
			kind: "category",
			metrics: reportMetrics(
				expenses.filter((row) => row.categoryId === category._id),
				[category]
			),
			name: category.name,
			sourceCategoryIds: [category._id],
			url: reportRef(category, "categories").url,
		}));
		if (uncategorized.length > 0) {
			rows.push({
				isHidden: false,
				key: "uncategorized",
				kind: "uncategorized",
				metrics: reportMetrics(uncategorized),
				name: "Uncategorized",
				sourceCategoryIds: [],
				url: null,
			});
		}
		return rows;
	}
	const keys = [
		...new Set(categories.map((row) => row.categoryTypeId ?? "no_type")),
	];
	const rows: ReportRow[] = keys.map((key) => {
		const members = categories.filter(
			(row) => (row.categoryTypeId ?? "no_type") === key
		);
		const ids = new Set(members.map((row) => row._id));
		const type =
			key === "no_type"
				? null
				: (source.joins.get(`category_types:${key}`) ??
					fail("DATA_INTEGRITY_ERROR"));
		return {
			isHidden: false,
			key,
			kind: type ? "type" : "no_type",
			metrics: reportMetrics(
				expenses.filter((row) => row.categoryId && ids.has(row.categoryId)),
				members
			),
			name: type?.name ?? "No type",
			sourceCategoryIds: members.map((row) => row._id),
			url: null,
		};
	});
	if (uncategorized.length > 0) {
		rows.push({
			isHidden: false,
			key: "uncategorized",
			kind: "uncategorized",
			metrics: reportMetrics(uncategorized),
			name: "Uncategorized",
			sourceCategoryIds: [],
			url: null,
		});
	}
	return rows;
};
type BreakdownInput =
	| z.output<typeof cycleReportInputSchema>
	| z.output<typeof compareCyclesInputSchema>;
export const breakdownCurrency = (
	input: BreakdownInput,
	totals: ReportMetrics
) => {
	if (
		(!input.sort.startsWith("name_") || input.budgetStatus !== undefined) &&
		totals.groups.length > 1 &&
		input.sortCurrency === undefined
	) {
		return fail("CURRENCY_REQUIRED");
	}
	return input.sortCurrency ?? totals.groups[0]?.currency;
};
export const selectBreakdownRows = <
	T extends {
		key: string;
		name: string;
		metrics: ReportMetrics;
		visibility: boolean[];
	},
>(
	rows: T[],
	input: BreakdownInput,
	totals: ReportMetrics
): T[] => {
	const currency = breakdownCurrency(input, totals);
	const group = (row: T) =>
		row.metrics.groups.find((item) => item.currency === currency);
	const selected = rows.filter(
		(row) =>
			(input.query === undefined ||
				normalizeReportName(row.name).includes(
					normalizeReportName(input.query)
				)) &&
			(input.visibility === "all" ||
				row.visibility.some(
					(hidden) => hidden === (input.visibility === "hidden")
				)) &&
			(input.budgetStatus === undefined ||
				(group(row)?.budgetStatus ?? "no_plan") === input.budgetStatus)
	);
	const metric = input.sort.split("_")[0];
	const direction = input.sort.endsWith("asc") ? 1 : -1;
	const value = (row: T) => {
		const money = group(row);
		if (metric === "spent") {
			return money?.spent ?? null;
		}
		if (metric === "planned") {
			return money?.planned ?? null;
		}
		return money?.remaining ?? null;
	};
	return selected.sort((left, right) => {
		if (metric !== "name") {
			const a = value(left);
			const b = value(right);
			if (a !== b) {
				if (a === null) {
					return 1;
				}
				if (b === null) {
					return -1;
				}
				return direction * (a - b);
			}
		}
		return (
			direction *
				normalizeReportName(left.name).localeCompare(
					normalizeReportName(right.name)
				) || left.key.localeCompare(right.key)
		);
	});
};
export const priorCategoryActual = (
	source: ReportSource,
	category: Doc<"categories">,
	referenceDate: string
) => {
	const current =
		source.cycleMap.get(category.cycleId) ?? fail("DATA_INTEGRITY_ERROR");
	const candidates = source.cycles
		.filter((row) => row.startDate < current.startDate)
		.sort((left, right) => right.startDate.localeCompare(left.startDate));
	const prior = candidates[0];
	if (prior && candidates[1]?.startDate === prior.startDate) {
		return fail("CYCLE_AMBIGUOUS");
	}
	const base = {
		duplicateNamesMerged: false,
		matching: "trim_case_insensitive_name" as const,
		sourceCategoryIds: [] as string[],
	};
	if (!prior) {
		return {
			...base,
			actual: null,
			cycle: null,
			state: "no_prior_cycle" as const,
		};
	}
	const members = source.categories.filter(
		(row) =>
			row.cycleId === prior._id &&
			normalizeReportName(row.name) === normalizeReportName(category.name)
	);
	if (members.length === 0) {
		return {
			...base,
			actual: null,
			cycle: reportCycle(prior, referenceDate),
			state: "missing_category" as const,
		};
	}
	const ids = new Set(members.map((row) => row._id));
	return {
		...base,
		actual: reportMetrics(
			source.expenses.filter((row) => row.categoryId && ids.has(row.categoryId))
		),
		cycle: reportCycle(prior, referenceDate),
		duplicateNamesMerged: members.length > 1,
		sourceCategoryIds: members.map((row) => row._id),
		state: "matched" as const,
	};
};
export const comparisonBreakdown = (
	source: ReportSource,
	cycleIds: string[]
) => {
	const categories = source.categories.filter((row) =>
		cycleIds.includes(row.cycleId)
	);
	const expenses = source.expenses.filter((row) =>
		cycleIds.includes(effectiveCycleId(source, row) ?? "")
	);
	const names = new Map<string, string>();
	for (const category of categories) {
		const key = `category:${normalizeReportName(category.name)}`;
		if (!names.has(key)) {
			names.set(key, category.name.trim());
		}
	}
	if (expenses.some((row) => !row.categoryId)) {
		names.set("uncategorized", "Uncategorized");
	}
	return [...names.entries()].map(([key, name]) => {
		const kind =
			key === "uncategorized"
				? ("uncategorized" as const)
				: ("category" as const);
		const members = categories.filter(
			(row) => `category:${normalizeReportName(row.name)}` === key
		);
		const ids = new Set(members.map((row) => row._id));
		const actuals = expenses.filter((row) =>
			kind === "uncategorized"
				? !row.categoryId
				: row.categoryId && ids.has(row.categoryId)
		);
		const aggregate = reportMetrics(actuals, members);
		return {
			aggregate,
			cycles: cycleIds.map((cycleId) => {
				const cycleMembers = members.filter((row) => row.cycleId === cycleId);
				let state: "present" | "missing_category" | "uncategorized" =
					cycleMembers.length > 0 ? "present" : "missing_category";
				if (kind === "uncategorized") {
					state = "uncategorized";
				}
				return {
					cycleId,
					duplicateNamesMerged: cycleMembers.length > 1,
					metrics: reportMetrics(
						actuals.filter((row) => effectiveCycleId(source, row) === cycleId),
						cycleMembers
					),
					sourceCategoryIds: cycleMembers.map((row) => row._id),
					state,
				};
			}),
			key,
			kind,
			metrics: aggregate,
			name,
			visibility:
				kind === "uncategorized"
					? [false]
					: members.map((row) => row.isHidden ?? false),
		};
	});
};
