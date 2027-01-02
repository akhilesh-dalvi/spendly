import { readFileSync } from "node:fs";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { runCli } from "../cli.js";
import type { RuntimeConfig } from "../config.js";
import { transactionPageSchema } from "../domain/read-schemas.js";
import { CLI_EXIT_CODE } from "../errors.js";
import type {
	InteractivePrompter,
	MultiSelectPromptOptions,
	SelectPromptOptions,
	TextPromptOptions,
} from "../input/types.js";
import type { BackendMutation, BackendQuery, CliRuntime } from "../runtime.js";
import { CLI_VERSION } from "../version.js";

const developmentConfig: RuntimeConfig = {
	authReady: true,
	clientId: "client-id",
	convexUrl: "https://example.convex.cloud",
	environment: "development",
	issuer: "https://issuer.example",
	webUrl: "http://localhost:3001",
};

const readFixture = (name: string): Record<string, unknown> =>
	JSON.parse(
		readFileSync(
			new URL(`../../test/fixtures/${name}.json`, import.meta.url),
			"utf8"
		)
	) as Record<string, unknown>;

const accountMutationsFixture = readFixture("account-mutations");
const contextFixture = readFixture("context");
const expenseMutationsFixture = readFixture("expense-mutations");
const expensePageFixture = readFixture("expense-page");
const resourcesFixture = readFixture("resources");

interface BackendCall {
	args: Readonly<Record<string, unknown>>;
	kind: "mutation" | "query";
	name: string;
}

interface ScriptedAnswers {
	confirms?: Record<string, boolean>;
	dates?: Record<string, string>;
	multiselects?: Record<string, string[] | string[][]>;
	selects?: Record<string, string | string[]>;
	texts?: Record<string, string>;
}

const requireAnswer = <Value>(
	answers: Record<string, Value> | undefined,
	message: string
): Value => {
	const answer = answers?.[message];
	if (answer === undefined) {
		throw new Error(`Missing scripted prompt answer: ${message}`);
	}
	return answer;
};

const createScriptedPrompter = (
	answers: ScriptedAnswers,
	messages: string[],
	selectOptions: Map<string, Array<{ label: string; value: string }>>
): InteractivePrompter => {
	const selectIndexes = new Map<string, number>();
	const multiselectIndexes = new Map<string, number>();
	return {
		confirm: async ({ message }) => {
			messages.push(message);
			return await Promise.resolve(requireAnswer(answers.confirms, message));
		},
		date: async ({ message }) => {
			messages.push(message);
			return await Promise.resolve(requireAnswer(answers.dates, message));
		},
		multiselect: async <Value extends string>(
			options: MultiSelectPromptOptions<Value>
		) => {
			messages.push(options.message);
			const scripted = requireAnswer(answers.multiselects, options.message);
			if (typeof scripted[0] === "string" || scripted.length === 0) {
				return await Promise.resolve(scripted as Value[]);
			}
			const index = multiselectIndexes.get(options.message) ?? 0;
			multiselectIndexes.set(options.message, index + 1);
			const answer = scripted[index];
			if (!Array.isArray(answer)) {
				throw new Error(
					`Missing scripted multiselect response: ${options.message}`
				);
			}
			return await Promise.resolve(answer as Value[]);
		},
		select: async <Value extends string>(
			options: SelectPromptOptions<Value>
		) => {
			messages.push(options.message);
			selectOptions.set(
				options.message,
				options.options.map(({ label, value }) => ({ label, value }))
			);
			const scripted = requireAnswer(answers.selects, options.message);
			if (!Array.isArray(scripted)) {
				return await Promise.resolve(scripted as Value);
			}
			const index = selectIndexes.get(options.message) ?? 0;
			const answer = scripted[index];
			if (answer === undefined) {
				throw new Error(`Missing scripted prompt answer: ${options.message}`);
			}
			selectIndexes.set(options.message, index + 1);
			return await Promise.resolve(answer as Value);
		},
		text: async (options: TextPromptOptions) => {
			messages.push(options.message);
			return await Promise.resolve(
				requireAnswer(answers.texts, options.message)
			);
		},
	};
};

const createTestRuntime = (
	answers: ScriptedAnswers,
	queryOverrides: Record<string, unknown> = {},
	querySequences: Record<string, unknown[]> = {}
) => {
	const calls: BackendCall[] = [];
	const messages: string[] = [];
	const selectOptions = new Map<
		string,
		Array<{ label: string; value: string }>
	>();
	let stderr = "";
	let stdout = "";
	const querySequenceIndexes = new Map<string, number>();
	const accounts = accountMutationsFixture.accounts as Record<
		string,
		unknown
	>[];
	const archiveBatchPreview = accounts.map((account) => ({
		after: {
			...account,
			isArchived: true,
			isDefault: false,
			revision: Number(account.revision) + 1,
		},
		before: account,
	}));
	const archivedAccounts = archiveBatchPreview.map((preview) => preview.after);
	const reactivateBatchPreview = archivedAccounts.map((account) => ({
		after: {
			...account,
			isArchived: false,
			revision: Number(account.revision) + 1,
		},
		before: account,
	}));
	const queryResponses: Record<string, unknown> = {
		"cli/v1/accounts:list": accountMutationsFixture.accounts,
		"cli/v1/accountTypes:list": accountMutationsFixture.accountTypes,
		"cli/v1/context:get": contextFixture,
		"cli/v1/expenses:get": (expensePageFixture.items as unknown[])[0],
		"cli/v1/expenses:list": expensePageFixture,
		"cli/v1/expenses:previewCreate": {
			...(expenseMutationsFixture.createProposal as object),
			preferredCurrency: "GBP",
		},
		"cli/v1/expenses:previewUpdate": expenseMutationsFixture.updatePreview,
		"cli/v1/resources:getCurrentCycle": (
			resourcesFixture.cycles as unknown[]
		)[0],
		"cli/v1/resources:getSummary": resourcesFixture.summary,
		"cli/v1/resources:listCategories": resourcesFixture.categories,
		"cli/v1/resources:listCycles": resourcesFixture.cycles,
		"cli/v1/resources:listTags": resourcesFixture.tags,
		...queryOverrides,
	};
	const mutationResponses: Record<string, unknown> = {
		"cli/v1/accounts:adjustBalance":
			accountMutationsFixture.balanceAdjustmentResult,
		"cli/v1/accounts:archiveBatch": archivedAccounts,
		"cli/v1/accounts:create": accountMutationsFixture.accountCreateResult,
		"cli/v1/accounts:previewArchiveBatch": archiveBatchPreview,
		"cli/v1/accounts:previewBalanceAdjustment": {
			...(accountMutationsFixture.balanceAdjustmentPreview as object),
			preferredCurrency: "GBP",
		},
		"cli/v1/accounts:previewCreate": {
			...(accountMutationsFixture.accountCreateProposal as object),
			preferredCurrency: "INR",
		},
		"cli/v1/accounts:previewReactivateBatch": reactivateBatchPreview,
		"cli/v1/accounts:previewTransfer": {
			...(accountMutationsFixture.transferPreview as object),
			preferredCurrency: "GBP",
		},
		"cli/v1/accounts:transfer": accountMutationsFixture.transferResult,
		"cli/v1/expenses:create": expenseMutationsFixture.createResult,
		"cli/v1/expenses:update": {
			...(
				expenseMutationsFixture.updatePreview as {
					after: Record<string, unknown>;
				}
			).after,
			accountEffects: (
				expenseMutationsFixture.updatePreview as { accountEffects: unknown }
			).accountEffects,
		},
	};
	const backendQuery: BackendQuery = async <Result>(name, args) => {
		calls.push({ args, kind: "query", name });
		const sequence = querySequences[name];
		if (sequence) {
			const index = querySequenceIndexes.get(name) ?? 0;
			const response = sequence[index];
			if (response === undefined) {
				throw new Error(`Missing scripted query response: ${name}`);
			}
			querySequenceIndexes.set(name, index + 1);
			return await Promise.resolve(structuredClone(response) as Result);
		}
		if (name === "cli/v1/expenses:list" && args.cursor) {
			return await Promise.resolve(
				structuredClone({
					...expensePageFixture,
					hasMore: false,
					nextCursor: null,
				}) as Result
			);
		}
		if (name === "cli/v1/accounts:get") {
			return await Promise.resolve(
				structuredClone(
					accounts.find((account) => account.id === args.accountId) ??
						accounts[0]
				) as Result
			);
		}
		if (!(name in queryResponses)) {
			throw new Error(`Unexpected query: ${name}`);
		}
		return await Promise.resolve(
			structuredClone(queryResponses[name]) as Result
		);
	};
	const backendMutation: BackendMutation = async <Result>(name, args) => {
		calls.push({ args, kind: "mutation", name });
		if (!(name in mutationResponses)) {
			throw new Error(`Unexpected mutation: ${name}`);
		}
		return await Promise.resolve(
			structuredClone(mutationResponses[name]) as Result
		);
	};
	const runtime: CliRuntime = {
		backendMutation,
		backendQuery,
		developmentTools: false,
		environment: {},
		getConfig: () => developmentConfig,
		now: () => new Date("2026-09-02T12:00:00.000Z"),
		prompter: createScriptedPrompter(answers, messages, selectOptions),
		randomIdempotencyKey: () => "generated-interactive-key",
		stderr: {
			write: (value) => {
				stderr += value;
			},
		},
		stdout: {
			write: (value) => {
				stdout += value;
			},
		},
		timeZone: () => "Asia/Kolkata",
	};
	return {
		calls,
		getStderr: () => stderr,
		getStdout: () => stdout,
		messages,
		runtime,
		selectOptions,
	};
};

const setTerminalState = (
	runtime: CliRuntime,
	inputIsTTY: boolean | undefined,
	outputIsTTY: boolean | undefined
): void => {
	runtime.promptInput = Object.assign(new PassThrough(), { isTTY: inputIsTTY });
	runtime.promptOutput = Object.assign(new PassThrough(), {
		isTTY: outputIsTTY,
	});
};

describe("Phase 8.8 guided interactive inputs", () => {
	it.each([
		[false, false],
		[true, false],
		[false, true],
		[undefined, undefined],
	])(
		"prints help for a bare invocation without terminal input and output (%s, %s)",
		async (inputIsTTY, outputIsTTY) => {
			const testRuntime = createTestRuntime({});
			setTerminalState(testRuntime.runtime, inputIsTTY, outputIsTTY);
			testRuntime.runtime.getConfig = () => {
				throw new Error("configuration should stay lazy");
			};

			const exitCode = await runCli([], testRuntime.runtime);

			expect(exitCode).toBe(CLI_EXIT_CODE.success);
			expect(testRuntime.getStdout()).toContain("Usage: spendly");
			expect(testRuntime.getStderr()).toBe("");
			expect(testRuntime.calls).toEqual([]);
			expect(testRuntime.messages).toEqual([]);
		}
	);

	it.each(["--help", "--version"])(
		"keeps %s prompt-free in a terminal",
		async (flag) => {
			const testRuntime = createTestRuntime({});
			setTerminalState(testRuntime.runtime, true, true);
			testRuntime.runtime.getConfig = () => {
				throw new Error("configuration should stay lazy");
			};

			const exitCode = await runCli([flag], testRuntime.runtime);

			expect(exitCode).toBe(CLI_EXIT_CODE.success);
			expect(testRuntime.getStdout()).toContain(
				flag === "--help" ? "Usage: spendly" : `${CLI_VERSION}\n`
			);
			expect(testRuntime.getStderr()).toBe("");
			expect(testRuntime.calls).toEqual([]);
			expect(testRuntime.messages).toEqual([]);
		}
	);

	it("runs an explicit command without launching the menu in a terminal", async () => {
		const testRuntime = createTestRuntime({});
		setTerminalState(testRuntime.runtime, true, true);

		const exitCode = await runCli(["cycles", "list"], testRuntime.runtime);

		expect(exitCode, testRuntime.getStderr()).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.getStdout()).toContain("September");
		expect(testRuntime.messages).toEqual([]);
	});

	it.each(["--agent", "--json", "--non-interactive"])(
		"does not launch the menu for %s alone in a terminal",
		async (flag) => {
			const testRuntime = createTestRuntime({});
			setTerminalState(testRuntime.runtime, true, true);

			const exitCode = await runCli([flag], testRuntime.runtime);

			expect(exitCode).toBe(CLI_EXIT_CODE.invalidInput);
			expect(testRuntime.calls).toEqual([]);
			expect(testRuntime.messages).toEqual([]);
			if (flag === "--json") {
				expect(JSON.parse(testRuntime.getStdout())).toMatchObject({
					error: { code: "INVALID_COMMAND" },
				});
			}
		}
	);

	it.each(["--agent", "--json", "--non-interactive"])(
		"reports missing required inputs without prompting in %s mode",
		async (flag) => {
			const testRuntime = createTestRuntime({});
			setTerminalState(testRuntime.runtime, true, true);

			const exitCode = await runCli(
				["expenses", "add", flag],
				testRuntime.runtime
			);

			expect(exitCode).toBe(CLI_EXIT_CODE.invalidInput);
			expect(testRuntime.calls).toEqual([]);
			expect(testRuntime.messages).toEqual([]);
			if (flag === "--json") {
				expect(testRuntime.getStderr()).toBe("");
				expect(JSON.parse(testRuntime.getStdout())).toMatchObject({
					error: { code: "NON_INTERACTIVE_INPUT_REQUIRED" },
				});
			} else {
				expect(testRuntime.getStderr()).toContain(
					"NON_INTERACTIVE_INPUT_REQUIRED"
				);
			}
		}
	);
	it("rejects interactive JSON mode before backend or prompt access", async () => {
		const testRuntime = createTestRuntime({});

		const exitCode = await runCli(
			["expenses", "list", "--interactive", "--json"],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.invalidInput);
		expect(testRuntime.calls).toEqual([]);
		expect(testRuntime.messages).toEqual([]);
		expect(JSON.parse(testRuntime.getStdout())).toMatchObject({
			error: { code: "INVALID_INPUT" },
		});
	});

	it("fails immediately when required input cannot use a terminal", async () => {
		const testRuntime = createTestRuntime({});
		testRuntime.runtime.prompter = undefined;

		const exitCode = await runCli(["expenses", "add"], testRuntime.runtime);

		expect(exitCode).toBe(CLI_EXIT_CODE.invalidInput);
		expect(testRuntime.calls).toEqual([]);
		expect(testRuntime.messages).toEqual([]);
		expect(testRuntime.getStderr()).toContain(
			"Interactive input requires a terminal"
		);
	});

	it.each([{ args: [] }, { args: ["--interactive"] }])(
		"launches a selected command from the guided command chooser (args: $args)",
		async ({ args }) => {
			const testRuntime = createTestRuntime({
				selects: {
					"Choose an action": "cycles list",
					"What would you like to work with?": "planning",
				},
			});

			setTerminalState(testRuntime.runtime, true, true);

			const exitCode = await runCli(args, testRuntime.runtime);

			expect(exitCode, testRuntime.getStderr()).toBe(CLI_EXIT_CODE.success);
			expect(testRuntime.messages).toEqual([
				"What would you like to work with?",
				"Choose an action",
			]);
			expect(testRuntime.getStdout()).toContain("September");
		}
	);

	it("shows the startup banner before the menu on bare TTY launches", async () => {
		const events: string[] = [];
		let promptOutputText = "";
		const testRuntime = createTestRuntime({
			selects: { "What would you like to work with?": "exit" },
		});
		const originalSelect = testRuntime.runtime.prompter?.select;
		if (testRuntime.runtime.prompter && originalSelect) {
			testRuntime.runtime.prompter.select = async (options) => {
				events.push(`prompt:${options.message}`);
				return await originalSelect(options);
			};
		}
		const promptOutput = Object.assign(new PassThrough(), {
			columns: 80,
			isTTY: true,
		});
		promptOutput.on("data", (chunk: Buffer) => {
			if (!events.includes("banner")) {
				events.push("banner");
			}
			promptOutputText += chunk.toString("utf8");
		});
		testRuntime.runtime.promptInput = Object.assign(new PassThrough(), {
			isTTY: true,
		});
		testRuntime.runtime.promptOutput = promptOutput;

		const exitCode = await runCli([], testRuntime.runtime);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(events).toEqual([
			"banner",
			"prompt:What would you like to work with?",
		]);
		expect(promptOutputText).toContain("/ __/__  ___ ___  ___/ / /_ __");
		expect(promptOutputText).toContain("\u001b[1m");
		expect(promptOutputText).toContain("spendly --help for all commands");
		expect(promptOutputText).toContain(
			"https://spendly.akhileshdalvi.com/dashboard"
		);
		expect(promptOutputText).toContain(
			"https://spendly.akhileshdalvi.com/docs/cli"
		);
		expect(testRuntime.getStdout()).toBe("");
	});

	it("respects NO_COLOR and skips the banner on explicit --interactive launches", async () => {
		let bareNoColorOutput = "";
		const noColorRuntime = createTestRuntime({
			selects: { "What would you like to work with?": "exit" },
		});
		noColorRuntime.runtime.environment = { NO_COLOR: "1" };
		const noColorStream = Object.assign(new PassThrough(), {
			columns: 80,
			isTTY: true,
		});
		noColorStream.on("data", (chunk: Buffer) => {
			bareNoColorOutput += chunk.toString("utf8");
		});
		noColorRuntime.runtime.promptInput = Object.assign(new PassThrough(), {
			isTTY: true,
		});
		noColorRuntime.runtime.promptOutput = noColorStream;

		expect(await runCli([], noColorRuntime.runtime)).toBe(
			CLI_EXIT_CODE.success
		);
		expect(bareNoColorOutput).toContain("/ __/__  ___ ___  ___/ / /_ __");
		expect(bareNoColorOutput).not.toContain("\u001b[");

		let explicitInteractiveOutput = "";
		const explicitRuntime = createTestRuntime({
			selects: { "What would you like to work with?": "exit" },
		});
		const explicitStream = Object.assign(new PassThrough(), {
			columns: 80,
			isTTY: true,
		});
		explicitStream.on("data", (chunk: Buffer) => {
			explicitInteractiveOutput += chunk.toString("utf8");
		});
		explicitRuntime.runtime.promptInput = Object.assign(new PassThrough(), {
			isTTY: true,
		});
		explicitRuntime.runtime.promptOutput = explicitStream;

		expect(await runCli(["--interactive"], explicitRuntime.runtime)).toBe(
			CLI_EXIT_CODE.success
		);
		expect(explicitInteractiveOutput).toBe("");
	});

	it.each([{ args: [] }, { args: ["--interactive"] }])(
		"offers a launcher exit without backend access (args: $args)",
		async ({ args }) => {
			const testRuntime = createTestRuntime({
				selects: { "What would you like to work with?": "exit" },
			});

			setTerminalState(testRuntime.runtime, true, true);
			testRuntime.runtime.getConfig = () => {
				throw new Error("configuration should stay lazy");
			};

			const exitCode = await runCli(args, testRuntime.runtime);

			expect(exitCode).toBe(CLI_EXIT_CODE.success);
			expect(testRuntime.calls).toEqual([]);
			expect(testRuntime.messages).toEqual([
				"What would you like to work with?",
			]);
			expect(testRuntime.getStderr()).toContain("Exited guided mode.");
		}
	);

	it("returns from an action menu to the launcher group list", async () => {
		const testRuntime = createTestRuntime({
			selects: {
				"Choose an action": "back",
				"What would you like to work with?": ["expenses", "exit"],
			},
		});

		const exitCode = await runCli(["--interactive"], testRuntime.runtime);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.calls).toEqual([]);
		expect(testRuntime.messages).toEqual([
			"What would you like to work with?",
			"Choose an action",
			"What would you like to work with?",
		]);
	});

	it("uses the Spendly UI vocabulary in the guided expense actions", async () => {
		const testRuntime = createTestRuntime({
			multiselects: { "Choose expense filters": [] },
			selects: {
				"Choose an action": "expenses list",
				"More expenses are available (1 loaded)": "done",
				"What would you like to work with?": "expenses",
			},
		});

		const exitCode = await runCli(["--interactive"], testRuntime.runtime);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.selectOptions.get("Choose an action")).toEqual([
			expect.objectContaining({ label: "Add expense", value: "expenses add" }),
			expect.objectContaining({ label: "List expenses" }),
			expect.objectContaining({ label: "View expense" }),
			expect.objectContaining({
				label: "Edit expense",
				value: "expenses edit",
			}),
			expect.objectContaining({ label: "Delete expense" }),
			expect.objectContaining({ label: "Back", value: "back" }),
		]);
		expect(testRuntime.getStdout()).toContain(
			"Showing 1. More results are available."
		);
		expect(testRuntime.getStdout()).not.toContain("Next page:");
	});

	it("collects, previews, confirms, and commits a guided expense", async () => {
		const testRuntime = createTestRuntime({
			confirms: { "Add this expense?": true },
			dates: { "Expense date": "2026-09-02" },
			multiselects: { "Choose tags": ["tag-essential"] },
			selects: {
				"Choose a category for 2026-09-02": "category-food",
				"Choose an account": "account-wallet",
			},
			texts: {
				"Expense amount (INR)": "250",
				"What was this spent on?": "Lunch",
			},
		});

		const exitCode = await runCli(
			["expenses", "add", "--interactive"],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.calls.map((call) => call.name)).toContain(
			"cli/v1/expenses:previewCreate"
		);
		expect(
			testRuntime.calls.findLast(
				(call) => call.name === "cli/v1/expenses:create"
			)
		).toMatchObject({
			args: {
				accountId: "account-wallet",
				amount: 250,
				categoryId: "category-food",
				expectedPreferredCurrency: "GBP",
				idempotencyKey: "generated-interactive-key",
				tagIds: ["tag-essential"],
			},
			kind: "mutation",
			name: "cli/v1/expenses:create",
		});
		expect(testRuntime.getStderr()).toContain("Add expense preview");
		expect(testRuntime.getStderr()).toContain("Category: Food");
		expect(testRuntime.getStderr()).toContain("Account: Daily Wallet");
		expect(testRuntime.getStderr()).toContain("Tags: Essential");
		expect(testRuntime.getStderr()).not.toContain("Tag IDs:");
	});

	it.each(["--dry-run", "cancel", "confirm"])(
		"stages a first tag in guided add: %s",
		async (mode) => {
			const testRuntime = createTestRuntime(
				{
					confirms: { "Add this expense?": mode === "confirm" },
					multiselects: {
						"Choose tags": [
							["__spendly_add_tag__"],
							["__spendly_pending_tag_0__"],
						],
					},
					texts: { "New tag name (blank to go back)": "  Pilot  " },
				},
				{
					"cli/v1/expenses:previewCreate": {
						...(expenseMutationsFixture.createProposal as object),
						newTagNames: ["Pilot"],
						tagIds: [],
					},
					"cli/v1/resources:listTags": [],
				}
			);
			const args = [
				"expenses",
				"add",
				"--interactive",
				"--amount",
				"250",
				"--date",
				"2026-09-02",
				"--spent-on",
				"Lunch",
				"--category-id",
				"category-food",
				"--without-account",
			];
			if (mode === "--dry-run") {
				args.push(mode);
			}
			expect(await runCli(args, testRuntime.runtime)).toBe(
				CLI_EXIT_CODE.success
			);
			expect(
				testRuntime.calls.find(
					(call) => call.name === "cli/v1/expenses:previewCreate"
				)?.args
			).toMatchObject({ newTagNames: ["Pilot"] });
			const writes = testRuntime.calls.filter(
				(call) => call.kind === "mutation"
			);
			if (mode === "confirm") {
				expect(writes).toEqual([
					expect.objectContaining({
						args: expect.objectContaining({ newTagNames: ["Pilot"] }),
						name: "cli/v1/expenses:create",
					}),
				]);
				expect(testRuntime.getStderr()).toContain(
					"Save reference: generated-interactive-key"
				);
			} else {
				expect(writes).toEqual([]);
				expect(testRuntime.getStderr()).not.toContain("Save reference");
			}
			expect(testRuntime.getStderr() + testRuntime.getStdout()).toContain(
				"Pilot (will be created)"
			);
		}
	);

	it("uses an existing matching tag only after explicit selection", async () => {
		const testRuntime = createTestRuntime({
			multiselects: {
				"Choose tags": [["__spendly_add_tag__"], ["tag-essential"]],
			},
			selects: {
				"This tag name already exists. Choose an existing tag or go back":
					"tag-essential",
			},
			texts: { "New tag name (blank to go back)": " essential " },
		});
		expect(
			await runCli(
				[
					"expenses",
					"add",
					"--interactive",
					"--dry-run",
					"--amount",
					"250",
					"--date",
					"2026-09-02",
					"--spent-on",
					"Lunch",
					"--category-id",
					"category-food",
					"--without-account",
				],
				testRuntime.runtime
			)
		).toBe(CLI_EXIT_CODE.success);
		const preview = testRuntime.calls.find(
			(call) => call.name === "cli/v1/expenses:previewCreate"
		);
		expect(preview?.args).toMatchObject({ tagIds: ["tag-essential"] });
		expect(preview?.args).not.toHaveProperty("newTagNames");
	});

	it("keeps a planned tag when revising a guided edit and recovers a lost response by key", async () => {
		const testRuntime = createTestRuntime(
			{
				multiselects: {
					"New tags": [
						["tag-essential", "__spendly_add_tag__"],
						["tag-essential", "__spendly_pending_tag_0__"],
						["tag-essential", "__spendly_pending_tag_0__"],
					],
					"What would you like to change?": [["tags"], ["tags"]],
				},
				selects: { "Save these expense changes?": ["edit", "confirm"] },
				texts: { "New tag name (blank to go back)": "Private draft tag" },
			},
			{
				"cli/v1/expenses:previewUpdate": {
					...(expenseMutationsFixture.updatePreview as object),
					newTagNames: ["Private draft tag"],
				},
			}
		);
		let committed = false;
		const originalQuery = testRuntime.runtime.backendQuery;
		const backendQuery: BackendQuery = async <Result>(name, args) => {
			if (name === "cli/v1/expenses:saveStatus") {
				expect(args).toEqual({ idempotencyKey: "generated-interactive-key" });
				expect(committed).toBe(true);
				return {
					expenseId: "expense-lunch",
					operation: "edit",
					revision: 3,
					status: "saved",
				} as Result;
			}
			if (!originalQuery) {
				throw new Error("Test backend query required");
			}
			return await originalQuery<Result>(name, args);
		};
		const backendMutation: BackendMutation = (name, args) => {
			expect(name).toBe("cli/v1/expenses:update");
			expect(args).toMatchObject({
				idempotencyKey: "generated-interactive-key",
				newTagNames: ["Private draft tag"],
				tagIds: ["tag-essential"],
			});
			expect(testRuntime.getStderr()).toContain(
				"Save reference: generated-interactive-key"
			);
			expect(committed).toBe(false);
			committed = true;
			return Promise.reject(new TypeError("fetch failed"));
		};
		const runtime = { ...testRuntime.runtime, backendMutation, backendQuery };
		expect(await runCli(["expenses", "edit", "expense-lunch"], runtime)).toBe(
			CLI_EXIT_CODE.temporary
		);
		expect(testRuntime.getStderr()).toContain("save-status <key>");
		const previews = testRuntime.calls.filter(
			(call) => call.name === "cli/v1/expenses:previewUpdate"
		);
		expect(previews).toHaveLength(2);
		expect(previews[0]?.args).toEqual(previews[1]?.args);

		let statusOutput = "";
		const statusExit = await runCli(
			["expenses", "save-status", "generated-interactive-key", "--json"],
			{
				...runtime,
				stdout: {
					write: (value) => {
						statusOutput += value;
					},
				},
			}
		);
		expect(statusExit, statusOutput).toBe(CLI_EXIT_CODE.success);
		expect(JSON.parse(statusOutput)).toMatchObject({
			data: { expenseId: "expense-lunch", revision: 3, status: "saved" },
		});
		expect(statusOutput).not.toContain("Private draft tag");
	});

	it.each([true, false])(
		"offers a category in guided expense entry only when visible (hidden=%s)",
		async (isHidden) => {
			const testRuntime = createTestRuntime(
				{
					dates: { "Expense date": "2026-09-02" },
					multiselects: { "Choose tags": [] },
					selects: {
						"Choose a category for 2026-09-02": "clear",
						"Choose an account": "automatic",
					},
					texts: {
						"Expense amount (INR)": "250",
						"What was this spent on?": "Lunch",
					},
				},
				{
					"cli/v1/resources:listCategories": resourcesFixture.categories.map(
						(category) => ({ ...category, isHidden })
					),
				}
			);
			expect(
				await runCli(
					["expenses", "add", "--interactive", "--dry-run"],
					testRuntime.runtime
				)
			).toBe(CLI_EXIT_CODE.success);
			const choices = testRuntime.selectOptions.get(
				"Choose a category for 2026-09-02"
			);
			expect(choices?.some(({ value }) => value === "category-food")).toBe(
				!isHidden
			);
		}
	);

	it("cancels a previewed expense without committing", async () => {
		const testRuntime = createTestRuntime({
			confirms: { "Add this expense?": false },
			dates: { "Expense date": "2026-09-02" },
			multiselects: { "Choose tags": [] },
			selects: {
				"Choose a category for 2026-09-02": "clear",
				"Choose an account": "automatic",
			},
			texts: {
				"Expense amount (INR)": "250",
				"What was this spent on?": "Lunch",
			},
		});

		const exitCode = await runCli(
			["expenses", "add", "--interactive"],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(
			testRuntime.calls.some(
				(call) =>
					call.kind === "mutation" && call.name === "cli/v1/expenses:create"
			)
		).toBe(false);
		expect(testRuntime.getStderr()).toContain("Cancelled; no changes made");
	});

	it("keeps explicit guided values authoritative without prompting again", async () => {
		const testRuntime = createTestRuntime({});

		const exitCode = await runCli(
			[
				"expenses",
				"add",
				"--interactive",
				"--dry-run",
				"--amount",
				"250",
				"--date",
				"2026-09-02",
				"--spent-on",
				"Lunch",
				"--category-id",
				"category-food",
				"--account-id",
				"account-wallet",
				"--tag-id",
				"tag-essential",
			],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.messages).toEqual([]);
		expect(
			testRuntime.calls.findLast(
				(call) => call.name === "cli/v1/expenses:previewCreate"
			)
		).toMatchObject({
			args: {
				accountId: "account-wallet",
				amount: 250,
				categoryId: "category-food",
				tagIds: ["tag-essential"],
			},
			kind: "query",
			name: "cli/v1/expenses:previewCreate",
		});
	});

	it("builds expense list filters with selects and multiselects", async () => {
		const testRuntime = createTestRuntime({
			dates: {
				"Inclusive end date": "2026-09-30",
				"Inclusive start date": "2026-09-01",
			},
			multiselects: {
				"Choose expense filters": [
					"category",
					"account",
					"tags",
					"from",
					"to",
					"limit",
				],
				"Choose required tags": ["tag-essential"],
			},
			selects: {
				"Choose a category filter": "category-food",
				"Choose an account filter": "account-wallet",
				"Choose the category's cycle": "cycle-september",
				"More expenses are available (1 loaded)": "done",
			},
			texts: { "Page size": "25" },
		});

		const exitCode = await runCli(
			["expenses", "list", "--interactive"],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(
			testRuntime.calls.findLast((call) => call.name === "cli/v1/expenses:list")
		).toMatchObject({
			args: {
				accountId: "account-wallet",
				categoryId: "category-food",
				cycleId: "cycle-september",
				from: "2026-09-01",
				limit: 25,
				tagIds: ["tag-essential"],
				to: "2026-09-30",
			},
			kind: "query",
			name: "cli/v1/expenses:list",
		});
	});

	it("offers newest first as the selected default in the guided sort picker", async () => {
		const test = createTestRuntime({
			multiselects: { "Choose expense filters": ["sort"] },
			selects: {
				"Choose sort order (current: Newest first)": "newest",
				"More expenses are available (1 loaded)": "done",
			},
		});
		const { prompter } = test.runtime;
		if (!prompter) {
			throw new Error("Expected a scripted prompter");
		}
		const { select } = prompter;
		prompter.select = async (options) => {
			if (options.message.startsWith("Choose sort order")) {
				expect(options.initialValue).toBe("newest");
			}
			return await select(options);
		};
		expect(
			await runCli(["expenses", "list", "--interactive"], test.runtime)
		).toBe(0);
		expect(test.calls).toEqual([
			{ args: {}, kind: "query", name: "cli/v1/expenses:list" },
		]);
		expect(test.getStdout()).toContain("Sort: Newest first");
	});

	it("changes sort and clears the cursor with the accessible numbered prompts", async () => {
		const name = "cli/v1/expenses:list";
		const test = createTestRuntime(
			{},
			{},
			{
				[name]: [
					expensePageFixture,
					{ ...expensePageFixture, hasMore: false, nextCursor: null },
				],
			}
		);
		const input = Object.assign(new PassThrough(), { isTTY: true });
		const output = Object.assign(new PassThrough(), { isTTY: true });
		test.runtime.prompter = undefined;
		test.runtime.promptInput = input;
		test.runtime.promptOutput = output;
		const answers = ["8", "3", "2", "8", "4"];
		let transcript = "";
		output.on("data", (chunk: Buffer) => {
			const text = chunk.toString();
			transcript += text;
			if (
				text.startsWith("Enter option numbers") ||
				text.startsWith("Choose 1-")
			) {
				const answer = answers.shift();
				queueMicrotask(() => input.write(`${answer ?? ""}\n`));
			}
		});
		expect(
			await runCli(
				[
					"expenses",
					"list",
					"--sort",
					"highest",
					"--cursor",
					"previous-page",
					"--interactive",
					"--accessible",
				],
				test.runtime
			)
		).toBe(0);
		expect(answers).toEqual([]);
		expect(transcript).toContain("7) [ ] Page size\n8) [ ] Sort order");
		expect(transcript).toContain("Choose sort order (current: Highest amount)");
		expect(transcript).toContain(
			"1) Newest first\n2) Oldest first\n3) Highest amount\n4) Lowest amount"
		);
		expect(transcript).toContain("2) Change filters");
		expect(test.calls.map(({ args }) => args)).toEqual([
			{ cursor: "previous-page", sort: "highest" },
			{ sort: "lowest" },
		]);
		expect(test.getStdout()).toContain("Sort: Lowest amount");
	});

	it("keeps ledger provenance enabled across guided pages", async () => {
		const {
			items: [transaction],
		} = transactionPageSchema.parse(readFixture("accounts").transactions);
		const queryName = "cli/v1/accounts:listTransactions";
		const testRuntime = createTestRuntime(
			{
				selects: { "More transactions are available (1 loaded)": "load" },
			},
			{},
			{
				[queryName]: [
					{
						hasMore: true,
						items: [
							{
								...transaction,
								actionSource: { basis: "recorded", origin: "cli_agent" },
							},
						],
						nextCursor: "next-ledger-page",
					},
					{
						hasMore: false,
						items: [
							{
								...transaction,
								actionSource: { basis: "recorded", origin: "web" },
								id: "transaction-web",
							},
						],
						nextCursor: null,
					},
				],
			}
		);

		expect(
			await runCli(
				[
					"accounts",
					"transactions",
					"account-wallet",
					"--interactive",
					"--limit",
					"1",
					"--with-source",
				],
				testRuntime.runtime
			)
		).toBe(CLI_EXIT_CODE.success);
		expect(
			testRuntime.calls
				.filter((call) => call.name === queryName)
				.map((call) => call.args)
		).toEqual([
			{ accountId: "account-wallet", limit: 1, withSource: true },
			{
				accountId: "account-wallet",
				cursor: "next-ledger-page",
				limit: 1,
				withSource: true,
			},
		]);
		const output = testRuntime.getStdout();
		expect(output).toContain("Spendly CLI (agent-marked)");
		expect(output).toContain("Web");
		expect(output).toContain("Showing 2. End of results.");
	});

	it("loads another expense page inside a guided session", async () => {
		const testRuntime = createTestRuntime({
			multiselects: { "Choose expense filters": [] },
			selects: { "More expenses are available (1 loaded)": "load" },
		});

		const exitCode = await runCli(
			["expenses", "list", "--interactive"],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(
			testRuntime.calls.filter((call) => call.name === "cli/v1/expenses:list")
		).toHaveLength(2);
		expect(testRuntime.calls.at(-1)?.args).toMatchObject({
			cursor: "cursor-next",
		});
		expect(testRuntime.getStdout()).toContain("Showing 2. End of results.");
	});

	it("skips empty filtered cursor pages before prompting again", async () => {
		const emptyPage = {
			hasMore: true,
			items: [],
			nextCursor: "cursor-after-empty",
		};
		const matchingPage = {
			...expensePageFixture,
			hasMore: false,
			nextCursor: null,
		};
		const testRuntime = createTestRuntime(
			{
				multiselects: { "Choose expense filters": ["account"] },
				selects: { "Choose an account filter": "unassigned" },
			},
			{},
			{ "cli/v1/expenses:list": [emptyPage, matchingPage] }
		);

		const exitCode = await runCli(
			["expenses", "list", "--interactive", "--limit", "1"],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(
			testRuntime.calls.filter((call) => call.name === "cli/v1/expenses:list")
		).toHaveLength(2);
		expect(testRuntime.calls.at(-1)?.args).toMatchObject({
			cursor: "cursor-after-empty",
		});
		expect(testRuntime.messages).not.toContain(
			"More expenses are available (0 loaded)"
		);
		expect(testRuntime.getStdout()).toContain("Showing 1. End of results.");
	});

	it("recovers from a summary date without a cycle", async () => {
		const testRuntime = createTestRuntime(
			{
				dates: { "Summary date": "2026-09-02" },
				selects: {
					"Choose an expense cycle": "cycle-september",
					"No cycle contains 2026-09-02. What would you like to do?": "select",
					"Which cycle should be summarized?": "current",
				},
			},
			{ "cli/v1/resources:getCurrentCycle": null }
		);

		const exitCode = await runCli(
			["summary", "--interactive"],
			testRuntime.runtime
		);

		expect(exitCode, testRuntime.getStderr()).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.messages).toContain(
			"No cycle contains 2026-09-02. What would you like to do?"
		);
		expect(testRuntime.calls.map((call) => call.name)).toContain(
			"cli/v1/resources:getSummary"
		);
		expect(testRuntime.getStderr()).not.toContain("RESOURCE_NOT_FOUND");
	});

	it("binds the final preview currency after editing a guided expense", async () => {
		const testRuntime = createTestRuntime(
			{
				multiselects: { "What would you like to change?": ["category"] },
				selects: {
					"New category for 2026-09-02": "clear",
					"Save these expense changes?": ["edit", "confirm"],
				},
			},
			{},
			{
				"cli/v1/expenses:previewUpdate": ["GBP", "EUR"].map(
					(preferredCurrency) => ({
						...(expenseMutationsFixture.updatePreview as object),
						preferredCurrency,
					})
				),
			}
		);

		const exitCode = await runCli(
			["expenses", "edit", "expense-lunch", "--amount", "300", "--interactive"],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(
			testRuntime.calls.filter(
				(call) => call.name === "cli/v1/expenses:previewUpdate"
			)
		).toHaveLength(2);
		expect(testRuntime.calls.at(-1)).toMatchObject({
			args: {
				categoryId: null,
				expectedPreferredCurrency: "EUR",
				expenseId: "expense-lunch",
			},
			kind: "mutation",
			name: "cli/v1/expenses:update",
		});
	});

	it("does not replace an explicit currency guard after revising a guided edit", async () => {
		const testRuntime = createTestRuntime(
			{
				multiselects: { "What would you like to change?": ["category"] },
				selects: {
					"New category for 2026-09-02": "clear",
					"Save these expense changes?": "edit",
				},
			},
			{},
			{
				"cli/v1/expenses:previewUpdate": ["GBP", "EUR"].map(
					(preferredCurrency) => ({
						...(expenseMutationsFixture.updatePreview as object),
						preferredCurrency,
					})
				),
			}
		);

		const exitCode = await runCli(
			[
				"expenses",
				"edit",
				"expense-lunch",
				"--amount",
				"300",
				"--interactive",
				"--if-preferred-currency",
				"GBP",
			],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.conflict);
		expect(testRuntime.getStderr()).toContain("rerun the preview");
		expect(
			testRuntime.messages.filter(
				(message) => message === "Save these expense changes?"
			)
		).toHaveLength(1);
		expect(testRuntime.calls.at(-1)?.name).toBe(
			"cli/v1/expenses:previewUpdate"
		);
		expect(testRuntime.calls.some((call) => call.kind === "mutation")).toBe(
			false
		);
	});

	it.each([false, true])(
		"uses stable IDs and the chosen date for a guided transfer (explicit flag: %s)",
		async (explicitDate) => {
			const date = "2026-09-04";
			const testRuntime = createTestRuntime({
				confirms: { "Transfer these funds?": true },
				dates: { "Transfer date": date },
				selects: {
					"Choose the destination account": "account-savings",
					"Choose the source account": "account-wallet",
				},
				texts: {
					"Transfer amount (INR; available INR 1,250.00)": "1400",
					"Transfer note": "Move funds",
				},
			});
			const args = ["accounts", "transfer", "--interactive"];
			if (explicitDate) {
				args.push("--date", date);
				testRuntime.runtime.timeZone = () => undefined;
			}

			const exitCode = await runCli(args, testRuntime.runtime);

			expect(exitCode).toBe(CLI_EXIT_CODE.success);
			expect(testRuntime.calls.map((call) => call.name)).toEqual([
				"cli/v1/accounts:list",
				"cli/v1/accounts:previewTransfer",
				"cli/v1/accounts:transfer",
			]);
			const reviewed = {
				date,
				expectedFromRevision: 3,
				expectedToRevision: 2,
				fromAccountId: "account-wallet",
				note: "Move funds",
				toAccountId: "account-savings",
			};
			expect(testRuntime.calls.at(-2)?.args).toMatchObject(reviewed);
			expect(testRuntime.calls.at(-1)?.args).toMatchObject({
				...reviewed,
				expectedPreferredCurrency: "GBP",
				idempotencyKey: "generated-interactive-key",
			});
			expect(testRuntime.getStderr()).toContain("NEGATIVE_SOURCE_BALANCE");
			expect(testRuntime.messages.slice(0, 3)).toEqual([
				"Choose the source account",
				"Choose the destination account",
				"Transfer amount (INR; available INR 1,250.00)",
			]);
			expect(testRuntime.messages.includes("Transfer date")).toBe(
				!explicitDate
			);
		}
	);

	it("shows account currency before guided monetary input and binds the preview's currency and balance nature", async () => {
		const testRuntime = createTestRuntime({
			confirms: { "Add this account?": true },
			dates: { "Opening balance date": "2026-09-04" },
			selects: { "Choose an account type": "account-type-wallet" },
			texts: {
				"Account name": "Travel Cash",
				"Starting balance (INR)": "100",
			},
		});

		const exitCode = await runCli(
			["accounts", "add", "--interactive"],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.messages).toEqual([
			"Account name",
			"Starting balance (INR)",
			"Opening balance date",
			"Choose an account type",
			"Add this account?",
		]);
		expect(testRuntime.calls.at(-2)?.name).toBe(
			"cli/v1/accounts:previewCreate"
		);
		expect(testRuntime.calls.at(-1)).toMatchObject({
			args: {
				expectedBalanceNature: "asset",
				expectedPreferredCurrency: "INR",
			},
			name: "cli/v1/accounts:create",
		});
	});

	it("uses the chosen opening date throughout guided creation without a machine timezone", async () => {
		const testRuntime = createTestRuntime({
			confirms: { "Add this account?": true },
			selects: { "Choose an account type": "account-type-wallet" },
			texts: { "Starting balance (INR)": "100" },
		});
		testRuntime.runtime.timeZone = () => undefined;

		const exitCode = await runCli(
			[
				"accounts",
				"add",
				"--interactive",
				"--name",
				"Travel Cash",
				"--date",
				"2026-09-04",
			],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.messages).toEqual([
			"Starting balance (INR)",
			"Choose an account type",
			"Add this account?",
		]);
		expect(testRuntime.calls.slice(-2)).toMatchObject([
			{ args: { date: "2026-09-04" }, name: "cli/v1/accounts:previewCreate" },
			{ args: { date: "2026-09-04" }, name: "cli/v1/accounts:create" },
		]);
	});

	it("selects an account before asking for its desired balance", async () => {
		const testRuntime = createTestRuntime({
			confirms: { "Apply this balance adjustment?": true },
			dates: { "Adjustment date": "2026-09-04" },
			selects: { "Choose an account to reconcile": "account-wallet" },
			texts: {
				"Adjustment note": "Reconcile",
				"Desired absolute balance (INR; current INR 1,250.00)": "1000",
			},
		});

		const exitCode = await runCli(
			["accounts", "adjust-balance", "--interactive"],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.messages).toEqual([
			"Choose an account to reconcile",
			"Desired absolute balance (INR; current INR 1,250.00)",
			"Adjustment date",
			"Adjustment note",
			"Apply this balance adjustment?",
		]);
		expect(testRuntime.calls.at(-2)?.name).toBe(
			"cli/v1/accounts:previewBalanceAdjustment"
		);
		expect(testRuntime.calls.at(-1)).toMatchObject({
			args: { expectedPreferredCurrency: "GBP" },
			name: "cli/v1/accounts:adjustBalance",
		});
	});

	it("keeps the explicit date through guided reconciliation without a machine timezone", async () => {
		const testRuntime = createTestRuntime({
			confirms: { "Apply this balance adjustment?": true },
			selects: { "Choose an account to reconcile": "account-wallet" },
			texts: {
				"Adjustment note": "Counted cash",
				"Desired absolute balance (INR; current INR 1,250.00)": "1000",
			},
		});
		testRuntime.runtime.timeZone = () => undefined;

		const exitCode = await runCli(
			["accounts", "adjust-balance", "--interactive", "--date", "2026-09-04"],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.messages).not.toContain("Adjustment date");
		expect(testRuntime.calls.slice(-2)).toMatchObject([
			{
				args: { date: "2026-09-04", newBalance: 1000, note: "Counted cash" },
				name: "cli/v1/accounts:previewBalanceAdjustment",
			},
			{
				args: { date: "2026-09-04", newBalance: 1000, note: "Counted cash" },
				name: "cli/v1/accounts:adjustBalance",
			},
		]);
	});

	it("archives multiple guided accounts with one preview and commit", async () => {
		const testRuntime = createTestRuntime({
			confirms: { "Archive these 2 accounts?": true },
			multiselects: {
				"Choose accounts to archive": ["account-wallet", "account-savings"],
			},
		});

		const exitCode = await runCli(
			["accounts", "archive", "--interactive"],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.calls.map((call) => call.name)).toEqual([
			"cli/v1/accounts:list",
			"cli/v1/accounts:previewArchiveBatch",
			"cli/v1/accounts:archiveBatch",
		]);
		expect(testRuntime.calls.at(-1)?.args).toMatchObject({
			accounts: [
				{ accountId: "account-wallet", expectedRevision: 3 },
				{ accountId: "account-savings", expectedRevision: 2 },
			],
			idempotencyKey: "generated-interactive-key",
		});
		expect(
			testRuntime.messages.filter(
				(message) => message === "Archive these 2 accounts?"
			)
		).toHaveLength(1);
		expect(testRuntime.getStdout()).toContain("OK - 2 accounts archived");
		expect(testRuntime.getStdout()).not.toContain("account-wallet");
	});

	it("previews multiple guided account reactivations together", async () => {
		const accounts = (
			accountMutationsFixture.accounts as Record<string, unknown>[]
		).map((account) => ({ ...account, isArchived: true, isDefault: false }));
		const testRuntime = createTestRuntime(
			{
				multiselects: {
					"Choose accounts to reactivate": [
						"account-wallet",
						"account-savings",
					],
				},
			},
			{ "cli/v1/accounts:list": accounts }
		);

		const exitCode = await runCli(
			["accounts", "reactivate", "--interactive", "--dry-run"],
			testRuntime.runtime
		);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.calls.map((call) => call.name)).toEqual([
			"cli/v1/accounts:list",
			"cli/v1/accounts:previewReactivateBatch",
		]);
		expect(testRuntime.getStdout()).toContain("Reactivate 2 accounts preview");
	});

	it("selects an account ID when a human omits the account argument", async () => {
		const testRuntime = createTestRuntime({
			selects: { "Choose an account": "account-wallet" },
		});

		const exitCode = await runCli(["accounts", "get"], testRuntime.runtime);

		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(testRuntime.calls.at(-1)).toMatchObject({
			args: { accountId: "account-wallet" },
			kind: "query",
			name: "cli/v1/accounts:get",
		});
		expect(testRuntime.getStdout()).toContain("Daily Wallet");
	});
});
