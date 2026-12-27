import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import McpPage from "../app/(app)/mcp/page";
import {
	isNavItemActive,
	MOBILE_MORE_NAV_ITEMS,
	SIDEBAR_FOOTER_NAV_ITEMS,
} from "../components/navigation-config";

const { readPublished } = vi.hoisted(() => ({ readPublished: vi.fn() }));
vi.mock("convex/react", () => ({
	useQueries: () => ({ published: readPublished() }),
}));
vi.mock("../app/mcp/connections/connections-client", () => ({
	ConnectionsClient: () => createElement("h2", null, "Your connections"),
}));

afterEach(() => {
	readPublished.mockReset();
	vi.unstubAllGlobals();
});

function renderHelp() {
	vi.stubGlobal("React", { createElement });
	return renderToStaticMarkup(createElement(McpPage));
}

it("puts Connect AI immediately above CLI Docs on desktop and mobile", () => {
	const items = [...SIDEBAR_FOOTER_NAV_ITEMS];
	expect(items.map(({ title }) => title)).toEqual(["Connect AI", "CLI Docs"]);
	expect(MOBILE_MORE_NAV_ITEMS.slice(-2)).toEqual(items);
	expect(isNavItemActive("/mcp", SIDEBAR_FOOTER_NAV_ITEMS[0])).toBe(true);
});

it("puts setup for supported clients and connection management on the same page", () => {
	readPublished.mockReturnValue({ endpoint: "https://spendly.example/mcp" });
	const html = renderHelp();
	for (const text of [
		"Connect Spendly to your AI",
		"Connect to ChatGPT",
		"Connect to Claude",
		"Connect another AI app",
		"Your connections",
	]) {
		expect(html).toContain(text);
	}
});

it("shows one neutral notice when the deployment has no published config query", () => {
	readPublished.mockReturnValue(
		new Error("Could not find public function for 'mcp/publishedConfig:get'.")
	);
	const html = renderHelp();
	expect(html).toContain("AI connections aren’t available here right now.");
	expect(html).not.toContain("text-destructive");
	expect(html).not.toContain("Connect another AI app");
	expect(html).not.toContain("Your connections");
	expect(html).not.toContain("Could not find public function");
	expect(html).not.toContain("Copy link");
});

it("shows a copyable URL only when the backend publishes a valid endpoint", () => {
	readPublished.mockReturnValue({ endpoint: "https://spendly.example/mcp" });
	const html = renderHelp();
	expect(html).toContain("https://spendly.example/mcp</code>");
	expect(html).not.toContain("<input");
	expect(html).toContain("Copy link");
	readPublished.mockReturnValue({
		endpoint: "https://invalid.example/mcp?secret=private-value",
	});
	expect(renderHelp()).not.toContain("private-value");
	expect(renderHelp()).not.toContain("Copy link");
});

it("does not offer setup when MCP is not configured", () => {
	readPublished.mockReturnValue(null);
	const html = renderHelp();
	expect(html).toContain("AI connections aren’t available here right now.");
	expect(html).not.toContain("Your connections");
});
