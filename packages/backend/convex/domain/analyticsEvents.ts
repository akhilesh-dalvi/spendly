// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.
import { v } from "convex/values";
import type { ActionSource } from "./actionSource";
import type { AnalyticsCampaign } from "./analyticsPolicy";
import { parseAnalyticsCampaign } from "./analyticsPolicy";

export const ANALYTICS_QUEUE_TTL_MS = 24 * 60 * 60 * 1000;
export const ANALYTICS_MAX_ATTEMPTS = 5;
export const ANALYTICS_LEASE_MS = 60_000;

export const campaignValidator = v.object({
	campaign: v.string(),
	medium: v.string(),
	source: v.string(),
});
export const attributionValidator = v.object({
	first: campaignValidator,
	latest: campaignValidator,
});
export const backendEventValidator = v.union(
	v.literal("expense_created"),
	v.literal("expense_updated"),
	v.literal("expense_deleted"),
	v.literal("account_created"),
	v.literal("cycle_created"),
	v.literal("transfer_created"),
	v.literal("onboarding_step_completed"),
	v.literal("onboarding_completed")
);
export type BackendEvent = typeof backendEventValidator.type;
/** Rough ranges only: an exact duration could help single out a person. */
export const timeToFirstExpenseValidator = v.union(
	v.literal("under_10_minutes"),
	v.literal("under_1_hour"),
	v.literal("under_1_day"),
	v.literal("under_1_week"),
	v.literal("over_1_week")
);
type TimeToFirstExpense = typeof timeToFirstExpenseValidator.type;
const MINUTE_MS = 60_000;
const TIME_RANGES: readonly [number, TimeToFirstExpense][] = [
	[10 * MINUTE_MS, "under_10_minutes"],
	[60 * MINUTE_MS, "under_1_hour"],
	[24 * 60 * MINUTE_MS, "under_1_day"],
	[7 * 24 * 60 * MINUTE_MS, "under_1_week"],
];
export function timeToFirstExpense(
	signedUpAt: number,
	recordedAt: number
): TimeToFirstExpense {
	const elapsed = recordedAt - signedUpAt;
	return TIME_RANGES.find(([limit]) => elapsed < limit)?.[1] ?? "over_1_week";
}
function isTimeToFirstExpense(value: unknown): value is TimeToFirstExpense {
	return (
		value === "over_1_week" || TIME_RANGES.some(([, range]) => range === value)
	);
}
export const outcomeFlagsValidator = v.object({
	account_status: v.optional(
		v.union(v.literal("skipped"), v.literal("completed"))
	),
	has_account: v.optional(v.boolean()),
	has_category: v.optional(v.boolean()),
	has_tags: v.optional(v.boolean()),
	is_activation: v.optional(v.boolean()),
	/** The person already had another cycle when they created this one. */
	is_repeat: v.optional(v.boolean()),
	path: v.optional(v.union(v.literal("free"), v.literal("plan"))),
	step: v.optional(
		v.union(v.literal("cycle"), v.literal("categories"), v.literal("account"))
	),
	time_to_first_expense: v.optional(timeToFirstExpenseValidator),
});
export type OutcomeFlags = typeof outcomeFlagsValidator.type;
export function validatedCampaign(
	value: typeof campaignValidator.type
): AnalyticsCampaign | null {
	return parseAnalyticsCampaign(
		new URLSearchParams({
			utm_campaign: value.campaign,
			utm_medium: value.medium,
			utm_source: value.source,
		})
	);
}

export function backendAnalyticsEnabled(): boolean {
	return (
		process.env.POSTHOG_ENABLED === "true" &&
		Boolean(process.env.POSTHOG_PROJECT_TOKEN?.trim())
	);
}

/** A random, persisted ingestion UUID; Math.random is deterministic in Convex mutations. */
export function createAnalyticsEventId(): string {
	const bytes = Array.from({ length: 16 }, () =>
		Math.floor(Math.random() * 256)
	);
	bytes[6] = ((bytes[6] ?? 0) % 16) + 64;
	bytes[8] = ((bytes[8] ?? 0) % 64) + 128;
	const hex = bytes.map((byte) => byte.toString(16).padStart(2, "0")).join("");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Rebuild before scheduling too: type assertions must not widen stored jobs. */
export function sanitizeOutcomeFlags(
	event: BackendEvent,
	input: Readonly<Record<string, unknown>>
): OutcomeFlags {
	const flags: OutcomeFlags = {};
	if (event === "expense_created") {
		for (const key of [
			"has_account",
			"has_category",
			"has_tags",
			"is_activation",
		] as const) {
			if (typeof input[key] === "boolean") {
				flags[key] = input[key];
			}
		}
		if (
			input.is_activation === true &&
			isTimeToFirstExpense(input.time_to_first_expense)
		) {
			flags.time_to_first_expense = input.time_to_first_expense;
		}
	}
	if (event === "cycle_created" && typeof input.is_repeat === "boolean") {
		flags.is_repeat = input.is_repeat;
	}
	if (
		event.startsWith("onboarding_") &&
		(input.path === "free" || input.path === "plan")
	) {
		flags.path = input.path;
	}
	if (
		event === "onboarding_step_completed" &&
		(input.step === "cycle" ||
			input.step === "categories" ||
			input.step === "account")
	) {
		flags.step = input.step;
	}
	if (
		event === "onboarding_completed" &&
		(input.account_status === "completed" || input.account_status === "skipped")
	) {
		flags.account_status = input.account_status;
	}
	return flags;
}

/** Per-event allowlists are rebuilt even for internally supplied data. */
export function buildBackendProperties(input: {
	event: BackendEvent;
	source: ActionSource;
	existingUser: boolean;
	flags: OutcomeFlags;
	attribution?: typeof attributionValidator.type;
}): Record<string, string | number | boolean> {
	const flags = sanitizeOutcomeFlags(input.event, input.flags);
	const properties: Record<string, string | number | boolean> = {
		$geoip_disable: true,
		$ip: "0.0.0.0",
		existing_user: input.existingUser,
		schema_version: 1,
		source: input.source,
	};
	if (input.event === "expense_created") {
		for (const key of [
			"has_account",
			"has_category",
			"has_tags",
			"is_activation",
		] as const) {
			const value = flags[key];
			if (typeof value === "boolean") {
				properties[key] = value;
			}
		}
	}
	if (flags.time_to_first_expense) {
		properties.time_to_first_expense = flags.time_to_first_expense;
	}
	if (typeof flags.is_repeat === "boolean") {
		properties.is_repeat = flags.is_repeat;
	}
	if (flags.step) {
		properties.step = flags.step;
	}
	if (flags.account_status) {
		properties.account_status = flags.account_status;
	}
	if (flags.path) {
		properties.path = flags.path;
	}
	for (const kind of ["first", "latest"] as const) {
		const tuple = input.attribution
			? validatedCampaign(input.attribution[kind])
			: null;
		if (!tuple) {
			continue;
		}
		properties[`${kind}_utm_source`] = tuple.source;
		properties[`${kind}_utm_medium`] = tuple.medium;
		properties[`${kind}_utm_campaign`] = tuple.campaign;
	}
	return properties;
}
