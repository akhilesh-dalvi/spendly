import type { Command } from "commander";
import type { OperationOutput } from "../core/operations.js";
import { resolveIdempotencyKey } from "../domain/mutation-input.js";
import { CliError } from "../errors.js";
import { resolveGlobalOptions } from "../options.js";
import { escapeTerminalText } from "../output/human.js";
import type { CliRuntime } from "../runtime.js";
import { confirmMutation, getPrompter } from "./interactive-support.js";
import { withBackend, writeMutationSuccess } from "./mutation-support.js";

interface CategoryTypeAddOptions {
	color?: string;
	dryRun?: boolean;
	idempotencyKey?: string;
	name: string;
}

const renderType = ({ color, name }: { color: string; name: string }): string =>
	`Name: ${name}\nColor: ${color}`;

export const runCategoryTypeAdd = async (
	options: CategoryTypeAddOptions,
	command: Command,
	runtime: CliRuntime
): Promise<void> => {
	const input = {
		...(options.color === undefined ? {} : { color: options.color }),
		name: options.name,
	};
	const globalOptions = resolveGlobalOptions(command, runtime.environment);
	const prompter = await getPrompter(globalOptions, runtime);
	const dryRun = options.dryRun === true;
	const idempotencyKey = resolveIdempotencyKey({
		dryRun,
		nonInteractive: !prompter,
		provided: options.idempotencyKey,
		runtime,
	});

	await withBackend(command, runtime, async (context) => {
		if (dryRun || prompter) {
			const preview = await context.operations.invoke(
				"categoryTypes.previewCreate",
				input
			);
			const human = renderType(preview);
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
				message: "Create this category type?",
				preview: human,
				prompter,
				runtime,
			});
		}
		if (!idempotencyKey) {
			throw new CliError(
				"INTERNAL_ERROR",
				"Missing key for category type creation"
			);
		}
		const type = await context.operations
			.invoke("categoryTypes.create", { ...input, idempotencyKey })
			.catch((error: unknown) => {
				if (
					prompter &&
					error instanceof CliError &&
					error.code === "NETWORK_ERROR" &&
					error.details.outcome === "unknown"
				) {
					const retryKey =
						options.idempotencyKey === undefined
							? `--idempotency-key ${idempotencyKey}`
							: "the original --idempotency-key";
					throw new CliError(
						error.code,
						`The category type save outcome is uncertain. If retrying, use the same inputs with --non-interactive and ${retryKey}`,
						{ cause: error, details: error.details, retryable: error.retryable }
					);
				}
				throw error;
			});
		writeMutationSuccess({
			context,
			data: type,
			human: `Created category type\n${renderType(type)}\nID: ${type.id}`,
			meta: { dryRun: false, idempotencyKey },
			runtime,
		});
	});
};

interface CategoryTypeEditOptions extends Partial<CategoryTypeAddOptions> {
	ifEditSnapshot?: string;
}

const editSnapshotPattern = /^[a-f0-9]{64}$/u;
const hexColorPattern = /^#[\da-f]{6}$/iu;

const renderColor = (color: string | null, swatch: boolean): string => {
	if (color === null) {
		return "(not set)";
	}
	if (!(swatch && color.length === 7 && hexColorPattern.test(color))) {
		return escapeTerminalText(color);
	}
	const red = Number.parseInt(color.slice(1, 3), 16);
	const green = Number.parseInt(color.slice(3, 5), 16);
	const blue = Number.parseInt(color.slice(5, 7), 16);
	const esc = String.fromCharCode(27);
	return `${esc}[38;2;${red};${green};${blue}m■${esc}[39m ${color}`;
};

const renderEditPreview = (
	{ before, after }: OperationOutput<"categoryTypes.previewEdit">,
	swatch: boolean
): string => {
	const name = escapeTerminalText(before.name);
	const color = renderColor(before.color, swatch);
	return [
		`Category type: ${escapeTerminalText(before.id)}`,
		`Name: ${before.name === after.name ? name : `${name} → ${escapeTerminalText(after.name)}`}`,
		`Color: ${before.color === after.color ? color : `${color} → ${renderColor(after.color, swatch)}`}`,
		"Category and expense assignments and amounts will not change.",
	].join("\n");
};

export const runCategoryTypeEdit = async (
	categoryTypeId: string,
	options: CategoryTypeEditOptions,
	command: Command,
	runtime: CliRuntime
): Promise<void> => {
	const { color, name, ifEditSnapshot: snapshot } = options;
	if (name === undefined && color === undefined) {
		throw new CliError("INVALID_INPUT", "Provide --name or --color to edit");
	}
	if (
		color !== undefined &&
		(color.length !== 7 || !hexColorPattern.test(color))
	) {
		throw new CliError("INVALID_INPUT", "--color must be #RRGGBB");
	}
	const input = {
		categoryTypeId,
		...(color === undefined ? {} : { color }),
		...(name === undefined ? {} : { name }),
	};
	const dryRun = options.dryRun === true;
	if (
		snapshot !== undefined &&
		(dryRun || !editSnapshotPattern.test(snapshot))
	) {
		throw new CliError(
			"INVALID_INPUT",
			"--if-edit-snapshot must be a snapshot from --dry-run and cannot be combined with --dry-run"
		);
	}
	const globalOptions = resolveGlobalOptions(command, runtime.environment);
	const prompter = await getPrompter(globalOptions, runtime);
	if (!(dryRun || prompter || snapshot)) {
		throw new CliError(
			"NON_INTERACTIVE_INPUT_REQUIRED",
			"Non-interactive category type edits require --if-edit-snapshot from a reviewed dry run"
		);
	}
	const idempotencyKey = resolveIdempotencyKey({
		dryRun,
		nonInteractive: !prompter,
		provided: options.idempotencyKey,
		runtime,
	});
	const colorAllowed =
		globalOptions.color &&
		!globalOptions.accessible &&
		runtime.environment.TERM !== "dumb";

	await withBackend(command, runtime, async (context) => {
		let expectedEditSnapshot = snapshot;
		if (dryRun || prompter) {
			const preview = await context.operations.invoke(
				"categoryTypes.previewEdit",
				input
			);
			if (snapshot !== undefined && snapshot !== preview.editSnapshot) {
				throw new CliError(
					"CATEGORY_TYPE_EDIT_CONFLICT",
					"The category type edit no longer matches the reviewed preview; review a fresh preview"
				);
			}
			expectedEditSnapshot = preview.editSnapshot;
			const stream = dryRun ? runtime.stdout : runtime.stderr;
			const human = renderEditPreview(
				preview,
				colorAllowed && stream.isTTY === true
			);
			if (dryRun) {
				writeMutationSuccess({
					context,
					data: preview,
					human: `${human}\nEdit snapshot: ${preview.editSnapshot}`,
					meta: { dryRun: true },
					runtime,
				});
				return;
			}
			await confirmMutation({
				message: "Save these category type changes?",
				preview: human,
				prompter,
				runtime,
			});
		}
		if (!(expectedEditSnapshot && idempotencyKey)) {
			throw new CliError(
				"INTERNAL_ERROR",
				"Missing snapshot or key for category type edit"
			);
		}
		const type = await context.operations
			.invoke("categoryTypes.edit", {
				...input,
				expectedEditSnapshot,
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
							? `--if-edit-snapshot ${expectedEditSnapshot}`
							: "the original --if-edit-snapshot";
					const keyFlag =
						options.idempotencyKey === undefined
							? `--idempotency-key ${idempotencyKey}`
							: "the original --idempotency-key";
					throw new CliError(
						error.code,
						`The category type save outcome is uncertain. Check with category-types list. To replay within 30 days, keep the original inputs (including --agent if used) and use --non-interactive with ${snapshotFlag} and ${keyFlag}.`,
						{
							cause: error,
							details: { ...error.details, editSnapshot: expectedEditSnapshot },
							retryable: error.retryable,
						}
					);
				}
				throw error;
			});
		writeMutationSuccess({
			context,
			data: type,
			human: `Updated category type\nName: ${escapeTerminalText(type.name)}\nColor: ${renderColor(type.color, colorAllowed && runtime.stdout.isTTY === true)}\nID: ${escapeTerminalText(type.id)}`,
			meta: { dryRun: false, idempotencyKey },
			runtime,
		});
	});
};
