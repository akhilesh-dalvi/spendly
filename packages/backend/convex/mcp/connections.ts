import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import { validScopeGrant } from "./config";
import { fail } from "./errors";
import { MAX_ACTIVE_CONNECTIONS, requireExistingWebUser } from "./oauth";
import {
	connectionPermissionsValidator,
	effectivePermissions,
	validatePermissions,
} from "./permissions";

export const list = query({
	args: {},
	handler: async (ctx) => {
		const user = await requireExistingWebUser(ctx);
		// Authority caps active grants at 20 per user; expose only still-active grants.
		const rows = await ctx.db
			.query("mcp_connections")
			.withIndex("by_userId_revokedAt_expiresAt", (q) =>
				q
					.eq("userId", user._id)
					.eq("revokedAt", undefined)
					.gt("expiresAt", Date.now())
			)
			.take(MAX_ACTIVE_CONNECTIONS + 1);
		if (rows.length > MAX_ACTIVE_CONNECTIONS) {
			return fail("RATE_LIMITED");
		}
		return await Promise.all(
			rows.map(async (row) => {
				if (!validScopeGrant(row.scopes)) {
					return fail("DATA_INTEGRITY_ERROR");
				}
				const client = await ctx.db.get(row.clientId);
				return {
					clientName: client?.name ?? "Unknown client",
					createdAt: row.createdAt,
					expiresAt: row.expiresAt,
					id: row._id,
					permissions: effectivePermissions(row),
					permissionsRevision: row.permissionsRevision ?? 1,
					scopes: row.scopes,
				};
			})
		);
	},
});

export const updatePermissions = mutation({
	args: {
		connectionId: v.id("mcp_connections"),
		expectedRevision: v.number(),
		permissions: connectionPermissionsValidator,
	},
	handler: async (ctx, args) => {
		const user = await requireExistingWebUser(ctx);
		const connection = await ctx.db.get(args.connectionId);
		if (!connection || connection.userId !== user._id) {
			return fail("RESOURCE_NOT_FOUND");
		}
		if (
			connection.revokedAt !== undefined ||
			connection.expiresAt <= Date.now()
		) {
			return fail("AUTHENTICATION_REQUIRED");
		}
		const current = connection.permissionsRevision ?? 1;
		if (
			!Number.isSafeInteger(args.expectedRevision) ||
			args.expectedRevision !== current
		) {
			return fail("REVISION_CONFLICT");
		}
		const permissions = validatePermissions(
			args.permissions,
			connection.scopes
		);
		if (
			JSON.stringify(effectivePermissions(connection)) ===
			JSON.stringify(permissions)
		) {
			return { permissionsRevision: current };
		}
		const permissionsRevision = current + 1;
		await ctx.db.patch(connection._id, { permissions, permissionsRevision });
		await ctx.db.insert("mcp_audit", {
			connectionId: connection._id,
			createdAt: Date.now(),
			operation: "update_permissions",
			outcome: "committed",
			source: "mcp",
			userId: user._id,
		});
		return { permissionsRevision };
	},
	returns: v.object({ permissionsRevision: v.number() }),
});

export const revoke = mutation({
	args: { connectionId: v.id("mcp_connections") },
	handler: async (ctx, args) => {
		const user = await requireExistingWebUser(ctx);
		const connection = await ctx.db.get(args.connectionId);
		if (!connection || connection.userId !== user._id) {
			return fail("RESOURCE_NOT_FOUND");
		}
		if (connection.revokedAt === undefined) {
			await ctx.db.patch(connection._id, { revokedAt: Date.now() });
		}
		return null;
	},
	returns: v.null(),
});
