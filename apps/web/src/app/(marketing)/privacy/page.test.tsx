// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PrivacyPage from "./page";

const TURNED_OFF = /currently turned off/;
const PREFERENCES_BUTTON = /Privacy preferences at the bottom of this page/;

const state = vi.hoisted(() => ({ analyticsEnabled: false }));
vi.mock("@spendly/env/web", () => ({
	env: {
		get NEXT_PUBLIC_POSTHOG_ENABLED() {
			return state.analyticsEnabled;
		},
		NEXT_PUBLIC_SITE_URL: "https://spendly.example.com",
	},
}));
vi.mock("@clerk/nextjs", () => ({
	SignedIn: () => null,
	SignedOut: ({ children }: { children: ReactNode }) => children,
}));

describe("privacy page", () => {
	beforeEach(() => {
		state.analyticsEnabled = false;
	});

	it("starts with a short answer", () => {
		render(<PrivacyPage />);
		expect(screen.getAllByRole("list")[0]).toHaveTextContent(
			"We don't sell your data, show ads or use your data to train AI models."
		);
	});

	it.each([
		["Convex", "https://www.convex.dev/legal/privacy"],
		["Clerk", "https://clerk.com/legal/privacy"],
		["Vercel", "https://vercel.com/legal/privacy-notice"],
		["Sentry", "https://sentry.io/privacy/"],
		["PostHog", "https://posthog.com/privacy"],
	])("links %s to its privacy policy", (service, href) => {
		render(<PrivacyPage />);
		expect(
			screen.getByRole("link", { name: (name) => name.startsWith(service) })
		).toHaveAttribute("href", href);
	});

	it("opens every link that leaves the page in a new tab", () => {
		render(<PrivacyPage />);
		const leavingLinks = within(screen.getByRole("article"))
			.getAllByRole("link")
			.filter((link) => !link.getAttribute("href")?.startsWith("mailto:"));
		expect(leavingLinks).toHaveLength(11);
		for (const link of leavingLinks) {
			expect(link).toHaveAttribute("target", "_blank");
			expect(link).toHaveAttribute("rel", "noopener noreferrer");
			expect(link).toHaveTextContent("(opens in a new tab)");
		}
	});

	it.each([
		"We keep what you add until you delete it or your account.",
		"email us for a copy of your data, or to have it corrected or deleted.",
		"These services may store data outside your country.",
		"We share data with anyone else only if the law requires it.",
		"We keep your message so we can reply.",
		"If we change this page, we'll update this date.",
		"then Delete analytics data.",
		"then Manage profile then Security then Delete account.",
	])("says: %s", (statement) => {
		render(<PrivacyPage />);
		expect(screen.getByRole("article")).toHaveTextContent(statement);
	});

	it("says analytics is off and hides the missing button while it is off", () => {
		render(<PrivacyPage />);
		expect(screen.getByText(TURNED_OFF)).toBeVisible();
		expect(screen.queryByText(PREFERENCES_BUTTON)).not.toBeInTheDocument();
	});

	it("points to Privacy preferences once analytics is on", () => {
		state.analyticsEnabled = true;
		render(<PrivacyPage />);
		expect(screen.queryByText(TURNED_OFF)).not.toBeInTheDocument();
		expect(screen.getByText(PREFERENCES_BUTTON)).toBeVisible();
	});
});
