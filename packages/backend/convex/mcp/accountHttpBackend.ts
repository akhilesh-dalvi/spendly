import { makeFunctionReference } from "convex/server";
import type { ActionCtx } from "../_generated/server";
import type { McpCredential } from "./access";
import type { AccountReadBackend } from "./accountReadContracts";
import { accountReadRefs } from "./accountReads";
import type { AccountWriteBackend } from "./accountTools";
import { accountWriteRefs } from "./accountWrites";
import { accountReadsEnabled, accountWritesEnabled } from "./config";
import { retainReceipt } from "./receiptRetention";

const mintRef = makeFunctionReference<
	"action",
	{ count: number },
	Array<{ secret: string; hash: string }>
>("mcp/crypto:mintCredentials");
/** Fixed private allowlist; every underlying function independently rechecks access. */
export function createAccountBackends(
	ctx: ActionCtx,
	credential: McpCredential,
	signal: AbortSignal
): {
	accounts: AccountReadBackend | undefined;
	accountWrites: AccountWriteBackend | undefined;
} {
	const accounts: AccountReadBackend | undefined = accountReadsEnabled()
		? {
				balances: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(accountReadRefs.balances, {
						...credential,
						...input,
					});
				},
				getAccount: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(accountReadRefs.get, {
						...credential,
						...input,
					});
				},
				getType: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(accountReadRefs.type, {
						...credential,
						...input,
					});
				},
				ledger: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(accountReadRefs.ledger, {
						...credential,
						...input,
					});
				},
				listAccounts: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(accountReadRefs.list, {
						...credential,
						...input,
					});
				},
				listTypes: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(accountReadRefs.types, {
						...credential,
						...input,
					});
				},
				totals: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(accountReadRefs.totals, {
						...credential,
						...input,
					});
				},
			}
		: undefined;
	const accountWrites: AccountWriteBackend | undefined = accountWritesEnabled()
		? {
				commit: async (operationId) => {
					signal.throwIfAborted();
					return await ctx.runMutation(accountWriteRefs.commit, {
						...credential,
						operationId,
					});
				},
				prepare: async (input) => {
					signal.throwIfAborted();
					await ctx.runQuery(accountWriteRefs.preflight, {
						...credential,
						input,
					});
					signal.throwIfAborted();
					const [minted] = await ctx.runAction(mintRef, { count: 1 });
					signal.throwIfAborted();
					return await ctx.runMutation(accountWriteRefs.prepare, {
						...credential,
						input,
						operationId: minted.secret,
					});
				},
				receipt: async (operationId) => {
					signal.throwIfAborted();
					return retainReceipt(
						await ctx.runQuery(accountWriteRefs.receipt, {
							...credential,
							operationId,
						})
					);
				},
			}
		: undefined;
	return { accounts, accountWrites };
}
