import type { Command } from "commander";
import type { OperationOutput } from "../core/operations.js";
import { resolveIdempotencyKey } from "../domain/mutation-input.js";
import { CliError } from "../errors.js";
import { resolveGlobalOptions } from "../options.js";
import { escapeTerminalText } from "../output/human.js";
import type { CliRuntime } from "../runtime.js";
import { confirmMutation, getPrompter } from "./interactive-support.js";
import { withBackend, writeMutationSuccess } from "./mutation-support.js";

interface LifecycleOptions {
	dryRun?: boolean;
	idempotencyKey?: string;
	ifLifecycleSnapshot?: string;
}

const snapshotPattern = /^[a-f0-9]{64}$/u;
const stateLabel = (isArchived: boolean): string =>
	isArchived ? "Archived" : "Active";

const renderPreview = (
	preview: OperationOutput<"accountTypes.previewLifecycle">
): string => {
	const { after, before, changed, id, lifecycleSnapshot, name } = preview;
	return [
		`${escapeTerminalText(name)} (${id}): ${stateLabel(before.isArchived)} → ${stateLabel(after.isArchived)}${changed ? "" : " (already in the requested state)"}`,
		after.isArchived
			? "Unavailable for new assignments. Existing accounts keep this type."
			: "Available for new assignments. Existing accounts keep this type.",
		"Account status, default account, balances, and ledger will not change.",
		`Lifecycle snapshot: ${lifecycleSnapshot}`,
	].join("\n");
};

export const runAccountTypeLifecycle = async (
	verb: "archive" | "reactivate",
	accountTypeId: string,
	options: LifecycleOptions,
	command: Command,
	runtime: CliRuntime
): Promise<void> => {
	const input = { accountTypeId, isArchived: verb === "archive" };
	const dryRun = options.dryRun === true;
	const snapshot = options.ifLifecycleSnapshot;
	if (snapshot !== undefined && (dryRun || !snapshotPattern.test(snapshot))) {
		throw new CliError(
			"INVALID_INPUT",
			"--if-lifecycle-snapshot must be a snapshot from --dry-run and cannot be combined with --dry-run"
		);
	}
	const globalOptions = resolveGlobalOptions(command, runtime.environment);
	const prompter = await getPrompter(globalOptions, runtime);
	if (!(dryRun || prompter || snapshot)) {
		throw new CliError(
			"NON_INTERACTIVE_INPUT_REQUIRED",
			"Non-interactive account type lifecycle changes require --if-lifecycle-snapshot from a reviewed dry run"
		);
	}
	const idempotencyKey = resolveIdempotencyKey({
		dryRun,
		nonInteractive: !prompter,
		provided: options.idempotencyKey,
		runtime,
	});

	await withBackend(command, runtime, async (context) => {
		let expectedLifecycleSnapshot = snapshot;
		if (dryRun || prompter) {
			const preview = await context.operations.invoke(
				"accountTypes.previewLifecycle",
				input
			);
			if (snapshot !== undefined && snapshot !== preview.lifecycleSnapshot) {
				throw new CliError(
					"ACCOUNT_TYPE_LIFECYCLE_CONFLICT",
					"The account type lifecycle change no longer matches the reviewed preview"
				);
			}
			expectedLifecycleSnapshot = preview.lifecycleSnapshot;
			const human = renderPreview(preview);
			if (dryRun) {
				writeMutationSuccess({
					context,
					data: preview,
					human,
					meta: { dryRun: true },
					runtime,
				});
				return;
			}
			await confirmMutation({
				message: input.isArchived
					? "Archive this account type?"
					: "Reactivate this account type?",
				preview: human,
				prompter,
				runtime,
			});
		}
		if (!(expectedLifecycleSnapshot && idempotencyKey)) {
			throw new CliError(
				"INTERNAL_ERROR",
				"Missing snapshot or key for account type lifecycle change"
			);
		}
		const result = await context.operations
			.invoke("accountTypes.setLifecycle", {
				...input,
				expectedLifecycleSnapshot,
				idempotencyKey,
			})
			.catch((error: unknown) => {
				if (
					error instanceof CliError &&
					error.code === "NETWORK_ERROR" &&
					error.details.outcome === "unknown"
				) {
					const snapshotFlag =
						snapshot === undefined
							? `--if-lifecycle-snapshot ${expectedLifecycleSnapshot}`
							: "the original --if-lifecycle-snapshot";
					const keyFlag =
						options.idempotencyKey === undefined
							? `--idempotency-key ${idempotencyKey}`
							: "the original --idempotency-key";
					throw new CliError(
						error.code,
						`The account type change outcome is uncertain. Check account-types list --include-archived. To replay within 30 days, keep the original command and inputs (including --agent if used) and use --non-interactive with ${snapshotFlag} and ${keyFlag}.`,
						{
							cause: error,
							details: {
								...error.details,
								lifecycleSnapshot: expectedLifecycleSnapshot,
							},
							retryable: error.retryable,
						}
					);
				}
				throw error;
			});
		const outcome = result.changed
			? stateLabel(result.isArchived)
			: `Already ${stateLabel(result.isArchived).toLowerCase()}`;
		writeMutationSuccess({
			context,
			data: result,
			human: `${outcome}: ${escapeTerminalText(result.name)} (${result.id})`,
			meta: { dryRun: false, idempotencyKey },
			runtime,
		});
	});
};
