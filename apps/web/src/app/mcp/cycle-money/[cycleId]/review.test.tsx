// @vitest-environment jsdom

import type { CycleMoneyReview } from "@spendly/backend/convex/mcp/cycleMoneyReviewContracts";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import CycleMoneyReviewPage from "./page";
import { CycleMoneyReviewClient } from "./review-client";

const state = vi.hoisted(() => ({
	auth: vi.fn(),
	authenticated: true,
	confirm: vi.fn(),
	fetch: vi.fn(),
	getToken: vi.fn(),
	ownerId: "owner",
}));
vi.mock("@clerk/nextjs/server", () => ({ auth: state.auth }));
vi.mock("convex/nextjs", () => ({ fetchQuery: state.fetch }));
vi.mock("@clerk/nextjs", () => ({
	useUser: () => ({ user: { id: state.ownerId } }),
}));
vi.mock("convex/react", () => ({
	useConvexAuth: () => ({
		isAuthenticated: state.authenticated,
		isLoading: false,
	}),
	useMutation: () => state.confirm,
}));
const CYCLE_DATE = /2026-04-15/u;
const SAVED = /Currency confirmation saved/u;
const view: CycleMoneyReview = {
	confirmation: null,
	cycle: {
		endDate: "2026-05-15",
		id: "cycle-id",
		name: "Pay cycle",
		startDate: "2026-04-15",
	},
	recordedCurrencies: ["USD"],
	rows: [
		{
			amount: 2000,
			categoryName: "Food",
			date: "2026-04-20",
			id: "expense-id",
			kind: "expense",
			label: "Fictional purchase",
		},
		{
			amount: 10_000,
			categoryName: "Plan",
			date: null,
			id: "category-id",
			kind: "plan",
			label: "Plan",
		},
	],
	snapshotHash: "a".repeat(64),
};
beforeEach(() => {
	state.authenticated = true;
	state.ownerId = "owner";
	state.getToken.mockReset().mockResolvedValue("synthetic-browser-token");
	state.auth.mockReset().mockResolvedValue({
		getToken: state.getToken,
		userId: "owner",
	});
	state.fetch.mockReset().mockResolvedValue(view);
	state.confirm
		.mockReset()
		.mockResolvedValue({ confirmedAt: 1, currency: "INR" });
});

it("requires choosing a currency and explicit acknowledgement before saving only the displayed review", async () => {
	const user = userEvent.setup();
	render(<CycleMoneyReviewClient ownerId="owner" review={view} />);
	expect(screen.getByText("Fictional purchase")).toBeVisible();
	expect(screen.getByText(CYCLE_DATE)).toBeVisible();
	const confirm = screen.getByRole("button", { name: "Confirm currency" });
	expect(confirm).toBeDisabled();
	expect(state.confirm).not.toHaveBeenCalled();
	await user.click(
		screen.getByRole("combobox", { name: "Historical currency" })
	);
	await user.click(screen.getByRole("option", { name: "INR" }));
	expect(confirm).toBeDisabled();
	await user.click(screen.getByRole("checkbox"));
	await user.click(confirm);
	expect(state.confirm).toHaveBeenCalledExactlyOnceWith({
		currency: "INR",
		cycleId: "cycle-id",
		snapshotHash: view.snapshotHash,
	});
	expect(await screen.findByText(SAVED)).toBeVisible();
});

it("does not save on load or cancel, and renders record text without interpreting HTML", () => {
	const review = {
		...view,
		rows: view.rows.map((row) => ({
			...row,
			label: "<script>untrusted</script>",
		})),
	};
	render(<CycleMoneyReviewClient ownerId="owner" review={review} />);
	expect(screen.getAllByText("<script>untrusted</script>")).toHaveLength(2);
	expect(document.querySelector("script")).toBeNull();
	expect(screen.getByRole("link", { name: "Cancel" })).toHaveAttribute(
		"href",
		"/dashboard"
	);
	expect(state.confirm).not.toHaveBeenCalled();
});

it("hides the prior owner's records and prevents confirmation after an account switch", () => {
	const { rerender } = render(
		<CycleMoneyReviewClient ownerId="owner" review={view} />
	);
	state.ownerId = "other-owner";
	rerender(<CycleMoneyReviewClient ownerId="owner" review={view} />);
	expect(screen.queryByText("Fictional purchase")).not.toBeInTheDocument();
	expect(
		screen.queryByRole("button", { name: "Confirm currency" })
	).not.toBeInTheDocument();
	expect(state.confirm).not.toHaveBeenCalled();
});

it("does not offer confirmation for empty records or signed-out viewers", () => {
	const { rerender } = render(
		<CycleMoneyReviewClient ownerId="owner" review={{ ...view, rows: [] }} />
	);
	expect(
		screen.queryByRole("button", { name: "Confirm currency" })
	).not.toBeInTheDocument();
	state.authenticated = false;
	rerender(<CycleMoneyReviewClient ownerId="owner" review={view} />);
	expect(screen.queryByText("Fictional purchase")).not.toBeInTheDocument();
	expect(state.confirm).not.toHaveBeenCalled();
});

it("stops on an uncertain or stale save without exposing its payload or silently retrying", async () => {
	const user = userEvent.setup();
	state.confirm.mockRejectedValue(new Error("private-financial-payload"));
	render(<CycleMoneyReviewClient ownerId="owner" review={view} />);
	await user.click(
		screen.getByRole("combobox", { name: "Historical currency" })
	);
	await user.click(screen.getByRole("option", { name: "INR" }));
	await user.click(screen.getByRole("checkbox"));
	await user.click(screen.getByRole("button", { name: "Confirm currency" }));
	expect(
		await screen.findByText(
			"Currency confirmation could not be verified. Reload this page to check whether it was saved or to review changed records. Unsupported precision is never rounded."
		)
	).toBeVisible();
	expect(
		screen.queryByText("private-financial-payload")
	).not.toBeInTheDocument();
	expect(
		screen.queryByRole("button", { name: "Confirm currency" })
	).not.toBeInTheDocument();
	expect(state.confirm).toHaveBeenCalledTimes(1);
});

it.each([undefined, "convex", "other-audience"])(
	"fetches the owner's review using the provider-compatible token for audience %s, never confirming on load",
	async (aud) => {
		state.auth.mockResolvedValue({
			getToken: state.getToken,
			sessionClaims: aud === undefined ? undefined : { aud },
			userId: "owner",
		});
		state.getToken.mockImplementation((options?: { template?: string }) => {
			if (
				aud === "convex"
					? options?.template !== undefined
					: options?.template !== "convex"
			) {
				return Promise.reject(new Error("Unsupported token mode"));
			}
			return Promise.resolve("synthetic-browser-token");
		});
		render(
			await CycleMoneyReviewPage({
				params: Promise.resolve({ cycleId: "cycle-id" }),
				searchParams: Promise.resolve({}),
			})
		);
		expect(screen.getByText("Fictional purchase")).toBeVisible();
		expect(state.fetch).toHaveBeenCalledWith(
			expect.anything(),
			{ cycleId: "cycle-id" },
			{ token: "synthetic-browser-token" }
		);
		if (aud === "convex") {
			expect(state.getToken).toHaveBeenCalledExactlyOnceWith();
		} else {
			expect(state.getToken).toHaveBeenCalledExactlyOnceWith({
				template: "convex",
			});
		}
		expect(state.confirm).not.toHaveBeenCalled();
	}
);

it.each([
	{ currency: "INR" },
	{ userId: "other" },
	{ snapshotHash: "a".repeat(64) },
	{ redirectUrl: "https://evil.test" },
])("rejects query overrides before fetching a review (%j)", async (query) => {
	render(
		await CycleMoneyReviewPage({
			params: Promise.resolve({ cycleId: "cycle-id" }),
			searchParams: Promise.resolve(query),
		})
	);
	expect(state.fetch).not.toHaveBeenCalled();
	expect(state.confirm).not.toHaveBeenCalled();
});

it("does not expose backend errors or a mismatched cycle returned by the server", async () => {
	state.fetch.mockRejectedValue(new Error("private-financial-payload"));
	const route = {
		params: Promise.resolve({ cycleId: "cycle-id" }),
		searchParams: Promise.resolve({}),
	};
	const { unmount } = render(await CycleMoneyReviewPage(route));
	expect(
		screen.queryByText("private-financial-payload")
	).not.toBeInTheDocument();
	unmount();
	state.fetch.mockResolvedValue({
		...view,
		cycle: { ...view.cycle, id: "other-cycle" },
	});
	render(await CycleMoneyReviewPage(route));
	expect(screen.queryByText("Fictional purchase")).not.toBeInTheDocument();
});
