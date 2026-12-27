import { z } from "zod";

export const SENSITIVE_ACTIONS = [
	{ key: "deleteRecords", label: "Delete records" },
	{ key: "balances", label: "Transfers & balance adjustments" },
	{ key: "archiveAccounts", label: "Archive or reactivate accounts" },
] as const;
export type AccessLevel = "full" | "read";
export const sensitivePolicySchema = z.enum(["allow", "blocked", "review"]);
export const connectionPermissionsSchema = z.strictObject({
	archiveAccounts: sensitivePolicySchema,
	balances: sensitivePolicySchema,
	createRecords: z.boolean(),
	deleteRecords: sensitivePolicySchema,
	editRecords: z.boolean(),
});
export type ConnectionPermissions = z.infer<typeof connectionPermissionsSchema>;
export type SensitiveAction = (typeof SENSITIVE_ACTIONS)[number]["key"];
export type PermissionAction =
	| "createRecords"
	| "editRecords"
	| SensitiveAction;

export function defaultPermissions(access: AccessLevel): ConnectionPermissions {
	const full = access === "full";
	return {
		archiveAccounts: full ? "allow" : "blocked",
		balances: full ? "allow" : "blocked",
		createRecords: full,
		deleteRecords: full ? "allow" : "blocked",
		editRecords: full,
	};
}

/** Old grants retain their exact authority and browser review; never auto-upgrade. */
export function legacyPermissions(
	scopes: readonly string[]
): ConnectionPermissions {
	const write = scopes.includes("spendly:write");
	const policy =
		write && scopes.includes("spendly:high-impact") ? "review" : "blocked";
	return {
		archiveAccounts: policy,
		balances: policy,
		createRecords: write,
		deleteRecords: policy,
		editRecords: write,
	};
}

export function permissionsFitScopes(
	permissions: ConnectionPermissions,
	scopes: readonly string[]
): boolean {
	return (
		scopes.includes("spendly:read") &&
		(!(permissions.createRecords || permissions.editRecords) ||
			scopes.includes("spendly:write")) &&
		(SENSITIVE_ACTIONS.every(({ key }) => permissions[key] === "blocked") ||
			(scopes.includes("spendly:write") &&
				scopes.includes("spendly:high-impact")))
	);
}

export function permissionLabel(
	permissions: ConnectionPermissions
): "Full access" | "Read only" | "Custom access" {
	if (
		!(permissions.createRecords || permissions.editRecords) &&
		SENSITIVE_ACTIONS.every(({ key }) => permissions[key] === "blocked")
	) {
		return "Read only";
	}
	return permissions.createRecords &&
		permissions.editRecords &&
		SENSITIVE_ACTIONS.every(({ key }) => permissions[key] === "allow")
		? "Full access"
		: "Custom access";
}

/** Explicit allowlist: a new command is not authorized by guessing its prefix. */
export function commandPermission(operation: string): PermissionAction | null {
	switch (operation) {
		case "create":
		case "create_expense":
		case "create_account":
		case "create_category":
		case "create_type":
		case "create_tag":
		case "restore_default_types":
		case "copy_cycle":
			return "createRecords";
		case "rename":
		case "change_dates":
		case "update_account":
		case "set_default_account":
		case "update_type":
		case "update_category":
		case "set_category_hidden":
		case "plan_from_actual":
		case "rename_tag":
		case "update_expense_tags":
		case "edit_expense":
		case "set_timezone":
		case "preferences":
			return "editRecords";
		case "delete_expense":
		case "delete_cycle":
		case "delete_category":
		case "delete_category_type":
		case "delete_tag":
		case "delete_account_type":
			return "deleteRecords";
		case "transfer":
		case "reconcile_account":
			return "balances";
		case "set_account_archived":
		case "set_account_type_archived":
			return "archiveAccounts";
		default:
			return null;
	}
}
