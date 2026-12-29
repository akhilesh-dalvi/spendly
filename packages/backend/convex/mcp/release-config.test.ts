import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
	accountReadsEnabled,
	accountWritesEnabled,
	categoryReadsEnabled,
	categoryWritesEnabled,
	cycleCopyEnabled,
	cycleReadsEnabled,
	cycleWritesEnabled,
	expenseEditsEnabled,
	expenseReadsEnabled,
	expenseWritesEnabled,
	highImpactEnabled,
	loadMcpConfig,
	preferencesWritesEnabled,
	reportsEnabled,
	tagReadsEnabled,
	tagWritesEnabled,
} from "./config";

const CONFIGURED_AUTHORITY = /^SPENDLY_(?:MCP_RESOURCE_URL|WEB_URL)=https?:/mu;

// Operator configuration fixtures only; this is not deployed ingress or approval evidence.
const gates = [
	{ dependencies: [], enabled: cycleReadsEnabled, flag: "CYCLE_READS" },
	{
		dependencies: ["CYCLE_READS"],
		enabled: cycleWritesEnabled,
		flag: "CYCLE_WRITES",
	},
	{
		dependencies: ["CYCLE_READS"],
		enabled: expenseReadsEnabled,
		flag: "EXPENSE_READS",
	},
	{
		dependencies: ["CYCLE_READS", "EXPENSE_READS"],
		enabled: expenseWritesEnabled,
		flag: "EXPENSE_WRITES",
	},
	{
		dependencies: ["CYCLE_READS", "EXPENSE_READS"],
		enabled: categoryReadsEnabled,
		flag: "CATEGORY_READS",
	},
	{
		dependencies: ["CYCLE_READS", "EXPENSE_READS", "CATEGORY_READS"],
		enabled: categoryWritesEnabled,
		flag: "CATEGORY_WRITES",
	},
	{
		dependencies: ["CYCLE_READS", "EXPENSE_READS", "CATEGORY_READS"],
		enabled: accountReadsEnabled,
		flag: "ACCOUNT_READS",
	},
	{
		dependencies: [
			"CYCLE_READS",
			"EXPENSE_READS",
			"CATEGORY_READS",
			"ACCOUNT_READS",
		],
		enabled: accountWritesEnabled,
		flag: "ACCOUNT_WRITES",
	},
	{
		dependencies: [
			"CYCLE_READS",
			"EXPENSE_READS",
			"CATEGORY_READS",
			"ACCOUNT_READS",
		],
		enabled: tagReadsEnabled,
		flag: "TAG_READS",
	},
	{
		dependencies: [
			"CYCLE_READS",
			"EXPENSE_READS",
			"CATEGORY_READS",
			"ACCOUNT_READS",
			"TAG_READS",
		],
		enabled: tagWritesEnabled,
		flag: "TAG_WRITES",
	},
	{
		dependencies: [
			"CYCLE_READS",
			"EXPENSE_READS",
			"EXPENSE_WRITES",
			"CATEGORY_READS",
			"ACCOUNT_READS",
			"TAG_READS",
			"TAG_WRITES",
		],
		enabled: expenseEditsEnabled,
		flag: "EXPENSE_EDITS",
	},
	{
		dependencies: [
			"CYCLE_READS",
			"CYCLE_WRITES",
			"EXPENSE_READS",
			"CATEGORY_READS",
			"CATEGORY_WRITES",
		],
		enabled: cycleCopyEnabled,
		flag: "CYCLE_COPY",
	},
	{
		dependencies: [
			"CYCLE_READS",
			"CYCLE_WRITES",
			"EXPENSE_READS",
			"EXPENSE_WRITES",
			"CATEGORY_READS",
			"CATEGORY_WRITES",
			"ACCOUNT_READS",
			"ACCOUNT_WRITES",
			"TAG_READS",
			"TAG_WRITES",
			"EXPENSE_EDITS",
			"CYCLE_COPY",
		],
		enabled: highImpactEnabled,
		flag: "HIGH_IMPACT",
	},
	{
		dependencies: [
			"CYCLE_READS",
			"EXPENSE_READS",
			"CATEGORY_READS",
			"ACCOUNT_READS",
			"TAG_READS",
		],
		enabled: reportsEnabled,
		flag: "REPORTS",
	},
	{
		dependencies: [
			"CYCLE_READS",
			"EXPENSE_READS",
			"CATEGORY_READS",
			"ACCOUNT_READS",
			"TAG_READS",
		],
		enabled: preferencesWritesEnabled,
		flag: "PREFERENCES_WRITES",
	},
] as const;
const key = (flag: string): string => `SPENDLY_MCP_${flag}_ENABLED`;
const allEnabled = (): Record<string, string | undefined> =>
	Object.fromEntries(gates.map(({ flag }) => [key(flag), "true"]));

describe("MCP release configuration and rollback invariants", () => {
	it.each(gates)(
		"keeps $flag default-off with exact-true admission and complete dependency shutdown",
		({ flag, enabled, dependencies }) => {
			expect(enabled({})).toBe(false);
			for (const value of [
				undefined,
				"",
				"false",
				"TRUE",
				"1",
				" true",
				"true ",
			]) {
				const env = allEnabled();
				env[key(flag)] = value;
				expect(enabled(env)).toBe(false);
			}
			expect(enabled(allEnabled())).toBe(true);
			for (const dependency of dependencies) {
				const env = allEnabled();
				env[key(dependency)] = "false";
				expect(
					enabled(env),
					`${flag} must stop when ${dependency} is disabled`
				).toBe(false);
			}
			const minimal = Object.fromEntries(
				[flag, ...dependencies].map((name) => [key(name), "true"])
			);
			expect(enabled(minimal)).toBe(true);
			// An unrelated switch must not become an implicit rollout prerequisite.
			for (const other of gates) {
				if (
					other.flag === flag ||
					dependencies.some((dependency: string) => dependency === other.flag)
				) {
					continue;
				}
				const env = allEnabled();
				env[key(other.flag)] = "false";
				expect(
					enabled(env),
					`${flag} must not depend on unrelated ${other.flag}`
				).toBe(true);
			}
		}
	);
	it("ships only commented configuration URLs and false feature switches in the public backend example", () => {
		const example = readFileSync(
			new URL("../../.env.example", import.meta.url),
			"utf8"
		);
		for (const { flag } of gates) {
			expect(example).toMatch(new RegExp(`^${key(flag)}=false$`, "mu"));
		}
		expect(example).not.toMatch(CONFIGURED_AUTHORITY);
	});
	it("does not treat enabling every feature as authority configuration or rollout acceptance", () => {
		expect(loadMcpConfig(allEnabled())).toBeNull();
		const env = {
			...allEnabled(),
			SPENDLY_MCP_RESOURCE_URL: "https://deployment.convex.site/mcp",
			SPENDLY_WEB_URL: "https://spendly.example",
		};
		expect(loadMcpConfig(env)).toEqual({
			issuer: "https://deployment.convex.site",
			resource: env.SPENDLY_MCP_RESOURCE_URL,
			webOrigin: env.SPENDLY_WEB_URL,
		});
		expect(Object.keys(loadMcpConfig(env) ?? {})).not.toContain("accepted");
	});
	it.each([
		["http://deployment.convex.site/mcp", "https://spendly.example"],
		[
			"https://deployment.convex.site/mcp?token=fixture",
			"https://spendly.example",
		],
		["https://deployment.convex.site/mcp/", "https://spendly.example"],
		["https://deployment.convex.site/mcp", "https://spendly.example/consent"],
		[
			"https://deployment.convex.site/mcp",
			"https://user:fixture@spendly.example",
		],
		["https://localhost/mcp", "https://spendly.example"],
	])(
		"fails closed for unsafe authority configuration %s / %s",
		(resource, web) => {
			expect(
				loadMcpConfig({
					...allEnabled(),
					SPENDLY_MCP_RESOURCE_URL: resource,
					SPENDLY_WEB_URL: web,
				})
			).toBeNull();
		}
	);
});
