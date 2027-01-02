import type { BackendCommandContext } from "../client/convex-client.js";
import { resolveCommandDate } from "../domain/dates.js";
import type { Expense } from "../domain/read-schemas.js";
import { CliError, type CliErrorCode } from "../errors.js";
import { PromptCancelledError } from "../input/types.js";
import type { CliRuntime } from "../runtime.js";

const PAGE_SIZE = 100;
const MAX_PAGES = 5;
const MAX_PLANNED_AMOUNT = 2 ** 46;
const CENT_DECIMAL = /^\d+(?:\.\d{1,2})?$/u;
const REDACTED_SERVER_ERROR =
	/^(?:\[Request ID: [^\]]+\]\s*)?Server Error(?:$|[\s:])/u;

const failureMessages: Partial<Record<CliErrorCode, string>> = {
	ACCOUNT_SETUP_REQUIRED:
		"Set up your Spendly account before reading source cycle spending",
	AUTHENTICATION_REQUIRED: "Sign in before reading source cycle spending",
	NETWORK_ERROR:
		"Unable to reach the Spendly service to read source cycle spending",
	RESOURCE_NOT_FOUND: "The source cycle could not be found",
};

const readOptional = async <Result>(
	read: () => Promise<Result>
): Promise<Result | undefined> => {
	try {
		return await read();
	} catch (error) {
		const cliError = error instanceof CliError ? error : undefined;
		const { cause } = cliError ?? {};
		if (
			error instanceof PromptCancelledError ||
			cause instanceof PromptCancelledError
		) {
			// biome-ignore lint/style/useErrorCause: The underlying error can contain private data.
			throw new PromptCancelledError();
		}
		const code = cliError?.code ?? "INTERNAL_ERROR";
		if (
			cliError &&
			(code === "RESOURCE_LIMIT_EXCEEDED" || code === "INVALID_INPUT")
		) {
			return;
		}
		// The backend adapter also labels unrecognized exceptions INTERNAL_ERROR.
		// Only a recognized internal failure (including redacted Convex errors) is optional.
		if (
			code === "INTERNAL_ERROR" &&
			cliError &&
			(cliError.message !== "The backend request failed" ||
				(cause instanceof Error && REDACTED_SERVER_ERROR.test(cause.message)))
		) {
			return;
		}
		// biome-ignore lint/style/useErrorCause: Backend messages, details and causes may contain private data.
		throw new CliError(
			code,
			failureMessages[code] ?? "Unable to read source cycle spending",
			{
				retryable: cliError?.retryable,
			}
		);
	}
};

const storedCents = (amount: number): number | null => {
	const decimal = String(amount);
	if (amount <= 0 || !CENT_DECIMAL.test(decimal)) {
		return null;
	}
	const [whole, fraction = ""] = decimal.split(".");
	const cents = Number(`${whole}${fraction.padEnd(2, "0")}`);
	return Number.isSafeInteger(cents) ? cents : null;
};

const addExpenseCents = (
	totals: Map<string, number | null>,
	cycleId: string,
	expense: Expense
): void => {
	const categoryId = expense.category?.id;
	if (!categoryId || expense.cycle?.id !== cycleId) {
		return;
	}
	const total = totals.get(categoryId);
	if (total === null || total === undefined) {
		return;
	}
	const cents = storedCents(expense.amount);
	const sum = cents === null ? null : total + cents;
	totals.set(categoryId, Number.isSafeInteger(sum) ? sum : null);
};

const readCycleExpenseCents = async (
	context: BackendCommandContext,
	cycleId: string,
	categoryIds: string[]
): Promise<Map<string, number | null> | undefined> => {
	const totals = new Map<string, number | null>(
		categoryIds.map((id) => [id, 0])
	);
	const seenExpenses = new Set<string>();
	const seenCursors = new Set<string>();
	let cursor: string | undefined;
	for (let pageNumber = 0; pageNumber < MAX_PAGES; pageNumber += 1) {
		const args = {
			cycleId,
			limit: PAGE_SIZE,
			sort: "highest" as const,
			...(cursor === undefined ? {} : { cursor }),
		};
		// biome-ignore lint/performance/noAwaitInLoops: Pages must follow the returned cursor.
		const page = await readOptional(() =>
			context.operations.invoke("expenses.list", args)
		);
		if (
			!page ||
			page.items.length > PAGE_SIZE ||
			page.hasMore !== (page.nextCursor !== null)
		) {
			return;
		}
		for (const expense of page.items) {
			if (seenExpenses.has(expense.id)) {
				return;
			}
			seenExpenses.add(expense.id);
			addExpenseCents(totals, cycleId, expense);
		}
		if (page.nextCursor === null) {
			return totals;
		}
		if (seenCursors.has(page.nextCursor)) {
			return;
		}
		seenCursors.add(page.nextCursor);
		cursor = page.nextCursor;
	}
};

export interface SourceCycleSpending {
	byCategory: ReadonlyMap<string, { spent: number; exactAmount?: number }>;
	sourceName: string;
	spentSoFar: boolean;
}

export const readSourceCycleSpending = async (options: {
	categoryIds: string[];
	context: BackendCommandContext;
	cycleId: string;
	runtime: CliRuntime;
	sourceName?: string;
}): Promise<SourceCycleSpending> => {
	const { categoryIds, context, cycleId, runtime } = options;
	let today: string | undefined;
	try {
		today = resolveCommandDate({
			now: runtime.now,
			timeZone: runtime.timeZone,
		}).date;
	} catch {
		// Do not guess the day or ask the service for spending without a local date.
	}
	const response =
		today === undefined
			? undefined
			: await readOptional(() =>
					context.operations.invoke("resources.getSummary", { cycleId, today })
				);
	const summary = response?.cycle.id === cycleId ? response : undefined;
	const sourceName =
		summary?.cycle.name ??
		options.sourceName ??
		(
			await readOptional(() =>
				context.operations.invoke("cycles.get", { cycleId })
			)
		)?.name ??
		"Source cycle";
	const byCategory = new Map<string, { spent: number; exactAmount?: number }>();
	const requested = new Set(categoryIds);
	for (const { categoryId, spent } of summary?.categories ?? []) {
		if (categoryId !== null && requested.has(categoryId)) {
			byCategory.set(categoryId, { spent });
		}
	}
	const positiveIds = [...byCategory]
		.filter(([, { spent }]) => spent > 0)
		.map(([id]) => id);
	const centsByCategory =
		positiveIds.length > 0
			? await readCycleExpenseCents(context, cycleId, positiveIds)
			: undefined;
	for (const [id, info] of byCategory) {
		const cents = centsByCategory?.get(id);
		if (!cents) {
			continue;
		}
		const exact = cents / 100;
		// The display total is only a consistency check, never the chosen amount.
		if (exact < MAX_PLANNED_AMOUNT && Math.abs(exact - info.spent) <= 0.005) {
			info.exactAmount = exact;
		}
	}
	return {
		byCategory,
		sourceName,
		spentSoFar:
			summary !== undefined &&
			today !== undefined &&
			summary.cycle.endDateExclusive > today,
	};
};
