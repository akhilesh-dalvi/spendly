// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import {
	createAttributionStore,
	validateCampaign,
} from "./browser-attribution";

const github = "?utm_source=github&utm_medium=profile&utm_campaign=bio";
const launch = "?utm_source=x&utm_medium=social&utm_campaign=launch";
beforeEach(() => {
	localStorage.clear();
	sessionStorage.clear();
});
const openInTab = () =>
	createAttributionStore(localStorage, Date.now, () => sessionStorage);

it("validates complete tuples and rejects arbitrary or duplicate parameters", () => {
	const store = createAttributionStore(localStorage);
	expect(
		validateCampaign({ campaign: "launch", medium: "social", source: "github" })
	).toBeNull();
	expect(store.observe(null, true, () => `${github}&utm_source=x`)).toBeNull();
	expect(
		store.observe(null, true, () => "?utm_source=private&note=secret")
	).toBeNull();
	expect(JSON.stringify(localStorage)).not.toContain("secret");
});
it("does not read campaigns before consent or backfill them later", () => {
	const search = vi.fn(() => github);
	const store = createAttributionStore(localStorage);
	expect(store.observe(null, false, search)).toBeNull();
	expect(search).not.toHaveBeenCalled();
	expect(store.observe(null, true, () => "")).toBeNull();
});
it("persists first/latest and preserves latest and observation UUID on untagged visits and reload", () => {
	const store = createAttributionStore(localStorage);
	const first = store.observe(null, true, () => github);
	const next = store.observe(null, true, () => launch);
	expect(next?.first.source).toBe("github");
	expect(next?.latest.campaign).toBe("launch");
	expect(next?.observationId).not.toBe(first?.observationId);
	expect(store.observe(null, true, () => "")).toEqual(next);
	expect(
		createAttributionStore(localStorage).observe(null, true, () => "")
	).toEqual(next);
});
it("waits for signed-in consent without discarding a consenting anonymous observation", () => {
	const store = createAttributionStore(localStorage);
	store.observe(null, true, () => github);
	const search = vi.fn(() => launch);
	expect(store.observe("alice", null, search)).toBeNull();
	expect(search).not.toHaveBeenCalled();
	expect(store.observe("alice", true, () => "", 1)?.first.source).toBe(
		"github"
	);
});
it("does not import into a second account after the first account's consent was pending", () => {
	const store = createAttributionStore(localStorage);
	store.observe(null, true, () => github);
	store.observe("alice", null, () => "");
	expect(store.observe("bob", true, () => "", 1)).toBeNull();
});
it("imports anonymous attribution only into the first consenting account", () => {
	const store = createAttributionStore(localStorage);
	store.observe(null, true, () => github);
	expect(store.observe("alice", true, () => "", 1)?.first.source).toBe(
		"github"
	);
	expect(store.observe("bob", true, () => "", 1)).toBeNull();
	store.observe(null, true, () => launch);
	expect(store.observe("carol", true, () => "", 1)).toBeNull();
});
it("clears on withdrawal, denial, and account changes including across reload", () => {
	const store = createAttributionStore(localStorage);
	store.observe(null, true, () => github);
	expect(store.observe("alice", false, () => github)).toBeNull();
	expect(store.observe("alice", true, () => "", 1)).toBeNull();
	store.observe("alice", true, () => github, 1);
	expect(
		createAttributionStore(localStorage).observe("bob", true, () => "", 1)
	).toBeNull();
	store.clear();
	expect(store.observe("alice", true, () => "", 1)).toBeNull();
});
it("tolerates corrupt and blocked scoped storage without touching unrelated keys", () => {
	localStorage.setItem("necessary", "keep");
	localStorage.setItem("spendly_analytics_attribution_v1", "corrupt");
	const store = createAttributionStore(localStorage);
	const blocked = vi
		.spyOn(Storage.prototype, "setItem")
		.mockImplementation(() => {
			throw new Error("blocked");
		});
	try {
		expect(store.observe("alice", true, () => github, 1)?.first.source).toBe(
			"github"
		);
	} finally {
		blocked.mockRestore();
	}
	store.clear();
	expect(localStorage.getItem("necessary")).toBe("keep");
});

const anonymousId = "54c93042-6fc2-4a16-b0ce-aea04762fa5f";
function signUpUndecided(): void {
	const store = openInTab();
	store.observe(null, true, () => github);
	store.rememberAnonymousIdentity(anonymousId);
	store.observe("alice", null, () => "");
}
it("keeps an undecided account's visit across a refresh of the same tab", () => {
	signUpUndecided();
	expect(openInTab().observe("alice", null, () => "")).toBeNull();
	const store = openInTab();
	expect(store.observe("alice", true, () => "", 1)?.first.source).toBe(
		"github"
	);
	expect(store.takeIdentityHandoff("alice")).toBe(anonymousId);
	expect(sessionStorage).toHaveLength(0);
});
it("never gives a refreshed tab's reserved visit to another account or tab", () => {
	signUpUndecided();
	const bob = openInTab();
	expect(bob.observe("bob", true, () => "", 1)).toBeNull();
	expect(bob.takeIdentityHandoff("bob")).toBeNull();
	expect(sessionStorage).toHaveLength(0);
	expect(openInTab().observe("alice", true, () => "", 1)).toBeNull();

	localStorage.clear();
	signUpUndecided();
	sessionStorage.clear();
	expect(openInTab().observe("alice", true, () => "", 1)).toBeNull();
});
it("forgets the reservation on refusal and never stores it beyond the tab", () => {
	signUpUndecided();
	expect(JSON.stringify(localStorage)).not.toContain("alice");
	expect(sessionStorage).toHaveLength(1);
	openInTab().observe("alice", false, () => "");
	expect(sessionStorage).toHaveLength(0);
	expect(openInTab().observe("alice", true, () => "", 1)).toBeNull();
});
it("discards the visit on refresh when tab storage is corrupt or blocked", () => {
	signUpUndecided();
	sessionStorage.setItem("spendly_analytics_pending_owner_v1", "{");
	expect(openInTab().observe("alice", true, () => "", 1)).toBeNull();

	localStorage.clear();
	const blocked = () =>
		createAttributionStore(localStorage, Date.now, () => {
			throw new Error("blocked");
		});
	blocked().observe(null, true, () => github);
	const store = blocked();
	store.observe("alice", null, () => "");
	expect(store.observe("alice", true, () => "", 1)?.first.source).toBe(
		"github"
	);
});
