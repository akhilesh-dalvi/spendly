// @vitest-environment jsdom
import { getFunctionName } from "convex/server";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AnalyticsSettings } from "../components/analytics-settings";

const state = vi.hoisted(() => ({
	deletionStatus: "none",
	enabled: false,
	error: vi.fn(),
	mutation: vi.fn(async (_args: unknown) => null),
	mutationFails: false,
	queryFails: false,
	refresh: undefined as (() => void) | undefined,
	reject: vi.fn(async () => undefined),
	stop: vi.fn(),
	subject: "alice",
	success: vi.fn(),
}));
vi.mock("@clerk/nextjs", () => ({
	useAuth: () => ({ userId: state.subject }),
}));
vi.mock("../components/analytics-consent-provider", () => ({
	useAnalyticsConsent: () => ({
		browserAllowed: false,
		enabled: state.enabled,
		stop: state.stop,
		userAllowed: false,
		userReady: true,
	}),
}));
vi.mock("./browser-consent", () => ({
	rejectBrowserMeasurement: state.reject,
	showBrowserPreferences: async () => undefined,
}));
vi.mock("sonner", () => ({
	toast: { error: state.error, success: state.success },
}));
const client = {
	watchQuery: () => ({
		localQueryResult: () => {
			if (state.queryFails) {
				throw new Error("Optional deployment unavailable");
			}
			return {
				completedAt: null,
				requestedAt: null,
				status: state.deletionStatus,
			};
		},
		onUpdate: (callback: () => void) => {
			state.refresh = callback;
			return () => {
				state.refresh = undefined;
			};
		},
	}),
};
vi.mock("convex/react", () => ({
	useConvex: () => client,
	useMutation:
		(reference: Parameters<typeof getFunctionName>[0]) =>
		async (args: unknown) => {
			const name = getFunctionName(reference);
			await state.mutation({ args, name });
			if (state.mutationFails) {
				throw new Error("Server unavailable");
			}
			return null;
		},
}));
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const render = async () => {
	await act(async () => root.render(createElement(AnalyticsSettings)));
};
function button(text: string): HTMLButtonElement {
	const found = [...document.querySelectorAll("button")].find(
		(element) => element.textContent === text
	);
	if (!found) {
		throw new Error(`Button missing: ${text}`);
	}
	return found;
}
async function click(text: string) {
	await act(async () => button(text).click());
}
beforeEach(() => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	state.subject = "alice";
	state.enabled = false;
	state.queryFails = false;
	state.mutationFails = false;
	state.deletionStatus = "none";
	vi.clearAllMocks();
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});
afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
	vi.unstubAllGlobals();
});
it("keeps withdrawal and confirmed analytics erasure available with capture disabled", async () => {
	await render();
	expect(button("Allow signed-in analytics").disabled).toBe(true);
	await click("Withdraw signed-in analytics");
	expect(state.stop).toHaveBeenCalled();
	expect(state.mutation).toHaveBeenCalledWith({
		args: { expectedSubject: "alice" },
		name: "consent:withdraw",
	});
	await click("Delete analytics data");
	expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
		"does not delete expenses"
	);
	expect(document.activeElement?.textContent).toBe("Cancel");
	await click("Confirm analytics deletion");
	expect(state.stop).toHaveBeenCalledTimes(2);
	expect(state.reject).toHaveBeenCalledTimes(2);
	expect(state.mutation).toHaveBeenCalledWith({
		args: { expectedSubject: "alice" },
		name: "analyticsDeletion:request",
	});
	expect(state.success).toHaveBeenLastCalledWith(
		"Analytics deletion requested. Check the status for completion."
	);
	expect(container.textContent).not.toContain("deletion is complete");
	state.deletionStatus = "pending";
	await act(async () => state.refresh?.());
	expect(container.textContent).toContain("deletion is pending");
	state.deletionStatus = "blocked";
	await act(async () => state.refresh?.());
	expect(container.textContent).toContain("blocked, not complete");
	state.deletionStatus = "complete";
	await act(async () => state.refresh?.());
	expect(container.textContent).toContain("deletion is complete");
});
it("isolates deletion query failures and reports request failure without claiming completion", async () => {
	state.queryFails = true;
	state.mutationFails = true;
	await render();
	expect(container.textContent).toContain("deletion status is unavailable");
	expect(button("Delete analytics data").disabled).toBe(false);
	await click("Delete analytics data");
	await click("Confirm analytics deletion");
	expect(state.stop).toHaveBeenCalled();
	expect(state.reject).toHaveBeenCalled();
	expect(state.error).toHaveBeenCalled();
	expect(state.success).not.toHaveBeenCalled();
});
it("does not present an old completed job as completion of a new erasure request", async () => {
	state.deletionStatus = "complete";
	await render();
	expect(container.textContent).toContain("deletion is complete");
	await click("Delete analytics data");
	await click("Confirm analytics deletion");
	expect(container.textContent).toContain("Loading analytics deletion status");
	expect(container.textContent).not.toContain("deletion is complete");
});

it("does not relabel an erasure confirmation after an account switch", async () => {
	await render();
	await click("Delete analytics data");
	state.subject = "bob";
	await render();
	expect(button("Confirm analytics deletion").disabled).toBe(true);
	await click("Confirm analytics deletion");
	expect(state.mutation).not.toHaveBeenCalled();
});
