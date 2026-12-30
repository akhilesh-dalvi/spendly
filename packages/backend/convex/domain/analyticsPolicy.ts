// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.

export const ANALYTICS_NOTICE_VERSION = "2";
export const ANALYTICS_PURPOSE = "product_analytics";
export const BROWSER_CONSENT_MONTHS = 6;
export const CONSENT_HISTORY_MONTHS = 12;

export type AnalyticsDecision = "granted" | "denied" | "withdrawn";

export function allowsAnalytics(
	preference: { decision: AnalyticsDecision; noticeVersion: string } | null
): boolean {
	return (
		preference?.decision === "granted" &&
		preference.noticeVersion === ANALYTICS_NOTICE_VERSION
	);
}

/** Calendar months in UTC, clamping month-end dates rather than overflowing. */
export function shiftUtcMonths(timestamp: number, months: number): number {
	const date = new Date(timestamp);
	const day = date.getUTCDate();
	date.setUTCDate(1);
	date.setUTCMonth(date.getUTCMonth() + months);
	const lastDay = new Date(
		Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)
	).getUTCDate();
	date.setUTCDate(Math.min(day, lastDay));
	return date.getTime();
}

const CAMPAIGNS = [
	{ campaign: "bio", medium: "profile", source: "github" },
	{ campaign: "bio", medium: "profile", source: "instagram" },
	{ campaign: "bio", medium: "profile", source: "x" },
	{ campaign: "bio", medium: "profile", source: "youtube" },
	{ campaign: "launch", medium: "social", source: "instagram" },
	{ campaign: "launch", medium: "social", source: "x" },
	{ campaign: "launch", medium: "social", source: "youtube" },
	{ campaign: "post", medium: "social", source: "instagram" },
	{ campaign: "post", medium: "social", source: "x" },
	{ campaign: "post", medium: "social", source: "youtube" },
] as const;

export type AnalyticsCampaign = (typeof CAMPAIGNS)[number];

/** Call only after consent; returns no raw parameters or URLs. */
export function parseAnalyticsCampaign(
	parameters: URLSearchParams
): AnalyticsCampaign | null {
	const keys = ["utm_source", "utm_medium", "utm_campaign"] as const;
	if (keys.some((key) => parameters.getAll(key).length !== 1)) {
		return null;
	}
	return (
		CAMPAIGNS.find(
			(tuple) =>
				tuple.source === parameters.get("utm_source") &&
				tuple.medium === parameters.get("utm_medium") &&
				tuple.campaign === parameters.get("utm_campaign")
		) ?? null
	);
}
