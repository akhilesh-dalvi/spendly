import {
	CURRENCY_DECIMALS,
	isSupportedCurrency,
} from "@spendly/backend/convex/domain/currencies";
import { cn as mergeClasses } from "cn";

export const cn = mergeClasses;

export function formatCurrency(
	amount: number,
	currency = "USD",
	locale = "en-US"
) {
	// Browsers disagree on the decimals of some currencies, and some would hide
	// decimals that an amount was saved with.
	const decimals = isSupportedCurrency(currency)
		? CURRENCY_DECIMALS[currency]
		: undefined;
	return new Intl.NumberFormat(locale, {
		currency,
		maximumFractionDigits: decimals,
		minimumFractionDigits: decimals,
		style: "currency",
	}).format(amount);
}
