import type { Command } from "commander";
import type { OperationOutput } from "../core/operations.js";
import { resolveIdempotencyKey } from "../domain/mutation-input.js";
import { CliError } from "../errors.js";
import { resolveGlobalOptions } from "../options.js";
import { escapeTerminalText } from "../output/human.js";
import type { CliRuntime } from "../runtime.js";
import { confirmMutation, getPrompter } from "./interactive-support.js";
import { withBackend, writeMutationSuccess } from "./mutation-support.js";

interface TagDeleteOptions {
	confirmationToken?: string;
	dryRun?: boolean;
	idempotencyKey?: string;
}

const expenseCount = (count: number): string =>
	`${count} ${count === 1 ? "expense" : "expenses"}`;

const renderPreview = (
	preview: OperationOutput<"tags.previewDelete">
): string => {
	const { id, name } = preview.tag;
	return [
		`Tag: ${escapeTerminalText(JSON.stringify(name))} (${id})`,
		`This permanently deletes the tag and detaches it from ${expenseCount(preview.affectedExpenseCount)}.`,
		"No expenses will be deleted. Other tags, amounts, accounts, balances, and ledger history will not change.",
	].join("\n");
};

export const runTagDelete = async (
	tagId: string,
	options: TagDeleteOptions,
	command: Command,
	runtime: CliRuntime
): Promise<void> => {
	const dryRun = options.dryRun === true;
	const globalOptions = resolveGlobalOptions(command, runtime.environment);
	const prompter = dryRun
		? undefined
		: await getPrompter(globalOptions, runtime);
	if (options.confirmationToken !== undefined && (dryRun || prompter)) {
		throw new CliError(
			"INVALID_INPUT",
			"Use a reviewed confirmation token only when committing with --non-interactive"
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
			const preview = await context.operations.invoke("tags.previewDelete", {
				tagId,
			});
			const human = renderPreview(preview);
			if (dryRun) {
				writeMutationSuccess({
					context,
					data: preview,
					human: `${human}\nConfirmation token: ${preview.confirmationToken}\nExpires: ${preview.expiresAt}`,
					meta: { dryRun: true },
					runtime,
				});
				return;
			}
			await confirmMutation({
				message: "Permanently delete this tag?",
				preview: human,
				prompter,
				runtime,
			});
			({ confirmationToken } = preview);
		}
		if (!(confirmationToken && idempotencyKey)) {
			throw new CliError(
				"INTERNAL_ERROR",
				"Missing tag deletion confirmation or key"
			);
		}
		const input = { confirmationToken, idempotencyKey, tagId };
		const result = await context.operations
			.invoke("tags.delete", input)
			.catch((error: unknown) => {
				if (
					error instanceof CliError &&
					error.code === "NETWORK_ERROR" &&
					error.details.outcome === "unknown"
				) {
					const recovery = { ...input, agent: globalOptions.agent };
					const guidance =
						"The tag deletion outcome is uncertain. Check spendly tags list. If replaying within 30 days, use --non-interactive with the original inputs and --agent if originally used.";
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
			human: `Deleted tag ${result.tagId}. Detached from ${expenseCount(result.detachedExpenseCount)}.`,
			meta: { dryRun: false, idempotencyKey },
			runtime,
		});
	});
};
