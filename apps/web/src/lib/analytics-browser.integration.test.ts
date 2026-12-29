// @vitest-environment jsdom

import type { PostHog } from "posthog-js";
import { acceptCategory, reset } from "vanilla-cookieconsent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	BROWSER_CONSENT_KEY,
	initializeBrowserConsent,
	readBrowserMeasurement,
	rejectBrowserMeasurement,
	showBrowserPreferences,
	watchBrowserConsent,
} from "./browser-consent";
import { createPostHogAdapter } from "./posthog-adapter";

const fetchMock = vi.fn((_url: string, _options?: RequestInit) =>
	Promise.resolve(new Response("{}", { status: 200 }))
);

beforeEach(() => {
	fetchMock.mockClear();
	vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("real browser libraries", () => {
	it("isolates anonymous identity from a concurrent signed-in account without vendor persistence", async () => {
		const instances: PostHog[] = [];
		const load = async () => {
			const { PostHog: PostHogSdk } = await import("posthog-js");
			const sdk = new PostHogSdk();
			instances.push(sdk);
			return sdk;
		};
		const alice = createPostHogAdapter(
			{ enabled: true, token: "test-project-token" },
			() => true,
			load
		);
		const anonymous = createPostHogAdapter(
			{ enabled: true, token: "test-project-token" },
			() => true,
			load
		);
		try {
			await alice.update(true, "alice");
			expect(instances[0].get_distinct_id()).toBe("alice");
			// No logout/cleanup before another authentication context initializes.
			await anonymous.update(true, null);
			expect(instances[1].get_distinct_id()).not.toBe("alice");
			expect(instances[0].config.persistence).toBe("memory");
			expect(instances[1].config.persistence).toBe("memory");
			expect(instances[1].config.persistence_name).not.toBe(
				instances[0].config.persistence_name
			);
		} finally {
			alice.stop();
			anonymous.stop();
		}
		expect(
			Object.keys(localStorage).filter((key) =>
				key.startsWith("spendly_posthog_consent_")
			)
		).toEqual([]);
	});
	it("renders real consent controls, persists an explicit choice, and preserves necessary storage", async () => {
		localStorage.setItem("necessary_app_preference", "keep");
		await initializeBrowserConsent();
		expect(readBrowserMeasurement()).toBe(false);
		expect(document.querySelector("#cc-main")).not.toBeNull();
		const buttons = Array.from(document.querySelectorAll("button"));
		expect(
			buttons.some((button) =>
				button.textContent?.includes("Allow browser analytics")
			)
		).toBe(true);
		expect(
			buttons.some((button) =>
				button.textContent?.includes("Reject browser analytics")
			)
		).toBe(true);
		acceptCategory("all");
		expect(readBrowserMeasurement()).toBe(true);
		const stored = JSON.parse(
			localStorage.getItem(BROWSER_CONSENT_KEY) ?? "{}"
		);
		expect(stored.categories).toContain("measurement");
		await showBrowserPreferences();
		await rejectBrowserMeasurement();
		expect(readBrowserMeasurement()).toBe(false);
		expect(localStorage.getItem("necessary_app_preference")).toBe("keep");
		// Simulate a second tab granting while this library still remembers denial.
		localStorage.setItem(BROWSER_CONSENT_KEY, JSON.stringify(stored));
		await rejectBrowserMeasurement();
		expect(
			JSON.parse(localStorage.getItem(BROWSER_CONSENT_KEY) ?? "{}").categories
		).not.toContain("measurement");
		expect(readBrowserMeasurement()).toBe(false);
		// The library's own Reject button must also refresh a choice changed
		// in another tab while the preferences modal remains open.
		await showBrowserPreferences();
		localStorage.setItem(BROWSER_CONSENT_KEY, JSON.stringify(stored));
		const unwatch = watchBrowserConsent();
		try {
			const reject = document.querySelector<HTMLButtonElement>(
				'#cc-main .pm__btn[data-role="necessary"]'
			);
			expect(reject).not.toBeNull();
			reject?.click();
			await vi.waitFor(() => {
				expect(
					JSON.parse(localStorage.getItem(BROWSER_CONSENT_KEY) ?? "{}")
						.categories
				).not.toContain("measurement");
			});
		} finally {
			unwatch();
		}
		acceptCategory("all");
		expect(readBrowserMeasurement()).toBe(true);
		const blockedStorage = vi
			.spyOn(Storage.prototype, "setItem")
			.mockImplementation(() => {
				throw new Error("Storage blocked");
			});
		try {
			await rejectBrowserMeasurement();
			expect(readBrowserMeasurement()).toBe(false);
		} finally {
			blockedStorage.mockRestore();
		}
		reset(true);
	});

	it("keeps the real PostHog SDK silent before consent and uses revocable fetch transport after grant", async () => {
		expect(window.fetch).toBe(fetchMock);
		let permission = false;
		const adapter = createPostHogAdapter(
			{ enabled: true, token: "test-project-token" },
			() => permission
		);
		await adapter.update(false, null);
		expect(fetchMock).not.toHaveBeenCalled();
		permission = true;
		try {
			await adapter.update(true, null);
			adapter.capture("app_visited");
			await vi.waitFor(() => {
				expect(
					fetchMock.mock.calls.some(
						(call) => call[1]?.method === "POST" && !call[1]?.signal?.aborted
					)
				).toBe(true);
			});
			const eventRequest = fetchMock.mock.calls
				.map((call) => call[1])
				.find((call) => call?.method === "POST" && !call.signal?.aborted);
			expect(eventRequest).toBeDefined();
			expect(eventRequest?.signal?.aborted).toBe(false);
			expect(eventRequest?.credentials).toBe("omit");
			expect(eventRequest?.referrerPolicy).toBe("no-referrer");
			permission = false;
			adapter.stop();
			expect(eventRequest?.signal?.aborted).toBe(true);
			const count = fetchMock.mock.calls.length;
			adapter.capture("app_visited");
			expect(fetchMock).toHaveBeenCalledTimes(count);
		} finally {
			adapter.stop();
		}
	});
});
