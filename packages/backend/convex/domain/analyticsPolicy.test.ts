// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.
import { describe, expect, it } from "vitest";
import {
	ANALYTICS_NOTICE_VERSION,
	allowsAnalytics,
	BROWSER_CONSENT_MONTHS,
	parseAnalyticsCampaign,
	shiftUtcMonths,
} from "./analyticsPolicy";

describe("analytics policy", () => {
	it("allows only a current explicit grant", () => {
		expect(allowsAnalytics(null)).toBe(false);
		for (const decision of ["denied", "withdrawn"] as const) {
			expect(
				allowsAnalytics({ decision, noticeVersion: ANALYTICS_NOTICE_VERSION })
			).toBe(false);
		}
		expect(allowsAnalytics({ decision: "granted", noticeVersion: "old" })).toBe(
			false
		);
		expect(
			allowsAnalytics({
				decision: "granted",
				noticeVersion: ANALYTICS_NOTICE_VERSION,
			})
		).toBe(true);
	});

	it("expires browser choices after six calendar months with month-end clamping", () => {
		const timestamp = Date.UTC(2025, 7, 31, 12, 30);
		expect(shiftUtcMonths(timestamp, BROWSER_CONSENT_MONTHS)).toBe(
			Date.UTC(2026, 1, 28, 12, 30)
		);
		expect(shiftUtcMonths(Date.UTC(2023, 7, 31), 6)).toBe(
			Date.UTC(2024, 1, 29)
		);
	});

	it("returns only allowlisted campaign tuples, without arbitrary URL properties", () => {
		const result = parseAnalyticsCampaign(
			new URLSearchParams(
				"utm_source=github&utm_medium=profile&utm_campaign=bio&token=secret&utm_term=private"
			)
		);
		expect(result).toEqual({
			campaign: "bio",
			medium: "profile",
			source: "github",
		});
	});

	it("accepts all approved distribution placements", () => {
		for (const [source, medium, campaign] of [
			["github", "profile", "bio"],
			["instagram", "profile", "bio"],
			["x", "profile", "bio"],
			["youtube", "profile", "bio"],
			["instagram", "social", "launch"],
			["x", "social", "launch"],
			["youtube", "social", "launch"],
			["instagram", "social", "post"],
			["x", "social", "post"],
			["youtube", "social", "post"],
		]) {
			expect(
				parseAnalyticsCampaign(
					new URLSearchParams({
						utm_campaign: campaign,
						utm_medium: medium,
						utm_source: source,
					})
				)
			).not.toBeNull();
		}
	});

	it("rejects missing, duplicate, unknown, differently cased, and mixed tuples", () => {
		for (const query of [
			"",
			"utm_source=github&utm_medium=profile",
			"utm_source=github&utm_source=github&utm_medium=profile&utm_campaign=bio",
			"utm_source=GitHub&utm_medium=profile&utm_campaign=bio",
			"utm_source=github&utm_medium=social&utm_campaign=launch",
			"utm_source=private&utm_medium=profile&utm_campaign=bio",
			"utm_source=x&utm_medium=social&utm_campaign=",
		]) {
			expect(parseAnalyticsCampaign(new URLSearchParams(query))).toBeNull();
		}
	});
});
