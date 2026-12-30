import {
	CURRENCY_CODES,
	isSupportedCurrency,
} from "@spendly/backend/convex/domain/currencies";
import { describe, expect, it } from "vitest";
import {
	getCurrencySymbol,
	hasNoDecimals,
	SUPPORTED_CURRENCIES,
} from "./currencies";
import { formatCurrency } from "./utils";

describe("supported currencies", () => {
	it("names every currency the backend supports, once and in order", () => {
		const names = SUPPORTED_CURRENCIES.map(({ label }) => label);
		expect(SUPPORTED_CURRENCIES.map(({ value }) => value).sort()).toEqual(
			[...CURRENCY_CODES].sort()
		);
		expect(names).toEqual(
			[...names].sort((left, right) => left.localeCompare(right, "en"))
		);
	});

	it.each(CURRENCY_CODES)(
		"shows %s with the decimals it is saved with",
		(currency) => {
			const shown = formatCurrency(1234.5, currency);
			expect(shown.includes(".")).toBe(!hasNoDecimals(currency));
		}
	);

	it.each(SUPPORTED_CURRENCIES)(
		"recognizes $value and its symbol",
		({ value, symbol }) => {
			expect(isSupportedCurrency(value)).toBe(true);
			expect(getCurrencySymbol(value)).toBe(symbol);
		}
	);

	it.each(["", "usd", "XYZ"])(
		"preserves unsupported code %s rather than inventing a symbol",
		(currency) => {
			expect(isSupportedCurrency(currency)).toBe(false);
			expect(getCurrencySymbol(currency)).toBe(currency);
		}
	);
});
