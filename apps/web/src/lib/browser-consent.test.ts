import { ANALYTICS_NOTICE_VERSION } from "@spendly/backend/convex/domain/analyticsPolicy";
import { run } from "vanilla-cookieconsent";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	BROWSER_CONSENT_KEY,
	hasRejectedBrowserMeasurement,
	initializeBrowserConsent,
	measurementAllowed,
	readBrowserMeasurement,
	subscribeBrowserMeasurement,
} from "./browser-consent";

vi.mock("vanilla-cookieconsent", () => ({
	acceptCategory: vi.fn(),
	reset: vi.fn(),
	run: vi.fn().mockResolvedValue(undefined),
	showPreferences: vi.fn(),
}));

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("browser measurement choice", () => {
	it("reads only consent storage and fails closed when storage is unavailable", () => {
		const getItem = vi.fn().mockReturnValue(null);
		vi.stubGlobal("localStorage", { getItem });
		expect(readBrowserMeasurement()).toBe(false);
		expect(getItem).toHaveBeenCalledWith(BROWSER_CONSENT_KEY);
		getItem.mockImplementation(() => {
			throw new Error("Storage blocked");
		});
		expect(readBrowserMeasurement()).toBe(false);
	});

	it("initializes a single opt-in banner with no script or cookie management", async () => {
		const listener = vi.fn();
		const unsubscribe = subscribeBrowserMeasurement(listener);
		try {
			await initializeBrowserConsent();
			await initializeBrowserConsent();
			expect(run).toHaveBeenCalledTimes(1);
			const [[config]] = vi.mocked(run).mock.calls;
			expect(config).toMatchObject({
				autoClearCookies: false,
				categories: {
					measurement: { enabled: false },
					necessary: { enabled: true, readOnly: true },
				},
				cookie: { name: BROWSER_CONSENT_KEY, useLocalStorage: true },
				manageScriptTags: false,
				mode: "opt-in",
				revision: Number(ANALYTICS_NOTICE_VERSION),
			});
			expect(listener).toHaveBeenCalled();
			const expiry = config.cookie?.expiresAfterDays;
			expect(typeof expiry).toBe("function");
			if (typeof expiry === "function") {
				expect(expiry("all")).toBeGreaterThan(180);
				expect(expiry("all")).toBeLessThanOrEqual(184);
			}
		} finally {
			unsubscribe();
		}
	});
	it("requires a current, unexpired, explicitly granted measurement category", () => {
		const now = Date.UTC(2026, 0, 1);
		const grant = {
			categories: ["necessary", "measurement"],
			expirationTime: now + 1000,
			revision: Number(ANALYTICS_NOTICE_VERSION),
		};
		expect(measurementAllowed(JSON.stringify(grant), now)).toBe(true);
		expect(
			measurementAllowed(
				JSON.stringify({ ...grant, categories: ["necessary"] }),
				now
			)
		).toBe(false);
		expect(
			measurementAllowed(JSON.stringify({ ...grant, revision: 1 }), now)
		).toBe(false);
		expect(
			measurementAllowed(JSON.stringify({ ...grant, expirationTime: now }), now)
		).toBe(false);
		expect(
			measurementAllowed(
				JSON.stringify({ ...grant, expirationTime: "future" }),
				now
			)
		).toBe(false);
	});

	it("tells a saved no from never being asked, or being asked about an older notice", () => {
		const choice = {
			categories: ["necessary"],
			expirationTime: Date.now() + 60_000,
			revision: Number(ANALYTICS_NOTICE_VERSION),
		};
		const getItem = vi.fn().mockReturnValue(null);
		vi.stubGlobal("localStorage", { getItem });
		const save = (value: object) =>
			getItem.mockReturnValue(JSON.stringify(value));
		expect(hasRejectedBrowserMeasurement()).toBe(false);
		save(choice);
		expect(hasRejectedBrowserMeasurement()).toBe(true);
		save({ ...choice, revision: 1 });
		expect(hasRejectedBrowserMeasurement()).toBe(false);
		save({ ...choice, categories: ["necessary", "measurement"] });
		expect(hasRejectedBrowserMeasurement()).toBe(false);
	});

	it("fails closed for missing or malformed storage without throwing", () => {
		for (const raw of [null, "", "not-json", "null", "[]", "{}", "true"]) {
			expect(measurementAllowed(raw)).toBe(false);
		}
	});
});
