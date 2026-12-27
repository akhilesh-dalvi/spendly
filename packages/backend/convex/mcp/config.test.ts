import { describe, expect, it } from "vitest";
import {
	HIGH_IMPACT_SCOPE,
	highImpactEnabled,
	loadMcpConfig,
	parseScopes,
	READ_SCOPE,
	trustedHttpsUrl,
	validScopeGrant,
	WRITE_SCOPE,
} from "./config";

const valid = {
	SPENDLY_MCP_RESOURCE_URL: "https://spendly.convex.site/mcp",
	SPENDLY_WEB_URL: "https://spendly.example",
};
describe("MCP configuration", () => {
	it("derives the issuer only from the configured HTTPS resource", () => {
		expect(loadMcpConfig(valid)).toEqual({
			issuer: "https://spendly.convex.site",
			resource: valid.SPENDLY_MCP_RESOURCE_URL,
			webOrigin: valid.SPENDLY_WEB_URL,
		});
		expect(
			loadMcpConfig({ ...valid, SPENDLY_WEB_URL: `${valid.SPENDLY_WEB_URL}/` })
		).not.toBeNull();
	});
	it("fails closed for missing, insecure, ambiguous or non-resource configuration", () => {
		expect(loadMcpConfig({})).toBeNull();
		for (const resource of [
			"http://spendly.example/mcp",
			"https://spendly.example/mcp/",
			"https://spendly.example/mcp?x=1",
			"https://spendly.example/mcp#x",
			"https://u:p@spendly.example/mcp",
			"https://localhost/mcp",
			"https://127.0.0.1/mcp",
			"https://spendly.example/other",
			"https://spendly.example:443/mcp",
		]) {
			expect(
				loadMcpConfig({ ...valid, SPENDLY_MCP_RESOURCE_URL: resource })
			).toBeNull();
		}
		for (const web of [
			"http://spendly.example",
			"https://spendly.example/path",
			"https://spendly.example/?x=1",
			"https://spendly.example/#x",
		]) {
			expect(loadMcpConfig({ ...valid, SPENDLY_WEB_URL: web })).toBeNull();
		}
	});
	it("rejects unsafe redirect origins and defaults to read without high-impact scopes", () => {
		for (const uri of [
			"javascript:alert(1)",
			"https://client.example/cb#fragment",
			"https://127.0.0.1/cb",
			"https://[::1]/cb",
			"https://client.local/cb",
		]) {
			expect(trustedHttpsUrl(uri)).toBeNull();
		}
		expect(parseScopes()).toEqual(["spendly:read"]);
		expect(parseScopes("spendly:read spendly:write")).toEqual([
			"spendly:read",
			"spendly:write",
		]);
		for (const scope of [
			"spendly:write",
			HIGH_IMPACT_SCOPE,
			`${READ_SCOPE} ${HIGH_IMPACT_SCOPE}`,
			`${WRITE_SCOPE} ${HIGH_IMPACT_SCOPE}`,
			`${READ_SCOPE} ${WRITE_SCOPE} ${HIGH_IMPACT_SCOPE} ${HIGH_IMPACT_SCOPE}`,
			"spendly:admin",
			"spendly:read spendly:delete",
			"spendly:read spendly:read",
			" spendly:read",
		]) {
			expect(() => parseScopes(scope)).toThrow("invalid_scope");
		}
	});
	it("canonicalizes only explicit R/W/high-impact requests", () => {
		expect(
			parseScopes(`${HIGH_IMPACT_SCOPE} ${WRITE_SCOPE} ${READ_SCOPE}`)
		).toEqual([READ_SCOPE, WRITE_SCOPE, HIGH_IMPACT_SCOPE]);
		expect(validScopeGrant([])).toBe(false);
		expect(validScopeGrant([`${READ_SCOPE} ${WRITE_SCOPE}`])).toBe(false);
		expect(validScopeGrant([READ_SCOPE, HIGH_IMPACT_SCOPE])).toBe(false);
		expect(validScopeGrant([READ_SCOPE, WRITE_SCOPE])).toBe(true);
	});
	it("requires the exact high-impact flag and every prerequisite rollout", () => {
		const keys = [
			"SPENDLY_MCP_HIGH_IMPACT_ENABLED",
			"SPENDLY_MCP_CYCLE_READS_ENABLED",
			"SPENDLY_MCP_CYCLE_WRITES_ENABLED",
			"SPENDLY_MCP_EXPENSE_READS_ENABLED",
			"SPENDLY_MCP_EXPENSE_WRITES_ENABLED",
			"SPENDLY_MCP_CATEGORY_READS_ENABLED",
			"SPENDLY_MCP_CATEGORY_WRITES_ENABLED",
			"SPENDLY_MCP_ACCOUNT_READS_ENABLED",
			"SPENDLY_MCP_ACCOUNT_WRITES_ENABLED",
			"SPENDLY_MCP_TAG_READS_ENABLED",
			"SPENDLY_MCP_TAG_WRITES_ENABLED",
			"SPENDLY_MCP_EXPENSE_EDITS_ENABLED",
			"SPENDLY_MCP_CYCLE_COPY_ENABLED",
		];
		const enabled = Object.fromEntries(keys.map((key) => [key, "true"]));
		expect(highImpactEnabled({})).toBe(false);
		expect(highImpactEnabled(enabled)).toBe(true);
		for (const key of keys) {
			for (const value of [undefined, "false", "TRUE", "1", " true"]) {
				expect(highImpactEnabled({ ...enabled, [key]: value })).toBe(false);
			}
		}
	});
});
