import { makeFunctionReference } from "convex/server";
import type { ActionCtx } from "../_generated/server";
import type { McpCredential } from "./access";
import type { CategoryReadBackend } from "./categoryReadContracts";
import { categoryReadRefs } from "./categoryReads";
import type { CategoryWriteBackend } from "./categoryTools";
import { categoryWriteRefs } from "./categoryWrites";
import { categoryReadsEnabled, categoryWritesEnabled } from "./config";
import { retainReceipt } from "./receiptRetention";

const mintRef = makeFunctionReference<
	"action",
	{ count: number },
	Array<{ secret: string; hash: string }>
>("mcp/crypto:mintCredentials");
/** Fixed private allowlist; every underlying function independently rechecks access. */
export function createCategoryBackends(
	ctx: ActionCtx,
	credential: McpCredential,
	signal: AbortSignal
): {
	categories: CategoryReadBackend | undefined;
	categoryWrites: CategoryWriteBackend | undefined;
} {
	const categories: CategoryReadBackend | undefined = categoryReadsEnabled()
		? {
				getCategory: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(categoryReadRefs.get, {
						...credential,
						...input,
					});
				},
				getType: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(categoryReadRefs.type, {
						...credential,
						...input,
					});
				},
				listCategories: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(categoryReadRefs.list, {
						...credential,
						...input,
					});
				},
				listTypes: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(categoryReadRefs.types, {
						...credential,
						...input,
					});
				},
				previousUnused: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(categoryReadRefs.previous, {
						...credential,
						...input,
					});
				},
			}
		: undefined;
	const categoryWrites: CategoryWriteBackend | undefined =
		categoryWritesEnabled()
			? {
					commit: async (operationId) => {
						signal.throwIfAborted();
						return await ctx.runMutation(categoryWriteRefs.commit, {
							...credential,
							operationId,
						});
					},
					prepare: async (input) => {
						signal.throwIfAborted();
						await ctx.runQuery(categoryWriteRefs.preflight, {
							...credential,
							input,
						});
						signal.throwIfAborted();
						const [minted] = await ctx.runAction(mintRef, { count: 1 });
						signal.throwIfAborted();
						return await ctx.runMutation(categoryWriteRefs.prepare, {
							...credential,
							input,
							operationId: minted.secret,
						});
					},
					receipt: async (operationId) => {
						signal.throwIfAborted();
						return retainReceipt(
							await ctx.runQuery(categoryWriteRefs.receipt, {
								...credential,
								operationId,
							})
						);
					},
				}
			: undefined;
	return { categories, categoryWrites };
}
