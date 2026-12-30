"use client";

import { useAuth } from "@clerk/nextjs";
import { api } from "@spendly/backend/convex/_generated/api";
import { ANALYTICS_NOTICE_VERSION } from "@spendly/backend/convex/domain/analyticsPolicy";
import { useConvex, useMutation } from "convex/react";
import { useCallback } from "react";
import { useAnalyticsConsent } from "@/components/analytics-consent-provider";
import {
	allowBrowserMeasurement,
	rejectBrowserMeasurement,
} from "@/lib/browser-consent";

/** Saves one answer for both the account and this browser. Rejects on failure. */
export function useAnalyticsChoice() {
	const { stop } = useAnalyticsConsent();
	const { userId } = useAuth();
	const convex = useConvex();
	const record = useMutation(api.consent.record);
	const withdraw = useMutation(api.consent.withdraw);
	return useCallback(
		async (allow: boolean) => {
			if (!allow) {
				// Stop locally before waiting for the server; do not revoke authentication.
				stop();
			}
			if (!userId) {
				throw new Error("Signed-in preference subject is unavailable");
			}
			if (!allow) {
				await rejectBrowserMeasurement();
				await withdraw({ expectedSubject: userId });
				return;
			}
			// Snapshot the already-observed grant generation at the actual click.
			// Do not refresh it asynchronously and relabel a stale queued choice.
			const state = convex.watchQuery(api.consent.get, {}).localQueryResult();
			if (!state || state.subject !== userId) {
				throw new Error("Signed-in preference is unresolved");
			}
			await record({
				decision: "granted",
				expectedGeneration: state.generation ?? 0,
				expectedSubject: userId,
				noticeVersion: ANALYTICS_NOTICE_VERSION,
			});
			// Only once the account's choice is saved, so a failure shares nothing.
			await allowBrowserMeasurement();
		},
		[convex, record, stop, userId, withdraw]
	);
}
