import {
	type ConnectionPermissions,
	SENSITIVE_ACTIONS,
} from "@spendly/backend/convex/mcp/permissionContracts";
import { ConvexError } from "convex/values";

export function samePermissions(
	left: ConnectionPermissions,
	right: ConnectionPermissions
): boolean {
	return (
		left.createRecords === right.createRecords &&
		left.editRecords === right.editRecords &&
		SENSITIVE_ACTIONS.every(({ key }) => left[key] === right[key])
	);
}

export function permissionSaveError(error: unknown): string {
	if (
		error instanceof ConvexError &&
		error.data &&
		typeof error.data === "object" &&
		"code" in error.data
	) {
		if (error.data.code === "REVISION_CONFLICT") {
			return "Permissions changed elsewhere. Load the latest permissions before trying again.";
		}
		if (
			error.data.code === "AUTHENTICATION_REQUIRED" ||
			error.data.code === "RESOURCE_NOT_FOUND"
		) {
			return "This connection is no longer available. Close this dialog and refresh your connections.";
		}
	}
	return "We couldn’t confirm your changes were saved. Your choices are still here. Try saving again or load the latest permissions.";
}
