import type { Id, TableNames } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import {
	type AccountEntitySnapshot,
	type AccountTypeSnapshot,
	type AccountWriteProposal,
	accountWriteResultSchema,
} from "./accountWriteContracts";

const resolvedId = <T extends TableNames>(
	ctx: MutationCtx,
	table: T,
	value: string
): Id<T> => {
	const id = ctx.db.normalizeId(table, value);
	if (!id) {
		throw new Error("Resolved account-write ID is invalid");
	}
	return id;
};
const writeType = async (
	ctx: MutationCtx,
	userId: Id<"users">,
	after: AccountTypeSnapshot,
	now: number
): Promise<string> => {
	const values = {
		balanceNature: after.balanceNature,
		color: after.color ?? undefined,
		icon: after.icon ?? undefined,
		lastModifiedSource: "mcp" as const,
		name: after.name,
		normalizedName: after.normalizedName,
		order: after.order,
		revision: after.revision,
		updatedAt: now,
	};
	if (after.id) {
		const id = resolvedId(ctx, "account_types", after.id);
		await ctx.db.patch(id, values);
		return id;
	}
	return await ctx.db.insert("account_types", {
		...values,
		createdAt: now,
		createdSource: "mcp",
		isArchived: false,
		userId,
	});
};
const writeAccount = async (
	ctx: MutationCtx,
	userId: Id<"users">,
	after: Extract<AccountEntitySnapshot, { kind: "account" }>,
	proposal: AccountWriteProposal,
	now: number
) => {
	if (after.id !== null) {
		const entityId = resolvedId(ctx, "accounts", after.id);
		// Metadata only. Never patch currency, current/opening balance or archived state.
		const values = {
			lastModifiedSource: "mcp" as const,
			revision: after.revision,
			updatedAt: now,
		};
		if (proposal.operation === "update_account") {
			await ctx.db.patch(entityId, {
				...values,
				accountTypeId: resolvedId(ctx, "account_types", after.accountTypeId),
				name: after.name,
			});
		} else {
			await ctx.db.patch(entityId, values);
		}
		return { entityId, openingLedgerId: null };
	}
	const opening = proposal.openingEntry;
	if (!opening) {
		throw new Error("Opening ledger proposal is missing");
	}
	const entityId = await ctx.db.insert("accounts", {
		accountTypeId: resolvedId(ctx, "account_types", after.accountTypeId),
		createdAt: now,
		createdSource: "mcp",
		currency: opening.currency,
		currentBalance: opening.amount,
		isArchived: false,
		lastModifiedSource: "mcp",
		name: after.name,
		revision: 1,
		startingBalance: opening.amount,
		updatedAt: now,
		userId,
	});
	const openingLedgerId = await ctx.db.insert("account_transactions", {
		accountId: entityId,
		amount: opening.amount,
		balanceAfter: opening.amount,
		createdAt: now,
		currencySnapshot: opening.currency,
		date: opening.date,
		note: "Opening balance",
		source: "mcp",
		type: "opening_balance",
		userId,
	});
	return { entityId, openingLedgerId };
};
/** No catch here or in the caller after the first effect: unexpected failures roll back
 * account + opening ledger + explicit default + receipt + minimal audit together. */
export const applyAccountWrite = async (
	ctx: MutationCtx,
	userId: Id<"users">,
	proposal: AccountWriteProposal,
	now: number
) => {
	const { after } = proposal;
	let entityId = after?.id ?? null;
	let openingLedgerId: string | null = null;
	let defaultAccountId = proposal.previousDefaultAccountId;
	const createdTypeIds: string[] = [];
	if (proposal.operation === "restore_default_types") {
		for (const type of proposal.typesToCreate) {
			// biome-ignore lint/performance/noAwaitInLoops: Restore account types in the reviewed order within this mutation.
			createdTypeIds.push(await writeType(ctx, userId, type, now));
		}
	} else if (proposal.changed && after?.kind === "type") {
		entityId = await writeType(ctx, userId, after, now);
	} else if (proposal.changed && after?.kind === "account") {
		({ entityId, openingLedgerId } = await writeAccount(
			ctx,
			userId,
			after,
			proposal,
			now
		));
	}
	if (proposal.defaultWillChange) {
		if (!entityId) {
			throw new Error("Default account ID is missing");
		}
		await ctx.db.patch(userId, {
			defaultAccountId: resolvedId(ctx, "accounts", entityId),
		});
		defaultAccountId = entityId;
	}
	return accountWriteResultSchema.parse({
		changed: proposal.changed,
		createdTypeIds,
		defaultAccountId,
		defaultChanged: proposal.defaultWillChange,
		entityId,
		entityKind: after?.kind ?? "default_types",
		openingLedgerId,
		previousDefaultAccountId: proposal.previousDefaultAccountId,
		retainedTypeIds: proposal.retainedTypeIds,
		revision: after?.revision ?? null,
		source: "mcp",
	});
};
