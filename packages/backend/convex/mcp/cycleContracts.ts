import { z } from "zod";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;
export const cycleDateSchema = z
	.string()
	.regex(DATE_PATTERN)
	.refine((value) => {
		const parsed = new Date(`${value}T00:00:00.000Z`);
		return (
			!Number.isNaN(parsed.getTime()) &&
			parsed.toISOString().slice(0, 10) === value
		);
	}, "Expected a real YYYY-MM-DD calendar date");
const statusSchema = z.enum(["current", "upcoming", "history"]);
const modeSchema = z.enum(["exact", "partial", "fuzzy"]);
const nameSchema = z
	.string()
	.min(1)
	.max(200)
	.refine((value) => value.trim().length > 0);
const cursorSchema = z.string().min(1).max(8192).nullable().optional();
const pageInputs = {
	cursor: cursorSchema,
	date: cycleDateSchema
		.optional()
		.describe(
			"Reference date for status; omitted uses stored user timezone, or fails TIMEZONE_REQUIRED."
		),
	limit: z
		.number()
		.int()
		.min(1)
		.max(50)
		.default(20)
		.describe(
			"Maximum records scanned per page before filtering; pages may contain zero matches."
		),
	sort: z.enum(["asc", "desc"]).default("desc"),
	status: statusSchema.optional(),
};

export const listCyclesSchema = z.strictObject({
	...pageInputs,
	plan: z.enum(["with_plan", "without_plan"]).optional(),
});
export const getCycleSchema = z.strictObject({
	cycleId: z.string().min(1).max(200),
	date: cycleDateSchema.optional(),
});
export const findCyclesSchema = z
	.strictObject({
		...pageInputs,
		// "today" resolves using the stored user timezone, never the server timezone.
		containingDate: z.union([cycleDateSchema, z.literal("today")]).optional(),
		mode: modeSchema.default("exact"),
		query: nameSchema.optional(),
	})
	.refine(
		(input) =>
			(input.query === undefined) !== (input.containingDate === undefined),
		"Supply exactly one of query or containingDate"
	)
	.refine(
		(input) => input.containingDate === undefined || input.mode === "exact",
		"Date containment is an exact selector"
	);
export const adjacentCyclesSchema = z.strictObject({
	cycleId: z.string().min(1).max(200),
	date: cycleDateSchema.optional(),
	direction: z.enum(["previous", "next"]),
});

const dateContext = {
	dateSource: z.enum(["explicit", "user_timezone"]),
	referenceDate: cycleDateSchema,
	timezone: z.string().max(100).nullable(),
};
const sourceSchema = z.enum(["web", "cli", "cli_agent", "mcp"]).nullable();
export const cycleMetadataSchema = z
	.strictObject({
		createdAt: z.number().finite().nonnegative(),
		createdSource: sourceSchema,
		endDate: cycleDateSchema.describe(
			"Exclusive end date; startDate is inclusive."
		),
		id: z.string().min(1).max(200),
		lastModifiedSource: sourceSchema,
		name: nameSchema,
		// null means legacy/unknown, not an invented revision for a future write.
		revision: z.number().int().positive().safe().nullable(),
		startDate: cycleDateSchema,
		status: statusSchema,
	})
	.refine(
		(cycle) => cycle.startDate < cycle.endDate,
		"End date is exclusive and must follow start"
	);
const pageResult = {
	...dateContext,
	// These describe scan exhaustion, not a count or a complete snapshot of history.
	complete: z
		.boolean()
		.describe(
			"True when the scan reaches the end, not a whole-history count or snapshot in this response."
		),
	cycles: z.array(cycleMetadataSchema).max(50),
	isDone: z.boolean().describe("Same scan exhaustion flag as complete."),
	nextCursor: z
		.string()
		.min(1)
		.max(8192)
		.nullable()
		.describe(
			"Continue with unchanged selector, reference date, status and sort. Bound to credential/user; reconnect or midnight may require restarting."
		),
	scanIncomplete: z
		.boolean()
		.describe(
			"More matches may exist; an empty page is not evidence of no matches."
		),
	scanned: z
		.number()
		.int()
		.min(0)
		.max(50)
		.describe("Records examined on this page, including nonmatches."),
};
const listCycleMetadataSchema = cycleMetadataSchema.safeExtend({
	planState: z
		.enum(["planned", "planned_at_zero", "no_plan"])
		.optional()
		.describe("Only included when the plan filter is supplied."),
});
export type CyclePlanState = NonNullable<
	z.output<typeof listCycleMetadataSchema>["planState"]
>;
export const cyclePageSchema = z.strictObject({
	...pageResult,
	cycles: z.array(listCycleMetadataSchema).max(50),
});
export const cycleDetailSchema = z.strictObject({
	...dateContext,
	cycle: cycleMetadataSchema,
});
export const cycleFindPageSchema = z.strictObject({
	...pageResult,
	ambiguous: z
		.boolean()
		.nullable()
		.describe(
			"null means uniqueness is unknown. false never overrides the confirmation requirement."
		),
	containingDate: cycleDateSchema.nullable(),
	matchingMode: z.enum(["exact", "partial", "fuzzy", "containing_date"]),
	normalizedQuery: z.string().max(400).nullable(),
	requiresConfirmationBeforeWrite: z
		.boolean()
		.describe(
			"Always true for partial/fuzzy discovery, even one candidate. No write is performed."
		),
	// Earlier candidates aren't recounted on continuation pages, so uniqueness remains unknown.
	selection: z
		.enum(["resolved", "ambiguous", "unresolved", "not_found"])
		.describe(
			"resolved: one exact-name/date match in a complete first page; ambiguous: multiple page candidates; unresolved: incomplete/continued scan or discovery needing confirmation; not_found: complete first page with no matches."
		),
});
export const cycleAdjacentSchema = z.strictObject({
	...dateContext,
	anchor: cycleMetadataSchema,
	comparison: z.literal("strict_start_date"),
	cycle: cycleMetadataSchema.nullable(),
	direction: z.enum(["previous", "next"]),
});

export type ListCyclesInput = z.input<typeof listCyclesSchema>;
export type GetCycleInput = z.input<typeof getCycleSchema>;
export type FindCyclesInput = z.input<typeof findCyclesSchema>;
export type AdjacentCyclesInput = z.input<typeof adjacentCyclesSchema>;
export type CycleMetadata = z.output<typeof cycleMetadataSchema>;
export type CyclePage = z.output<typeof cyclePageSchema>;
export type CycleDetail = z.output<typeof cycleDetailSchema>;
export type CycleFindPage = z.output<typeof cycleFindPageSchema>;
export type CycleAdjacent = z.output<typeof cycleAdjacentSchema>;
export interface CycleBackend {
	adjacentCycles: (input: AdjacentCyclesInput) => Promise<CycleAdjacent>;
	findCycles: (input: FindCyclesInput) => Promise<CycleFindPage>;
	getCycle: (input: GetCycleInput) => Promise<CycleDetail>;
	listCycles: (input: ListCyclesInput) => Promise<CyclePage>;
}
