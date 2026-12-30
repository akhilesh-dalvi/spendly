import { ConvexError } from "convex/values";
import {
	CURRENCY_DECIMALS,
	isSupportedCurrency,
	type SupportedCurrency,
} from "./currencies";

export interface MoneyInput {
	amount: number;
	currency?: string | null;
}

export interface VerifiedMoney {
	amount: number;
	currency: SupportedCurrency;
}

// Missing identity is unknown, not the user's current preference or a USD default.
export const verifyCurrency = (currency?: string | null): SupportedCurrency => {
	if (currency === undefined || currency === null) {
		throw new ConvexError("MONEY_CURRENCY_UNKNOWN");
	}
	if (!isSupportedCurrency(currency)) {
		throw new ConvexError("MONEY_CURRENCY_UNSUPPORTED");
	}
	return currency;
};

const MAX_MINOR_UNITS = BigInt(Number.MAX_SAFE_INTEGER);
const NONZERO_DIGIT = /[1-9]/;

// Parse the decimal representation rather than rounding binary floating-point cents.
const minorUnits = (amount: number, currency: SupportedCurrency): bigint => {
	if (!Number.isFinite(amount)) {
		throw new ConvexError("MONEY_AMOUNT_INVALID");
	}
	const [decimal, exponentText] = Math.abs(amount).toString().split("e");
	const [whole, fraction = ""] = decimal.split(".");
	const exponent = Number(exponentText ?? 0);
	const scale = CURRENCY_DECIMALS[currency] + exponent - fraction.length;
	let digits = `${whole}${fraction}`;
	if (scale < 0) {
		const removed = digits.slice(scale);
		if (removed.length !== -scale || NONZERO_DIGIT.test(removed)) {
			throw new ConvexError("MONEY_PRECISION_INVALID");
		}
		digits = digits.slice(0, scale) || "0";
	} else {
		digits += "0".repeat(scale);
	}
	const units = BigInt(digits);
	if (units > MAX_MINOR_UNITS) {
		throw new ConvexError("MONEY_AMOUNT_UNSAFE");
	}
	return amount < 0 ? -units : units;
};

export const verifyMoney = (input: MoneyInput): VerifiedMoney => {
	const currency = verifyCurrency(input.currency);
	minorUnits(input.amount, currency);
	return { amount: input.amount, currency };
};

/** Unlabelled storage can be read, but cannot provide a unit or minor precision. */
export const readStoredMoneyEvidence = (
	amounts: readonly number[],
	snapshot: string | undefined
) => {
	const currency =
		snapshot !== undefined && isSupportedCurrency(snapshot) ? snapshot : null;
	for (const amount of amounts) {
		if (
			!Number.isFinite(amount) ||
			Math.abs(amount) > Number.MAX_SAFE_INTEGER
		) {
			return {
				error: "MONEY_AMOUNT_UNSAFE",
				moneyStatus: "unavailable",
			} as const;
		}
		if (currency === null) {
			continue;
		}
		try {
			minorUnits(amount, currency);
		} catch (error) {
			if (!(error instanceof ConvexError)) {
				throw error;
			}
			return {
				error:
					error.data === "MONEY_PRECISION_INVALID"
						? "MONEY_PRECISION_INVALID"
						: "MONEY_AMOUNT_UNSAFE",
				moneyStatus: "unavailable",
			} as const;
		}
	}
	return currency === null
		? ({
				currency,
				moneyStatus: snapshot === undefined ? "unknown" : "unsupported",
			} as const)
		: ({ currency, moneyStatus: "known" } as const);
};

export const sumMoneyByCurrency = (
	inputs: readonly MoneyInput[]
): VerifiedMoney[] => {
	const totals = new Map<SupportedCurrency, bigint>();
	for (const input of inputs) {
		const currency = verifyCurrency(input.currency);
		const total =
			(totals.get(currency) ?? BigInt(0)) + minorUnits(input.amount, currency);
		if (total > MAX_MINOR_UNITS || total < -MAX_MINOR_UNITS) {
			throw new ConvexError("MONEY_AMOUNT_UNSAFE");
		}
		totals.set(currency, total);
	}
	return Array.from(totals, ([currency, total]) => {
		const amount = Number(total) / 10 ** CURRENCY_DECIMALS[currency];
		if (minorUnits(amount, currency) !== total) {
			throw new ConvexError("MONEY_AMOUNT_UNSAFE");
		}
		return { amount, currency };
	}).sort((left, right) => left.currency.localeCompare(right.currency));
};

export const sumMoney = (
	inputs: readonly MoneyInput[]
): VerifiedMoney | undefined => {
	const totals = sumMoneyByCurrency(inputs);
	if (totals.length > 1) {
		throw new ConvexError("MONEY_CURRENCY_MISMATCH");
	}
	return totals[0];
};

/** Arithmetic after source-record currency verification; empty derived groups have no unit. */
export const sumDerivedAmounts = (
	amounts: readonly number[],
	currency: SupportedCurrency | undefined
): number => {
	if (currency === undefined && amounts.every((amount) => amount === 0)) {
		return 0;
	}
	return sumMoney(amounts.map((amount) => ({ amount, currency })))?.amount ?? 0;
};

export const assertCompatibleCurrency = (
	source: string | null | undefined,
	destination: string | null | undefined
): SupportedCurrency => {
	const currency = verifyCurrency(source);
	if (currency !== verifyCurrency(destination)) {
		throw new ConvexError("MONEY_CURRENCY_MISMATCH");
	}
	return currency;
};

export const snapshotPlan = (
	amount: number | undefined,
	currency: string | undefined
): SupportedCurrency | undefined => {
	if (amount === undefined) {
		return undefined;
	}
	if (amount < 0) {
		throw new ConvexError("INVALID_PLANNED_AMOUNT");
	}
	return verifyMoney({ amount, currency }).currency;
};

// Existing scalar reports cannot represent mixed currencies. Fail closed before deriving.
export const verifyMonetaryDerivation = (
	expenses: readonly { amount: number; currencySnapshot?: string }[],
	categories: readonly {
		plannedAmount?: number;
		planCurrencySnapshot?: string;
	}[] = []
): SupportedCurrency | undefined =>
	sumMoney([
		...expenses.map((expense) => ({
			amount: expense.amount,
			currency: expense.currencySnapshot,
		})),
		...categories.flatMap((category) =>
			category.plannedAmount === undefined
				? []
				: [
						{
							amount: category.plannedAmount,
							currency: category.planCurrencySnapshot,
						},
					]
		),
	])?.currency;
