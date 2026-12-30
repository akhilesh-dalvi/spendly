// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { AnalyticsQuestion } from "./analytics-question";

const state = vi.hoisted(() => ({
	choose: vi.fn(async (_allow: boolean) => undefined),
	listeners: new Set<() => void>(),
	rejected: false,
	undecided: true,
}));
vi.mock("@/components/analytics-consent-provider", () => ({
	useAnalyticsConsent: () => ({ undecided: state.undecided }),
}));
vi.mock("@/lib/browser-consent", () => ({
	hasRejectedBrowserMeasurement: () => state.rejected,
	subscribeBrowserMeasurement: (listener: () => void) => {
		state.listeners.add(listener);
		return () => state.listeners.delete(listener);
	},
}));
vi.mock("@/lib/use-analytics-choice", () => ({
	useAnalyticsChoice: () => state.choose,
}));

const question = () =>
	screen.queryByRole("region", { name: "Help make Spendly better?" });

beforeEach(() => {
	state.rejected = false;
	state.undecided = true;
	state.choose.mockReset();
	state.choose.mockResolvedValue(undefined);
});

it.each([
	["Share usage", true, "Thanks, sharing is on."],
	["No thanks", false, "Okay, sharing is off."],
])(
	"saves %s and confirms it after the choice is known",
	async (name, allow, message) => {
		const { rerender } = render(<AnalyticsQuestion />);
		expect(state.choose).not.toHaveBeenCalled();
		await userEvent.click(screen.getByRole("button", { name }));
		expect(state.choose).toHaveBeenCalledExactlyOnceWith(allow);
		state.undecided = false;
		state.rejected = !allow;
		rerender(<AnalyticsQuestion />);
		expect(screen.getByText(message)).toBeVisible();
		expect(screen.queryByRole("button")).not.toBeInTheDocument();
	}
);

it("lets people try again when the choice cannot be saved", async () => {
	state.choose.mockRejectedValueOnce(new Error("offline"));
	render(<AnalyticsQuestion />);
	await userEvent.click(screen.getByRole("button", { name: "Share usage" }));
	expect(
		screen.getByText("Your choice couldn’t be saved. Try again.")
	).toBeVisible();
	await userEvent.click(screen.getByRole("button", { name: "Share usage" }));
	expect(screen.getByText("Thanks, sharing is on.")).toBeVisible();
});

it("does not ask people who answered, or who said no in the banner", () => {
	state.undecided = false;
	const { rerender } = render(<AnalyticsQuestion />);
	expect(question()).not.toBeInTheDocument();
	state.undecided = true;
	state.rejected = true;
	rerender(<AnalyticsQuestion />);
	expect(question()).not.toBeInTheDocument();
	state.rejected = false;
	rerender(<AnalyticsQuestion />);
	expect(question()).toBeVisible();
});

it("goes away as soon as someone says no in the banner", () => {
	render(<AnalyticsQuestion />);
	expect(question()).toBeVisible();
	act(() => {
		state.rejected = true;
		for (const listener of state.listeners) {
			listener();
		}
	});
	expect(question()).not.toBeInTheDocument();
});
