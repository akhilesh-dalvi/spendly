import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { resolvePreferredCurrency } from "../domain/currencies";

export const currencyForWrite = (
	user: Pick<Doc<"users">, "currency">,
	requested?: string
) => {
	const currency = resolvePreferredCurrency(user.currency);
	if (requested !== undefined && requested !== currency) {
		throw new ConvexError("MONEY_CURRENCY_MISMATCH");
	}
	return currency;
};

// Preference operation revisions are not financial dependencies. Returning to
// the same currency before executing a request is safe.
export const financialProfile = ({
	mcpPreferencesRevision: _revision,
	currency,
	...profile
}: Doc<"users">) => ({
	...profile,
	currency: resolvePreferredCurrency(currency),
});

/** Fingerprint the record's current values without treating saved labels as dependencies. */
export const withoutSavedUnits = (row: object): Record<string, unknown> =>
	Object.fromEntries(
		Object.entries(row).filter(
			([key]) =>
				key !== "currency" &&
				key !== "currencySnapshot" &&
				key !== "planCurrencySnapshot"
		)
	);

export const currencyChangedMessage =
	"Your currency changed. Nothing was saved. Ask ChatGPT or Claude to prepare the request again.";

export const moneyWriteMessages = (value: Record<string, unknown>) => {
	const results: unknown[] = Array.isArray(value.results)
		? value.results
		: [value];
	const messages = new Set<string>();
	for (const result of results) {
		if (!result || typeof result !== "object") {
			continue;
		}
		let code: unknown;
		if ("errorCode" in result) {
			code = result.errorCode;
		} else if ("code" in result) {
			({ code } = result);
		}
		if (code === "PREFERRED_CURRENCY_CHANGED") {
			messages.add(
				results.length === 1
					? currencyChangedMessage
					: "Your currency changed. The affected requests weren’t saved. Ask ChatGPT or Claude to prepare them again."
			);
		} else if (code === "MONEY_CURRENCY_MISMATCH") {
			messages.add(
				"That currency doesn’t match your Spendly currency. Nothing was saved."
			);
		}
	}
	return [...messages].map((text) => ({ text, type: "text" as const }));
};
