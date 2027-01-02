import { makeFunctionReference } from "convex/server";
import type { ActionCtx } from "../_generated/server";
import type { McpCredential } from "./access";
import { tagReadsEnabled, tagWritesEnabled } from "./config";
import { retainReceipt } from "./receiptRetention";
import type { TagReadBackend } from "./tagReadContracts";
import { tagReadRefs } from "./tagReads";
import type { TagWriteBackend } from "./tagTools";
import { tagWriteRefs } from "./tagWrites";

const mintRef = makeFunctionReference<
	"action",
	{ count: number },
	Array<{ secret: string; hash: string }>
>("mcp/crypto:mintCredentials");
export function createTagBackends(
	ctx: ActionCtx,
	credential: McpCredential,
	signal: AbortSignal
): {
	tags: TagReadBackend | undefined;
	tagWrites: TagWriteBackend | undefined;
} {
	const tags: TagReadBackend | undefined = tagReadsEnabled()
		? {
				getTag: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(tagReadRefs.get, {
						...credential,
						...input,
					});
				},
				listTags: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(tagReadRefs.list, {
						...credential,
						...input,
					});
				},
				usage: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(tagReadRefs.usage, {
						...credential,
						...input,
					});
				},
			}
		: undefined;
	const tagWrites: TagWriteBackend | undefined = tagWritesEnabled()
		? {
				commit: async (operationId) => {
					signal.throwIfAborted();
					return await ctx.runMutation(tagWriteRefs.commit, {
						...credential,
						operationId,
					});
				},
				prepare: async (input) => {
					signal.throwIfAborted();
					await ctx.runQuery(tagWriteRefs.preflight, { ...credential, input });
					signal.throwIfAborted();
					const [minted] = await ctx.runAction(mintRef, { count: 1 });
					signal.throwIfAborted();
					return await ctx.runMutation(tagWriteRefs.prepare, {
						...credential,
						input,
						operationId: minted.secret,
					});
				},
				receipt: async (operationId) => {
					signal.throwIfAborted();
					return retainReceipt(
						await ctx.runQuery(tagWriteRefs.receipt, {
							...credential,
							operationId,
						})
					);
				},
			}
		: undefined;
	return { tags, tagWrites };
}
