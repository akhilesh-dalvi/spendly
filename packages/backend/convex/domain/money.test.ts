import { describe, expect, it } from "vitest";
import {
	readStoredAmount,
	sumLedgerAmounts,
	sumNativeAmounts,
	sumStoredAmounts,
	verifyMoney,
} from "./money";

describe("stored decimals", () => {
	it("cleans float tails and retains genuine decimal amounts", () => {
		expect(readStoredAmount(0.1 + 0.2)).toBe(0.3);
		expect(readStoredAmount(12.345)).toBe(12.345);
		expect(sumStoredAmounts([0.1 + 0.2, 1])).toBe(1.3);
		expect(sumStoredAmounts([12.5, -1.234])).toBe(11.266);
		expect(sumStoredAmounts([1e-7, 2e-7, 3e-7])).toBe(1e-6);
		expect(sumStoredAmounts([])).toBe(0);
	});

	it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
		"rejects unsafe stored value %s before it can contribute to a total",
		(amount) => {
			expect(() => readStoredAmount(amount)).toThrow("MONEY_AMOUNT_UNSAFE");
			expect(() => sumStoredAmounts([amount, -amount])).toThrow(
				"MONEY_AMOUNT_UNSAFE"
			);
		}
	);

	it("accepts in-range totals even when the result cannot exactly fit a number", () => {
		expect(() => sumStoredAmounts([Number.MAX_SAFE_INTEGER, 1])).toThrow(
			"MONEY_AMOUNT_UNSAFE"
		);
		expect(sumStoredAmounts([90_000_000_000_000, 0.001])).toBe(
			90_000_000_000_000
		);
		expect(() => sumStoredAmounts([Number.MAX_SAFE_INTEGER, 0.001])).toThrow(
			"MONEY_AMOUNT_UNSAFE"
		);
	});
});

describe("verified money", () => {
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

	it("balances saved amounts exactly without requiring today's minor unit", () => {
		expect(sumLedgerAmounts([0.1 + 0.2, 1])).toBe(1.3);
		expect(sumLedgerAmounts([12.5, -1])).toBe(11.5);
		expect(sumLedgerAmounts([0.123_456_7, 0.001])).toBe(0.124_456_7);
		expect(sumLedgerAmounts([3.333_333_333_333_333_5])).toBe(
			3.333_333_333_333_333_5
		);
	});

	it.each([-0.01, 0.001])(
		"refuses an inexact ledger delta of %s at a large balance",
		(delta) => {
			expect(() => sumLedgerAmounts([90_000_000_000_000, delta])).toThrow(
				"MONEY_AMOUNT_UNSAFE"
			);
		}
	);

	it("keeps native arithmetic available beyond MCP bounds", () => {
		const large = Number.MAX_SAFE_INTEGER + 1;
		expect(sumNativeAmounts([large, -large, 2])).toBe(2);
		expect(sumNativeAmounts([Number.MAX_SAFE_INTEGER, 1])).toBe(large);
		expect(sumNativeAmounts([Number.POSITIVE_INFINITY, 1])).toBe(
			Number.POSITIVE_INFINITY
		);
		expect(sumLedgerAmounts([0.1, 0.2])).toBe(0.3);
		expect(() => sumLedgerAmounts([large, -large, 2])).toThrow(
			"MONEY_AMOUNT_UNSAFE"
		);
	});
});
