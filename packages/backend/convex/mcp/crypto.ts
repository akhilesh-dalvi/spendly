"use node";

import { createHash, randomBytes } from "node:crypto";
import { internalActionGeneric } from "convex/server";
import { v } from "convex/values";

/**
 * The default runtime documents WebCrypto, but query/mutation randomness is
 * deterministic. Use Node's OS-backed entropy in an action, not Math.random or
 * an unverified V8 getRandomValues implementation. Only hashes enter mutations.
 */
export const mintCredentials = internalActionGeneric({
	args: { count: v.number() },
	handler: (_ctx, { count }) => {
		if (!Number.isInteger(count) || count < 1 || count > 2) {
			throw new Error("invalid_request");
		}
		return Array.from({ length: count }, () => {
			const secret = randomBytes(32).toString("base64url");
			return {
				hash: createHash("sha256").update(secret).digest("hex"),
				secret,
			};
		});
	},
	returns: v.array(v.object({ hash: v.string(), secret: v.string() })),
});
