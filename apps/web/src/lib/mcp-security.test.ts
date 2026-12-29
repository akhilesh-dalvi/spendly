import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mcpSecurityHeaders } from "./mcp-security";

describe("MCP consent security headers", () => {
	it("blocks all framing and suppresses credential-request referrers and caching", () => {
		const headers = new Map(
			mcpSecurityHeaders.map(({ key, value }) => [key, value])
		);
		expect(headers.get("Content-Security-Policy")).toContain(
			"frame-ancestors 'none'"
		);
		expect(headers.get("X-Frame-Options")).toBe("DENY");
		expect(headers.get("Referrer-Policy")).toBe("no-referrer");
		expect(headers.get("Cache-Control")).toBe("private, no-store");
	});
	it("applies the policy to every MCP web route in the Next configuration", () => {
		const config = readFileSync(
			new URL("../../next.config.ts", import.meta.url),
			"utf8"
		);
		expect(config).toContain('source: "/mcp/:path*"');
		expect(config).toContain("mcpSecurityHeaders.map");
	});
});
