// biome-ignore-all lint/suspicious/noUnnecessaryConditions: Mutable refs and subscription callbacks change between effect and transport checks.
import { expect, it, vi } from "vitest";
import { observeAnalyticsDeletion } from "./analytics-deletion-subscription";

it("isolates watcher creation failures", () => {
	const update = vi.fn();
	const stop = observeAnalyticsDeletion(() => {
		throw new Error("Missing deployment");
	}, update);
	expect(update).toHaveBeenCalledWith({ state: "unavailable" });
	expect(stop).not.toThrow();
});

it("reports loading and query errors, then recovers without stale account callbacks", () => {
	const update = vi.fn();
	let callback: () => void = () => undefined;
	let failed = false;
	const stop = observeAnalyticsDeletion(
		() => ({
			localQueryResult: (): undefined => {
				if (failed) {
					throw new Error("Vendor status unavailable");
				}
			},
			onUpdate: (refresh) => {
				callback = refresh;
				return () => {
					throw new Error("Unsubscribe failed");
				};
			},
		}),
		update
	);
	expect(update).toHaveBeenLastCalledWith({ state: "loading" });
	failed = true;
	callback();
	expect(update).toHaveBeenLastCalledWith({ state: "unavailable" });
	failed = false;
	callback();
	expect(update).toHaveBeenLastCalledWith({ state: "loading" });
	stop();
	update.mockClear();
	callback();
	expect(update).not.toHaveBeenCalled();
});
