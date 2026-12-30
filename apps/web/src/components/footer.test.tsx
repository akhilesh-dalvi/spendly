// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import FooterSection from "./footer";

const state = vi.hoisted(() => ({ analyticsEnabled: false }));
const showBrowserPreferences = vi.hoisted(() => vi.fn());
vi.mock("@spendly/env/web", () => ({
	env: {
		get NEXT_PUBLIC_POSTHOG_ENABLED() {
			return state.analyticsEnabled;
		},
	},
}));
vi.mock("@/lib/browser-consent", () => ({ showBrowserPreferences }));
vi.mock("@clerk/nextjs", () => ({
	SignedIn: () => null,
	SignedOut: ({ children }: { children: ReactNode }) => children,
}));

const preferences = () =>
	within(screen.getByRole("contentinfo")).queryByRole("button", {
		name: "Privacy preferences",
	});

describe("FooterSection", () => {
	beforeEach(() => {
		state.analyticsEnabled = false;
		showBrowserPreferences.mockClear();
	});

	it("opens the analytics choice from the footer", () => {
		state.analyticsEnabled = true;
		render(<FooterSection />);
		const button = preferences();
		expect(button).toBeVisible();
		if (button) {
			fireEvent.click(button);
		}
		expect(showBrowserPreferences).toHaveBeenCalledOnce();
	});

	it("leaves the choice out while analytics is off", () => {
		render(<FooterSection />);
		expect(preferences()).toBeNull();
	});
});
