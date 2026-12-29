// Isolated fixture only; no real Convex, Clerk, Sentry or PostHog credentials.
export const env = {
	NEXT_PUBLIC_CONVEX_URL: "http://127.0.0.1:4179/convex-not-connected",
	NEXT_PUBLIC_POSTHOG_ENABLED: true,
	NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN:
		"phc_spendly_browser_qa_not_a_live_project",
};
