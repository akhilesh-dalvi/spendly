import { ConvexError } from "convex/values";
import { CURRENCY_DECIMALS, type SupportedCurrency } from "./currencies";

interface MoneyInput {
	amount: number;
	currency: SupportedCurrency;
}

const MAX_MINOR_UNITS = BigInt(Number.MAX_SAFE_INTEGER);
const DECIMAL_BASE = BigInt(10);
const NONZERO_DIGIT = /[1-9]/;

// Parse the canonical decimal representation rather than multiplying floats.
const decimalParts = (amount: number) => {
	const [decimal, exponentText] = Math.abs(amount).toString().split("e");
	const [whole, fraction = ""] = decimal.split(".");
	return {
		digits: `${whole}${fraction}`,
		scale: fraction.length - Number(exponentText ?? 0),
	};
};

const minorUnits = (amount: number, currency: SupportedCurrency): bigint => {
	if (!Number.isFinite(amount)) {
		throw new ConvexError("MONEY_AMOUNT_INVALID");
	}
	const parts = decimalParts(amount);
	const scale = CURRENCY_DECIMALS[currency] - parts.scale;
	let { digits } = parts;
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

export const verifyMoney = (input: MoneyInput): MoneyInput => {
	minorUnits(input.amount, input.currency);
	return input;
};

const assertStoredAmount = (amount: number): void => {
	if (!Number.isFinite(amount) || Math.abs(amount) > Number.MAX_SAFE_INTEGER) {
		throw new ConvexError("MONEY_AMOUNT_UNSAFE");
	}
};

const READ_DECIMALS = 6;

const decimalSum = (amounts: readonly number[]) => {
	let scale = READ_DECIMALS;
	let total = BigInt(0);
	for (const amount of amounts) {
		assertStoredAmount(amount);
		const { digits, scale: amountScale } = decimalParts(amount);
		if (amountScale > scale) {
			total *= DECIMAL_BASE ** BigInt(amountScale - scale);
			scale = amountScale;
		}
		const units = BigInt(digits) * DECIMAL_BASE ** BigInt(scale - amountScale);
		total += amount < 0 ? -units : units;
	}
	const magnitude = total < 0 ? -total : total;
	if (magnitude > MAX_MINOR_UNITS * DECIMAL_BASE ** BigInt(scale)) {
		throw new ConvexError("MONEY_AMOUNT_UNSAFE");
	}
	return { magnitude, scale, total };
};

const roundToReadUnits = ({
	magnitude,
	scale,
	total,
}: ReturnType<typeof decimalSum>): bigint => {
	const divisor = DECIMAL_BASE ** BigInt(scale - READ_DECIMALS);
	const rounded = (magnitude + divisor / BigInt(2)) / divisor;
	return total < 0 ? -rounded : rounded;
};

/** Sum saved decimals without float drift, then clean legacy tails for presentation. */
export const sumStoredAmounts = (amounts: readonly number[]): number =>
	Number(`${roundToReadUnits(decimalSum(amounts))}e-${READ_DECIMALS}`);

export const readStoredAmount = (amount: number): number =>
	Object.is(amount, -0) ? amount : sumStoredAmounts([amount]);

/** Preserve legacy precision, removing only tails within one floating-point rounding step. */
export const sumLedgerAmounts = (amounts: readonly number[]): number => {
	const exact = decimalSum(
		amounts.map((amount) => {
			const rounded = readStoredAmount(amount);
			return Math.abs(amount - rounded) <= Math.abs(amount) * Number.EPSILON
				? rounded
				: amount;
		})
	);
	const result = Number(`${exact.total}e-${exact.scale}`);
	// Large balances can't hold cents exactly; refuse rather than save a wrong one.
	if (roundToReadUnits(decimalSum([result])) !== roundToReadUnits(exact)) {
		throw new ConvexError("MONEY_AMOUNT_UNSAFE");
	}
	return result;
};

/** Native writes retain ordinary arithmetic when legacy values exceed MCP's bounds. */
export const sumNativeAmounts = (amounts: readonly number[]): number => {
	try {
		return sumLedgerAmounts(amounts);
	} catch (error) {
		if (
			!(error instanceof ConvexError) ||
			error.data !== "MONEY_AMOUNT_UNSAFE"
		) {
			throw error;
		}
		return amounts.reduce((total, amount) => total + amount, 0);
	}
};
