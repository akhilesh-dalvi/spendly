// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { syncAttribution } from "./attribution-sync";
import {
	attributionDeadline,
	coordinateAttribution,
	createAttributionStore,
} from "./browser-attribution";

const github = "?utm_source=github&utm_medium=profile&utm_campaign=bio";
const launch = "?utm_source=x&utm_medium=social&utm_campaign=launch";
const identity = "54c93042-6fc2-4a16-b0ce-aea04762fa5f";
const bridgeKey = "spendly_analytics_identity_bridge_v1";
beforeEach(() => {
	localStorage.clear();
});

it("binds signed storage to its original grant and cannot relabel it during import", async () => {
	const store = createAttributionStore(localStorage);
	const original = store.observe("alice", true, () => github, 1, {});
	expect(original?.consentGeneration).toBe(1);
	const reload = createAttributionStore(localStorage);
	expect(
		reload.observe(null, null, () => {
			throw new Error("auth pending must not parse");
		})
	).toBeNull();
	expect(reload.observe("alice", true, () => "", 3, {})).toBeNull();
	expect(reload.takeIdentityHandoff("alice")).toBeNull();
	const token = vi.fn(async () => "token");
	const send = vi.fn();
	if (!original) {
		throw new Error("Missing fixture");
	}
	expect(
		await syncAttribution({
			attribution: original,
			consentGeneration: 3,
			permitted: () => true,
			send,
			subject: "alice",
			token,
		})
	).toBe(false);
	expect(token).not.toHaveBeenCalled();
	expect(send).not.toHaveBeenCalled();
});

it("new real page entries renew even the same campaign, duplicates and untagged visits do not", () => {
	const firstStore = createAttributionStore(localStorage);
	const entry = {};
	const first = firstStore.observe(null, true, () => github, null, entry);
	expect(
		firstStore.observe(null, true, () => github, null, entry)?.observationId
	).toBe(first?.observationId);
	const reload = createAttributionStore(localStorage);
	const next = reload.observe(null, true, () => github, null, {});
	expect(next?.observationId).not.toBe(first?.observationId);
	const navigated = reload.observe(null, true, () => github, null, {});
	expect(navigated?.observationId).not.toBe(next?.observationId);
	expect(reload.observe(null, true, () => "", null, {})).toEqual(navigated);
});

it("unresolved auth preserves owned storage; same grant resolves it, another account or unknown generation clears it", () => {
	const original = createAttributionStore(localStorage).observe(
		"alice",
		true,
		() => github,
		1,
		{}
	);
	const reload = createAttributionStore(localStorage);
	expect(reload.observe(null, null, () => launch)).toBeNull();
	expect(reload.observe("alice", true, () => "", 1, {})).toEqual(original);
	expect(reload.observe("bob", true, () => "", 1, {})).toBeNull();
	createAttributionStore(localStorage).observe(
		"alice",
		true,
		() => github,
		1,
		{}
	);
	const pending = createAttributionStore(localStorage);
	pending.observe("alice", null, () => launch, null);
	expect(pending.observe("alice", true, () => "", 1, {})).toBeNull();
});

it("locked stale tabs cannot both import or merge one anonymous observation", async () => {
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
	try {
		const a = createAttributionStore(localStorage);
		const b = createAttributionStore(localStorage);
		a.observe(null, true, () => github);
		a.rememberAnonymousIdentity(identity);
		b.observe(null, true, () => "");
		const results = await Promise.all([
			coordinateAttribution(() => {
				const attribution = a.observe("alice", true, () => "", 1);
				return { attribution, handoff: a.takeIdentityHandoff("alice") };
			}),
			coordinateAttribution(() => {
				const attribution = b.observe("bob", true, () => "", 1);
				return { attribution, handoff: b.takeIdentityHandoff("bob") };
			}),
		]);
		expect(results[0]?.attribution?.first.source).toBe("github");
		expect(results[0]?.handoff).toBe(identity);
		expect(results[1]).toEqual({ attribution: null, handoff: null });
	} finally {
		vi.unstubAllGlobals();
	}
});

it("pending first ownership survives stale tabs/reload as a necessary tombstone, not a signed tracking ID", () => {
	const a = createAttributionStore(localStorage);
	const b = createAttributionStore(localStorage);
	a.observe(null, true, () => github);
	a.rememberAnonymousIdentity(identity);
	b.observe(null, true, () => "");
	a.observe("alice-private", null, () => launch);
	expect(JSON.stringify(localStorage)).not.toContain("alice-private");
	const reload = createAttributionStore(localStorage);
	expect(reload.observe("alice-private", true, () => "", 1)).toBeNull();
	expect(reload.takeIdentityHandoff("alice-private")).toBeNull();
	expect(b.observe("bob", true, () => "", 1)).toBeNull();
	expect(b.takeIdentityHandoff("bob")).toBeNull();
});

it("rejects corrupt identity bridges, arbitrary future expiry, withdrawal and blocked storage", () => {
	for (const boundary of [
		"corrupt",
		"future",
		"withdraw",
		"blocked",
	] as const) {
		localStorage.clear();
		const store = createAttributionStore(localStorage);
		store.observe(null, true, () => github);
		store.rememberAnonymousIdentity(identity);
		const bridge = JSON.parse(localStorage.getItem(bridgeKey) ?? "null");
		if (boundary === "corrupt") {
			localStorage.setItem(
				bridgeKey,
				JSON.stringify({ ...bridge, identity: "alice" })
			);
		}
		if (boundary === "future") {
			localStorage.setItem(
				bridgeKey,
				JSON.stringify({
					...bridge,
					expiresAt: attributionDeadline(Date.now()) + 1,
				})
			);
		}
		if (boundary === "withdraw") {
			store.clear();
		}
		const blocked =
			boundary === "blocked"
				? vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
						throw new Error("blocked");
					})
				: null;
		try {
			store.observe("alice", true, () => "", 1);
			expect(store.takeIdentityHandoff("alice")).toBeNull();
		} finally {
			blocked?.mockRestore();
		}
	}
});

it("writes no preconsent tracking state and cannot revive state after a storage failure recovers", () => {
	const denied = createAttributionStore(localStorage);
	denied.observe(null, false, () => github);
	expect(localStorage.length).toBe(0);
	const first = createAttributionStore(localStorage);
	first.observe(null, true, () => github);
	first.rememberAnonymousIdentity(identity);
	const reload = createAttributionStore(localStorage);
	const blocked = vi
		.spyOn(Storage.prototype, "getItem")
		.mockImplementation(() => {
			throw new Error("blocked");
		});
	try {
		reload.observe(null, true, () => "");
	} finally {
		blocked.mockRestore();
	}
	expect(reload.observe("bob", true, () => "", 1)).toBeNull();
	expect(reload.takeIdentityHandoff("bob")).toBeNull();
});

it("discards legacy signed records without their original generation and removes expired bridges", () => {
	createAttributionStore(localStorage).observe("alice", true, () => github, 1);
	const key = "spendly_analytics_attribution_v1";
	const legacy = JSON.parse(localStorage.getItem(key) ?? "null");
	legacy.consentGeneration = undefined;
	localStorage.setItem(key, JSON.stringify(legacy));
	expect(
		createAttributionStore(localStorage).observe("alice", null, () => "")
	).toBeNull();
	expect(
		createAttributionStore(localStorage).observe("alice", true, () => "", 1)
	).toBeNull();
	localStorage.clear();
	const now = Date.UTC(2025, 0, 1);
	const store = createAttributionStore(localStorage, () => now);
	const observation = store.observe(null, true, () => github);
	store.rememberAnonymousIdentity(identity);
	const expired = createAttributionStore(
		localStorage,
		() => observation?.expiresAt ?? now
	);
	expect(expired.observe("alice", true, () => "", 1)).toBeNull();
	expect(localStorage.getItem(bridgeKey)).toBeNull();
	expect(expired.takeIdentityHandoff("alice")).toBeNull();
});

it("cannot coordinate imports without Web Locks", async () => {
	const browserNavigator = Object.create(navigator);
	browserNavigator.locks = undefined;
	vi.stubGlobal("navigator", browserNavigator);
	try {
		const operation = vi.fn(async () => "unsafe");
		expect(await coordinateAttribution(operation)).toBeNull();
		expect(operation).not.toHaveBeenCalled();
	} finally {
		vi.unstubAllGlobals();
	}
});
