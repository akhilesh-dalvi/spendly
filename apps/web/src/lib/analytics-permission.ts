import { ANALYTICS_NOTICE_VERSION } from "@spendly/backend/convex/domain/analyticsPolicy";

interface PermissionInputs {
	authenticated: boolean;
	authLoaded: boolean;
	authLoading: boolean;
	browserAllowed: boolean;
	connected: boolean;
	consent:
		| {
				subject: string | null;
				allowed: boolean;
				generation: number | null;
				decision?: string;
				stale?: boolean;
				requiredNoticeVersion?: string;
		  }
		| undefined;
	subject: string | null;
}

export function resolveAnalyticsPermission(input: PermissionInputs) {
	const authReady = input.authLoaded && !input.authLoading;
	const userReady =
		authReady &&
		input.authenticated &&
		input.connected &&
		input.subject !== null &&
		input.consent?.subject === input.subject;
	const generation = input.consent?.generation;
	const userAllowed =
		userReady &&
		input.consent?.allowed === true &&
		input.consent.decision === "granted" &&
		input.consent.stale === false &&
		input.consent.requiredNoticeVersion === ANALYTICS_NOTICE_VERSION &&
		typeof generation === "number" &&
		Number.isSafeInteger(generation) &&
		generation >= 0;
	const anonymousReady = authReady && !input.subject && !input.authenticated;
	return {
		consentGeneration: userAllowed ? generation : null,
		mayTrack: input.browserAllowed && (anonymousReady || userAllowed),
		userAllowed,
		userReady,
	};
}
