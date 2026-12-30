// biome-ignore-all lint/performance/noAwaitInLoops: SDK lifecycle regressions deliberately exercise ordered transitions.
import type { CaptureResult, PostHogConfig } from "posthog-js";
import { describe, expect, it, vi } from "vitest";
import { createPostHogAdapter, scrubBrowserEvent } from "./posthog-adapter";

function createSdk() {
	return {
		capture: vi.fn(),
		get_distinct_id: vi.fn(() => "original-anonymous-id"),
		identify: vi.fn(),
		init: vi.fn((_token: string, options: Partial<PostHogConfig>) => {
			options.loaded?.({} as never);
		}),
		opt_in_capturing: vi.fn(),
		opt_out_capturing: vi.fn(),
		reset: vi.fn(),
		shutdown: vi.fn(() => Promise.resolve()),
	};
}

function event(name = "app_visited"): CaptureResult {
	return {
		event: name,
		properties: {
			$current_url: "https://spendly.example/?token=private",
			$referrer: "https://private.example/path",
			$session_id: "session",
			$set: { email: "private@example.com" },
			amount: 99,
			distinct_id: "opaque-id",
			note: "private",
			token: "project-token",
		},
		uuid: "event-uuid",
	};
}

describe("PostHog privacy boundary", () => {
	it("rebuilds browser event properties from an allowlist", () => {
		const scrubbed = scrubBrowserEvent(event());
		expect(scrubbed?.properties).toEqual({
			$geoip_disable: true,
			$ip: "0.0.0.0",
			$session_id: "session",
			distinct_id: "opaque-id",
			schema_version: 1,
			source: "web",
			token: "project-token",
		});
		expect(JSON.stringify(scrubbed)).not.toContain("private");
		expect(scrubBrowserEvent(event("$pageview"))).toBeNull();
		expect(scrubBrowserEvent(event("$exception"))).toBeNull();
	});

	it("accepts only validated first/latest tuple properties, not raw campaign objects or URLs", () => {
		const payload = event();
		Object.assign(payload.properties, {
			first: { source: "private" },
			first_utm_campaign: "bio",
			first_utm_medium: "profile",
			first_utm_source: "github",
			latest_utm_campaign: "bio",
			latest_utm_medium: "profile",
			latest_utm_source: "private",
			url: "private",
		});
		expect(scrubBrowserEvent(payload)?.properties).toMatchObject({
			first_utm_campaign: "bio",
			first_utm_medium: "profile",
			first_utm_source: "github",
		});
		expect(scrubBrowserEvent(payload)?.properties).not.toHaveProperty(
			"latest_utm_source"
		);
		expect(JSON.stringify(scrubBrowserEvent(payload))).not.toContain("private");
	});

	it("keeps only a known page name, and only on public page visits", () => {
		const visit = (name: string, page: string) => {
			const payload = event(name);
			payload.properties.entry_page = page;
			return scrubBrowserEvent(payload)?.properties;
		};
		expect(visit("landing_viewed", "pricing")).toHaveProperty(
			"entry_page",
			"pricing"
		);
		expect(visit("landing_viewed", "/expenses/private")).not.toHaveProperty(
			"entry_page"
		);
		expect(visit("app_visited", "pricing")).not.toHaveProperty("entry_page");
	});

	it("does not capture until initialization finishes or replay pending interactions", async () => {
		const sdk = createSdk();
		let loaded: (() => void) | undefined;
		sdk.init.mockImplementation((_token, options) => {
			loaded = () => options.loaded?.({} as never);
		});
		const adapter = createPostHogAdapter(
			{ enabled: true, token: "token" },
			() => true,
			async () => sdk
		);
		const pending = adapter.update(true, "alice");
		await Promise.resolve();
		expect(adapter.capture("expense_form_opened")).toBe(false);
		expect(sdk.capture).not.toHaveBeenCalled();
		loaded?.();
		await pending;
		expect(sdk.capture).not.toHaveBeenCalled();
		expect(adapter.capture("app_visited")).toBe(true);
	});

	it("keeps consent ownership separate from the fresh measurement identity after erasure", async () => {
		const sdk = createSdk();
		const permission = vi.fn((owner: string | null) => owner === "alice");
		const adapter = createPostHogAdapter(
			{ enabled: true, token: "token" },
			permission,
			async () => sdk
		);
		await adapter.update(true, "alice", null, "fresh-analytics-id");
		expect(adapter.isReady()).toBe(true);
		expect(sdk.identify).toHaveBeenCalledWith("fresh-analytics-id");
		expect(sdk.identify).not.toHaveBeenCalledWith("alice");
		expect(sdk.init.mock.calls[0]?.[1].persistence_name).toBe(
			"spendly_user_fresh-analytics-id"
		);
		expect(permission).toHaveBeenCalledWith("alice");
	});

	it("reinitializes a rotated measurement identity even when the consent owner is unchanged", async () => {
		const original = createSdk();
		const fresh = createSdk();
		const load = vi
			.fn()
			.mockResolvedValueOnce(original)
			.mockResolvedValueOnce(fresh);
		const adapter = createPostHogAdapter(
			{ enabled: true, token: "token" },
			() => true,
			load
		);
		await adapter.update(true, "alice", null, "old-id");
		await adapter.update(true, "alice", null, "fresh-id");
		expect(original.opt_out_capturing).toHaveBeenCalled();
		expect(fresh.identify).toHaveBeenCalledWith("fresh-id");
		expect(load).toHaveBeenCalledTimes(2);
	});

	it("refuses signed-in capture without a measurement identity", async () => {
		const load = vi.fn(async () => createSdk());
		const adapter = createPostHogAdapter(
			{ enabled: true, token: "token" },
			() => true,
			load
		);
		await adapter.update(true, "alice", null, null);
		expect(load).not.toHaveBeenCalled();
		expect(adapter.capture("app_visited")).toBe(false);
	});

	it("cancels stale initialization on identity switches", async () => {
		const sdk = createSdk();
		let loaded: (() => void) | undefined;
		sdk.init.mockImplementation((_token, options) => {
			loaded = () => options.loaded?.({} as never);
		});
		let identity = "alice";
		const adapter = createPostHogAdapter(
			{ enabled: true, token: "token" },
			(subject) => subject === identity,
			async () => sdk
		);
		const pending = adapter.update(true, "alice");
		await Promise.resolve();
		identity = "bob";
		loaded?.();
		await pending;
		expect(adapter.capture("app_visited")).toBe(false);
		expect(sdk.identify).not.toHaveBeenCalled();
	});

	it("allows identity linking without person properties", () => {
		const identify = event("$identify");
		identify.properties.$anon_distinct_id = "anonymous-id";
		expect(scrubBrowserEvent(identify)?.properties).toEqual({
			$anon_distinct_id: "anonymous-id",
			$geoip_disable: true,
			$ip: "0.0.0.0",
			distinct_id: "opaque-id",
			token: "project-token",
		});
	});

	it("does not even import the SDK when disabled, unconfigured, or denied", async () => {
		for (const [enabled, token, granted] of [
			[false, "project-token", true],
			[true, undefined, true],
			[true, "project-token", false],
		] as const) {
			const load = vi.fn(async () => createSdk());
			const adapter = createPostHogAdapter(
				{ enabled, token },
				() => granted,
				load
			);
			await adapter.update(granted, null);
			adapter.capture("app_visited");
			expect(load).not.toHaveBeenCalled();
		}
	});

	it("does not initialize after withdrawal during an asynchronous SDK import", async () => {
		const sdk = createSdk();
		let resolve: ((value: typeof sdk) => void) | undefined;
		const load = () =>
			new Promise<typeof sdk>((complete) => {
				resolve = complete;
			});
		const adapter = createPostHogAdapter(
			{ enabled: true, token: "token" },
			() => true,
			load
		);
		const pending = adapter.update(true, "alice");
		adapter.stop();
		if (!resolve) {
			throw new Error("SDK loading did not start");
		}
		resolve(sdk);
		await pending;
		expect(sdk.init).not.toHaveBeenCalled();
	});

	it("disables automatic collection and aborts transport before withdrawal teardown", async () => {
		const sdk = createSdk();
		let permission = true;
		const adapter = createPostHogAdapter(
			{ enabled: true, token: "token" },
			() => permission,
			async () => sdk
		);
		await adapter.update(true, "alice");
		const options: Partial<PostHogConfig> = sdk.init.mock.calls[0][1];
		expect(options).toMatchObject({
			advanced_disable_flags: true,
			api_host: "https://eu.i.posthog.com",
			autocapture: false,
			capture_exceptions: false,
			capture_pageleave: false,
			capture_pageview: false,
			capture_performance: false,
			disable_beacon: true,
			disable_session_recording: true,
			disable_surveys: true,
			request_batching: false,
		});
		expect(options.cookieless_mode).toBeUndefined();
		const fetchOptions = options.fetch_options as RequestInit;
		expect(fetchOptions.signal?.aborted).toBe(false);
		expect(typeof options.before_send).toBe("function");
		const beforeSend = options.before_send;
		if (typeof beforeSend !== "function") {
			throw new Error("Expected an outbound privacy filter");
		}
		expect(beforeSend(event())).not.toBeNull();
		permission = false;
		expect(beforeSend(event())).toBeNull();
		sdk.reset.mockImplementation(() => {
			expect(fetchOptions.signal?.aborted).toBe(true);
		});
		adapter.capture("app_visited");
		expect(sdk.capture).not.toHaveBeenCalled();
		expect(sdk.opt_out_capturing).toHaveBeenCalled();
		expect(sdk.shutdown).toHaveBeenCalled();
	});

	it("uses a fresh transport and identity on account changes and re-grants", async () => {
		const alice = createSdk();
		const bob = createSdk();
		const load = vi
			.fn()
			.mockResolvedValueOnce(alice)
			.mockResolvedValueOnce(bob);
		const adapter = createPostHogAdapter(
			{ enabled: true, token: "token" },
			() => true,
			load
		);
		await adapter.update(true, "alice");
		await adapter.update(true, "alice");
		await adapter.update(true, "bob");
		expect(load).toHaveBeenCalledTimes(2);
		expect(alice.identify).toHaveBeenCalledWith("alice");
		expect(bob.identify).toHaveBeenCalledWith("bob");
		const aliceFetch = alice.init.mock.calls[0][1].fetch_options as RequestInit;
		const bobFetch = bob.init.mock.calls[0][1].fetch_options as RequestInit;
		expect(aliceFetch.signal?.aborted).toBe(true);
		expect(bobFetch.signal?.aborted).toBe(false);
		adapter.capture("app_visited");
		expect(bob.capture).toHaveBeenCalledWith("app_visited");
	});

	it("swallows blocked SDK loading rather than breaking Spendly", async () => {
		const adapter = createPostHogAdapter(
			{ enabled: true, token: "token" },
			() => true,
			() => Promise.reject(new Error("blocked"))
		);
		await expect(adapter.update(true, null)).resolves.toBeUndefined();
		expect(() => adapter.capture("app_visited")).not.toThrow();
	});
});
