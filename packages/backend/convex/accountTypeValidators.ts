// biome-ignore-all lint/style/useFilenamingConvention: Convex module paths cannot contain hyphens.
import { v } from "convex/values";
import { actionSourceValidator } from "./domain/actionSource";

export const accountTypeBalanceNatureValidator = v.union(
	v.literal("asset"),
	v.literal("liability")
);

export const resolvedAccountTypeFields = {
	accountTypeBalanceNature: accountTypeBalanceNatureValidator,
	accountTypeColor: v.union(v.string(), v.null()),
	accountTypeIcon: v.union(v.string(), v.null()),
	accountTypeName: v.string(),
} as const;

export const nullableResolvedAccountTypeFields = {
	accountTypeBalanceNature: v.union(
		accountTypeBalanceNatureValidator,
		v.null()
	),
	accountTypeColor: v.union(v.string(), v.null()),
	accountTypeIcon: v.union(v.string(), v.null()),
	accountTypeId: v.union(v.id("account_types"), v.null()),
	accountTypeName: v.union(v.string(), v.null()),
} as const;

export const accountTypeValidator = v.object({
	_creationTime: v.number(),
	_id: v.id("account_types"),
	balanceNature: accountTypeBalanceNatureValidator,
	color: v.optional(v.string()),
	createdAt: v.number(),
	createdSource: v.optional(actionSourceValidator),
	icon: v.optional(v.string()),
	isArchived: v.optional(v.boolean()),
	lastModifiedSource: v.optional(actionSourceValidator),
	name: v.string(),
	normalizedName: v.string(),
	order: v.number(),
	revision: v.optional(v.number()),
	updatedAt: v.optional(v.number()),
	userId: v.id("users"),
});

export const accountTypeListValidator = v.array(accountTypeValidator);

export const accountTypeUsageValidator = v.object({
	accountCount: v.number(),
	canDelete: v.boolean(),
	hasMoreAccounts: v.boolean(),
});

export const accountTypeSeedResultValidator = v.object({
	createdAccountTypeIds: v.array(v.id("account_types")),
	createdCount: v.number(),
});

export const accountTypeRemoveResultValidator = v.object({
	success: v.literal(true),
});
