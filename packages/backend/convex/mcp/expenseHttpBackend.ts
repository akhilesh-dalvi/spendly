import { makeFunctionReference } from "convex/server";
import type { ActionCtx } from "../_generated/server";
import type { McpCredential } from "./access";
import { expenseReadsEnabled, expenseWritesEnabled } from "./config";
import type { ExpenseReadBackend } from "./expenseReadContracts";
import { expenseReadRefs } from "./expenseReads";
import type { ExpenseWriteBackend } from "./expenseTools";
import { expenseWriteRefs } from "./expenseWrites";
import { retainReceipt } from "./receiptRetention";

const mintRef = makeFunctionReference<
	"action",
	{ count: number },
	Array<{ secret: string; hash: string }>
>("mcp/crypto:mintCredentials");

/** Fixed allowlisted adapters; read/write gates never depend on caller parameters. */
export function createExpenseBackends(
	ctx: ActionCtx,
	credential: McpCredential,
	signal: AbortSignal
): {
	expenses: ExpenseReadBackend | undefined;
	expenseWrites: ExpenseWriteBackend | undefined;
} {
	const expenses: ExpenseReadBackend | undefined = expenseReadsEnabled()
		? {
				expenseChoices: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(expenseReadRefs.choices, {
						...credential,
						...input,
					});
				},
				getExpense: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(expenseReadRefs.get, {
						...credential,
						...input,
					});
				},
				listExpenses: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(expenseReadRefs.list, {
						...credential,
						...input,
					});
				},
			}
		: undefined;
	const expenseWrites: ExpenseWriteBackend | undefined = expenseWritesEnabled()
		? {
				commit: async (input) => {
					signal.throwIfAborted();
					return await ctx.runMutation(expenseWriteRefs.commit, {
						...credential,
						...input,
					});
				},
				prepare: async (input) => {
					signal.throwIfAborted();
					await ctx.runQuery(expenseWriteRefs.preflight, {
						...credential,
						input,
					});
					signal.throwIfAborted();
					const [minted] = await ctx.runAction(mintRef, { count: 1 });
					signal.throwIfAborted();
					return await ctx.runMutation(expenseWriteRefs.prepare, {
						...credential,
						input,
						operationId: minted.secret,
					});
				},
				receipt: async (operationId) => {
					signal.throwIfAborted();
					return retainReceipt(
						await ctx.runQuery(expenseWriteRefs.receipt, {
							...credential,
							operationId,
						})
					);
				},
			}
		: undefined;
	return { expenses, expenseWrites };
}
