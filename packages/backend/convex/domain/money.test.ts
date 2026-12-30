import { describe, expect, it } from "vitest";
import {
	assertCompatibleCurrency,
	snapshotPlan,
	sumDerivedAmounts,
	sumMoney,
	sumMoneyByCurrency,
	verifyCurrency,
	verifyMonetaryDerivation,
	verifyMoney,
} from "./money";

describe("verified money", () => {
	it("requires an explicit, supported ISO identity", () => {
		for (const currency of [undefined, null]) {
			expect(() => verifyCurrency(currency)).toThrow("MONEY_CURRENCY_UNKNOWN");
		}
		for (const currency of [
			"",
			"usd",
			" USD",
			"XXX",
			"BTC",
			"KWD",
			"toString",
		]) {
			expect(() => verifyCurrency(currency)).toThrow(
				"MONEY_CURRENCY_UNSUPPORTED"
			);
		}
		expect(verifyCurrency("JPY")).toBe("JPY");
	});

	it("checks decimal precision without rounding and rejects unsafe money", () => {
		expect(verifyMoney({ amount: 0.29, currency: "USD" }).amount).toBe(0.29);
		expect(verifyMoney({ amount: 10, currency: "JPY" }).amount).toBe(10);
		for (const amount of [0.001, 0.1 + 0.2, 1e-7]) {
			expect(() => verifyMoney({ amount, currency: "USD" })).toThrow(
				"MONEY_PRECISION_INVALID"
			);
		}
		expect(() => verifyMoney({ amount: 0.01, currency: "JPY" })).toThrow(
			"MONEY_PRECISION_INVALID"
		);
		for (const amount of [Number.NaN, Number.POSITIVE_INFINITY]) {
			expect(() => verifyMoney({ amount, currency: "USD" })).toThrow(
				"MONEY_AMOUNT_INVALID"
			);
		}
		expect(() =>
			verifyMoney({ amount: Number.MAX_SAFE_INTEGER, currency: "USD" })
		).toThrow("MONEY_AMOUNT_UNSAFE");
	});

	it("aggregates exactly by currency and never adds unlike or unknown amounts", () => {
		const amounts = [
			{ amount: 0.1, currency: "USD" },
			{ amount: 0.2, currency: "USD" },
			{ amount: 500, currency: "JPY" },
		];
		expect(sumMoneyByCurrency(amounts)).toEqual([
			{ amount: 500, currency: "JPY" },
			{ amount: 0.3, currency: "USD" },
		]);
		expect(() => sumMoney(amounts)).toThrow("MONEY_CURRENCY_MISMATCH");
		expect(() => sumMoneyByCurrency([{ amount: 1 }])).toThrow(
			"MONEY_CURRENCY_UNKNOWN"
		);
		expect(
			sumMoney([
				{ amount: 1, currency: "USD" },
				{ amount: -1, currency: "USD" },
			])
		).toEqual({ amount: 0, currency: "USD" });
		expect(sumMoney([])).toBeUndefined();
		expect(() =>
			sumMoneyByCurrency([
				{ amount: Number.MAX_SAFE_INTEGER, currency: "JPY" },
				{ amount: 1, currency: "JPY" },
			])
		).toThrow("MONEY_AMOUNT_UNSAFE");
	});

	it("permits empty or individually zero derived amounts without inventing a currency", () => {
		expect(sumDerivedAmounts([], undefined)).toBe(0);
		expect(sumDerivedAmounts([0, 0], undefined)).toBe(0);
		expect(sumDerivedAmounts([], "USD")).toBe(0);
	});

	it("rejects unknown nonzero derived amounts even when they would cancel out", () => {
		expect(() => sumDerivedAmounts([1], undefined)).toThrow(
			"MONEY_CURRENCY_UNKNOWN"
		);
		expect(() => sumDerivedAmounts([1, -1], undefined)).toThrow(
			"MONEY_CURRENCY_UNKNOWN"
		);
	});

	it("derives exact signed amounts only within the verified currency precision", () => {
		expect(sumDerivedAmounts([0.1, 0.2], "USD")).toBe(0.3);
		expect(sumDerivedAmounts([1, -1.25], "USD")).toBe(-0.25);
		expect(() => sumDerivedAmounts([0.001], "USD")).toThrow(
			"MONEY_PRECISION_INVALID"
		);
	});

	it("requires verified compatible plans for scalar monetary derivation", () => {
		expect(snapshotPlan(undefined, undefined)).toBeUndefined();
		expect(snapshotPlan(0, "USD")).toBe("USD");
		expect(() => snapshotPlan(-1, "USD")).toThrow("INVALID_PLANNED_AMOUNT");
		expect(() => assertCompatibleCurrency(undefined, "USD")).toThrow(
			"MONEY_CURRENCY_UNKNOWN"
		);
		expect(() => assertCompatibleCurrency("USD", "EUR")).toThrow(
			"MONEY_CURRENCY_MISMATCH"
		);
		expect(() =>
			verifyMonetaryDerivation(
				[{ amount: 1, currencySnapshot: "USD" }],
				[{ planCurrencySnapshot: "EUR", plannedAmount: 1 }]
			)
		).toThrow("MONEY_CURRENCY_MISMATCH");
		expect(() => verifyMonetaryDerivation([], [{ plannedAmount: 0 }])).toThrow(
			"MONEY_CURRENCY_UNKNOWN"
		);
		expect(verifyMonetaryDerivation([], [{}])).toBeUndefined();
	});
});
