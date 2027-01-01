import type { CaptureResult, PostHog, PostHogConfig } from "posthog-js";
import { type Attribution, validateCampaign } from "./browser-attribution";

export type BrowserEvent =
	| "landing_viewed"
	| "app_visited"
	| "comparison_viewed"
	| "expense_form_opened"
	| "onboarding_started";
const ENTRY_PAGES = [
	"about",
	"docs",
	"faqs",
	"features",
	"home",
	"pricing",
] as const;
/** The public page a visit started on. */
export type EntryPage = (typeof ENTRY_PAGES)[number];
type AnalyticsSdk = Pick<
	PostHog,
	| "identify"
	| "get_distinct_id"
	| "capture"
	| "reset"
	| "opt_in_capturing"
	| "opt_out_capturing"
	| "shutdown"
> & { init: (token: string, options: Partial<PostHogConfig>) => unknown };

interface Configuration {
	enabled: boolean;
	token?: string;
}

const SDK_CONSENT_PREFIX = "spendly_posthog_consent_";

const BROWSER_EVENTS = new Set<string>([
	"landing_viewed",
	"app_visited",
	"comparison_viewed",
	"expense_form_opened",
	"onboarding_started",
]);

/** Rebuild payloads, rather than maintaining a blacklist of private properties. */
export function scrubBrowserEvent(event: CaptureResult): CaptureResult | null {
	if (!BROWSER_EVENTS.has(event.event) && event.event !== "$identify") {
		return null;
	}
	const properties: Record<string, unknown> = {
		$geoip_disable: true,
		$ip: "0.0.0.0",
		distinct_id: event.properties.distinct_id,
		// Public ingestion identifier, not an authentication credential.
		token: event.properties.token,
	};
	if (event.event === "$identify") {
		if (typeof event.properties.$anon_distinct_id === "string") {
			properties.$anon_distinct_id = event.properties.$anon_distinct_id;
		}
	} else {
		properties.source = "web";
		properties.schema_version = 1;
		for (const prefix of ["first", "latest"] as const) {
			const campaign = validateCampaign({
				campaign: event.properties[`${prefix}_utm_campaign`],
				medium: event.properties[`${prefix}_utm_medium`],
				source: event.properties[`${prefix}_utm_source`],
			});
			if (campaign) {
				properties[`${prefix}_utm_source`] = campaign.source;
				properties[`${prefix}_utm_medium`] = campaign.medium;
				properties[`${prefix}_utm_campaign`] = campaign.campaign;
			}
		}
		const entryPage = ENTRY_PAGES.find(
			(page) => page === event.properties.entry_page
		);
		if (event.event === "landing_viewed" && entryPage) {
			properties.entry_page = entryPage;
		}
		if (typeof event.properties.$session_id === "string") {
			properties.$session_id = event.properties.$session_id;
		}
	}
	return {
		event: event.event,
		properties,
		timestamp: event.timestamp,
		uuid: event.uuid,
	};
}

function identityBootstrap(
	handoff?: string | null
): PostHogConfig["bootstrap"] | undefined {
	return handoff ? { distinctID: handoff, isIdentifiedID: false } : undefined;
}

function identifyMeasurement(
	client: AnalyticsSdk,
	identity: string | null,
	measurementIdentity: string | null
): void {
	if (identity && measurementIdentity) {
		client.identify(measurementIdentity);
	}
}

export function createPostHogAdapter(
	configuration: Configuration,
	permission: (identity: string | null) => boolean,
	loadSdk: () => Promise<AnalyticsSdk> = async () => {
		const { PostHog: PostHogSdk } = await import("posthog-js");
		return new PostHogSdk();
	}
) {
	let generation = 0;
	let requestedIdentity: string | null | undefined;
	let requestedMeasurementIdentity: string | null | undefined;
	let allowed = false;
	let ready = false;
	let initialization: Promise<void> | undefined;
	let sdk: AnalyticsSdk | undefined;
	let transport: AbortController | undefined;

	const canCapture = () => allowed && permission(requestedIdentity ?? null);

	function stop() {
		allowed = false;
		ready = false;
		generation += 1;
		requestedIdentity = undefined;
		requestedMeasurementIdentity = undefined;
		transport?.abort();
		transport = undefined;
		const previous = sdk;
		sdk = undefined;
		if (previous) {
			try {
				previous.opt_out_capturing();
				previous.reset();
				previous.opt_out_capturing();
				// The aborted fetch signal prevents shutdown/retry flushing from sending.
				previous.shutdown().catch(() => {
					// Teardown failures are non-fatal; transport is already aborted.
				});
			} catch {
				// Analytics cleanup must not interrupt the application.
			}
			try {
				// SDK consent persistence is separate from its memory-only event store.
				const consentKey = `${SDK_CONSENT_PREFIX}${configuration.token}`;
				localStorage.removeItem(consentKey);
				// The SDK also records when it opted out, for tabs with session recording.
				localStorage.removeItem(`${consentKey}_out_at`);
			} catch {
				/* Optional storage may be blocked. */
			}
		}
	}

	const filter = (currentGeneration: number) => (event: CaptureResult | null) =>
		event && canCapture() && generation === currentGeneration
			? scrubBrowserEvent(event)
			: null;

	const isStale = (currentGeneration: number) =>
		generation !== currentGeneration || !canCapture();

	async function initialize(
		granted: boolean,
		identity: string | null,
		anonymousHandoff?: string | null,
		measurementIdentity: string | null = identity
	): Promise<void> {
		const { token } = configuration;
		if (
			!(granted && permission(identity) && configuration.enabled && token) ||
			(identity !== null && !measurementIdentity)
		) {
			stop();
			return;
		}
		if (
			allowed &&
			requestedIdentity === identity &&
			requestedMeasurementIdentity === measurementIdentity
		) {
			await initialization;
			return;
		}
		stop();
		allowed = true;
		requestedIdentity = identity;
		requestedMeasurementIdentity = measurementIdentity;
		const currentGeneration = generation;
		try {
			const client = await loadSdk();
			if (isStale(currentGeneration)) {
				return;
			}
			transport = new AbortController();
			// The pinned SDK forwards this object to fetch; its public type is narrower.
			const fetchOptions: RequestInit = {
				cache: "no-store",
				credentials: "omit",
				keepalive: false,
				referrerPolicy: "no-referrer",
				signal: transport.signal,
			};
			const options: Partial<PostHogConfig> = {
				advanced_disable_feature_flags: true,
				advanced_disable_flags: true,
				api_host: "https://eu.i.posthog.com",
				api_transport: "fetch",
				autocapture: false,
				before_send: filter(currentGeneration),
				// Supported SDK bootstrap seeds the *anonymous* identity before identify.
				bootstrap: identityBootstrap(anonymousHandoff),
				capture_dead_clicks: false,
				capture_exceptions: false,
				capture_heatmaps: false,
				capture_pageleave: false,
				capture_pageview: false,
				capture_performance: false,
				cross_subdomain_cookie: false,
				disable_beacon: true,
				disable_conversations: true,
				disable_external_dependency_loading: true,
				disable_product_tours: true,
				disable_session_recording: true,
				disable_surveys: true,
				fetch_options: fetchOptions,
				get_current_url: () => window.location.origin,
				opt_out_capturing_by_default: true,
				opt_out_capturing_cookie_prefix: SDK_CONSENT_PREFIX,
				// Only our validated, expiring ownership bridge may survive a reload.
				// Never restore an SDK identity cached before withdrawal/account change.
				persistence: "memory",
				// Do not restore one account's identity in another account or anonymously.
				persistence_name: identity
					? `spendly_user_${measurementIdentity}`
					: "spendly_anonymous",
				person_profiles: "identified_only",
				request_batching: false,
				save_campaign_params: false,
				save_referrer: false,
				ui_host: "https://eu.posthog.com",
			};
			sdk = client;
			await new Promise<void>((resolve) => {
				client.init(token, {
					...options,
					loaded: () => resolve(),
				});
			});
			if (isStale(currentGeneration)) {
				return;
			}
			client.opt_in_capturing();
			identifyMeasurement(client, identity, measurementIdentity);
			ready = true;
		} catch {
			if (generation === currentGeneration) {
				stop();
			}
		}
	}

	function update(
		granted: boolean,
		identity: string | null,
		anonymousHandoff?: string | null,
		measurementIdentity?: string | null
	): Promise<void> {
		initialization = initialize(
			granted,
			identity,
			anonymousHandoff,
			measurementIdentity
		);
		return initialization;
	}

	function capture(
		event: BrowserEvent,
		attribution?: Attribution | null,
		entryPage?: EntryPage | null
	): boolean {
		if (!canCapture()) {
			stop();
			return false;
		}
		if (!(ready && sdk)) {
			return false;
		}
		try {
			const page = entryPage ? { entry_page: entryPage } : undefined;
			if (attribution && attribution.expiresAt > Date.now()) {
				sdk.capture(event, {
					...page,
					first_utm_campaign: attribution.first.campaign,
					first_utm_medium: attribution.first.medium,
					first_utm_source: attribution.first.source,
					latest_utm_campaign: attribution.latest.campaign,
					latest_utm_medium: attribution.latest.medium,
					latest_utm_source: attribution.latest.source,
				});
			} else {
				sdk.capture(event, ...(page ? [page] : []));
			}
			return true;
		} catch {
			// Never propagate telemetry failures to a financial operation.
			return false;
		}
	}

	return {
		anonymousIdentity: () =>
			ready && canCapture() && requestedIdentity === null
				? (sdk?.get_distinct_id() ?? null)
				: null,
		capture,
		isReady: () => ready && canCapture(),
		stop,
		update,
	};
}
