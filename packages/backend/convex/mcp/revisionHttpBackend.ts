import { makeFunctionReference } from "convex/server";
import type { ActionCtx } from "../_generated/server";
import type { McpCredential } from "./access";
import { cycleCopyEnabled, expenseEditsEnabled } from "./config";
import { cycleCopyRefs } from "./cycleCopies";
import { expenseEditRefs } from "./expenseEdits";
import { retainReceipt } from "./receiptRetention";
import type { CycleCopyBackend, ExpenseEditBackend } from "./revisionTools";

const mintRef = makeFunctionReference<
	"action",
	{ count: number },
	Array<{ secret: string; hash: string }>
>("mcp/crypto:mintCredentials");
export function createRevisionBackends(
	ctx: ActionCtx,
	credential: McpCredential,
	signal: AbortSignal
): {
	expenseEdits: ExpenseEditBackend | undefined;
	cycleCopies: CycleCopyBackend | undefined;
} {
	const expenseEdits: ExpenseEditBackend | undefined = expenseEditsEnabled()
		? {
				commit: async (input) => {
					signal.throwIfAborted();
					return await ctx.runMutation(expenseEditRefs.commit, {
						...credential,
						...input,
					});
				},
				prepare: async (input) => {
					signal.throwIfAborted();
					await ctx.runQuery(expenseEditRefs.preflight, {
						...credential,
						input,
					});
					signal.throwIfAborted();
					const [minted] = await ctx.runAction(mintRef, { count: 1 });
					signal.throwIfAborted();
					return await ctx.runMutation(expenseEditRefs.prepare, {
						...credential,
						input,
						operationId: minted.secret,
					});
				},
				receipt: async (operationId) => {
					signal.throwIfAborted();
					return retainReceipt(
						await ctx.runQuery(expenseEditRefs.receipt, {
							...credential,
							operationId,
						})
					);
				},
			}
		: undefined;
	const cycleCopies: CycleCopyBackend | undefined = cycleCopyEnabled()
		? {
				commit: async (operationId) => {
					signal.throwIfAborted();
					return await ctx.runMutation(cycleCopyRefs.commit, {
						...credential,
						operationId,
					});
				},
				prepare: async (input) => {
					signal.throwIfAborted();
					await ctx.runQuery(cycleCopyRefs.preflight, { ...credential, input });
					signal.throwIfAborted();
					const [minted] = await ctx.runAction(mintRef, { count: 1 });
					signal.throwIfAborted();
					return await ctx.runMutation(cycleCopyRefs.prepare, {
						...credential,
						input,
						operationId: minted.secret,
					});
				},
				receipt: async (operationId) => {
					signal.throwIfAborted();
					return retainReceipt(
						await ctx.runQuery(cycleCopyRefs.receipt, {
							...credential,
							operationId,
						})
					);
				},
			}
		: undefined;
	return { cycleCopies, expenseEdits };
}
