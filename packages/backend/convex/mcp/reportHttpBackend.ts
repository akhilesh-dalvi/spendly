import { makeFunctionReference } from "convex/server";
import type { ActionCtx } from "../_generated/server";
import type { McpCredential } from "./access";
import { preferencesWritesEnabled, reportsEnabled } from "./config";
import { preferenceRefs } from "./preferences";
import { retainReceipt } from "./receiptRetention";
import type { ReportBackend } from "./reportContracts";
import { reportRefs } from "./reports";
import type { PreferenceBackend } from "./reportTools";

const mintRef = makeFunctionReference<
	"action",
	{ count: number },
	Array<{ secret: string; hash: string }>
>("mcp/crypto:mintCredentials");
export function createReportBackends(
	ctx: ActionCtx,
	credential: McpCredential,
	signal: AbortSignal
): {
	reports: ReportBackend | undefined;
	preferences: PreferenceBackend | undefined;
} {
	const reports: ReportBackend | undefined = reportsEnabled()
		? {
				categoryReport: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(reportRefs.category, {
						...credential,
						...input,
					});
				},
				compareCycles: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(reportRefs.compare, {
						...credential,
						...input,
					});
				},
				cycleReport: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(reportRefs.cycle, {
						...credential,
						...input,
					});
				},
				expenseReport: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(reportRefs.expenses, {
						...credential,
						...input,
					});
				},
			}
		: undefined;
	const preferences: PreferenceBackend | undefined = preferencesWritesEnabled()
		? {
				commit: async (operationId) => {
					signal.throwIfAborted();
					return await ctx.runMutation(preferenceRefs.commit, {
						...credential,
						operationId,
					});
				},
				prepare: async (input) => {
					signal.throwIfAborted();
					await ctx.runQuery(preferenceRefs.preflight, {
						...credential,
						input,
					});
					signal.throwIfAborted();
					const [minted] = await ctx.runAction(mintRef, { count: 1 });
					signal.throwIfAborted();
					return await ctx.runMutation(preferenceRefs.prepare, {
						...credential,
						input,
						operationId: minted.secret,
					});
				},
				receipt: async (operationId) => {
					signal.throwIfAborted();
					return retainReceipt(
						await ctx.runQuery(preferenceRefs.receipt, {
							...credential,
							operationId,
						})
					);
				},
			}
		: undefined;
	return { preferences, reports };
}
