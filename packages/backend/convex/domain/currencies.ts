import { v } from "convex/values";

/**
 * Every currency Spendly supports, with its decimals. Amount fields and money
 * checks take two decimals at most, so currencies with three are left out.
 */
export const CURRENCY_DECIMALS = {
	AED: 2,
	ARS: 2,
	AUD: 2,
	BDT: 2,
	BRL: 2,
	CAD: 2,
	CHF: 2,
	CLP: 0,
	CNY: 2,
	COP: 2,
	CZK: 2,
	DKK: 2,
	EGP: 2,
	EUR: 2,
	GBP: 2,
	HKD: 2,
	HUF: 2,
	IDR: 2,
	ILS: 2,
	INR: 2,
	JPY: 0,
	KES: 2,
	KRW: 0,
	LKR: 2,
	MXN: 2,
	MYR: 2,
	NGN: 2,
	NOK: 2,
	NPR: 2,
	NZD: 2,
	PEN: 2,
	PHP: 2,
	PKR: 2,
	PLN: 2,
	QAR: 2,
	RON: 2,
	SAR: 2,
	SEK: 2,
	SGD: 2,
	THB: 2,
	TRY: 2,
	TWD: 2,
	UAH: 2,
	USD: 2,
	VND: 0,
	ZAR: 2,
} as const;

export type SupportedCurrency = keyof typeof CURRENCY_DECIMALS;

export const DEFAULT_CURRENCY = "USD";

const normalizeCurrencyCode = (currency?: string): string | undefined =>
	currency?.trim().toUpperCase() || undefined;

export const isSupportedCurrency = (
	currency: string
): currency is SupportedCurrency =>
	Object.keys(CURRENCY_DECIMALS).includes(currency);

/** Amounts use the current preference across all surfaces. */
export const resolvePreferredCurrency = (
	currency?: string
): SupportedCurrency => {
	const code = normalizeCurrencyCode(currency);
	return code && isSupportedCurrency(code) ? code : DEFAULT_CURRENCY;
};

export const CURRENCY_CODES =
	Object.keys(CURRENCY_DECIMALS).filter(isSupportedCurrency);

export const supportedCurrencyValidator = v.union(
	...CURRENCY_CODES.map((code) => v.literal(code))
);
