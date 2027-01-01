import { ConvexError } from "convex/values";
import type { Doc, Id, TableNames } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { withoutSavedUnits } from "./currencyWrite";
import { expenseEditReferenceSchema } from "./expenseEditContracts";
import { knownExpenseEditFailure } from "./expenseEditValidationHelpers";
import {
	type HighImpactErrorCode,
	highImpactCommandSchema,
	highImpactErrorCodeSchema,
} from "./highImpactContracts";
export type HighImpactContext = QueryCtx | MutationCtx;
export const rejectHighImpact = (code: HighImpactErrorCode): never => {
	throw new ConvexError({ code, retryable: false });
};
export const knownHighImpactFailure = (
	error: unknown
): HighImpactErrorCode | null => {
	const old = knownExpenseEditFailure(error);
	if (old) {
		return old.code;
	}
	if (!(error instanceof ConvexError)) {
		return null;
	}
	const data: unknown = error.data;
	const parsed = highImpactErrorCodeSchema.safeParse(
		data && typeof data === "object" && "code" in data ? data.code : data
	);
	return parsed.success ? parsed.data : null;
};
export const parseHighImpactCommand = (raw: unknown) => {
	const parsed = highImpactCommandSchema.safeParse(raw);
	return parsed.success ? parsed.data : rejectHighImpact("INVALID_INPUT");
};
export const highImpactRevision = (value: number | undefined) => {
	const revision = value ?? 1;
	return Number.isSafeInteger(revision) && revision > 0
		? revision
		: rejectHighImpact("DATA_INTEGRITY_ERROR");
};
export const nextHighImpactRevision = (value: number | undefined) => {
	const revision = highImpactRevision(value);
	return revision < Number.MAX_SAFE_INTEGER
		? revision + 1
		: rejectHighImpact("RESOURCE_LIMIT_EXCEEDED");
};
export const assertHighImpactRevision = (
	actual: number | undefined,
	expected: number
) => {
	if (highImpactRevision(actual) !== expected) {
		rejectHighImpact("REVISION_CONFLICT");
	}
};
export const highImpactReference = (doc: {
	_id: string;
	name: string;
	revision?: number;
}) => {
	const parsed = expenseEditReferenceSchema.safeParse({
		id: doc._id,
		name: doc.name,
		revision: highImpactRevision(doc.revision),
	});
	return parsed.success
		? parsed.data
		: rejectHighImpact("DATA_INTEGRITY_ERROR");
};
export const ownedHighImpact = async <T extends TableNames>(
	ctx: HighImpactContext,
	table: T,
	value: string,
	userId: Id<"users">,
	deps: unknown[]
): Promise<Doc<T>> => {
	const id = ctx.db.normalizeId(table, value);
	const doc = id ? await ctx.db.get(id) : null;
	if (!(doc && "userId" in doc) || doc.userId !== userId) {
		return rejectHighImpact("RESOURCE_NOT_FOUND");
	}
	deps.push(withoutSavedUnits(doc));
	if ("name" in doc && typeof doc.name === "string") {
		highImpactReference({
			_id: doc._id,
			name: doc.name,
			revision: "revision" in doc ? doc.revision : undefined,
		});
	}
	return doc;
};
export const boundedHighImpact = <T extends object>(
	rows: T[],
	deps: unknown[]
): T[] => {
	if (rows.length > 1000) {
		return rejectHighImpact("RESOURCE_LIMIT_EXCEEDED");
	}
	deps.push(rows.map(withoutSavedUnits));
	return rows;
};
