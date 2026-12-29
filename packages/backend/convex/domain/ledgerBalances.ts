// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.

interface LedgerEntry {
	amount: number;
	balanceAfter: number;
	type: string;
}

// More decimals than any currency has, so only floating point drift is lost.
const BALANCE_DECIMALS = 8;

export const withoutDrift = (balance: number): number =>
	// Adding zero turns a negative zero into a plain one.
	Number(balance.toFixed(BALANCE_DECIMALS)) + 0;

/** The balance before an entry, given the one after it. */
export const balanceBefore = (
	balanceAfter: number,
	entry: Pick<LedgerEntry, "amount" | "type">
): number =>
	// The opening balance counts from the start. Entries dated before it would
	// otherwise show an account that began empty.
	entry.type === "opening_balance"
		? balanceAfter
		: withoutDrift(balanceAfter - entry.amount);

/**
 * Replaces each stored balance with the one that follows from the entries' dates.
 * A stored balance is the one at the time of recording, so an entry recorded
 * later for an earlier day leaves the stored ones out of step.
 *
 * Entries must come newest first and without gaps. `latestBalance` is the
 * balance after the first of them.
 */
export const withBalancesByDate = <Entry extends LedgerEntry>(
	entries: readonly Entry[],
	latestBalance: number
): Entry[] => {
	let balanceAfter = latestBalance;
	return entries.map((entry) => {
		const dated = { ...entry, balanceAfter };
		balanceAfter = balanceBefore(balanceAfter, entry);
		return dated;
	});
};
