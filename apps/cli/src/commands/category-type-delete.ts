import type { Command } from "commander";
import type { OperationOutput } from "../core/operations.js";
import { resolveIdempotencyKey } from "../domain/mutation-input.js";
import { CliError } from "../errors.js";
import {
	type InteractivePrompter,
	PromptCancelledError,
	type PromptOption,
} from "../input/types.js";
import { resolveGlobalOptions } from "../options.js";
import { escapeTerminalText, renderHumanLines } from "../output/human.js";
import type { CliRuntime } from "../runtime.js";
import { confirmMutation, getPrompter } from "./interactive-support.js";
import { withBackend, writeMutationSuccess } from "./mutation-support.js";

interface CategoryTypeDeleteOptions {
	confirmationToken?: string;
	dryRun?: boolean;
	idempotencyKey?: string;
	includeCategories?: boolean;
}

type DeletePreview = OperationOutput<"categoryTypes.previewDelete">;
const deleteQuestion = "Permanently delete this category type?";

const renderImpact = ({
	affectedCategoryCount,
	categoryType,
}: DeletePreview): string =>
	[
		`Category type: ${escapeTerminalText(categoryType.name)} (${categoryType.id})`,
		`Categories that will lose this type across all cycles (including hidden): ${affectedCategoryCount}.`,
		"Affected categories move to Uncategorized (no type) in grouped reports. Their expenses stay categorized.",
		"Categories, expenses, plans, balances, and ledger entries are kept.",
	].join("\n");

const renderCategories = ({ categories }: DeletePreview): string =>
	(categories ?? [])
		.map(
			({ cycleId, id, isHidden, name }) =>
				`${escapeTerminalText(name)}${isHidden ? " [hidden]" : ""} (${id}, cycle ${cycleId})`
		)
		.join("\n");

const reviewDelete = async (
	preview: DeletePreview,
	prompter: InteractivePrompter,
	runtime: CliRuntime
): Promise<void> => {
	const impact = renderImpact(preview);
	const options: PromptOption<"cancel" | "review" | "delete">[] = [
		{ label: "Cancel", value: "cancel" },
	];
	if (preview.affectedCategoryCount > 0) {
		options.push({
			label: `Review ${preview.affectedCategoryCount} linked ${preview.affectedCategoryCount === 1 ? "category" : "categories"}`,
			value: "review",
		});
	}
	options.push({ label: "Delete category type", value: "delete" });
	runtime.stderr.write(
		`${renderHumanLines(impact.split("\n"), { columns: runtime.promptOutput?.columns })}\n`
	);
	const action = await prompter.select({
		initialValue: "cancel",
		message: deleteQuestion,
		options,
	});
	if (action === "cancel") {
		throw new PromptCancelledError();
	}
	if (action === "review") {
		await confirmMutation({
			message: deleteQuestion,
			preview: `${renderCategories(preview)}\n\n${impact}`,
			prompter,
			runtime,
		});
	}
};

export const runCategoryTypeDelete = async (
	categoryTypeId: string,
	options: CategoryTypeDeleteOptions,
	command: Command,
	runtime: CliRuntime
): Promise<void> => {
	const dryRun = options.dryRun === true;
	if (
		(dryRun && options.confirmationToken !== undefined) ||
		(!dryRun && options.includeCategories)
	) {
		throw new CliError(
			"INVALID_INPUT",
			"Use --include-categories only with --dry-run, and a confirmation token only when committing"
		);
	}
	const globalOptions = resolveGlobalOptions(command, runtime.environment);
	const prompter = dryRun
		? undefined
		: await getPrompter(globalOptions, runtime);
	if (prompter && options.confirmationToken !== undefined) {
		throw new CliError(
			"INVALID_INPUT",
			"To use a previously reviewed token, use --non-interactive with the original inputs"
		);
	}
	if (
		!(
			dryRun ||
			prompter ||
			(options.confirmationToken && options.idempotencyKey)
		)
	) {
		throw new CliError(
			"NON_INTERACTIVE_INPUT_REQUIRED",
			"Review --dry-run first; non-interactive deletion requires --confirmation-token and --idempotency-key"
		);
	}
	const idempotencyKey = resolveIdempotencyKey({
		dryRun,
		nonInteractive: !prompter,
		provided: options.idempotencyKey,
		runtime,
	});
	await withBackend(command, runtime, async (context) => {
		let { confirmationToken } = options;
		if (dryRun || prompter) {
			const includeCategories =
				prompter !== undefined || options.includeCategories === true;
			const preview = await context.operations.invoke(
				"categoryTypes.previewDelete",
				{
					categoryTypeId,
					...(includeCategories ? { includeCategories: true } : {}),
				}
			);
			if (
				includeCategories &&
				preview.categories?.length !== preview.affectedCategoryCount
			) {
				throw new CliError(
					"INTERNAL_ERROR",
					"The exact category preview was not returned; nothing was deleted"
				);
			}
			if (dryRun) {
				writeMutationSuccess({
					context,
					data: preview,
					human: [
						renderImpact(preview),
						renderCategories(preview),
						`Confirmation token: ${preview.confirmationToken}`,
						`Expires: ${preview.expiresAt}`,
					]
						.filter(Boolean)
						.join("\n"),
					meta: { dryRun: true },
					runtime,
				});
				return;
			}
			if (prompter) {
				await reviewDelete(preview, prompter, runtime);
			}
			({ confirmationToken } = preview);
		}
		if (!(confirmationToken && idempotencyKey)) {
			throw new CliError(
				"INTERNAL_ERROR",
				"Missing category type deletion confirmation or key"
			);
		}
		const input = { categoryTypeId, confirmationToken, idempotencyKey };
		const result = await context.operations
			.invoke("categoryTypes.delete", input)
			.catch((error: unknown) => {
				if (
					error instanceof CliError &&
					error.code === "NETWORK_ERROR" &&
					error.details.outcome === "unknown"
				) {
					const recovery = { ...input, agent: globalOptions.agent };
					const guidance =
						"The category type deletion outcome is uncertain. Check category-types list. If replaying, use --non-interactive with the original inputs and --agent if originally used.";
					throw new CliError(
						error.code,
						globalOptions.json
							? guidance
							: `${guidance}\n${JSON.stringify(recovery)}`,
						{
							cause: error,
							details: { ...error.details, recovery },
							retryable: error.retryable,
						}
					);
				}
				throw error;
			});
		writeMutationSuccess({
			context,
			data: result,
			human: `Deleted category type: ${escapeTerminalText(result.categoryType.name)}\nCategories unlinked: ${result.unlinkedCategoryCount}`,
			meta: { dryRun: false, idempotencyKey },
			runtime,
		});
	});
};
