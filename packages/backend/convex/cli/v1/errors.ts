import { ConvexError } from "convex/values";

export type CliDomainErrorCode =
	| "ACCOUNT_ARCHIVED"
	| "ACCOUNT_REVISION_CONFLICT"
	| "ACCOUNT_SETUP_REQUIRED"
	| "ACCOUNT_TYPE_BALANCE_NATURE_CONFLICT"
	| "ACCOUNT_TYPE_BALANCE_NATURE_IN_USE"
	| "ACCOUNT_TYPE_EDIT_CONFLICT"
	| "ACCOUNT_TYPE_IN_USE"
	| "ACCOUNT_TYPE_LIFECYCLE_CONFLICT"
	| "ACCOUNT_TYPE_LIMIT_REACHED"
	| "ACCOUNT_TYPE_NAME_CONFLICT"
	| "AUTHENTICATION_REQUIRED"
	| "CATEGORY_CYCLE_MISMATCH"
	| "CATEGORY_EDIT_CONFLICT"
	| "CATEGORY_PLAN_REPAIR_REQUIRED"
	| "CATEGORY_TYPE_EDIT_CONFLICT"
	| "CATEGORY_TYPE_LIMIT_REACHED"
	| "CATEGORY_TYPE_NAME_CONFLICT"
	| "CYCLE_COPY_CONFLICT"
	| "CYCLE_OVERLAP"
	| "CYCLE_HAS_EXPENSES"
	| "CYCLE_REVISION_CONFLICT"
	| "DELETION_CONFIRMATION_EXPIRED"
	| "DELETION_CONFIRMATION_INVALID"
	| "EXPENSE_REVISION_CONFLICT"
	| "IDEMPOTENCY_CONFLICT"
	| "INTERNAL_ERROR"
	| "INVALID_ACCOUNT_TYPE_COLOR"
	| "INVALID_ACCOUNT_TYPE_ICON"
	| "INVALID_INPUT"
	| "PREFERRED_CURRENCY_CONFLICT"
	| "RESOURCE_LIMIT_EXCEEDED"
	| "RESOURCE_NOT_FOUND"
	| "TAG_NAME_CONFLICT"
	| "TAG_RENAME_CONFLICT"
	| "TAG_RENAME_NO_CHANGE"
	| "TRANSFER_SAME_ACCOUNT";

const ERROR_MESSAGES: Record<CliDomainErrorCode, string> = {
	ACCOUNT_ARCHIVED: "The account is archived",
	ACCOUNT_REVISION_CONFLICT: "The account changed after it was read",
	ACCOUNT_SETUP_REQUIRED: "Open Spendly Web once to finish account setup",
	ACCOUNT_TYPE_BALANCE_NATURE_CONFLICT:
		"The account type's balance nature no longer matches the reviewed request; review a fresh preview",
	ACCOUNT_TYPE_BALANCE_NATURE_IN_USE:
		"Balance nature cannot change while any account, including an archived account, uses this type",
	ACCOUNT_TYPE_EDIT_CONFLICT:
		"The account type edit no longer matches the reviewed preview; review a fresh preview",
	ACCOUNT_TYPE_IN_USE:
		"An active or archived account uses this type. Nothing was deleted.",
	ACCOUNT_TYPE_LIFECYCLE_CONFLICT:
		"The account type lifecycle change no longer matches the reviewed preview; review a fresh preview",
	ACCOUNT_TYPE_LIMIT_REACHED:
		"The account type limit has been reached; it includes archived types",
	ACCOUNT_TYPE_NAME_CONFLICT:
		"An account type with that name already exists; run spendly account-types list --include-archived or choose another name",
	AUTHENTICATION_REQUIRED: "Authentication is required",
	CATEGORY_CYCLE_MISMATCH: "The category does not belong to the expense cycle",
	CATEGORY_EDIT_CONFLICT:
		"The category edit no longer matches the reviewed preview; review a fresh preview",
	CATEGORY_PLAN_REPAIR_REQUIRED:
		"The saved category plan is invalid; use --clear-planned-amount or supply a valid --planned-amount",
	CATEGORY_TYPE_EDIT_CONFLICT:
		"The category type changed after preview or the edit differs; review a fresh preview",
	CATEGORY_TYPE_LIMIT_REACHED: "The category type limit has been reached",
	CATEGORY_TYPE_NAME_CONFLICT:
		"A category type with that name already exists; use the existing type ID or choose another name",
	CYCLE_COPY_CONFLICT:
		"The category copy changed after preview; review a fresh preview",
	CYCLE_HAS_EXPENSES: "The cycle has linked expenses and cannot be deleted",
	CYCLE_OVERLAP: "The cycle overlaps another expense cycle",
	CYCLE_REVISION_CONFLICT: "The cycle changed after it was read",
	DELETION_CONFIRMATION_EXPIRED: "The deletion confirmation expired",
	DELETION_CONFIRMATION_INVALID: "The deletion confirmation is invalid",
	EXPENSE_REVISION_CONFLICT: "The expense changed after it was read",
	IDEMPOTENCY_CONFLICT:
		"The idempotency key was already used for another request",
	INTERNAL_ERROR: "The backend request failed unexpectedly",
	INVALID_ACCOUNT_TYPE_COLOR:
		"Use a six-digit hex color (for example #14B8A6); clearing is not supported",
	INVALID_ACCOUNT_TYPE_ICON:
		"Use a supported account type icon key; clearing is not supported",
	INVALID_INPUT: "The request input is invalid",
	PREFERRED_CURRENCY_CONFLICT:
		"The preferred currency no longer matches the reviewed request; review a fresh preview",
	RESOURCE_LIMIT_EXCEEDED: "The request exceeds the supported resource limit",
	RESOURCE_NOT_FOUND: "The requested resource was not found",
	TAG_NAME_CONFLICT:
		"A tag with that name already exists; run spendly tags list or choose the existing tag in the expense tag picker",
	TAG_RENAME_CONFLICT:
		"The tag no longer matches the reviewed preview; review a fresh preview",
	TAG_RENAME_NO_CHANGE: "The tag already has that exact name",
	TRANSFER_SAME_ACCOUNT: "Transfer accounts must be different",
};

const DOMAIN_CODE_MAP: Record<string, CliDomainErrorCode> = {
	ACCOUNT_ARCHIVED: "ACCOUNT_ARCHIVED",
	ACCOUNT_NAME_REQUIRED: "INVALID_INPUT",
	ACCOUNT_NOT_FOUND: "RESOURCE_NOT_FOUND",
	ACCOUNT_REVISION_CONFLICT: "ACCOUNT_REVISION_CONFLICT",
	ACCOUNT_SETUP_REQUIRED: "ACCOUNT_SETUP_REQUIRED",
	ACCOUNT_TYPE_ARCHIVED: "INVALID_INPUT",
	ACCOUNT_TYPE_BALANCE_NATURE_CONFLICT: "ACCOUNT_TYPE_BALANCE_NATURE_CONFLICT",
	ACCOUNT_TYPE_BALANCE_NATURE_IN_USE: "ACCOUNT_TYPE_BALANCE_NATURE_IN_USE",
	ACCOUNT_TYPE_EDIT_CONFLICT: "ACCOUNT_TYPE_EDIT_CONFLICT",
	ACCOUNT_TYPE_IN_USE: "ACCOUNT_TYPE_IN_USE",
	ACCOUNT_TYPE_LIFECYCLE_CONFLICT: "ACCOUNT_TYPE_LIFECYCLE_CONFLICT",
	ACCOUNT_TYPE_LIMIT_REACHED: "ACCOUNT_TYPE_LIMIT_REACHED",
	ACCOUNT_TYPE_NAME_REQUIRED: "INVALID_INPUT",
	ACCOUNT_TYPE_NAME_TAKEN: "ACCOUNT_TYPE_NAME_CONFLICT",
	ACCOUNT_TYPE_NOT_FOUND: "RESOURCE_NOT_FOUND",
	AUTHENTICATION_REQUIRED: "AUTHENTICATION_REQUIRED",
	BALANCE_ADJUSTMENT_CLI_CURRENCY_MISMATCH: "PREFERRED_CURRENCY_CONFLICT",
	BALANCE_ADJUSTMENT_CURRENCY_UNAVAILABLE: "INVALID_INPUT",
	CATEGORY_CYCLE_MISMATCH: "CATEGORY_CYCLE_MISMATCH",
	CATEGORY_DELETE_IMPACT_CHANGED: "DELETION_CONFIRMATION_INVALID",
	CATEGORY_DELETE_LIMIT: "RESOURCE_LIMIT_EXCEEDED",
	CATEGORY_EDIT_CONFLICT: "CATEGORY_EDIT_CONFLICT",
	CATEGORY_PLAN_REPAIR_REQUIRED: "CATEGORY_PLAN_REPAIR_REQUIRED",
	CATEGORY_TYPE_DELETE_IMPACT_CHANGED: "DELETION_CONFIRMATION_INVALID",
	CATEGORY_TYPE_DELETE_LIMIT: "RESOURCE_LIMIT_EXCEEDED",
	CATEGORY_TYPE_EDIT_CONFLICT: "CATEGORY_TYPE_EDIT_CONFLICT",
	CATEGORY_TYPE_LIMIT_REACHED: "CATEGORY_TYPE_LIMIT_REACHED",
	CATEGORY_TYPE_NAME_CONFLICT: "CATEGORY_TYPE_NAME_CONFLICT",
	CATEGORY_TYPE_USAGE_LIMIT: "RESOURCE_LIMIT_EXCEEDED",
	CYCLE_COMPARE_CATEGORY_MISMATCH: "INVALID_INPUT",
	CYCLE_COMPARE_LIMIT: "RESOURCE_LIMIT_EXCEEDED",
	CYCLE_COMPARE_OUT_OF_RANGE: "RESOURCE_LIMIT_EXCEEDED",
	CYCLE_COMPARE_SELECTION: "INVALID_INPUT",
	CYCLE_COPY_CONFLICT: "CYCLE_COPY_CONFLICT",
	CYCLE_HAS_EXPENSES: "CYCLE_HAS_EXPENSES",
	CYCLE_OVERLAP: "CYCLE_OVERLAP",
	CYCLE_REVISION_CONFLICT: "CYCLE_REVISION_CONFLICT",
	DELETION_CONFIRMATION_EXPIRED: "DELETION_CONFIRMATION_EXPIRED",
	DELETION_CONFIRMATION_INVALID: "DELETION_CONFIRMATION_INVALID",
	EMPTY_TEXT_REQUIRES_EXPLICIT_CLEAR: "INVALID_INPUT",
	EXPENSE_NOT_FOUND: "RESOURCE_NOT_FOUND",
	EXPENSE_REVISION_CONFLICT: "EXPENSE_REVISION_CONFLICT",
	EXPENSE_SEARCH_CURSOR_MISMATCH: "INVALID_INPUT",
	EXPENSE_SEARCH_SCAN_LIMIT: "RESOURCE_LIMIT_EXCEEDED",
	EXPENSE_TOTAL_OUT_OF_RANGE: "RESOURCE_LIMIT_EXCEEDED",
	EXPENSE_TOTAL_SCAN_LIMIT: "RESOURCE_LIMIT_EXCEEDED",
	IDEMPOTENCY_CONFLICT: "IDEMPOTENCY_CONFLICT",
	INVALID_ACCOUNT_TYPE_COLOR: "INVALID_ACCOUNT_TYPE_COLOR",
	INVALID_ACCOUNT_TYPE_ICON: "INVALID_ACCOUNT_TYPE_ICON",
	INVALID_BALANCE: "INVALID_INPUT",
	INVALID_DATE: "INVALID_INPUT",
	INVALID_DATE_RANGE: "INVALID_INPUT",
	INVALID_EXPENSE_AMOUNT: "INVALID_INPUT",
	INVALID_EXPENSE_SEARCH: "INVALID_INPUT",
	INVALID_FILTERS: "INVALID_INPUT",
	INVALID_IDEMPOTENCY_KEY: "INVALID_INPUT",
	INVALID_IDEMPOTENCY_REQUEST: "INVALID_INPUT",
	INVALID_INPUT: "INVALID_INPUT",
	INVALID_LIMIT: "INVALID_INPUT",
	INVALID_PLANNED_AMOUNT: "INVALID_INPUT",
	INVALID_STARTING_BALANCE: "INVALID_INPUT",
	INVALID_TAG_FILTERS: "INVALID_INPUT",
	INVALID_TAG_NAME: "INVALID_INPUT",
	INVALID_TRANSFER_AMOUNT: "INVALID_INPUT",
	MONEY_AMOUNT_INVALID: "INVALID_INPUT",
	MONEY_AMOUNT_UNSAFE: "INVALID_INPUT",
	MONEY_CURRENCY_MISMATCH: "INVALID_INPUT",
	MONEY_CURRENCY_UNKNOWN: "INVALID_INPUT",
	MONEY_CURRENCY_UNSUPPORTED: "INVALID_INPUT",
	MONEY_PRECISION_INVALID: "INVALID_INPUT",
	NOT_FOUND: "RESOURCE_NOT_FOUND",
	PREFERRED_CURRENCY_CONFLICT: "PREFERRED_CURRENCY_CONFLICT",
	RESOURCE_LIMIT_EXCEEDED: "RESOURCE_LIMIT_EXCEEDED",
	TAG_DELETE_IMPACT_CHANGED: "DELETION_CONFIRMATION_INVALID",
	TAG_DELETE_LIMIT: "RESOURCE_LIMIT_EXCEEDED",
	TAG_NAME_CONFLICT: "TAG_NAME_CONFLICT",
	TAG_NOT_FOUND: "RESOURCE_NOT_FOUND",
	TAG_RENAME_CONFLICT: "TAG_RENAME_CONFLICT",
	TAG_RENAME_NO_CHANGE: "TAG_RENAME_NO_CHANGE",
	TRANSFER_SAME_ACCOUNT: "TRANSFER_SAME_ACCOUNT",
	UNAUTHENTICATED: "AUTHENTICATION_REQUIRED",
	UNAUTHORIZED: "RESOURCE_NOT_FOUND",
	"User not found": "ACCOUNT_SETUP_REQUIRED",
};

const DOMAIN_MESSAGE_OVERRIDES: Record<string, string> = {
	BALANCE_ADJUSTMENT_CLI_CURRENCY_MISMATCH:
		"This account’s recorded currency differs from your preference; use Adjust balance in Web",
	BALANCE_ADJUSTMENT_CURRENCY_UNAVAILABLE:
		"The account’s recorded currency or saved amounts could not be verified; nothing was changed",
	CATEGORY_DELETE_IMPACT_CHANGED:
		"The category or its linked expenses changed; review a fresh deletion preview",
	CATEGORY_DELETE_LIMIT:
		"This category has too much linked expense data to delete safely in one operation; use categories hide instead",
	CATEGORY_TYPE_DELETE_IMPACT_CHANGED:
		"The category type or its linked categories changed; review a fresh deletion preview",
	CATEGORY_TYPE_DELETE_LIMIT:
		"Cannot delete a type with more than 500 linked categories or too much category data; unassign some categories and preview again",
	CATEGORY_TYPE_USAGE_LIMIT:
		"Cannot compute exact category-type usage within the supported scan limits",
	CYCLE_COMPARE_CATEGORY_MISMATCH:
		"An expense refers to a category outside its cycle; correct the assignment before comparing",
	CYCLE_COMPARE_LIMIT:
		"Cannot compare all records within the scan limit (5,000 expenses and 1,000 categories across the selection); select fewer or smaller cycles",
	CYCLE_COMPARE_OUT_OF_RANGE:
		"A comparison amount exceeds the supported numeric range",
	CYCLE_COMPARE_SELECTION: "Select 2 to 5 distinct cycle IDs",
	EXPENSE_SEARCH_CURSOR_MISMATCH:
		"Repeat the same expense search, filters, and page size or start without a cursor",
	EXPENSE_SEARCH_SCAN_LIMIT:
		"Could not scan this expense search window; narrow the date range",
	EXPENSE_TOTAL_OUT_OF_RANGE:
		"The expense total exceeds the supported numeric range",
	EXPENSE_TOTAL_SCAN_LIMIT:
		"Cannot total all matching expenses within the scan limit; narrow the date range",
	INVALID_EXPENSE_SEARCH: "Search text must be 1–200 characters after trimming",
	TAG_DELETE_IMPACT_CHANGED:
		"The tag or its linked expenses changed; review a fresh deletion preview",
	TAG_DELETE_LIMIT:
		"Cannot verify or detach all linked expenses within the CLI deletion limits; nothing was deleted",
};

const readErrorCode = (error: unknown): string | undefined => {
	if (error instanceof ConvexError) {
		if (typeof error.data === "string") {
			return error.data;
		}
		if (
			typeof error.data === "object" &&
			error.data !== null &&
			"code" in error.data &&
			typeof error.data.code === "string"
		) {
			return error.data.code;
		}
	}
	if (error instanceof Error) {
		return error.message;
	}
	return undefined;
};

export const throwCliDomainError = (error: unknown): never => {
	const domainCode = readErrorCode(error);
	const code = domainCode ? DOMAIN_CODE_MAP[domainCode] : undefined;
	const publicCode = code ?? "INTERNAL_ERROR";
	throw new ConvexError({
		code: publicCode,
		details: {},
		message:
			(domainCode ? DOMAIN_MESSAGE_OVERRIDES[domainCode] : undefined) ??
			ERROR_MESSAGES[publicCode],
		retryable: false,
	});
};

export const withCliErrors = async <Result>(
	operation: () => Promise<Result>
): Promise<Result> => {
	try {
		return await operation();
	} catch (error) {
		return throwCliDomainError(error);
	}
};
