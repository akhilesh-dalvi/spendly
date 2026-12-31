import { captureException } from "@sentry/nextjs";
import { getDiagnosticTags, isExpectedError } from "./sentry-errors";

interface ErrorOperation {
	feature:
		| "expenses"
		| "accounts"
		| "account-types"
		| "categories"
		| "cycles"
		| "tags"
		| "auth"
		| "onboarding"
		| "app";
	operation:
		| "create"
		| "update"
		| "delete"
		| "adjust-balance"
		| "confirm-currency"
		| "transfer"
		| "set-default"
		| "open"
		| "archive"
		| "reactivate"
		| "sync"
		| "render"
		| "start"
		| "complete"
		| "skip";
}

export function reportError(error: unknown, context: ErrorOperation): void {
	if (isExpectedError(error)) {
		return;
	}
	captureException(error, {
		tags: { ...context, surface: "web", ...getDiagnosticTags(error) },
	});
}
