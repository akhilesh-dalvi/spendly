// @vitest-environment jsdom
import { beforeEach, expect, it } from "vitest";
import {
	claimSessionEvent,
	clearAnalyticsSessions,
	createAnalyticsSessions,
	getEntryPage,
	routeAnalyticsEvents,
	touchAnalyticsSession,
} from "./analytics-session";

beforeEach(clearAnalyticsSessions);
it("survives reloads within the tab and clears only scoped measurement storage", () => {
	sessionStorage.setItem("necessary", "keep");
	const first = createAnalyticsSessions(() => sessionStorage);
	expect(first.claim("alice", "landing_viewed", 0)).toBe(true);
	const reloaded = createAnalyticsSessions(() => sessionStorage);
	expect(reloaded.claim("alice", "landing_viewed", 100)).toBe(false);
	expect(reloaded.claim("bob", "landing_viewed", 100)).toBe(true);
	reloaded.clear();
	expect(sessionStorage.getItem("necessary")).toBe("keep");
	expect(
		createAnalyticsSessions(() => sessionStorage).claim(
			"alice",
			"landing_viewed",
			101
		)
	).toBe(true);
});
it("deduplicates renders/remounts per identity and starts a session after 30 inactive minutes", () => {
	expect(claimSessionEvent("alice", "app_visited", 0)).toBe(true);
	expect(claimSessionEvent("alice", "app_visited", 100)).toBe(false);
	expect(claimSessionEvent("bob", "app_visited", 100)).toBe(true);
	touchAnalyticsSession("alice", 1000);
	expect(claimSessionEvent("alice", "app_visited", 1_800_999)).toBe(false);
	expect(claimSessionEvent("alice", "app_visited", 3_600_999)).toBe(true);
});
it("resets on withdrawal and uses only explicit route events, never expense edit paths", () => {
	claimSessionEvent(null, "landing_viewed");
	clearAnalyticsSessions();
	expect(claimSessionEvent(null, "landing_viewed")).toBe(true);
	expect(routeAnalyticsEvents("/")).toEqual(["landing_viewed"]);
	expect(routeAnalyticsEvents("/compare")).toEqual([
		"app_visited",
		"comparison_viewed",
	]);
	expect(routeAnalyticsEvents("/expenses/private-id")).toEqual(["app_visited"]);
	expect(routeAnalyticsEvents("/onboarding/start")).toContain(
		"onboarding_started"
	);
	expect(routeAnalyticsEvents("/privacy")).toEqual([]);
});
it("names public pages without passing on their address", () => {
	const pages = {
		"/": "home",
		"/about": "about",
		"/docs/cli/expenses": "docs",
		"/faqs": "faqs",
		"/features": "features",
		"/pricing": "pricing",
	};
	for (const [pathname, page] of Object.entries(pages)) {
		expect(getEntryPage(pathname)).toBe(page);
		expect(routeAnalyticsEvents(pathname)).toEqual(["landing_viewed"]);
	}
	for (const pathname of ["/docsx", "/dashboard", "/privacy", "/sign-in"]) {
		expect(getEntryPage(pathname)).toBeNull();
	}
});
