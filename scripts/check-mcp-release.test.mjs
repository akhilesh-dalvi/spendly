import assert from "node:assert/strict";
import { test } from "node:test";
import { releaseChecks, runReleaseChecks } from "./check-mcp-release.mjs";

const quiet = { error: () => undefined, info: () => undefined };
const EXTERNAL_ACTION = /^(?:deploy|dev|publish|push|install|dlx|--env-file)$/u;

test("runs a fixed non-shell local verification plan with no provider, deployment or publication command", () => {
	const calls = [];
	assert.equal(
		runReleaseChecks((command, args, options) => {
			calls.push({ args, command, options });
			return { status: 0 };
		}, quiet),
		0
	);
	assert.equal(calls.length, releaseChecks.length);
	for (const [index, call] of calls.entries()) {
		assert.equal(call.command, releaseChecks[index].command);
		assert.deepEqual(call.args, releaseChecks[index].args);
		assert.equal(call.options.shell, false);
		assert.equal(call.options.stdio, "inherit");
		assert.equal("env" in call.options, false);
		assert.ok(!call.args.some((arg) => EXTERNAL_ACTION.test(arg)));
		assert.ok(["node", "pnpm", "git"].includes(call.command));
	}
});
test("stops at the first failing local check rather than claiming success", () => {
	let calls = 0;
	assert.equal(
		runReleaseChecks(() => {
			calls += 1;
			return { status: calls === 3 ? 2 : 0 };
		}, quiet),
		1
	);
	assert.equal(calls, 3);
});
test("treats process launch errors and signals as failures without running later checks", () => {
	for (const result of [
		{ status: null },
		{ error: new Error("fixture-only launch failure"), status: null },
	]) {
		let calls = 0;
		assert.equal(
			runReleaseChecks(() => {
				calls += 1;
				return result;
			}, quiet),
			1
		);
		assert.equal(calls, 1);
	}
});
test("failure diagnostics do not echo launch errors or claim acceptance", () => {
	const messages = [];
	const info = (message) => messages.push(message);
	const error = (message) => messages.push(message);
	assert.equal(
		runReleaseChecks(
			() => ({ error: new Error("fixture-secret-never-print"), status: null }),
			{ error, info }
		),
		1
	);
	const output = messages.join("");
	assert.ok(!output.includes("fixture-secret-never-print"));
	assert.ok(!output.includes("Local MCP checks passed"));
	assert.ok(output.includes("No rollout or acceptance recorded"));
});

test("includes capability validation, real regression suites, types, lint and a non-deploying edge bundle", () => {
	const commands = releaseChecks.map(({ command, args }) =>
		[command, ...args].join(" ")
	);
	for (const expected of [
		"scripts/check-mcp-coverage.mjs",
		"scripts/check-mcp-coverage.test.mjs",
		"scripts/check-mcp-directory.mjs",
		"scripts/check-mcp-directory.test.mjs",
		"scripts/mcp-auth-prototype.test.mjs",
		"packages/backend test:once",
		"packages/backend check-types",
		"apps/web test",
		"apps/cli test",
		"apps/cli check-types",
		"apps/web/tsconfig.json",
		"knip:check",
		"biome check",
		"scripts/check-mcp-runtime-bundle.mjs",
		"scripts/check-mcp-runtime-bundle.test.mjs",
		"git diff --check",
	]) {
		assert.ok(
			commands.some((command) => command.includes(expected)),
			expected
		);
	}
});
