import type { Command } from "commander";
import type { BackendCommandContext } from "../client/convex-client.js";
import type { OperationInput } from "../core/operations.js";
import {
	cycleCreateResultSchema,
	cycleDeletePreviewSchema,
	cycleDeleteResultSchema,
	cycleDetailSchema,
	cycleProposalSchema,
	cycleUpdatePreviewSchema,
} from "../domain/cycle-schemas.js";
import { parseDate } from "../domain/dates.js";
import {
	parseRevision,
	resolveIdempotencyKey,
	validateMutationText,
} from "../domain/mutation-input.js";
import { categorySchema, cycleSchema } from "../domain/read-schemas.js";
import { CliError } from "../errors.js";
import type { InteractivePrompter } from "../input/types.js";
import { resolveGlobalOptions } from "../options.js";
import { escapeTerminalText, formatAmount } from "../output/human.js";
import { renderCycle } from "../output/read-terminal.js";
import type { CliRuntime } from "../runtime.js";
import {
	readSourceCycleSpending,
	type SourceCycleSpending,
} from "./cycle-plan-spending.js";
import {
	confirmMutation,
	getPrompter,
	promptRequiredText,
	selectCycle,
} from "./interactive-support.js";
import {
	commitParsed,
	mutationParsed,
	queryParsed,
	withBackend,
	writeMutationSuccess,
} from "./mutation-support.js";

const resolveCycleOptions = (command: Command, runtime: CliRuntime) => {
	const options = resolveGlobalOptions(command, runtime.environment);
	return {
		...options,
		nonInteractive: options.nonInteractive || options.json || options.agent,
	};
};

const commitCycleParsed = async <Output>(
	options: Parameters<typeof commitParsed<Output>>[0]
): Promise<Output> => {
	try {
		return await commitParsed(options);
	} catch (error) {
		if (!(error instanceof CliError) || error.code !== "NETWORK_ERROR") {
			throw error;
		}
		const recovery = {
			agent: options.context.globalOptions.agent,
			input: options.args,
			operation: options.name,
		};
		throw CliError.fromCause(
			error,
			error.code,
			`${error.message}\nAfter checking current state and explicitly choosing recovery, repeat the original resolved inputs with --non-interactive (same agent mode):\n${JSON.stringify(recovery)}`,
			{
				details: { ...error.details, recovery },
				retryable: error.retryable,
			}
		);
	}
};

const resolveCycleId = async (
	id: string | undefined,
	command: Command,
	runtime: CliRuntime,
	context: Parameters<typeof queryParsed>[0]
): Promise<string> => {
	if (id !== undefined) {
		return id;
	}
	const prompter = await getPrompter(
		resolveGlobalOptions(command, runtime.environment),
		runtime,
		true
	);
	return (
		await selectCycle({ context, message: "Choose an expense cycle", prompter })
	).id;
};

interface CycleAddOptions {
	clearPlannedAmount?: string[];
	copyCategoryId?: string[];
	copyFromCycleId?: string;
	dryRun?: boolean;
	endDateExclusive?: string;
	idempotencyKey?: string;
	ifCopySnapshot?: string;
	includePlannedAmounts?: boolean;
	name?: string;
	plannedAmount?: string[];
	startDate?: string;
	withoutCategories?: boolean;
}

const requiredName = (name: string): string => {
	validateMutationText(name, "--name");
	return name.trim();
};

const PLANNED_AMOUNT_PATTERN = /^\d+(?:\.\d+)?$/u;
const COPY_SNAPSHOT_PATTERN = /^[a-f0-9]{64}$/u;

const resolvePlannedOverrides = (options: CycleAddOptions) => {
	const overrides: Array<{ id: string; plannedAmount?: number }> = [];
	const seen = new Set<string>();
	for (const entry of options.plannedAmount ?? []) {
		const separator = entry.indexOf("=");
		const id = entry.slice(0, separator).trim();
		const value = entry.slice(separator + 1);
		const amount = Number(value);
		if (
			separator < 1 ||
			!id ||
			!PLANNED_AMOUNT_PATTERN.test(value) ||
			!Number.isFinite(amount)
		) {
			throw new CliError(
				"INVALID_INPUT",
				"--planned-amount must use CATEGORY_ID=NONNEGATIVE_AMOUNT"
			);
		}
		if (seen.has(id)) {
			throw new CliError(
				"INVALID_INPUT",
				"Only one planned override is allowed per category"
			);
		}
		seen.add(id);
		overrides.push({ id, plannedAmount: amount });
	}
	for (const id of options.clearPlannedAmount ?? []) {
		if (!id.trim() || seen.has(id)) {
			throw new CliError(
				"INVALID_INPUT",
				"Only one planned override is allowed per category"
			);
		}
		seen.add(id);
		overrides.push({ id });
	}
	return overrides;
};

const resolveCopyInput = (options: CycleAddOptions) => {
	const overrides = resolvePlannedOverrides(options);
	const hasSelections = (options.copyCategoryId?.length ?? 0) > 0;
	if (
		!options.copyFromCycleId &&
		(hasSelections || options.includePlannedAmounts || overrides.length > 0)
	) {
		throw new CliError(
			"INVALID_INPUT",
			"Category copy options require --copy-from-cycle-id"
		);
	}
	return {
		...(options.copyFromCycleId === undefined
			? {}
			: { copyFromCycleId: options.copyFromCycleId }),
		...(options.withoutCategories ? { copyCategoryIds: [] } : {}),
		...(hasSelections
			? { copyCategoryIds: [...new Set(options.copyCategoryId)] }
			: {}),
		...(options.includePlannedAmounts === undefined
			? {}
			: { includePlannedAmounts: options.includePlannedAmounts }),
		...(overrides.length > 0 ? { categoryPlannedOverrides: overrides } : {}),
	};
};

type CycleCopyInput = Pick<
	OperationInput<"cycles.previewCreate">,
	| "copyFromCycleId"
	| "copyCategoryIds"
	| "includePlannedAmounts"
	| "categoryPlannedOverrides"
>;

const formatPlanAmount = (amount: number): string => {
	const formatted = formatAmount(amount);
	if (amount !== 0 && (formatted === "0.00" || formatted === "-0.00")) {
		return String(amount);
	}
	return formatted.endsWith(".00") ? formatted.slice(0, -3) : formatted;
};

const promptCategoryPlan = async (
	category: import("../domain/read-schemas.js").Category,
	prefill: boolean,
	prompter: InteractivePrompter,
	spending: SourceCycleSpending
): Promise<{ id: string; plannedAmount?: number }> => {
	const plannedAmount = prefill
		? (category.plannedAmount ?? undefined)
		: undefined;
	const sourcePlan =
		category.plannedAmount === null
			? "no plan"
			: `planned ${formatPlanAmount(category.plannedAmount)}`;
	const info = spending.byCategory.get(category.id);
	const exactAmount = info?.exactAmount;
	const spentLabel = spending.spentSoFar ? "spent so far" : "spent";
	const spent = info
		? `${spentLabel} ${formatPlanAmount(info.spent)}`
		: "spending unavailable";
	const mode = await prompter.select({
		initialValue: "keep",
		message: `Planned amount for ${category.name} (${escapeTerminalText(spending.sourceName)}: ${sourcePlan}, ${spent})`,
		options: [
			{ label: `Keep ${plannedAmount ?? "no planned amount"}`, value: "keep" },
			{ label: "Set a planned amount", value: "set" },
			{ label: "Clear the planned amount", value: "clear" },
			...(exactAmount === undefined
				? []
				: [
						{
							label: `Use spent amount${spending.spentSoFar ? " so far" : ""} (${formatPlanAmount(exactAmount)})`,
							value: "spent",
						},
					]),
		],
	});
	if (mode === "keep") {
		return {
			id: category.id,
			...(plannedAmount === undefined ? {} : { plannedAmount }),
		};
	}
	if (mode === "clear") {
		return { id: category.id };
	}
	if (mode === "spent" && exactAmount !== undefined) {
		return { id: category.id, plannedAmount: exactAmount };
	}
	const value = await prompter.text({
		message: `Planned amount for ${category.name} (blank clears)`,
		validate: (amount) =>
			amount === "" ||
			(PLANNED_AMOUNT_PATTERN.test(amount) && Number.isFinite(Number(amount)))
				? undefined
				: "Enter a nonnegative decimal amount, or leave blank",
	});
	if (
		value !== "" &&
		!(PLANNED_AMOUNT_PATTERN.test(value) && Number.isFinite(Number(value)))
	) {
		throw new CliError(
			"INVALID_INPUT",
			"Planned amounts must be nonnegative decimals"
		);
	}
	return {
		id: category.id,
		...(value === "" ? {} : { plannedAmount: Number(value) }),
	};
};

const promptCopyCategoryIds = async (
	categories: import("../domain/read-schemas.js").Category[],
	prompter: InteractivePrompter
): Promise<string[]> => {
	if (categories.length === 0) {
		return [];
	}
	const mode = await prompter.select({
		initialValue: "all",
		message: "Categories to copy",
		options: [
			{ label: "Copy all categories", value: "all" },
			{ label: "Choose a subset", value: "subset" },
			{ label: "Copy no categories", value: "none" },
		],
	});
	if (mode === "all") {
		return categories.map((category) => category.id);
	}
	if (mode === "none") {
		return [];
	}
	return await prompter.multiselect({
		initialValues: [],
		message: "Categories to copy (none is allowed)",
		options: categories.map((category) => ({
			hint: category.isHidden ? "Hidden" : undefined,
			label: category.name,
			value: category.id,
		})),
		required: false,
	});
};

const promptCopyInput = async (
	context: BackendCommandContext,
	input: CycleCopyInput,
	prompter: InteractivePrompter,
	runtime: CliRuntime
): Promise<CycleCopyInput> => {
	const copyInput = { ...input };
	let sourceName: string | undefined;
	if (!copyInput.copyFromCycleId) {
		const cycles = await queryParsed(
			context,
			"resources.listCycles",
			{},
			cycleSchema.array()
		);
		const source = await prompter.select({
			initialValue: "none",
			message: "Copy categories from a cycle?",
			options: [
				{ label: "Do not copy categories", value: "none" },
				...cycles.map((cycle) => ({
					hint: `${cycle.startDate} to ${cycle.endDateExclusive} (exclusive)`,
					label: cycle.name,
					value: cycle.id,
				})),
			],
		});
		if (source === "none") {
			return copyInput;
		}
		copyInput.copyFromCycleId = source;
		sourceName = cycles.find(({ id }) => id === source)?.name;
	}
	const categories = await queryParsed(
		context,
		"resources.listCategories",
		{ cycleId: copyInput.copyFromCycleId },
		categorySchema.array()
	);
	if (copyInput.copyCategoryIds === undefined) {
		copyInput.copyCategoryIds = await promptCopyCategoryIds(
			categories,
			prompter
		);
	}
	if (copyInput.copyCategoryIds.length === 0) {
		return copyInput;
	}
	copyInput.includePlannedAmounts ??= await prompter.confirm({
		initialValue: false,
		message: "Prefill source planned amounts?",
	});
	const overrides = [...(copyInput.categoryPlannedOverrides ?? [])];
	const existingOverrideIds = new Set(overrides.map((override) => override.id));
	const selectedIds = new Set(copyInput.copyCategoryIds);
	const questions = categories.filter(
		({ id }) => selectedIds.has(id) && !existingOverrideIds.has(id)
	);
	if (questions.length === 0) {
		return copyInput;
	}
	const spending = await readSourceCycleSpending({
		categoryIds: questions.map(({ id }) => id),
		context,
		cycleId: copyInput.copyFromCycleId,
		runtime,
		sourceName,
	});
	for await (const category of questions) {
		overrides.push(
			await promptCategoryPlan(
				category,
				copyInput.includePlannedAmounts,
				prompter,
				spending
			)
		);
	}
	copyInput.categoryPlannedOverrides = overrides;
	return copyInput;
};

// Keep guided payloads flag-representable and stable for idempotent recovery.
const normalizeCopyInput = (input: CycleCopyInput): CycleCopyInput => {
	const { includePlannedAmounts, categoryPlannedOverrides, ...selection } =
		input;
	const copiesNone = input.copyCategoryIds?.length === 0;
	return {
		...selection,
		...(selection.copyCategoryIds === undefined
			? {}
			: { copyCategoryIds: [...selection.copyCategoryIds].sort() }),
		...(!copiesNone && includePlannedAmounts
			? { includePlannedAmounts: true }
			: {}),
		...(!copiesNone &&
		categoryPlannedOverrides &&
		categoryPlannedOverrides.length > 0
			? {
					categoryPlannedOverrides: [...categoryPlannedOverrides].sort(
						(left, right) => left.id.localeCompare(right.id)
					),
				}
			: {}),
	};
};

const renderCycleProposal = (
	proposal: import("zod").z.infer<typeof cycleProposalSchema>
): string =>
	[
		`Name: ${proposal.name}`,
		`Dates: ${proposal.startDate} to ${proposal.endDateExclusive} (exclusive)`,
		`Categories to copy: ${proposal.copiedCategories.length}`,
		...(proposal.copySnapshot
			? [`Copy snapshot: ${proposal.copySnapshot}`]
			: []),
		...proposal.copiedCategories.map(
			(category) =>
				`  ${category.name}: ${category.plannedAmount ?? "No planned amount"}`
		),
	].join("\n");

const resolveReviewedCopySnapshot = (
	copyFromCycleId: string | undefined,
	expectedCopySnapshot: string | undefined,
	proposal: import("zod").z.infer<typeof cycleProposalSchema>
): string | undefined => {
	if (!copyFromCycleId) {
		return undefined;
	}
	if (!proposal.copySnapshot) {
		throw new CliError(
			"INTERNAL_ERROR",
			"The backend did not return a category-copy snapshot"
		);
	}
	if (
		expectedCopySnapshot !== undefined &&
		expectedCopySnapshot !== proposal.copySnapshot
	) {
		throw new CliError(
			"CYCLE_COPY_CONFLICT",
			"The category copy changed after preview; review a fresh preview"
		);
	}
	return expectedCopySnapshot ?? proposal.copySnapshot;
};

export const runCycleAdd = async (
	options: CycleAddOptions,
	command: Command,
	runtime: CliRuntime
): Promise<void> => {
	if (
		options.ifCopySnapshot !== undefined &&
		(!options.copyFromCycleId ||
			options.dryRun ||
			!COPY_SNAPSHOT_PATTERN.test(options.ifCopySnapshot))
	) {
		throw new CliError(
			"INVALID_INPUT",
			"--if-copy-snapshot requires a copy source and a snapshot from --dry-run; do not combine it with --dry-run"
		);
	}
	const globalOptions = resolveCycleOptions(command, runtime);
	const prompt = async (
		current: string | undefined,
		message: string,
		parse: (value: string) => unknown
	): Promise<string> =>
		await promptRequiredText({
			current,
			globalOptions,
			message,
			parse,
			runtime,
		});
	const name = requiredName(
		await prompt(options.name, "Cycle name", requiredName)
	);
	const startDate = parseDate(
		await prompt(
			options.startDate,
			"Start date (inclusive, YYYY-MM-DD)",
			parseDate
		)
	);
	const endDateExclusive = parseDate(
		await prompt(
			options.endDateExclusive,
			"End date (exclusive, YYYY-MM-DD)",
			parseDate
		)
	);
	if (startDate >= endDateExclusive) {
		throw new CliError(
			"INVALID_INPUT",
			"The start date must precede the exclusive end date"
		);
	}
	const dryRun = options.dryRun === true;
	const idempotencyKey = resolveIdempotencyKey({
		dryRun,
		nonInteractive: globalOptions.nonInteractive,
		provided: options.idempotencyKey,
		runtime,
	});
	const prompter = await getPrompter(globalOptions, runtime);
	const copyInput = resolveCopyInput(options);
	const guided =
		globalOptions.interactive ||
		options.name === undefined ||
		options.startDate === undefined ||
		options.endDateExclusive === undefined;
	await withBackend(command, runtime, async (context) => {
		const resolvedCopy =
			guided && prompter && !options.withoutCategories
				? await promptCopyInput(context, copyInput, prompter, runtime)
				: copyInput;
		const input = {
			endDateExclusive,
			name,
			startDate,
			...normalizeCopyInput(resolvedCopy),
		};
		let expectedCopySnapshot = options.ifCopySnapshot;
		if (
			dryRun ||
			prompter ||
			(input.copyFromCycleId && expectedCopySnapshot === undefined)
		) {
			const proposal = await queryParsed(
				context,
				"cycles.previewCreate",
				input,
				cycleProposalSchema
			);
			expectedCopySnapshot = resolveReviewedCopySnapshot(
				input.copyFromCycleId,
				expectedCopySnapshot,
				proposal
			);
			const human = renderCycleProposal(proposal);
			if (dryRun) {
				writeMutationSuccess({
					context,
					data: proposal,
					human,
					meta: { dryRun: true },
					runtime,
				});
				return;
			}
			if (prompter) {
				await confirmMutation({
					message: "Create this cycle?",
					preview: human,
					prompter,
					runtime,
				});
			}
		}
		const result = await commitCycleParsed({
			args: {
				...input,
				...(expectedCopySnapshot === undefined ? {} : { expectedCopySnapshot }),
				idempotencyKey,
			},
			context,
			name: "cycles.create",
			schema: cycleCreateResultSchema,
		});
		writeMutationSuccess({
			context,
			data: result,
			human: `Created cycle\n${renderCycle(result.cycle)}\nCategories copied: ${result.copiedCategories.length}`,
			meta: { dryRun: false, idempotencyKey },
			runtime,
		});
	});
};

interface CycleEditOptions {
	dryRun?: boolean;
	endDateExclusive?: string;
	idempotencyKey?: string;
	ifRevision?: string;
	name?: string;
	startDate?: string;
}

export const runCycleEdit = async (
	cycleId: string | undefined,
	options: CycleEditOptions,
	command: Command,
	runtime: CliRuntime
): Promise<void> => {
	const fields = {
		...(options.name === undefined ? {} : { name: requiredName(options.name) }),
		...(options.startDate === undefined
			? {}
			: { startDate: parseDate(options.startDate) }),
		...(options.endDateExclusive === undefined
			? {}
			: { endDateExclusive: parseDate(options.endDateExclusive) }),
	};
	const globalOptions = resolveCycleOptions(command, runtime);
	const dryRun = options.dryRun === true;
	const hasFields = Object.keys(fields).length > 0;
	const prompter = hasFields
		? await getPrompter(globalOptions, runtime)
		: await getPrompter(globalOptions, runtime, true);
	let expectedRevision =
		options.ifRevision === undefined
			? undefined
			: parseRevision(options.ifRevision);
	if (
		globalOptions.nonInteractive &&
		!dryRun &&
		expectedRevision === undefined
	) {
		throw new CliError(
			"NON_INTERACTIVE_INPUT_REQUIRED",
			"Non-interactive editing requires --if-revision"
		);
	}
	const idempotencyKey = resolveIdempotencyKey({
		dryRun,
		nonInteractive: globalOptions.nonInteractive,
		provided: options.idempotencyKey,
		runtime,
	});
	await withBackend(command, runtime, async (context) => {
		const id = await resolveCycleId(cycleId, command, runtime, context);
		if (!hasFields || (!dryRun && expectedRevision === undefined)) {
			const before = await queryParsed(
				context,
				"cycles.get",
				{ cycleId: id },
				cycleDetailSchema
			);
			expectedRevision ??= before.revision;
			if (!hasFields && prompter) {
				fields.name = requiredName(
					await prompter.text({
						initialValue: before.name,
						message: "Cycle name",
					})
				);
				fields.startDate = parseDate(
					await prompter.date({
						initialValue: before.startDate,
						message: "Start date (inclusive)",
					})
				);
				fields.endDateExclusive = parseDate(
					await prompter.date({
						initialValue: before.endDateExclusive,
						message: "End date (exclusive)",
					})
				);
			}
		}
		const input = { ...fields, cycleId: id, expectedRevision };
		if (dryRun || prompter) {
			const preview = await queryParsed(
				context,
				"cycles.previewUpdate",
				input,
				cycleUpdatePreviewSchema
			);
			const human = `Before\n${renderCycle(preview.before)}\nAfter\n${renderCycle(preview.after)}\nExisting expenses will not be reassigned.`;
			if (dryRun) {
				writeMutationSuccess({
					context,
					data: preview,
					human,
					meta: { dryRun: true, expectedRevision: preview.before.revision },
					runtime,
				});
				return;
			}
			await confirmMutation({
				message: "Save these cycle changes?",
				preview: human,
				prompter,
				runtime,
			});
		}
		const result = await commitCycleParsed({
			args: { ...input, idempotencyKey },
			context,
			name: "cycles.update",
			schema: cycleDetailSchema,
		});
		writeMutationSuccess({
			context,
			data: result,
			human: `Updated cycle\n${renderCycle(result)}\nRevision: ${result.revision}\nExisting expenses were not reassigned.`,
			meta: { dryRun: false, expectedRevision, idempotencyKey },
			runtime,
		});
	});
};

interface CycleDeleteOptions {
	confirmationToken?: string;
	dryRun?: boolean;
	idempotencyKey?: string;
	ifRevision?: string;
}

const renderDeletionPreview = (
	preview: import("zod").z.infer<typeof cycleDeletePreviewSchema>
): string =>
	`${renderCycle(preview.cycle)}\nRevision: ${preview.cycle.revision}\nPermanently deletes ${preview.categoryCount} categories.\nCycles with expenses cannot be deleted.\nConfirmation token: ${preview.confirmationToken}\nExpires: ${preview.expiresAt}`;

export const runCycleDelete = async (
	cycleId: string | undefined,
	options: CycleDeleteOptions,
	command: Command,
	runtime: CliRuntime
): Promise<void> => {
	if (
		options.dryRun &&
		(options.confirmationToken !== undefined ||
			options.ifRevision !== undefined)
	) {
		throw new CliError(
			"INVALID_INPUT",
			"--dry-run creates a new confirmation; do not provide a token or revision"
		);
	}
	const globalOptions = resolveCycleOptions(command, runtime);
	const dryRun = options.dryRun === true;
	let expectedRevision =
		options.ifRevision === undefined
			? undefined
			: parseRevision(options.ifRevision);
	let { confirmationToken } = options;
	if ((confirmationToken !== undefined) !== (expectedRevision !== undefined)) {
		throw new CliError(
			"INVALID_INPUT",
			"Provide both --confirmation-token and --if-revision"
		);
	}
	if (
		globalOptions.nonInteractive &&
		!dryRun &&
		!(confirmationToken && expectedRevision)
	) {
		throw new CliError(
			"NON_INTERACTIVE_INPUT_REQUIRED",
			"Non-interactive deletion requires --confirmation-token, --if-revision, and --idempotency-key"
		);
	}
	const idempotencyKey = resolveIdempotencyKey({
		dryRun,
		nonInteractive: globalOptions.nonInteractive,
		provided: options.idempotencyKey,
		runtime,
	});
	const prompter =
		dryRun || globalOptions.nonInteractive
			? undefined
			: await getPrompter(globalOptions, runtime, true);
	await withBackend(command, runtime, async (context) => {
		const id = await resolveCycleId(cycleId, command, runtime, context);
		if (dryRun || !(confirmationToken || expectedRevision)) {
			const preview = await mutationParsed({
				args: { cycleId: id },
				context,
				name: "cycles.previewDelete",
				schema: cycleDeletePreviewSchema,
			});
			if (dryRun) {
				writeMutationSuccess({
					context,
					data: preview,
					human: renderDeletionPreview(preview),
					meta: { dryRun: true },
					runtime,
				});
				return;
			}
			({ confirmationToken } = preview);
			expectedRevision = preview.cycle.revision;
			await confirmMutation({
				message: "Permanently delete this cycle and its categories?",
				preview: renderDeletionPreview(preview),
				prompter,
				runtime,
			});
		} else if (prompter) {
			const cycle = await queryParsed(
				context,
				"cycles.get",
				{ cycleId: id },
				cycleDetailSchema
			);
			await confirmMutation({
				message: "Permanently delete this cycle and all its categories?",
				preview: renderCycle(cycle),
				prompter,
				runtime,
			});
		}
		const result = await commitCycleParsed({
			args: {
				confirmationToken,
				cycleId: id,
				expectedRevision,
				idempotencyKey,
			},
			context,
			name: "cycles.remove",
			schema: cycleDeleteResultSchema,
		});
		writeMutationSuccess({
			context,
			data: result,
			human: `Deleted cycle: ${result.cycle.name}\nCategories deleted: ${result.deletedCategoryCount}`,
			meta: { dryRun: false, expectedRevision, idempotencyKey },
			runtime,
		});
	});
};

export const runCycleGet = async (
	cycleId: string | undefined,
	command: Command,
	runtime: CliRuntime
): Promise<void> => {
	await withBackend(command, runtime, async (context) => {
		const id = await resolveCycleId(cycleId, command, runtime, context);
		const cycle = await queryParsed(
			context,
			"cycles.get",
			{ cycleId: id },
			cycleDetailSchema
		);
		writeMutationSuccess({
			context,
			data: cycle,
			human: `${renderCycle(cycle)}\nRevision: ${cycle.revision}`,
			meta: {},
			runtime,
		});
	});
};
