// @vitest-environment jsdom
import { act, createElement, type ReactNode, StrictMode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
	AnalyticsConsentProvider,
	useAnalyticsConsent,
	useExpenseCreationAnalytics,
} from "../components/analytics-consent-provider";
import { clearAnalyticsSessions } from "./analytics-session";
import {
	coordinateAttribution,
	createAttributionStore,
} from "./browser-attribution";

const state = vi.hoisted(() => ({
	authLoaded: true,
	authLoading: false,
	browserAllowed: true,
	capture: vi.fn((_event: string, ..._rest: unknown[]) => true),
	consent: {
		allowed: true,
		decision: "granted",
		generation: 1,
		requiredNoticeVersion: "2",
		stale: false,
		subject: "alice",
	} as
		| {
				subject: string;
				analyticsSubject?: string | null;
				allowed: boolean;
				generation: number | null;
				decision?: string;
				stale?: boolean;
				requiredNoticeVersion?: string;
		  }
		| undefined,
	enabled: true,
	identity: null as string | null,
	initializeConsent: vi.fn(async () => undefined),
	pathname: "/compare",
	ready: false,
	refresh: undefined as (() => void) | undefined,
	searchEntry: {} as object,
	send: vi.fn(),
	stop: vi.fn(),
	subject: null as string | null,
	subscribers: new Set<() => void>(),
	token: vi.fn(async (): Promise<string | null> => "token"),
	update: vi.fn(),
}));
vi.mock("@clerk/nextjs", () => ({
	useAuth: () => ({
		getToken: state.token,
		isLoaded: state.authLoaded,
		userId: state.subject,
	}),
}));
vi.mock("next/navigation", () => ({
	usePathname: () => state.pathname,
	useSearchParams: () => state.searchEntry,
}));
vi.mock("@spendly/env/web", () => ({
	env: {
		NEXT_PUBLIC_CONVEX_URL: "https://test.convex.cloud",
		get NEXT_PUBLIC_POSTHOG_ENABLED() {
			return state.enabled;
		},
		NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: "test",
	},
}));
const convex = {
	watchQuery: () => ({
		localQueryResult: () =>
			state.consent
				? {
						...state.consent,
						analyticsSubject:
							state.consent.analyticsSubject === undefined
								? state.consent.subject
								: state.consent.analyticsSubject,
					}
				: undefined,
		onUpdate: (callback: () => void) => {
			state.refresh = callback;
			return () => {
				state.refresh = undefined;
			};
		},
	}),
};
vi.mock("convex/react", () => ({
	useConvex: () => convex,
	useConvexAuth: () => ({
		isAuthenticated: state.subject !== null,
		isLoading: state.authLoading,
	}),
	useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}));
vi.mock("./browser-consent", () => ({
	initializeBrowserConsent: state.initializeConsent,
	readBrowserMeasurement: () => state.browserAllowed,
	subscribeBrowserMeasurement: (callback: () => void) => {
		state.subscribers.add(callback);
		return () => state.subscribers.delete(callback);
	},
	watchBrowserConsent: () => () => undefined,
}));
vi.mock("./posthog-adapter", () => ({
	createPostHogAdapter: (
		_config: unknown,
		permission: (identity: string | null) => boolean
	) => ({
		anonymousIdentity: () =>
			state.identity === null && state.ready
				? "54c93042-6fc2-4a16-b0ce-aea04762fa5f"
				: null,
		capture: state.capture,
		isReady: () => state.ready && permission(state.identity),
		stop: () => {
			state.stop();
			state.ready = false;
		},
		update: (
			allowed: boolean,
			identity: string | null,
			handoff: string | null,
			measurementIdentity: string | null = identity
		) => {
			const pending = state.update(
				allowed,
				identity,
				handoff,
				measurementIdentity
			);
			state.identity = identity;
			state.ready =
				allowed &&
				permission(identity) &&
				(identity === null || measurementIdentity !== null);
			return pending ?? Promise.resolve();
		},
	}),
}));
vi.mock("./attribution-sync", async (importOriginal) => {
	const original = await importOriginal<typeof import("./attribution-sync")>();
	return { ...original, sendAttribution: state.send };
});

function Form({ editing = false }: { editing?: boolean }) {
	useExpenseCreationAnalytics(editing);
	return null;
}
function Undecided() {
	return useAnalyticsConsent().undecided ? "Undecided" : null;
}
let root: ReturnType<typeof createRoot>;
const page = (children: ReactNode = createElement("div")) =>
	createElement(
		StrictMode,
		null,
		createElement(AnalyticsConsentProvider, null, children)
	);
async function render(children?: ReactNode) {
	await act(async () => root.render(page(children)));
}
/** Loads the page as a browser does: server HTML first, then hydration. */
async function load() {
	const container = document.createElement("div");
	container.innerHTML = renderToString(page());
	await act(async () => {
		await Promise.resolve();
		root = hydrateRoot(container, page());
	});
}
function count(event: string) {
	return state.capture.mock.calls.filter(([name]) => name === event).length;
}
beforeEach(() => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	window.history.replaceState(null, "", "/");
	localStorage.clear();
	sessionStorage.clear();
	clearAnalyticsSessions();
	let queue = Promise.resolve();
	const browserNavigator = Object.create(navigator);
	browserNavigator.locks = {
		request: (_name: string, callback: () => Promise<unknown>) => {
			const next = queue.then(callback);
			queue = next.then(
				() => undefined,
				() => undefined
			);
			return next;
		},
	};
	vi.stubGlobal("navigator", browserNavigator);
	state.enabled = true;
	state.searchEntry = {};
	state.authLoaded = true;
	state.authLoading = false;
	state.pathname = "/compare";
	state.subject = null;
	state.browserAllowed = true;
	state.ready = false;
	state.consent = {
		allowed: true,
		decision: "granted",
		generation: 1,
		requiredNoticeVersion: "2",
		stale: false,
		subject: "alice",
	};
	state.capture.mockClear();
	state.update.mockReset();
	state.stop.mockClear();
	state.send.mockReset();
	state.send.mockResolvedValue(undefined);
	state.token.mockReset();
	state.token.mockResolvedValue("token");
	root = createRoot(document.createElement("div"));
});
afterEach(async () => {
	await act(async () => root.unmount());
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

it("stops transport immediately on authentication loss even while another tab holds the ownership lock", async () => {
	state.subject = "alice";
	await render();
	expect(state.ready).toBe(true);
	state.stop.mockClear();
	let release: () => void = () => {
		throw new Error("Lock barrier not installed");
	};
	const barrier = new Promise<void>((resolve) => {
		release = resolve;
	});
	const held = coordinateAttribution(() => barrier);
	await Promise.resolve();
	state.authLoading = true;
	await render();
	expect(state.stop).toHaveBeenCalled();
	expect(state.ready).toBe(false);
	release();
	await held;
	await act(async () => {
		await Promise.resolve();
	});
});

it("counts comparison and onboarding per route entry, not renders, pointer events, or idle session renewal", async () => {
	await render();
	expect(count("comparison_viewed")).toBe(1);
	await render();
	window.dispatchEvent(new Event("pointerdown"));
	window.dispatchEvent(new Event("keydown"));
	vi.spyOn(Date, "now").mockReturnValue(Date.now() + 1_800_001);
	window.dispatchEvent(new Event("pointerdown"));
	expect(count("comparison_viewed")).toBe(1);
	state.pathname = "/";
	await render();
	state.pathname = "/compare";
	await render();
	expect(count("comparison_viewed")).toBe(2);
	state.pathname = "/onboarding/start";
	await render();
	await render();
	window.dispatchEvent(new Event("pointerdown"));
	expect(count("onboarding_started")).toBe(1);
	state.pathname = "/";
	await render();
	state.pathname = "/onboarding/start";
	await render();
	expect(count("onboarding_started")).toBe(2);
});

it("does not retrospectively replay denied route or form entries on grant", async () => {
	state.browserAllowed = false;
	await render(createElement(Form));
	expect(count("expense_form_opened")).toBe(0);
	expect(count("comparison_viewed")).toBe(0);
	await act(async () => {
		await Promise.resolve();
		state.browserAllowed = true;
		for (const subscriber of state.subscribers) {
			subscriber();
		}
	});
	await render(createElement(Form));
	expect(count("expense_form_opened")).toBe(0);
	expect(count("comparison_viewed")).toBe(0);
	state.pathname = "/";
	await render();
	state.pathname = "/compare";
	await render();
	expect(count("comparison_viewed")).toBe(1);
});

it("does not replay a pending route entry after a batched browser withdrawal/re-grant", async () => {
	let complete: (() => void) | undefined;
	const pending = new Promise<void>((resolve) => {
		complete = resolve;
	});
	state.update.mockReturnValue(pending);
	await render();
	await act(async () => {
		state.browserAllowed = false;
		for (const subscriber of state.subscribers) {
			subscriber();
		}
		state.browserAllowed = true;
		for (const subscriber of state.subscribers) {
			subscriber();
		}
		complete?.();
		await pending;
	});
	expect(count("comparison_viewed")).toBe(0);
	state.update.mockReset();
	state.pathname = "/";
	await render();
	state.pathname = "/compare";
	await render();
	expect(count("comparison_viewed")).toBe(1);
});

it("counts a form that reappears within seconds once, and later openings again, excluding edits", async () => {
	const now = vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
	await render();
	await render(createElement(Form, { key: "first" }));
	await render(createElement(Form, { key: "first" }));
	expect(count("expense_form_opened")).toBe(1);
	now.mockReturnValue(1_800_000_004_999);
	await render(createElement(Form, { key: "redrawn" }));
	expect(count("expense_form_opened")).toBe(1);
	now.mockReturnValue(1_800_000_005_000);
	await render(createElement(Form, { key: "second" }));
	expect(count("expense_form_opened")).toBe(2);
	now.mockRestore();
	await render(createElement(Form, { editing: true, key: "edit" }));
	expect(count("expense_form_opened")).toBe(2);
});

it("coordinates the first anonymous handoff before stopping the anonymous SDK, never handing it to Bob", async () => {
	state.pathname = "/";
	window.history.replaceState(
		null,
		"",
		"/?utm_source=github&utm_medium=profile&utm_campaign=bio"
	);
	await render();
	window.history.replaceState(null, "", "/");
	state.subject = "alice";
	await render();
	expect(
		state.update.mock.calls.some(
			([allowed, subject, handoff]) =>
				allowed &&
				subject === "alice" &&
				handoff === "54c93042-6fc2-4a16-b0ce-aea04762fa5f"
		)
	).toBe(true);
	state.subject = "bob";
	state.consent = {
		allowed: true,
		decision: "granted",
		generation: 1,
		requiredNoticeVersion: "2",
		stale: false,
		subject: "bob",
	};
	await render();
	expect(
		state.update.mock.calls.some(
			([, subject, handoff]) => subject === "bob" && handoff
		)
	).toBe(false);
});

it("links an untagged consented visit to the first account without importing attribution", async () => {
	state.pathname = "/";
	await render();
	state.subject = "alice";
	await render();
	expect(
		state.update.mock.calls.some(
			([allowed, subject, handoff]) =>
				allowed &&
				subject === "alice" &&
				handoff === "54c93042-6fc2-4a16-b0ce-aea04762fa5f"
		)
	).toBe(true);
	expect(state.send).not.toHaveBeenCalled();
});

it("cannot hand anonymous attribution or identity to Bob while Alice's preference was pending", async () => {
	state.pathname = "/";
	window.history.replaceState(
		null,
		"",
		"/?utm_source=github&utm_medium=profile&utm_campaign=bio"
	);
	await render();
	window.history.replaceState(null, "", "/");
	state.subject = "alice";
	state.consent = { allowed: false, generation: 0, subject: "pending" };
	await render();
	state.subject = "bob";
	state.consent = {
		allowed: true,
		decision: "granted",
		generation: 1,
		requiredNoticeVersion: "2",
		stale: false,
		subject: "bob",
	};
	await render();
	expect(
		state.update.mock.calls.some(
			([, subject, handoff]) => subject === "bob" && handoff
		)
	).toBe(false);
	expect(state.send).not.toHaveBeenCalled();
});

it("aborts old grant requests immediately on watch updates and blocks late-token imports after re-grant", async () => {
	state.subject = "alice";
	window.history.replaceState(
		null,
		"",
		"/?utm_source=github&utm_medium=profile&utm_campaign=bio"
	);
	await render();
	const firstRequest = state.send.mock.calls[0]?.[0];
	expect(firstRequest?.args.consentGeneration).toBe(1);
	expect(firstRequest?.signal.aborted).toBe(false);
	await act(async () => {
		await Promise.resolve();
		state.consent = { allowed: false, generation: 2, subject: "alice" };
		state.refresh?.();
		expect(firstRequest?.signal.aborted).toBe(true);
	});
	window.history.replaceState(null, "", "/");
	let resolveToken: ((token: string) => void) | undefined;
	state.token.mockImplementationOnce(
		() =>
			new Promise<string>((resolve) => {
				resolveToken = resolve;
			})
	);
	window.history.replaceState(
		null,
		"",
		"/?utm_source=github&utm_medium=profile&utm_campaign=bio"
	);
	await act(async () => {
		await Promise.resolve();
		state.consent = {
			allowed: true,
			decision: "granted",
			generation: 3,
			requiredNoticeVersion: "2",
			stale: false,
			subject: "alice",
		};
		state.refresh?.();
	});
	expect(resolveToken).toBeDefined();
	const requestsBefore = state.send.mock.calls.length;
	window.history.replaceState(null, "", "/");
	await act(async () => {
		await Promise.resolve();
		state.consent = { allowed: false, generation: 4, subject: "alice" };
		state.refresh?.();
	});
	await act(async () => {
		await Promise.resolve();
		state.consent = {
			allowed: true,
			decision: "granted",
			generation: 5,
			requiredNoticeVersion: "2",
			stale: false,
			subject: "alice",
		};
		state.refresh?.();
		resolveToken?.("late-generation-three-token");
	});
	expect(state.send).toHaveBeenCalledTimes(requestsBefore);
});

it("provider auth-pending load retains owned attribution only for the original account and grant", async () => {
	const store = createAttributionStore(localStorage);
	store.observe(
		"alice",
		true,
		() => "?utm_source=github&utm_medium=profile&utm_campaign=bio",
		1,
		{}
	);
	const original = store.observe(
		"alice",
		true,
		() => "?utm_source=x&utm_medium=social&utm_campaign=launch",
		1,
		{}
	);
	state.authLoaded = false;
	state.authLoading = true;
	await render();
	expect(state.capture).not.toHaveBeenCalled();
	expect(state.token).not.toHaveBeenCalled();
	expect(state.send).not.toHaveBeenCalled();
	state.authLoaded = true;
	state.authLoading = false;
	state.subject = "alice";
	await render();
	expect(state.send.mock.calls[0]?.[0].args).toMatchObject({
		consentGeneration: 1,
		first: original?.first,
		latest: original?.latest,
		observationId: original?.observationId,
	});
});

it("provider retains an owned observation while the initial user query is pending, not a confirmed unknown", async () => {
	const original = createAttributionStore(localStorage).observe(
		"alice",
		true,
		() => "?utm_source=github&utm_medium=profile&utm_campaign=bio",
		1,
		{}
	);
	state.subject = "alice";
	state.consent = undefined;
	await render();
	expect(state.capture).not.toHaveBeenCalled();
	expect(state.token).not.toHaveBeenCalled();
	await act(async () => {
		await Promise.resolve();
		state.consent = {
			allowed: true,
			decision: "granted",
			generation: 1,
			requiredNoticeVersion: "2",
			stale: false,
			subject: "alice",
		};
		state.refresh?.();
	});
	expect(state.send.mock.calls[0]?.[0].args.observationId).toBe(
		original?.observationId
	);
});

it("provider reopen after offline withdrawal/regrant cannot reuse prior-generation properties or import", async () => {
	createAttributionStore(localStorage).observe(
		"alice",
		true,
		() => "?utm_source=github&utm_medium=profile&utm_campaign=bio",
		1,
		{}
	);
	state.authLoaded = false;
	state.authLoading = true;
	await render();
	state.subject = "alice";
	state.consent = {
		allowed: true,
		decision: "granted",
		generation: 3,
		requiredNoticeVersion: "2",
		stale: false,
		subject: "alice",
	};
	state.authLoaded = true;
	state.authLoading = false;
	await render();
	expect(state.send).not.toHaveBeenCalled();
	expect(
		state.capture.mock.calls.every(([, attribution]) => !attribution)
	).toBe(true);
	expect(state.update.mock.calls.some(([, , handoff]) => handoff)).toBe(false);
});

it("unknown signup choice preserves a consented anonymous funnel, denial does not", async () => {
	state.pathname = "/";
	window.history.replaceState(
		null,
		"",
		"/?utm_source=github&utm_medium=profile&utm_campaign=bio"
	);
	await render();
	window.history.replaceState(null, "", "/");
	state.subject = "alice";
	state.consent = {
		allowed: false,
		decision: "unknown",
		generation: null,
		requiredNoticeVersion: "2",
		stale: false,
		subject: "alice",
	};
	await render();
	expect(state.send).not.toHaveBeenCalled();
	expect(JSON.stringify(localStorage)).not.toContain("alice");
	await act(async () => {
		await Promise.resolve();
		state.consent = {
			allowed: true,
			decision: "granted",
			generation: 1,
			requiredNoticeVersion: "2",
			stale: false,
			subject: "alice",
		};
		state.refresh?.();
	});
	await render();
	expect(state.send.mock.calls[0]?.[0].args.first.source).toBe("github");
	expect(
		state.update.mock.calls.some(
			([, subject, handoff]) => subject === "alice" && handoff
		)
	).toBe(true);
});

it.each([
	{ decision: "denied", requiredNoticeVersion: "2", stale: false },
	{ decision: "granted", stale: true },
	{ decision: undefined, stale: undefined },
])(
	"does not preserve anonymous attribution for explicit denial, stale notice or absent decision: %j",
	async (decision) => {
		state.pathname = "/";
		window.history.replaceState(
			null,
			"",
			"/?utm_source=github&utm_medium=profile&utm_campaign=bio"
		);
		await render();
		window.history.replaceState(null, "", "/");
		state.subject = "alice";
		state.consent = {
			allowed: false,
			generation: 0,
			subject: "alice",
			...decision,
		};
		await render();
		await act(async () => {
			await Promise.resolve();
			state.consent = {
				allowed: true,
				decision: "granted",
				generation: 1,
				requiredNoticeVersion: "2",
				stale: false,
				subject: "alice",
			};
			state.refresh?.();
		});
		expect(state.send).not.toHaveBeenCalled();
		expect(
			state.update.mock.calls.some(
				([, subject, handoff]) => subject === "alice" && handoff
			)
		).toBe(false);
	}
);

it.each([
	["no answer yet", { decision: "unknown", stale: false }, true],
	["an answer to an older notice", { decision: "granted", stale: true }, true],
	["a current no", { decision: "denied", stale: false }, false],
])("asks a signed-in person with %s: %#", async (_name, answer, expected) => {
	state.subject = "alice";
	state.consent = {
		allowed: false,
		generation: 0,
		requiredNoticeVersion: "2",
		subject: "alice",
		...answer,
	};
	const view = document.createElement("div");
	await act(async () => root.unmount());
	root = createRoot(view);
	await render(createElement(Undecided));
	expect(view.textContent === "Undecided").toBe(expected);
});

it("observes query-only navigation once after consent, with new UUID even for the same campaign", async () => {
	state.subject = "alice";
	window.history.replaceState(
		null,
		"",
		"/compare?utm_source=github&utm_medium=profile&utm_campaign=bio"
	);
	await render();
	const first = state.send.mock.calls[0]?.[0].args.observationId;
	await render();
	expect(state.send).toHaveBeenCalledTimes(1);
	state.searchEntry = {};
	await render();
	expect(state.send).toHaveBeenCalledTimes(2);
	expect(state.send.mock.calls[1]?.[0].args.observationId).not.toBe(first);
	window.history.replaceState(null, "", "/compare");
	state.searchEntry = {};
	await render();
	expect(state.send).toHaveBeenCalledTimes(2);
});

it("provider ownership transaction defeats a preloaded stale tab and pending-owner reload", async () => {
	const a = createAttributionStore(localStorage);
	a.observe(
		null,
		true,
		() => "?utm_source=github&utm_medium=profile&utm_campaign=bio"
	);
	a.rememberAnonymousIdentity("54c93042-6fc2-4a16-b0ce-aea04762fa5f");
	const stale = createAttributionStore(localStorage);
	stale.observe(null, true, () => "");
	state.subject = "alice";
	state.consent = {
		allowed: false,
		decision: "unknown",
		generation: null,
		requiredNoticeVersion: "2",
		stale: false,
		subject: "alice",
	};
	await render();
	const bob = await coordinateAttribution(() => ({
		attribution: stale.observe("bob", true, () => "", 1),
		handoff: stale.takeIdentityHandoff("bob"),
	}));
	expect(bob).toEqual({ attribution: null, handoff: null });
	expect(
		createAttributionStore(localStorage).observe("bob", true, () => "", 1)
	).toBeNull();
	expect(state.send).not.toHaveBeenCalled();
});

it("uses a fresh post-erasure measurement identity while keeping attribution account-bound", async () => {
	state.subject = "alice";
	state.consent = {
		allowed: true,
		analyticsSubject: "fresh-analytics-id",
		decision: "granted",
		generation: 3,
		requiredNoticeVersion: "2",
		stale: false,
		subject: "alice",
	};
	await render();
	expect(
		state.update.mock.calls.some(
			(call) =>
				call[0] === true &&
				call[1] === "alice" &&
				call[3] === "fresh-analytics-id"
		)
	).toBe(true);
	expect(state.identity).toBe("alice");
});

it("fails closed when a signed-in consent snapshot has no measurement identity", async () => {
	state.subject = "alice";
	state.consent = {
		allowed: true,
		analyticsSubject: null,
		decision: "granted",
		generation: 3,
		requiredNoticeVersion: "2",
		stale: false,
		subject: "alice",
	};
	await render();
	expect(state.ready).toBe(false);
	expect(state.capture).not.toHaveBeenCalled();
	expect(state.send).not.toHaveBeenCalled();
});

function PrivacyRightsProbe() {
	const consent = useAnalyticsConsent();
	return createElement(
		"button",
		{ onClick: consent.stop, type: "button" },
		consent.userReady ? "ready" : "loading"
	);
}
it("prompts for browser consent only when capture is enabled", async () => {
	await render();
	expect(state.initializeConsent).toHaveBeenCalled();
	await act(async () => root.unmount());
	root = createRoot(document.createElement("div"));
	state.initializeConsent.mockClear();
	state.enabled = false;
	await render();
	expect(state.initializeConsent).not.toHaveBeenCalled();
});

it("observes signed-in privacy rights with flags off without capture", async () => {
	state.enabled = false;
	state.subject = "alice";
	await render(createElement(PrivacyRightsProbe));
	expect(state.refresh).toBeDefined();
	expect(state.ready).toBe(false);
	expect(state.capture).not.toHaveBeenCalled();
	expect(state.send).not.toHaveBeenCalled();
});

it("links the visit when the page is refreshed between sign-up and the answer", async () => {
	const answered = state.consent;
	state.pathname = "/";
	window.history.replaceState(
		null,
		"",
		"/?utm_source=github&utm_medium=profile&utm_campaign=bio"
	);
	await render();
	window.history.replaceState(null, "", "/onboarding/accounts");
	state.pathname = "/onboarding/accounts";
	state.subject = "alice";
	state.consent = {
		allowed: false,
		decision: "unknown",
		generation: null,
		requiredNoticeVersion: "2",
		stale: false,
		subject: "alice",
	};
	await render();

	// A refresh: everything in memory is lost, and sign-in loads again.
	const undecided = state.consent;
	await act(async () => root.unmount());
	state.ready = false;
	state.subject = null;
	state.authLoaded = false;
	state.consent = undefined;
	await load();
	state.subject = "alice";
	state.authLoaded = true;
	state.consent = undecided;
	await render();
	expect(state.send).not.toHaveBeenCalled();

	await act(async () => {
		await Promise.resolve();
		state.consent = answered;
		state.refresh?.();
	});
	await render();
	expect(state.send.mock.calls[0]?.[0].args.first.source).toBe("github");
	expect(
		state.update.mock.calls.some(
			([, subject, handoff]) => subject === "alice" && handoff
		)
	).toBe(true);
	expect(JSON.stringify(sessionStorage)).not.toContain("pending_owner");
});
