// @vitest-environment jsdom
import type { CaptureResult, PostHogConfig } from "posthog-js";
import { beforeEach, expect, it, vi } from "vitest";
import { resolveAnalyticsPermission } from "./analytics-permission";
import { createAnalyticsSessions } from "./analytics-session";
import { sendAttribution, syncAttribution } from "./attribution-sync";
import {
	attributionDeadline,
	createAttributionStore,
} from "./browser-attribution";
import { observeUserConsent } from "./consent-subscription";
import { createPostHogAdapter } from "./posthog-adapter";

const KEY = "spendly_analytics_attribution_v1";
const github = "?utm_source=github&utm_medium=profile&utm_campaign=bio";
const launch = "?utm_source=x&utm_medium=social&utm_campaign=launch";
beforeEach(() => {
	localStorage.clear();
	sessionStorage.clear();
});

it("expires first touch after six calendar months without extending it on latest touches or consent renewal", () => {
	let now = Date.UTC(2024, 7, 31, 12, 45);
	const store = createAttributionStore(localStorage, () => now);
	const first = store.observe(null, true, () => github);
	const deadline = Date.UTC(2025, 1, 28, 12, 45);
	expect(attributionDeadline(now)).toBe(deadline);
	expect(first?.expiresAt).toBe(deadline);
	now = Date.UTC(2025, 0, 1);
	expect(store.observe(null, true, () => launch)?.expiresAt).toBe(deadline);
	now = deadline;
	expect(store.observe("alice", null, () => "")).toBeNull();
	expect(store.observe("alice", true, () => "", 1)).toBeNull();
	expect(
		createAttributionStore(localStorage, () => now).observe(
			"alice",
			true,
			() => "",
			1
		)
	).toBeNull();
	// A genuinely new tagged observation may start a new attribution window.
	const fresh = store.observe("alice", true, () => launch, 1);
	expect(fresh?.first.source).toBe("x");
	expect(fresh?.expiresAt).toBe(attributionDeadline(now));
});

it("rejects missing, corrupt, excessive, and expired persisted deadlines", () => {
	const now = Date.UTC(2025, 0, 1);
	const original = createAttributionStore(localStorage, () => now).observe(
		null,
		true,
		() => github
	);
	for (const deadline of [
		undefined,
		"tomorrow",
		null,
		now,
		now - 1,
		attributionDeadline(now) + 1,
	]) {
		localStorage.setItem(
			KEY,
			JSON.stringify({ ...original, expiresAt: deadline, subject: null })
		);
		expect(
			createAttributionStore(localStorage, () => now).observe(
				null,
				true,
				() => ""
			)
		).toBeNull();
		// The corrupt record is discarded, not repaired: only a fresh untagged visit remains.
		const stored = JSON.parse(localStorage.getItem(KEY) ?? "null");
		expect(stored).toMatchObject({
			expiresAt: attributionDeadline(now),
			first: null,
			latest: null,
		});
		expect(stored.observationId).not.toBe(original?.observationId);
	}
});

it("keeps expiry and withdrawal fail closed when persistence is blocked", () => {
	let now = Date.UTC(2025, 0, 1);
	const blocked = (["getItem", "setItem", "removeItem"] as const).map(
		(method) =>
			vi.spyOn(Storage.prototype, method).mockImplementation(() => {
				throw new Error("blocked");
			})
	);
	try {
		const store = createAttributionStore(localStorage, () => now);
		const original = store.observe(null, true, () => github);
		expect(original).not.toBeNull();
		now = original?.expiresAt ?? now;
		expect(store.observe(null, true, () => "")).toBeNull();
		store.clear();
		expect(store.observe(null, true, () => "")).toBeNull();
	} finally {
		for (const mock of blocked) {
			mock.mockRestore();
		}
	}
});

it("withdrawal before initial load cannot revive stored attribution on re-grant", () => {
	createAttributionStore(localStorage).observe(null, true, () => github);
	const store = createAttributionStore(localStorage);
	store.clear();
	expect(store.observe(null, true, () => "")).toBeNull();
});

it("never hands anonymous identity to Bob after pending Alice, after withdrawal, or after expiry", () => {
	for (const boundary of ["switch", "withdraw", "expire"] as const) {
		let now = Date.UTC(2025, 0, 1);
		const store = createAttributionStore(localStorage, () => now);
		const first = store.observe(null, true, () => github);
		store.rememberAnonymousIdentity("landing-id");
		store.observe("alice", null, () => "");
		if (boundary === "withdraw") {
			store.clear();
		}
		if (boundary === "expire") {
			now = first?.expiresAt ?? now;
		}
		const subject = boundary === "switch" ? "bob" : "alice";
		store.observe(subject, true, () => "", 1);
		expect(store.takeIdentityHandoff(subject)).toBeNull();
		localStorage.clear();
	}
});

const LANDING_ID = "54c93042-6fc2-4a16-b0ce-aea04762fa5f";

it("hands an untagged consented identity to the first account once, without inventing attribution", () => {
	const anonymous = createAttributionStore(localStorage);
	expect(anonymous.observe(null, true, () => "")).toBeNull();
	anonymous.rememberAnonymousIdentity(LANDING_ID);
	// Survives the full-page authentication redirect.
	const store = createAttributionStore(localStorage);
	expect(store.anonymousBootstrapIdentity()).toBeNull();
	expect(store.observe(null, true, () => "")).toBeNull();
	expect(store.anonymousBootstrapIdentity()).toBe(LANDING_ID);
	expect(store.observe("alice", null, () => "")).toBeNull();
	expect(JSON.stringify(localStorage)).not.toContain("alice");
	expect(store.observe("alice", true, () => "", 1)).toBeNull();
	expect(store.takeIdentityHandoff("alice")).toBe(LANDING_ID);
	expect(store.takeIdentityHandoff("alice")).toBeNull();
	// Nothing user-linked is kept when there is no campaign to retain.
	expect(JSON.stringify(localStorage)).not.toContain("alice");
	store.observe("bob", true, () => "", 1);
	expect(store.takeIdentityHandoff("bob")).toBeNull();
	// A claimed browser never starts another anonymous handoff.
	store.observe(null, true, () => "");
	store.rememberAnonymousIdentity(LANDING_ID);
	store.observe("bob", true, () => "", 1);
	expect(store.takeIdentityHandoff("bob")).toBeNull();
});

it("never hands an untagged identity over without consent, after withdrawal, to a second account, or after expiry", () => {
	for (const boundary of [
		"denied",
		"withdraw",
		"switch",
		"expire",
		"reload-pending",
	] as const) {
		localStorage.clear();
		let now = Date.UTC(2025, 0, 1);
		let store = createAttributionStore(localStorage, () => now);
		store.observe(null, boundary !== "denied", () => "");
		store.rememberAnonymousIdentity(LANDING_ID);
		if (boundary === "denied") {
			expect(localStorage).toHaveLength(0);
		}
		if (boundary === "withdraw") {
			store.clear();
		}
		if (boundary === "expire") {
			now = attributionDeadline(now);
		}
		store.observe("alice", null, () => "");
		if (boundary === "reload-pending") {
			store = createAttributionStore(localStorage, () => now);
		}
		const subject = boundary === "switch" ? "bob" : "alice";
		store.observe(subject, true, () => "", 1);
		expect(store.takeIdentityHandoff(subject), boundary).toBeNull();
	}
});

it("keeps the untagged landing identity and its deadline when a campaign arrives later", () => {
	let now = Date.UTC(2025, 0, 1);
	const deadline = attributionDeadline(now);
	const store = createAttributionStore(localStorage, () => now);
	store.observe(null, true, () => "");
	store.rememberAnonymousIdentity(LANDING_ID);
	now = Date.UTC(2025, 2, 1);
	const tagged = store.observe(null, true, () => github);
	expect(tagged?.first.source).toBe("github");
	expect(tagged?.expiresAt).toBe(deadline);
	expect(store.observe("alice", true, () => "", 1)?.first.source).toBe(
		"github"
	);
	expect(store.takeIdentityHandoff("alice")).toBe(LANDING_ID);
});

it("tracks explicit interactions independently of the visit session", () => {
	const sessions = createAnalyticsSessions(() => sessionStorage);
	for (const event of [
		"comparison_viewed",
		"onboarding_started",
		"expense_form_opened",
	] as const) {
		expect(sessions.claim("alice", event, 0)).toBe(true);
		expect(sessions.claim("alice", event, 1)).toBe(true);
	}
	expect(sessions.claim("alice", "app_visited", 1)).toBe(true);
	expect(sessions.claim("alice", "app_visited", 2)).toBe(false);
});

it("fails closed for missing or invalid signed-in grant generations", () => {
	for (const generation of [
		null,
		-1,
		1.5,
		Number.NaN,
		Number.POSITIVE_INFINITY,
	]) {
		const permission = resolveAnalyticsPermission({
			authenticated: true,
			authLoaded: true,
			authLoading: false,
			browserAllowed: true,
			connected: true,
			consent: { allowed: true, generation, subject: "alice" },
			subject: "alice",
		});
		expect(permission.mayTrack).toBe(false);
		expect(permission.consentGeneration).toBeNull();
	}
});

it("binds delayed token imports to the watched grant generation, even if re-granted at the same timestamp", async () => {
	const store = createAttributionStore(localStorage);
	const attribution = store.observe("alice", true, () => github, 1);
	if (!attribution) {
		throw new Error("Missing fixture");
	}
	const grantedAt = 1000;
	let state = { allowed: true, generation: 1, grantedAt, subject: "alice" };
	let currentGeneration: number | null = null;
	let refresh: (() => void) | undefined;
	const stop = observeUserConsent(
		() => ({
			localQueryResult: () => state,
			onUpdate: (callback) => {
				refresh = callback;
				return () => undefined;
			},
		}),
		(consent) => {
			currentGeneration = consent?.allowed ? consent.generation : null;
		}
	);
	let resolveToken: ((token: string) => void) | undefined;
	const send = vi.fn<Parameters<typeof syncAttribution>[0]["send"]>(
		async () => null
	);
	const pending = syncAttribution({
		attribution,
		consentGeneration: 1,
		permitted: (generation) => generation === currentGeneration,
		send,
		subject: "alice",
		token: () =>
			new Promise<string>((resolve) => {
				resolveToken = resolve;
			}),
	});
	state = { ...state, allowed: false, generation: 2 };
	refresh?.();
	state = { ...state, allowed: true, generation: 3, grantedAt };
	refresh?.();
	resolveToken?.("old-token");
	expect(await pending).toBe(false);
	expect(send).not.toHaveBeenCalled();
	expect(
		await syncAttribution({
			attribution: { ...attribution, consentGeneration: 3 },
			consentGeneration: 3,
			permitted: (generation) => generation === currentGeneration,
			send,
			subject: "alice",
			token: async () => "new-token",
		})
	).toBe(true);
	expect(send.mock.calls[0]?.[1]).toMatchObject({
		consentGeneration: 3,
		expectedSubject: "alice",
	});
	stop();
});

it("aborts an in-flight direct Convex attribution request without retry or an offline queue", async () => {
	const attribution = createAttributionStore(localStorage).observe(
		"alice",
		true,
		() => github,
		1
	);
	if (!attribution) {
		throw new Error("Missing fixture");
	}
	const controller = new AbortController();
	let requestOptions: RequestInit | undefined;
	const transport = vi.fn<typeof fetch>((_url, options) => {
		requestOptions = options;
		return new Promise<Response>((_resolve, reject) => {
			options?.signal?.addEventListener("abort", () =>
				reject(new DOMException("Aborted", "AbortError"))
			);
		});
	});
	const request = sendAttribution({
		args: {
			consentGeneration: 7,
			expectedSubject: "alice",
			first: attribution.first,
			latest: attribution.latest,
			observationId: attribution.observationId,
		},
		credential: "token",
		permitted: () => true,
		signal: controller.signal,
		transport,
		url: "https://test.convex.cloud",
	});
	const rejected = expect(request).rejects.toThrow("Aborted");
	await vi.waitFor(() => expect(transport).toHaveBeenCalledOnce());
	expect(requestOptions).toMatchObject({
		cache: "no-store",
		credentials: "omit",
		referrerPolicy: "no-referrer",
		signal: controller.signal,
	});
	const body = JSON.parse(String(requestOptions?.body));
	expect(body.path).toBe("analytics:recordAttribution");
	expect(body.args[0]).toMatchObject({
		consentGeneration: 7,
		expectedSubject: "alice",
	});
	controller.abort();
	await rejected;
	expect(requestOptions?.signal?.aborted).toBe(true);
	expect(transport).toHaveBeenCalledOnce();
	await expect(
		sendAttribution({
			args: body.args[0],
			credential: "token",
			permitted: () => true,
			signal: controller.signal,
			transport,
			url: "https://test.convex.cloud",
		})
	).rejects.toThrow("Analytics permission changed");
	expect(transport).toHaveBeenCalledOnce();
});

it("real PostHog identify bridges the consented landing ID across full reload only into the matching first account", async () => {
	const events: CaptureResult[] = [];
	const transport = vi
		.spyOn(window, "fetch")
		.mockResolvedValue(new Response("{}", { status: 200 }));
	const load = async () => {
		const { PostHog } = await import("posthog-js");
		const sdk = new PostHog();
		const initialize = sdk.init.bind(sdk);
		vi.spyOn(sdk, "init").mockImplementation((token, options, name) =>
			initialize(
				token,
				{
					...options,
					before_send: (event) => {
						const filtered =
							typeof options?.before_send === "function"
								? options.before_send(event)
								: event;
						if (filtered) {
							events.push(filtered);
						}
						return filtered;
					},
				} as Partial<PostHogConfig>,
				name
			)
		);
		return sdk;
	};
	let store = createAttributionStore(localStorage);
	let adapter = createPostHogAdapter(
		{ enabled: true, token: "test-project-token" },
		() => true,
		load
	);
	try {
		const attribution = store.observe(null, true, () => github);
		await adapter.update(true, null);
		expect(adapter.capture("landing_viewed", attribution)).toBe(true);
		const landing = events.find((event) => event.event === "landing_viewed");
		expect(landing?.properties.first_utm_source).toBe("github");
		const original = adapter.anonymousIdentity();
		expect(original).toBe(landing?.properties.distinct_id);
		store.rememberAnonymousIdentity(original);
		adapter.stop();
		store = createAttributionStore(localStorage);
		adapter = createPostHogAdapter(
			{ enabled: true, token: "test-project-token" },
			() => true,
			load
		);
		store.observe(null, null, () => "");
		const revisited = store.observe(null, true, () => github, null, {});
		await adapter.update(true, null, store.anonymousBootstrapIdentity());
		expect(adapter.anonymousIdentity()).toBe(original);
		expect(revisited?.observationId).not.toBe(attribution?.observationId);
		adapter.capture("landing_viewed", revisited);
		adapter.stop();
		store = createAttributionStore(localStorage);
		adapter = createPostHogAdapter(
			{ enabled: true, token: "test-project-token" },
			() => true,
			load
		);
		store.observe("alice", true, () => "", 1);
		await adapter.update(true, "alice", store.takeIdentityHandoff("alice"));
		const identify = events.find(
			(event) =>
				event.event === "$identify" && event.properties.distinct_id === "alice"
		);
		expect(identify?.properties.$anon_distinct_id).toBe(original);
		expect(store.takeIdentityHandoff("alice")).toBeNull();
		adapter.stop();
		store = createAttributionStore(localStorage);
		adapter = createPostHogAdapter(
			{ enabled: true, token: "test-project-token" },
			() => true,
			load
		);
		store.observe("alice", true, () => "", 1);
		await adapter.update(true, "alice", store.takeIdentityHandoff("alice"));
		expect(
			events.filter(
				(event) =>
					event.event === "$identify" &&
					event.properties.$anon_distinct_id === original
			)
		).toHaveLength(1);
		store.observe("bob", true, () => "", 1);
		expect(store.takeIdentityHandoff("bob")).toBeNull();
		await adapter.update(true, "bob");
		const bob = events.find(
			(event) =>
				event.event === "$identify" && event.properties.distinct_id === "bob"
		);
		expect(bob).toBeDefined();
		expect(bob?.properties.$anon_distinct_id).not.toBe(original);
		expect(bob?.properties.$anon_distinct_id).not.toBe("alice");
	} finally {
		adapter.stop();
		transport.mockRestore();
	}
});
