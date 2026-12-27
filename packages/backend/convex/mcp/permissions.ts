import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { HIGH_IMPACT_SCOPE, highImpactEnabled, WRITE_SCOPE } from "./config";
import { fail } from "./errors";
import {
	type ConnectionPermissions,
	commandPermission,
	connectionPermissionsSchema,
	legacyPermissions,
	type PermissionAction,
	permissionsFitScopes,
} from "./permissionContracts";

const policyValidator = v.union(
	v.literal("allow"),
	v.literal("blocked"),
	v.literal("review")
);
export const connectionPermissionsValidator = v.object({
	archiveAccounts: policyValidator,
	balances: policyValidator,
	createRecords: v.boolean(),
	deleteRecords: policyValidator,
	editRecords: v.boolean(),
});

export function effectivePermissions(
	connection: Pick<Doc<"mcp_connections">, "scopes" | "permissions">
): ConnectionPermissions {
	const result = connectionPermissionsSchema.safeParse(
		connection.permissions ?? legacyPermissions(connection.scopes)
	);
	if (
		!(result.success && permissionsFitScopes(result.data, connection.scopes))
	) {
		return fail("DATA_INTEGRITY_ERROR");
	}
	return result.data;
}

/** Intersect the saved policy with the actual token, which may have narrower scopes. */
export function tokenPermissions(
	connection: Pick<Doc<"mcp_connections">, "scopes" | "permissions">,
	scopes: readonly string[]
): ConnectionPermissions {
	const saved = effectivePermissions(connection);
	const write = scopes.includes(WRITE_SCOPE);
	const high =
		write && scopes.includes(HIGH_IMPACT_SCOPE) && highImpactEnabled();
	return {
		archiveAccounts: high ? saved.archiveAccounts : "blocked",
		balances: high ? saved.balances : "blocked",
		createRecords: write && saved.createRecords,
		deleteRecords: high ? saved.deleteRecords : "blocked",
		editRecords: write && saved.editRecords,
	};
}

export function validatePermissions(
	value: ConnectionPermissions,
	scopes: readonly string[]
): ConnectionPermissions {
	const result = connectionPermissionsSchema.safeParse(value);
	if (!(result.success && permissionsFitScopes(result.data, scopes))) {
		return fail("WRITE_PERMISSION_REQUIRED");
	}
	return result.data;
}

export function requirePermission(
	connection: Pick<Doc<"mcp_connections">, "scopes" | "permissions">,
	action: PermissionAction
): "allow" | "review" {
	const value = effectivePermissions(connection)[action];
	if (value === false || value === "blocked") {
		return fail(
			action === "createRecords" || action === "editRecords"
				? "WRITE_PERMISSION_REQUIRED"
				: "HIGH_IMPACT_PERMISSION_REQUIRED"
		);
	}
	return value === "review" ? "review" : "allow";
}

export function requireCommandPermission(
	connection: Pick<Doc<"mcp_connections">, "scopes" | "permissions">,
	operation: string
): "allow" | "review" {
	const action = commandPermission(operation);
	if (!action) {
		return fail("INVALID_INPUT");
	}
	return requirePermission(connection, action);
}
