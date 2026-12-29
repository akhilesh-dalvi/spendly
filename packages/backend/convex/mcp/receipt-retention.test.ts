import { afterEach, expect, it, vi } from "vitest";
import { retainReceipt } from "./receiptRetention";

afterEach(() => vi.useRealTimers());

it("checks expiry against the action clock, not the time a successful receipt query was cached", () => {
	const expiresAt = Date.UTC(2026, 7, 1);
	const receipt = { expiresAt, state: "committed" };
	vi.useFakeTimers();
	vi.setSystemTime(expiresAt - 1);
	expect(retainReceipt(receipt)).toBe(receipt);
	vi.setSystemTime(expiresAt);
	expect(() => retainReceipt(receipt)).toThrow("RESOURCE_NOT_FOUND");
});
