// @vitest-environment jsdom

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NewAccountModal from "../../@modal/(.)accounts/new/page";
import NewAccountPage from "./page";

const mocks = vi.hoisted(() => ({
	back: vi.fn(),
	create: vi.fn(),
	error: vi.fn(),
	push: vi.fn(),
	query: vi.fn(),
	report: vi.fn(),
	success: vi.fn(),
}));
vi.mock("convex/react", () => ({
	useMutation: () => mocks.create,
	useQuery: (...args: unknown[]) => mocks.query(...args),
}));
vi.mock("next/navigation", () => ({
	useRouter: () => ({ back: mocks.back, push: mocks.push }),
}));
vi.mock("sonner", () => ({
	toast: { error: mocks.error, success: mocks.success },
}));
vi.mock("@/lib/report-error", () => ({ reportError: mocks.report }));

const types = [
	{ _id: "type-cash", balanceNature: "asset", isArchived: false, name: "Cash" },
];
const TODAY = "2026-09-02";
beforeEach(() => {
	vi.setSystemTime(new Date(2026, 8, 2, 23, 55));
	vi.clearAllMocks();
	mocks.query.mockImplementation(
		(reference: Parameters<typeof getFunctionName>[0]) =>
			getFunctionName(reference) === "users:get" ? { currency: "INR" } : types
	);
	mocks.create.mockResolvedValue({ _id: "new-account" });
});

afterEach(() => vi.useRealTimers());

describe("NewAccountModal", () => {
	it("creates an account and returns to the page behind", async () => {
		const user = userEvent.setup();
		render(<NewAccountModal />);
		expect(screen.getByRole("dialog", { name: "New account" })).toBeVisible();
		await user.type(screen.getByLabelText("Account name"), "Wallet");
		await user.click(screen.getByRole("button", { name: "Create account" }));
		await waitFor(() => expect(mocks.back).toHaveBeenCalledOnce());
		expect(mocks.create).toHaveBeenCalledOnce();
		expect(mocks.push).not.toHaveBeenCalled();
	});
});

describe("NewAccountPage", () => {
	it("waits for user preferences before offering a form and supports navigating back", async () => {
		const user = userEvent.setup();
		mocks.query.mockReturnValue(undefined);
		render(<NewAccountPage />);
		expect(screen.getByRole("heading", { name: "New account" })).toBeVisible();
		expect(screen.queryByLabelText("Account name")).not.toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "Back to accounts" }));
		expect(mocks.push).toHaveBeenCalledWith("/accounts");
	});

	it("creates with the local date and user's currency, then navigates to the saved account", async () => {
		const user = userEvent.setup();
		render(<NewAccountPage />);
		expect(screen.getByLabelText("Opening balance (INR)")).toBeVisible();
		expect(
			screen.getByRole("button", { name: "Opening date: September 2nd, 2026" })
		).toBeVisible();
		await user.type(screen.getByLabelText("Account name"), "Travel cash");
		await user.clear(screen.getByLabelText("Opening balance (INR)"));
		await user.type(screen.getByLabelText("Opening balance (INR)"), "500");
		await user.click(screen.getByRole("button", { name: "Create account" }));
		await waitFor(() =>
			expect(mocks.push).toHaveBeenCalledWith("/accounts/new-account")
		);
		expect(mocks.create).toHaveBeenCalledWith({
			accountTypeId: "type-cash",
			date: TODAY,
			name: "Travel cash",
			startingBalance: 500,
		});
	});

	it("falls back to USD and stays on the form after a failed create", async () => {
		const user = userEvent.setup();
		mocks.query.mockImplementation(
			(reference: Parameters<typeof getFunctionName>[0]) =>
				getFunctionName(reference) === "users:get" ? {} : types
		);
		mocks.create.mockRejectedValueOnce(new Error("offline"));
		render(<NewAccountPage />);
		expect(screen.getByLabelText("Opening balance (USD)")).toBeVisible();
		await user.type(screen.getByLabelText("Account name"), "Cash");
		await user.click(screen.getByRole("button", { name: "Create account" }));
		await waitFor(() =>
			expect(mocks.error).toHaveBeenCalledWith("Failed to create account")
		);
		expect(mocks.push).not.toHaveBeenCalled();
		expect(screen.getByLabelText("Account name")).toHaveValue("Cash");
	});
});
