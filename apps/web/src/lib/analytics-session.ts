import type { BrowserEvent, EntryPage } from "./posthog-adapter";

const INACTIVITY_MS = 30 * 60 * 1000;
const PREFIX = "spendly_analytics_session_v1_";
const APP_ROUTE =
	/^\/(dashboard|expenses|accounts|categories|cycles|settings|data|onboarding)(\/|$)/;
const ENTRY_PAGES = new Map<string, EntryPage>([
	["/", "home"],
	["/about", "about"],
	["/faqs", "faqs"],
	["/features", "features"],
	["/pricing", "pricing"],
]);
const DOCS_ROUTE = /^\/docs(\/|$)/;
const EVENTS: BrowserEvent[] = ["landing_viewed", "app_visited"];
interface Session {
	events: Set<BrowserEvent>;
	lastActivity: number;
}

/** Call only under current permission. Session storage survives reloads, not tabs. */
export function createAnalyticsSessions(
	storage: () => Storage = () => sessionStorage
) {
	const sessions = new Map<string | null, Session>();
	const key = (identity: string | null) =>
		`${PREFIX}${identity === null ? "anonymous" : `user_${encodeURIComponent(identity)}`}`;
	const read = (identity: string | null): Session | undefined => {
		try {
			const value = JSON.parse(storage().getItem(key(identity)) ?? "null");
			if (
				typeof value?.lastActivity === "number" &&
				Number.isFinite(value.lastActivity) &&
				Array.isArray(value.events)
			) {
				return {
					events: new Set(
						EVENTS.filter((event) => value.events.includes(event))
					),
					lastActivity: value.lastActivity,
				};
			}
		} catch {
			/* Optional storage may be blocked. */
		}
		return undefined;
	};
	const persist = (identity: string | null, session: Session) => {
		try {
			storage().setItem(
				key(identity),
				JSON.stringify({
					events: [...session.events],
					lastActivity: session.lastActivity,
				})
			);
		} catch {
			/* Keep in-memory deduplication. */
		}
	};
	return {
		claim(
			identity: string | null,
			event: BrowserEvent,
			now = Date.now()
		): boolean {
			if (!EVENTS.includes(event)) {
				return true;
			}
			let session = sessions.get(identity) ?? read(identity);
			if (
				!session ||
				now < session.lastActivity ||
				now - session.lastActivity >= INACTIVITY_MS
			) {
				session = { events: new Set(), lastActivity: now };
			}
			sessions.set(identity, session);
			session.lastActivity = now;
			const claimed = !session.events.has(event);
			session.events.add(event);
			persist(identity, session);
			return claimed;
		},
		clear() {
			sessions.clear();
			try {
				const scoped = storage();
				const keys = Object.keys(scoped).filter((entry) =>
					entry.startsWith(PREFIX)
				);
				for (const entry of keys) {
					scoped.removeItem(entry);
				}
			} catch {
				/* Never clear unrelated application storage. */
			}
		},
		touch(identity: string | null, now = Date.now()) {
			const session = sessions.get(identity);
			if (session && now - session.lastActivity < INACTIVITY_MS) {
				session.lastActivity = now;
				persist(identity, session);
			}
		},
	};
}
const tracker = createAnalyticsSessions();
export const claimSessionEvent = tracker.claim;
export const touchAnalyticsSession = tracker.touch;
export const clearAnalyticsSessions = tracker.clear;

/** A fixed name for a public page, never its address. */
export function getEntryPage(pathname: string): EntryPage | null {
	return DOCS_ROUTE.test(pathname)
		? "docs"
		: (ENTRY_PAGES.get(pathname) ?? null);
}

export function routeAnalyticsEvents(pathname: string): BrowserEvent[] {
	if (getEntryPage(pathname)) {
		return ["landing_viewed"];
	}
	if (pathname === "/onboarding/start") {
		return ["app_visited", "onboarding_started"];
	}
	if (pathname === "/compare") {
		return ["app_visited", "comparison_viewed"];
	}
	if (APP_ROUTE.test(pathname)) {
		return ["app_visited"];
	}
	return [];
}
