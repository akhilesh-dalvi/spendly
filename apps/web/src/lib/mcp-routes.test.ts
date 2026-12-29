import { getFunctionName } from "convex/server";
import { type NextFetchEvent, NextRequest } from "next/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import McpHelpPage from "../app/(app)/mcp/page";
import { ConsentForm } from "../app/mcp/authorize/consent-form";
import AuthorizePage from "../app/mcp/authorize/page";
import ConnectionsPage from "../app/mcp/connections/page";
import McpError from "../app/mcp/error";
import { initialPermissions } from "../app/mcp/permission-fields";
import proxy from "../proxy";
import { listConnections } from "./mcp-api";
import {
	type AuthorizationDisplay,
	HIGH_IMPACT_SCOPE,
	permissionApprovalArgs,
	READ_SCOPE,
	WRITE_SCOPE,
} from "./mcp-linking";

const state = vi.hoisted(() => ({
	approve: vi.fn(),
	captureClient: false,
	consent: null as Parameters<typeof ConsentForm>[0] | null,
	deny: vi.fn(),
	effects: [] as Array<() => (() => void) | undefined>,
	hookIndex: 0,
	inspect: vi.fn(),
	isAuthenticated: true,
	published: vi.fn(),
	query: vi.fn(),
	revoke: vi.fn(),
	slots: [] as unknown[],
}));
vi.mock("@/lib/utils", async () => await import("./utils"));
vi.mock(
	"@/components/ui/button",
	async () => await import("../components/ui/button")
);
vi.mock(
	"@/components/ui/label",
	async () => await import("../components/ui/label")
);
vi.mock("@clerk/nextjs", () => ({
	useUser: () => ({
		isSignedIn: state.isAuthenticated,
		user: {
			id: "owner",
			primaryEmailAddress: { emailAddress: "person@example.com" },
		},
	}),
}));
vi.mock("convex/react", () => ({
	useAction: (ref: Parameters<typeof getFunctionName>[0]) => {
		const name = getFunctionName(ref);
		if (name.endsWith(":getAuthorizationRequest")) {
			return state.inspect;
		}
		return name.endsWith(":approveAuthorization") ? state.approve : state.deny;
	},
	useConvex: () => ({ query: state.query }),
	useConvexAuth: () => ({
		isAuthenticated: state.isAuthenticated,
		isLoading: false,
	}),
	useMutation: () => state.revoke,
	useQueries: () => ({ published: state.published() }),
}));
vi.mock("react", async (importOriginal) => {
	const actual = await importOriginal<typeof import("react")>();
	return {
		...actual,
		useEffect: (effect: () => (() => void) | undefined) => {
			state.effects.push(effect);
		},
		useState: (initialValue: unknown) => {
			const fallback = actual.useState(initialValue);
			if (!state.captureClient) {
				return fallback;
			}
			const index = state.hookIndex;
			state.hookIndex += 1;
			if (!(index in state.slots)) {
				state.slots[index] = initialValue;
			}
			return [
				state.slots[index],
				(value: unknown) => {
					state.slots[index] = value;
				},
			];
		},
	};
});
// Radix portals mount in a browser; render their contents inline for static assertions.
vi.mock("../components/ui/dialog", async (importOriginal) => {
	const actual =
		await importOriginal<typeof import("../components/ui/dialog")>();
	return {
		...actual,
		DialogContent: ({ children }: Parameters<typeof actual.DialogContent>[0]) =>
			createElement("div", { role: "dialog" }, children),
	};
});
vi.mock("../app/mcp/authorize/consent-form", async (importOriginal) => {
	const actual =
		await importOriginal<typeof import("../app/mcp/authorize/consent-form")>();
	return {
		ConsentForm: (props: Parameters<typeof actual.ConsentForm>[0]) => {
			state.consent = props;
			return createElement(actual.ConsentForm, props);
		},
	};
});
vi.mock("@clerk/nextjs/server", () => ({
	clerkMiddleware:
		(
			handler: (
				auth: () => Promise<{ userId: string | null }>,
				request: NextRequest
			) => Promise<Response>
		) =>
		(incoming: NextRequest) =>
			handler(async () => ({ userId: null }), incoming),
	createRouteMatcher: (patterns: string[]) => (incoming: NextRequest) =>
		patterns.some((pattern) =>
			new RegExp(`^${pattern}$`).test(incoming.nextUrl.pathname)
		),
}));

const request = "a".repeat(43);
const initial = JSON.stringify({
	client_id: "b".repeat(43),
	code_challenge: "c".repeat(43),
	code_challenge_method: "S256",
	redirect_uri: "https://client.example/callback",
	resource: "https://mcp.example/mcp",
	response_type: "code",
	scope: READ_SCOPE,
	state: "public-state",
});
const display: AuthorizationDisplay = {
	clientName: "Client <provided>",
	expiresAt: Date.now() + 60_000,
	redirectUri: "https://client.example/callback",
	request,
	requestedScopes: [READ_SCOPE, WRITE_SCOPE],
	resource: "https://mcp.example/mcp",
};

beforeEach(() => {
	state.effects = [];
	state.captureClient = false;
	state.hookIndex = 0;
	state.slots = [];
	state.consent = null;
	state.isAuthenticated = true;
	state.query.mockReset().mockResolvedValue({ step: "complete" });
	state.published.mockReset().mockReturnValue(null);
	state.inspect.mockReset().mockResolvedValue(display);
	state.approve.mockReset();
	state.deny.mockReset();
	state.revoke.mockReset();
});

afterEach(() => {
	vi.unstubAllGlobals();
});

it("displays only the deployment-published endpoint without inventing credentials", () => {
	state.published.mockReturnValue({
		endpoint: "https://published.convex.site/mcp",
	});
	const html = renderToStaticMarkup(createElement(McpHelpPage));
	expect(html).toContain("https://published.convex.site/mcp");
	expect(html).not.toContain("You can’t connect AI apps here yet.");
	expect(state.approve).not.toHaveBeenCalled();
});

describe("MCP authorization route", () => {
	it("rejects missing, duplicate, and invalid request queries without backend calls", async () => {
		for (const value of [
			undefined,
			"",
			[request, request],
			"private-invalid-token",
			JSON.stringify({ ...JSON.parse(initial), userId: "caller-user" }),
			JSON.stringify({
				...JSON.parse(initial),
				code_challenge_method: "plain",
			}),
		]) {
			const html = renderToStaticMarkup(
				// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
				await AuthorizePage({
					searchParams: Promise.resolve({
						request: value,
					}),
				})
			);
			expect(html).toContain("Start connecting again");
			expect(html).not.toContain("private");
		}
		expect(state.inspect).not.toHaveBeenCalled();
		expect(state.query).not.toHaveBeenCalled();
	});
	it("rejects caller identity and redirect query overrides even alongside a valid request", async () => {
		for (const override of [
			{ userId: "caller-user" },
			{ redirectUrl: "https://evil.example" },
			{ subject: "caller-subject" },
		]) {
			const html = renderToStaticMarkup(
				// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
				await AuthorizePage({
					searchParams: Promise.resolve({ request: initial, ...override }),
				})
			);
			expect(html).toContain("Start connecting again");
		}
		expect(state.query).not.toHaveBeenCalled();
		expect(state.inspect).not.toHaveBeenCalled();
	});
	it.each([request, initial])(
		"loads an opaque or public request but never consents on page load: %s",
		async (value) => {
			const html = renderToStaticMarkup(
				await AuthorizePage({
					searchParams: Promise.resolve({ request: value }),
				})
			);
			expect(html).toContain("Loading the link request");
			expect(html).not.toContain("public-state");
			for (const effect of state.effects) {
				effect();
			}
			await vi.waitFor(() =>
				expect(state.inspect).toHaveBeenCalledExactlyOnceWith({
					request: value,
				})
			);
			expect(state.approve).not.toHaveBeenCalled();
			expect(state.deny).not.toHaveBeenCalled();
		}
	);
	it.each(["allow", "deny"])(
		"uses only the authenticated returned nonce for explicit %s",
		async (decision) => {
			state.captureClient = true;
			const assign = vi.fn();
			vi.stubGlobal("window", { location: { assign } });
			state.approve.mockResolvedValue({
				redirectUrl: `${display.redirectUri}?code=opaque-code&state=public-state`,
			});
			state.deny.mockResolvedValue({
				redirectUrl: `${display.redirectUri}?error=access_denied&state=public-state`,
			});
			const render = async () => {
				state.hookIndex = 0;
				return renderToStaticMarkup(
					await AuthorizePage({
						searchParams: Promise.resolve({ request: initial }),
					})
				);
			};
			await render();
			for (const effect of state.effects) {
				effect();
			}
			await vi.waitFor(() => expect(state.slots[0]).toEqual(display));
			const html = await render();
			expect(html).toContain("Client &lt;provided&gt;");
			expect(html).not.toContain(initial);
			expect(html).not.toContain(display.request);
			expect(state.approve).not.toHaveBeenCalled();
			expect(state.deny).not.toHaveBeenCalled();
			const { consent } = state;
			if (!consent) {
				throw new Error("missing consent form");
			}
			if (decision === "allow") {
				// Even an unexpected callback argument cannot override the server nonce.
				await consent.onAllow({ allowWrite: false, request: initial });
				expect(state.approve).toHaveBeenCalledExactlyOnceWith({
					allowWrite: false,
					request: display.request,
				});
				expect(state.deny).not.toHaveBeenCalled();
			} else {
				await consent.onDeny();
				expect(state.deny).toHaveBeenCalledExactlyOnceWith({
					request: display.request,
				});
				expect(state.approve).not.toHaveBeenCalled();
			}
			expect(assign).toHaveBeenCalledOnce();
		}
	);
	it("rejects an inspection response without a valid server nonce before displaying consent", async () => {
		state.captureClient = true;
		state.inspect.mockResolvedValue({ ...display, request: initial });
		renderToStaticMarkup(
			await AuthorizePage({
				searchParams: Promise.resolve({ request: initial }),
			})
		);
		for (const effect of state.effects) {
			effect();
		}
		await vi.waitFor(() => expect(state.slots[1]).not.toBeNull());
		state.hookIndex = 0;
		const html = renderToStaticMarkup(
			await AuthorizePage({
				searchParams: Promise.resolve({ request: initial }),
			})
		);
		expect(html).toContain("Start connecting again");
		expect(html).not.toContain("Read only");
		expect(state.consent).toBeNull();
		expect(state.approve).not.toHaveBeenCalled();
		expect(state.deny).not.toHaveBeenCalled();
	});
	it.each([request, initial])(
		"does not inspect or consent when existing Spendly setup is missing: %s",
		async (value) => {
			state.query.mockResolvedValue(null);
			renderToStaticMarkup(
				await AuthorizePage({
					searchParams: Promise.resolve({ request: value }),
				})
			);
			for (const effect of state.effects) {
				effect();
			}
			await vi.waitFor(() => expect(state.query).toHaveBeenCalledOnce());
			await Promise.resolve();
			expect(state.inspect).not.toHaveBeenCalled();
			expect(state.approve).not.toHaveBeenCalled();
		}
	);
	it("does not call the backend before Convex web authentication", async () => {
		state.isAuthenticated = false;
		const html = renderToStaticMarkup(
			await AuthorizePage({ searchParams: Promise.resolve({ request }) })
		);
		for (const effect of state.effects) {
			effect();
		}
		expect(html).toContain("Reload this page to sign in");
		expect(state.query).not.toHaveBeenCalled();
	});
	it.each([request, initial])(
		"existing Clerk middleware preserves a bounded request through sign-in: %s",
		async (value) => {
			const original = `https://spendly.example/mcp/authorize?${new URLSearchParams({ request: value })}`;
			const response = await proxy(
				new NextRequest(original),
				{} as NextFetchEvent
			);
			const location = new URL(
				response?.headers.get("location") ?? "https://missing.example"
			);
			expect(location.pathname).toBe("/sign-in");
			expect(
				new URL(location.searchParams.get("redirect_url") ?? "", original).href
			).toBe(original);
		}
	);
});

it.each<{ scopes: AuthorizationDisplay["requestedScopes"]; full: boolean }>([
	{ full: false, scopes: [READ_SCOPE] },
	{ full: false, scopes: [READ_SCOPE, WRITE_SCOPE] },
	{ full: true, scopes: [READ_SCOPE, WRITE_SCOPE, HIGH_IMPACT_SCOPE] },
])(
	"only offers full access when all scopes were requested: $scopes",
	({ scopes, full }) => {
		const props = {
			display: { ...display, requestedScopes: scopes },
			identity: "person@example.com",
			onAllow: vi.fn(),
			onDeny: vi.fn(),
			pending: false,
		};
		const html = renderToStaticMarkup(createElement(ConsentForm, props));
		for (const text of [
			"person@example.com",
			"client.example",
			"Client &lt;provided&gt;",
			">Cancel<",
			">Allow<",
		]) {
			expect(html).toContain(text);
		}
		expect(html.includes("Full access")).toBe(full);
		expect(html.includes('role="switch"')).toBe(scopes.includes(WRITE_SCOPE));
		expect(html.includes("Read only")).toBe(!scopes.includes(WRITE_SCOPE));
		expect(html).not.toContain('role="radio"');
		expect(html).not.toContain(request);
		expect(props.onAllow).not.toHaveBeenCalled();
		expect(props.onDeny).not.toHaveBeenCalled();
		const permissions = initialPermissions(scopes);
		expect(permissionApprovalArgs(props.display, permissions)).toEqual({
			allowHighImpact: full,
			allowWrite: scopes.includes(WRITE_SCOPE),
			permissions,
			request,
		});
	}
);

it("redirects the legacy management page to the unified page", () => {
	expect(() => ConnectionsPage()).toThrow("NEXT_REDIRECT");
});

it("does not request grants when AI connections are unavailable", () => {
	state.published.mockReturnValue(new Error("Missing public function"));
	const html = renderToStaticMarkup(createElement(McpHelpPage));
	for (const effect of state.effects) {
		effect();
	}
	expect(html).toContain("AI connections aren’t available here right now.");
	expect(html).not.toContain("Your connections");
	expect(state.query).not.toHaveBeenCalled();
});

it("loads existing-user grants without automatic revocation", async () => {
	state.published.mockReturnValue({ endpoint: "https://mcp.example/mcp" });
	state.query.mockResolvedValue([]);
	const html = renderToStaticMarkup(createElement(McpHelpPage));
	expect(html).toContain("Your connections");
	for (const effect of state.effects) {
		effect();
	}
	await vi.waitFor(() =>
		expect(state.query).toHaveBeenCalledExactlyOnceWith(listConnections, {})
	);
	expect(state.revoke).not.toHaveBeenCalled();
});

it("does not load private grants on the connections page when signed out", () => {
	state.published.mockReturnValue({ endpoint: "https://mcp.example/mcp" });
	state.isAuthenticated = false;
	const html = renderToStaticMarkup(createElement(McpHelpPage));
	for (const effect of state.effects) {
		effect();
	}
	expect(html).toContain("Sign in to manage connections");
	expect(state.query).not.toHaveBeenCalled();
});

it("does not disclose raw errors in the route fallback or retry automatically", () => {
	const retry = vi.fn();
	const html = renderToStaticMarkup(
		createElement(McpError, {
			error: new Error("private-token financial-payload"),
			retry,
		})
	);
	expect(html).not.toContain("private-token");
	expect(html).not.toContain("financial-payload");
	expect(html).toContain("Try again");
	expect(retry).not.toHaveBeenCalled();
});
