import { ConvexError } from "convex/values";
import type { Doc, Id, TableNames } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { normalizeSpentOnForSearch } from "../domain/expenseOperations";
import { sumLedgerAmounts, verifyMoney } from "../domain/money";
import { getRevision } from "../domain/revisions";
import { currencyForWrite, withoutSavedUnits } from "./currencyWrite";
import { cycleDateSchema } from "./cycleContracts";
import { resolveDate } from "./dates";
import { omitEmptyInlineTags } from "./expenseInlineTagContracts";
import { resolveInlineExpenseTags } from "./expenseInlineTagHelpers";
import {
	type ExpenseCreateInput,
	type ExpenseCreateProposal,
	type ExpenseWriteErrorCode,
	expenseCreateProposalSchema,
	expenseWriteErrorCodeSchema,
	prepareExpenseCreateSchema,
} from "./expenseWriteContracts";

export const MAX_EXPENSE_CYCLE_SCAN = 10_000;
export const MAX_EXPENSE_CATEGORY_SCAN = 1000;
type Context = QueryCtx | MutationCtx;

/** Only known, pre-write domain failures may become durable failed receipts. */
export class ExpenseWriteFailure extends Error {
	readonly code: ExpenseWriteErrorCode;
	constructor(code: ExpenseWriteErrorCode) {
		super(code);
		this.code = code;
	}
}
export const rejectExpenseWrite = (code: ExpenseWriteErrorCode): never => {
	throw new ExpenseWriteFailure(code);
};
export const knownExpenseWriteFailure = (
	error: unknown
): ExpenseWriteFailure | null => {
	if (error instanceof ExpenseWriteFailure) {
		return error;
	}
	if (!(error instanceof ConvexError)) {
		return null;
	}
	const data: unknown = error.data;
	let code: unknown = data;
	if (data && typeof data === "object" && "code" in data) {
		({ code } = data);
	}
	const parsed = expenseWriteErrorCodeSchema.safeParse(code);
	return parsed.success ? new ExpenseWriteFailure(parsed.data) : null;
};
export const parseExpenseInput = (raw: unknown): ExpenseCreateInput => {
	const parsed = prepareExpenseCreateSchema.safeParse(raw);
	return parsed.success
		? omitEmptyInlineTags(parsed.data)
		: rejectExpenseWrite("INVALID_INPUT");
};
const owned = async <T extends TableNames>(
	ctx: Context,
	table: T,
	value: string,
	userId: Id<"users">,
	missingCode: "RESOURCE_NOT_FOUND" | "REVISION_CONFLICT" = "RESOURCE_NOT_FOUND"
): Promise<Doc<T>> => {
	const id = ctx.db.normalizeId(table, value);
	const doc = id ? await ctx.db.get(id) : null;
	if (!(doc && "userId" in doc) || doc.userId !== userId) {
		return rejectExpenseWrite(missingCode);
	}
	return doc;
};
const validateCycle = (cycle: Doc<"expense_cycles">) => {
	if (
		!(
			cycleDateSchema.safeParse(cycle.startDate).success &&
			cycleDateSchema.safeParse(cycle.endDate).success
		) ||
		cycle.startDate >= cycle.endDate
	) {
		rejectExpenseWrite("DATA_INTEGRITY_ERROR");
	}
};
const resolveCycle = async (
	ctx: Context,
	userId: Id<"users">,
	input: ExpenseCreateInput,
	date: string
) => {
	if (input.cycleId === null) {
		return null;
	}
	if (input.cycleId !== undefined) {
		const cycle = await owned(ctx, "expense_cycles", input.cycleId, userId);
		validateCycle(cycle);
		if (date < cycle.startDate || date >= cycle.endDate) {
			return rejectExpenseWrite("CATEGORY_CYCLE_MISMATCH");
		}
		return cycle;
	}
	// Bound the entire owned indexed predecessor range, not a misleading 500-row sample.
	// Filtering after the bound still finds older containing cycles behind newer ended ones.
	const candidates = await ctx.db
		.query("expense_cycles")
		.withIndex("by_userId_dates", (q) =>
			q.eq("userId", userId).lte("startDate", date)
		)
		.take(MAX_EXPENSE_CYCLE_SCAN + 1);
	if (candidates.length > MAX_EXPENSE_CYCLE_SCAN) {
		return rejectExpenseWrite("RESOURCE_LIMIT_EXCEEDED");
	}
	for (const candidate of candidates) {
		validateCycle(candidate);
	}
	const matches = candidates.filter((cycle) => cycle.endDate > date);
	if (matches.length > 1) {
		return rejectExpenseWrite("CYCLE_AMBIGUOUS");
	}
	return matches[0] ?? null;
};
const resolveAccount = async (
	ctx: Context,
	user: Doc<"users">,
	input: ExpenseCreateInput
) => {
	const accountId =
		input.accountId === undefined ? user.defaultAccountId : input.accountId;
	if (input.accountId === undefined && !accountId) {
		return rejectExpenseWrite("DEFAULT_REQUIRED");
	}
	if (!accountId) {
		return { account: null, accountType: null };
	}
	let account: Doc<"accounts">;
	let accountType: Doc<"account_types">;
	try {
		account = await owned(ctx, "accounts", accountId, user._id);
		accountType = await owned(
			ctx,
			"account_types",
			account.accountTypeId,
			user._id
		);
		if (account.isArchived || accountType.isArchived) {
			rejectExpenseWrite("ACCOUNT_ARCHIVED");
		}
	} catch (error) {
		if (input.accountId === undefined && error instanceof ExpenseWriteFailure) {
			return rejectExpenseWrite("DEFAULT_REQUIRED");
		}
		throw error;
	}
	const revision = getRevision(account.revision);
	if (!Number.isSafeInteger(revision) || revision < 1) {
		return rejectExpenseWrite("DATA_INTEGRITY_ERROR");
	}
	if (revision === Number.MAX_SAFE_INTEGER) {
		return rejectExpenseWrite("RESOURCE_LIMIT_EXCEEDED");
	}
	return { account, accountType };
};
const previousYear = (date: string): string => {
	const year = Number(date.slice(0, 4)) - 1;
	const candidate = `${String(year).padStart(4, "0")}${date.slice(4)}`;
	// Clamp February 29 to February 28 rather than rolling into March.
	return cycleDateSchema.safeParse(candidate).success
		? candidate
		: `${String(year).padStart(4, "0")}-02-28`;
};
const inferCategory = async (
	ctx: Context,
	userId: Id<"users">,
	cycle: Doc<"expense_cycles"> | null,
	input: ExpenseCreateInput,
	date: string
) => {
	const normalizedNote = normalizeSpentOnForSearch(input.note ?? undefined);
	if (!(cycle && normalizedNote)) {
		return { category: null, evidence: [] };
	}
	const expenses = await ctx.db
		.query("expenses")
		.withIndex("by_userId_normalizedSpentOn_date", (q) =>
			q
				.eq("userId", userId)
				.eq("normalizedSpentOn", normalizedNote)
				.gte("date", previousYear(date))
				.lt("date", date)
		)
		.order("desc")
		.take(3);
	if (expenses.length < 3) {
		return { category: null, evidence: expenses.map(withoutSavedUnits) };
	}
	const historicalCategories = await Promise.all(
		expenses.map(async (expense) =>
			expense.categoryId ? await ctx.db.get(expense.categoryId) : null
		)
	);
	const names = new Set(
		historicalCategories.map((category) =>
			category?.userId === userId
				? category.name.trim().toLocaleLowerCase()
				: null
		)
	);
	const [name] = names;
	if (names.size !== 1 || !name) {
		return {
			category: null,
			evidence: [
				expenses.map(withoutSavedUnits),
				historicalCategories.map((row) => row && withoutSavedUnits(row)),
			],
		};
	}
	const categories = await ctx.db
		.query("categories")
		.withIndex("by_cycleId", (q) => q.eq("cycleId", cycle._id))
		.take(MAX_EXPENSE_CATEGORY_SCAN + 1);
	if (categories.length > MAX_EXPENSE_CATEGORY_SCAN) {
		return rejectExpenseWrite("RESOURCE_LIMIT_EXCEEDED");
	}
	const matches = categories.filter(
		(category) =>
			category.userId === userId &&
			!category.isHidden &&
			category.name.trim().toLocaleLowerCase() === name
	);
	if (matches.length > 1) {
		return rejectExpenseWrite("DEFAULT_REQUIRED");
	}
	return {
		category: matches[0] ?? null,
		evidence: [
			expenses.map(withoutSavedUnits),
			historicalCategories.map((row) => row && withoutSavedUnits(row)),
			matches.map(withoutSavedUnits),
		],
	};
};
const resolveCategory = async (
	ctx: Context,
	userId: Id<"users">,
	cycle: Doc<"expense_cycles"> | null,
	input: ExpenseCreateInput,
	date: string
) => {
	let category: Doc<"categories"> | null;
	let evidence: unknown = null;
	if (input.categoryId === undefined) {
		const inferred = await inferCategory(ctx, userId, cycle, input, date);
		({ category, evidence } = inferred);
	} else {
		category =
			input.categoryId === null
				? null
				: await owned(ctx, "categories", input.categoryId, userId);
	}
	if (category?.isHidden) {
		return rejectExpenseWrite("RESOURCE_NOT_FOUND");
	}
	if (category && (!cycle || category.cycleId !== cycle._id)) {
		return rejectExpenseWrite("CATEGORY_CYCLE_MISMATCH");
	}
	const categoryType = category?.categoryTypeId
		? await owned(ctx, "category_types", category.categoryTypeId, userId)
		: null;
	return { category, categoryType, evidence };
};
const reference = (doc: { _id: string; name: string } | null) =>
	doc ? { id: doc._id, name: doc.name } : null;

const sourceFor = <T extends "user_default" | "history" | "date">(
	present: boolean,
	supplied: string | null | undefined,
	fallback: T
): "none" | "explicit" | T => {
	if (!present) {
		return "none";
	}
	return supplied === undefined ? fallback : "explicit";
};
const balanceFor = (
	account: Doc<"accounts"> | null,
	amount: number
): ExpenseCreateProposal["balance"] => {
	if (!account) {
		return null;
	}
	const before = sumLedgerAmounts([account.currentBalance]);
	return {
		after: sumLedgerAmounts([before, -amount]),
		before,
		delta: -amount,
		expectedRevision: getRevision(account.revision),
		resultingRevision: getRevision(account.revision) + 1,
	};
};
export const expenseProfileFingerprint = (user: Doc<"users">): string =>
	JSON.stringify({
		currency: currencyForWrite(user),
		defaultAccountId: user.defaultAccountId ?? null,
		timezone: user.timezone ?? null,
	});

/** Reused at preflight/prepare/commit. Commit passes preparedAt to freeze local today.
 * Fingerprint is private dependency evidence, not a payload-based deduplication key.
 */
export const resolveExpenseCreate = async (
	ctx: Context,
	user: Doc<"users">,
	input: ExpenseCreateInput,
	preparedAt: number,
	expectedNewNames?: readonly string[]
) => {
	const date = resolveDate(input.date, user.timezone, preparedAt);
	const cycle = await resolveCycle(ctx, user._id, input, date);
	const { account, accountType } = await resolveAccount(ctx, user, input);
	const { category, evidence, categoryType } = await resolveCategory(
		ctx,
		user._id,
		cycle,
		input,
		date
	);
	const { newTagNames, tagIds } = await resolveInlineExpenseTags(
		ctx,
		user._id,
		input.tagIds ?? [],
		input.newTagNames,
		expectedNewNames
	);
	const tags = await Promise.all(
		tagIds.map(
			async (id) =>
				await owned(
					ctx,
					"tags",
					id,
					user._id,
					expectedNewNames ? "REVISION_CONFLICT" : "RESOURCE_NOT_FOUND"
				)
		)
	);
	const currency = currencyForWrite(user, input.currency);
	const { amount } = verifyMoney({ amount: input.amount, currency });
	const balance = balanceFor(account, amount);
	const raw: ExpenseCreateProposal = {
		account: reference(account),
		accountType: accountType
			? {
					balanceNature: accountType.balanceNature,
					id: accountType._id,
					name: accountType.name,
				}
			: null,
		amount,
		balance,
		category: reference(category),
		currency,
		cycle: cycle
			? {
					endDate: cycle.endDate,
					id: cycle._id,
					name: cycle.name,
					startDate: cycle.startDate,
				}
			: null,
		date,
		...(newTagNames.length ? { newTagNames } : {}),
		note: input.note ?? null,
		sources: {
			account: sourceFor(!!account, input.accountId, "user_default"),
			category: sourceFor(!!category, input.categoryId, "history"),
			currency: input.currency === undefined ? "user_default" : "explicit",
			cycle: sourceFor(!!cycle, input.cycleId, "date"),
			date: input.date === undefined ? "user_timezone" : "explicit",
		},
		tags: tags.map((tag) => ({ id: tag._id, name: tag.name })),
		warnings:
			balance && balance.after < 0
				? [
						{
							code: "NEGATIVE_BALANCE",
							message:
								"This expense subtracts from the recorded balance, making it negative. No bank payment or liability sign conversion is performed.",
						},
					]
				: [],
	};
	const parsed = expenseCreateProposalSchema.safeParse(raw);
	if (!parsed.success) {
		return rejectExpenseWrite("DATA_INTEGRITY_ERROR");
	}
	const proposal = parsed.data;
	const fingerprint = JSON.stringify({
		account: account ? withoutSavedUnits(account) : null,
		accountType,
		category: category ? withoutSavedUnits(category) : null,
		categoryType,
		cycle,
		evidence,
		profile: expenseProfileFingerprint(user),
		proposal,
		tags,
	});
	return { account, category, cycle, fingerprint, proposal, tags };
};
