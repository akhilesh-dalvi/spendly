import assert from "node:assert/strict";
import { test } from "node:test";
import {
	checkRuntimeBundle,
	invalidModulePaths,
	isRuntimeEntry,
	validateFunctionReferences,
} from "./check-mcp-runtime-bundle.mjs";

const UNRESOLVED_REFERENCE = /Unresolved Convex reference/u;

test("runtime rejects hyphens in exposed, private and helper module paths", () => {
	assert.deepEqual(
		invalidModulePaths([
			"mcp/published-config.js",
			"mcp/account-reads.js",
			"mcp/account-read-helpers.js",
			"mcp/high-impact-approval.js",
			"mcp/publishedConfig.js",
			"mcp/account_reads.js",
			"_deps/ABC123.js",
		]),
		[
			"mcp/published-config.js",
			"mcp/account-reads.js",
			"mcp/account-read-helpers.js",
			"mcp/high-impact-approval.js",
		]
	);
});

test("entry selection includes helper modules but excludes tests, generated bindings and config", () => {
	for (const path of [
		"mcp/published-config.ts",
		"mcp/account-read-helpers.ts",
		"mcp/crypto.ts",
		"http.ts",
	]) {
		assert.equal(isRuntimeEntry(path), true, path);
	}
	for (const path of [
		"mcp/account-reads.test.ts",
		"auth.config.ts",
		"schema.ts",
		"_generated/api.js",
		"mcp/.hidden.ts",
		"mcp/#temp.ts",
		"notes.md",
	]) {
		assert.equal(isRuntimeEntry(path), false, path);
	}
});

test("manual references must resolve an emitted module and export after renaming", () => {
	const modules = new Map([
		["mcp/publishedConfig.js", new Set(["get"])],
		["mcp/highImpactApproval.js", new Set(["get", "approve", "deny"])],
	]);
	assert.equal(
		validateFunctionReferences(
			'makeFunctionReference("mcp/publishedConfig:get")',
			modules,
			"fixture.ts"
		),
		1
	);
	for (const ref of [
		"mcp/published-config:get",
		"mcp/high-impact-approval:approve",
		"mcp/highImpactApproval:missing",
	]) {
		assert.throws(
			() =>
				validateFunctionReferences(
					`makeFunctionReference("${ref}")`,
					modules,
					"fixture.ts"
				),
			UNRESOLVED_REFERENCE
		);
	}
});

test("the complete current backend bundles with runtime-valid module names, including private/helper and Node modules", async () => {
	const result = await checkRuntimeBundle();
	assert.ok(result.modules > 100);
	assert.ok(result.references > 50);
});
