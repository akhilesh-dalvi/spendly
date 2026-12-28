import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

// Static tooling may import this config. Default only to the isolated local fixture;
// external staging mutations always require the explicit mode and guards below.
const mode = process.env.SPENDLY_BROWSER_QA ?? "local";
if (mode !== "local" && mode !== "staging") {
	throw new Error(
		"Use test:browser or test:browser:staging with explicit QA configuration."
	);
}
let stagingOrigin: string | undefined;
if (mode === "staging") {
	stagingOrigin = process.env.SPENDLY_QA_ORIGIN;
	const hostname = stagingOrigin ? new URL(stagingOrigin).hostname : "";
	if (
		!(
			process.env.SPENDLY_QA_ALLOW_MUTATIONS === "yes" &&
			/^(localhost|127\.0\.0\.1)$|(^|[.-])(staging|preview)([.-]|$)/i.test(
				hostname
			) &&
			process.env.SPENDLY_QA_AUTH_STATE &&
			process.env.SPENDLY_QA_SECOND_AUTH_STATE &&
			process.env.SPENDLY_QA_CONVEX_URL &&
			process.env.SPENDLY_QA_CLI_TOKEN
		)
	) {
		throw new Error(
			"Staging QA requires a nonproduction staging/preview origin, mutation acknowledgement, two auth states, staging Convex URL and staging CLI token. No tests are silently skipped."
		);
	}
}

export default defineConfig({
	forbidOnly: true,
	fullyParallel: false,
	outputDir: join(tmpdir(), "spendly-browser-qa-results"),
	projects:
		mode === "local"
			? [
					{
						name: "local",
						testMatch: "analytics.spec.ts",
						use: { baseURL: "http://127.0.0.1:4179" },
					},
				]
			: [
					{
						name: "staging",
						testMatch: "staging.spec.ts",
						use: { baseURL: stagingOrigin },
					},
				],
	reporter: "list",
	retries: 0,
	testDir: "./e2e",
	use: {
		browserName: "chromium",
		// Full Chromium's new headless mode does not advertise HeadlessChrome client hints.
		channel: "chromium",
		// QA only: the pinned SDK also drops navigator.webdriver automation.
		launchOptions: {
			args: ["--disable-blink-features=AutomationControlled"],
			executablePath:
				mode === "local"
					? process.env.SPENDLY_QA_BROWSER_EXECUTABLE
					: undefined,
		},
		screenshot: "off",
		trace: "off",
		// PostHog intentionally filters HeadlessChrome as a bot. Exercise normal-user capture.
		userAgent:
			"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36",
		video: "off",
	},
	webServer:
		mode === "local"
			? {
					command: "pnpm test:browser:server",
					reuseExistingServer: false,
					url: "http://127.0.0.1:4179",
				}
			: undefined,
	workers: 1,
});
