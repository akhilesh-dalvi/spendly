import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

type Handler = (
	auth: () => Promise<{ userId: string | null }>,
	request: NextRequest
) => Promise<Response>;
const captured: { handler: Handler | null } = vi.hoisted(() => ({
	handler: null,
}));
vi.mock("@clerk/nextjs/server", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@clerk/nextjs/server")>();
	return {
		...actual,
		clerkMiddleware: (handler: Handler) => {
			captured.handler = handler;
			return handler;
		},
	};
});

// Import the actual proxy so these assertions cover its route matcher wiring.
import "../proxy";

const request = (path: string, userId: string | null = null) => {
	if (!captured.handler) {
		throw new Error("Proxy callback was not installed");
	}
	return captured.handler(
		async () => ({ userId }),
		new NextRequest(`https://spendly.example${path}`)
	);
};
describe("MCP public information routing, not provider authentication proof", () => {
	it.each(["/terms", "/terms/"])(
		"allows public informational page %s without provisioning a user",
		async (path) => {
			const response = await request(path);
			expect(response.status).toBe(200);
			expect(response.headers.get("location")).toBeNull();
		}
	);
	it.each([
		"/mcp",
		"/mcp/",
		"/mcp?from=directory",
		"/mcp/authorize",
		"/mcp/approve/opaque-operation",
		"/mcp/connections",
		"/mcp-other",
		"/terms/private",
		"/accounts",
		"/expenses",
		"/settings",
	])("keeps %s protected when signed out", async (path) => {
		const response = await request(path);
		expect(response.status).toBe(307);
		const target = new URL(
			response.headers.get("location") ?? "https://invalid.example"
		);
		expect(target.pathname).toBe("/sign-in");
		expect(target.searchParams.get("redirect_url")).toBe(path);
	});
	it("keeps the return path on the browser origin behind a reverse proxy", async () => {
		if (!captured.handler) {
			throw new Error("Proxy callback was not installed");
		}
		const response = await captured.handler(
			async () => ({ userId: null }),
			new NextRequest("https://localhost:3001/mcp/connections?view=active", {
				headers: { "x-forwarded-host": "test.spendly.example" },
			})
		);
		const target = new URL(
			response.headers.get("location") ?? "https://invalid.example"
		);
		expect(target.searchParams.get("redirect_url")).toBe(
			"/mcp/connections?view=active"
		);
	});
	it("does not turn a double-slash path into an external return URL", async () => {
		const response = await request("//other.example/private");
		const target = new URL(
			response.headers.get("location") ?? "https://invalid.example"
		);
		expect(target.searchParams.get("redirect_url")).toBe(
			"/other.example/private"
		);
	});
	it("preserves the signed-in route path without asserting a real signed Clerk identity", async () => {
		expect(
			(await request("/mcp/approve/opaque-operation", "synthetic-user")).status
		).toBe(200);
	});
});
