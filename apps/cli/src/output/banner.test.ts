import { describe, expect, it } from "vitest";
import { CLI_VERSION } from "../version.js";
import { renderStartupBanner, writeStartupBanner } from "./banner.js";

const ANSI_ESCAPE = "\u001b[";

describe("startup banner", () => {
	it.each([78, 80, undefined])(
		"places the details beside the wordmark at %s columns",
		(columns) => {
			const banner = renderStartupBanner({
				accessible: false,
				color: false,
				columns,
				environment: {},
			});

			expect(banner).toBe(
				[
					"",
					`   ____                 ____       Spendly CLI v${CLI_VERSION}`,
					"  / __/__  ___ ___  ___/ / /_ __   Track spending from your terminal",
					" _\\ \\/ _ \\/ -_) _ \\/ _  / / // /   spendly --help for all commands",
					"/___/ .__/\\__/_//_/\\_,_/_/\\_, /    https://spendly.akhileshdalvi.com/dashboard",
					"   /_/                   /___/     https://spendly.akhileshdalvi.com/docs/cli",
					"",
					"",
				].join("\n")
			);
		}
	);

	it.each([43, 77])("stacks the details at %i columns", (columns) => {
		const lines = renderStartupBanner({
			accessible: false,
			color: false,
			columns,
			environment: {},
		}).split("\n");

		expect(lines).toContain("  / __/__  ___ ___  ___/ / /_ __");
		expect(lines).toContain("Track spending from your terminal");
		expect(lines).toContain("https://spendly.akhileshdalvi.com/dashboard");
		expect(lines).toContain("https://spendly.akhileshdalvi.com/docs/cli");
		expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(
			columns
		);
	});

	it("applies ANSI styling when color is enabled and omits it when disabled", () => {
		const colored = renderStartupBanner({
			accessible: false,
			color: true,
			columns: 80,
			environment: {},
		});
		const plain = renderStartupBanner({
			accessible: false,
			color: false,
			columns: 80,
			environment: {},
		});

		expect(colored).toContain("\u001b[1m");
		expect(colored).toContain("\u001b[2m");
		expect(colored).toContain("\u001b[0m");
		expect(plain).not.toContain(ANSI_ESCAPE);
	});

	it.each([
		{
			accessible: true,
			columns: 80,
			environment: {},
			reason: "accessible mode",
		},
		{
			accessible: false,
			columns: 80,
			environment: { TERM: "dumb" },
			reason: "TERM=dumb",
		},
		{
			accessible: false,
			columns: 42,
			environment: {},
			reason: "narrow terminal",
		},
	])(
		"uses a compact plain header in $reason",
		({ accessible, columns, environment }) => {
			const banner = renderStartupBanner({
				accessible,
				color: false,
				columns,
				environment,
			});

			expect(banner).toContain(
				"Spendly CLI - Track and manage Spendly data from the command line"
			);
			expect(banner).toContain(
				"Docs: https://spendly.akhileshdalvi.com/docs/cli"
			);
			expect(banner).not.toContain("/ __/__  ___ ___  ___/ / /_ __");
		}
	);

	it.each([
		{ accessible: true, environment: {}, reason: "accessible mode" },
		{
			accessible: false,
			environment: { TERM: "dumb" },
			reason: "TERM=dumb",
		},
	])(
		"omits ANSI styling in $reason even when color is enabled",
		({ accessible, environment }) => {
			const banner = renderStartupBanner({
				accessible,
				color: true,
				columns: 80,
				environment,
			});

			expect(banner).toContain("Spendly CLI - ");
			expect(banner).not.toContain(ANSI_ESCAPE);
		}
	);

	it("writes using the output stream columns", () => {
		let written = "";
		writeStartupBanner({
			accessible: false,
			color: false,
			environment: {},
			output: {
				columns: 24,
				write: (value) => {
					written += value;
				},
			},
		});

		expect(written).toContain("Spendly CLI - Track and manage Spendly data");
		expect(written).not.toContain("/ __/__  ___ ___  ___/ / /_ __");
	});
});
