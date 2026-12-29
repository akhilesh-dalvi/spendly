import { z } from "zod";
import { verifyCurrency } from "../domain/money";
import { cycleDateSchema } from "./cycleContracts";

const id = z.string().min(1).max(200);
const name = z
	.string()
	.min(1)
	.max(200)
	.refine((value) => value.trim().length > 0);
const currency = z.string().refine((value) => {
	try {
		verifyCurrency(value);
		return true;
	} catch {
		return false;
	}
});
const rawText = z.string().max(200).nullable();
const pageInput = {
	cursor: z.string().min(1).max(8192).nullable().optional(),
	limit: z
		.number()
		.int()
		.min(1)
		.max(50)
		.default(20)
		.describe(
			"Rows scanned before filtering; empty continuation pages are valid."
		),
};
const discovery = {
	includeArchived: z.boolean().default(false),
	mode: z.enum(["exact", "partial"]).default("exact"),
	query: z.string().max(200).trim().min(1).optional(),
};
const accountSelectors = {
	...pageInput,
	...discovery,
	accountTypeId: id.optional(),
	sort: z.enum(["created_asc", "created_desc"]).default("created_asc"),
};
export const accountListInputSchema = z.strictObject(accountSelectors);
export const accountGetInputSchema = z.strictObject({ accountId: id });
export const accountBalanceInputSchema = z.strictObject(accountSelectors);
export const accountLedgerInputSchema = z
	.strictObject({
		...pageInput,
		accountId: id,
		from: cycleDateSchema
			.optional()
			.describe(
				"Inclusive recorded date; no historical balance reconstruction."
			),
		sort: z.enum(["date_asc", "date_desc"]).default("date_desc"),
		to: cycleDateSchema.optional().describe("Exclusive recorded date."),
		type: z
			.enum([
				"opening_balance",
				"expense",
				"manual_adjustment",
				"transfer_in",
				"transfer_out",
			])
			.optional(),
	})
	.refine((input) => !(input.from && input.to) || input.from < input.to);
export const accountTypeListInputSchema = z.strictObject({
	...pageInput,
	...discovery,
	sort: z.enum(["order_asc", "order_desc"]).default("order_asc"),
});
export const accountTypeGetInputSchema = z.strictObject({ accountTypeId: id });
const source = z.enum(["web", "cli", "cli_agent", "mcp"]).nullable();
const audit = {
	createdAt: z.number().finite().nonnegative(),
	createdSource: source,
	lastModifiedSource: source,
	revision: z
		.number()
		.int()
		.positive()
		.safe()
		.describe("Absent legacy revisions are 1."),
	updatedAt: z.number().finite().nonnegative().nullable(),
};
const nature = z.enum(["asset", "liability"]);
export const accountTypeReferenceSchema = z.strictObject({
	balanceNature: nature,
	color: rawText,
	icon: rawText,
	id,
	isArchived: z.boolean(),
	name,
});
const moneyContext = {
	currency: currency.nullable(),
	moneyStatus: z.enum(["known", "unknown", "unsupported"]),
};
export const accountMetadataSchema = z.strictObject({
	accountType: accountTypeReferenceSchema,
	activeChoice: z
		.boolean()
		.describe(
			"False for archived accounts OR an archived type; existing joins remain visible."
		),
	balanceNature: nature,
	id,
	isArchived: z.boolean(),
	isDefault: z.boolean(),
	name,
	storedCurrency: rawText,
	...moneyContext,
	currencySource: z.enum(["account_currency", "unknown"]),
	currentBalance: z
		.number()
		.finite()
		.describe(
			"Current stored balance, not a date-filtered or historical balance. Raw signed value; no liability inversion."
		),
	openingBalance: z.number().finite(),
	...audit,
});
const coverage = {
	complete: z
		.boolean()
		.describe(
			"Index scan exhausted; not a snapshot guarantee or cross-page aggregate."
		),
	globalFilteredCount: z.number().int().min(0).max(50).nullable(),
	isDone: z.boolean(),
	nextCursor: z
		.string()
		.min(1)
		.max(8192)
		.nullable()
		.describe(
			"Credential/user/query bound; restart after token refresh. Concurrent edits are not snapshot isolated."
		),
	pageMatchedCount: z.number().int().min(0).max(50),
	scanIncomplete: z.boolean(),
	scanned: z.number().int().min(0).max(50),
};
const matching = {
	includeArchived: z.boolean(),
	matchingMode: z.enum(["exact", "partial"]),
	normalizedQuery: z.string().max(400).nullable(),
};
export const accountPageSchema = z.strictObject({
	...coverage,
	...matching,
	accounts: z.array(accountMetadataSchema).max(50),
});
export const accountDetailSchema = z.strictObject({
	account: accountMetadataSchema,
});
const totals = z
	.array(z.strictObject({ amount: z.number().finite(), currency }))
	.max(8)
	.nullable();
export const accountBalancePageSchema = z.strictObject({
	...accountPageSchema.shape,
	summary: z
		.strictObject({
			accountCount: z.number().int().min(0).max(50),
			available: z.boolean(),
			balanceKind: z.literal("current_not_historical"),
			currentTotals: totals,
			error: z
				.enum([
					"MONEY_CURRENCY_UNKNOWN",
					"MONEY_CURRENCY_UNSUPPORTED",
					"MONEY_AMOUNT_UNSAFE",
				])
				.nullable(),
			fxConversions: z.literal(0),
			openingTotals: totals,
			scope: z.literal("matched_page_only"),
		})
		.describe(
			"Exact separate currency groups, never FX or a full-history sum. Any unknown unit suppresses ALL totals."
		),
});
const linkedRef = z
	.strictObject({
		availability: z.enum(["not_linked", "missing", "available"]),
		id: id.nullable(),
	})
	.describe(
		"Only an existing owned record exposes its ID; missing deleted records are not ownership proof."
	);
export const accountLedgerEntrySchema = z.strictObject({
	accountId: id,
	amount: z.number().finite(),
	balanceAfter: z
		.number()
		.finite()
		.describe(
			"Recorded historical balance-after; not today's current balance and not recalculated for backdating."
		),
	createdAt: z.number().finite().nonnegative(),
	date: cycleDateSchema,
	id,
	note: z.string().max(2000).nullable(),
	recordedCurrencySnapshot: rawText,
	source,
	type: z.enum([
		"opening_balance",
		"expense",
		"manual_adjustment",
		"transfer_in",
		"transfer_out",
	]),
	...moneyContext,
	currencySource: z.enum(["transaction_snapshot", "unknown"]),
	expense: linkedRef,
	transfer: linkedRef,
});
export const accountLedgerPageSchema = z.strictObject({
	...coverage,
	account: accountMetadataSchema,
	balanceAfterKind: z.literal("recorded_historical_not_current"),
	entries: z.array(accountLedgerEntrySchema).max(50),
	from: cycleDateSchema.nullable(),
	to: cycleDateSchema.nullable(),
	type: accountLedgerEntrySchema.shape.type.nullable(),
});
export const accountTypeMetadataSchema = z.strictObject({
	...accountTypeReferenceSchema.shape,
	activeChoice: z.boolean(),
	order: z.number().finite(),
	usage: z.strictObject({
		accountCount: z.number().int().min(0).max(1000),
		activeAccountCount: z.number().int().min(0).max(1000),
		archivedAccountCount: z.number().int().min(0).max(1000),
		canDelete: z
			.boolean()
			.describe(
				"Informational eligibility only, never mutation authorization; true only for complete verified empty usage."
			),
		complete: z.boolean(),
		countKind: z.enum(["exact", "verified_lower_bound"]),
		scope: z.literal("all_accounts_including_archived"),
	}),
	...audit,
});
export const accountTypePageSchema = z.strictObject({
	...coverage,
	...matching,
	types: z.array(accountTypeMetadataSchema).max(50),
});
export const accountTypeDetailSchema = z.strictObject({
	accountType: accountTypeMetadataSchema,
});
export type AccountListInput = z.input<typeof accountListInputSchema>;
export type AccountGetInput = z.input<typeof accountGetInputSchema>;
export type AccountBalanceInput = z.input<typeof accountBalanceInputSchema>;
export type AccountLedgerInput = z.input<typeof accountLedgerInputSchema>;
export type AccountTypeListInput = z.input<typeof accountTypeListInputSchema>;
export type AccountTypeGetInput = z.input<typeof accountTypeGetInputSchema>;
export type AccountMetadata = z.output<typeof accountMetadataSchema>;
export type AccountLedgerEntry = z.output<typeof accountLedgerEntrySchema>;
export type AccountTypeMetadata = z.output<typeof accountTypeMetadataSchema>;
export type AccountPage = z.output<typeof accountPageSchema>;
export type AccountDetail = z.output<typeof accountDetailSchema>;
export type AccountBalancePage = z.output<typeof accountBalancePageSchema>;
export type AccountLedgerPage = z.output<typeof accountLedgerPageSchema>;
export type AccountTypePage = z.output<typeof accountTypePageSchema>;
export type AccountTypeDetail = z.output<typeof accountTypeDetailSchema>;
export interface AccountReadBackend {
	balances: (input: AccountBalanceInput) => Promise<AccountBalancePage>;
	getAccount: (input: AccountGetInput) => Promise<AccountDetail>;
	getType: (input: AccountTypeGetInput) => Promise<AccountTypeDetail>;
	ledger: (input: AccountLedgerInput) => Promise<AccountLedgerPage>;
	listAccounts: (input: AccountListInput) => Promise<AccountPage>;
	listTypes: (input: AccountTypeListInput) => Promise<AccountTypePage>;
}
