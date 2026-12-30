// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SettingsPage from "./page";

const mocks = vi.hoisted(() => ({
	error: vi.fn(),
	query: vi.fn(),
	setTheme: vi.fn(),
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
	useTheme: () => ({ setTheme: mocks.setTheme, theme: "system" }),
}));
vi.mock("@/components/analytics-settings", () => ({
	AnalyticsSettings: () => null,
}));
vi.mock("sonner", () => ({
	toast: { error: mocks.error, success: mocks.success },
}));

const EUR_OPTION = "Euro EUR";

beforeEach(() => {
	vi.resetAllMocks();
	mocks.query.mockReturnValue({ currency: "GBP" });
	mocks.update.mockResolvedValue(undefined);
});

it("shows the page title while the settings load", () => {
	mocks.query.mockReturnValue(undefined);
	render(<SettingsPage />);
	expect(screen.getByRole("heading", { name: "Settings" })).toBeVisible();
	expect(screen.getByTestId("settings-loading")).toBeVisible();
	expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
});

it("changes the theme, and keeps it when the current one is chosen again", async () => {
	const user = userEvent.setup();
	render(<SettingsPage />);
	const themes = screen.getByRole("radiogroup", { name: "Theme" });
	expect(within(themes).getByRole("radio", { name: "System" })).toBeChecked();
	await user.click(within(themes).getByRole("radio", { name: "System" }));
	expect(mocks.setTheme).not.toHaveBeenCalled();
	await user.click(within(themes).getByRole("radio", { name: "Dark" }));
	expect(mocks.setTheme).toHaveBeenCalledExactlyOnceWith("dark");
});

describe("preferred currency confirmation", () => {
	it("finds a currency by its name or code", async () => {
		const user = userEvent.setup();
		render(<SettingsPage />);
		await user.click(screen.getByRole("combobox", { name: "Currency" }));
		const search = screen.getByPlaceholderText("Search currencies...");
		await user.type(search, "krw");
		expect(
			screen.getAllByRole("option").map(({ textContent }) => textContent)
		).toEqual(["₩South Korean Won KRW"]);
		await user.clear(search);
		await user.type(search, "nothing");
		expect(screen.getByText("No currencies found.")).toBeVisible();
		await user.clear(search);
		await user.type(search, "singapore{Enter}");
		expect(
			screen.getByRole("alertdialog", { name: "Show amounts in SGD?" })
		).toBeVisible();
		expect(mocks.update).not.toHaveBeenCalled();
	});

	it("says that yen amounts lose their decimals", async () => {
		const user = userEvent.setup();
		render(<SettingsPage />);
		await user.click(screen.getByRole("combobox", { name: "Currency" }));
		await user.click(screen.getByRole("option", { name: "Japanese Yen JPY" }));
		expect(screen.getByRole("alertdialog")).toHaveAccessibleDescription(
			"Only the symbol changes: £100 becomes ¥100. Amounts show without decimals."
		);
	});

	it("does not save a selection until confirmed and lets the user cancel", async () => {
		const user = userEvent.setup();
		render(<SettingsPage />);
		const selector = screen.getByRole("combobox", { name: "Currency" });
		await user.click(selector);
		await user.click(screen.getByRole("option", { name: EUR_OPTION }));

		const dialog = screen.getByRole("alertdialog", {
			name: "Show amounts in EUR?",
		});
		expect(dialog).toHaveAccessibleDescription(
			"Only the symbol changes: £100 becomes €100."
		);
		expect(mocks.update).not.toHaveBeenCalled();
		await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

		expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
		expect(selector).toHaveTextContent("£British Pound");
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
