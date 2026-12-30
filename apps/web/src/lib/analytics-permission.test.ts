import { describe, expect, it } from "vitest";
import { resolveAnalyticsPermission } from "./analytics-permission";

const granted: Parameters<typeof resolveAnalyticsPermission>[0] = {
	authenticated: true,
	authLoaded: true,
	authLoading: false,
	browserAllowed: true,
	connected: true,
	consent: {
		allowed: true,
		decision: "granted",
		generation: 1,
		requiredNoticeVersion: "2",
		stale: false,
		subject: "alice",
	},
	subject: "alice",
};

describe("effective browser permission", () => {
	it("pauses older browser bundles when the server requires a different or unresolved notice", () => {
		const { consent } = granted;
		if (!consent) {
			throw new Error("Missing granted preference fixture");
		}
		for (const requiredNoticeVersion of ["1", undefined]) {
			expect(
				resolveAnalyticsPermission({
					...granted,
					consent: { ...consent, requiredNoticeVersion },
				}).mayTrack
			).toBe(false);
		}
	});

	it("requires both browser and signed-in consent", () => {
		expect(resolveAnalyticsPermission(granted).mayTrack).toBe(true);
		expect(
			resolveAnalyticsPermission({ ...granted, browserAllowed: false }).mayTrack
		).toBe(false);
		expect(
			resolveAnalyticsPermission({
				...granted,
				consent: { allowed: false, generation: 2, subject: "alice" },
			}).mayTrack
		).toBe(false);
	});

	it("fails closed during loading, disconnection, unknown consent, and identity switches", () => {
		for (const override of [
			{ authLoaded: false },
			{ authLoading: true },
			{ connected: false },
			{ consent: undefined },
			{ consent: { allowed: true, generation: 1, subject: "alice" } },
			{
				consent: {
					allowed: true,
					decision: "granted",
					generation: 1,
					stale: true,
					subject: "alice",
				},
			},
			{ subject: "bob" },
			{ authenticated: false },
		]) {
			expect(
				resolveAnalyticsPermission({ ...granted, ...override }).mayTrack
			).toBe(false);
		}
	});

	it("allows anonymous measurement only after authentication settles and browser opt-in", () => {
		const anonymous = {
			...granted,
			authenticated: false,
			consent: undefined,
			subject: null,
		};
		expect(resolveAnalyticsPermission(anonymous).mayTrack).toBe(true);
		expect(
			resolveAnalyticsPermission({ ...anonymous, browserAllowed: false })
				.mayTrack
		).toBe(false);
		expect(
			resolveAnalyticsPermission({ ...anonymous, authLoading: true }).mayTrack
		).toBe(false);
	});
});
