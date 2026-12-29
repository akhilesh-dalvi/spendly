// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.
import { describe, expect, it } from "vitest";
import { withBalancesByDate } from "./ledgerBalances";

const entry = (amount: number, type = "expense") => ({
	amount,
	balanceAfter: Number.NaN,
	type,
});
const balances = (
	entries: ReturnType<typeof entry>[],
	latestBalance: number
): number[] =>
	withBalancesByDate(entries, latestBalance).map(
		({ balanceAfter }) => balanceAfter
	);

describe("ledger balances by date", () => {
	it("works back from the latest balance, whatever was stored", () => {
		expect(
			balances([entry(-200), entry(-50), entry(1000, "opening_balance")], 750)
		).toEqual([750, 950, 1000]);
		expect(balances([], 750)).toEqual([]);
	});

	it("counts the opening balance from the start for entries dated before it", () => {
		expect(
			balances(
				[entry(-200), entry(1000, "opening_balance"), entry(-50), entry(-25)],
				725
			)
		).toEqual([725, 925, 925, 975]);
	});

	it("leaves no floating point drift or negative zero", () => {
		expect(
			balances([entry(0.2), entry(0.1), entry(-5), entry(5)], 0.3)
		).toEqual([0.3, 0.1, 0, 5]);
		expect(Object.is(balances([entry(0.3), entry(1)], 0.1 + 0.2)[1], 0)).toBe(
			true
		);
	});

	it("keeps the entries it was given unchanged", () => {
		const given = [entry(-5)];
		expect(withBalancesByDate(given, 10)).toEqual([
			{ amount: -5, balanceAfter: 10, type: "expense" },
		]);
		expect(given[0].balanceAfter).toBeNaN();
	});
});
