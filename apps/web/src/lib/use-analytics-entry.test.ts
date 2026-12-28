// biome-ignore-all lint/performance/noAwaitInLoops: Each render/effect transition must settle before the next assertion.
// @vitest-environment jsdom
import { act, createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { claimSessionEvent, clearAnalyticsSessions } from "./analytics-session";
import { useAnalyticsEntry } from "./use-analytics-entry";

function Entry({
	capture,
	editing = false,
}: {
	capture?: () => void;
	editing?: boolean;
}) {
	useAnalyticsEntry(capture, !editing);
	return null;
}
it("does not replay preconsent creation entries on rerender, and never captures editing", async () => {
	const root = createRoot(document.createElement("div"));
	const capture = vi.fn();
	await act(async () => root.render(createElement(Entry)));
	await act(async () => root.render(createElement(Entry, { capture })));
	expect(capture).not.toHaveBeenCalled();
	await act(async () => root.unmount());
	const editRoot = createRoot(document.createElement("div"));
	await act(async () =>
		editRoot.render(createElement(Entry, { capture, editing: true }))
	);
	expect(capture).not.toHaveBeenCalled();
	await act(async () => editRoot.unmount());
});
it("suppresses StrictMode duplicate effects but counts distinct actual mounts", async () => {
	clearAnalyticsSessions();
	const capture = vi.fn();
	const entry = () => {
		if (claimSessionEvent("alice", "expense_form_opened")) {
			capture();
		}
	};
	for (let count = 0; count < 2; count += 1) {
		const root = createRoot(document.createElement("div"));
		await act(async () =>
			root.render(
				createElement(
					StrictMode,
					null,
					createElement(Entry, { capture: entry })
				)
			)
		);
		await act(async () => root.unmount());
	}
	expect(capture).toHaveBeenCalledTimes(2);
});
