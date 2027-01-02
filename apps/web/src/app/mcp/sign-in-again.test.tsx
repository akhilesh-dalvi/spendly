// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { SignInAgain } from "./sign-in-again";

afterEach(() => {
	vi.unstubAllGlobals();
});

it("signs in and comes back to the same request", async () => {
	const assign = vi.fn();
	vi.stubGlobal("location", {
		assign,
		pathname: "/mcp/authorize",
		search: "?request=abc",
	});
	render(<SignInAgain />);
	await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
	expect(assign).toHaveBeenCalledExactlyOnceWith(
		"/sign-in?redirect_url=%2Fmcp%2Fauthorize%3Frequest%3Dabc"
	);
});
