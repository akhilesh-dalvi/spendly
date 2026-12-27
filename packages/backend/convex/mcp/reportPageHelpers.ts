import { z } from "zod";
import type { Doc } from "../_generated/dataModel";
import type { McpCredential } from "./access";
import { cycleDateSchema } from "./cycleContracts";
import type { CycleMoneyReview } from "./cycleMoneyReviewContracts";
import { resolveDate } from "./dates";
import { fail } from "./errors";
import {
	decodeExpenseCursor,
	encodeExpenseCursor,
	expenseCursorBinding,
} from "./expenseReadHelpers";
import {
	normalizeReportName,
	type ReportSource,
	reportSnapshotDigest,
} from "./reportSourceHelpers";

const continuationSchema = z.strictObject({
	dateSource: z.enum(["explicit", "user_timezone"]),
	offset: z.number().int().positive().max(10_000),
	referenceDate: cycleDateSchema,
	snapshot: z.string().regex(/^[a-f0-9]{64}$/u),
	timezone: z.string().max(100).nullable(),
});
type Continuation = z.output<typeof continuationSchema>;
interface PageSelector {
	cursor?: string | null;
	limit?: number;
	query?: string;
	referenceDate?: string;
	tagIds?: string[];
}
const normalizedSelectors = (input: PageSelector) => {
	const { cursor: _cursor, referenceDate: _date, ...selectors } = input;
	return {
		...selectors,
		query: input.query === undefined ? null : normalizeReportName(input.query),
		tagIds: [...new Set(input.tagIds ?? [])].sort(),
	};
};
const readContinuation = (serialized: string): Continuation => {
	try {
		return continuationSchema.parse(JSON.parse(serialized));
	} catch {
		return fail("INVALID_INPUT");
	}
};
const readUntrustedContinuation = (cursor: string): Continuation => {
	try {
		return continuationSchema.parse(
			JSON.parse(JSON.parse(JSON.parse(cursor).payload).cursor)
		);
	} catch {
		return fail("INVALID_INPUT");
	}
};
export const reportPageContext = async (
	kind: string,
	input: PageSelector,
	user: Doc<"users">,
	credential: McpCredential,
	source: ReportSource,
	ownerConfirmation: CycleMoneyReview["confirmation"] = null
) => {
	// Peek only to select the effective date. Nothing is trusted until MAC validation.
	const previous =
		input.cursor === null || input.cursor === undefined
			? null
			: readUntrustedContinuation(input.cursor);
	const referenceDate = resolveDate(input.referenceDate, user.timezone);
	if (previous && referenceDate !== previous.referenceDate) {
		return fail("INVALID_INPUT");
	}
	const binding = await expenseCursorBinding([
		kind,
		normalizedSelectors(input),
		referenceDate,
	]);
	const decoded = await decodeExpenseCursor(
		input.cursor,
		binding,
		credential,
		user._id
	);
	// Compare validated values, not JSON property order; the raw payload's MAC
	// has already been checked by decodeExpenseCursor.
	if (
		decoded !== null &&
		JSON.stringify(readContinuation(decoded)) !== JSON.stringify(previous)
	) {
		return fail("INVALID_INPUT");
	}
	const sourceSnapshot = await reportSnapshotDigest(source);
	const snapshot =
		ownerConfirmation === null
			? sourceSnapshot
			: await expenseCursorBinding([sourceSnapshot, ownerConfirmation]);
	if (previous && previous.snapshot !== snapshot) {
		return fail("REVISION_CONFLICT");
	}
	const initialDateSource =
		input.referenceDate === undefined
			? ("user_timezone" as const)
			: ("explicit" as const);
	const context = {
		dateSource: initialDateSource,
		referenceDate,
		timezone: user.timezone ?? null,
	};
	return {
		...context,
		offset: previous?.offset ?? 0,
		page: async <T>(
			rows: T[],
			limit = input.limit ?? 20,
			countScope:
				| "complete_filtered_breakdown"
				| "complete_filtered_expenses" = "complete_filtered_breakdown"
		) => {
			const offset = previous?.offset ?? 0;
			if (offset > rows.length) {
				return fail("INVALID_INPUT");
			}
			const selected = rows.slice(offset, offset + limit);
			const end = offset + selected.length;
			const isDone = end >= rows.length;
			return {
				page: {
					countScope,
					isDone,
					nextCursor: isDone
						? null
						: await encodeExpenseCursor(
								JSON.stringify({ offset: end, ...context, snapshot }),
								binding,
								credential,
								user._id
							),
					pageCount: selected.length,
					totalRows: rows.length,
				},
				selected,
			};
		},
	};
};
