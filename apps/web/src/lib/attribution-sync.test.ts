import { expect, it, vi } from "vitest";
import { syncAttribution } from "./attribution-sync";
import type { Attribution } from "./browser-attribution";

const attribution: Attribution = {
	consentGeneration: 1,
	expiresAt: Date.UTC(2030, 0, 1),
	first: { campaign: "bio", medium: "profile", source: "github" },
	latest: { campaign: "launch", medium: "social", source: "x" },
	observationId: "54c93042-6fc2-4a16-b0ce-aea04762fa5f",
};
it("checks permission before token lookup and after async identity/connection switches", async () => {
	const send = vi.fn();
	const token = vi.fn(async () => "token");
	await syncAttribution({
		attribution,
		consentGeneration: 1,
		permitted: () => false,
		send,
		subject: "alice",
		token,
	});
	expect(token).not.toHaveBeenCalled();
	let allowed = true;
	const switched = () => {
		allowed = false;
		return Promise.resolve("alice-token");
	};
	await syncAttribution({
		attribution,
		consentGeneration: 1,
		permitted: () => allowed,
		send,
		subject: "alice",
		token: switched,
	});
	expect(send).not.toHaveBeenCalled();
});
it("sends approved observations with expected subject and swallows synchronous failures without retry", async () => {
	const send = vi.fn(async () => null);
	expect(
		await syncAttribution({
			attribution,
			consentGeneration: 1,
			permitted: () => true,
			send,
			subject: "alice",
			token: async () => "token",
		})
	).toBe(true);
	expect(send).toHaveBeenCalledWith("token", {
		consentGeneration: 1,
		expectedSubject: "alice",
		first: attribution.first,
		latest: attribution.latest,
		observationId: attribution.observationId,
	});
	const failing = vi.fn(() => {
		throw new Error("offline");
	});
	expect(
		await syncAttribution({
			attribution,
			consentGeneration: 1,
			permitted: () => true,
			send: failing,
			subject: "alice",
			token: async () => "token",
		})
	).toBe(false);
	expect(failing).toHaveBeenCalledTimes(1);
});
