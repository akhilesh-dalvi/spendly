import {
	CURRENCY_DECIMALS,
	isSupportedCurrency,
	type SupportedCurrency,
} from "@spendly/backend/convex/domain/currencies";

interface CurrencyName {
	label: string;
	symbol: string;
	value: SupportedCurrency;
}

/** The currencies the backend supports, by name. */
export const SUPPORTED_CURRENCIES: readonly CurrencyName[] = [
	{ label: "Argentine Peso", symbol: "$", value: "ARS" },
	{ label: "Australian Dollar", symbol: "$", value: "AUD" },
	{ label: "Bangladeshi Taka", symbol: "৳", value: "BDT" },
	{ label: "Brazilian Real", symbol: "R$", value: "BRL" },
	{ label: "British Pound", symbol: "£", value: "GBP" },
	{ label: "Canadian Dollar", symbol: "$", value: "CAD" },
	{ label: "Chilean Peso", symbol: "$", value: "CLP" },
	{ label: "Chinese Yuan", symbol: "¥", value: "CNY" },
	{ label: "Colombian Peso", symbol: "$", value: "COP" },
	{ label: "Czech Koruna", symbol: "Kč", value: "CZK" },
	{ label: "Danish Krone", symbol: "kr", value: "DKK" },
	{ label: "Egyptian Pound", symbol: "E£", value: "EGP" },
	{ label: "Euro", symbol: "€", value: "EUR" },
	{ label: "Hong Kong Dollar", symbol: "$", value: "HKD" },
	{ label: "Hungarian Forint", symbol: "Ft", value: "HUF" },
	{ label: "Indian Rupee", symbol: "₹", value: "INR" },
	{ label: "Indonesian Rupiah", symbol: "Rp", value: "IDR" },
	{ label: "Israeli Shekel", symbol: "₪", value: "ILS" },
	{ label: "Japanese Yen", symbol: "¥", value: "JPY" },
	{ label: "Kenyan Shilling", symbol: "KSh", value: "KES" },
	{ label: "Malaysian Ringgit", symbol: "RM", value: "MYR" },
	{ label: "Mexican Peso", symbol: "$", value: "MXN" },
	{ label: "Nepalese Rupee", symbol: "Rs", value: "NPR" },
	{ label: "New Zealand Dollar", symbol: "$", value: "NZD" },
	{ label: "Nigerian Naira", symbol: "₦", value: "NGN" },
	{ label: "Norwegian Krone", symbol: "kr", value: "NOK" },
	{ label: "Pakistani Rupee", symbol: "Rs", value: "PKR" },
	{ label: "Peruvian Sol", symbol: "S/", value: "PEN" },
	{ label: "Philippine Peso", symbol: "₱", value: "PHP" },
	{ label: "Polish Zloty", symbol: "zł", value: "PLN" },
	{ label: "Qatari Riyal", symbol: "QR", value: "QAR" },
	{ label: "Romanian Leu", symbol: "lei", value: "RON" },
	{ label: "Saudi Riyal", symbol: "SR", value: "SAR" },
	{ label: "Singapore Dollar", symbol: "$", value: "SGD" },
	{ label: "South African Rand", symbol: "R", value: "ZAR" },
	{ label: "South Korean Won", symbol: "₩", value: "KRW" },
	{ label: "Sri Lankan Rupee", symbol: "Rs", value: "LKR" },
	{ label: "Swedish Krona", symbol: "kr", value: "SEK" },
	{ label: "Swiss Franc", symbol: "CHF", value: "CHF" },
	{ label: "Taiwan Dollar", symbol: "$", value: "TWD" },
	{ label: "Thai Baht", symbol: "฿", value: "THB" },
	{ label: "Turkish Lira", symbol: "₺", value: "TRY" },
	{ label: "UAE Dirham", symbol: "د.إ", value: "AED" },
	{ label: "Ukrainian Hryvnia", symbol: "₴", value: "UAH" },
	{ label: "US Dollar", symbol: "$", value: "USD" },
	{ label: "Vietnamese Dong", symbol: "₫", value: "VND" },
];

/** Whether amounts in a currency show without decimals. */
export const hasNoDecimals = (currency: string): boolean =>
	isSupportedCurrency(currency) && CURRENCY_DECIMALS[currency] === 0;

export const getCurrencySymbol = (currency: string): string =>
	SUPPORTED_CURRENCIES.find((item) => item.value === currency)?.symbol ??
	currency;
