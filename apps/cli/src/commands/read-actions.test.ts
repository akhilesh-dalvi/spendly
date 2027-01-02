import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { runCli } from "../cli.js";
import type { RuntimeConfig } from "../config.js";
import {
	accountSchema,
	expensePageSchema,
	tagSchema,
	transactionPageSchema,
} from "../domain/read-schemas.js";
import { CLI_EXIT_CODE, CliError } from "../errors.js";
import type { BackendQuery, CliRuntime } from "../runtime.js";

const developmentConfig: RuntimeConfig = {
	authReady: true,
	clientId: "client-id",
	convexUrl: "https://example.convex.cloud",
	environment: "development",
	issuer: "https://issuer.example",
	webUrl: "http://localhost:3001",
};

const readFixture = (name: string): unknown =>
	JSON.parse(
		readFileSync(
			new URL(`../../test/fixtures/${name}.json`, import.meta.url),
			"utf8"
		)
	);

const AGENT_LEDGER_SOURCE = /transaction-lunch +Spendly CLI \(agent-marked\)/u;
const MCP_LEDGER_SOURCE = /transaction-mcp +Spendly MCP/u;
const WEB_LEDGER_SOURCE = /transaction-web +Web/u;
const LEGACY_LEDGER_SOURCE = /transaction-legacy +Unknown \(not recorded\)/u;

const contextFixture = readFixture("context");
const expensePageFixture = readFixture("expense-page");
const resourcesFixture = readFixture("resources") as Record<string, unknown>;
const accountsFixture = readFixture("accounts") as Record<string, unknown>;

const createTestRuntime = (backendQuery: BackendQuery, columns?: number) => {
	let stderr = "";
	let stdout = "";
	const runtime: CliRuntime = {
		backendQuery,
		developmentTools: false,
		environment: {},
		getConfig: () => developmentConfig,
		now: () => new Date("2026-09-02T12:00:00.000Z"),
		sleep: () => Promise.resolve(),
		stderr: {
			write: (value) => {
				stderr += value;
			},
		},
		stdout: {
			columns,
			write: (value) => {
				stdout += value;
			},
		},
		timeZone: () => "Asia/Kolkata",
	};
	return {
		getStderr: () => stderr,
		getStdout: () => stdout,
		runtime,
	};
};

const createFixtureQuery =
	(
		overrides: Record<string, unknown> = {},
		calls: Array<{ args: Readonly<Record<string, unknown>>; name: string }> = []
	): BackendQuery =>
	async <Result>(
		functionName: string,
		args: Readonly<Record<string, unknown>>
	): Promise<Result> => {
		calls.push({ args, name: functionName });
		const responses: Record<string, unknown> = {
			"cli/v1/accounts:get": (accountsFixture.accounts as unknown[])[0],
			"cli/v1/accounts:list": accountsFixture.accounts,
			"cli/v1/accounts:listTransactions": accountsFixture.transactions,
			"cli/v1/accountTypes:list": accountsFixture.accountTypes,
			"cli/v1/context:get": contextFixture,
			"cli/v1/expenses:get": (expensePageFixture as { items: unknown[] })
				.items[0],
			"cli/v1/expenses:list": expensePageFixture,
			"cli/v1/resources:getCurrentCycle": (
				resourcesFixture.cycles as unknown[]
			)[0],
			"cli/v1/resources:getSummary": resourcesFixture.summary,
			"cli/v1/resources:listCategories": resourcesFixture.categories,
			"cli/v1/resources:listCycles": resourcesFixture.cycles,
			"cli/v1/resources:listTags": resourcesFixture.tags,
			"cli/v1/resources:listTagsWithUsage": {
				complete: true,
				tags: tagSchema
					.array()
					.parse(resourcesFixture.tags)
					.map((tag) => ({ ...tag, usageCount: 1 })),
			},
			...overrides,
		};
		if (!(functionName in responses)) {
			throw new Error(`Unexpected query: ${functionName}`);
		}
		return await Promise.resolve(
			structuredClone(responses[functionName]) as Result
		);
	};

const comparisonTotals = /Cycle totals +3\.00 \/ 10\.00 +0\.00 \/ no plan/u;
const comparisonMerged = /Transit +3\.00 \/ 10\.00 \[2 merged, 1 hidden\] +—/u;

const travelRow = /Travel +2 +#14b8a6 +type-travel/u;
const unusedRow = /Unused +0 +— +type-unused/u;

const errandsTagRow = /Errands +0 +Unused +tag-errands/u;
const travelTagRow = /Travel +3 +In use +tag-travel/u;
const unknownTagRow = /Errands +— +Unknown +tag-errands/u;

describe("tags list", () => {
	const args = ["tags", "list"];
	const route = "cli/v1/resources:listTagsWithUsage";
	const tags = [
		{
			createdAt: "2026-01-12T10:00:00.000Z",
			id: "tag-errands",
			name: "Errands",
		},
		{ createdAt: "2026-01-13T10:00:00.000Z", id: "tag-travel", name: "Travel" },
	];
	const withCounts = tags.map((tag, index) => ({
		...tag,
		usageCount: index * 3,
	}));
	const complete = { complete: true, tags: withCounts };
	const incomplete = {
		complete: false,
		tags: tags.map((tag) => ({ ...tag, usageCount: null })),
	};

	it("shows both the default table and opt-in JSON examples in help", async () => {
		const test = createTestRuntime(createFixtureQuery());
		expect(await runCli([...args, "--help"], test.runtime)).toBe(
			CLI_EXIT_CODE.success
		);
		expect(test.getStdout()).toContain("Default: spendly tags list\n");
		expect(test.getStdout()).toContain(
			"spendly tags list --json --with-usage\n"
		);
		expect(test.getStderr()).toBe("");
	});

	it("shows exact expense counts, statuses, and IDs by default", async () => {
		const test = createTestRuntime(createFixtureQuery({ [route]: complete }));
		expect(await runCli(args, test.runtime)).toBe(CLI_EXIT_CODE.success);
		expect(test.getStdout()).toMatch(errandsTagRow);
		expect(test.getStdout()).toMatch(travelTagRow);
		expect(test.getStderr()).toBe("");
	});

	it.each([
		{
			expectedRoute: "cli/v1/resources:listTags",
			expectedTags: tags,
			extraFlags: [],
		},
		{
			expectedRoute: route,
			expectedTags: withCounts,
			extraFlags: ["--with-usage"],
		},
	])(
		"returns the requested JSON contract with $extraFlags",
		async ({ extraFlags, expectedRoute, expectedTags }) => {
			const calls: Array<{
				args: Readonly<Record<string, unknown>>;
				name: string;
			}> = [];
			const test = createTestRuntime(
				createFixtureQuery(
					{ [route]: complete, "cli/v1/resources:listTags": tags },
					calls
				)
			);
			expect(
				await runCli(
					[...args, "--json", "--non-interactive", ...extraFlags],
					test.runtime
				)
			).toBe(CLI_EXIT_CODE.success);
			expect(calls).toEqual([{ args: {}, name: expectedRoute }]);
			expect(JSON.parse(test.getStdout())).toEqual({
				data: expectedTags,
				meta: {},
				schemaVersion: 1,
			});
			expect(test.getStderr()).toBe("");
		}
	);

	it("keeps tags visible without claiming they are unused after an incomplete scan", async () => {
		const test = createTestRuntime(createFixtureQuery({ [route]: incomplete }));
		expect(await runCli(args, test.runtime)).toBe(CLI_EXIT_CODE.success);
		expect(test.getStdout()).toMatch(unknownTagRow);
		expect(test.getStdout()).toContain("Expense scan limit reached.");
		expect(test.getStdout()).not.toContain("Unused");
	});

	it("fails instead of returning partial data when JSON requests exact usage", async () => {
		const test = createTestRuntime(createFixtureQuery({ [route]: incomplete }));
		expect(
			await runCli([...args, "--json", "--with-usage"], test.runtime)
		).toBe(CLI_EXIT_CODE.internal);
		expect(JSON.parse(test.getStdout())).toEqual({
			error: {
				code: "RESOURCE_LIMIT_EXCEEDED",
				details: {},
				message: expect.stringContaining("Omit --with-usage"),
				retryable: false,
			},
			schemaVersion: 1,
		});
		expect(test.getStderr()).toBe("");
	});

	it("explains an empty tag list without showing a limit warning", async () => {
		const test = createTestRuntime(
			createFixtureQuery({ [route]: { complete: true, tags: [] } })
		);
		expect(await runCli(args, test.runtime)).toBe(CLI_EXIT_CODE.success);
		expect(test.getStdout()).toBe(
			"No tags yet. Expenses can continue without tags.\n"
		);
	});
});

describe("category-types list", () => {
	const args = ["category-types", "list"];
	const route = "cli/v1/resources:listCategoryTypes";
	const types = [
		{ color: "#14b8a6", id: "type-travel", name: "Travel", usageCount: 2 },
		{ color: null, id: "type-unused", name: "Unused", usageCount: 0 },
	];

	it("shows the scope, exact counts and copyable IDs in human output", async () => {
		const test = createTestRuntime(createFixtureQuery({ [route]: types }));
		expect(await runCli(args, test.runtime)).toBe(CLI_EXIT_CODE.success);
		expect(test.getStdout()).toContain(
			"across all cycles (including hidden categories)"
		);
		expect(test.getStdout()).toMatch(travelRow);
		expect(test.getStdout()).toMatch(unusedRow);
		expect(test.getStderr()).toBe("");
	});

	it("returns versioned JSON with no cycle lookup or additional requests", async () => {
		const calls: Array<{
			args: Readonly<Record<string, unknown>>;
			name: string;
		}> = [];
		const test = createTestRuntime(
			createFixtureQuery({ [route]: types }, calls)
		);
		expect(
			await runCli([...args, "--json", "--non-interactive"], test.runtime)
		).toBe(CLI_EXIT_CODE.success);
		expect(calls).toEqual([{ args: {}, name: route }]);
		expect(JSON.parse(test.getStdout())).toEqual({
			data: types,
			meta: {},
			schemaVersion: 1,
		});
	});

	it("explains an empty category type list", async () => {
		const test = createTestRuntime(createFixtureQuery({ [route]: [] }));
		expect(await runCli(args, test.runtime)).toBe(CLI_EXIT_CODE.success);
		expect(test.getStdout()).toBe("No category types yet.\n");
	});
});

describe("cycles list by status", () => {
	const command = ["cycles", "list"];
	const route = "cli/v1/resources:listCycles";
	const cycles = (
		[
			["November", "2026-11-01", "2026-12-01"],
			["October", "2026-10-01", "2026-11-01"],
			["September", "2026-09-01", "2026-10-01"],
		] as const
	).map(([name, startDate, endDateExclusive]) => ({
		createdAt: "2026-08-12T10:00:00.000Z",
		endDateExclusive,
		id: `cycle-${name.toLowerCase()}`,
		name,
		startDate,
	}));
	const fixture = (rows = cycles) => {
		const calls: Array<{
			args: Readonly<Record<string, unknown>>;
			name: string;
		}> = [];
		return {
			calls,
			...createTestRuntime(createFixtureQuery({ [route]: rows }, calls)),
		};
	};

	it.each([
		["upcoming", "2026-08-31", cycles],
		["current", "2026-09-01", [cycles[2]]],
		["current", "2026-09-30", [cycles[2]]],
		["current", "2026-10-01", [cycles[1]]],
		["past", "2026-10-01", [cycles[2]]],
		["past", "2026-12-01", cycles],
	] as const)(
		"lists %s cycles as of %s in backend order",
		async (status, date, expected) => {
			const test = fixture();
			expect(
				await runCli(
					[...command, "--status", status, "--date", date, "--json"],
					test.runtime
				)
			).toBe(0);
			expect(JSON.parse(test.getStdout())).toEqual({
				data: expected,
				meta: {
					date,
					dateSource: "explicit",
					status,
					timezone: "Asia/Kolkata",
				},
				schemaVersion: 1,
			});
			expect(test.calls).toEqual([{ args: {}, name: route }]);
		}
	);

	it.each([
		{ date: "2026-09-30", dateSource: "local_default", flags: [], index: 2 },
		{
			date: "2026-10-01",
			dateSource: "explicit",
			flags: ["--date", "2026-10-01"],
			index: 1,
		},
	])(
		"uses the computer's date unless explicitly overridden ($dateSource)",
		async ({ flags, date, dateSource, index }) => {
			const test = fixture();
			test.runtime.now = () => new Date("2026-10-01T03:00:00.000Z");
			test.runtime.timeZone = () => "America/Los_Angeles";
			expect(
				await runCli(
					[...command, "--status", "current", ...flags, "--json"],
					test.runtime
				)
			).toBe(0);
			expect(JSON.parse(test.getStdout())).toEqual({
				data: [cycles[index]],
				meta: {
					date,
					dateSource,
					status: "current",
					timezone: "America/Los_Angeles",
				},
				schemaVersion: 1,
			});
		}
	);

	it.each([
		{ flags: ["--status", "future"], message: "current, upcoming, past" },
		{ flags: ["--date", "2026-10-01"], message: "--date requires --status" },
		{
			flags: ["--status", "past", "--date", "10/01/2026"],
			message: "YYYY-MM-DD",
		},
		{
			flags: ["--status", "past", "--date", "2026-02-30"],
			message: "The date is invalid",
		},
		{ flags: ["--status", "past", "--date", ""], message: "YYYY-MM-DD" },
		{
			flags: ["--status", "past"],
			message: "Unable to detect the local timezone; provide --date YYYY-MM-DD",
		},
	])(
		"rejects invalid input before sign-in or a backend read ($flags)",
		async ({ flags, message }) => {
			const test = fixture();
			test.runtime.timeZone = () => undefined;
			test.runtime.getConfig = () => {
				throw new Error("configuration must not be used for invalid input");
			};
			expect(await runCli([...command, ...flags], test.runtime)).toBe(
				CLI_EXIT_CODE.invalidInput
			);
			expect(test.getStderr()).toContain(message);
			expect(test.calls).toEqual([]);
		}
	);

	it("keeps unfiltered JSON byte-for-byte and never resolves a date without flags", async () => {
		const test = fixture();
		let timezoneChecks = 0;
		test.runtime.timeZone = () => {
			timezoneChecks += 1;
		};
		expect(await runCli([...command, "--json"], test.runtime)).toBe(0);
		expect(test.getStdout()).toBe(
			`${JSON.stringify({ data: cycles, meta: {}, schemaVersion: 1 })}\n`
		);
		expect(test.calls).toEqual([{ args: {}, name: route }]);
		expect(timezoneChecks).toBe(0);
	});

	it("uses an explicit date without a timezone and adds only a plain heading to the table", async () => {
		const plain = fixture();
		const filtered = fixture();
		filtered.runtime.timeZone = () => undefined;
		const flags = ["--status", "upcoming", "--date", "2026-08-31"];
		expect(await runCli(command, plain.runtime)).toBe(0);
		expect(await runCli([...command, ...flags], filtered.runtime)).toBe(0);
		expect(plain.getStdout()).toContain("NAME       DATES           ID");
		expect(filtered.getStdout()).toBe(
			`Upcoming cycles as of 2026-08-31\n\n${plain.getStdout()}`
		);

		const json = fixture();
		json.runtime.timeZone = () => undefined;
		expect(await runCli([...command, ...flags, "--json"], json.runtime)).toBe(
			0
		);
		expect(JSON.parse(json.getStdout())).toEqual({
			data: cycles,
			meta: {
				date: "2026-08-31",
				dateSource: "explicit",
				status: "upcoming",
				timezone: null,
			},
			schemaVersion: 1,
		});
	});

	it.each([
		{ message: "No expense cycles are configured.", rows: [] },
		{ message: "No upcoming cycles as of 2026-11-01.", rows: cycles },
	])(
		"distinguishes empty cycle results: $message",
		async ({ rows, message }) => {
			const human = fixture(rows);
			const json = fixture(rows);
			const flags = [
				...command,
				"--status",
				"upcoming",
				"--date",
				"2026-11-01",
			];
			expect(await runCli(flags, human.runtime)).toBe(0);
			expect(human.getStdout()).toBe(`${message}\n`);
			expect(await runCli([...flags, "--json"], json.runtime)).toBe(0);
			expect(JSON.parse(json.getStdout())).toEqual({
				data: [],
				meta: {
					date: "2026-11-01",
					dateSource: "explicit",
					status: "upcoming",
					timezone: "Asia/Kolkata",
				},
				schemaVersion: 1,
			});
		}
	);

	it("passes through a cycle limit error without reporting an empty result", async () => {
		const message = "The request exceeds the supported resource limit";
		const test = createTestRuntime((name, args) => {
			expect(name).toBe(route);
			expect(args).toEqual({});
			return Promise.reject(new CliError("RESOURCE_LIMIT_EXCEEDED", message));
		});
		expect(await runCli([...command, "--status", "past"], test.runtime)).toBe(
			CLI_EXIT_CODE.internal
		);
		expect(test.getStdout()).toBe("");
		expect(test.getStderr()).toContain(message);
		expect(test.getStderr()).not.toContain("No expense cycles");
	});

	it("explains status, the default timezone, and the exclusive end date in help", async () => {
		const test = fixture();
		expect(await runCli([...command, "--help"], test.runtime)).toBe(0);
		const help = test.getStdout();
		expect(help).toContain("spendly cycles list --status upcoming");
		expect(help).toContain("--date <date>");
		expect(help).toContain("requires --status");
		expect(help).toContain("today in this computer's timezone");
		expect(help).toContain("A cycle's start day counts; its end day does not.");
		expect(test.calls).toEqual([]);
	});
});

describe("cycle comparison", () => {
	const flags = [
		"cycles",
		"compare",
		"--cycle-id",
		"cycle-oct",
		"--cycle-id",
		"cycle-sep",
	];
	const response = {
		currency: "USD",
		cycles: [
			{
				endDateExclusive: "2026-11-01",
				id: "cycle-oct",
				name: "October",
				planned: 10,
				spent: 3,
				startDate: "2026-10-01",
			},
			{
				endDateExclusive: "2026-10-01",
				id: "cycle-sep",
				name: "September",
				planned: null,
				spent: 0,
				startDate: "2026-09-01",
			},
		],
		rows: [
			{
				cells: [
					{
						categories: [
							{ hidden: true, id: "one" },
							{ hidden: false, id: "two" },
						],
						planned: 10,
						spent: 3,
					},
					null,
				],
				kind: "category",
				name: "Transit",
			},
		],
	};
	const fixtures = { "cli/v1/cycles:compare": response };

	it("issues one read in flag order and returns structured assumptions and amounts without prompts", async () => {
		const calls: Array<{
			args: Readonly<Record<string, unknown>>;
			name: string;
		}> = [];
		const setup = createTestRuntime(createFixtureQuery(fixtures, calls));
		expect(
			await runCli([...flags, "--json", "--non-interactive"], setup.runtime)
		).toBe(CLI_EXIT_CODE.success);
		expect(calls).toEqual([
			{
				args: { cycleIds: ["cycle-oct", "cycle-sep"] },
				name: "cli/v1/cycles:compare",
			},
		]);
		expect(JSON.parse(setup.getStdout())).toEqual({
			data: response,
			meta: { currency: "USD", currencyBasis: "preferred" },
			schemaVersion: 1,
		});
		expect(setup.getStderr()).toBe("");
	});

	it("distinguishes a missing category from no plan and explains the currency assumption", async () => {
		const setup = createTestRuntime(createFixtureQuery(fixtures));
		expect(await runCli(flags, setup.runtime)).toBe(CLI_EXIT_CODE.success);
		const stdout = setup.getStdout();
		expect(stdout).toContain(
			"Amounts shown in preferred currency (USD). No conversion."
		);
		expect(stdout).toContain("Cycle 1: October (Oct 1-31, 2026)");
		expect(stdout).toContain("Cycle 2: September (Sep 1-30, 2026)");
		expect(stdout).toMatch(comparisonTotals);
		expect(stdout).toMatch(comparisonMerged);
	});

	it.each([
		["--cycle-id", "cycle-sep"],
		["--cycle-id", "cycle-sep", "--cycle-id", "cycle-sep"],
		[
			...Array.from({ length: 6 }, (_, index) => [
				"--cycle-id",
				`cycle-${index}`,
			]).flat(),
		],
	])(
		"rejects an invalid cycle selection before requesting data (%j)",
		async (...cycleFlags) => {
			const backend = createFixtureQuery();
			const calls: string[] = [];
			const setup = createTestRuntime(async (name, args) => {
				calls.push(name);
				return await backend(name, args);
			});
			expect(
				await runCli(
					["cycles", "compare", ...cycleFlags, "--json"],
					setup.runtime
				)
			).not.toBe(CLI_EXIT_CODE.success);
			expect(calls).toEqual([]);
			expect(JSON.parse(setup.getStdout())).toMatchObject({
				error: {
					code: "INVALID_INPUT",
					message: expect.stringContaining("2 to 5 distinct"),
				},
			});
		}
	);

	it("explains the currency assumption in command help", async () => {
		const setup = createTestRuntime(createFixtureQuery());
		expect(await runCli(["cycles", "compare", "--help"], setup.runtime)).toBe(
			CLI_EXIT_CODE.success
		);
		expect(setup.getStdout()).toContain(
			"Amounts are displayed in the preferred currency without conversion."
		);
	});

	it("uses the preferred currency without a flag and does not offer a guided comparison", async () => {
		const setup = createTestRuntime(createFixtureQuery(fixtures));
		expect(await runCli([...flags, "--json"], setup.runtime)).toBe(
			CLI_EXIT_CODE.success
		);
		expect(JSON.parse(setup.getStdout())).toMatchObject({
			meta: { currency: "USD", currencyBasis: "preferred" },
		});
		const interactive = createTestRuntime(createFixtureQuery());
		expect(
			await runCli([...flags, "--interactive"], interactive.runtime)
		).not.toBe(CLI_EXIT_CODE.success);
		expect(interactive.getStderr()).toContain(
			"Cycle comparison requires flags"
		);
	});
});

describe("account action origin", () => {
	const [account] = accountSchema.array().parse(accountsFixture.accounts);
	const flags = ["accounts", "get", "account-wallet"];

	it.each([
		[{ basis: "last_modified", origin: "web" }, "Web"],
		[{ basis: "last_modified", origin: "mcp" }, "Spendly MCP"],
		[
			{ basis: "creation_fallback", origin: "cli" },
			"Spendly CLI (creation fallback)",
		],
		[
			{ basis: "creation_fallback", origin: "mcp" },
			"Spendly MCP (creation fallback)",
		],
		[null, "Unknown (not recorded)"],
	])("prints opted-in account provenance %j", async (actionSource, label) => {
		const calls: Array<{
			args: Readonly<Record<string, unknown>>;
			name: string;
		}> = [];
		const backend = createFixtureQuery(
			{ "cli/v1/accounts:get": { ...account, actionSource } },
			calls
		);
		const human = createTestRuntime(backend);
		expect(await runCli([...flags, "--with-source"], human.runtime)).toBe(
			CLI_EXIT_CODE.success
		);
		expect(human.getStdout()).toContain(`Recorded action source: ${label}\n`);
		const json = createTestRuntime(backend);
		expect(
			await runCli([...flags, "--with-source", "--json"], json.runtime)
		).toBe(CLI_EXIT_CODE.success);
		expect(JSON.parse(json.getStdout())).toEqual({
			data: { ...account, actionSource },
			meta: {},
			schemaVersion: 1,
		});
		expect(calls.filter((call) => call.name === "cli/v1/accounts:get")).toEqual(
			Array.from({ length: 2 }, () => ({
				args: { accountId: "account-wallet", withSource: true },
				name: "cli/v1/accounts:get",
			}))
		);
	});

	it("omits origin by default", async () => {
		const human = createTestRuntime(createFixtureQuery());
		expect(await runCli(flags, human.runtime)).toBe(CLI_EXIT_CODE.success);
		expect(human.getStdout()).toContain("Revision: 3\n");
		expect(human.getStdout()).not.toContain("Recorded action source");
		const json = createTestRuntime(createFixtureQuery());
		expect(await runCli([...flags, "--json"], json.runtime)).toBe(
			CLI_EXIT_CODE.success
		);
		expect(JSON.parse(json.getStdout())).toEqual({
			data: account,
			meta: {},
			schemaVersion: 1,
		});
	});
});

describe("ledger action origin", () => {
	const page = transactionPageSchema.parse(accountsFixture.transactions);
	const flags = ["accounts", "transactions", "account-wallet"];

	it("renders per-entry provenance and retains it in the next-page command", async () => {
		const [transaction] = page.items;
		const items = [
			{
				...transaction,
				actionSource: { basis: "recorded", origin: "cli_agent" },
			},
			{
				...transaction,
				actionSource: { basis: "recorded", origin: "web" },
				id: "transaction-web",
			},
			{
				...transaction,
				actionSource: { basis: "recorded", origin: "mcp" },
				id: "transaction-mcp",
			},
			{ ...transaction, actionSource: null, id: "transaction-legacy" },
		];
		const calls: Array<{
			args: Readonly<Record<string, unknown>>;
			name: string;
		}> = [];
		const backend = createFixtureQuery(
			{
				"cli/v1/accounts:listTransactions": {
					hasMore: true,
					items,
					nextCursor: "next cursor",
				},
			},
			calls
		);
		const human = createTestRuntime(backend, 140);
		const withSourceFlags = [...flags, "--limit", "4", "--with-source"];
		expect(await runCli(withSourceFlags, human.runtime)).toBe(
			CLI_EXIT_CODE.success
		);
		const output = human.getStdout();
		expect(output).toContain("RECORDED VIA");
		expect(output).toMatch(AGENT_LEDGER_SOURCE);
		expect(output).toMatch(WEB_LEDGER_SOURCE);
		expect(output).toMatch(MCP_LEDGER_SOURCE);
		expect(output).toMatch(LEGACY_LEDGER_SOURCE);
		expect(output).toContain(
			"Next page: spendly accounts transactions account-wallet --limit 4 --with-source --cursor 'next cursor'"
		);
		const json = createTestRuntime(backend);
		expect(
			await runCli(
				[...withSourceFlags, "--json", "--cursor", "previous"],
				json.runtime
			)
		).toBe(CLI_EXIT_CODE.success);
		expect(JSON.parse(json.getStdout())).toEqual({
			data: items,
			meta: {
				accountId: "account-wallet",
				hasMore: true,
				nextCursor: "next cursor",
				pageSize: 4,
			},
			schemaVersion: 1,
		});
		expect(
			calls
				.filter((call) => call.name === "cli/v1/accounts:listTransactions")
				.map((call) => call.args)
		).toEqual([
			{ accountId: "account-wallet", limit: 4, withSource: true },
			{
				accountId: "account-wallet",
				cursor: "previous",
				limit: 4,
				withSource: true,
			},
		]);
		expect(
			calls
				.filter((call) => call.name === "cli/v1/accounts:get")
				.map((call) => call.args)
		).toEqual([{ accountId: "account-wallet" }]);
	});

	it("omits row provenance by default", async () => {
		const human = createTestRuntime(createFixtureQuery());
		expect(await runCli(flags, human.runtime)).toBe(CLI_EXIT_CODE.success);
		expect(human.getStdout()).toContain("transaction-lunch");
		expect(human.getStdout()).not.toContain("RECORDED VIA");
		const json = createTestRuntime(createFixtureQuery());
		expect(await runCli([...flags, "--json"], json.runtime)).toBe(
			CLI_EXIT_CODE.success
		);
		expect(JSON.parse(json.getStdout())).toEqual({
			data: page.items,
			meta: {
				accountId: "account-wallet",
				hasMore: false,
				nextCursor: null,
				pageSize: 50,
			},
			schemaVersion: 1,
		});
	});
});

describe("expense action origin", () => {
	const [expense] = expensePageSchema.parse(expensePageFixture).items;
	const flags = ["expenses", "get", "expense-lunch"];

	it.each([
		[
			{ basis: "last_modified", origin: "cli_agent" },
			"Spendly CLI (agent-marked)",
		],
		[{ basis: "last_modified", origin: "web" }, "Web"],
		[
			{ basis: "creation_fallback", origin: "cli" },
			"Spendly CLI (creation fallback)",
		],
		[{ basis: "last_modified", origin: "mcp" }, "Spendly MCP"],
		[
			{ basis: "creation_fallback", origin: "mcp" },
			"Spendly MCP (creation fallback)",
		],
		[null, "Unknown (not recorded)"],
	])(
		"includes opted-in origin %j in terminal and JSON output",
		async (actionSource, label) => {
			const calls: Array<{
				args: Readonly<Record<string, unknown>>;
				name: string;
			}> = [];
			const backend = createFixtureQuery(
				{ "cli/v1/expenses:get": { ...expense, actionSource } },
				calls
			);
			const human = createTestRuntime(backend);
			expect(await runCli([...flags, "--with-source"], human.runtime)).toBe(
				CLI_EXIT_CODE.success
			);
			expect(human.getStdout()).toContain(`Recorded action source: ${label}\n`);
			expect(human.getStderr()).toBe("");

			const json = createTestRuntime(backend);
			expect(
				await runCli([...flags, "--with-source", "--json"], json.runtime)
			).toBe(CLI_EXIT_CODE.success);
			expect(JSON.parse(json.getStdout())).toEqual({
				data: { ...expense, actionSource },
				meta: {},
				schemaVersion: 1,
			});
			expect(json.getStderr()).toBe("");
			expect(calls).toEqual(
				Array.from({ length: 2 }, () => ({
					args: { expenseId: expense.id, withSource: true },
					name: "cli/v1/expenses:get",
				}))
			);
		}
	);

	it("keeps unflagged terminal and JSON output unchanged", async () => {
		const calls: Array<{
			args: Readonly<Record<string, unknown>>;
			name: string;
		}> = [];
		const backend = createFixtureQuery({}, calls);
		const human = createTestRuntime(backend);
		expect(await runCli(flags, human.runtime)).toBe(CLI_EXIT_CODE.success);
		expect(human.getStdout()).toContain("Revision: 2\n");
		expect(human.getStdout()).not.toContain("Recorded action source");

		const json = createTestRuntime(backend);
		expect(await runCli([...flags, "--json"], json.runtime)).toBe(
			CLI_EXIT_CODE.success
		);
		expect(JSON.parse(json.getStdout())).toEqual({
			data: expense,
			meta: {},
			schemaVersion: 1,
		});
		expect(calls).toEqual(
			Array.from({ length: 2 }, () => ({
				args: { expenseId: expense.id },
				name: "cli/v1/expenses:get",
			}))
		);
	});
});

describe("expense date filters", () => {
	it.each([
		["list", [], "--from"],
		["list", [], "--to"],
		["list", ["--search", "rail"], "--from"],
		["list", ["--search", "rail"], "--to"],
		["totals", [], "--from"],
		["totals", [], "--to"],
	] as const)(
		"rejects empty date bounds for %s %j %s before querying",
		async (command, filters, bound) => {
			const calls: Array<{
				args: Readonly<Record<string, unknown>>;
				name: string;
			}> = [];
			const setup = createTestRuntime(createFixtureQuery({}, calls));
			expect(
				await runCli(
					[
						"expenses",
						command,
						...filters,
						bound,
						"",
						"--json",
						"--non-interactive",
					],
					setup.runtime
				)
			).toBe(CLI_EXIT_CODE.invalidInput);
			expect(JSON.parse(setup.getStdout())).toMatchObject({
				error: { code: "INVALID_INPUT" },
			});
			expect(calls).toEqual([]);
		}
	);
});

describe("expense list sorting", () => {
	it.each([undefined, "newest", "oldest", "highest", "lowest"])(
		"preserves the expense data and sends only non-default sort %s",
		async (sort) => {
			const calls: Array<{
				args: Readonly<Record<string, unknown>>;
				name: string;
			}> = [];
			const setup = createTestRuntime(createFixtureQuery({}, calls));
			expect(
				await runCli(
					["expenses", "list", "--json", ...(sort ? ["--sort", sort] : [])],
					setup.runtime
				)
			).toBe(0);
			expect(calls).toEqual([
				{
					args: sort && sort !== "newest" ? { sort } : {},
					name: "cli/v1/expenses:list",
				},
			]);
			expect(JSON.parse(setup.getStdout())).toEqual({
				data: expensePageSchema.parse(expensePageFixture).items,
				meta: {
					hasMore: true,
					nextCursor: "cursor-next",
					pageSize: 50,
					...(sort ? { sort } : {}),
				},
				schemaVersion: 1,
			});
		}
	);

	it.each([
		["list", "biggest"],
		["totals", "highest"],
		["get", "oldest"],
	])("rejects unsupported sort on expenses %s", async (command, sort) => {
		const calls: Array<{
			args: Readonly<Record<string, unknown>>;
			name: string;
		}> = [];
		const setup = createTestRuntime(createFixtureQuery({}, calls));
		expect(
			await runCli(["expenses", command, "--sort", sort], setup.runtime)
		).toBe(CLI_EXIT_CODE.invalidInput);
		expect(calls).toEqual([]);
	});

	it.each([
		{ filters: [], sort: [], status: "Older expenses remain." },
		{
			filters: ["--from", "2026-09-01"],
			sort: [],
			status: "Older expenses remain.",
		},
		{
			filters: ["--uncategorized"],
			sort: ["--sort", "oldest"],
			status: "More expenses remain.",
		},
		{
			filters: [],
			sort: ["--sort", "newest"],
			status: "Older expenses remain.",
		},
	])(
		"shows the way forward from an empty expense page ($filters $sort)",
		async ({ filters, sort, status }) => {
			const setup = createTestRuntime(
				createFixtureQuery({
					"cli/v1/expenses:list": {
						hasMore: true,
						items: [],
						nextCursor: "next",
					},
				})
			);
			expect(
				await runCli(["expenses", "list", ...filters, ...sort], setup.runtime)
			).toBe(0);
			const output = setup.getStdout();
			expect(output).toContain(`No matches in this scan. ${status}`);
			expect(output).toContain(
				`Next page: spendly expenses list ${[...filters, ...sort, "--cursor", "next"].join(" ")}`
			);
			if (sort[1] === "oldest") {
				expect(output).toContain(
					"Filters: category: Uncategorized\nSort: Oldest first\n\n"
				);
			}
		}
	);

	it("does not count a sort as a filter on an empty account", async () => {
		const setup = createTestRuntime(
			createFixtureQuery({
				"cli/v1/expenses:list": { hasMore: false, items: [], nextCursor: null },
			})
		);
		expect(
			await runCli(["expenses", "list", "--sort", "lowest"], setup.runtime)
		).toBe(0);
		expect(setup.getStdout()).toContain(
			"Sort: Lowest amount\n\nNo expenses yet."
		);
		expect(setup.getStdout()).not.toContain("Filters:");
	});

	it.each(["newest", "oldest", "highest", "lowest"])(
		"keeps requested sort %s on search continuation",
		async (sort) => {
			const calls: Array<{
				args: Readonly<Record<string, unknown>>;
				name: string;
			}> = [];
			const setup = createTestRuntime(
				createFixtureQuery(
					{
						"cli/v1/expenses:search": {
							hasMore: true,
							items: [],
							nextCursor: "next",
						},
					},
					calls
				)
			);
			const nextCursors = ["window-1", "window-2", "window-3", "next"];
			const query = setup.runtime.backendQuery;
			if (!query) {
				throw new Error("Expected a fixture query");
			}
			setup.runtime.backendQuery = async <Result>(
				name: string,
				args: Readonly<Record<string, unknown>>
			) => {
				const cursor = nextCursors[calls.length];
				const result = await query<Result>(name, args);
				return { ...result, nextCursor: cursor };
			};
			expect(
				await runCli(
					[
						"expenses",
						"list",
						"--sort",
						sort,
						"--search",
						"private rail query",
					],
					setup.runtime
				)
			).toBe(0);
			expect(calls).toHaveLength(4);
			expect(calls[0]?.name).toBe("cli/v1/expenses:search");
			expect(calls[0]?.args).toEqual({
				search: "private rail query",
				...(sort === "newest" ? {} : { sort }),
			});
			const output = setup.getStdout();
			expect(output).toContain(
				sort === "newest" ? "Older expenses remain." : "More expenses remain."
			);
			expect(output).toContain(`--sort ${sort}, and --cursor next`);
			expect(output).not.toContain("private rail query");
		}
	);

	it.each([false, true])(
		"fails once with no request leak when the service does not know sort (search: %s)",
		async (searching) => {
			const marker = "private-search-or-filter-marker";
			let requests = 0;
			const setup = createTestRuntime(() => {
				requests += 1;
				return Promise.reject(
					new Error(
						`ArgumentValidationError: Object contains extra field \`sort\`. ${marker}`
					)
				);
			});
			expect(
				await runCli(
					[
						"expenses",
						"list",
						"--sort",
						"highest",
						"--debug",
						"--json",
						...(searching ? ["--search", marker] : ["--cycle-id", marker]),
					],
					setup.runtime
				)
			).toBe(CLI_EXIT_CODE.invalidInput);
			expect(requests).toBe(1);
			expect(setup.getStdout()).toContain(
				"may not support expense sorting yet"
			);
			expect(setup.getStdout()).not.toContain(marker);
			expect(setup.getStderr()).not.toContain(marker);
		}
	);

	it.each([false, true])(
		"gives safe sorting guidance when the service returns a redacted error (search: %s)",
		async (searching) => {
			const marker = "private-server-error-marker";
			let requests = 0;
			const setup = createTestRuntime(() => {
				requests += 1;
				return Promise.reject(new Error(`Server Error: ${marker}`));
			});
			expect(
				await runCli(
					[
						"expenses",
						"list",
						"--sort",
						"highest",
						"--debug",
						"--json",
						...(searching ? ["--search", marker] : ["--cycle-id", marker]),
					],
					setup.runtime
				)
			).toBe(CLI_EXIT_CODE.internal);
			expect(requests).toBe(1);
			expect(setup.getStdout()).toContain("INTERNAL_ERROR");
			expect(setup.getStdout()).toContain(
				"Expense sorting failed; check that the Spendly service supports sorting"
			);
			expect(setup.getStdout()).not.toContain(marker);
			expect(setup.getStderr()).not.toContain(marker);
		}
	);

	it.each([
		["RESOURCE_LIMIT_EXCEEDED", "narrow the cycle or dates"],
		["INVALID_INPUT", "start again without a cursor"],
	] as const)(
		"shows a safe sorted-search message for %s",
		async (code, guidance) => {
			const marker = "private-marker";
			const setup = createTestRuntime(() =>
				Promise.reject(
					new CliError(code, marker, {
						cause: new Error(marker),
						details: { input: marker },
					})
				)
			);
			expect(
				await runCli(
					[
						"expenses",
						"list",
						"--search",
						marker,
						"--sort",
						"highest",
						"--cursor",
						"old",
						"--json",
						"--debug",
					],
					setup.runtime
				)
			).not.toBe(0);
			expect(setup.getStdout()).toContain(guidance);
			expect(setup.getStdout()).toContain(code);
			expect(setup.getStdout()).not.toContain(marker);
			expect(setup.getStderr()).not.toContain(marker);
		}
	);
});

describe("expense history search", () => {
	it("continues through empty windows and preserves the JSON contract", async () => {
		const fixture = createFixtureQuery({
			"cli/v1/expenses:search": expensePageFixture,
		});
		const cursors: unknown[] = [];
		const setup = createTestRuntime(async (name, args) => {
			expect(name).toBe("cli/v1/expenses:search");
			expect(args).toMatchObject({
				from: "2026-01-01",
				limit: 25,
				search: "rail pass",
			});
			cursors.push(args.cursor);
			if (!args.cursor) {
				return await createFixtureQuery({
					[name]: { hasMore: true, items: [], nextCursor: "older-window" },
				})(name, args);
			}
			return await fixture(name, args);
		});
		expect(
			await runCli(
				[
					"expenses",
					"list",
					"--search",
					"  rail pass  ",
					"--from",
					"2026-01-01",
					"--limit",
					"25",
					"--json",
					"--non-interactive",
				],
				setup.runtime
			)
		).toBe(0);
		expect(cursors).toEqual([undefined, "older-window"]);
		expect(setup.getStderr()).toBe("");
		expect(JSON.parse(setup.getStdout())).toMatchObject({
			data: [{ id: "expense-lunch" }],
			meta: { hasMore: true, nextCursor: "cursor-next", pageSize: 25 },
			schemaVersion: 1,
		});
	});

	it("returns an empty continuation after four sparse windows without echoing the term", async () => {
		let windows = 0;
		const setup = createTestRuntime(async (name, args) => {
			windows += 1;
			return await createFixtureQuery({
				[name]: { hasMore: true, items: [], nextCursor: `window-${windows}` },
			})(name, args);
		});
		expect(
			await runCli(
				["expenses", "list", "--search", "private marker"],
				setup.runtime
			)
		).toBe(0);
		expect(windows).toBe(4);
		expect(setup.getStdout()).toContain(
			"No matches in this scan. Older expenses remain."
		);
		expect(setup.getStdout()).toContain("--cursor window-4");
		expect(setup.getStdout()).not.toContain("private marker");
	});

	it("reports exhaustion and rejects text search on totals", async () => {
		const setup = createTestRuntime(
			createFixtureQuery({
				"cli/v1/expenses:search": {
					hasMore: false,
					items: [],
					nextCursor: null,
				},
			})
		);
		expect(
			await runCli(["expenses", "list", "--search", "rail pass"], setup.runtime)
		).toBe(0);
		expect(setup.getStdout()).toContain("No expenses match this search.");
		expect(
			await runCli(
				["expenses", "totals", "--search", "rail pass"],
				setup.runtime
			)
		).not.toBe(0);
	});

	it("does not expose the backend request in debug output", async () => {
		const marker = "private-search-marker";
		const setup = createTestRuntime(() =>
			Promise.reject(
				new Error(`ArgumentValidationError: request contained ${marker}`)
			)
		);
		expect(
			await runCli(
				["expenses", "list", "--search", marker, "--json", "--debug"],
				setup.runtime
			)
		).not.toBe(0);
		expect(setup.getStderr()).toContain("Debug:");
		expect(setup.getStderr()).not.toContain(marker);
		expect(setup.getStdout()).not.toContain(marker);
	});
});

describe("Phase 4 read commands", () => {
	it("renders a narrow expense list with visible pagination", async () => {
		const testRuntime = createTestRuntime(createFixtureQuery(), 40);

		const exitCode = await runCli(["expenses", "list"], testRuntime.runtime);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.getStdout()).toContain("DATE    : 2026-09-02");
		expect(testRuntime.getStdout()).toContain(
			"Showing 1. More results are available."
		);
		expect(testRuntime.getStdout()).toContain(
			"Next page: spendly expenses list --cursor cursor-next"
		);
	});

	it("distinguishes filtered empty expenses from an empty account", async () => {
		const testRuntime = createTestRuntime(
			createFixtureQuery({
				"cli/v1/expenses:list": {
					hasMore: false,
					items: [],
					nextCursor: null,
				},
			})
		);

		const exitCode = await runCli(
			["expenses", "list", "--from", "2026-09-01"],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.getStdout()).toContain(
			"No expenses match these filters."
		);
		expect(testRuntime.getStdout()).toContain("Filters: from: 2026-09-01");
		expect(testRuntime.getStdout()).toContain("Showing 0. End of results.");
	});

	it("writes one context JSON document with the machine-local date", async () => {
		const calls: Array<{
			args: Readonly<Record<string, unknown>>;
			name: string;
		}> = [];
		const testRuntime = createTestRuntime(createFixtureQuery({}, calls));

		const exitCode = await runCli(
			["context", "--json", "--non-interactive"],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.getStderr()).toBe("");
		expect(testRuntime.getStdout().trim().split("\n")).toHaveLength(1);
		expect(JSON.parse(testRuntime.getStdout())).toMatchObject({
			data: {
				dateSource: "local_default",
				effectiveDate: "2026-09-02",
				timezone: "Asia/Kolkata",
				userId: "user-one",
			},
			meta: {},
			schemaVersion: 1,
		});
		expect(calls).toEqual([
			{
				args: {
					date: "2026-09-02",
					dateSource: "local_default",
					timezone: "Asia/Kolkata",
				},
				name: "cli/v1/context:get",
			},
		]);
	});

	it("passes approved expense filters and returns cursor metadata", async () => {
		const calls: Array<{
			args: Readonly<Record<string, unknown>>;
			name: string;
		}> = [];
		const testRuntime = createTestRuntime(createFixtureQuery({}, calls));

		const exitCode = await runCli(
			[
				"expenses",
				"list",
				"--cycle-id",
				"cycle-september",
				"--category-id",
				"category-food",
				"--account-id",
				"account-wallet",
				"--tag-id",
				"tag-essential",
				"--from",
				"2026-09-01",
				"--to",
				"2026-09-30",
				"--limit",
				"1",
				"--cursor",
				"cursor-before",
				"--json",
				"--non-interactive",
			],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.getStderr()).toBe("");
		expect(JSON.parse(testRuntime.getStdout())).toMatchObject({
			data: [{ id: "expense-lunch" }],
			meta: {
				hasMore: true,
				nextCursor: "cursor-next",
				pageSize: 1,
			},
		});
		expect(calls.at(-1)).toEqual({
			args: {
				accountId: "account-wallet",
				categoryId: "category-food",
				cursor: "cursor-before",
				cycleId: "cycle-september",
				from: "2026-09-01",
				limit: 1,
				tagIds: ["tag-essential"],
				to: "2026-09-30",
			},
			name: "cli/v1/expenses:list",
		});
	});

	it("prints a single total and uses the list's filter resolution", async () => {
		const calls: Array<{
			args: Readonly<Record<string, unknown>>;
			name: string;
		}> = [];
		const testRuntime = createTestRuntime(
			createFixtureQuery(
				{
					"cli/v1/expenses:totals": {
						amount: 400,
						currency: "INR",
						matchedCount: 3,
					},
				},
				calls
			)
		);

		const exitCode = await runCli(
			[
				"expenses",
				"totals",
				"--account",
				"Daily Wallet",
				"--cycle",
				"September",
				"--category",
				"Food",
				"--tag",
				"Essential",
				"--tag-id",
				"tag-essential",
				"--from",
				"2026-09-01",
				"--to",
				"2026-09-30",
			],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.getStdout()).toContain(
			"Total: INR 400.00 across 3 matching expenses"
		);
		expect(calls.at(-1)).toEqual({
			args: {
				accountId: "account-wallet",
				categoryId: "category-food",
				cycleId: "cycle-september",
				from: "2026-09-01",
				tagIds: ["tag-essential"],
				to: "2026-09-30",
			},
			name: "cli/v1/expenses:totals",
		});
		expect(calls.some(({ name }) => name === "cli/v1/expenses:list")).toBe(
			false
		);
	});

	it("returns a single JSON document for a complete empty result", async () => {
		const testRuntime = createTestRuntime(
			createFixtureQuery({
				"cli/v1/expenses:totals": {
					amount: 0,
					currency: null,
					matchedCount: 0,
				},
			})
		);

		expect(
			await runCli(
				["expenses", "totals", "--unassigned", "--json", "--non-interactive"],
				testRuntime.runtime
			)
		).toBe(CLI_EXIT_CODE.success);
		expect(JSON.parse(testRuntime.getStdout())).toEqual({
			data: { amount: 0, currency: null, matchedCount: 0 },
			meta: {},
			schemaVersion: 1,
		});
		expect(testRuntime.getStderr()).toBe("");
	});

	it.each(["--limit", "--cursor"])(
		"rejects pagination flag %s before reading totals",
		async (flag) => {
			const calls: Array<{
				args: Readonly<Record<string, unknown>>;
				name: string;
			}> = [];
			const testRuntime = createTestRuntime(createFixtureQuery({}, calls));
			expect(
				await runCli(["expenses", "totals", flag, "1"], testRuntime.runtime)
			).not.toBe(CLI_EXIT_CODE.success);
			expect(calls).toEqual([]);
		}
	);

	it("renders human account names and resolves exact account selectors", async () => {
		const calls: Array<{
			args: Readonly<Record<string, unknown>>;
			name: string;
		}> = [];
		const testRuntime = createTestRuntime(createFixtureQuery({}, calls));

		const exitCode = await runCli(
			["accounts", "get", " daily wallet "],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.getStdout()).toContain("Account: Daily Wallet");
		expect(testRuntime.getStdout()).toContain("Balance: INR 1,250.00");
		expect(testRuntime.getStderr()).toBe("");
		expect(calls.map((call) => call.name)).toEqual([
			"cli/v1/accounts:list",
			"cli/v1/accounts:get",
		]);
	});

	it("resolves every human expense filter by trimmed exact name", async () => {
		const calls: Array<{
			args: Readonly<Record<string, unknown>>;
			name: string;
		}> = [];
		const testRuntime = createTestRuntime(createFixtureQuery({}, calls));

		const exitCode = await runCli(
			[
				"expenses",
				"list",
				"--cycle",
				" september ",
				"--category",
				" food ",
				"--account",
				" daily wallet ",
				"--tag",
				" essential ",
			],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(
			calls.findLast((call) => call.name === "cli/v1/expenses:list")
		).toEqual({
			args: {
				accountId: "account-wallet",
				categoryId: "category-food",
				cycleId: "cycle-september",
				tagIds: ["tag-essential"],
			},
			name: "cli/v1/expenses:list",
		});
	});

	it("supports all supporting and account read routes", async () => {
		const commands = [
			["cycles", "list"],
			["cycles", "current", "--date", "2026-09-02"],
			["categories", "list", "--cycle-id", "cycle-september"],
			["tags", "list"],
			["summary", "--cycle-id", "cycle-september"],
			["accounts", "list", "--include-archived"],
			[
				"accounts",
				"transactions",
				"account-wallet",
				"--limit",
				"10",
				"--json",
				"--non-interactive",
			],
			["account-types", "list", "--include-archived"],
		] as const;

		for await (const args of commands) {
			const testRuntime = createTestRuntime(createFixtureQuery());
			const exitCode = await runCli(args, testRuntime.runtime);
			expect(exitCode).toBe(CLI_EXIT_CODE.success);
			expect(testRuntime.getStderr()).toBe("");
			expect(testRuntime.getStdout().length).toBeGreaterThan(0);
		}
	});

	it("passes an explicit local date to summary calculations", async () => {
		const calls: Array<{
			args: Readonly<Record<string, unknown>>;
			name: string;
		}> = [];
		const testRuntime = createTestRuntime(createFixtureQuery({}, calls));

		const exitCode = await runCli(
			[
				"summary",
				"--cycle-id",
				"cycle-september",
				"--date",
				"2026-09-15",
				"--json",
				"--non-interactive",
			],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(calls).toEqual([
			{
				args: { cycleId: "cycle-september", today: "2026-09-15" },
				name: "cli/v1/resources:getSummary",
			},
		]);
		expect(JSON.parse(testRuntime.getStdout())).toMatchObject({
			meta: {
				cycleId: "cycle-september",
				date: "2026-09-15",
				dateSource: "explicit",
			},
		});
	});

	it("rejects invalid local filters before a backend request", async () => {
		let queryCount = 0;
		const testRuntime = createTestRuntime(async <Result>() => {
			queryCount += 1;
			return await Promise.resolve(undefined as Result);
		});

		const exitCode = await runCli(
			[
				"expenses",
				"list",
				"--from",
				"2026-09-31",
				"--json",
				"--non-interactive",
			],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.invalidInput);
		expect(queryCount).toBe(0);
		expect(testRuntime.getStderr()).toBe("");
		expect(JSON.parse(testRuntime.getStdout())).toMatchObject({
			error: { code: "INVALID_INPUT" },
		});
	});

	it("requires IDs for non-interactive name selectors before querying", async () => {
		let queryCount = 0;
		const testRuntime = createTestRuntime(async <Result>() => {
			queryCount += 1;
			return await Promise.resolve(undefined as Result);
		});

		const exitCode = await runCli(
			[
				"expenses",
				"list",
				"--account",
				"Daily Wallet",
				"--json",
				"--non-interactive",
			],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.invalidInput);
		expect(queryCount).toBe(0);
		expect(JSON.parse(testRuntime.getStdout())).toMatchObject({
			error: { code: "NON_INTERACTIVE_INPUT_REQUIRED" },
		});
	});

	it("returns ambiguity candidates without selecting the first account", async () => {
		const duplicate = structuredClone(
			(accountsFixture.accounts as Record<string, unknown>[])[0]
		);
		if (!duplicate) {
			throw new Error("Expected account fixture");
		}
		duplicate.id = "account-wallet-two";
		const testRuntime = createTestRuntime(
			createFixtureQuery({
				"cli/v1/accounts:list": [
					...(accountsFixture.accounts as unknown[]),
					duplicate,
				],
			})
		);

		const exitCode = await runCli(
			["accounts", "get", "Daily Wallet", "--json"],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.invalidInput);
		expect(testRuntime.getStderr()).toBe("");
		expect(JSON.parse(testRuntime.getStdout())).toMatchObject({
			error: {
				code: "INVALID_INPUT",
				details: {
					candidates: [
						{ id: "account-wallet", name: "Daily Wallet" },
						{ id: "account-wallet-two", name: "Daily Wallet" },
					],
				},
			},
		});
	});
});
