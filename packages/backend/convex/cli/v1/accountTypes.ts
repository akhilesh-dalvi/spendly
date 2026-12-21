// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.
import { ConvexError, type Infer, v } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { mutation, query } from "../../_generated/server";
import {
	createAccountType,
	getAccountTypeAfterWrite,
	isAccountTypeInUse,
	nextAccountTypeUpdatedAt,
	prepareAccountTypeCreate,
	prepareAccountTypeUpdate,
	validateAccountTypeOwnership,
} from "../../accountTypeHelpers";
import { accountTypeBalanceNatureValidator } from "../../accountTypeValidators";
import { resolveCliActionSource } from "../../domain/actionSource";
import {
	DELETION_CONFIRMATION_LIFETIME_MS,
	executeIdempotentMutation,
	fingerprintRequest,
} from "../../domain/idempotency";
import { getCurrentUser } from "../../helpers";
import { withCliErrors } from "./errors";
import { accountTypeMetadataValidator } from "./validators";

const MAXIMUM_ACCOUNT_TYPES = 1000;

const accountTypeEditViewValidator = accountTypeMetadataValidator.extend({
	isArchived: v.boolean(),
});

const accountTypeValidator = accountTypeEditViewValidator.extend({
	createdAt: v.string(),
	order: v.number(),
	updatedAt: v.string(),
});

const presentEditView = (accountType: Doc<"account_types">) => ({
	balanceNature: accountType.balanceNature,
	color: accountType.color ?? null,
	icon: accountType.icon ?? null,
	id: accountType._id,
	isArchived: accountType.isArchived ?? false,
	name: accountType.name,
});

const presentAccountType = (accountType: Doc<"account_types">) => ({
	...presentEditView(accountType),
	createdAt: new Date(accountType.createdAt).toISOString(),
	order: accountType.order,
	updatedAt: new Date(
		accountType.updatedAt ?? accountType.createdAt
	).toISOString(),
});

export const list = query({
	args: { includeArchived: v.optional(v.boolean()) },
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const accountTypes = await ctx.db
				.query("account_types")
				.withIndex("by_userId_order", (queryBuilder) =>
					queryBuilder.eq("userId", user._id)
				)
				.take(MAXIMUM_ACCOUNT_TYPES + 1);
			if (accountTypes.length > MAXIMUM_ACCOUNT_TYPES) {
				throw new ConvexError("RESOURCE_LIMIT_EXCEEDED");
			}
			return accountTypes
				.filter(
					(accountType) => args.includeArchived || !accountType.isArchived
				)
				.map(presentAccountType);
		}),
	returns: v.array(accountTypeValidator),
});

const createInput = {
	balanceNature: accountTypeBalanceNatureValidator,
	name: v.string(),
};

const unsafeTerminalText = /[\p{Cc}\p{Zl}\p{Zp}]/u;

const validateAccountTypeNameText = (name: string): string => {
	if (unsafeTerminalText.test(name)) {
		throw new ConvexError("INVALID_INPUT");
	}
	return name;
};

export const previewCreate = query({
	args: createInput,
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const { name } = await prepareAccountTypeCreate(
				ctx,
				user._id,
				validateAccountTypeNameText(args.name)
			);
			return { balanceNature: args.balanceNature, name };
		}),
	returns: v.object(createInput),
});

export const create = mutation({
	args: {
		...createInput,
		agent: v.optional(v.boolean()),
		idempotencyKey: v.string(),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const { idempotencyKey, ...input } = args;
			const user = await getCurrentUser(ctx);
			return await executeIdempotentMutation(ctx, {
				execute: async () => {
					const type = await createAccountType(ctx, user._id, {
						balanceNature: input.balanceNature,
						name: validateAccountTypeNameText(input.name),
					});
					return {
						balanceNature: type.balanceNature,
						id: type._id,
						name: type.name,
					};
				},
				key: idempotencyKey,
				operation: "accountTypes.create",
				request: input,
				userId: user._id,
			});
		}),
	returns: v.object({ ...createInput, id: v.id("account_types") }),
});

const deleteView = v.object({
	id: v.id("account_types"),
	isArchived: v.boolean(),
	name: v.string(),
});

const presentDeleteView = (type: Doc<"account_types">) => ({
	id: type._id,
	isArchived: type.isArchived ?? false,
	name: type.name,
});

const loadDeleteType = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	id: string
) => {
	const accountTypeId = ctx.db.normalizeId("account_types", id);
	if (!accountTypeId) {
		throw new ConvexError("ACCOUNT_TYPE_NOT_FOUND");
	}
	return await validateAccountTypeOwnership(ctx, accountTypeId, userId);
};

const snapshotDeleteType = async (type: Doc<"account_types">) =>
	await fingerprintRequest({
		accountType: presentEditView(type),
		updatedAt: type.updatedAt ?? type.createdAt,
	});

export const previewDelete = mutation({
	args: { accountTypeId: v.string() },
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const type = await loadDeleteType(ctx, user._id, args.accountTypeId);
			const accountType = presentDeleteView(type);
			if (await isAccountTypeInUse(ctx, type._id)) {
				return {
					accountType,
					blockedReason: "ACCOUNT_TYPE_IN_USE" as const,
					canDelete: false as const,
				};
			}
			const expiresAt = Date.now() + DELETION_CONFIRMATION_LIFETIME_MS;
			const confirmationToken = await ctx.db.insert(
				"cli_account_type_deletion_confirmations",
				{
					accountTypeId: type._id,
					expiresAt,
					snapshot: await snapshotDeleteType(type),
					userId: user._id,
				}
			);
			return {
				accountType,
				canDelete: true as const,
				confirmationToken,
				expiresAt: new Date(expiresAt).toISOString(),
			};
		}),
	returns: v.union(
		v.object({
			accountType: deleteView,
			blockedReason: v.literal("ACCOUNT_TYPE_IN_USE"),
			canDelete: v.literal(false),
		}),
		v.object({
			accountType: deleteView,
			canDelete: v.literal(true),
			confirmationToken: v.id("cli_account_type_deletion_confirmations"),
			expiresAt: v.string(),
		})
	),
});

export const deleteType = mutation({
	args: {
		accountTypeId: v.string(),
		agent: v.optional(v.boolean()),
		confirmationToken: v.string(),
		idempotencyKey: v.string(),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const { agent, idempotencyKey, ...request } = args;
			return await executeIdempotentMutation(ctx, {
				execute: async () => {
					const tokenId = ctx.db.normalizeId(
						"cli_account_type_deletion_confirmations",
						request.confirmationToken
					);
					const token = tokenId ? await ctx.db.get(tokenId) : null;
					if (
						!token ||
						token.userId !== user._id ||
						token.accountTypeId !== request.accountTypeId ||
						token.usedAt !== undefined
					) {
						throw new ConvexError("DELETION_CONFIRMATION_INVALID");
					}
					const now = Date.now();
					if (token.expiresAt <= now) {
						throw new ConvexError("DELETION_CONFIRMATION_EXPIRED");
					}
					const type = await loadDeleteType(
						ctx,
						user._id,
						request.accountTypeId
					);
					if (await isAccountTypeInUse(ctx, type._id)) {
						throw new ConvexError("ACCOUNT_TYPE_IN_USE");
					}
					if ((await snapshotDeleteType(type)) !== token.snapshot) {
						throw new ConvexError("DELETION_CONFIRMATION_INVALID");
					}
					await ctx.db.delete(type._id);
					await ctx.db.patch(token._id, { usedAt: now });
					return {
						accountType: presentDeleteView(type),
						deleted: true as const,
					};
				},
				key: idempotencyKey,
				operation: "accountTypes.delete",
				request: { ...request, source: resolveCliActionSource(agent) },
				userId: user._id,
			});
		}),
	returns: v.object({
		accountType: deleteView,
		deleted: v.literal(true),
	}),
});

const editInput = v.object({
	accountTypeId: v.string(),
	balanceNature: v.optional(accountTypeBalanceNatureValidator),
	color: v.optional(v.string()),
	icon: v.optional(v.string()),
	name: v.optional(v.string()),
});

const snapshotPattern = /^[a-f0-9]{64}$/u;

const lifecycleInput = {
	accountTypeId: v.string(),
	isArchived: v.boolean(),
};

const lifecycleResult = v.object({
	changed: v.boolean(),
	id: v.id("account_types"),
	isArchived: v.boolean(),
	name: v.string(),
});

const prepareLifecycle = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	input: { accountTypeId: string; isArchived: boolean }
) => {
	const id = ctx.db.normalizeId("account_types", input.accountTypeId);
	const current = id === null ? null : await ctx.db.get(id);
	if (current?.userId !== userId) {
		throw new ConvexError("ACCOUNT_TYPE_NOT_FOUND");
	}
	const before = { isArchived: current.isArchived ?? false };
	const after = { isArchived: input.isArchived };
	const lifecycleSnapshot = await fingerprintRequest({
		before: presentEditView(current),
		input,
		operation: "accountTypes.setLifecycle",
		updatedAt: current.updatedAt ?? current.createdAt,
	});
	return {
		current,
		preview: {
			after,
			before,
			changed: before.isArchived !== after.isArchived,
			id: current._id,
			lifecycleSnapshot,
			name: current.name,
		},
	};
};

export const previewLifecycle = query({
	args: lifecycleInput,
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			return (await prepareLifecycle(ctx, user._id, args)).preview;
		}),
	returns: lifecycleResult.omit("isArchived").extend({
		after: v.object({ isArchived: v.boolean() }),
		before: v.object({ isArchived: v.boolean() }),
		lifecycleSnapshot: v.string(),
	}),
});

export const setLifecycle = mutation({
	args: {
		...lifecycleInput,
		agent: v.optional(v.boolean()),
		expectedLifecycleSnapshot: v.string(),
		idempotencyKey: v.string(),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const { agent, expectedLifecycleSnapshot, idempotencyKey, ...input } =
				args;
			if (!snapshotPattern.test(expectedLifecycleSnapshot)) {
				throw new ConvexError("INVALID_INPUT");
			}
			return await executeIdempotentMutation(ctx, {
				execute: async () => {
					const { current, preview } = await prepareLifecycle(
						ctx,
						user._id,
						input
					);
					if (preview.lifecycleSnapshot !== expectedLifecycleSnapshot) {
						throw new ConvexError("ACCOUNT_TYPE_LIFECYCLE_CONFLICT");
					}
					if (preview.changed) {
						await ctx.db.patch(current._id, {
							isArchived: input.isArchived,
							updatedAt: nextAccountTypeUpdatedAt(current),
						});
					}
					return {
						changed: preview.changed,
						id: current._id,
						isArchived: input.isArchived,
						name: current.name,
					};
				},
				key: idempotencyKey,
				operation: "accountTypes.setLifecycle",
				request: { ...input, agent, expectedLifecycleSnapshot },
				userId: user._id,
			});
		}),
	returns: lifecycleResult,
});

const prepareEdit = async (
	ctx: QueryCtx,
	userId: Id<"users">,
	input: Infer<typeof editInput>
) => {
	const accountTypeId = ctx.db.normalizeId(
		"account_types",
		input.accountTypeId
	);
	if (!accountTypeId) {
		throw new ConvexError("ACCOUNT_TYPE_NOT_FOUND");
	}
	const current = await validateAccountTypeOwnership(
		ctx,
		accountTypeId,
		userId
	);
	const { balanceNature, color, icon, name } = input;
	if (
		[balanceNature, color, icon, name].every((value) => value === undefined)
	) {
		throw new ConvexError("INVALID_INPUT");
	}
	if (icon !== undefined && !icon.trim()) {
		throw new ConvexError("INVALID_ACCOUNT_TYPE_ICON");
	}
	if (color !== undefined && !color.trim()) {
		throw new ConvexError("INVALID_ACCOUNT_TYPE_COLOR");
	}
	const patch = await prepareAccountTypeUpdate(ctx, current, {
		balanceNature,
		color,
		icon,
		name: name === undefined ? undefined : validateAccountTypeNameText(name),
	});
	const before = presentEditView(current);
	const next = { ...current, ...patch };
	const changed =
		current.balanceNature !== next.balanceNature ||
		current.color !== next.color ||
		current.icon !== next.icon ||
		current.name !== next.name ||
		current.normalizedName !== next.normalizedName;
	const editSnapshot = await fingerprintRequest({
		before,
		input,
		updatedAt: current.updatedAt,
	});
	return {
		accountTypeId,
		after: presentEditView(next),
		before,
		changed,
		current,
		editSnapshot,
		patch,
	};
};

export const previewEdit = query({
	args: editInput.fields,
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const { after, before, editSnapshot } = await prepareEdit(
				ctx,
				user._id,
				args
			);
			return { after, before, editSnapshot };
		}),
	returns: v.object({
		after: accountTypeEditViewValidator,
		before: accountTypeEditViewValidator,
		editSnapshot: v.string(),
	}),
});

export const edit = mutation({
	args: {
		...editInput.fields,
		agent: v.optional(v.boolean()),
		expectedEditSnapshot: v.string(),
		idempotencyKey: v.string(),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const { agent, expectedEditSnapshot, idempotencyKey, ...input } = args;
			if (!snapshotPattern.test(expectedEditSnapshot)) {
				throw new ConvexError("INVALID_INPUT");
			}
			return await executeIdempotentMutation(ctx, {
				execute: async () => {
					const { accountTypeId, changed, current, editSnapshot, patch } =
						await prepareEdit(ctx, user._id, input);
					if (editSnapshot !== expectedEditSnapshot) {
						throw new ConvexError("ACCOUNT_TYPE_EDIT_CONFLICT");
					}
					if (!changed) {
						return presentAccountType(current);
					}
					await ctx.db.patch(accountTypeId, {
						...patch,
						updatedAt: nextAccountTypeUpdatedAt(current),
					});
					return presentAccountType(
						await getAccountTypeAfterWrite(ctx, accountTypeId)
					);
				},
				key: idempotencyKey,
				operation: "accountTypes.edit",
				request: { ...input, agent, expectedEditSnapshot },
				userId: user._id,
			});
		}),
	returns: accountTypeValidator,
});
