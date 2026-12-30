import type { OperationOutput } from "../core/operations.js";
import type {
	Account,
	AccountRead,
	AccountType,
	Category,
	CategoryTypeUsage,
	Context,
	Cycle,
	CycleComparison,
	Expense,
	ExpenseActionSource,
	Summary,
	TagUsageList,
	Transaction,
	TransactionRead,
} from "../domain/read-schemas.js";
import {
	escapeTerminalText,
	formatAmount,
	formatInclusiveDateRange,
	formatMoney,
	type HumanRenderOptions,
	renderHumanLines,
	renderHumanTable,
} from "./human.js";

const transactionTypeLabels: Readonly<Record<Transaction["type"], string>> = {
	expense: "Expense",
	manual_adjustment: "Balance adjustment",
	opening_balance: "Opening balance",
	transfer_in: "Transfer in",
	transfer_out: "Transfer out",
};

const humanTimezoneAliases: Readonly<Record<string, string>> = {
	"Asia/Calcutta": "Asia/Kolkata",
};

const formatHumanTimezone = (timezone: string | null): string =>
	timezone ? (humanTimezoneAliases[timezone] ?? timezone) : "timezone unknown";

export const renderContext = (
	context: Context,
	options: HumanRenderOptions = {}
): string => {
	const cycle = context.currentCycle
		? `${context.currentCycle.name} (${formatInclusiveDateRange(context.currentCycle.startDate, context.currentCycle.endDateExclusive)})`
		: "none";
	const totals =
		context.totals.length > 0
			? context.totals
					.map((total) => formatMoney(total.total, total.currency))
					.join(", ")
			: "none";
	return renderHumanLines(
		[
			`Currency: ${context.currency}`,
			`Effective date: ${context.effectiveDate} (${formatHumanTimezone(context.timezone)}; ${context.dateSource})`,
			`Current cycle: ${cycle}`,
			`Active accounts: ${context.accounts.length}`,
			`Account totals: ${totals}`,
			`Visible categories: ${context.categories.length}`,
			`Tags: ${context.tags.length}`,
			`Account setup: ${context.accountsOnboardingStatus}`,
		],
		options
	);
};

const actionOriginLabels = {
	cli: "Spendly CLI",
	cli_agent: "Spendly CLI (agent-marked)",
	mcp: "Spendly MCP",
	web: "Web",
} as const;

const formatActionSource = (
	source: AccountRead["actionSource"] | TransactionRead["actionSource"]
): string => {
	if (!source) {
		return "Unknown (not recorded)";
	}
	const origin = actionOriginLabels[source.origin];
	return source.basis === "creation_fallback"
		? `${origin} (creation fallback)`
		: origin;
};

export const renderExpense = (
	expense: Expense & { actionSource?: ExpenseActionSource },
	options: HumanRenderOptions = {}
): string =>
	renderHumanLines(
		[
			`Expense: ${expense.spentOn ?? "No description"}`,
			`Date: ${expense.date}`,
			`Amount: ${formatMoney(expense.amount, expense.currency)}`,
			`Category: ${expense.category?.name ?? "Uncategorized"}`,
			`Account: ${expense.account?.name ?? "Unassigned"}`,
			`Cycle: ${expense.cycle?.name ?? "none"}`,
			`Tags: ${expense.tags.map((tag) => tag.name).join(", ") || "none"}`,
			`ID: ${expense.id}`,
			`Revision: ${expense.revision}`,
			...(expense.actionSource === undefined
				? []
				: [
						`Recorded action source: ${formatActionSource(expense.actionSource)}`,
					]),
		],
		options
	);

export const renderExpenses = (
	expenses: Expense[],
	options: HumanRenderOptions = {},
	emptyMessage = "No expenses yet."
): string =>
	renderHumanTable(
		["DATE", "AMOUNT", "SPENT ON", "CATEGORY", "ACCOUNT", "ID"],
		expenses.map((expense) => [
			expense.date,
			formatMoney(expense.amount, expense.currency),
			expense.spentOn ?? "-",
			expense.category?.name ?? "Uncategorized",
			expense.account?.name ?? "Unassigned",
			expense.id,
		]),
		{ ...options, emptyMessage, rightAlign: [1] }
	);

export const renderCycles = (
	cycles: Cycle[],
	options: HumanRenderOptions = {}
): string =>
	renderHumanTable(
		["NAME", "DATES", "ID"],
		cycles.map((cycle) => [
			cycle.name,
			formatInclusiveDateRange(cycle.startDate, cycle.endDateExclusive),
			cycle.id,
		]),
		{ ...options, emptyMessage: "No expense cycles are configured." }
	);

export const renderCycle = (
	cycle: Cycle | null,
	options: HumanRenderOptions = {}
): string =>
	cycle
		? `Current cycle\n${renderCycles([cycle], options)}`
		: "No cycle contains the requested local date.";

export const renderCategories = (
	categories: Category[],
	currency: string,
	options: HumanRenderOptions = {}
): string =>
	renderHumanTable(
		["NAME", "TYPE", "PLANNED", "STATE", "ID"],
		categories.map((category) => [
			category.name,
			category.categoryType?.name ?? "-",
			category.plannedAmount === null
				? "-"
				: formatMoney(category.plannedAmount, currency),
			category.isHidden ? "Hidden" : "Visible",
			category.id,
		]),
		{
			...options,
			emptyMessage: "No categories are configured for this cycle.",
			rightAlign: [2],
		}
	);

export const renderCategoryTypes = (
	types: CategoryTypeUsage[],
	options: HumanRenderOptions = {}
): string => {
	const emptyMessage = "No category types yet.";
	if (types.length === 0) {
		return emptyMessage;
	}
	return [
		"Category usage across all cycles (including hidden categories)",
		"",
		renderHumanTable(
			["NAME", "CATEGORIES", "COLOR", "ID"],
			types.map((type) => [
				escapeTerminalText(type.name),
				String(type.usageCount),
				type.color === null ? "—" : escapeTerminalText(type.color),
				type.id,
			]),
			{ ...options, emptyMessage, rightAlign: [1] }
		),
	].join("\n");
};

export const renderTags = (
	usage: TagUsageList,
	options: HumanRenderOptions = {}
): string => {
	const table = renderHumanTable(
		["NAME", "EXPENSES", "STATUS", "ID"],
		usage.tags.map(({ id, name, usageCount }) => {
			const label = escapeTerminalText(name);
			if (usageCount === null) {
				return [label, "—", "Unknown", id];
			}
			return [
				label,
				String(usageCount),
				usageCount > 0 ? "In use" : "Unused",
				id,
			];
		}),
		{
			...options,
			emptyMessage: "No tags yet. Expenses can continue without tags.",
			rightAlign: [1],
		}
	);
	if (usage.complete) {
		return table;
	}
	return [
		table,
		renderHumanLines(
			["Expense scan limit reached. Tag usage counts are unavailable."],
			options
		),
	].join("\n");
};

export const renderSummary = (
	summary: Summary,
	currency: string,
	options: HumanRenderOptions = {}
): string =>
	[
		renderHumanLines(
			[
				`Cycle: ${summary.cycle.name}`,
				`Dates: ${formatInclusiveDateRange(summary.cycle.startDate, summary.cycle.endDateExclusive)}`,
				`Spent: ${formatMoney(summary.totalSpent, currency)}`,
				`Planned: ${formatMoney(summary.totalPlanned, currency)}`,
				`Remaining: ${formatMoney(summary.remaining, currency)}`,
				`Status: ${summary.remaining < 0 ? "Over planned spending" : "Within planned spending"}`,
				`Days remaining: ${summary.daysRemaining ?? "not available"}`,
			],
			options
		),
		"",
		renderHumanTable(
			["CATEGORY", "SPENT", "PLANNED", "DIFFERENCE"],
			summary.categories.map((category) => [
				category.name,
				formatMoney(category.spent, currency),
				category.planned === null
					? "-"
					: formatMoney(category.planned, currency),
				category.difference === null
					? "-"
					: formatMoney(category.difference, currency),
			]),
			{
				...options,
				emptyMessage: "No category activity in this cycle.",
				rightAlign: [1, 2, 3],
			}
		),
	].join("\n");

const renderComparisonAmounts = ({
	spent,
	planned,
}: {
	spent: number;
	planned: number | null;
}): string =>
	`${formatAmount(spent)} / ${planned === null ? "no plan" : formatAmount(planned)}`;

const renderComparisonCell = (
	cell: CycleComparison["rows"][number]["cells"][number]
): string => {
	if (!cell) {
		return "—";
	}
	const notes: string[] = [];
	if (cell.categories.length > 1) {
		notes.push(`${cell.categories.length} merged`);
	}
	const hidden = cell.categories.filter((category) => category.hidden).length;
	if (hidden > 0) {
		notes.push(`${hidden} hidden`);
	}
	return (
		renderComparisonAmounts(cell) +
		(notes.length > 0 ? ` [${notes.join(", ")}]` : "")
	);
};

export const renderCycleComparison = (
	comparison: CycleComparison,
	currency: string,
	options: HumanRenderOptions = {}
): string => {
	const { cycles, rows } = comparison;
	const headings = cycles.map((_, index) => `Cycle ${index + 1}`);
	return [
		renderHumanLines(
			[
				`Amounts shown in preferred currency (${currency}). No conversion.`,
				...cycles.map(
					(cycle, index) =>
						`${headings[index]}: ${escapeTerminalText(cycle.name)} (${formatInclusiveDateRange(cycle.startDate, cycle.endDateExclusive)})`
				),
				"Cells show spent / planned. — = no matching category.",
			],
			options
		),
		"",
		renderHumanTable(
			["CATEGORY", ...headings],
			[
				["Cycle totals", ...cycles.map(renderComparisonAmounts)],
				...rows.map((row) => [
					row.kind === "uncategorized"
						? "Uncategorized (no category)"
						: escapeTerminalText(row.name),
					...row.cells.map(renderComparisonCell),
				]),
			],
			{ ...options, emptyMessage: "No cycles to compare." }
		),
	].join("\n");
};

export const renderAccount = (
	account: AccountRead,
	options: HumanRenderOptions = {}
): string =>
	renderHumanLines(
		[
			`Account: ${account.name}`,
			`ID: ${account.id}`,
			`Type: ${account.accountType.name} (${account.accountType.balanceNature === "asset" ? "Asset" : "Liability"})`,
			`Balance: ${formatMoney(account.currentBalance, account.currency)}`,
			`Opening balance: ${formatMoney(account.startingBalance, account.currency)}`,
			`Default: ${account.isDefault ? "Yes" : "No"}`,
			`Status: ${account.isArchived ? "Archived" : "Active"}`,
			`Revision: ${account.revision}`,
			...(account.actionSource === undefined
				? []
				: [
						`Recorded action source: ${formatActionSource(account.actionSource)}`,
					]),
		],
		options
	);

export const renderRecordedBalance = (
	balance: OperationOutput<"accounts.getRecordedBalance">,
	options: HumanRenderOptions
): string => {
	let label: string;
	switch (balance.moneyStatus) {
		case "known":
			label = `${balance.amount} ${balance.currency}`;
			break;
		case "unknown":
			label = `${balance.amount} · currency unknown`;
			break;
		case "unsupported":
			label = `${balance.amount} · unsupported currency`;
			break;
		default:
			label = "Unavailable — stored values cannot be verified";
	}
	return renderHumanLines(
		[
			`Account: ${escapeTerminalText(balance.name)}`,
			`ID: ${escapeTerminalText(balance.id)}`,
			`Current balance: ${label}`,
		],
		options
	);
};

export const renderAccounts = (
	accounts: Account[],
	options: HumanRenderOptions = {}
): string =>
	renderHumanTable(
		["NAME", "TYPE", "BALANCE", "DEFAULT", "STATE", "ID"],
		accounts.map((account) => [
			account.name,
			account.accountType.name,
			formatMoney(account.currentBalance, account.currency),
			account.isDefault ? "Default" : "-",
			account.isArchived ? "Archived" : "Active",
			account.id,
		]),
		{ ...options, emptyMessage: "No accounts yet.", rightAlign: [2] }
	);

export const renderTransactions = (
	transactions: TransactionRead[],
	currency: string,
	options: HumanRenderOptions & { withSource?: boolean } = {}
): string => {
	const hasTransfers = transactions.some(
		({ otherAccount }) => otherAccount !== undefined
	);
	return renderHumanTable(
		[
			"DATE",
			"TYPE",
			"AMOUNT",
			"BALANCE AFTER",
			...(hasTransfers ? ["OTHER ACCOUNT"] : []),
			"NOTE",
			"ID",
			...(options.withSource ? ["RECORDED VIA"] : []),
		],
		transactions.map((transaction) => [
			transaction.date,
			transactionTypeLabels[transaction.type],
			formatMoney(transaction.amount, currency),
			formatMoney(transaction.balanceAfter, currency),
			...(hasTransfers
				? [escapeTerminalText(transaction.otherAccount?.name ?? "-")]
				: []),
			transaction.note ?? "-",
			transaction.id,
			...(options.withSource
				? [formatActionSource(transaction.actionSource)]
				: []),
		]),
		{
			...options,
			emptyMessage: "This account has no ledger activity yet.",
			rightAlign: [2, 3],
		}
	);
};

export const renderAccountTypes = (
	accountTypes: AccountType[],
	options: HumanRenderOptions = {}
): string =>
	renderHumanTable(
		["NAME", "NATURE", "STATE", "ID"],
		accountTypes.map((accountType) => [
			escapeTerminalText(accountType.name),
			accountType.balanceNature === "asset" ? "Asset" : "Liability",
			accountType.isArchived ? "Archived" : "Active",
			accountType.id,
		]),
		{ ...options, emptyMessage: "No account types are available." }
	);
