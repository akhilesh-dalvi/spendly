import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
	HIGH_IMPACT_SCOPE,
	type McpScope,
	READ_SCOPE,
	requireMcpConfig,
	validScopeGrant,
} from "./config";
import { fail } from "./errors";
import type { PermissionAction } from "./permissionContracts";
import { requirePermission } from "./permissions";

export interface McpCredential {
	resource: string;
	tokenHash: string;
}

/** Revalidate at the database boundary, including revocation races after HTTP auth. */
export const requireAccess = async (
	ctx: QueryCtx | MutationCtx,
	credential: McpCredential,
	scope: McpScope = READ_SCOPE,
	action?: PermissionAction
) => {
	if (credential.resource !== requireMcpConfig().resource) {
		return fail("AUTHENTICATION_REQUIRED");
	}
	const token = await ctx.db
		.query("mcp_oauth_tokens")
		.withIndex("by_hash", (q) => q.eq("tokenHash", credential.tokenHash))
		.unique();
	if (
		token?.kind !== "access" ||
		token.consumedAt !== undefined ||
		token.expiresAt <= Date.now()
	) {
		return fail("AUTHENTICATION_REQUIRED");
	}
	const connection = await ctx.db.get(token.connectionId);
	if (
		!connection ||
		connection.revokedAt !== undefined ||
		connection.expiresAt <= Date.now() ||
		connection.resource !== credential.resource ||
		!validScopeGrant(token.scopes) ||
		!validScopeGrant(connection.scopes) ||
		token.scopes.some((grant) => !connection.scopes.includes(grant))
	) {
		return fail("AUTHENTICATION_REQUIRED");
	}
	if (!token.scopes.includes(READ_SCOPE)) {
		return fail("AUTHENTICATION_REQUIRED");
	}
	const user = await ctx.db.get(connection.userId);
	if (!user || user.deletedAt !== undefined) {
		return fail("AUTHENTICATION_REQUIRED");
	}
	if (!token.scopes.includes(scope)) {
		return fail(
			scope === HIGH_IMPACT_SCOPE
				? "HIGH_IMPACT_PERMISSION_REQUIRED"
				: "WRITE_PERMISSION_REQUIRED"
		);
	}
	if (action) {
		requirePermission(connection, action);
	}
	return { connection, token, user };
};
