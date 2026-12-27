import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Fixed local checks only. No production target, credentials, publication or acceptance mutation. */
export const releaseChecks = [
	{
		args: ["scripts/check-mcp-coverage.mjs"],
		command: "node",
		name: "Capability and baseline coverage",
	},
	{
		args: ["scripts/check-mcp-directory.mjs"],
		command: "node",
		name: "Directory preparation (never submission readiness)",
	},
	{
		args: [
			"--test",
			"scripts/check-mcp-coverage.test.mjs",
			"scripts/check-mcp-directory.test.mjs",
			"scripts/check-mcp-release.test.mjs",
			"scripts/check-mcp-runtime-bundle.test.mjs",
			"scripts/mcp-auth-prototype.test.mjs",
		],
		command: "node",
		name: "Release checker and authentication prototype regressions",
	},
	{
		args: ["--dir", "packages/backend", "test:once"],
		command: "pnpm",
		name: "Backend regression tests",
	},
	{
		args: ["--dir", "packages/backend", "check-types"],
		command: "pnpm",
		name: "Backend types",
	},
	{
		args: ["--dir", "apps/web", "test"],
		command: "pnpm",
		name: "Web regression tests",
	},
	{
		args: ["exec", "tsc", "--noEmit", "-p", "apps/web/tsconfig.json"],
		command: "pnpm",
		name: "Web types without Next environment loading",
	},
	{
		args: ["--dir", "apps/cli", "test"],
		command: "pnpm",
		name: "CLI regression tests",
	},
	{
		args: ["--dir", "apps/cli", "check-types"],
		command: "pnpm",
		name: "CLI types",
	},
	{
		args: ["knip:check"],
		command: "pnpm",
		name: "Unused code and configuration",
	},
	{
		args: [
			"exec",
			"biome",
			"check",
			"--no-errors-on-unmatched",
			"packages/backend/convex/mcp",
			"scripts/check-mcp-release.mjs",
			"scripts/check-mcp-release.test.mjs",
			"scripts/check-mcp-runtime-bundle.mjs",
			"scripts/check-mcp-runtime-bundle.test.mjs",
			"scripts/check-mcp-coverage.mjs",
			"scripts/check-mcp-coverage.test.mjs",
			"scripts/check-mcp-directory.mjs",
			"scripts/check-mcp-directory.test.mjs",
			"docs/mcp/directory/draft.json",
			"apps/web/src/proxy.ts",
			"apps/web/src/lib/mcp-public-info.test.ts",
			"docs/mcp/capabilities.json",
			"apps/web/src/app/(app)/mcp/page.tsx",
			"apps/web/src/lib/mcp-help.test.ts",
			"apps/web/vitest.config.mts",
			"package.json",
			"knip.jsonc",
		],
		command: "pnpm",
		name: "MCP formatting and lint",
	},
	{
		args: ["scripts/check-mcp-runtime-bundle.mjs"],
		command: "node",
		name: "Convex runtime module paths, bundles and MCP references",
	},
	{ args: ["diff", "--check"], command: "git", name: "Tracked whitespace" },
];
export function runReleaseChecks(
	run = spawnSync,
	report = {
		error: (message) => process.stderr.write(message),
		info: (message) => process.stdout.write(message),
	}
) {
	const cwd = fileURLToPath(new URL("../", import.meta.url));
	for (const step of releaseChecks) {
		report.info(`\nLocal MCP check: ${step.name}\n`);
		const result = run(step.command, step.args, {
			cwd,
			shell: false,
			stdio: "inherit",
		});
		if (result.error || result.status !== 0) {
			// Do not stringify errors, command environments or captured output containing local details.
			report.error(
				`Local MCP check failed: ${step.name}. No rollout or acceptance recorded.\n`
			);
			return 1;
		}
	}
	report.info(
		"\nLocal MCP checks passed. NOT deployment, policy approval, signed-identity proof, actual ChatGPT/Claude verification or core-completion acceptance.\n"
	);
	return 0;
}
if (
	process.argv[1] &&
	fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
	if (process.argv.length === 2) {
		process.exitCode = runReleaseChecks();
	} else {
		process.stderr.write(
			"Usage: node scripts/check-mcp-release.mjs (local checks only; no arguments).\n"
		);
		process.exitCode = 1;
	}
}
