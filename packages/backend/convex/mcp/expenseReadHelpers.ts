import { ConvexError } from "convex/values";
import { z } from "zod";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { validateLocalDate } from "../domain/dates";
import {
	sumMoneyByCurrency,
	verifyCurrency,
	verifyMoney,
} from "../domain/money";
import { getRevision } from "../domain/revisions";
import type { McpCredential } from "./access";
import { fail } from "./errors";
import {
	type ExpenseMetadata,
	expenseMetadataSchema,
} from "./expenseReadContracts";

const encoder = new TextEncoder();
export const parseExpenseInput = <T>(
	schema: z.ZodType<T>,
	input: unknown
): T => {
	const parsed = schema.safeParse(input);
	return parsed.success ? parsed.data : fail("INVALID_INPUT");
};
export const boundExpenseResult = <T>(
	schema: z.ZodType<T>,
	result: unknown
): T => {
	const parsed = schema.safeParse(result);
	if (!parsed.success) {
		return fail("DATA_INTEGRITY_ERROR");
	}
	if (encoder.encode(JSON.stringify(parsed.data)).byteLength > 32_768) {
		return fail("RESOURCE_LIMIT_EXCEEDED");
	}
	return parsed.data;
};
export const boundedText = (value: string, max: number): string => {
	if (value.length > max) {
		return fail("RESOURCE_LIMIT_EXCEEDED");
	}
	return value;
};
export const namedRef = (row: { _id: string; name: string }) => ({
	id: boundedText(row._id, 200),
	name: boundedText(row.name, 200),
});
type OwnedTable =
	| "expenses"
	| "expense_cycles"
	| "categories"
	| "accounts"
	| "tags"
	| "account_types"
	| "category_types";
/** Input references use indistinguishable not-found; broken stored joins fail integrity. */
export const ownedExpenseEntity = async <T extends OwnedTable>(
	ctx: QueryCtx,
	userId: Id<"users">,
	table: T,
	value: string,
	storedJoin = false
): Promise<Doc<T>> => {
	const id = ctx.db.normalizeId(table, value);
	const row = id ? await ctx.db.get(id) : null;
	if (!row || row.userId !== userId) {
		return fail(storedJoin ? "DATA_INTEGRITY_ERROR" : "RESOURCE_NOT_FOUND");
	}
	return row;
};
export const checkedCategory = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	value: string,
	storedJoin = true
) => {
	const category = await ownedExpenseEntity(
		ctx,
		userId,
		"categories",
		value,
		storedJoin
	);
	await ownedExpenseEntity(
		ctx,
		userId,
		"expense_cycles",
		category.cycleId,
		true
	);
	const categoryType = category.categoryTypeId
		? await ownedExpenseEntity(
				ctx,
				userId,
				"category_types",
				category.categoryTypeId,
				true
			)
		: null;
	return { category, categoryType };
};
export const checkedAccount = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	value: string,
	storedJoin = true
) => {
	const account = await ownedExpenseEntity(
		ctx,
		userId,
		"accounts",
		value,
		storedJoin
	);
	const accountType = await ownedExpenseEntity(
		ctx,
		userId,
		"account_types",
		account.accountTypeId,
		true
	);
	return { account, accountType };
};
export const currencyContext = (snapshot?: string) => {
	if (snapshot === undefined) {
		return {
			currency: null,
			currencySource: "unknown" as const,
			moneyStatus: "unknown" as const,
			warnings: ["MONEY_CURRENCY_UNKNOWN" as const],
		};
	}
	try {
		return {
			currency: verifyCurrency(snapshot),
			currencySource: "expense_snapshot" as const,
			moneyStatus: "known" as const,
			warnings: [],
		};
	} catch {
		return {
			currency: null,
			currencySource: "unknown" as const,
			moneyStatus: "unsupported" as const,
			warnings: ["MONEY_CURRENCY_UNSUPPORTED" as const],
		};
	}
};
export const verifyExpenseMoney = (amount: number, currency?: string) => {
	if (!Number.isFinite(amount) || amount <= 0) {
		return fail("MONEY_AMOUNT_INVALID");
	}
	const context = currencyContext(currency);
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
	return context;
};
export const presentExpense = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	row: Doc<"expenses">
): Promise<ExpenseMetadata> => {
	if (row.userId !== userId) {
		return fail("DATA_INTEGRITY_ERROR");
	}
	try {
		validateLocalDate(row.date);
	} catch {
		return fail("DATA_INTEGRITY_ERROR");
	}
	const money = verifyExpenseMoney(row.amount, row.currencySnapshot);
	const cycle = row.cycleId
		? await ownedExpenseEntity(ctx, userId, "expense_cycles", row.cycleId, true)
		: null;
	const category = row.categoryId
		? (await checkedCategory(ctx, userId, row.categoryId)).category
		: null;
	if (category && category.cycleId !== row.cycleId) {
		return fail("DATA_INTEGRITY_ERROR");
	}
	const account = row.accountId
		? (await checkedAccount(ctx, userId, row.accountId)).account
		: null;
	if ((row.tagIds?.length ?? 0) > 20) {
		return fail("RESOURCE_LIMIT_EXCEEDED");
	}
	if (new Set(row.tagIds).size !== (row.tagIds?.length ?? 0)) {
		return fail("DATA_INTEGRITY_ERROR");
	}
	const tags: ExpenseMetadata["tags"] = [];
	for (const tagId of row.tagIds ?? []) {
		tags.push(
			// biome-ignore lint/performance/noAwaitInLoops: Walk the expense tag links in order and fail on the first invalid one.
			namedRef(await ownedExpenseEntity(ctx, userId, "tags", tagId, true))
		);
	}
	return boundExpenseResult(expenseMetadataSchema, {
		amount: row.amount,
		date: row.date,
		id: boundedText(row._id, 200),
		...money,
		account: account ? namedRef(account) : null,
		category: category ? namedRef(category) : null,
		createdAt: row.createdAt,
		createdSource: row.createdSource ?? null,
		cycle: cycle ? namedRef(cycle) : null,
		lastModifiedSource: row.lastModifiedSource ?? null,
		note: row.spentOn === undefined ? null : boundedText(row.spentOn, 2000),
		revision: getRevision(row.revision),
		tags,
	});
};
export const expensePageTotals = (rows: ExpenseMetadata[]) => {
	if (rows.some((row) => row.moneyStatus === "unknown")) {
		return {
			pageTotals: null,
			pageTotalsError: "MONEY_CURRENCY_UNKNOWN" as const,
		};
	}
	if (rows.some((row) => row.moneyStatus === "unsupported")) {
		return {
			pageTotals: null,
			pageTotalsError: "MONEY_CURRENCY_UNSUPPORTED" as const,
		};
	}
	try {
		return { pageTotals: sumMoneyByCurrency(rows), pageTotalsError: null };
	} catch {
		return {
			pageTotals: null,
			pageTotalsError: "MONEY_AMOUNT_UNSAFE" as const,
		};
	}
};
const payloadSchema = z.strictObject({
	binding: z.string().regex(/^[a-f0-9]{64}$/u),
	cursor: z.string().min(1).max(4096),
	version: z.literal(1),
});
const envelopeSchema = z.strictObject({
	payload: z.string().min(1).max(7000),
	signature: z.string().regex(/^[a-f0-9]{64}$/u),
});
const hex = (bytes: ArrayBuffer) =>
	Array.from(new Uint8Array(bytes), (byte) =>
		byte.toString(16).padStart(2, "0")
	).join("");
export const expenseCursorBinding = async (selectors: unknown) =>
	hex(
		await crypto.subtle.digest(
			"SHA-256",
			encoder.encode(JSON.stringify(selectors))
		)
	);
/** Same tokenHash MAC pattern as cycles: tamper binding, NOT authorization.
 * Credential refresh/reconnection requires restarting. Always enforce access and
 * the user's index range independently, including for reconstructed envelopes.
 */
const sign = async (
	payload: string,
	credential: McpCredential,
	userId: Id<"users">
) => {
	const key = await crypto.subtle.importKey(
		"raw",
		encoder.encode(credential.tokenHash),
		{ hash: "SHA-256", name: "HMAC" },
		false,
		["sign"]
	);
	return hex(
		await crypto.subtle.sign(
			"HMAC",
			key,
			encoder.encode(JSON.stringify([userId, credential.resource, payload]))
		)
	);
};
export const encodeExpenseCursor = async (
	cursor: string,
	binding: string,
	credential: McpCredential,
	userId: Id<"users">
) => {
	const parsed = payloadSchema.safeParse({ binding, cursor, version: 1 });
	if (!parsed.success) {
		return fail("RESOURCE_LIMIT_EXCEEDED");
	}
	const payload = JSON.stringify(parsed.data);
	const result = JSON.stringify({
		payload,
		signature: await sign(payload, credential, userId),
	});
	return boundedText(result, 8192);
};
export const decodeExpenseCursor = async (
	cursor: string | null | undefined,
	binding: string,
	credential: McpCredential,
	userId: Id<"users">
) => {
	if (cursor === null || cursor === undefined) {
		return null;
	}
	let envelope: z.output<typeof envelopeSchema>;
	let payload: z.output<typeof payloadSchema>;
	try {
		envelope = envelopeSchema.parse(JSON.parse(cursor));
		payload = payloadSchema.parse(JSON.parse(envelope.payload));
	} catch {
		return fail("INVALID_INPUT");
	}
	if (
		payload.binding !== binding ||
		envelope.signature !== (await sign(envelope.payload, credential, userId))
	) {
		return fail("INVALID_INPUT");
	}
	return payload.cursor;
};
export const expenseScanCoverage = async (
	page: { isDone: boolean; continueCursor: string; page: unknown[] },
	matched: number,
	first: boolean,
	binding: string,
	credential: McpCredential,
	userId: Id<"users">
) => ({
	complete: page.isDone,
	globalFilteredCount: page.isDone && first ? matched : null,
	isDone: page.isDone,
	nextCursor: page.isDone
		? null
		: await encodeExpenseCursor(
				page.continueCursor,
				binding,
				credential,
				userId
			),
	pageMatchedCount: matched,
	scanIncomplete: !page.isDone,
	scanned: page.page.length,
});
const CURSOR_ERROR = /cursor/iu;
export const expenseCursorFailure = (
	error: unknown,
	cursor: string | null
): never => {
	if (
		cursor !== null &&
		error instanceof Error &&
		CURSOR_ERROR.test(error.message)
	) {
		return fail("INVALID_INPUT");
	}
	throw error;
};
