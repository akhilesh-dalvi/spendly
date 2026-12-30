import { z } from "zod";
import { CURRENCY_CODES } from "../domain/currencies";
import { cycleDateSchema } from "./cycleContracts";

export const CYCLE_MONEY_REVIEW_LIMIT = 100;
export const cycleMoneyCurrencySchema = z.enum(CURRENCY_CODES);
export const cycleMoneyHashSchema = z.string().regex(/^[a-f0-9]{64}$/u);
const count = z.number().int().nonnegative().safe();
export const ownerCycleConfirmationSchema = z.strictObject({
	confirmedAt: z.number().finite().nonnegative(),
	currency: cycleMoneyCurrencySchema,
	expenseCount: count,
	planCount: count,
});
export const cycleMoneyReviewSchema = z.strictObject({
	confirmation: ownerCycleConfirmationSchema.nullable(),
	cycle: z.strictObject({
		endDate: cycleDateSchema,
		id: z.string().min(1).max(200),
		name: z.string().min(1).max(200),
		startDate: cycleDateSchema,
	}),
	recordedCurrencies: z.array(cycleMoneyCurrencySchema).max(8),
	rows: z
		.array(
			z.strictObject({
				amount: z.number().finite().nonnegative(),
				categoryName: z.string().max(200).nullable(),
				date: cycleDateSchema.nullable(),
				id: z.string().min(1).max(200),
				kind: z.enum(["expense", "plan"]),
				label: z.string().max(2000),
			})
		)
		.max(CYCLE_MONEY_REVIEW_LIMIT),
	snapshotHash: cycleMoneyHashSchema,
});
export type CycleMoneyReview = z.output<typeof cycleMoneyReviewSchema>;
