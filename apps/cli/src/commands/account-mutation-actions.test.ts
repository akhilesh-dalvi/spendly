import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { runCli } from "../cli.js";
import type { RuntimeConfig } from "../config.js";
import { CLI_EXIT_CODE, CliError } from "../errors.js";
import type { BackendMutation, BackendQuery, CliRuntime } from "../runtime.js";

const developmentConfig: RuntimeConfig = {
	authReady: true,
	clientId: "client-id",
	convexUrl: "https://example.convex.cloud",
	environment: "development",
	issuer: "https://issuer.example",
	webUrl: "http://localhost:3001",
};

const fixture = JSON.parse(
	readFileSync(
		new URL("../../test/fixtures/account-mutations.json", import.meta.url),
		"utf8"
	)
) as Record<string, unknown>;

interface BackendCall {
	args: Readonly<Record<string, unknown>>;
	kind: "mutation" | "query";
	name: string;
}

const createTestRuntime = (
	options: {
		mutationOverrides?: Record<string, unknown>;
		mutations?: BackendMutation;
		queryOverrides?: Record<string, unknown>;
	} = {}
) => {
	const calls: BackendCall[] = [];
	let stderr = "";
	let stdout = "";
	const accounts = fixture.accounts as Record<string, unknown>[];
	const queryResponses: Record<string, unknown> = {
		"cli/v1/accounts:list": accounts,
		"cli/v1/accountTypes:list": fixture.accountTypes,
		...options.queryOverrides,
	};
	const mutationResponses: Record<string, unknown> = {
		"cli/v1/accounts:adjustBalance": fixture.balanceAdjustmentResult,
		"cli/v1/accounts:archive": {
			...(fixture.accountUpdatePreview as { after: Record<string, unknown> })
				.after,
			isArchived: true,
		},
		"cli/v1/accounts:create": fixture.accountCreateResult,
		"cli/v1/accounts:previewArchive": fixture.accountUpdatePreview,
		"cli/v1/accounts:previewBalanceAdjustment":
			fixture.balanceAdjustmentPreview,
		"cli/v1/accounts:previewCreate": fixture.accountCreateProposal,
		"cli/v1/accounts:previewReactivate": fixture.accountUpdatePreview,
		"cli/v1/accounts:previewSetDefault": accounts[1],
		"cli/v1/accounts:previewTransfer": fixture.transferPreview,
		"cli/v1/accounts:previewUpdate": fixture.accountUpdatePreview,
		"cli/v1/accounts:reactivate": accounts[0],
		"cli/v1/accounts:setDefault": { ...accounts[1], isDefault: true },
		"cli/v1/accounts:transfer": fixture.transferResult,
		"cli/v1/accounts:update": (
			fixture.accountUpdatePreview as { after: unknown }
		).after,
		...options.mutationOverrides,
	};
	const backendQuery: BackendQuery = <Result>(name, args) => {
		calls.push({ args, kind: "query", name });
		if (name === "cli/v1/accounts:get") {
			return Promise.resolve(
				structuredClone(
					accounts.find((account) => account.id === args.accountId) ??
						accounts[0]
				) as Result
			);
		}
		if (!(name in queryResponses)) {
			throw new Error(`Unexpected query: ${name}`);
		}
		return Promise.resolve(structuredClone(queryResponses[name]) as Result);
	};
	const backendMutation: BackendMutation =
		options.mutations ??
		(<Result>(name, args) => {
			calls.push({ args, kind: "mutation", name });
			if (!(name in mutationResponses)) {
				throw new Error(`Unexpected mutation: ${name}`);
			}
			return Promise.resolve(
				structuredClone(mutationResponses[name]) as Result
			);
		});
	const runtime: CliRuntime = {
		backendMutation,
		backendQuery,
		developmentTools: false,
		environment: {},
		getConfig: () => developmentConfig,
		now: () => new Date("2026-09-04T12:00:00.000Z"),
		randomIdempotencyKey: () => "generated-account-key",
		stderr: {
			write: (chunk) => {
				stderr += chunk;
			},
		},
		stdout: {
			write: (chunk) => {
				stdout += chunk;
			},
		},
		timeZone: () => "Asia/Kolkata",
	};
	return {
		calls,
		getStderr: () => stderr,
		getStdout: () => stdout,
		runtime,
	};
};

describe("Phase 6 account mutation commands", () => {
	it("previews a signed opening balance on the chosen date without a machine timezone", async () => {
		const testRuntime = createTestRuntime({
			mutationOverrides: {
				"cli/v1/accounts:previewCreate": {
					...(fixture.accountCreateProposal as object),
					preferredCurrency: "INR",
				},
			},
		});
		testRuntime.runtime.timeZone = () => undefined;
		const exitCode = await runCli(
			[
				"accounts",
				"add",
				"--name",
				"Travel Cash",
				"--account-type-id",
				"account-type-wallet",
				"--starting-balance",
				"-100",
				"--date",
				"2026-09-04",
				"--dry-run",
				"--json",
				"--non-interactive",
			],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.calls).toEqual([
			{
				args: {
					accountTypeId: "account-type-wallet",
					date: "2026-09-04",
					name: "Travel Cash",
					startingBalance: -100,
				},
				kind: "mutation",
				name: "cli/v1/accounts:previewCreate",
			},
		]);
		expect(JSON.parse(testRuntime.getStdout())).toMatchObject({
			data: {
				currentBalance: -100,
				date: "2026-09-04",
				preferredCurrency: "INR",
			},
			meta: { dateSource: "explicit", dryRun: true, timezone: null },
		});
	});

	it("saves the reviewed date and balance nature without a machine timezone or fresh preview", async () => {
		const testRuntime = createTestRuntime();
		testRuntime.runtime.timeZone = () => undefined;
		const exitCode = await runCli(
			[
				"accounts",
				"add",
				"--name",
				"Travel Cash",
				"--account-type-id",
				"account-type-wallet",
				"--starting-balance",
				"-100",
				"--date",
				"2026-09-04",
				"--if-balance-nature",
				"asset",
				"--idempotency-key",
				"create-travel-cash",
				"--json",
				"--non-interactive",
			],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.calls).toEqual([
			{
				args: {
					accountTypeId: "account-type-wallet",
					date: "2026-09-04",
					expectedBalanceNature: "asset",
					idempotencyKey: "create-travel-cash",
					name: "Travel Cash",
					startingBalance: -100,
				},
				kind: "mutation",
				name: "cli/v1/accounts:create",
			},
		]);
		expect(JSON.parse(testRuntime.getStdout())).toMatchObject({
			data: { openingTransaction: { date: "2026-09-04" } },
			meta: { dateSource: "explicit", dryRun: false, timezone: null },
		});
	});

	it("asks for an opening date when it is omitted and the machine timezone is unavailable", async () => {
		const testRuntime = createTestRuntime();
		testRuntime.runtime.timeZone = () => undefined;
		const exitCode = await runCli(
			[
				"accounts",
				"add",
				"--name",
				"Travel Cash",
				"--account-type-id",
				"account-type-wallet",
				"--starting-balance",
				"-100",
				"--dry-run",
				"--json",
				"--non-interactive",
			],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.invalidInput);
		expect(testRuntime.calls).toHaveLength(0);
		expect(JSON.parse(testRuntime.getStdout())).toMatchObject({
			error: {
				code: "INVALID_INPUT",
				message:
					"Unable to detect the local timezone; provide --date YYYY-MM-DD",
			},
		});
	});

	it("rejects a dry-run balance nature guard that disagrees with the current preview", async () => {
		const testRuntime = createTestRuntime();
		const exitCode = await runCli(
			[
				"accounts",
				"add",
				"--name",
				"Travel Cash",
				"--account-type-id",
				"account-type-wallet",
				"--starting-balance",
				"-100",
				"--if-balance-nature",
				"liability",
				"--dry-run",
				"--json",
				"--non-interactive",
			],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.conflict);
		expect(testRuntime.calls.map((call) => call.name)).toEqual([
			"cli/v1/accounts:previewCreate",
		]);
		expect(JSON.parse(testRuntime.getStdout())).toMatchObject({
			error: {
				code: "ACCOUNT_TYPE_BALANCE_NATURE_CONFLICT",
				retryable: false,
			},
		});
	});

	it("resolves an exact account type without exposing the opening ledger ID", async () => {
		const testRuntime = createTestRuntime();
		const exitCode = await runCli(
			[
				"accounts",
				"add",
				"--name",
				"Travel Cash",
				"--account-type",
				" wallet ",
				"--starting-balance",
				"-100",
			],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.calls.map((call) => call.name)).toEqual([
			"cli/v1/accountTypes:list",
			"cli/v1/accounts:create",
		]);
		expect(testRuntime.calls.at(-1)).toMatchObject({
			args: { idempotencyKey: "generated-account-key" },
		});
		expect(testRuntime.getStdout()).toContain(
			"Ledger: Opening balance recorded"
		);
		expect(testRuntime.getStdout()).not.toContain("transaction-opening-travel");
	});

	it("rejects non-interactive account-type names before backend access", async () => {
		const testRuntime = createTestRuntime();
		const exitCode = await runCli(
			[
				"accounts",
				"add",
				"--name",
				"Cash",
				"--account-type",
				"Wallet",
				"--starting-balance",
				"0",
				"--dry-run",
				"--json",
				"--non-interactive",
			],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.invalidInput);
		expect(testRuntime.calls).toHaveLength(0);
	});

	it("resolves a human account and transparently previews its revision", async () => {
		const testRuntime = createTestRuntime();
		const exitCode = await runCli(
			[
				"accounts",
				"edit",
				" daily wallet ",
				"--name",
				"Everyday Wallet",
				"--dry-run",
			],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.calls.at(-1)).toEqual({
			args: {
				accountId: "account-wallet",
				expectedRevision: 3,
				name: "Everyday Wallet",
			},
			kind: "mutation",
			name: "cli/v1/accounts:previewUpdate",
		});
	});

	it("requires a revision for non-interactive account edits", async () => {
		const testRuntime = createTestRuntime();
		const exitCode = await runCli(
			[
				"accounts",
				"edit",
				"account-wallet",
				"--name",
				"Cash",
				"--dry-run",
				"--json",
				"--non-interactive",
			],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.invalidInput);
		expect(testRuntime.calls).toHaveLength(0);
	});

	it("routes archive, reactivate, and set-default dry runs", async () => {
		for await (const [command, backendName] of [
			["archive", "previewArchive"],
			["reactivate", "previewReactivate"],
			["set-default", "previewSetDefault"],
		] as const) {
			const testRuntime = createTestRuntime();
			const exitCode = await runCli(
				[
					"accounts",
					command,
					"account-wallet",
					"--if-revision",
					"3",
					"--dry-run",
					"--json",
					"--non-interactive",
				],
				testRuntime.runtime
			);
			expect(exitCode).toBe(CLI_EXIT_CODE.success);
			expect(testRuntime.calls.map((call) => call.name)).toContain(
				`cli/v1/accounts:${backendName}`
			);
		}
	});

	it("previews an explicit adjustment date and signed delta without a machine timezone", async () => {
		const testRuntime = createTestRuntime();
		testRuntime.runtime.timeZone = () => undefined;
		const exitCode = await runCli(
			[
				"accounts",
				"adjust-balance",
				"account-wallet",
				"--balance",
				"-50",
				"--date",
				"2026-09-04",
				"--note",
				"Reconcile",
				"--if-revision",
				"3",
				"--dry-run",
				"--json",
				"--non-interactive",
			],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.calls.at(-1)).toMatchObject({
			args: { date: "2026-09-04", newBalance: -50, note: "Reconcile" },
			kind: "mutation",
			name: "cli/v1/accounts:previewBalanceAdjustment",
		});
		expect(JSON.parse(testRuntime.getStdout())).toMatchObject({
			data: { adjustment: -1300, warnings: ["NEGATIVE_BALANCE"] },
			meta: { dateSource: "explicit", dryRun: true, timezone: null },
		});
	});

	it("saves the explicit adjustment date without a machine timezone and returns its ledger reference", async () => {
		const testRuntime = createTestRuntime();
		testRuntime.runtime.timeZone = () => undefined;
		const exitCode = await runCli(
			[
				"accounts",
				"adjust-balance",
				"account-wallet",
				"--balance",
				"-50",
				"--note",
				"Reconcile",
				"--if-revision",
				"3",
				"--date",
				"2026-09-04",
				"--idempotency-key",
				"adjustment-key",
				"--if-preferred-currency",
				" gbp ",
				"--json",
				"--non-interactive",
			],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.calls.at(-1)).toMatchObject({
			args: {
				date: "2026-09-04",
				expectedPreferredCurrency: "GBP",
				idempotencyKey: "adjustment-key",
				newBalance: -50,
				note: "Reconcile",
			},
			name: "cli/v1/accounts:adjustBalance",
		});
		expect(JSON.parse(testRuntime.getStdout())).toMatchObject({
			data: {
				transaction: { date: "2026-09-04", id: "transaction-adjustment" },
			},
			meta: { dateSource: "explicit", dryRun: false, timezone: null },
		});
	});

	it("still requires an adjustment date when neither a date nor machine timezone is available", async () => {
		const testRuntime = createTestRuntime();
		testRuntime.runtime.timeZone = () => undefined;
		const exitCode = await runCli(
			[
				"accounts",
				"adjust-balance",
				"account-wallet",
				"--balance",
				"0",
				"--if-revision",
				"3",
				"--dry-run",
				"--json",
				"--non-interactive",
			],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.invalidInput);
		expect(testRuntime.calls).toEqual([]);
		expect(JSON.parse(testRuntime.getStdout())).toMatchObject({
			error: {
				code: "INVALID_INPUT",
				message:
					"Unable to detect the local timezone; provide --date YYYY-MM-DD",
			},
		});
	});

	it("previews both transfer revisions and the warning on an explicit date without a machine timezone", async () => {
		const testRuntime = createTestRuntime();
		testRuntime.runtime.timeZone = () => undefined;
		const exitCode = await runCli(
			[
				"accounts",
				"transfer",
				"--from-account",
				" daily wallet ",
				"--to-account",
				" savings ",
				"--amount",
				"1400",
				"--date",
				"2026-09-04",
				"--note",
				"Move funds",
				"--dry-run",
				"--json",
			],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.calls.at(-1)).toMatchObject({
			args: {
				date: "2026-09-04",
				expectedFromRevision: 3,
				expectedToRevision: 2,
				fromAccountId: "account-wallet",
				note: "Move funds",
				toAccountId: "account-savings",
			},
			name: "cli/v1/accounts:previewTransfer",
		});
		expect(JSON.parse(testRuntime.getStdout())).toMatchObject({
			data: { warnings: ["NEGATIVE_SOURCE_BALANCE"] },
			meta: { dateSource: "explicit", dryRun: true, timezone: null },
		});
	});

	it("commits the explicit transfer date without a machine timezone and returns both ledger references", async () => {
		const testRuntime = createTestRuntime();
		testRuntime.runtime.timeZone = () => undefined;
		const exitCode = await runCli(
			[
				"accounts",
				"transfer",
				"--from-account-id",
				"account-wallet",
				"--to-account-id",
				"account-savings",
				"--amount",
				"1400",
				"--date",
				"2026-09-04",
				"--note",
				"Move funds",
				"--if-from-revision",
				"3",
				"--if-to-revision",
				"2",
				"--idempotency-key",
				"transfer-key",
				"--if-preferred-currency",
				"EUR",
				"--agent",
				"--json",
				"--non-interactive",
			],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.calls.at(-1)).toMatchObject({
			args: {
				agent: true,
				date: "2026-09-04",
				expectedPreferredCurrency: "EUR",
				idempotencyKey: "transfer-key",
				note: "Move funds",
			},
			name: "cli/v1/accounts:transfer",
		});
		expect(JSON.parse(testRuntime.getStdout())).toMatchObject({
			data: {
				fromTransaction: { id: "transaction-transfer-out" },
				id: "transfer-1",
				toTransaction: { id: "transaction-transfer-in" },
			},
			meta: { dateSource: "explicit", dryRun: false, timezone: null },
		});
	});

	it("asks for an explicit transfer date when no machine timezone is available", async () => {
		const testRuntime = createTestRuntime();
		testRuntime.runtime.timeZone = () => undefined;
		const exitCode = await runCli(
			[
				"accounts",
				"transfer",
				"--from-account",
				"Daily Wallet",
				"--to-account",
				"Savings",
				"--amount",
				"300",
				"--dry-run",
				"--json",
			],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.invalidInput);
		expect(testRuntime.calls).toEqual([]);
		expect(JSON.parse(testRuntime.getStdout())).toMatchObject({
			error: {
				code: "INVALID_INPUT",
				message:
					"Unable to detect the local timezone; provide --date YYYY-MM-DD",
			},
		});
	});

	it("returns candidates for an ambiguous human account name", async () => {
		const duplicate = {
			...(fixture.accounts as Record<string, unknown>[])[0],
			id: "account-wallet-duplicate",
		};
		const testRuntime = createTestRuntime({
			queryOverrides: {
				"cli/v1/accounts:list": [...(fixture.accounts as unknown[]), duplicate],
			},
		});
		const exitCode = await runCli(
			["accounts", "edit", "Daily Wallet", "--name", "Cash", "--json"],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.invalidInput);
		expect(testRuntime.calls).toHaveLength(1);
		expect(JSON.parse(testRuntime.getStdout())).toMatchObject({
			error: { details: { candidates: expect.any(Array) } },
		});
	});

	it("does not retry a mutation with an uncertain transport result", async () => {
		let attempts = 0;
		const testRuntime = createTestRuntime({
			mutations: () => {
				attempts += 1;
				return Promise.reject(
					new CliError("NETWORK_ERROR", "connection ended", {
						retryable: true,
					})
				);
			},
		});
		const exitCode = await runCli(
			[
				"accounts",
				"add",
				"--name",
				"Cash",
				"--account-type-id",
				"account-type-wallet",
				"--starting-balance",
				"0",
				"--idempotency-key",
				"uncertain-account-key",
				"--json",
				"--non-interactive",
			],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.temporary);
		expect(attempts).toBe(1);
		expect(JSON.parse(testRuntime.getStdout())).toMatchObject({
			error: {
				details: {
					idempotencyKey: "uncertain-account-key",
					outcome: "unknown",
				},
			},
		});
		expect(testRuntime.getStderr()).toBe("");
	});
});
