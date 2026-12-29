// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

type Entry = Doc<"account_transactions">;

/**
 * The account on the other side of each transfer entry, by entry. Other entries
 * have none.
 */
export const getOtherAccounts = async (
	ctx: QueryCtx,
	entries: readonly Entry[]
): Promise<Map<Id<"account_transactions">, Doc<"accounts">>> => {
	const accounts = new Map<Id<"accounts">, Promise<Doc<"accounts"> | null>>();
	const getAccount = (accountId: Id<"accounts">) => {
		const known = accounts.get(accountId);
		if (known) {
			return known;
		}
		const account = ctx.db.get(accountId);
		accounts.set(accountId, account);
		return account;
	};
	const pairs = await Promise.all(
		entries.map(async (entry) => {
			const transfer = entry.transferId
				? await ctx.db.get(entry.transferId)
				: null;
			if (!transfer) {
				return [];
			}
			const account = await getAccount(
				transfer.fromAccountId === entry.accountId
					? transfer.toAccountId
					: transfer.fromAccountId
			);
			return account && account.userId === entry.userId
				? [[entry._id, account] as const]
				: [];
		})
	);
	return new Map(pairs.flat());
};
