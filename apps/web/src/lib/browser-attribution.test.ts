// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import {
	createAttributionStore,
	validateCampaign,
} from "./browser-attribution";

const github = "?utm_source=github&utm_medium=profile&utm_campaign=bio";
const launch = "?utm_source=x&utm_medium=social&utm_campaign=launch";
beforeEach(() => localStorage.clear());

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
