// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	backendAnalyticsEnabled,
	buildBackendProperties,
	createAnalyticsEventId,
	sanitizeOutcomeFlags,
	timeToFirstExpense,
	validatedCampaign,
} from "./analyticsEvents";

const FIRST = { campaign: "bio", medium: "profile", source: "github" };
const LATEST = { campaign: "launch", medium: "social", source: "x" };
const base = {
	$geoip_disable: true,
	$ip: "0.0.0.0",
	existing_user: true,
	schema_version: 1,
	source: "cli_agent",
};

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

describe("backend analytics payload boundary", () => {
	it("rebuilds queued flags from untrusted values and never forwards arbitrary properties", () => {
		const input = {
			account_status: "Private status",
			amount: 12.34,
			has_account: true,
			has_category: "Private name",
			note: "Private note",
			path: "Private merchant",
			step: "Private step",
		};
		expect(sanitizeOutcomeFlags("expense_created", input)).toEqual({
			has_account: true,
		});
		expect(sanitizeOutcomeFlags("onboarding_completed", input)).toEqual({});
		expect(sanitizeOutcomeFlags("onboarding_step_completed", input)).toEqual(
			{}
		);
	});

	it.each([
		{ campaign: "bio", medium: "profile", source: "github" },
		{ campaign: "bio", medium: "profile", source: "instagram" },
		{ campaign: "bio", medium: "profile", source: "x" },
		{ campaign: "launch", medium: "social", source: "x" },
	])("accepts complete allowlisted tuple %j", (tuple) => {
		expect(validatedCampaign(tuple)).toEqual(tuple);
	});

	it("rejects mixed tuples and raw private values", () => {
		expect(validatedCampaign({ ...FIRST, campaign: "launch" })).toBeNull();
		expect(
			validatedCampaign({ ...FIRST, source: "https://private.example/user" })
		).toBeNull();
	});

	it("strips unrelated flags, raw fields, and invalid campaigns independently", () => {
		const properties = buildBackendProperties({
			attribution: { first: FIRST, latest: { ...LATEST, campaign: "private" } },
			event: "expense_updated",
			existingUser: true,
			flags: {
				has_account: true,
				is_activation: true,
				path: "plan",
				step: "cycle",
				...{
					amount: 123.45,
					balance: 987.65,
					currency: "USD",
					name: "Private name",
					note: "Private note",
				},
			},
			source: "cli_agent",
		});
		expect(properties).toEqual({
			...base,
			first_utm_campaign: "bio",
			first_utm_medium: "profile",
			first_utm_source: "github",
		});
	});

	it("allows only expense outcome booleans on expense creation", () => {
		expect(
			buildBackendProperties({
				event: "expense_created",
				existingUser: true,
				flags: {
					account_status: "skipped",
					has_account: false,
					has_category: true,
					has_tags: false,
					is_activation: false,
					path: "free",
					step: "cycle",
				},
				source: "cli_agent",
			})
		).toEqual({
			...base,
			has_account: false,
			has_category: true,
			has_tags: false,
			is_activation: false,
		});
	});

	it.each(["expense_deleted", "account_created", "transfer_created"] as const)(
		"does not leak unrelated flags into %s",
		(event) => {
			expect(
				buildBackendProperties({
					event,
					existingUser: true,
					flags: {
						account_status: "completed",
						has_account: true,
						is_activation: true,
						path: "plan",
						step: "account",
					},
					source: "cli_agent",
				})
			).toEqual(base);
		}
	);

	it("restricts onboarding flags to their matching event", () => {
		const input = {
			existingUser: true,
			flags: {
				account_status: "skipped",
				is_activation: true,
				path: "plan",
				step: "categories",
			},
			source: "cli_agent",
		} as const;
		expect(
			buildBackendProperties({ ...input, event: "onboarding_step_completed" })
		).toEqual({ ...base, path: "plan", step: "categories" });
		expect(
			buildBackendProperties({ ...input, event: "onboarding_completed" })
		).toEqual({ ...base, account_status: "skipped", path: "plan" });
	});

	it.each([
		[0, "under_10_minutes"],
		[10 * 60_000 - 1, "under_10_minutes"],
		[10 * 60_000, "under_1_hour"],
		[60 * 60_000, "under_1_day"],
		[24 * 60 * 60_000, "under_1_week"],
		[7 * 24 * 60 * 60_000, "over_1_week"],
	] as const)(
		"reports %i ms to the first expense only as %s",
		(elapsed, range) => {
			expect(timeToFirstExpense(1000, 1000 + elapsed)).toBe(range);
		}
	);

	it("sends the time range only with a first expense and drops unknown values", () => {
		const flags = {
			is_activation: true,
			time_to_first_expense: "under_1_hour",
		};
		expect(sanitizeOutcomeFlags("expense_created", flags)).toEqual(flags);
		expect(
			sanitizeOutcomeFlags("expense_created", {
				...flags,
				is_activation: false,
			})
		).toEqual({ is_activation: false });
		expect(
			sanitizeOutcomeFlags("expense_created", {
				...flags,
				time_to_first_expense: "312 seconds",
			})
		).toEqual({ is_activation: true });
		expect(sanitizeOutcomeFlags("expense_updated", flags)).toEqual({});
	});

	it("sends only whether a new cycle followed another one", () => {
		expect(
			buildBackendProperties({
				event: "cycle_created",
				existingUser: true,
				flags: {
					has_account: true,
					is_repeat: true,
					time_to_first_expense: "under_1_hour",
				},
				source: "cli_agent",
			})
		).toEqual({ ...base, is_repeat: true });
	});

	it.each([
		{ enabled: "true", expected: true, token: " token " },
		{ enabled: "false", expected: false, token: "token" },
		{ enabled: "TRUE", expected: false, token: "token" },
		{ enabled: undefined, expected: false, token: "token" },
		{ enabled: "true", expected: false, token: " " },
		{ enabled: "true", expected: false, token: undefined },
	])(
		"fails closed unless explicitly enabled with a project token: %j",
		({ enabled, token, expected }) => {
			vi.stubEnv("POSTHOG_ENABLED", enabled);
			vi.stubEnv("POSTHOG_PROJECT_TOKEN", token);
			expect(backendAnalyticsEnabled()).toBe(expected);
		}
	);

	it("sets RFC UUID v4 version and variant bits at random boundaries", () => {
		const random = vi.spyOn(Math, "random").mockReturnValue(0);
		expect(createAnalyticsEventId()).toBe(
			"00000000-0000-4000-8000-000000000000"
		);
		random.mockReturnValue(1 - Number.EPSILON);
		expect(createAnalyticsEventId()).toBe(
			"ffffffff-ffff-4fff-bfff-ffffffffffff"
		);
	});
});
