// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.
import type { SupportedCurrency } from "./currencies";
import { readStoredMoneyEvidence } from "./money";

interface SavedAmount {
	amount: number | null;
	currency: SupportedCurrency | null;
	moneyStatus: "known" | "unknown" | "unsupported" | "unavailable";
}

interface ReviewEvidence {
	account: { current: SavedAmount; opening: SavedAmount };
	expenses: readonly { money: SavedAmount }[];
	ledger: readonly { amount: SavedAmount; balanceAfter: SavedAmount }[];
	limitations: readonly string[];
}

/** A comparison can disqualify a candidate, never prove the unit on its own. */
export function compareAccountCurrency(
	evidence: ReviewEvidence,
	currency: SupportedCurrency
) {
	const amounts = [
		evidence.account.current,
		evidence.account.opening,
		...evidence.ledger.flatMap(({ amount, balanceAfter }) => [
			amount,
			balanceAfter,
		]),
		...evidence.expenses.map(({ money }) => money),
	];
	const conflictingCurrencies = new Set<SupportedCurrency>();
	let invalidAmounts = false;
	let unsupportedUnits = false;
	for (const money of amounts) {
		if (money.currency !== null && money.currency !== currency) {
			conflictingCurrencies.add(money.currency);
		}
		if (money.moneyStatus === "unsupported") {
			unsupportedUnits = true;
		}
		if (
			money.amount === null ||
			readStoredMoneyEvidence([money.amount], currency).moneyStatus ===
				"unavailable"
		) {
			invalidAmounts = true;
		}
	}
	return {
		canConfirm: !(
			conflictingCurrencies.size > 0 ||
			invalidAmounts ||
			unsupportedUnits ||
			evidence.limitations.length > 0
		),
		conflictingCurrencies: [...conflictingCurrencies].sort(),
		invalidAmounts,
		unsupportedUnits,
	};
}
