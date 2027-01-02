import { PassThrough } from "node:stream";
import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import { runCli } from "../cli.js";
import { CLI_EXIT_CODE, CliError } from "../errors.js";
import { createAccessiblePrompter } from "../input/accessible-prompts.js";
import {
	type InteractivePrompter,
	PromptCancelledError,
	type SelectPromptOptions,
} from "../input/types.js";
import type { BackendMutation, BackendQuery, CliRuntime } from "../runtime.js";

const cycle = {
	createdAt: "2026-09-01T00:00:00.000Z",
	endDateExclusive: "2026-10-01",
	id: "cycle-september",
	name: "September",
	revision: 1,
	startDate: "2026-09-01",
};
const copySnapshot = "a".repeat(64);
const proposal = {
	copiedCategories: [],
	endDateExclusive: cycle.endDateExclusive,
	name: cycle.name,
	startDate: cycle.startDate,
};
const deletionPreview = {
	categoryCount: 2,
	confirmationToken: "confirmation-token",
	cycle,
	expiresAt: "2026-09-02T12:05:00.000Z",
};

const createTestRuntime = (
	options: {
		responses?: Record<string, unknown>;
		prompter?: InteractivePrompter;
		expensePages?: readonly unknown[];
	} = {}
) => {
	let stdout = "";
	let stderr = "";
	const queryNames: string[] = [];
	const mutationNames: string[] = [];
	const calls: Array<{
		name: string;
		args: Readonly<Record<string, unknown>>;
	}> = [];
	let expensePageIndex = 0;
	const responses: Record<string, unknown> = {
		"cli/v1/cycles:create": { copiedCategories: [], cycle },
		"cli/v1/cycles:get": cycle,
		"cli/v1/cycles:previewCreate": proposal,
		"cli/v1/cycles:previewDelete": deletionPreview,
		"cli/v1/cycles:previewUpdate": {
			after: { ...cycle, name: "Renamed", revision: 2 },
			before: cycle,
		},
		"cli/v1/cycles:remove": { cycle, deleted: true, deletedCategoryCount: 2 },
		"cli/v1/cycles:update": { ...cycle, name: "Renamed", revision: 2 },
		"cli/v1/expenses:list": null,
		"cli/v1/resources:getSummary": sourceSummary([]),
		"cli/v1/resources:listCategories": [],
		"cli/v1/resources:listCycles": [cycle],
		...options.responses,
	};
	const execute: BackendQuery & BackendMutation = async <Result>(
		name: string,
		args: Readonly<Record<string, unknown>>
	): Promise<Result> => {
		calls.push({ args, name });
		if (!(name in responses)) {
			throw new Error(`Unexpected operation ${name}`);
		}
		let response = responses[name];
		if (name === "cli/v1/expenses:list" && options.expensePages) {
			response = options.expensePages[expensePageIndex];
			expensePageIndex += 1;
		} else if (
			name === "cli/v1/cycles:previewCreate" &&
			args.copyFromCycleId &&
			!(name in (options.responses ?? {}))
		) {
			response = { ...proposal, copySnapshot };
		}
		if (response instanceof Error) {
			throw response;
		}
		return await Promise.resolve(structuredClone(response) as Result);
	};
	const runtime: CliRuntime = {
		backendMutation: async <Result>(
			name: string,
			args: Readonly<Record<string, unknown>>
		) => {
			mutationNames.push(name);
			return await execute<Result>(name, args);
		},
		backendQuery: async <Result>(
			name: string,
			args: Readonly<Record<string, unknown>>
		) => {
			queryNames.push(name);
			return await execute<Result>(name, args);
		},
		developmentTools: false,
		environment: {},
		getConfig: () => ({
			authReady: true,
			clientId: "client-id",
			convexUrl: "https://example.convex.cloud",
			environment: "development",
			issuer: "https://issuer.example",
			webUrl: "http://localhost:3001",
		}),
		now: () => new Date("2026-09-02T12:00:00.000Z"),
		prompter: options.prompter,
		randomIdempotencyKey: () => "generated-cycle-key",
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
		mutationNames,
		queryNames,
		runtime,
		stderr: () => stderr,
		stdout: () => stdout,
	};
};

const scriptedPrompter = (
	answers: {
		text?: string[];
		date?: string[];
		select?: string[];
		multiselect?: string[][];
		confirm?: boolean[];
	} = {}
): InteractivePrompter => ({
	confirm: async () => await Promise.resolve(answers.confirm?.shift() ?? true),
	date: async (options) =>
		await Promise.resolve(
			answers.date?.shift() ?? options.initialValue ?? "2026-09-01"
		),
	multiselect: async <Value extends string>(
		options: import("../input/types.js").MultiSelectPromptOptions<Value>
	) =>
		await Promise.resolve(
			(answers.multiselect?.shift() ?? options.initialValues ?? []) as Value[]
		),
	select: async <Value extends string>(
		options: import("../input/types.js").SelectPromptOptions<Value>
	) => {
		const value =
			answers.select?.shift() ??
			options.initialValue ??
			options.options[0]?.value;
		if (!options.options.some((option) => option.value === value)) {
			throw new Error(`Unavailable choice ${value}`);
		}
		return await Promise.resolve(value as Value);
	},
	text: async (options) =>
		await Promise.resolve(answers.text?.shift() ?? options.initialValue ?? ""),
});

const sourceCategory = {
	categoryType: null,
	createdAt: cycle.createdAt,
	cycleId: cycle.id,
	icon: null,
	id: "food",
	isHidden: false,
	name: "Food",
	order: 0,
	plannedAmount: 200,
};

const sourceSummary = (rows: readonly (readonly [string, number])[]) => ({
	categories: rows.map(([categoryId, spent]) => ({
		categoryId,
		difference: null,
		icon: null,
		name: "Food",
		planned: null,
		progressPercent: null,
		spent,
		typeId: null,
		typeName: null,
	})),
	cycle,
	daysRemaining: null,
	remaining: 0,
	totalPlanned: 0,
	totalSpent: 0,
	types: [],
});

const sourceExpense = (
	id: string,
	amount: number,
	categoryId = sourceCategory.id
) => ({
	account: null,
	amount,
	category: { id: categoryId, name: "Food" },
	createdAt: cycle.createdAt,
	currency: "INR",
	cycle,
	date: cycle.startDate,
	id,
	revision: 1,
	spentOn: null,
	tags: [],
});

const expensePage = (
	items: ReturnType<typeof sourceExpense>[],
	nextCursor: string | null = null
) => ({
	hasMore: nextCursor !== null,
	items,
	nextCursor,
});

const accessibleCopyPrompter = (
	copyMode: "none" | "clear-plan" | "use-spent",
	transcript: string[] = []
): InteractivePrompter => {
	const input = new PassThrough();
	const output = new PassThrough();
	let menu = "source";
	output.on("data", (chunk: Buffer) => {
		const text = chunk.toString();
		transcript.push(text);
		if (text.includes("Categories to copy")) {
			menu = "categories";
		}
		if (text.includes("Planned amount for")) {
			menu = "plan";
		}
		let answer: string | undefined;
		if (text.startsWith("Choose 1-")) {
			answer = menu === "plan" || copyMode === "none" ? "3" : "1";
			if (menu === "source") {
				answer = "2";
			}
			if (menu === "plan" && copyMode === "use-spent") {
				answer = "4";
			}
		}
		if (text.startsWith("Enter option numbers")) {
			answer = copyMode === "none" ? "" : "1";
		}
		if (text.startsWith("Planned amount for") && text.endsWith(": ")) {
			answer = "";
		}
		if (text.includes("[y/N]: ")) {
			answer = "y";
		}
		if (answer !== undefined) {
			queueMicrotask(() => input.write(`${answer}\n`));
		}
	});
	return createAccessiblePrompter({ input, output });
};

const machine = ["--agent", "--json", "--non-interactive"];
const createFlags = [
	"--name",
	"September",
	"--start-date",
	"2026-09-01",
	"--end-date-exclusive",
	"2026-10-01",
];

describe("source spending in guided cycle plans", () => {
	const summaryRoute = "cli/v1/resources:getSummary";
	const expenseRoute = "cli/v1/expenses:list";
	const categoryRoute = "cli/v1/resources:listCategories";
	const previewRoute = "cli/v1/cycles:previewCreate";
	const saveRoute = "cli/v1/cycles:create";
	const sourceFlags = ["--copy-from-cycle-id", cycle.id];
	const guided = [
		"cycles",
		"add",
		"--name",
		"October",
		"--start-date",
		"2026-10-01",
		"--end-date-exclusive",
		"2026-11-01",
		...sourceFlags,
		"--interactive",
	];
	const spendArgs = { cycleId: cycle.id, limit: 100, sort: "highest" };
	const marker = "private-response-id-428317.27";
	const otherCategory = {
		...sourceCategory,
		id: "other-food",
		order: 1,
		plannedAmount: 0,
	};
	const promptFixture = (
		options: {
			answers?: Parameters<typeof scriptedPrompter>[0];
			cancelAtPlan?: boolean;
			expensePages?: readonly unknown[];
			responses?: Record<string, unknown>;
		} = {}
	) => {
		const prompts: SelectPromptOptions[] = [];
		const prompter = scriptedPrompter(options.answers);
		const { select } = prompter;
		prompter.select = async (prompt) => {
			if (prompt.message.startsWith("Planned amount for")) {
				prompts.push(prompt);
				if (options.cancelAtPlan) {
					throw new PromptCancelledError();
				}
			}
			return await select(prompt);
		};
		return {
			...createTestRuntime({
				expensePages: options.expensePages,
				prompter,
				responses: {
					[categoryRoute]: [sourceCategory],
					[summaryRoute]: sourceSummary([[sourceCategory.id, 10]]),
					[expenseRoute]: expensePage([sourceExpense("meal", 10)]),
					...options.responses,
				},
			}),
			prompts,
		};
	};

	it("shows spending by ID and saves the exact amount from every page, with the existing snapshot and key", async () => {
		const noPlan = {
			...sourceCategory,
			id: "no-plan",
			name: "Fuel",
			plannedAmount: null,
		};
		const missing = { ...sourceCategory, id: "missing", name: "Travel" };
		const test = promptFixture({
			answers: { select: ["all", "spent", "keep", "clear", "keep"] },
			expensePages: [
				expensePage(
					[
						sourceExpense("other-meal", 51.45, otherCategory.id),
						sourceExpense("dinner", 20.2),
					],
					"next"
				),
				expensePage([
					sourceExpense("lunch", 10.1),
					{
						...sourceExpense("another-cycle", 9),
						cycle: { ...cycle, id: "another-cycle" },
					},
				]),
			],
			responses: {
				[categoryRoute]: [sourceCategory, otherCategory, noPlan, missing],
				[summaryRoute]: sourceSummary([
					[sourceCategory.id, 30.299_999_999_999_997],
					[otherCategory.id, 51.45],
					[noPlan.id, 0],
				]),
				[previewRoute]: {
					...proposal,
					copiedCategories: [
						{
							name: "Food",
							plannedAmount: 30.3,
							sourceCategoryId: sourceCategory.id,
						},
					],
					copySnapshot,
				},
			},
		});
		test.runtime.now = () => new Date("2026-09-30T20:00:00.000Z");
		expect(
			await runCli([...guided, "--include-planned-amounts"], test.runtime)
		).toBe(0);
		expect(test.calls.find(({ name }) => name === summaryRoute)?.args).toEqual({
			cycleId: cycle.id,
			today: "2026-10-01",
		});
		expect(
			test.calls
				.filter(({ name }) => name === expenseRoute)
				.map(({ args }) => args)
		).toEqual([spendArgs, { ...spendArgs, cursor: "next" }]);
		expect(test.prompts.map(({ message }) => message)).toEqual([
			"Planned amount for Food (September: planned 200, spent 30.30)",
			"Planned amount for Food (September: planned 0, spent 51.45)",
			"Planned amount for Fuel (September: no plan, spent 0)",
			"Planned amount for Travel (September: planned 200, spending unavailable)",
		]);
		expect(test.prompts[0]).toMatchObject({
			initialValue: "keep",
			options: [
				{ label: "Keep 200", value: "keep" },
				{ label: "Set a planned amount", value: "set" },
				{ label: "Clear the planned amount", value: "clear" },
				{ label: "Use spent amount (30.30)", value: "spent" },
			],
		});
		expect(test.prompts[1]?.options[3]?.label).toBe("Use spent amount (51.45)");
		expect(test.prompts[2]?.options).toHaveLength(3);
		expect(test.prompts[3]?.options).toHaveLength(3);
		const input = test.calls.find(({ name }) => name === previewRoute)?.args;
		expect(input?.categoryPlannedOverrides).toEqual([
			{ id: "food", plannedAmount: 30.3 },
			{ id: "missing", plannedAmount: 200 },
			{ id: "no-plan" },
			{ id: "other-food", plannedAmount: 0 },
		]);
		expect(test.calls.find(({ name }) => name === saveRoute)?.args).toEqual({
			...input,
			expectedCopySnapshot: copySnapshot,
			idempotencyKey: "generated-cycle-key",
		});
		expect(test.stderr()).toContain("Food: 30.3");
	});

	it("distinguishes sub-cent amounts from real zero in plan prompts", async () => {
		const tinyPlan = { ...sourceCategory, plannedAmount: 0.004 };
		const test = promptFixture({
			responses: {
				[categoryRoute]: [tinyPlan, otherCategory],
				[summaryRoute]: sourceSummary([
					[tinyPlan.id, -0.004],
					[otherCategory.id, 0],
				]),
			},
		});
		expect(
			await runCli(
				[...guided, "--include-planned-amounts", "--dry-run"],
				test.runtime
			)
		).toBe(0);
		expect(test.prompts.map(({ message }) => message)).toEqual([
			"Planned amount for Food (September: planned 0.004, spent so far -0.004)",
			"Planned amount for Food (September: planned 0, spent so far 0)",
		]);
		expect(test.prompts[0]?.options[0]?.label).toBe("Keep 0.004");
		expect(test.prompts[1]?.options[0]?.label).toBe("Keep 0");
	});

	it("labels an unfinished local day and keeps the unprefilled default while allowing a dry run", async () => {
		const test = promptFixture({
			answers: { confirm: [false], select: ["all", "spent"] },
			responses: {
				[summaryRoute]: sourceSummary([["food", 120.5]]),
				[expenseRoute]: expensePage([sourceExpense("lunches", 120.5)]),
			},
		});
		test.runtime.now = () => new Date("2026-10-01T03:00:00.000Z");
		test.runtime.timeZone = () => "America/Los_Angeles";
		expect(await runCli([...guided, "--dry-run"], test.runtime)).toBe(0);
		expect(test.calls.find(({ name }) => name === summaryRoute)?.args).toEqual({
			cycleId: cycle.id,
			today: "2026-09-30",
		});
		expect(test.prompts[0]?.message).toBe(
			"Planned amount for Food (September: planned 200, spent so far 120.50)"
		);
		expect(test.prompts[0]?.options.map(({ label }) => label)).toEqual([
			"Keep no planned amount",
			"Set a planned amount",
			"Clear the planned amount",
			"Use spent amount so far (120.50)",
		]);
		expect(test.calls.at(-1)?.args.categoryPlannedOverrides).toEqual([
			{ id: "food", plannedAmount: 120.5 },
		]);
		expect(test.mutationNames).toEqual([]);
	});

	it.each([
		{
			amounts: [
				3.333_333_333_333_333_5, 3.333_333_333_333_333_5,
				3.333_333_333_333_333_5,
			],
			displayed: "10",
			spent: 10,
		},
		{
			amounts: [10.299_999_999_999_997],
			displayed: "10.30",
			spent: 10.299_999_999_999_997,
		},
		{ amounts: [1e-7], displayed: "1e-7", spent: 1e-7 },
		{ amounts: [11, -1], displayed: "10", spent: 10 },
		{
			amounts: [2 ** 46 - 1, 1],
			displayed: "70,368,744,177,664",
			spent: 2 ** 46,
		},
		{
			amounts: [90_071_992_547_409, 1],
			displayed: "90,071,992,547,410",
			spent: 90_071_992_547_410,
		},
		{ amounts: [10.1], displayed: "10.11", spent: 10.11 },
	])(
		"displays but does not offer unproven totals ($amounts, summary $spent)",
		async ({ amounts, spent, displayed }) => {
			const test = promptFixture({
				responses: {
					[categoryRoute]: [sourceCategory, otherCategory],
					[summaryRoute]: sourceSummary([
						["food", spent],
						[otherCategory.id, 2.1],
					]),
					[expenseRoute]: expensePage([
						...amounts.map((amount, index) =>
							sourceExpense(`meal-${index}`, amount)
						),
						sourceExpense("clean-meal", 2.1, otherCategory.id),
					]),
				},
			});
			expect(await runCli([...guided, "--dry-run"], test.runtime)).toBe(0);
			expect(test.prompts[0]?.message).toContain(`spent so far ${displayed})`);
			expect(test.prompts[0]?.options).toHaveLength(3);
			expect(test.prompts[1]?.options[3]?.label).toBe(
				"Use spent amount so far (2.10)"
			);
		}
	);

	it.each([
		{
			count: 2,
			name: "repeated ID",
			pages: [
				expensePage([sourceExpense("a", 10)], "next"),
				expensePage([sourceExpense("a", 10)]),
			],
		},
		{
			count: 2,
			name: "repeated cursor",
			pages: [expensePage([], "next"), expensePage([], "next")],
		},
		{
			count: 5,
			name: "more than five pages",
			pages: Array.from({ length: 6 }, (_, index) =>
				expensePage([], `page-${index}`)
			),
		},
		{
			count: 1,
			name: "candidate limit",
			pages: [new CliError("RESOURCE_LIMIT_EXCEEDED", marker)],
		},
		{
			count: 1,
			name: "unknown sort argument",
			pages: [
				new Error(
					`ArgumentValidationError: Object contains extra field \`sort\`. ${marker}`
				),
			],
		},
		{
			count: 1,
			name: "redacted server error",
			pages: [new Error(`[Request ID: test] Server Error: ${marker}`)],
		},
	])(
		"shows spending without an offer after $name",
		async ({ pages, count }) => {
			const test = promptFixture({ expensePages: pages });
			expect(
				await runCli([...guided, "--dry-run", "--debug"], test.runtime)
			).toBe(0);
			expect(
				test.queryNames.filter((name) => name === expenseRoute)
			).toHaveLength(count);
			expect(test.prompts[0]?.message).toContain("spent so far 10");
			expect(test.prompts[0]?.options).toHaveLength(3);
			expect(test.stdout() + test.stderr()).not.toContain(marker);
		}
	);

	it.each(["oversized summary", "missing timezone", "zero spending"])(
		"does not scan expenses for %s",
		async (mode) => {
			const test = promptFixture({
				responses: {
					[summaryRoute]:
						mode === "oversized summary"
							? new CliError("RESOURCE_LIMIT_EXCEEDED", marker)
							: sourceSummary([["food", 0]]),
				},
			});
			if (mode === "missing timezone") {
				test.runtime.timeZone = () => undefined;
			}
			expect(
				await runCli([...guided, "--dry-run", "--debug"], test.runtime)
			).toBe(0);
			expect(test.queryNames).not.toContain(expenseRoute);
			expect(test.queryNames.includes(summaryRoute)).toBe(
				mode !== "missing timezone"
			);
			expect(test.prompts[0]?.message).toBe(
				`Planned amount for Food (September: planned 200, ${mode === "zero spending" ? "spent so far 0" : "spending unavailable"})`
			);
			expect(test.prompts[0]?.options).toHaveLength(3);
			expect(test.stdout() + test.stderr()).not.toContain(marker);
		}
	);

	it.each([
		[
			summaryRoute,
			new CliError("AUTHENTICATION_REQUIRED", marker),
			CLI_EXIT_CODE.authentication,
		],
		[
			summaryRoute,
			new CliError("ACCOUNT_SETUP_REQUIRED", marker),
			CLI_EXIT_CODE.authentication,
		],
		[
			expenseRoute,
			new CliError("RESOURCE_NOT_FOUND", marker),
			CLI_EXIT_CODE.notFound,
		],
		[
			expenseRoute,
			new CliError("NETWORK_ERROR", marker),
			CLI_EXIT_CODE.temporary,
		],
		[
			expenseRoute,
			new Error(`Unexpected exception ${marker}`),
			CLI_EXIT_CODE.internal,
		],
	] as const)(
		"stops before planning or writing when %s fails (%s; exit %i)",
		async (route, failure, exit) => {
			const test = promptFixture({ responses: { [route]: failure } });
			expect(await runCli([...guided, "--debug"], test.runtime)).toBe(exit);
			expect(test.prompts).toEqual([]);
			expect(test.queryNames).not.toContain(previewRoute);
			expect(test.mutationNames).toEqual([]);
			expect(test.stdout() + test.stderr()).not.toContain(marker);
		}
	);

	it.each([true, false])(
		"cancels without writing (at plan prompt: %s)",
		async (cancelAtPlan) => {
			const test = promptFixture({
				answers: { confirm: [false, false], select: ["all", "spent"] },
				cancelAtPlan,
			});
			expect(await runCli(guided, test.runtime)).toBe(0);
			expect(test.stderr()).toContain("Cancelled; no changes made");
			expect(test.queryNames.includes(previewRoute)).toBe(!cancelAtPlan);
			expect(test.mutationNames).toEqual([]);
		}
	);

	it("keeps the literal chosen amount and the reviewed guard in uncertain-save guidance", async () => {
		const test = promptFixture({
			answers: { select: ["all", "spent"] },
			responses: {
				[summaryRoute]: sourceSummary([["food", 30.299_999_999_999_997]]),
				[expenseRoute]: expensePage([
					sourceExpense("a", 10.1),
					sourceExpense("b", 20.2),
				]),
				[saveRoute]: new CliError("NETWORK_ERROR", "Lost save response"),
			},
		});
		expect(await runCli(guided, test.runtime)).toBe(CLI_EXIT_CODE.temporary);
		expect(test.mutationNames).toEqual([saveRoute]);
		expect(test.stderr()).toContain(
			'"categoryPlannedOverrides":[{"id":"food","plannedAmount":30.3}]'
		);
		expect(test.stderr()).toContain(`"expectedCopySnapshot":"${copySnapshot}"`);
		expect(test.stderr()).toContain('"idempotencyKey":"generated-cycle-key"');
	});

	it("keeps accessible choices 1–3 in place and lets choice 4 copy spending", async () => {
		const transcript: string[] = [];
		const test = createTestRuntime({
			prompter: accessibleCopyPrompter("use-spent", transcript),
			responses: {
				[categoryRoute]: [sourceCategory],
				[summaryRoute]: sourceSummary([["food", 236.4]]),
				[expenseRoute]: expensePage([sourceExpense("meals", 236.4)]),
			},
		});
		test.runtime.now = () => new Date("2026-10-02T10:00:00.000Z");
		expect(
			await runCli(
				[...guided, "--include-planned-amounts", "--dry-run", "--accessible"],
				test.runtime
			)
		).toBe(0);
		expect(transcript.join("")).toContain(
			"1) Keep 200\n2) Set a planned amount\n3) Clear the planned amount\n4) Use spent amount (236.40)\n"
		);
		expect(test.calls.at(-1)?.args.categoryPlannedOverrides).toEqual([
			{ id: "food", plannedAmount: 236.4 },
		]);
	});

	it.each([
		{
			flags: [...sourceFlags, "--non-interactive"],
			name: "non-interactive",
			reads: [previewRoute],
		},
		{ flags: [...sourceFlags, "--json"], name: "JSON", reads: [previewRoute] },
		{
			flags: [...sourceFlags, "--agent"],
			name: "agent",
			reads: [previewRoute],
		},
		{ flags: sourceFlags, name: "flag-only", reads: [previewRoute] },
		{
			flags: ["--interactive"],
			name: "no source",
			reads: ["cli/v1/resources:listCycles", previewRoute],
		},
		{
			flags: [...sourceFlags, "--interactive", "--without-categories"],
			name: "without categories",
			reads: [previewRoute],
		},
		{
			flags: [...sourceFlags, "--interactive"],
			name: "select no categories",
			reads: [categoryRoute, previewRoute],
			select: ["none"],
		},
		{
			flags: [...sourceFlags, "--interactive", "--planned-amount", "food=25"],
			name: "all plans overridden",
			reads: [categoryRoute, previewRoute],
		},
	])("makes no extra calls for $name", async ({ flags, reads, select }) => {
		const test = promptFixture({ answers: { select } });
		expect(
			await runCli(
				["cycles", "add", ...createFlags, "--dry-run", ...flags],
				test.runtime
			)
		).toBe(0);
		expect(test.queryNames).toEqual(reads);
		expect(test.prompts).toEqual([]);
	});
});

describe("cycle CLI commands", () => {
	it("commits the category-copy snapshot returned by the reviewed preview", async () => {
		const test = createTestRuntime({
			prompter: scriptedPrompter(),
			responses: {
				"cli/v1/cycles:previewCreate": { ...proposal, copySnapshot },
			},
		});
		expect(
			await runCli(
				["cycles", "add", ...createFlags, "--copy-from-cycle-id", cycle.id],
				test.runtime
			)
		).toBe(CLI_EXIT_CODE.success);
		expect(
			test.calls.find((call) => call.name === "cli/v1/cycles:create")?.args
		).toMatchObject({ expectedCopySnapshot: copySnapshot });
	});
	it("guards direct agent copies with the snapshot from an automatic preview", async () => {
		const test = createTestRuntime();
		expect(
			await runCli(
				[
					"cycles",
					"add",
					...createFlags,
					"--copy-from-cycle-id",
					cycle.id,
					"--idempotency-key",
					"automatic-copy-key",
					...machine,
				],
				test.runtime
			)
		).toBe(CLI_EXIT_CODE.success);
		expect(
			test.calls.find((call) => call.name === "cli/v1/cycles:create")?.args
		).toMatchObject({ expectedCopySnapshot: copySnapshot });
		expect(test.queryNames).toEqual(["cli/v1/cycles:previewCreate"]);
	});
	it("preserves an explicitly reviewed copy snapshot without pre-reading the source during recovery", async () => {
		const test = createTestRuntime({ prompter: scriptedPrompter() });
		test.runtime.backendQuery = () => {
			throw new Error("The old source was removed; do not refresh a replay");
		};
		expect(
			await runCli(
				[
					"cycles",
					"add",
					...createFlags,
					"--copy-from-cycle-id",
					cycle.id,
					"--if-copy-snapshot",
					copySnapshot,
					"--idempotency-key",
					"reviewed-copy-key",
					...machine,
				],
				test.runtime
			)
		).toBe(CLI_EXIT_CODE.success);
		expect(test.calls).toHaveLength(1);
		expect(test.calls[0]?.args).toMatchObject({
			expectedCopySnapshot: copySnapshot,
		});
	});
	it("surfaces changed-copy conflicts without retrying or committing again", async () => {
		const test = createTestRuntime({
			responses: {
				"cli/v1/cycles:create": new ConvexError({
					code: "CYCLE_COPY_CONFLICT",
					details: {},
					message: "Review a fresh copy preview",
					retryable: false,
				}),
			},
		});
		expect(
			await runCli(
				[
					"cycles",
					"add",
					...createFlags,
					"--copy-from-cycle-id",
					cycle.id,
					"--if-copy-snapshot",
					copySnapshot,
					"--idempotency-key",
					"conflicting-copy-key",
					...machine,
				],
				test.runtime
			)
		).toBe(CLI_EXIT_CODE.conflict);
		expect(JSON.parse(test.stdout())).toMatchObject({
			error: { code: "CYCLE_COPY_CONFLICT", retryable: false },
		});
		expect(test.calls).toHaveLength(1);
	});
	it("rejects a changed explicitly reviewed snapshot before human confirmation or commit", async () => {
		const test = createTestRuntime({
			prompter: scriptedPrompter(),
			responses: {
				"cli/v1/cycles:previewCreate": {
					...proposal,
					copySnapshot: "b".repeat(64),
				},
			},
		});
		expect(
			await runCli(
				[
					"cycles",
					"add",
					...createFlags,
					"--copy-from-cycle-id",
					cycle.id,
					"--if-copy-snapshot",
					copySnapshot,
				],
				test.runtime
			)
		).toBe(CLI_EXIT_CODE.conflict);
		expect(test.mutationNames).toHaveLength(0);
	});
	it("does not commit a source copy when the backend preview omits its snapshot", async () => {
		const test = createTestRuntime({
			responses: { "cli/v1/cycles:previewCreate": proposal },
		});
		expect(
			await runCli(
				[
					"cycles",
					"add",
					...createFlags,
					"--copy-from-cycle-id",
					cycle.id,
					"--idempotency-key",
					"missing-backend-snapshot",
					...machine,
				],
				test.runtime
			)
		).toBe(CLI_EXIT_CODE.internal);
		expect(test.mutationNames).toHaveLength(0);
	});
	it("retains the resolved copy snapshot in uncertain-write recovery guidance", async () => {
		const test = createTestRuntime({
			prompter: scriptedPrompter(),
			responses: {
				"cli/v1/cycles:create": new CliError(
					"NETWORK_ERROR",
					"Saved, response lost"
				),
			},
		});
		expect(
			await runCli(
				["cycles", "add", ...createFlags, "--copy-from-cycle-id", cycle.id],
				test.runtime
			)
		).toBe(CLI_EXIT_CODE.temporary);
		expect(test.stderr()).toContain(`"expectedCopySnapshot":"${copySnapshot}"`);
	});
	it.each([
		["--if-copy-snapshot", copySnapshot],
		["--copy-from-cycle-id", cycle.id, "--if-copy-snapshot", "invalid"],
		[
			"--copy-from-cycle-id",
			cycle.id,
			"--if-copy-snapshot",
			copySnapshot,
			"--dry-run",
		],
	])(
		"rejects invalid copy snapshot usage before backend calls: %j",
		async (flags) => {
			const test = createTestRuntime();
			expect(
				await runCli(
					["cycles", "add", ...createFlags, ...flags, ...machine],
					test.runtime
				)
			).toBe(CLI_EXIT_CODE.invalidInput);
			expect(test.calls).toHaveLength(0);
		}
	);
	it("replays guided mixed clear/set plans even though flags group amount overrides before clears", async () => {
		const travel = {
			...sourceCategory,
			id: "travel",
			name: "Travel",
			order: 1,
		};
		const test = createTestRuntime({
			prompter: scriptedPrompter({
				confirm: [false, true],
				select: ["all", "clear", "set"],
				text: ["0"],
			}),
			responses: {
				"cli/v1/resources:listCategories": [sourceCategory, travel],
			},
		});
		const requests: Readonly<Record<string, unknown>>[] = [];
		test.runtime.backendMutation = async <Result>(
			_name: string,
			args: Readonly<Record<string, unknown>>
		): Promise<Result> => {
			requests.push(args);
			if (requests.length === 1) {
				throw new CliError("NETWORK_ERROR", "Saved, response lost");
			}
			return await Promise.resolve({ copiedCategories: [], cycle } as Result);
		};
		expect(
			await runCli(
				[
					"cycles",
					"add",
					...createFlags,
					"--copy-from-cycle-id",
					cycle.id,
					"--interactive",
				],
				test.runtime
			)
		).toBe(CLI_EXIT_CODE.temporary);
		expect(
			await runCli(
				[
					"cycles",
					"add",
					...createFlags,
					"--copy-from-cycle-id",
					cycle.id,
					"--copy-category-id",
					"travel",
					"--copy-category-id",
					"food",
					"--planned-amount",
					"travel=0",
					"--clear-planned-amount",
					"food",
					"--if-copy-snapshot",
					copySnapshot,
					"--idempotency-key",
					"generated-cycle-key",
					"--non-interactive",
				],
				test.runtime
			)
		).toBe(CLI_EXIT_CODE.success);
		expect(requests[1]).toEqual(requests[0]);
	});
	it.each(["no-prefill", "copy-none"] as const)(
		"can replay the exact guided creation payload: %s",
		async (mode) => {
			const test = createTestRuntime({
				prompter: scriptedPrompter({
					confirm: mode === "copy-none" ? [true] : [false, true],
					select: mode === "copy-none" ? ["none"] : ["all", "keep"],
				}),
				responses: { "cli/v1/resources:listCategories": [sourceCategory] },
			});
			const requests: Readonly<Record<string, unknown>>[] = [];
			test.runtime.backendMutation = async <Result>(
				name: string,
				args: Readonly<Record<string, unknown>>
			): Promise<Result> => {
				if (name !== "cli/v1/cycles:create") {
					throw new Error(`Unexpected mutation ${name}`);
				}
				requests.push(args);
				if (requests.length === 1) {
					throw new CliError("NETWORK_ERROR", "Saved, response lost");
				}
				return await Promise.resolve({ copiedCategories: [], cycle } as Result);
			};
			const optionalFlags =
				mode === "copy-none" ? ["--include-planned-amounts"] : [];
			expect(
				await runCli(
					[
						"cycles",
						"add",
						...createFlags,
						"--copy-from-cycle-id",
						cycle.id,
						...optionalFlags,
						"--interactive",
					],
					test.runtime
				)
			).toBe(CLI_EXIT_CODE.temporary);
			const recoveryFlags =
				mode === "copy-none"
					? ["--without-categories"]
					: [
							"--copy-category-id",
							sourceCategory.id,
							"--clear-planned-amount",
							sourceCategory.id,
						];
			expect(
				await runCli(
					[
						"cycles",
						"add",
						...createFlags,
						"--copy-from-cycle-id",
						cycle.id,
						...recoveryFlags,
						"--if-copy-snapshot",
						copySnapshot,
						"--idempotency-key",
						"generated-cycle-key",
						"--non-interactive",
					],
					test.runtime
				)
			).toBe(CLI_EXIT_CODE.success);
			expect(requests).toHaveLength(2);
			expect(requests[1]).toEqual(requests[0]);
		}
	);
	it("routes reads and financial previews as queries but deletion confirmations as mutations", async () => {
		const read = createTestRuntime();
		const create = createTestRuntime();
		const edit = createTestRuntime();
		const deletion = createTestRuntime();
		expect(
			await runCli(["cycles", "get", cycle.id, ...machine], read.runtime)
		).toBe(CLI_EXIT_CODE.success);
		expect(
			await runCli(
				["cycles", "add", ...createFlags, "--dry-run", ...machine],
				create.runtime
			)
		).toBe(CLI_EXIT_CODE.success);
		expect(
			await runCli(
				[
					"cycles",
					"edit",
					cycle.id,
					"--name",
					"Renamed",
					"--dry-run",
					...machine,
				],
				edit.runtime
			)
		).toBe(CLI_EXIT_CODE.success);
		expect(
			await runCli(
				["cycles", "delete", cycle.id, "--dry-run", ...machine],
				deletion.runtime
			)
		).toBe(CLI_EXIT_CODE.success);
		expect(read.queryNames).toEqual(["cli/v1/cycles:get"]);
		expect(create.queryNames).toEqual(["cli/v1/cycles:previewCreate"]);
		expect(edit.queryNames).toEqual(["cli/v1/cycles:previewUpdate"]);
		expect([
			read.mutationNames,
			create.mutationNames,
			edit.mutationNames,
		]).toEqual([[], [], []]);
		expect(deletion.mutationNames).toEqual(["cli/v1/cycles:previewDelete"]);
		expect(deletion.queryNames).toEqual([]);
	});
	it.each(["edit", "delete"] as const)(
		"allows explicit non-interactive %s recovery without pre-reading changed or deleted records",
		async (operation) => {
			const test = createTestRuntime({
				prompter: scriptedPrompter(),
				responses: {
					"cli/v1/cycles:get": new CliError(
						"RESOURCE_NOT_FOUND",
						"Record no longer exists"
					),
					"cli/v1/cycles:previewDelete": new CliError(
						"RESOURCE_NOT_FOUND",
						"Record no longer exists"
					),
					"cli/v1/cycles:previewUpdate": new CliError(
						"CYCLE_REVISION_CONFLICT",
						"Revision changed"
					),
				},
			});
			const fields =
				operation === "edit"
					? ["--name", "Renamed"]
					: ["--confirmation-token", "confirmation-token"];
			const exitCode = await runCli(
				[
					"cycles",
					operation,
					cycle.id,
					...fields,
					"--if-revision",
					"1",
					"--idempotency-key",
					"original-cycle-key",
					"--non-interactive",
				],
				test.runtime
			);
			expect(exitCode).toBe(CLI_EXIT_CODE.success);
			expect(test.calls).toHaveLength(1);
			expect(test.calls[0]?.name).toBe(
				operation === "edit" ? "cli/v1/cycles:update" : "cli/v1/cycles:remove"
			);
		}
	);
	it("preserves a human deletion token and key when the response is uncertain", async () => {
		const test = createTestRuntime({
			prompter: scriptedPrompter(),
			responses: {
				"cli/v1/cycles:remove": new CliError(
					"NETWORK_ERROR",
					"Uncertain deletion"
				),
			},
		});
		const exitCode = await runCli(["cycles", "delete", cycle.id], test.runtime);
		expect(exitCode).toBe(CLI_EXIT_CODE.temporary);
		expect(test.stderr()).toContain('"confirmationToken":"confirmation-token"');
		expect(test.stderr()).toContain('"expectedRevision":1');
		expect(test.stderr()).toContain('"idempotencyKey":"generated-cycle-key"');
	});
	it.each(["none", "clear-plan"] as const)(
		"supports accessible category copying: %s",
		async (mode) => {
			const test = createTestRuntime({
				prompter: accessibleCopyPrompter(mode),
				responses: { "cli/v1/resources:listCategories": [sourceCategory] },
			});
			const exitCode = await runCli(
				[
					"cycles",
					"add",
					...createFlags,
					"--copy-from-cycle-id",
					cycle.id,
					"--include-planned-amounts",
					"--interactive",
					"--accessible",
					"--dry-run",
				],
				test.runtime
			);
			expect(exitCode).toBe(CLI_EXIT_CODE.success);
			const args = test.calls.find(
				(call) => call.name === "cli/v1/cycles:previewCreate"
			)?.args;
			if (mode === "none") {
				expect(args?.copyCategoryIds).toEqual([]);
			} else {
				expect(args?.categoryPlannedOverrides).toEqual([{ id: "food" }]);
			}
		}
	);
	it("retains resolved human recovery inputs when an edit response is lost", async () => {
		const test = createTestRuntime({
			prompter: scriptedPrompter(),
			responses: {
				"cli/v1/cycles:update": new CliError(
					"NETWORK_ERROR",
					"Uncertain commit"
				),
			},
		});
		const exitCode = await runCli(
			["cycles", "edit", cycle.id, "--name", "Renamed"],
			test.runtime
		);
		expect(exitCode).toBe(CLI_EXIT_CODE.temporary);
		expect(test.stderr()).toContain('"idempotencyKey":"generated-cycle-key"');
		expect(test.stderr()).toContain('"expectedRevision":1');
		expect(test.stderr()).toContain("--non-interactive");
	});
	it("accepts fully specified JSON deletion without prompting", async () => {
		const test = createTestRuntime();
		const exitCode = await runCli(
			[
				"cycles",
				"delete",
				cycle.id,
				"--confirmation-token",
				"confirmation-token",
				"--if-revision",
				"1",
				"--idempotency-key",
				"cycle-delete-key",
				"--json",
			],
			test.runtime
		);
		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(JSON.parse(test.stdout())).toMatchObject({
			data: { deleted: true },
		});
	});
	it.each([
		["add", ...createFlags],
		[
			"edit",
			cycle.id,
			"--name",
			"Renamed",
			"--idempotency-key",
			"cycle-update-key",
		],
		["delete", cycle.id, "--idempotency-key", "cycle-delete-key"],
	])("rejects incomplete machine write inputs: %j", async (...args) => {
		const test = createTestRuntime();
		const exitCode = await runCli(
			["cycles", ...args, ...machine],
			test.runtime
		);
		expect(exitCode).toBe(CLI_EXIT_CODE.invalidInput);
		expect(JSON.parse(test.stdout())).toMatchObject({
			error: { code: "NON_INTERACTIVE_INPUT_REQUIRED" },
		});
		expect(test.calls).toEqual([]);
	});
	it.each([
		[
			"--name",
			"   ",
			"--start-date",
			"2026-09-01",
			"--end-date-exclusive",
			"2026-10-01",
		],
		[
			"--name",
			"Invalid",
			"--start-date",
			"2026-02-30",
			"--end-date-exclusive",
			"2026-03-01",
		],
		[
			"--name",
			"Invalid",
			"--start-date",
			"2026-09-01",
			"--end-date-exclusive",
			"2026-09-01",
		],
		[...createFlags, "--planned-amount", "food=200"],
		[
			...createFlags,
			"--copy-from-cycle-id",
			"source",
			"--planned-amount",
			"food=-1",
		],
		[
			...createFlags,
			"--copy-from-cycle-id",
			"source",
			"--planned-amount",
			"food=Infinity",
		],
		[
			...createFlags,
			"--copy-from-cycle-id",
			"source",
			"--planned-amount",
			"food=10",
			"--clear-planned-amount",
			"food",
		],
		[
			...createFlags,
			"--copy-from-cycle-id",
			"source",
			"--without-categories",
			"--copy-category-id",
			"food",
		],
		[
			...createFlags,
			"--copy-from-cycle-id",
			"source",
			"--without-categories",
			"--include-planned-amounts",
		],
		[
			...createFlags,
			"--copy-from-cycle-id",
			"source",
			"--without-categories",
			"--planned-amount",
			"food=0",
		],
		[
			...createFlags,
			"--copy-from-cycle-id",
			"source",
			"--without-categories",
			"--clear-planned-amount",
			"food",
		],
	])("rejects invalid cycle creation: %j", async (...args) => {
		const test = createTestRuntime();
		const exitCode = await runCli(
			["cycles", "add", ...args, "--dry-run", ...machine],
			test.runtime
		);
		expect(exitCode).toBe(CLI_EXIT_CODE.invalidInput);
		expect(test.calls).toEqual([]);
	});
	it("copies all categories by omitting the selection rather than inventing category IDs", async () => {
		const test = createTestRuntime();
		const exitCode = await runCli(
			[
				"cycles",
				"add",
				...createFlags,
				"--copy-from-cycle-id",
				"source",
				"--dry-run",
				...machine,
			],
			test.runtime
		);
		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(test.calls[0]?.args).toMatchObject({ copyFromCycleId: "source" });
		expect(test.calls[0]?.args).not.toHaveProperty("copyCategoryIds");
	});
	it("guides cycle editing using the fetched revision", async () => {
		const test = createTestRuntime({
			prompter: scriptedPrompter({
				date: ["2026-09-01", "2026-10-01"],
				select: [cycle.id],
				text: ["Renamed"],
			}),
		});
		const exitCode = await runCli(
			["cycles", "edit", "--interactive"],
			test.runtime
		);
		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(test.stdout()).toContain("Existing expenses were not reassigned.");
		expect(
			test.calls.find((call) => call.name === "cli/v1/cycles:update")?.args
		).toMatchObject({
			cycleId: cycle.id,
			expectedRevision: 1,
			idempotencyKey: "generated-cycle-key",
			name: "Renamed",
		});
	});
	it("does not commit a human deletion when confirmation is declined", async () => {
		const test = createTestRuntime({
			prompter: scriptedPrompter({ confirm: [false] }),
		});
		const exitCode = await runCli(["cycles", "delete", cycle.id], test.runtime);
		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(test.stderr()).toContain("Permanently deletes 2 categories");
		expect(test.stderr()).toContain("Cancelled; no changes made");
		expect(test.calls.map((call) => call.name)).not.toContain(
			"cli/v1/cycles:remove"
		);
	});
	it("confirms a human deletion before submitting the reviewed token", async () => {
		const test = createTestRuntime({ prompter: scriptedPrompter() });
		const exitCode = await runCli(["cycles", "delete", cycle.id], test.runtime);
		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(test.stdout()).toContain("Categories deleted: 2");
		expect(
			test.calls.find((call) => call.name === "cli/v1/cycles:remove")?.args
		).toMatchObject({
			confirmationToken: "confirmation-token",
			cycleId: cycle.id,
			expectedRevision: 1,
			idempotencyKey: "generated-cycle-key",
		});
	});
	it("returns an uncertain commit with its key and does not automatically retry it", async () => {
		const test = createTestRuntime({
			responses: {
				"cli/v1/cycles:create": new CliError(
					"NETWORK_ERROR",
					"Uncertain commit"
				),
			},
		});
		const exitCode = await runCli(
			[
				"cycles",
				"add",
				...createFlags,
				"--idempotency-key",
				"cycle-create-key",
				...machine,
			],
			test.runtime
		);
		expect(exitCode).toBe(CLI_EXIT_CODE.temporary);
		expect(JSON.parse(test.stdout())).toMatchObject({
			error: {
				code: "NETWORK_ERROR",
				details: { idempotencyKey: "cycle-create-key", outcome: "unknown" },
			},
		});
		expect(
			test.calls.filter((call) => call.name === "cli/v1/cycles:create")
		).toHaveLength(1);
	});
	it.each(["DELETION_CONFIRMATION_EXPIRED", "DELETION_CONFIRMATION_INVALID"])(
		"reports %s without obtaining a replacement confirmation",
		async (code) => {
			const test = createTestRuntime({
				responses: {
					"cli/v1/cycles:remove": new ConvexError({
						code,
						details: {},
						message: "Confirmation rejected",
						retryable: false,
					}),
				},
			});
			const exitCode = await runCli(
				[
					"cycles",
					"delete",
					cycle.id,
					"--confirmation-token",
					"confirmation-token",
					"--if-revision",
					"1",
					"--idempotency-key",
					"cycle-delete-key",
					...machine,
				],
				test.runtime
			);
			expect(exitCode).toBe(CLI_EXIT_CODE.confirmation);
			expect(JSON.parse(test.stdout())).toMatchObject({ error: { code } });
			expect(test.calls.map((call) => call.name)).not.toContain(
				"cli/v1/cycles:previewDelete"
			);
		}
	);
	it("launches guided cycle creation from Planning data and allows cancellation", async () => {
		const test = createTestRuntime({
			prompter: scriptedPrompter({
				confirm: [false],
				select: ["planning", "cycles add", "none"],
				text: ["September", "2026-09-01", "2026-10-01"],
			}),
		});
		const exitCode = await runCli(["--interactive"], test.runtime);
		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(test.stderr()).toContain("Cancelled; no changes made");
		expect(test.calls.map((call) => call.name)).not.toContain(
			"cli/v1/cycles:create"
		);
	});
	it("advertises guided and flag-based cycle help without authentication", async () => {
		const test = createTestRuntime();
		test.runtime.getConfig = () => {
			throw new Error("Help must not load configuration");
		};
		const exitCode = await runCli(["cycles", "add", "--help"], test.runtime);
		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(test.stdout()).toContain(
			"Guided: spendly cycles add --interactive --dry-run"
		);
		expect(test.stdout()).toContain("--end-date-exclusive");
		expect(test.calls).toEqual([]);
	});
	it.each(["CYCLE_OVERLAP", "CYCLE_HAS_EXPENSES", "CYCLE_REVISION_CONFLICT"])(
		"reports %s as a stable conflict rather than an internal error",
		async (code) => {
			const test = createTestRuntime({
				responses: {
					"cli/v1/cycles:update": new ConvexError({
						code,
						details: {},
						message: "Cycle conflict",
						retryable: false,
					}),
				},
			});
			const exitCode = await runCli(
				[
					"cycles",
					"edit",
					cycle.id,
					"--name",
					"Renamed",
					"--if-revision",
					"1",
					"--idempotency-key",
					"cycle-update-key",
					...machine,
				],
				test.runtime
			);
			expect(exitCode).toBe(CLI_EXIT_CODE.conflict);
			expect(JSON.parse(test.stdout())).toMatchObject({
				error: { code, retryable: false },
			});
		}
	);
	it("guides category copying and preserves an empty interactive selection", async () => {
		const copiedCategory = {
			categoryType: null,
			createdAt: cycle.createdAt,
			cycleId: cycle.id,
			icon: null,
			id: "food",
			isHidden: false,
			name: "Food",
			order: 0,
			plannedAmount: 200,
		};
		const test = createTestRuntime({
			prompter: scriptedPrompter({
				multiselect: [[]],
				select: [cycle.id, "subset"],
			}),
			responses: { "cli/v1/resources:listCategories": [copiedCategory] },
		});
		const exitCode = await runCli(
			["cycles", "add", ...createFlags, "--interactive", "--dry-run"],
			test.runtime
		);
		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(test.stdout()).toContain("PREVIEW ONLY");
		expect(
			test.calls.find((call) => call.name === "cli/v1/cycles:previewCreate")
				?.args
		).toMatchObject({ copyCategoryIds: [], copyFromCycleId: cycle.id });
	});
	it("commits deletion only with the exact reviewed token, revision, and key", async () => {
		const test = createTestRuntime();
		const exitCode = await runCli(
			[
				"cycles",
				"delete",
				cycle.id,
				"--confirmation-token",
				"confirmation-token",
				"--if-revision",
				"1",
				"--idempotency-key",
				"cycle-delete-key",
				...machine,
			],
			test.runtime
		);
		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(JSON.parse(test.stdout())).toMatchObject({
			data: { cycle, deleted: true, deletedCategoryCount: 2 },
			meta: { dryRun: false },
		});
		expect(test.calls).toEqual([
			{
				args: {
					agent: true,
					confirmationToken: "confirmation-token",
					cycleId: cycle.id,
					expectedRevision: 1,
					idempotencyKey: "cycle-delete-key",
				},
				name: "cli/v1/cycles:remove",
			},
		]);
	});
	it("previews category loss and a deletion token without deleting", async () => {
		const test = createTestRuntime();
		const exitCode = await runCli(
			["cycles", "delete", cycle.id, "--dry-run", ...machine],
			test.runtime
		);
		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(JSON.parse(test.stdout())).toMatchObject({
			data: deletionPreview,
			meta: { dryRun: true },
		});
		expect(test.calls).toEqual([
			{ args: { cycleId: cycle.id }, name: "cli/v1/cycles:previewDelete" },
		]);
	});
	it("commits an edit using the supplied revision and key without replacing the revision", async () => {
		const test = createTestRuntime();
		const exitCode = await runCli(
			[
				"cycles",
				"edit",
				cycle.id,
				"--name",
				"Renamed",
				"--if-revision",
				"1",
				"--idempotency-key",
				"cycle-update-key",
				...machine,
			],
			test.runtime
		);
		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(JSON.parse(test.stdout())).toMatchObject({
			data: { name: "Renamed", revision: 2 },
			meta: { dryRun: false },
		});
		expect(test.calls).toEqual([
			{
				args: {
					agent: true,
					cycleId: cycle.id,
					expectedRevision: 1,
					idempotencyKey: "cycle-update-key",
					name: "Renamed",
				},
				name: "cli/v1/cycles:update",
			},
		]);
	});
	it("previews an edit with before/after values and no commit", async () => {
		const test = createTestRuntime();
		const exitCode = await runCli(
			[
				"cycles",
				"edit",
				cycle.id,
				"--name",
				"Renamed",
				"--dry-run",
				...machine,
			],
			test.runtime
		);
		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(JSON.parse(test.stdout())).toMatchObject({
			data: { after: { name: "Renamed", revision: 2 }, before: cycle },
			meta: { dryRun: true },
		});
		expect(test.calls.map((call) => call.name)).not.toContain(
			"cli/v1/cycles:update"
		);
	});
	it.each(["preview", "commit"] as const)(
		"preserves copy-none and its source during %s",
		async (mode) => {
			const test = createTestRuntime();
			const exitCode = await runCli(
				[
					"cycles",
					"add",
					...createFlags,
					"--copy-from-cycle-id",
					"source",
					"--without-categories",
					...(mode === "preview"
						? ["--dry-run"]
						: ["--idempotency-key", "copy-none-key"]),
					...machine,
				],
				test.runtime
			);
			expect(exitCode).toBe(CLI_EXIT_CODE.success);
			expect(test.calls[0]?.args).toMatchObject({
				copyCategoryIds: [],
				copyFromCycleId: "source",
			});
			expect(test.calls[0]?.args).not.toHaveProperty("includePlannedAmounts");
			expect(test.calls[0]?.args).not.toHaveProperty(
				"categoryPlannedOverrides"
			);
			if (mode === "commit") {
				expect(
					test.calls.find((call) => call.name === "cli/v1/cycles:create")?.args
				).toMatchObject({
					copyCategoryIds: [],
					copyFromCycleId: "source",
					expectedCopySnapshot: copySnapshot,
					idempotencyKey: "copy-none-key",
				});
			} else {
				expect(test.mutationNames).toEqual([]);
			}
		}
	);
	it("copies selected categories with planned overrides and explicit clearing", async () => {
		const copiedCategories = [
			{ name: "Food", plannedAmount: 200, sourceCategoryId: "food" },
			{ name: "Travel", plannedAmount: null, sourceCategoryId: "travel" },
		];
		const test = createTestRuntime({
			responses: {
				"cli/v1/cycles:previewCreate": {
					...proposal,
					copiedCategories,
					copySnapshot,
				},
			},
		});
		const exitCode = await runCli(
			[
				"cycles",
				"add",
				...createFlags,
				"--copy-from-cycle-id",
				"source",
				"--copy-category-id",
				"food",
				"--copy-category-id",
				"travel",
				"--include-planned-amounts",
				"--planned-amount",
				"food=200",
				"--clear-planned-amount",
				"travel",
				"--dry-run",
				...machine,
			],
			test.runtime
		);
		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(JSON.parse(test.stdout())).toMatchObject({
			data: { copiedCategories },
		});
		expect(test.calls[0]?.args).toMatchObject({
			categoryPlannedOverrides: [
				{ id: "food", plannedAmount: 200 },
				{ id: "travel" },
			],
			copyCategoryIds: ["food", "travel"],
			copyFromCycleId: "source",
			includePlannedAmounts: true,
		});
	});
	it("commits agent creation with a stable idempotency key", async () => {
		const test = createTestRuntime();
		const exitCode = await runCli(
			[
				"cycles",
				"add",
				...createFlags,
				"--idempotency-key",
				"cycle-create-key",
				...machine,
			],
			test.runtime
		);
		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(JSON.parse(test.stdout())).toMatchObject({
			data: { cycle },
			meta: { dryRun: false, idempotencyKey: "cycle-create-key" },
		});
		expect(test.calls).toEqual([
			{
				args: {
					agent: true,
					endDateExclusive: "2026-10-01",
					idempotencyKey: "cycle-create-key",
					name: "September",
					startDate: "2026-09-01",
				},
				name: "cli/v1/cycles:create",
			},
		]);
	});
	it("previews cycle creation without a commit or idempotency key", async () => {
		const test = createTestRuntime();
		const exitCode = await runCli(
			["cycles", "add", ...createFlags, "--dry-run", ...machine],
			test.runtime
		);
		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(JSON.parse(test.stdout())).toMatchObject({
			data: proposal,
			meta: { dryRun: true },
		});
		expect(test.calls).toEqual([
			{
				args: {
					endDateExclusive: "2026-10-01",
					name: "September",
					startDate: "2026-09-01",
				},
				name: "cli/v1/cycles:previewCreate",
			},
		]);
	});
	it("gets a cycle with its revision in one JSON envelope", async () => {
		const test = createTestRuntime();
		const exitCode = await runCli(
			["cycles", "get", cycle.id, ...machine],
			test.runtime
		);
		expect(exitCode).toBe(CLI_EXIT_CODE.success);
		expect(JSON.parse(test.stdout())).toMatchObject({ data: cycle });
		expect(test.stdout().trim().split("\n")).toHaveLength(1);
		expect(test.stderr()).toBe("");
	});
});
