import { z } from "zod";
import { verifyCurrency } from "../domain/money";
import { cycleDateSchema } from "./cycleContracts";

const id = z.string().min(1).max(200);
const name = z
	.string()
	.min(1)
	.max(200)
	.refine((value) => value.trim().length > 0);
const rawStyle = z.string().max(200).nullable();
const rawCurrency = z.string().max(200).nullable();
const currency = z.string().refine((value) => {
	try {
		verifyCurrency(value);
		return true;
	} catch {
		return false;
	}
});
const pageInput = {
	cursor: z.string().min(1).max(8192).nullable().optional(),
	limit: z
		.number()
		.int()
		.min(1)
		.max(50)
		.default(20)
		.describe(
			"Rows scanned BEFORE filtering; empty resumable pages are valid."
		),
	mode: z.enum(["exact", "partial"]).default("exact"),
	query: z.string().max(200).trim().min(1).optional(),
	sort: z.enum(["order_asc", "order_desc"]).default("order_asc"),
};
export const categoryListInputSchema = z.strictObject({
	...pageInput,
	categoryTypeId: id.nullable().optional(),
	cycleId: id,
	includeHidden: z.boolean().default(false),
});
export const categoryGetInputSchema = z.strictObject({ categoryId: id });
export const categoryPreviousInputSchema = z.strictObject({
	...pageInput,
	currentCycleId: id,
	includeHidden: z.boolean().default(false),
});
export const categoryTypeListInputSchema = z.strictObject(pageInput);
export const categoryTypeGetInputSchema = z.strictObject({
	categoryTypeId: id,
});

const ref = z.strictObject({ id, name });
export const categoryCycleContextSchema = z
	.strictObject({
		...ref.shape,
		endDate: cycleDateSchema,
		startDate: cycleDateSchema,
	})
	.refine((cycle) => cycle.startDate < cycle.endDate);
const audit = {
	createdAt: z.number().finite().nonnegative(),
	createdSource: z.enum(["web", "cli", "cli_agent", "mcp"]).nullable(),
	lastModifiedSource: z.enum(["web", "cli", "cli_agent", "mcp"]).nullable(),
	revision: z
		.number()
		.int()
		.positive()
		.safe()
		.describe(
			"Legacy records without a revision use 1, matching guarded edits."
		),
	updatedAt: z.number().finite().nonnegative().nullable(),
};
export const categoryPlanSchema = z.strictObject({
	amount: z.number().finite().nonnegative().nullable(),
	available: z
		.boolean()
		.describe(
			"Verified amount and snapshot unit; never the user's current preference."
		),
	currency: currency.nullable(),
	currencySource: z.enum(["plan_snapshot", "unknown"]),
	moneyStatus: z.enum(["known", "unknown", "unsupported", "unset"]),
});
export const categoryActualSchema = z
	.strictObject({
		available: z.boolean(),
		complete: z.literal(true),
		error: z
			.enum([
				"NO_EXPENSES",
				"MONEY_CURRENCY_UNKNOWN",
				"MONEY_CURRENCY_UNSUPPORTED",
				"MONEY_AMOUNT_UNSAFE",
			])
			.nullable(),
		expenseCount: z.number().int().min(0).max(500),
		scope: z.literal("category_all_expenses"),
		totals: z
			.array(
				z.strictObject({ amount: z.number().finite().nonnegative(), currency })
			)
			.max(8)
			.nullable(),
	})
	.describe(
		"All linked expenses, at most 500; overflow fails closed. Unknown/unsupported units suppress ALL totals; an empty set has no guessed currency or zero amount. Currency groups are not FX conversion."
	);
export const categoryMetadataSchema = z.strictObject({
	categoryType: z.strictObject({ ...ref.shape, color: rawStyle }).nullable(),
	cycle: categoryCycleContextSchema,
	icon: rawStyle,
	id,
	isHidden: z.boolean(),
	name,
	order: z.number().finite(),
	plan: categoryPlanSchema,
	planCurrencySnapshot: rawCurrency.describe(
		"Raw stored snapshot; unsupported legacy values are retained, not relabeled."
	),
	plannedAmount: z.number().finite().nonnegative().nullable(),
	usage: categoryActualSchema,
	...audit,
});
const pageResult = {
	complete: z
		.boolean()
		.describe(
			"Index scan exhaustion, NOT a history snapshot or cross-page aggregate."
		),
	globalFilteredCount: z.number().int().min(0).max(50).nullable(),
	isDone: z.boolean(),
	matchingMode: z.enum(["exact", "partial"]),
	nextCursor: z
		.string()
		.min(1)
		.max(8192)
		.nullable()
		.describe(
			"Bound to user, credential and normalized selectors; token refresh requires restarting. Concurrent edits are not snapshot isolated."
		),
	normalizedQuery: z.string().max(400).nullable(),
	pageMatchedCount: z.number().int().min(0).max(50),
	scanIncomplete: z.boolean(),
	scanned: z.number().int().min(0).max(50),
};
export const categoryPageSchema = z.strictObject({
	...pageResult,
	categories: z.array(categoryMetadataSchema).max(50),
	cycle: categoryCycleContextSchema,
	includeHidden: z.boolean(),
});
export const categoryDetailSchema = z.strictObject({
	category: categoryMetadataSchema,
});
export const categoryPreviousPageSchema = z
	.strictObject({
		...pageResult,
		comparison: z.literal("trim_case_insensitive_name"),
		currentCategoryCount: z.number().int().min(0).max(500),
		currentCycle: categoryCycleContextSchema,
		currentNamesComplete: z.literal(true),
		includeHidden: z.boolean(),
		sourceCycle: categoryCycleContextSchema.nullable(),
		suggestions: z
			.array(
				z.strictObject({
					category: categoryMetadataSchema,
					priorActual: categoryActualSchema,
					priorPlanned: categoryPlanSchema,
				})
			)
			.max(50),
	})
	.describe(
		"Read-only suggestions from the unique nearest strictly earlier cycle start. Current names include hidden categories; at most 500 current categories, otherwise fail closed. No plan is created or changed."
	);
export const categoryTypeMetadataSchema = z.strictObject({
	color: rawStyle.describe(
		"Bounded raw legacy style; not a claim of valid CSS/hex and never fabricated."
	),
	id,
	name,
	order: z.number().finite().nullable(),
	usage: z
		.strictObject({
			categoryCount: z.number().int().min(0).max(500),
			complete: z.literal(true),
			cycleCount: z.number().int().min(0).max(500),
			hiddenCategoryCount: z.number().int().min(0).max(500),
			scope: z.literal("all_cycles"),
		})
		.describe(
			"All indexed category links, across cycles; at most 500, otherwise fail closed. Every joined category and cycle must be owned."
		),
	...audit,
});
export const categoryTypePageSchema = z.strictObject({
	...pageResult,
	types: z.array(categoryTypeMetadataSchema).max(50),
});
export const categoryTypeDetailSchema = z.strictObject({
	categoryType: categoryTypeMetadataSchema,
});
export type CategoryListInput = z.input<typeof categoryListInputSchema>;
export type CategoryGetInput = z.input<typeof categoryGetInputSchema>;
export type CategoryPreviousInput = z.input<typeof categoryPreviousInputSchema>;
export type CategoryTypeListInput = z.input<typeof categoryTypeListInputSchema>;
export type CategoryTypeGetInput = z.input<typeof categoryTypeGetInputSchema>;
export type CategoryMetadata = z.output<typeof categoryMetadataSchema>;
export type CategoryActual = z.output<typeof categoryActualSchema>;
export type CategoryTypeMetadata = z.output<typeof categoryTypeMetadataSchema>;
export type CategoryPage = z.output<typeof categoryPageSchema>;
export type CategoryDetail = z.output<typeof categoryDetailSchema>;
export type CategoryPreviousPage = z.output<typeof categoryPreviousPageSchema>;
export type CategoryTypePage = z.output<typeof categoryTypePageSchema>;
export type CategoryTypeDetail = z.output<typeof categoryTypeDetailSchema>;
export interface CategoryReadBackend {
	getCategory: (input: CategoryGetInput) => Promise<CategoryDetail>;
	getType: (input: CategoryTypeGetInput) => Promise<CategoryTypeDetail>;
	listCategories: (input: CategoryListInput) => Promise<CategoryPage>;
	listTypes: (input: CategoryTypeListInput) => Promise<CategoryTypePage>;
	previousUnused: (
		input: CategoryPreviousInput
	) => Promise<CategoryPreviousPage>;
}
