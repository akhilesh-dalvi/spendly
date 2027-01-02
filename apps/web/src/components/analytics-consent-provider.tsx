// biome-ignore-all lint/suspicious/noUnnecessaryConditions: Mutable refs and subscription callbacks change between effect and transport checks.
"use client";

import { useAuth } from "@clerk/nextjs";
import { api } from "@spendly/backend/convex/_generated/api";
import { ANALYTICS_NOTICE_VERSION } from "@spendly/backend/convex/domain/analyticsPolicy";
import { env } from "@spendly/env/web";
import {
	useConvex,
	useConvexAuth,
	useConvexConnectionState,
} from "convex/react";
import { usePathname, useSearchParams } from "next/navigation";
import {
	createContext,
	Suspense,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { resolveAnalyticsPermission } from "../lib/analytics-permission";
import {
	claimSessionEvent,
	clearAnalyticsSessions,
	getEntryPage,
	routeAnalyticsEvents,
	touchAnalyticsSession,
} from "../lib/analytics-session";
import { sendAttribution, syncAttribution } from "../lib/attribution-sync";
import {
	type Attribution,
	coordinateAttribution,
	createAttributionStore,
} from "../lib/browser-attribution";
import {
	initializeBrowserConsent,
	readBrowserMeasurement,
	subscribeBrowserMeasurement,
	watchBrowserConsent,
} from "../lib/browser-consent";
import { observeUserConsent } from "../lib/consent-subscription";
import {
	type BrowserEvent,
	createPostHogAdapter,
} from "../lib/posthog-adapter";
import { useAnalyticsEntry } from "../lib/use-analytics-entry";

/** A form that reappears this soon is the same opening, not another one. */
const REOPEN_MS = 5000;

/** The tab remembers who a visit is reserved for, so a refresh keeps it. */
const createTabAttributionStore = () =>
	createAttributionStore(localStorage, Date.now, () => sessionStorage);

const ConsentContext = createContext<{
	enabled: boolean;
	browserAllowed: boolean;
	userAllowed: boolean;
	userReady: boolean;
	/** Signed in, and has not answered the current notice. */
	undecided: boolean;
	/** The signed-in preference could not be read, so it is unknown. */
	userFailed: boolean;
	stop: () => void;
	capture: (event: BrowserEvent) => void;
} | null>(null);

export function useAnalyticsConsent() {
	const context = useContext(ConsentContext);
	if (!context) {
		throw new Error("Analytics consent provider is missing");
	}
	return context;
}

/** For parts of the app that are only on display, and not being used. */
export function WithoutAnalytics({ children }: { children: React.ReactNode }) {
	return <ConsentContext value={null}>{children}</ConsentContext>;
}

/** Consume the entry even when denied: granting later must not replay an opening. */
export function useExpenseCreationAnalytics(isEditing: boolean) {
	const context = useContext(ConsentContext);
	useAnalyticsEntry(() => context?.capture("expense_form_opened"), !isEditing);
}

function AnalyticsNavigation({
	onEntry,
}: {
	onEntry: (entry: object) => void;
}) {
	const params = useSearchParams();
	useEffect(() => {
		if (params) {
			onEntry(params);
		}
	}, [params, onEntry]);
	return null;
}

export function AnalyticsConsentProvider({
	children,
}: {
	children: React.ReactNode;
}) {
	const { isLoaded, userId, getToken } = useAuth();
	const pathname = usePathname();
	const [navigation, setNavigation] = useState<object | null>(null);
	const attributionStore = useRef<ReturnType<
		typeof createAttributionStore
	> | null>(null);
	const attribution = useRef<Attribution | null>(null);
	const currentIdentity = useRef(userId ?? null);
	currentIdentity.current = userId ?? null;
	const syncTransport = useRef<AbortController | null>(null);
	const synced = useRef<string | null>(null);
	const formOpenedAt = useRef(Number.NEGATIVE_INFINITY);
	const { isLoading, isAuthenticated } = useConvexAuth();
	const connection = useConvexConnectionState();
	const enabled = env.NEXT_PUBLIC_POSTHOG_ENABLED === true;
	const convex = useConvex();
	const [consent, setConsent] = useState<{
		subject: string | null;
		analyticsSubject?: string | null;
		allowed: boolean;
		generation: number | null;
		decision?: string;
		stale?: boolean;
		requiredNoticeVersion?: string;
	}>();

	const [userFailed, setUserFailed] = useState(false);
	const analyticsSubject = consent?.analyticsSubject ?? null;
	const browserAllowed = useSyncExternalStore(
		subscribeBrowserMeasurement,
		readBrowserMeasurement,
		() => false
	);
	const {
		userReady,
		userAllowed,
		consentGeneration,
		mayTrack: effectiveAllowed,
	} = resolveAnalyticsPermission({
		authenticated: isAuthenticated,
		authLoaded: isLoaded,
		authLoading: isLoading,
		browserAllowed,
		connected: connection.isWebSocketConnected,
		consent,
		subject: userId ?? null,
	});
	const [locallyStopped, setLocallyStopped] = useState<{
		subject: string | null;
		generation: number | null;
	} | null>(null);
	const trackingAllowed =
		enabled &&
		effectiveAllowed &&
		(!userId || analyticsSubject !== null) &&
		!(
			locallyStopped?.subject === (userId ?? null) &&
			locallyStopped?.generation === consentGeneration
		);
	const activeGrant = useRef<number | null>(null);
	activeGrant.current = consentGeneration;
	const routeEntry = useRef<{
		pathname: string;
		navigation: object;
		subject: string | null;
		allowed: boolean;
		captured: boolean;
	} | null>(null);
	const permission = useRef(false);
	permission.current = trackingAllowed;
	const adapter = useMemo(
		() =>
			createPostHogAdapter(
				{
					enabled: env.NEXT_PUBLIC_POSTHOG_ENABLED === true,
					token: env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN,
				},
				(identity) =>
					permission.current &&
					currentIdentity.current === identity &&
					readBrowserMeasurement()
			),
		[]
	);

	useEffect(() => {
		setConsent(undefined);
		setUserFailed(false);
		// Privacy-rights management remains available when capture is disabled.
		if (!(isAuthenticated && userId)) {
			return;
		}
		return observeUserConsent(
			() => convex.watchQuery(api.consent.get, {}),
			(next, failed) => {
				if (
					activeGrant.current !== null &&
					(!next?.allowed ||
						next.requiredNoticeVersion !== ANALYTICS_NOTICE_VERSION ||
						next.subject !== currentIdentity.current ||
						next.generation !== activeGrant.current)
				) {
					permission.current = false;
					activeGrant.current = null;
					if (routeEntry.current) {
						routeEntry.current.allowed = false;
					}
					syncTransport.current?.abort();
					adapter.stop();
					attributionStore.current?.clear();
				}
				setConsent(next);
				setUserFailed(failed);
			}
		);
	}, [adapter, convex, isAuthenticated, userId]);

	useEffect(() => {
		const unwatch = watchBrowserConsent();
		const unsubscribe = subscribeBrowserMeasurement(() => {
			if (!readBrowserMeasurement()) {
				if (routeEntry.current) {
					routeEntry.current.allowed = false;
				}
				syncTransport.current?.abort();
				adapter.stop();
				attributionStore.current?.clear();
				attribution.current = null;
				clearAnalyticsSessions();
			}
		});
		const initialize = async () => {
			await initializeBrowserConsent();
		};
		// Nothing to consent to while capture is off, so do not prompt.
		if (enabled) {
			initialize().catch(() => adapter.stop());
		}
		return () => {
			unwatch();
			unsubscribe();
			syncTransport.current?.abort();
			adapter.stop();
		};
	}, [adapter, enabled]);

	useEffect(() => {
		// Permission loss must abort retries even while another tab owns the lock.
		if (!trackingAllowed) {
			syncTransport.current?.abort();
			adapter.stop();
		}
	}, [adapter, trackingAllowed]);

	useEffect(() => {
		if (!navigation) {
			return;
		}
		const subject = userId ?? null;
		const sessionScope = subject ? analyticsSubject : null;
		let cancelled = false;
		const controller = new AbortController();
		syncTransport.current = controller;
		// Retain a pending entry across StrictMode cleanup, but consume denied entries.
		if (
			routeEntry.current?.pathname !== pathname ||
			routeEntry.current.navigation !== navigation
		) {
			routeEntry.current = {
				allowed: trackingAllowed,
				captured: false,
				navigation,
				pathname,
				subject,
			};
		} else if (!trackingAllowed || routeEntry.current.subject !== subject) {
			routeEntry.current.allowed = false;
		}
		const entry = routeEntry.current;
		const permitted = (generation = consentGeneration) =>
			generation === activeGrant.current &&
			!(cancelled || controller.signal.aborted) &&
			permission.current &&
			currentIdentity.current === subject &&
			readBrowserMeasurement();
		if (!browserAllowed || (userReady && !userAllowed)) {
			clearAnalyticsSessions();
		}
		const captureEvent = (event: BrowserEvent) => {
			adapter.capture(
				event,
				attribution.current,
				event === "landing_viewed" ? getEntryPage(pathname) : null
			);
		};
		const captureRoute = () => {
			for (const event of routeAnalyticsEvents(pathname)) {
				const isVisit = event === "app_visited" || event === "landing_viewed";
				if (
					adapter.isReady() &&
					(isVisit
						? claimSessionEvent(sessionScope, event)
						: entry.allowed && !entry.captured)
				) {
					captureEvent(event);
					if (!isVisit) {
						entry.captured = true;
					}
				}
			}
		};
		const observeAttribution = () => {
			attributionStore.current ??= createTabAttributionStore();
			let attributionPermission: boolean | null = trackingAllowed;
			const authPending = !isLoaded || isLoading;
			const unknownPreference =
				userReady && consent?.decision === "unknown" && consent.stale === false;
			if (
				enabled &&
				browserAllowed &&
				(authPending || (subject && (!userReady || unknownPreference)))
			) {
				attributionPermission = null;
			}
			attribution.current = attributionStore.current.observe(
				subject,
				attributionPermission,
				() => window.location.search,
				consentGeneration,
				entry,
				!userReady
			);
		};
		const update = async () => {
			if (cancelled || controller.signal.aborted) {
				return;
			}
			observeAttribution();
			const handoff = subject
				? attributionStore.current?.takeIdentityHandoff(subject)
				: attributionStore.current?.anonymousBootstrapIdentity();
			await adapter.update(trackingAllowed, subject, handoff, analyticsSubject);
			if (!subject) {
				attributionStore.current?.rememberAnonymousIdentity(
					adapter.anonymousIdentity()
				);
			}
			if (!permitted()) {
				return;
			}
			captureRoute();
		};
		const importAttribution = async () => {
			const observation = attribution.current;
			if (
				subject &&
				consentGeneration !== null &&
				observation &&
				synced.current !== `${consentGeneration}:${observation.observationId}`
			) {
				const success = await syncAttribution({
					attribution: observation,
					consentGeneration,
					permitted,
					send: async (token, args) => {
						await sendAttribution({
							args,
							credential: token,
							permitted,
							signal: controller.signal,
							url: env.NEXT_PUBLIC_CONVEX_URL,
						});
					},
					subject,
					token: () => getToken({ template: "convex" }),
				});
				if (success) {
					synced.current = `${consentGeneration}:${observation.observationId}`;
				}
			}
		};
		const run = async () => {
			const result = await coordinateAttribution(update);
			if (result === null && !cancelled) {
				attribution.current = null;
				adapter.stop();
				try {
					attributionStore.current ??= createTabAttributionStore();
					attributionStore.current.clear();
				} catch {
					/* Optional storage may be blocked. */
				}
				return;
			}
			if (permitted()) {
				await importAttribution();
			}
		};
		run().catch(() => adapter.stop());
		const activity = () => {
			if (permitted() && adapter.isReady()) {
				for (const event of routeAnalyticsEvents(pathname)) {
					if (
						(event === "app_visited" || event === "landing_viewed") &&
						claimSessionEvent(sessionScope, event)
					) {
						captureEvent(event);
					}
				}
				touchAnalyticsSession(sessionScope);
			}
		};
		window.addEventListener("pointerdown", activity);
		window.addEventListener("keydown", activity);
		return () => {
			cancelled = true;
			controller.abort();
			window.removeEventListener("pointerdown", activity);
			window.removeEventListener("keydown", activity);
		};
	}, [
		adapter,
		analyticsSubject,
		enabled,
		trackingAllowed,
		userId,
		pathname,
		getToken,
		browserAllowed,
		userReady,
		userAllowed,
		consentGeneration,
		consent,
		isLoaded,
		isLoading,
		navigation,
	]);

	const undecided =
		enabled &&
		userReady &&
		(consent?.decision === "unknown" || consent?.stale === true);
	const value = useMemo(
		() => ({
			browserAllowed,
			capture: (event: BrowserEvent) => {
				const now = Date.now();
				if (
					event === "expense_form_opened" &&
					now - formOpenedAt.current < REOPEN_MS
				) {
					return;
				}
				if (
					adapter.isReady() &&
					adapter.capture(event, attribution.current) &&
					event === "expense_form_opened"
				) {
					formOpenedAt.current = now;
				}
			},
			enabled,
			stop: () => {
				permission.current = false;
				setLocallyStopped({
					generation: consentGeneration,
					subject: userId ?? null,
				});
				if (routeEntry.current) {
					routeEntry.current.allowed = false;
				}
				syncTransport.current?.abort();
				adapter.stop();
				attributionStore.current?.clear();
				attribution.current = null;
				clearAnalyticsSessions();
			},
			undecided,
			userAllowed,
			userFailed,
			userReady,
		}),
		[
			adapter,
			enabled,
			browserAllowed,
			userAllowed,
			undecided,
			userFailed,
			userReady,
			userId,
			consentGeneration,
		]
	);
	return (
		<ConsentContext value={value}>
			{children}
			<Suspense fallback={null}>
				<AnalyticsNavigation onEntry={setNavigation} />
			</Suspense>
		</ConsentContext>
	);
}
