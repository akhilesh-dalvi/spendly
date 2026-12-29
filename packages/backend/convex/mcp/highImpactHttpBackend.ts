import { makeFunctionReference } from "convex/server";
import type { ActionCtx } from "../_generated/server";
import type { McpCredential } from "./access";
import { highImpactEnabled } from "./config";
import { highImpactRefs } from "./highImpact";
import type { HighImpactBackend } from "./highImpactTools";
import { retainReceipt } from "./receiptRetention";

const mintRef = makeFunctionReference<
	"action",
	{ count: number },
	Array<{ secret: string; hash: string }>
>("mcp/crypto:mintCredentials");
export function createHighImpactBackend(
	ctx: ActionCtx,
	credential: McpCredential,
	signal: AbortSignal
): HighImpactBackend | undefined {
	if (!highImpactEnabled()) {
		return undefined;
	}
	return {
		commit: async (operationId) => {
			signal.throwIfAborted();
			return await ctx.runMutation(highImpactRefs.commit, {
				...credential,
				operationId,
			});
		},
		prepare: async (input) => {
			signal.throwIfAborted();
			await ctx.runQuery(highImpactRefs.preflight, { ...credential, input });
			signal.throwIfAborted();
			const [minted] = await ctx.runAction(mintRef, { count: 1 });
			signal.throwIfAborted();
			return await ctx.runMutation(highImpactRefs.prepare, {
				...credential,
				input,
				operationId: minted.secret,
			});
		},
		receipt: async (operationId) => {
			signal.throwIfAborted();
			return retainReceipt(
				await ctx.runQuery(highImpactRefs.receipt, {
					...credential,
					operationId,
				})
			);
		},
	};
}
