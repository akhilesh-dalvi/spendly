import {
	type ApiFromModules,
	type FunctionArgs,
	type FunctionReturnType,
	makeFunctionReference,
} from "convex/server";
import { v } from "convex/values";
import type { z } from "zod";
import type { Doc, Id } from "../_generated/dataModel";
import { internalQuery, type QueryCtx } from "../_generated/server";
import { resolvePreferredCurrency } from "../domain/currencies";
import { sumStoredAmounts } from "../domain/money";
import { type McpCredential, requireAccess } from "./access";
import {
	ACCOUNT_TOTALS_LIMIT,
	type AccountLedgerEntry,
	type AccountMetadata,
	type AccountTypeMetadata,
	accountBalanceInputSchema,
	accountBalancePageSchema,
	accountDetailSchema,
	accountGetInputSchema,
	accountLedgerInputSchema,
	accountLedgerPageSchema,
	accountListInputSchema,
	accountPageSchema,
	accountTotalsInputSchema,
	accountTotalsSchema,
	accountTypeDetailSchema,
	accountTypeGetInputSchema,
	accountTypeListInputSchema,
	accountTypePageSchema,
} from "./accountReadContracts";
import {
	accountMatching,
	accountNameMatches,
	accountPageSummary,
	accountUsageBudget,
	presentAccount,
	presentAccountLedgerEntry,
	presentAccountType,
	stripAccountCredentials,
} from "./accountReadHelpers";
import { accountReadsEnabled, READ_SCOPE } from "./config";
import { fail } from "./errors";
import {
	boundExpenseResult,
	decodeExpenseCursor,
	expenseCursorBinding,
	expenseCursorFailure,
	expenseScanCoverage,
	isUnsafeAmount,
	ownedExpenseEntity,
	parseExpenseInput,
} from "./expenseReadHelpers";

const credentials = { resource: v.string(), tokenHash: v.string() };
const pagination = {
	cursor: v.optional(v.union(v.string(), v.null())),
	limit: v.optional(v.number()),
};
const discovery = {
	includeArchived: v.optional(v.boolean()),
	mode: v.optional(v.union(v.literal("exact"), v.literal("partial"))),
	query: v.optional(v.string()),
};
const accountArgs = {
	...credentials,
	...pagination,
	...discovery,
	accountTypeId: v.optional(v.string()),
	sort: v.optional(
		v.union(v.literal("created_asc"), v.literal("created_desc"))
	),
};
const authorize = async (ctx: QueryCtx, credential: McpCredential) => {
	if (!accountReadsEnabled()) {
		return fail("FEATURE_NOT_ENABLED");
	}
	return await requireAccess(ctx, credential, READ_SCOPE);
};
const accountPage = async (
	ctx: QueryCtx,
	user: Doc<"users">,
	credential: McpCredential,
	input: z.output<typeof accountListInputSchema>,
	operation: "list" | "balances"
) => {
	if (input.accountTypeId !== undefined) {
		await ownedExpenseEntity(
			ctx,
			user._id,
			"account_types",
			input.accountTypeId
		);
	}
	const matching = accountMatching(input);
	const binding = await expenseCursorBinding([
		"accounts",
		resolvePreferredCurrency(user.currency),
		operation,
		matching,
		input.accountTypeId ?? null,
		input.sort,
	]);
	const cursor = await decodeExpenseCursor(
		input.cursor,
		binding,
		credential,
		user._id
	);
	const page = await (async () => {
		try {
			return await ctx.db
				.query("accounts")
				.withIndex("by_userId_createdAt", (q) => q.eq("userId", user._id))
				.order(input.sort === "created_desc" ? "desc" : "asc")
				.paginate({ cursor, numItems: input.limit });
		} catch (error) {
			return expenseCursorFailure(error, cursor);
		}
	})();
	const accounts: AccountMetadata[] = [];
	const matched: Doc<"accounts">[] = [];
	for (const row of page.page) {
		// Validate ownership and joins before applying caller filters.
		// biome-ignore lint/performance/noAwaitInLoops: Walk the bounded page in order and stop on the first invalid ownership join.
		const account = await presentAccount(ctx, user, row);
		if (
			accountNameMatches(account.name, input) &&
			(input.includeArchived || !account.isArchived) &&
			(input.accountTypeId === undefined ||
				input.accountTypeId === row.accountTypeId)
		) {
			accounts.push(account);
			matched.push(row);
		}
	}
	return {
		matched,
		page: {
			accounts,
			...matching,
			...(await expenseScanCoverage(
				page,
				accounts.length,
				cursor === null,
				binding,
				credential,
				user._id
			)),
		},
	};
};
export const list = internalQuery({
	args: accountArgs,
	handler: async (ctx, args) => {
		const { user } = await authorize(ctx, args);
		const input = parseExpenseInput(
			accountListInputSchema,
			stripAccountCredentials(args)
		);
		return boundExpenseResult(
			accountPageSchema,
			(await accountPage(ctx, user, args, input, "list")).page
		);
	},
});
export const get = internalQuery({
	args: { ...credentials, accountId: v.string() },
	handler: async (ctx, args) => {
		const { user } = await authorize(ctx, args);
		const input = parseExpenseInput(
			accountGetInputSchema,
			stripAccountCredentials(args)
		);
		const account = await ownedExpenseEntity(
			ctx,
			user._id,
			"accounts",
			input.accountId
		);
		return boundExpenseResult(accountDetailSchema, {
			account: await presentAccount(ctx, user, account),
		});
	},
});
export const balances = internalQuery({
	args: accountArgs,
	handler: async (ctx, args) => {
		const { user } = await authorize(ctx, args);
		const input = parseExpenseInput(
			accountBalanceInputSchema,
			stripAccountCredentials(args)
		);
		const { matched, page } = await accountPage(
			ctx,
			user,
			args,
			input,
			"balances"
		);
		return boundExpenseResult(accountBalancePageSchema, {
			...page,
			summary: accountPageSummary(
				matched,
				resolvePreferredCurrency(user.currency)
			),
		});
	},
});
export const totals = internalQuery({
	args: { ...credentials, ...discovery, accountTypeId: v.optional(v.string()) },
	handler: async (ctx, args) => {
		const { user } = await authorize(ctx, args);
		const input = parseExpenseInput(
			accountTotalsInputSchema,
			stripAccountCredentials(args)
		);
		const verifiedTypes = new Set<Id<"account_types">>();
		if (input.accountTypeId !== undefined) {
			const selected = await ownedExpenseEntity(
				ctx,
				user._id,
				"account_types",
				input.accountTypeId
			);
			verifiedTypes.add(selected._id);
		}
		const accounts = await ctx.db
			.query("accounts")
			.withIndex("by_userId", (q) => q.eq("userId", user._id))
			.take(ACCOUNT_TOTALS_LIMIT + 1);
		if (accounts.length > ACCOUNT_TOTALS_LIMIT) {
			return fail("RESOURCE_LIMIT_EXCEEDED");
		}
		const matchedAmounts: number[] = [];
		let archivedAccountsExcluded = 0;
		for (const account of accounts) {
			if (account.userId !== user._id) {
				return fail("DATA_INTEGRITY_ERROR");
			}
			if (!verifiedTypes.has(account.accountTypeId)) {
				// biome-ignore lint/performance/noAwaitInLoops: Read each distinct type once and stop on the first corrupt join.
				await ownedExpenseEntity(
					ctx,
					user._id,
					"account_types",
					account.accountTypeId,
					true
				);
				verifiedTypes.add(account.accountTypeId);
			}
			if (
				!accountNameMatches(account.name, input) ||
				(input.accountTypeId !== undefined &&
					input.accountTypeId !== account.accountTypeId)
			) {
				continue;
			}
			if (!input.includeArchived && account.isArchived) {
				archivedAccountsExcluded += 1;
			} else {
				matchedAmounts.push(account.currentBalance);
			}
		}
		const base = {
			...accountMatching(input),
			accountCount: matchedAmounts.length,
			accountLimit: ACCOUNT_TOTALS_LIMIT,
			accountsScanned: accounts.length,
			accountTypeId: input.accountTypeId ?? null,
			archivedAccountsExcluded,
			balanceKind: "current_not_historical",
			fxConversions: 0,
			scope: "all_matching_accounts",
		};
		if (matchedAmounts.length === 0) {
			return boundExpenseResult(accountTotalsSchema, {
				...base,
				error: null,
				status: "no_matching_accounts",
				total: null,
			});
		}
		try {
			return boundExpenseResult(accountTotalsSchema, {
				...base,
				error: null,
				status: "complete",
				total: {
					amount: sumStoredAmounts(matchedAmounts),
					currency: resolvePreferredCurrency(user.currency),
				},
			});
		} catch (error) {
			if (!isUnsafeAmount(error)) {
				throw error;
			}
			return boundExpenseResult(accountTotalsSchema, {
				...base,
				error: "MONEY_AMOUNT_UNSAFE",
				status: "total_unavailable",
				total: null,
			});
		}
	},
});
export const ledger = internalQuery({
	args: {
		...credentials,
		...pagination,
		accountId: v.string(),
		from: v.optional(v.string()),
		sort: v.optional(v.union(v.literal("date_asc"), v.literal("date_desc"))),
		to: v.optional(v.string()),
		type: v.optional(
			v.union(
				v.literal("opening_balance"),
				v.literal("expense"),
				v.literal("manual_adjustment"),
				v.literal("transfer_in"),
				v.literal("transfer_out")
			)
		),
	},
	handler: async (ctx, args) => {
		const { user } = await authorize(ctx, args);
		const input = parseExpenseInput(
			accountLedgerInputSchema,
			stripAccountCredentials(args)
		);
		const account = await ownedExpenseEntity(
			ctx,
			user._id,
			"accounts",
			input.accountId
		);
		const metadata = await presentAccount(ctx, user, account);
		const binding = await expenseCursorBinding([
			"accounts.ledger",
			resolvePreferredCurrency(user.currency),
			account._id,
			input.from ?? null,
			input.to ?? null,
			input.type ?? null,
			input.sort,
		]);
		const cursor = await decodeExpenseCursor(
			input.cursor,
			binding,
			args,
			user._id
		);
		const page = await (async () => {
			try {
				return await ctx.db
					.query("account_transactions")
					.withIndex("by_accountId_date_createdAt", (q) => {
						const range = q.eq("accountId", account._id);
						if (input.from && input.to) {
							return range.gte("date", input.from).lt("date", input.to);
						}
						if (input.from) {
							return range.gte("date", input.from);
						}
						if (input.to) {
							return range.lt("date", input.to);
						}
						return range;
					})
					.order(input.sort === "date_asc" ? "asc" : "desc")
					.paginate({ cursor, numItems: input.limit });
			} catch (error) {
				return expenseCursorFailure(error, cursor);
			}
		})();
		const entries: AccountLedgerEntry[] = [];
		for (const row of page.page) {
			// biome-ignore lint/performance/noAwaitInLoops: Validate each ledger row in order before admitting the page.
			const entry = await presentAccountLedgerEntry(
				ctx,
				user,
				account._id,
				row
			);
			if (input.type === undefined || row.type === input.type) {
				entries.push(entry);
			}
		}
		return boundExpenseResult(accountLedgerPageSchema, {
			account: metadata,
			balanceAfterKind: "recorded_historical_not_current",
			entries,
			from: input.from ?? null,
			to: input.to ?? null,
			type: input.type ?? null,
			...(await expenseScanCoverage(
				page,
				entries.length,
				cursor === null,
				binding,
				args,
				user._id
			)),
		});
	},
});
export const types = internalQuery({
	args: {
		...credentials,
		...pagination,
		...discovery,
		sort: v.optional(v.union(v.literal("order_asc"), v.literal("order_desc"))),
	},
	handler: async (ctx, args) => {
		const { user } = await authorize(ctx, args);
		const input = parseExpenseInput(
			accountTypeListInputSchema,
			stripAccountCredentials(args)
		);
		const matching = accountMatching(input);
		const binding = await expenseCursorBinding([
			"accounts.types",
			matching,
			input.sort,
		]);
		const cursor = await decodeExpenseCursor(
			input.cursor,
			binding,
			args,
			user._id
		);
		const page = await (async () => {
			try {
				return await ctx.db
					.query("account_types")
					.withIndex("by_userId_order", (q) => q.eq("userId", user._id))
					.order(input.sort === "order_desc" ? "desc" : "asc")
					.paginate({ cursor, numItems: input.limit });
			} catch (error) {
				return expenseCursorFailure(error, cursor);
			}
		})();
		const budget = accountUsageBudget();
		const result: AccountTypeMetadata[] = [];
		for (const row of page.page) {
			// biome-ignore lint/performance/noAwaitInLoops: Charge the shared usage budget before reading the next account type.
			const metadata = await presentAccountType(ctx, user._id, row, budget);
			if (
				accountNameMatches(metadata.name, input) &&
				(input.includeArchived || !metadata.isArchived)
			) {
				result.push(metadata);
			}
		}
		return boundExpenseResult(accountTypePageSchema, {
			types: result,
			...matching,
			...(await expenseScanCoverage(
				page,
				result.length,
				cursor === null,
				binding,
				args,
				user._id
			)),
		});
	},
});
export const type = internalQuery({
	args: { ...credentials, accountTypeId: v.string() },
	handler: async (ctx, args) => {
		const { user } = await authorize(ctx, args);
		const input = parseExpenseInput(
			accountTypeGetInputSchema,
			stripAccountCredentials(args)
		);
		const accountType = await ownedExpenseEntity(
			ctx,
			user._id,
			"account_types",
			input.accountTypeId
		);
		return boundExpenseResult(accountTypeDetailSchema, {
			accountType: await presentAccountType(
				ctx,
				user._id,
				accountType,
				accountUsageBudget()
			),
		});
	},
});
type AccountApi = ApiFromModules<{
	accounts: {
		list: typeof list;
		get: typeof get;
		balances: typeof balances;
		totals: typeof totals;
		ledger: typeof ledger;
		types: typeof types;
		type: typeof type;
	};
}>["accounts"];
export const accountReadRefs = {
	balances: makeFunctionReference<
		"query",
		FunctionArgs<AccountApi["balances"]>,
		FunctionReturnType<AccountApi["balances"]>
	>("mcp/accountReads:balances"),
	get: makeFunctionReference<
		"query",
		FunctionArgs<AccountApi["get"]>,
		FunctionReturnType<AccountApi["get"]>
	>("mcp/accountReads:get"),
	ledger: makeFunctionReference<
		"query",
		FunctionArgs<AccountApi["ledger"]>,
		FunctionReturnType<AccountApi["ledger"]>
	>("mcp/accountReads:ledger"),
	list: makeFunctionReference<
		"query",
		FunctionArgs<AccountApi["list"]>,
		FunctionReturnType<AccountApi["list"]>
	>("mcp/accountReads:list"),
	totals: makeFunctionReference<
		"query",
		FunctionArgs<AccountApi["totals"]>,
		FunctionReturnType<AccountApi["totals"]>
	>("mcp/accountReads:totals"),
	type: makeFunctionReference<
		"query",
		FunctionArgs<AccountApi["type"]>,
		FunctionReturnType<AccountApi["type"]>
	>("mcp/accountReads:type"),
	types: makeFunctionReference<
		"query",
		FunctionArgs<AccountApi["types"]>,
		FunctionReturnType<AccountApi["types"]>
	>("mcp/accountReads:types"),
};
