import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { UserSync } from "../components/user-sync";
import { canProvisionSpendlyUser } from "./mcp-provisioning";

const state = vi.hoisted(() => ({
	createUser: vi.fn().mockResolvedValue("user-id"),
	effects: [] as Array<() => unknown>,
	pathname: "/mcp/authorize" as string | null,
	syncRef: { current: false },
}));
vi.mock("@clerk/nextjs", () => ({
	useUser: () => ({
		user: {
			emailAddresses: [{ emailAddress: "person@example.com" }],
			fullName: "Person",
		},
	}),
}));
vi.mock("convex/react", () => ({ useMutation: () => state.createUser }));
vi.mock("next/navigation", () => ({ usePathname: () => state.pathname }));
vi.mock("@/lib/report-error", () => ({ reportError: vi.fn() }));
vi.mock("react", async (importOriginal) => ({
	...(await importOriginal<typeof import("react")>()),
	useEffect: (effect: () => unknown) => {
		state.effects.push(effect);
	},
	useRef: () => state.syncRef,
}));

beforeEach(() => {
	state.effects = [];
	state.syncRef.current = false;
	state.createUser.mockClear();
});

function renderSync(pathname: string | null) {
	state.pathname = pathname;
	renderToStaticMarkup(createElement(UserSync));
	const effect = state.effects.pop();
	effect?.();
}

describe("MCP login provisioning boundary", () => {
	it("blocks MCP and real auth route segments, including callbacks", () => {
		for (const path of [
			null,
			"",
			"/mcp",
			"/mcp/",
			"/mcp/authorize",
			"/mcp/connections",
			"/sign-in",
			"/sign-in/sso-callback",
			"/sign-up",
			"/sign-up/verify",
		]) {
			expect(canProvisionSpendlyUser(path)).toBe(false);
		}
	});
	it("keeps normal dashboard and onboarding behavior, without overmatching", () => {
		for (const path of [
			"/",
			"/dashboard",
			"/onboarding/start",
			"/onboarding/accounts",
			"/settings",
			"/mcprofile",
			"/sign-in-help",
		]) {
			expect(canProvisionSpendlyUser(path)).toBe(true);
		}
	});
	it("does not call the provisioning mutation on integration or sign-in routes", () => {
		for (const path of [
			null,
			"/mcp",
			"/mcp/authorize",
			"/mcp/connections",
			"/sign-in",
			"/sign-up/sso-callback",
		]) {
			renderSync(path);
		}
		expect(state.createUser).not.toHaveBeenCalled();
		expect(state.syncRef.current).toBe(false);
	});
	it("can provision after leaving login/MCP for normal setup, and still syncs once", () => {
		renderSync("/sign-in");
		renderSync("/mcp/authorize");
		renderSync("/onboarding/start");
		renderSync("/dashboard");
		expect(state.createUser).toHaveBeenCalledExactlyOnceWith({
			email: "person@example.com",
			name: "Person",
		});
	});
});
