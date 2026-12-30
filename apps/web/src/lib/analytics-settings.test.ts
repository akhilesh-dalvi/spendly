// @vitest-environment jsdom
import { getFunctionName } from "convex/server";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AnalyticsSettings } from "../components/analytics-settings";

const state = vi.hoisted(() => ({
	allow: vi.fn(async () => undefined),
	browserAllowed: false,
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
	userAllowed: false,
	userFailed: false,
	userReady: true,
}));
vi.mock("@clerk/nextjs", () => ({
	useAuth: () => ({ userId: state.subject }),
}));
vi.mock("../components/analytics-consent-provider", () => ({
	useAnalyticsConsent: () => ({
		browserAllowed: state.browserAllowed,
		enabled: state.enabled,
		stop: state.stop,
		userAllowed: state.userAllowed,
		userFailed: state.userFailed,
		userReady: state.userReady,
	}),
}));
vi.mock("./browser-consent", () => ({
	allowBrowserMeasurement: state.allow,
	readBrowserMeasurement: () => state.browserAllowed,
	rejectBrowserMeasurement: state.reject,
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
				generation: 3,
				requestedAt: null,
				status: state.deletionStatus,
				subject: state.subject,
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
function sharing(): HTMLButtonElement {
	const found = container.querySelector<HTMLButtonElement>('[role="switch"]');
	if (!found) {
		throw new Error("Switch missing");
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
	state.browserAllowed = false;
	state.userAllowed = false;
	state.userFailed = false;
	state.userReady = true;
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
	expect(sharing().disabled).toBe(true);
	expect(container.textContent).toContain("Sharing isn’t available right now.");
	state.userAllowed = true;
	await render();
	await act(async () => sharing().click());
	expect(state.stop).toHaveBeenCalled();
	expect(state.mutation).toHaveBeenCalledWith({
		args: { expectedSubject: "alice" },
		name: "consent:withdraw",
	});
	await click("Delete analytics data");
	expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
		"Your expenses and your account stay."
	);
	expect(document.activeElement?.textContent).toBe("Cancel");
	await click("Delete data");
	expect(state.stop).toHaveBeenCalledTimes(2);
	expect(state.reject).toHaveBeenCalledTimes(2);
	expect(state.mutation).toHaveBeenCalledWith({
		args: { expectedSubject: "alice" },
		name: "analyticsDeletion:request",
	});
	expect(state.success).toHaveBeenLastCalledWith(
		"Deletion requested. Settings shows when it’s done."
	);
	expect(container.textContent).not.toContain("was deleted");
	state.enabled = true;
	state.userAllowed = false;
	state.deletionStatus = "pending";
	await act(async () => state.refresh?.());
	expect(container.textContent).toContain("Deleting your analytics data.");
	state.deletionStatus = "blocked";
	await act(async () => state.refresh?.());
	expect(container.textContent).toContain("isn’t deleted yet");
	state.deletionStatus = "complete";
	await act(async () => state.refresh?.());
	expect(container.textContent).toContain("was deleted");
});
it("isolates deletion query failures and reports request failure without claiming completion", async () => {
	state.queryFails = true;
	state.mutationFails = true;
	state.enabled = true;
	await render();
	expect(sharing().disabled).toBe(true);
	expect(container.textContent).toContain(
		"Sharing can’t be turned on right now."
	);
	expect(button("Delete analytics data").disabled).toBe(false);
	await click("Delete analytics data");
	await click("Delete data");
	expect(state.stop).toHaveBeenCalled();
	expect(state.reject).toHaveBeenCalled();
	expect(state.error).toHaveBeenCalled();
	expect(state.success).not.toHaveBeenCalled();
});
it("does not present an old completed job as completion of a new erasure request", async () => {
	state.enabled = true;
	state.deletionStatus = "complete";
	await render();
	expect(container.textContent).toContain("was deleted");
	await click("Delete analytics data");
	await click("Delete data");
	expect(sharing().disabled).toBe(true);
	expect(container.textContent).not.toContain("was deleted");
});

it("does not relabel an erasure confirmation after an account switch", async () => {
	await render();
	await click("Delete analytics data");
	state.subject = "bob";
	await render();
	expect(button("Delete data").disabled).toBe(true);
	await click("Delete data");
	expect(state.mutation).not.toHaveBeenCalled();
});

it("saves the account's choice before this browser's when turned on", async () => {
	state.enabled = true;
	await render();
	await act(async () => sharing().click());
	expect(state.mutation).toHaveBeenCalledWith({
		args: {
			decision: "granted",
			expectedGeneration: 3,
			expectedSubject: "alice",
			noticeVersion: "1",
		},
		name: "consent:record",
	});
	expect(state.allow).toHaveBeenCalledOnce();
	expect(state.mutation.mock.invocationCallOrder[0]).toBeLessThan(
		state.allow.mock.invocationCallOrder[0]
	);
});

it("leaves this browser off when the account's choice cannot be saved", async () => {
	state.enabled = true;
	state.mutationFails = true;
	await render();
	await act(async () => sharing().click());
	expect(state.allow).not.toHaveBeenCalled();
	expect(state.error).toHaveBeenCalledWith(
		"Sharing couldn’t be turned on. Try again."
	);
});

it("tells a choice that failed to load from one still loading, and still allows turning it off", async () => {
	state.userReady = false;
	await render();
	expect(container.textContent).toContain("Loading your choice…");
	state.userFailed = true;
	await render();
	expect(container.textContent).not.toContain("Loading");
	expect(container.textContent).toContain("Your choice couldn’t be loaded.");
	await click("Turn off");
	expect(state.reject).toHaveBeenCalledOnce();
	expect(state.mutation).toHaveBeenCalledWith({
		args: { expectedSubject: "alice" },
		name: "consent:withdraw",
	});
});

it("says when this browser's choice differs from the account's", async () => {
	state.enabled = true;
	state.userAllowed = true;
	await render();
	expect(sharing().getAttribute("aria-checked")).toBe("true");
	expect(container.textContent).toContain("This browser isn’t included.");
	state.browserAllowed = true;
	await render();
	expect(container.textContent).not.toContain("This browser");
	state.userAllowed = false;
	await render();
	expect(container.textContent).toContain(
		"Visits while signed out are still shared from this browser."
	);
});

it("includes this browser, or stops it, with one click", async () => {
	state.enabled = true;
	state.userAllowed = true;
	state.allow.mockImplementationOnce(() => {
		state.browserAllowed = true;
		return Promise.resolve(undefined);
	});
	await render();
	await click("Include it");
	expect(state.allow).toHaveBeenCalledOnce();
	expect(state.success).toHaveBeenLastCalledWith("This browser is included");
	state.userAllowed = false;
	state.reject.mockImplementationOnce(() => {
		state.browserAllowed = false;
		return Promise.resolve(undefined);
	});
	await render();
	await click("Stop");
	expect(state.reject).toHaveBeenCalledOnce();
	expect(state.success).toHaveBeenLastCalledWith(
		"Sharing stopped in this browser"
	);
	expect(state.mutation).not.toHaveBeenCalled();
});

it("says so when this browser cannot keep the choice", async () => {
	state.enabled = true;
	state.userAllowed = true;
	await render();
	await click("Include it");
	expect(state.success).not.toHaveBeenCalled();
	expect(state.error).toHaveBeenCalledWith(
		"This browser couldn’t be changed. Try again."
	);
});
