import type { api } from "@spendly/backend/convex/_generated/api";
import type {
	Doc,
	Id,
	TableNames,
} from "@spendly/backend/convex/_generated/dataModel";
import { ConvexReactClient } from "convex/react";
import {
	type FunctionReference,
	type FunctionReturnType,
	getFunctionName,
} from "convex/server";
import {
	addMonths,
	format,
	max,
	startOfMonth,
	subDays,
	subMonths,
} from "date-fns";

/** Made-up data, to show the app's own forms and tables without an account. */

const exampleId = <TTable extends TableNames>(name: string) =>
	`example-${name}` as Id<TTable>;

const userId = exampleId<"users">("user");
const today = new Date();
const monthStart = startOfMonth(today);
const formatDay = (date: Date) => format(date, "yyyy-MM-dd");
/** Never before the cycle, even in the first days of a month. */
const daysAgo = (days: number) =>
	formatDay(max([subDays(today, days), monthStart]));

export const exampleCycle: Doc<"expense_cycles"> = {
	_creationTime: 0,
	_id: exampleId("cycle"),
	createdAt: 0,
	endDate: formatDay(addMonths(monthStart, 1)),
	name: format(monthStart, "MMMM yyyy"),
	startDate: formatDay(monthStart),
	userId,
};

const createType = (
	name: string,
	color: string
): Doc<"category_types"> & { color: string } => ({
	_creationTime: 0,
	_id: exampleId(name),
	color,
	createdAt: 0,
	name,
	userId,
});
const needs = createType("Needs", "#3b82f6");
const wants = createType("Wants", "#f59e0b");
const savings = createType("Savings", "#10b981");

const categories = (
	[
		["Groceries", "🛒", needs, 450],
		["Eating out", "🍜", wants, 200],
		["Transport", "🚕", needs, 120],
		["Fun", "🎟️", wants, 150],
	] as const
).map(([name, icon, type, plannedAmount], order) => ({
	_creationTime: 0,
	_id: exampleId<"categories">(name),
	categoryTypeId: type._id,
	createdAt: 0,
	cycleId: exampleCycle._id,
	icon,
	name,
	order,
	plannedAmount,
	typeColor: type.color,
	typeName: type.name,
	userId,
}));
const [groceries, eatingOut, transport, fun] = categories;

export const exampleCategory = {
	categoryTypeId: groceries.categoryTypeId,
	icon: groceries.icon,
	name: groceries.name,
	plannedAmount: groceries.plannedAmount,
};

const account: FunctionReturnType<typeof api.accounts.list>[number] = {
	_creationTime: 0,
	_id: exampleId("account"),
	accountTypeBalanceNature: "asset",
	accountTypeColor: "#3b82f6",
	accountTypeIcon: "credit-card",
	accountTypeId: exampleId("account-type"),
	accountTypeName: "Card",
	createdAt: 0,
	currentBalance: 1840,
	isArchived: false,
	name: "Everyday card",
	startingBalance: 1840,
	userId,
};

export const exampleExpenses = (
	[
		["Weekly shop", groceries, 86.25, 0, ["Home"]],
		["Lunch with Sam", eatingOut, 32, 1, ["Friends"]],
		["Taxi home", transport, 18.5, 2, []],
		["Cinema tickets", fun, 48, 4, ["Friends"]],
		["Market", groceries, 54.4, 6, ["Home"]],
	] as const
).map(([spentOn, category, amount, days, tagNames]) => ({
	_id: spentOn,
	accountName: account.name,
	accountTypeColor: account.accountTypeColor,
	accountTypeIcon: account.accountTypeIcon,
	accountTypeName: account.accountTypeName,
	amount,
	categoryIcon: category.icon,
	categoryId: category._id,
	categoryName: category.name,
	categoryTypeColor: category.typeColor,
	date: daysAgo(days),
	spentOn,
	tagNames: [...tagNames],
}));

export const exampleExpense = {
	accountId: account._id,
	amount: exampleExpenses[0].amount,
	categoryId: exampleExpenses[0].categoryId,
	spentOn: exampleExpenses[0].spentOn,
};

export const exampleCategoryStats = categories.map((category) => ({
	categoryId: category._id,
	icon: category.icon,
	isHidden: false,
	name: category.name,
	planned: category.plannedAmount,
	spent: exampleExpenses
		.filter(({ categoryId }) => categoryId === category._id)
		.reduce((total, { amount }) => total + amount, 0),
	typeColor: category.typeColor,
	typeId: category.categoryTypeId,
	typeName: category.typeName,
}));

export const examplePreviousSpending = {
	cycleName: format(subMonths(monthStart, 1), "MMMM yyyy"),
	stats: { "Eating out": 164.4, Fun: 92, Groceries: 388.15, Transport: 76.5 },
};

type Result<TQuery extends FunctionReference<"query">> =
	FunctionReturnType<TQuery>;

/** What the forms ask for. The types fail when a query changes its answer. */
const RESULTS: Record<string, unknown> = {
	"accounts:list": [account] satisfies Result<typeof api.accounts.list>,
	"categories:list": categories satisfies Result<typeof api.categories.list>,
	"categories:listPreviousCycleUnused": [
		eatingOut,
		transport,
		fun,
	] satisfies Result<typeof api.categories.listPreviousCycleUnused>,
	"categories:listTypes": [needs, wants, savings] satisfies Result<
		typeof api.categories.listTypes
	>,
	"cycles:getCurrent": exampleCycle satisfies Result<
		typeof api.cycles.getCurrent
	>,
	"cycles:list": [] satisfies Result<typeof api.cycles.list>,
	"cycles:previewDates": {
		joining: { amount: 0, count: 0 },
		leaving: { amount: 0, count: 0, losingCategory: 0 },
	} satisfies Result<typeof api.cycles.previewDates>,
	"expenses:listRecent": [] satisfies Result<typeof api.expenses.listRecent>,
	"tags:list": [] satisfies Result<typeof api.tags.list>,
};

/** Answers with the data above. It never connects, and saves nothing. */
function createExampleClient() {
	const client = new ConvexReactClient("https://example.convex.cloud");
	client.watchQuery = (query, ..._options) => ({
		journal: () => undefined,
		localQueryResult: () => RESULTS[getFunctionName(query)] as never,
		onUpdate: () => () => undefined,
	});
	client.mutation = () => Promise.reject(new Error("Examples can't be saved"));
	return client;
}

export const exampleClient = createExampleClient();
