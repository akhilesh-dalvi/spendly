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
import { renderHumanLines } from "../output/human.js";
import type { CliRuntime } from "../runtime.js";
import { confirmMutation, getPrompter } from "./interactive-support.js";
import { withBackend, writeMutationSuccess } from "./mutation-support.js";

interface CategoryDeleteOptions {
	confirmationToken?: string;
	dryRun?: boolean;
	idempotencyKey?: string;
	includeExpenses?: boolean;
}

type DeletePreview = OperationOutput<"categories.previewDelete">;

const terminalText = (value: string): string =>
	value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ");

const renderAmount = (
	amount: DeletePreview["category"]["plannedAmount"],
	currency: string
): string => {
	if (amount === null) {
		return "None";
	}
	return typeof amount === "number"
		? `${amount} ${terminalText(currency)}`
		: `Invalid (${amount})`;
};

const renderImpact = (preview: DeletePreview): string => {
	const { affectedExpenseCount, category, preferredCurrency } = preview;
	return [
		`Category: ${terminalText(category.name)} (${category.id})`,
		`Cycle: ${terminalText(category.cycleName)} (${category.cycleId})`,
		`Plan to remove: ${renderAmount(category.plannedAmount, preferredCurrency)}`,
		`Expenses that will become uncategorized: ${affectedExpenseCount}. No expenses will be deleted.`,
		"Expense cycles, account assignments, balances, and ledger history will not change.",
	].join("\n");
};

const renderExpenses = (preview: DeletePreview): string =>
	(preview.expenses ?? [])
		.map(
			(expense) =>
				`${terminalText(expense.date)}  ${renderAmount(expense.amount, preview.preferredCurrency)}  ${terminalText(expense.description)} (${expense.id})`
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
	if (preview.affectedExpenseCount > 0) {
		options.push({
			label: `Review ${preview.affectedExpenseCount} linked expenses`,
			value: "review",
		});
	}
	options.push({ label: "Delete category", value: "delete" });
	runtime.stderr.write(
		`${renderHumanLines(impact.split("\n"), { columns: runtime.promptOutput?.columns })}\n`
	);
	const action = await prompter.select({
		initialValue: "cancel",
		message: "Permanently delete this category?",
		options,
	});
	if (action === "cancel") {
		throw new PromptCancelledError();
	}
	if (action === "review") {
		await confirmMutation({
			message: "Permanently delete this category?",
			preview: `${renderExpenses(preview)}\n\n${impact}`,
			prompter,
			runtime,
		});
	}
};

export const runCategoryDelete = async (
	categoryId: string,
	options: CategoryDeleteOptions,
	command: Command,
	runtime: CliRuntime
): Promise<void> => {
	const dryRun = options.dryRun === true;
	if (
		(dryRun && options.confirmationToken !== undefined) ||
		(!dryRun && options.includeExpenses)
	) {
		throw new CliError(
			"INVALID_INPUT",
			"Use --include-expenses only with --dry-run, and a confirmation token only when committing"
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
			const includeExpenses =
				prompter !== undefined || options.includeExpenses === true;
			const preview = await context.operations.invoke(
				"categories.previewDelete",
				{
					categoryId,
					...(includeExpenses ? { includeExpenses: true } : {}),
				}
			);
			if (
				includeExpenses &&
				preview.expenses?.length !== preview.affectedExpenseCount
			) {
				throw new CliError(
					"INTERNAL_ERROR",
					"The exact expense preview was not returned; nothing was deleted"
				);
			}
			if (dryRun) {
				const expenses = renderExpenses(preview);
				writeMutationSuccess({
					context,
					data: preview,
					human: [
						renderImpact(preview),
						expenses,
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
				"Missing category deletion confirmation or key"
			);
		}
		const input = { categoryId, confirmationToken, idempotencyKey };
		const result = await context.operations
			.invoke("categories.delete", input)
			.catch((error: unknown) => {
				if (
					error instanceof CliError &&
					error.code === "NETWORK_ERROR" &&
					error.details.outcome === "unknown"
				) {
					const recovery = { ...input, agent: globalOptions.agent };
					const guidance =
						"The category deletion outcome is uncertain. Check the cycle's category list. If replaying, use --non-interactive with the original inputs and --agent if originally used.";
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
			human: `Deleted category: ${result.categoryId}\nExpenses kept and uncategorized: ${result.uncategorizedExpenseCount}`,
			meta: { dryRun: false, idempotencyKey },
			runtime,
		});
	});
};
