import { ConvexError } from "convex/values";
import type { Doc, Id, TableNames } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
	type CategoryWriteCommand,
	type CategoryWriteErrorCode,
	categoryWriteCommandSchema,
	categoryWriteErrorCodeSchema,
} from "./categoryWriteContracts";
import { cycleDateSchema } from "./cycleContracts";

export type CategoryWriteContext = QueryCtx | MutationCtx;
export class CategoryWriteFailure extends Error {
	readonly code: CategoryWriteErrorCode;
	constructor(code: CategoryWriteErrorCode) {
		super(code);
		this.code = code;
	}
}
export const rejectCategoryWrite = (code: CategoryWriteErrorCode): never => {
	throw new CategoryWriteFailure(code);
};
export const knownCategoryWriteFailure = (
	error: unknown
): CategoryWriteFailure | null => {
	if (error instanceof CategoryWriteFailure) {
		return error;
	}
	if (!(error instanceof ConvexError)) {
		return null;
	}
	const data: unknown = error.data;
	const code =
		data && typeof data === "object" && "code" in data ? data.code : data;
	const parsed = categoryWriteErrorCodeSchema.safeParse(code);
	return parsed.success ? new CategoryWriteFailure(parsed.data) : null;
};
export const parseCategoryCommand = (input: unknown): CategoryWriteCommand => {
	const parsed = categoryWriteCommandSchema.safeParse(input);
	return parsed.success ? parsed.data : rejectCategoryWrite("INVALID_INPUT");
};
export const ownedCategoryDependency = async <T extends TableNames>(
	ctx: CategoryWriteContext,
	table: T,
	value: string,
	userId: Id<"users">
): Promise<Doc<T>> => {
	const id = ctx.db.normalizeId(table, value);
	const doc = id ? await ctx.db.get(id) : null;
	if (!(doc && "userId" in doc) || doc.userId !== userId) {
		return rejectCategoryWrite("RESOURCE_NOT_FOUND");
	}
	return doc;
};
export const validateCategoryCycle = (cycle: Doc<"expense_cycles">) => {
	if (
		!(
			cycleDateSchema.safeParse(cycle.startDate).success &&
			cycleDateSchema.safeParse(cycle.endDate).success
		) ||
		cycle.startDate >= cycle.endDate
	) {
		rejectCategoryWrite("DATA_INTEGRITY_ERROR");
	}
};
export const categoryReference = (doc: { _id: string; name: string }) => ({
	id: doc._id,
	name: doc.name,
});
export const categoryCycleReference = (doc: Doc<"expense_cycles">) => ({
	...categoryReference(doc),
	endDate: doc.endDate,
	startDate: doc.startDate,
});
export const normalizeCategoryName = (value: string) =>
	value.trim().toLowerCase();
