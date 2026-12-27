import { z } from "zod";
import { verifyCurrency } from "../domain/money";
import { cycleDateSchema } from "./cycleContracts";

const id = z.string().min(1).max(200);
const name = z
	.string()
	.min(1)
	.max(200)
	.refine((value) => value.trim().length > 0);
const revision = z.number().int().positive().safe().nullable();
// The domain, not a user's current preferences, defines supported monetary units.
const currency = z
	.string()
	.length(3)
	.refine((value) => {
		try {
			verifyCurrency(value);
			return true;
		} catch {
			return false;
		}
	}, "Expected a supported snapshot currency");
const pageInput = {
	cursor: z.string().min(1).max(8192).nullable().optional(),
	limit: z
		.number()
		.int()
		.min(1)
		.max(50)
		.default(20)
		.describe(
			"Maximum rows scanned BEFORE filtering. Empty resumable pages are valid."
		),
};
export const listExpensesSchema = z
	.strictObject({
		...pageInput,
		accountId: id
			.nullable()
			.optional()
			.describe("Omitted: any account; null: unassigned."),
		categoryId: id
			.nullable()
			.optional()
			.describe("Omitted: any category; null: Uncategorized."),
		currency: currency
			.optional()
			.describe("Matches the stored expense currency snapshot only."),
		cycleId: id
			.nullable()
			.optional()
			.describe("Omitted: any cycle; null: cycle-less."),
		fromDate: cycleDateSchema
			.optional()
			.describe("Inclusive explicit calendar date; no timezone resolution."),
		query: z
			.string()
			.max(200)
			.trim()
			.min(1)
			.optional()
			.describe("Case-insensitive substring of the expense note (spentOn)."),
		sort: z
			.enum(["date_asc", "date_desc", "amount_asc", "amount_desc"])
			.default("date_desc"),
		tagIds: z
			.array(id)
			.max(20)
			.optional()
			.describe("ALL selected tags must be present; empty selects any tags."),
		toDate: cycleDateSchema
			.optional()
			.describe("Exclusive explicit calendar date."),
	})
	.refine(
		(input) =>
			!(input.fromDate && input.toDate) || input.fromDate < input.toDate,
		"fromDate must precede exclusive toDate"
	)
	.refine(
		(input) =>
			!input.sort.startsWith("amount_") || input.currency !== undefined,
		"Amount sorting requires an explicit supported currency filter"
	);
export const getExpenseSchema = z.strictObject({ expenseId: id });
export const expenseChoicesSchema = z
	.strictObject({
		...pageInput,
		cycleId: id.optional(),
		includeArchived: z.boolean().default(false),
		includeHidden: z.boolean().default(false),
		kind: z.enum([
			"accounts",
			"categories",
			"category_types",
			"account_types",
			"tags",
		]),
		mode: z.enum(["exact", "partial"]).default("exact"),
		query: z.string().max(200).trim().min(1).optional(),
	})
	.refine(
		(input) => (input.kind === "categories") === (input.cycleId !== undefined),
		"Only categories require an owned cycleId"
	)
	.refine(
		(input) =>
			!input.includeArchived ||
			input.kind === "accounts" ||
			input.kind === "account_types",
		"Archive filtering is only supported for account choices"
	)
	.refine(
		(input) => !input.includeHidden || input.kind === "categories",
		"Hidden filtering is only supported for category choices"
	);

const ref = z.strictObject({ id, name });
const moneyWarning = z.enum([
	"MONEY_CURRENCY_UNKNOWN",
	"MONEY_CURRENCY_UNSUPPORTED",
]);
export const expenseMetadataSchema = z.strictObject({
	account: ref.nullable(),
	amount: z.number().finite().positive(),
	category: ref.nullable(),
	createdAt: z.number().finite().nonnegative(),
	createdSource: z.enum(["web", "cli", "cli_agent", "mcp"]).nullable(),
	currency: currency.nullable(),
	currencySource: z.enum(["expense_snapshot", "unknown"]),
	cycle: ref.nullable(),
	date: cycleDateSchema,
	id,
	lastModifiedSource: z.enum(["web", "cli", "cli_agent", "mcp"]).nullable(),
	moneyStatus: z.enum(["known", "unknown", "unsupported"]),
	note: z
		.string()
		.max(2000)
		.nullable()
		.describe("Stored spentOn; never silently truncated."),
	revision,
	tags: z.array(ref).max(20),
	warnings: z.array(moneyWarning).max(1),
});
const pageResult = {
	complete: z
		.boolean()
		.describe(
			"Scan exhaustion only, not a complete history snapshot in this page."
		),
	globalFilteredCount: z
		.number()
		.int()
		.min(0)
		.max(50)
		.nullable()
		.describe(
			"Only available when the FIRST scan page exhausts the index range; otherwise null, including final continuation pages."
		),
	isDone: z.boolean(),
	nextCursor: z
		.string()
		.min(1)
		.max(8192)
		.nullable()
		.describe(
			"User/credential/normalized-selector bound; refresh requires restarting. Continue unchanged filters/sort; concurrent edits are not snapshot-isolated."
		),
	pageMatchedCount: z.number().int().min(0).max(50),
	scanIncomplete: z
		.boolean()
		.describe("More matches may exist, even after an empty page."),
	scanned: z.number().int().min(0).max(50),
};
export const expensePageSchema = z.strictObject({
	...pageResult,
	expenses: z.array(expenseMetadataSchema).max(50),
	pageTotals: z
		.array(
			z.strictObject({ amount: z.number().finite().nonnegative(), currency })
		)
		.max(8)
		.nullable()
		.describe(
			"Only this page's matched rows, grouped by currency using exact minor-unit arithmetic. Never a history aggregate or a known-only partial sum."
		),
	pageTotalsError: z
		.enum([
			"MONEY_CURRENCY_UNKNOWN",
			"MONEY_CURRENCY_UNSUPPORTED",
			"MONEY_AMOUNT_UNSAFE",
		])
		.nullable(),
	totalsScope: z.literal("page"),
});
export const expenseDetailSchema = z.strictObject({
	expense: expenseMetadataSchema,
});
const choiceBase = { allowedForCreate: z.boolean(), id, name, revision };
const style = z.string().max(200).nullable();
export const expenseChoiceSchema = z.discriminatedUnion("kind", [
	z.strictObject({
		...choiceBase,
		accountType: z.strictObject({
			balanceNature: z.enum(["asset", "liability"]),
			id,
			name,
		}),
		accountTypeArchived: z.boolean(),
		currency: z
			.string()
			.min(1)
			.max(20)
			.nullable()
			.describe("account.currency only; never preferences or balances."),
		isArchived: z.boolean(),
		kind: z.literal("accounts"),
		warnings: z.array(moneyWarning).max(1),
	}),
	z.strictObject({
		...choiceBase,
		categoryType: ref.nullable(),
		cycleId: id,
		icon: style,
		isHidden: z.boolean(),
		kind: z.literal("categories"),
	}),
	z.strictObject({
		...choiceBase,
		balanceNature: z.enum(["asset", "liability"]),
		color: style,
		icon: style,
		isArchived: z.boolean(),
		kind: z.literal("account_types"),
	}),
	z.strictObject({
		...choiceBase,
		color: style,
		kind: z.literal("category_types"),
	}),
	z.strictObject({ ...choiceBase, kind: z.literal("tags") }),
]);
export const expenseChoicesPageSchema = z.strictObject({
	...pageResult,
	choices: z.array(expenseChoiceSchema).max(50),
	includeArchived: z.boolean(),
	includeHidden: z.boolean(),
	kind: z.enum([
		"accounts",
		"categories",
		"category_types",
		"account_types",
		"tags",
	]),
	matchingMode: z.enum(["exact", "partial"]),
	normalizedQuery: z.string().max(400).nullable(),
});
export type ListExpensesInput = z.input<typeof listExpensesSchema>;
export type GetExpenseInput = z.input<typeof getExpenseSchema>;
export type ExpenseChoicesInput = z.input<typeof expenseChoicesSchema>;
export type ExpenseMetadata = z.output<typeof expenseMetadataSchema>;
export type ExpensePage = z.output<typeof expensePageSchema>;
export type ExpenseDetail = z.output<typeof expenseDetailSchema>;
export type ExpenseChoicesPage = z.output<typeof expenseChoicesPageSchema>;
export type ExpenseChoice = z.output<typeof expenseChoiceSchema>;
export interface ExpenseReadBackend {
	expenseChoices: (input: ExpenseChoicesInput) => Promise<ExpenseChoicesPage>;
	getExpense: (input: GetExpenseInput) => Promise<ExpenseDetail>;
	listExpenses: (input: ListExpensesInput) => Promise<ExpensePage>;
}
