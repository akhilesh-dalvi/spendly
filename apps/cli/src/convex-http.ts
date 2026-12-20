import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import type { BackendMutation, BackendQuery } from "./runtime.js";

export const isConvexError = (error: unknown) => error instanceof ConvexError;

export const createConvexHttpSession = (
	convexUrl: string,
	idToken: string
): { dispose: () => void; mutation: BackendMutation; query: BackendQuery } => {
	const client = new ConvexHttpClient(convexUrl);
	client.setAuth(idToken);
	return {
		dispose: () => client.clearAuth(),
		mutation: async <Result>(
			functionName: string,
			args: Readonly<Record<string, unknown>>
		): Promise<Result> => {
			const reference = makeFunctionReference<
				"mutation",
				Record<string, unknown>,
				Result
			>(functionName);
			return await client.mutation(reference, { ...args });
		},
		query: async <Result>(
			functionName: string,
			args: Readonly<Record<string, unknown>>
		): Promise<Result> => {
			const reference = makeFunctionReference<
				"query",
				Record<string, unknown>,
				Result
			>(functionName);
			if (functionName === "cli/v1/expenses:search") {
				const privateClient = new ConvexHttpClient(convexUrl, {
					auth: idToken,
					logger: false,
				});
				return await privateClient.query(reference, { ...args });
			}
			return await client.query(reference, { ...args });
		},
	};
};
