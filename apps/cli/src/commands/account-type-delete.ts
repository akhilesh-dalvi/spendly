import type { Command } from "commander";
import type { OperationOutput } from "../core/operations.js";
import { resolveIdempotencyKey } from "../domain/mutation-input.js";
import { CliError } from "../errors.js";
import { resolveGlobalOptions } from "../options.js";
import { escapeTerminalText } from "../output/human.js";
import type { CliRuntime } from "../runtime.js";
import { confirmMutation, getPrompter } from "./interactive-support.js";
import { withBackend, writeMutationSuccess } from "./mutation-support.js";

interface AccountTypeDeleteOptions {
	confirmationToken?: string;
	dryRun?: boolean;
	idempotencyKey?: string;
}

type DeletePreview = OperationOutput<"accountTypes.previewDelete">;
const inUseMessage =
	"An active or archived account uses this type. Nothing was deleted.";

const renderPreview = (preview: DeletePreview): string => {
	const { id, isArchived, name } = preview.accountType;
	const label = `Account type: ${escapeTerminalText(name)} (${id}) — ${isArchived ? "Archived" : "Active"}`;
	if (!preview.canDelete) {
		const nextStep = isArchived
			? "This type is already archived."
			: `Use spendly account-types archive ${id} to retire it without changing existing assignments.`;
		return [label, inUseMessage, nextStep].join("\n");
	}
	return [
		label,
		"Unused: no active or archived accounts use this type.",
		"Only the type will be deleted. Accounts, balances, expenses, and ledger entries are unchanged.",
	].join("\n");
};

export const runAccountTypeDelete = async (
	accountTypeId: string,
	options: AccountTypeDeleteOptions,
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
			const preview = await context.operations.invoke(
				"accountTypes.previewDelete",
				{ accountTypeId }
			);
			const human = renderPreview(preview);
			if (dryRun) {
				writeMutationSuccess({
					context,
					data: preview,
					human: preview.canDelete
						? `${human}\nConfirmation token: ${preview.confirmationToken}\nExpires: ${preview.expiresAt}`
						: human,
					meta: { dryRun: true },
					runtime,
				});
				return;
			}
			if (!preview.canDelete) {
				throw new CliError("ACCOUNT_TYPE_IN_USE", human);
			}
			await confirmMutation({
				message: "Permanently delete this account type?",
				preview: human,
				prompter,
				runtime,
			});
			({ confirmationToken } = preview);
		}
		if (!(confirmationToken && idempotencyKey)) {
			throw new CliError(
				"INTERNAL_ERROR",
				"Missing account type deletion confirmation or key"
			);
		}
		const input = { accountTypeId, confirmationToken, idempotencyKey };
		const result = await context.operations
			.invoke("accountTypes.delete", input)
			.catch((error: unknown) => {
				if (
					error instanceof CliError &&
					error.code === "NETWORK_ERROR" &&
					error.details.outcome === "unknown"
				) {
					const recovery = { ...input, agent: globalOptions.agent };
					const guidance =
						"The account type deletion outcome is uncertain. Check account-types list --include-archived. If replaying within 30 days, use --non-interactive with the original inputs and --agent if originally used.";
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
			human: `Deleted account type: ${escapeTerminalText(result.accountType.name)}. No accounts or ledger entries were changed.`,
			meta: { dryRun: false, idempotencyKey },
			runtime,
		});
	});
};
