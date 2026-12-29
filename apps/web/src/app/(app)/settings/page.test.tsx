// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SettingsPage from "./page";

const mocks = vi.hoisted(() => ({
	error: vi.fn(),
	query: vi.fn(),
	success: vi.fn(),
	update: vi.fn(),
}));

vi.mock("@clerk/nextjs", () => ({
	useClerk: () => ({ openUserProfile: vi.fn() }),
	useUser: () => ({}),
}));
vi.mock("convex/react", () => ({
	useMutation: () => mocks.update,
	useQuery: () => mocks.query(),
}));
vi.mock("next-themes", () => ({
	useTheme: () => ({ setTheme: vi.fn(), theme: "system" }),
}));
vi.mock("@/components/analytics-settings", () => ({
	AnalyticsSettings: () => null,
}));
vi.mock("sonner", () => ({
	toast: { error: mocks.error, success: mocks.success },
}));

const EUR_OPTION = "Euro (EUR)";

beforeEach(() => {
	vi.resetAllMocks();
	mocks.query.mockReturnValue({ currency: "GBP" });
	mocks.update.mockResolvedValue(undefined);
});

describe("preferred currency confirmation", () => {
	it("does not save a selection until confirmed and lets the user cancel", async () => {
		const user = userEvent.setup();
		render(<SettingsPage />);
		const selector = screen.getByRole("combobox", { name: "Currency" });
		await user.click(selector);
		await user.click(screen.getByRole("option", { name: EUR_OPTION }));

		const dialog = screen.getByRole("alertdialog", {
			name: "Change preferred currency to EUR?",
		});
		expect(dialog).toHaveAccessibleDescription(
			"Spending, budgets, and all account balances will show EUR. No amounts are converted. Display example: 100 GBP may appear as 100 EUR."
		);
		expect(mocks.update).not.toHaveBeenCalled();
		await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

		expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
		expect(selector).toHaveTextContent("British Pound (GBP)");
		expect(selector).toHaveFocus();
		expect(mocks.update).not.toHaveBeenCalled();
	});

	it("saves the confirmed currency and keeps the dialog open for retry on failure", async () => {
		mocks.update.mockRejectedValueOnce(new Error("Unavailable"));
		const user = userEvent.setup();
		render(<SettingsPage />);
		await user.click(screen.getByRole("combobox", { name: "Currency" }));
		await user.click(screen.getByRole("option", { name: EUR_OPTION }));
		const confirm = screen.getByRole("button", { name: "Change currency" });
		await user.click(confirm);
		expect(mocks.update).toHaveBeenCalledExactlyOnceWith({ currency: "EUR" });
		expect(mocks.error).toHaveBeenCalledWith("Failed to update currency");
		expect(screen.getByRole("alertdialog")).toBeVisible();

		await user.click(confirm);
		expect(mocks.update).toHaveBeenCalledTimes(2);
		expect(mocks.success).toHaveBeenCalledWith("Currency updated to EUR");
		expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
	});
});
