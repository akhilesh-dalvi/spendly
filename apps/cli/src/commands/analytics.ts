import type { Command } from "commander";
import { createBackendCommandContext } from "../client/convex-client.js";
import { CliError } from "../errors.js";
import { writeSuccess } from "../output/index.js";
import type { CliRuntime } from "../runtime.js";

const OPT_IN_GUIDANCE =
	"To opt in, review the disclosure in signed-in Spendly Web Settings. The CLI never opts you in.";

const runAnalytics = async (
	withdraw: boolean,
	command: Command,
	runtime: CliRuntime
): Promise<void> => {
	const context = await createBackendCommandContext(command, runtime);
	try {
		const status = await context.operations.invoke("analytics.status", {});
		if (!status.subject) {
			throw new CliError(
				"AUTHENTICATION_REQUIRED",
				"Sign in to Spendly and finish account setup before managing analytics"
			);
		}
		if (withdraw) {
			await context.operations.invoke("analytics.withdraw", {
				expectedSubject: status.subject,
			});
		}
		const preference = withdraw
			? { allowed: false, decision: "withdrawn", stale: false }
			: {
					allowed: status.allowed,
					decision: status.decision,
					stale: status.stale,
				};
		const human = withdraw
			? `Analytics preference withdrawn.\n${OPT_IN_GUIDANCE}`
			: `Analytics preference: ${preference.decision}\nAllowed: ${preference.allowed ? "yes" : "no"}\nNotice stale: ${preference.stale ? "yes" : "no"}\n${OPT_IN_GUIDANCE}`;
		writeSuccess(
			context.globalOptions.json ? preference : human,
			{
				globalOptions: context.globalOptions,
				runtime,
			},
			context.warnings.length > 0 ? { warnings: context.warnings } : {}
		);
	} finally {
		context.dispose();
	}
};

export const registerAnalyticsCommands = (
	program: Command,
	runtime: CliRuntime
): void => {
	const analytics = program
		.command("analytics")
		.description("Inspect or withdraw your signed-in analytics preference")
		.addHelpText("after", `\n${OPT_IN_GUIDANCE}`);
	analytics
		.command("status")
		.description("Show the analytics preference without changing it")
		.action(async (_options, command: Command) => {
			await runAnalytics(false, command, runtime);
		});
	analytics
		.command("withdraw")
		.description("Withdraw analytics permission, including for a stale notice")
		.action(async (_options, command: Command) => {
			await runAnalytics(true, command, runtime);
		});
};
