import { describe, expect, it, vi } from "vitest";
import { observeUserConsent } from "./consent-subscription";

describe("consent query failure isolation", () => {
	it("fails closed when creating or reading a backend subscription fails", () => {
		const update = vi.fn();
		expect(() =>
			observeUserConsent(() => {
				throw new Error("Not deployed");
			}, update)
		).not.toThrow();
		expect(update).toHaveBeenLastCalledWith(undefined, true);
		const stop = observeUserConsent(
			() => ({
				localQueryResult: () => {
					throw new Error("Backend failed");
				},
				onUpdate: () => () => {
					/* No subscription to clean up. */
				},
			}),
			update
		);
		expect(update).toHaveBeenLastCalledWith(undefined, true);
		stop();
	});

	it("recovers from errors and ignores updates after cleanup", () => {
		const update = vi.fn();
		const unsubscribe = vi.fn();
		let onUpdate: (() => void) | undefined;
		const state = { allowed: true, generation: 1, subject: "alice" };
		const read = vi.fn().mockReturnValue(state);
		const stop = observeUserConsent(
			() => ({
				localQueryResult: read,
				onUpdate: (callback) => {
					onUpdate = callback;
					return unsubscribe;
				},
			}),
			update
		);
		expect(update).toHaveBeenLastCalledWith(state, false);
		read.mockImplementationOnce(() => {
			throw new Error("Unavailable");
		});
		onUpdate?.();
		expect(update).toHaveBeenLastCalledWith(undefined, true);
		onUpdate?.();
		expect(update).toHaveBeenLastCalledWith(state, false);
		stop();
		update.mockClear();
		onUpdate?.();
		expect(update).not.toHaveBeenCalled();
		expect(unsubscribe).toHaveBeenCalledOnce();
	});
});
