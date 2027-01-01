import { ConvexError } from "convex/values";
import type { Doc, Id, TableNames } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { withoutSavedUnits } from "./currencyWrite";
import {
	type ExpenseEditInput,
	expenseEditReferenceSchema,
	prepareExpenseEditSchema,
} from "./expenseEditContracts";
import { omitEmptyInlineTags } from "./expenseInlineTagContracts";
import {
	type ExpenseWriteErrorCode,
	expenseWriteErrorCodeSchema,
} from "./expenseWriteContracts";

export type ExpenseEditContext = QueryCtx | MutationCtx;
export class ExpenseEditFailure extends Error {
	readonly code: ExpenseWriteErrorCode;
	constructor(code: ExpenseWriteErrorCode) {
		super(code);
		this.code = code;
	}
}
export const rejectExpenseEdit = (code: ExpenseWriteErrorCode): never => {
	throw new ExpenseEditFailure(code);
};
export const knownExpenseEditFailure = (
	error: unknown
): ExpenseEditFailure | null => {
	if (error instanceof ExpenseEditFailure) {
		return error;
	}
	if (!(error instanceof ConvexError)) {
		return null;
	}
	const data: unknown = error.data;
	const parsed = expenseWriteErrorCodeSchema.safeParse(
		data && typeof data === "object" && "code" in data ? data.code : data
	);
	return parsed.success ? new ExpenseEditFailure(parsed.data) : null;
};
export const parseExpenseEditInput = (raw: unknown): ExpenseEditInput => {
	const parsed = prepareExpenseEditSchema.safeParse(raw);
	return parsed.success
		? omitEmptyInlineTags(parsed.data)
		: rejectExpenseEdit("INVALID_INPUT");
};
export const editRevision = (value: number | undefined) => {
	const revision = value ?? 1;
	return Number.isSafeInteger(revision) && revision > 0
		? revision
		: rejectExpenseEdit("DATA_INTEGRITY_ERROR");
};
export const nextEditRevision = (revision: number) =>
	revision < Number.MAX_SAFE_INTEGER
		? revision + 1
		: rejectExpenseEdit("RESOURCE_LIMIT_EXCEEDED");
export const editReference = (doc: {
	_id: string;
	name: string;
	revision?: number;
}) => {
	const parsed = expenseEditReferenceSchema.safeParse({
		id: doc._id,
		name: doc.name,
		revision: editRevision(doc.revision),
	});
	return parsed.success
		? parsed.data
		: rejectExpenseEdit("DATA_INTEGRITY_ERROR");
};
export const ownedEditReference = async <T extends TableNames>(
	ctx: ExpenseEditContext,
	table: T,
	value: string,
	userId: Id<"users">,
	deps: unknown[],
	missingCode: "RESOURCE_NOT_FOUND" | "REVISION_CONFLICT" = "RESOURCE_NOT_FOUND"
): Promise<Doc<T>> => {
	const id = ctx.db.normalizeId(table, value);
	const doc = id ? await ctx.db.get(id) : null;
	if (!(doc && "userId" in doc) || doc.userId !== userId) {
		return rejectExpenseEdit(missingCode);
	}
	deps.push(withoutSavedUnits(doc));
	return doc;
};
