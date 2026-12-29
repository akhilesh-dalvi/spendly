import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { validateLocalDate } from "../domain/dates";
import { sumMoneyByCurrency, verifyMoney } from "../domain/money";
import { getRevision } from "../domain/revisions";
import {
	type AccountMetadata,
	type AccountTypeMetadata,
	accountLedgerEntrySchema,
	accountMetadataSchema,
	accountTypeMetadataSchema,
} from "./accountReadContracts";
import { fail } from "./errors";
import {
	boundExpenseResult,
	boundedText,
	checkedAccount,
	currencyContext,
	namedRef,
	ownedExpenseEntity,
} from "./expenseReadHelpers";

export const stripAccountCredentials = (args: {
	tokenHash: string;
	resource: string;
}) => {
	const { tokenHash: _tokenHash, resource: _resource, ...input } = args;
	return input;
};
export const accountMatching = (input: {
	query?: string;
	mode: "exact" | "partial";
	includeArchived: boolean;
}) => ({
	includeArchived: input.includeArchived,
	matchingMode: input.mode,
	normalizedQuery: input.query?.trim().toLowerCase() ?? null,
});
export const accountNameMatches = (
	name: string,
	input: { query?: string; mode: "exact" | "partial" }
) => {
	if (input.query === undefined) {
		return true;
	}
	const candidate = name.trim().toLowerCase();
	const query = input.query.trim().toLowerCase();
	return input.mode === "exact"
		? candidate === query
		: candidate.includes(query);
};
interface AuditFields {
	createdAt: number;
	createdSource?: "web" | "cli" | "cli_agent" | "mcp";
	lastModifiedSource?: "web" | "cli" | "cli_agent" | "mcp";
	revision?: number;
	updatedAt?: number;
}
const audit = (row: AuditFields) => ({
	createdAt: row.createdAt,
	createdSource: row.createdSource ?? null,
	lastModifiedSource: row.lastModifiedSource ?? null,
	revision: getRevision(row.revision),
	updatedAt: row.updatedAt ?? null,
});
/** Unknown unit remains readable, but cannot establish minor precision or support totals. */
export const verifyAccountReadMoney = (
	amounts: number[],
	snapshot?: string
) => {
	const context = currencyContext(snapshot);
	for (const amount of amounts) {
		if (
			!Number.isFinite(amount) ||
			Math.abs(amount) > Number.MAX_SAFE_INTEGER
		) {
			return fail("MONEY_AMOUNT_UNSAFE");
		}
		if (context.currency !== null) {
			try {
				verifyMoney({ amount, currency: context.currency });
			} catch (error) {
				if (
					error instanceof ConvexError &&
					error.data === "MONEY_PRECISION_INVALID"
				) {
					return fail("MONEY_PRECISION_INVALID");
				}
				return fail("MONEY_AMOUNT_UNSAFE");
			}
		}
	}
	return { currency: context.currency, moneyStatus: context.moneyStatus };
};
const typeRef = (row: Doc<"account_types">) => ({
	...namedRef(row),
	balanceNature: row.balanceNature,
	color: row.color === undefined ? null : boundedText(row.color, 200),
	icon: row.icon === undefined ? null : boundedText(row.icon, 200),
	isArchived: row.isArchived ?? false,
});
export const presentAccount = async (
	ctx: QueryCtx,
	user: Doc<"users">,
	row: Doc<"accounts">
): Promise<AccountMetadata> => {
	if (row.userId !== user._id) {
		return fail("DATA_INTEGRITY_ERROR");
	}
	const accountType = await ownedExpenseEntity(
		ctx,
		user._id,
		"account_types",
		row.accountTypeId,
		true
	);
	const money = verifyAccountReadMoney(
		[row.currentBalance, row.startingBalance],
		row.currency
	);
	return boundExpenseResult(accountMetadataSchema, {
		...namedRef(row),
		accountType: typeRef(accountType),
		activeChoice: !(row.isArchived || accountType.isArchived),
		balanceNature: accountType.balanceNature,
		isArchived: row.isArchived ?? false,
		isDefault: user.defaultAccountId === row._id,
		storedCurrency:
			row.currency === undefined ? null : boundedText(row.currency, 200),
		...money,
		currencySource: money.currency === null ? "unknown" : "account_currency",
		currentBalance: row.currentBalance,
		openingBalance: row.startingBalance,
		...audit(row),
	});
};
export const accountPageSummary = (rows: AccountMetadata[]) => {
	const base = {
		accountCount: rows.length,
		balanceKind: "current_not_historical" as const,
		fxConversions: 0 as const,
		scope: "matched_page_only" as const,
	};
	if (rows.some((row) => row.moneyStatus !== "known")) {
		return {
			...base,
			available: false,
			currentTotals: null,
			error: rows.some((row) => row.moneyStatus === "unknown")
				? ("MONEY_CURRENCY_UNKNOWN" as const)
				: ("MONEY_CURRENCY_UNSUPPORTED" as const),
			openingTotals: null,
		};
	}
	try {
		return {
			...base,
			available: true,
			currentTotals: sumMoneyByCurrency(
				rows.map((row) => ({
					amount: row.currentBalance,
					currency: row.currency,
				}))
			),
			error: null,
			openingTotals: sumMoneyByCurrency(
				rows.map((row) => ({
					amount: row.openingBalance,
					currency: row.currency,
				}))
			),
		};
	} catch {
		return {
			...base,
			available: false,
			currentTotals: null,
			error: "MONEY_AMOUNT_UNSAFE" as const,
			openingTotals: null,
		};
	}
};
const ACCOUNT_TYPE_USAGE_LIMIT = 1000;
const ACCOUNT_USAGE_READ_BUDGET = 5000;
/** Bounds total usage fanout as well as the per-type full/lower-bound count. */
export const accountUsageBudget = () => {
	let read = 0;
	return (count: number) => {
		read += count;
		if (read > ACCOUNT_USAGE_READ_BUDGET) {
			return fail("RESOURCE_LIMIT_EXCEEDED");
		}
	};
};
export const presentAccountType = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	row: Doc<"account_types">,
	budget: ReturnType<typeof accountUsageBudget>
): Promise<AccountTypeMetadata> => {
	if (row.userId !== userId) {
		return fail("DATA_INTEGRITY_ERROR");
	}
	const accounts = await ctx.db
		.query("accounts")
		.withIndex("by_accountTypeId", (q) => q.eq("accountTypeId", row._id))
		.take(ACCOUNT_TYPE_USAGE_LIMIT + 1);
	budget(accounts.length);
	let archived = 0;
	for (const [index, account] of accounts.entries()) {
		// Verify even the overflow sentinel; do not turn corrupt foreign usage into a count.
		if (account.userId !== userId || account.accountTypeId !== row._id) {
			return fail("DATA_INTEGRITY_ERROR");
		}
		if (index < ACCOUNT_TYPE_USAGE_LIMIT && account.isArchived) {
			archived += 1;
		}
	}
	const complete = accounts.length <= ACCOUNT_TYPE_USAGE_LIMIT;
	const count = Math.min(accounts.length, ACCOUNT_TYPE_USAGE_LIMIT);
	return boundExpenseResult(accountTypeMetadataSchema, {
		...typeRef(row),
		activeChoice: !row.isArchived,
		order: row.order,
		usage: {
			accountCount: count,
			activeAccountCount: count - archived,
			archivedAccountCount: archived,
			canDelete: complete && count === 0,
			complete,
			countKind: complete ? "exact" : "verified_lower_bound",
			scope: "all_accounts_including_archived",
		},
		...audit(row),
	});
};
const absentLink = (linked: boolean) => ({
	availability: linked ? ("missing" as const) : ("not_linked" as const),
	id: null,
});
const expenseLink = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	id?: Id<"expenses">
) => {
	if (!id) {
		return absentLink(false);
	}
	const expense = await ctx.db.get(id);
	if (!expense) {
		return absentLink(true);
	}
	if (expense.userId !== userId) {
		return fail("DATA_INTEGRITY_ERROR");
	}
	return {
		availability: "available" as const,
		id: boundedText(expense._id, 200),
	};
};
const transferLink = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	row: Doc<"account_transactions">
) => {
	if (!row.transferId) {
		return absentLink(false);
	}
	const transfer = await ctx.db.get(row.transferId);
	if (!transfer) {
		return absentLink(true);
	}
	if (
		transfer.userId !== userId ||
		(transfer.fromAccountId !== row.accountId &&
			transfer.toAccountId !== row.accountId)
	) {
		return fail("DATA_INTEGRITY_ERROR");
	}
	await checkedAccount(ctx, userId, transfer.fromAccountId);
	await checkedAccount(ctx, userId, transfer.toAccountId);
	return {
		availability: "available" as const,
		id: boundedText(transfer._id, 200),
	};
};
export const presentAccountLedgerEntry = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	accountId: Id<"accounts">,
	row: Doc<"account_transactions">
) => {
	if (row.userId !== userId || row.accountId !== accountId) {
		return fail("DATA_INTEGRITY_ERROR");
	}
	try {
		validateLocalDate(row.date);
	} catch {
		return fail("DATA_INTEGRITY_ERROR");
	}
	const money = verifyAccountReadMoney(
		[row.amount, row.balanceAfter],
		row.currencySnapshot
	);
	return boundExpenseResult(accountLedgerEntrySchema, {
		accountId,
		amount: row.amount,
		balanceAfter: row.balanceAfter,
		createdAt: row.createdAt,
		date: row.date,
		id: boundedText(row._id, 200),
		note: row.note === undefined ? null : boundedText(row.note, 2000),
		recordedCurrencySnapshot:
			row.currencySnapshot === undefined
				? null
				: boundedText(row.currencySnapshot, 200),
		source: row.source ?? null,
		type: row.type,
		...money,
		currencySource:
			money.currency === null ? "unknown" : "transaction_snapshot",
		expense: await expenseLink(ctx, userId, row.expenseId),
		transfer: await transferLink(ctx, userId, row),
	});
};
