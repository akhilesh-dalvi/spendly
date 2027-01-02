import {
	type AnalyticsCampaign,
	parseAnalyticsCampaign,
} from "@spendly/backend/convex/domain/analyticsPolicy";

const KEY = "spendly_analytics_attribution_v1";
const BRIDGE = "spendly_analytics_identity_bridge_v1";
/** Kept by the tab alone: which account an unanswered visit is reserved for. */
const PENDING = "spendly_analytics_pending_owner_v1";
const SDK_ID =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[47][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UUID =
	/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export interface Attribution {
	consentGeneration: number | null;
	expiresAt: number;
	first: AnalyticsCampaign;
	latest: AnalyticsCampaign;
	observationId: string;
}
/** Campaigns are both null for a consented visit without an approved tuple. */
interface Stored extends Omit<Attribution, "first" | "latest"> {
	collectedAt: number;
	first: AnalyticsCampaign | null;
	latest: AnalyticsCampaign | null;
	subject: string | null;
}

/** An untagged visit is never attribution: do not capture or import it as such. */
function toAttribution(stored: Stored | null): Attribution | null {
	return stored?.first && stored.latest
		? { ...stored, first: stored.first, latest: stored.latest }
		: null;
}

/** Reconstruct approved tuples even when reading untrusted browser storage. */
export function validateCampaign(value: unknown): AnalyticsCampaign | null {
	if (typeof value !== "object" || value === null) {
		return null;
	}
	if (
		!(
			"source" in value &&
			typeof value.source === "string" &&
			"medium" in value &&
			typeof value.medium === "string" &&
			"campaign" in value &&
			typeof value.campaign === "string"
		)
	) {
		return null;
	}
	return parseAnalyticsCampaign(
		new URLSearchParams({
			utm_campaign: value.campaign,
			utm_medium: value.medium,
			utm_source: value.source,
		})
	);
}

/** Two approved tuples, or an explicitly untagged visit; anything else is corrupt. */
function readCampaigns(value: {
	first?: unknown;
	latest?: unknown;
}): Pick<Stored, "first" | "latest"> | null {
	if (value.first === null && value.latest === null) {
		return { first: null, latest: null };
	}
	const first = validateCampaign(value.first);
	const latest = validateCampaign(value.latest);
	return first && latest ? { first, latest } : null;
}

/** Six UTC calendar months, clamped to the target month's last day. */
export function attributionDeadline(now: number): number {
	const date = new Date(now);
	const day = date.getUTCDate();
	date.setUTCDate(1);
	date.setUTCMonth(date.getUTCMonth() + 6);
	const lastDay = new Date(
		Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)
	).getUTCDate();
	date.setUTCDate(Math.min(day, lastDay));
	return date.getTime();
}

function validGeneration(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Call transitions inside coordinateAttribution in the browser. */
export function createAttributionStore(
	storage: Storage,
	clock = Date.now,
	tabStorage: () => Storage | null = () => null
) {
	let memory: Stored | null = null;
	let pendingOwner: string | null = null;
	let pendingObservation: string | null = null;
	let lastEntry: unknown;
	let lastCampaign: string | null = null;
	let handoffSubject: string | null = null;
	let anonymousIdentity: string | null = null;
	let storageAvailable = true;

	const setPending = (owner: string | null, observation: string | null) => {
		pendingOwner = owner;
		pendingObservation = observation;
		try {
			if (owner && observation) {
				tabStorage()?.setItem(PENDING, JSON.stringify({ observation, owner }));
			} else {
				tabStorage()?.removeItem(PENDING);
			}
		} catch {
			/* Without tab storage, a reload discards the reservation. */
		}
	};
	const restorePending = () => {
		try {
			const value = JSON.parse(tabStorage()?.getItem(PENDING) ?? "null");
			if (
				typeof value?.owner === "string" &&
				typeof value.observation === "string" &&
				UUID.test(value.observation)
			) {
				pendingOwner = value.owner;
				pendingObservation = value.observation;
			}
		} catch {
			/* An unreadable reservation is no reservation. */
		}
	};
	const removeBridge = () => {
		anonymousIdentity = null;
		handoffSubject = null;
		try {
			storage.removeItem(BRIDGE);
		} catch {
			storageAvailable = false;
		}
	};
	const readShared = () => {
		// Once this store observes a storage failure, never revive shared tracking
		// state later. Local approved observations remain usable, imports do not.
		if (!storageAvailable) {
			return true;
		}
		try {
			const claimed = storage.getItem(`${KEY}_claimed`) === "true";
			const value = JSON.parse(storage.getItem(KEY) ?? "null");
			const campaigns = readCampaigns(value ?? {});
			const validDeadline =
				Number.isFinite(value?.collectedAt) &&
				value.collectedAt <= clock() &&
				value.expiresAt === attributionDeadline(value.collectedAt) &&
				value.expiresAt > clock();
			memory =
				campaigns &&
				validDeadline &&
				UUID.test(value.observationId) &&
				(value.subject === null || typeof value.subject === "string") &&
				(value.subject === null
					? value.consentGeneration === null
					: validGeneration(value.consentGeneration))
					? {
							collectedAt: value.collectedAt,
							consentGeneration: value.consentGeneration,
							expiresAt: value.expiresAt,
							first: campaigns.first,
							latest: campaigns.latest,
							observationId: value.observationId,
							subject: value.subject,
						}
					: null;
			// Only the tab that reserved this observation may still use it, and only
			// for the same account. Anywhere else it must be discarded.
			if (
				claimed &&
				memory?.subject === null &&
				memory.observationId !== pendingObservation
			) {
				memory = null;
			}
			if (!memory) {
				removeBridge();
			}
			return claimed;
		} catch {
			storageAvailable = false;
			memory = null;
			return true;
		}
	};
	const persist = () => {
		try {
			if (memory) {
				storage.setItem(KEY, JSON.stringify(memory));
			} else {
				storage.removeItem(KEY);
			}
		} catch {
			storageAvailable = false;
		}
	};
	const reserve = () => {
		try {
			storage.setItem(`${KEY}_claimed`, "true");
			return storage.getItem(`${KEY}_claimed`) === "true";
		} catch {
			storageAvailable = false;
			return false;
		}
	};
	const hasTrackingState = () => {
		if (memory || pendingOwner) {
			return true;
		}
		try {
			return storage.getItem(KEY) !== null || storage.getItem(BRIDGE) !== null;
		} catch {
			return false;
		}
	};
	const clear = () => {
		const shouldReserve = hasTrackingState();
		memory = null;
		setPending(null, null);
		removeBridge();
		if (shouldReserve) {
			reserve();
		}
		persist();
	};
	const readBridge = (observation: Stored) => {
		try {
			const value = JSON.parse(storage.getItem(BRIDGE) ?? "null");
			return value?.observationId === observation.observationId &&
				value.collectedAt === observation.collectedAt &&
				value.expiresAt === observation.expiresAt &&
				value.expiresAt === attributionDeadline(value.collectedAt) &&
				value.expiresAt > clock() &&
				typeof value.identity === "string" &&
				SDK_ID.test(value.identity)
				? (value.identity as string)
				: null;
		} catch {
			return null;
		}
	};
	const importAnonymous = (subject: string, generation: number) => {
		if (!memory) {
			return;
		}
		anonymousIdentity = readBridge(memory);
		handoffSubject = subject;
		memory = {
			...memory,
			consentGeneration: generation,
			observationId: crypto.randomUUID(),
			subject,
		};
		// Delete the durable bridge before any SDK identify; at most once.
		try {
			storage.removeItem(BRIDGE);
		} catch {
			anonymousIdentity = null;
		}
	};
	const importOrReserve = (
		subject: string,
		allowed: boolean | null,
		generation: number | null,
		observation: string
	) => {
		if (allowed === true && validGeneration(generation)) {
			setPending(null, null);
			importAnonymous(subject, generation);
		} else {
			setPending(subject, observation);
		}
	};
	const isOwnedBy = (
		observation: Stored,
		subject: string | null,
		generation: number | null,
		awaitingConsent: boolean
	) =>
		observation.subject === subject &&
		(awaitingConsent || observation.consentGeneration === generation);
	const reconcileOwner = (
		subject: string | null,
		allowed: boolean | null,
		generation: number | null,
		awaitingConsent: boolean
	): boolean => {
		const claimed = readShared();
		if (
			memory &&
			memory.subject !== null &&
			!isOwnedBy(memory, subject, generation, awaitingConsent)
		) {
			clear();
		}
		if (!subject) {
			return true;
		}
		if (memory?.subject !== null) {
			reserve();
			return true;
		}
		const ownPending =
			pendingOwner === subject && pendingObservation === memory.observationId;
		if (!storageAvailable) {
			clear();
			return false;
		}
		if (claimed && !ownPending) {
			clear();
			return true;
		}
		if (!reserve() || (pendingOwner !== null && pendingOwner !== subject)) {
			clear();
			return false;
		}
		importOrReserve(subject, allowed, generation, memory.observationId);
		return true;
	};
	const persistBridge = (identity: string, observation: Stored) => {
		try {
			storage.setItem(
				BRIDGE,
				JSON.stringify({
					collectedAt: observation.collectedAt,
					expiresAt: observation.expiresAt,
					identity,
					observationId: observation.observationId,
				})
			);
		} catch {
			storageAvailable = false;
		}
	};
	const recordCampaign = (
		subject: string | null,
		generation: number | null,
		campaign: AnalyticsCampaign
	) => {
		const originalAnonymous =
			memory?.subject === null ? readBridge(memory) : null;
		if (!handoffSubject) {
			removeBridge();
		}
		const collectedAt = memory?.collectedAt ?? clock();
		memory = {
			collectedAt,
			consentGeneration: subject ? generation : null,
			expiresAt: attributionDeadline(collectedAt),
			first: memory?.first ?? campaign,
			latest: campaign,
			observationId: crypto.randomUUID(),
			subject,
		};
		if (subject === null && originalAnonymous) {
			persistBridge(originalAnonymous, memory);
		}
	};
	/** Lets an untagged visit keep its own expiring, claim-once identity handoff. */
	const recordUntaggedVisit = () => {
		try {
			if (!storageAvailable || storage.getItem(`${KEY}_claimed`) === "true") {
				return;
			}
		} catch {
			storageAvailable = false;
			return;
		}
		const collectedAt = clock();
		memory = {
			collectedAt,
			consentGeneration: null,
			expiresAt: attributionDeadline(collectedAt),
			first: null,
			latest: null,
			observationId: crypto.randomUUID(),
			subject: null,
		};
	};
	const observeCampaign = (
		subject: string | null,
		generation: number | null,
		search: () => string,
		entry: unknown
	) => {
		const campaign = parseAnalyticsCampaign(new URLSearchParams(search()));
		const tuple = campaign ? JSON.stringify(campaign) : null;
		const newEntry =
			entry === undefined ? tuple !== lastCampaign : entry !== lastEntry;
		if (campaign && (newEntry || !memory)) {
			recordCampaign(subject, generation, campaign);
		} else if (!memory && subject === null) {
			recordUntaggedVisit();
		}
		lastEntry = entry;
		lastCampaign = tuple;
		persist();
		return toAttribution(memory);
	};
	restorePending();
	return {
		anonymousBootstrapIdentity(): string | null {
			if (!storageAvailable || memory?.subject !== null) {
				return null;
			}
			try {
				return storage.getItem(`${KEY}_claimed`) === "true"
					? null
					: readBridge(memory);
			} catch {
				return null;
			}
		},
		clear,
		observe(
			subject: string | null,
			allowed: boolean | null,
			search: () => string,
			generation: number | null = null,
			entry?: unknown,
			awaitingConsent = false
		): Attribution | null {
			if (allowed === false) {
				clear();
				return null;
			}
			// Unresolved authentication: do not read, parse, persist, or consume load.
			if (allowed === null && subject === null) {
				return null;
			}
			if (memory && memory.expiresAt <= clock()) {
				memory = null;
				setPending(null, null);
				removeBridge();
				persist();
			}
			if (
				!reconcileOwner(
					subject,
					allowed,
					generation,
					awaitingConsent && allowed === null
				)
			) {
				return null;
			}
			if (allowed === null) {
				persist();
				return null;
			}
			if (subject && !validGeneration(generation)) {
				clear();
				return null;
			}
			return observeCampaign(subject, generation, search, entry);
		},
		rememberAnonymousIdentity(identity: string | null) {
			if (
				!storageAvailable ||
				memory?.subject !== null ||
				!identity ||
				!SDK_ID.test(identity)
			) {
				return;
			}
			try {
				if (storage.getItem(`${KEY}_claimed`) === "true") {
					return;
				}
				persistBridge(readBridge(memory) ?? identity, memory);
			} catch {
				storageAvailable = false;
			}
		},
		takeIdentityHandoff(subject: string): string | null {
			if (
				!storageAvailable ||
				handoffSubject !== subject ||
				memory?.subject !== subject
			) {
				return null;
			}
			const identity = anonymousIdentity;
			removeBridge();
			if (!memory.first) {
				// Without a campaign, nothing else justifies a user-linked record.
				memory = null;
				persist();
			}
			return identity;
		},
	};
}

/** No check-then-write fallback: unsupported/blocked coordination cannot import. */
export async function coordinateAttribution<T>(
	operation: () => T | Promise<T>
): Promise<T | null> {
	try {
		if (!navigator.locks?.request) {
			return null;
		}
		return await navigator.locks.request(
			"spendly-analytics-ownership-v1",
			operation
		);
	} catch {
		return null;
	}
}
