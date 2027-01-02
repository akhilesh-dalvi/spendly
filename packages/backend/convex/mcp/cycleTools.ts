import type { McpServer } from "@modelcontextprotocol/server";
import { ConvexError } from "convex/values";
import type { z } from "zod";
import { moneyWriteMessages } from "./currencyWrite";
import {
	adjacentCyclesSchema,
	cycleAdjacentSchema,
	cycleDetailSchema,
	cycleFindPageSchema,
	cyclePageSchema,
	findCyclesSchema,
	getCycleSchema,
	listCyclesSchema,
} from "./cycleContracts";
import { safeErrorCode } from "./errors";

export interface CycleReadBackend {
	adjacent: (input: z.output<typeof adjacentCyclesSchema>) => Promise<unknown>;
	find: (input: z.output<typeof findCyclesSchema>) => Promise<unknown>;
	get: (input: z.output<typeof getCycleSchema>) => Promise<unknown>;
	list: (input: z.output<typeof listCyclesSchema>) => Promise<unknown>;
}

const annotations = {
	destructiveHint: false,
	idempotentHint: true,
	openWorldHint: false,
	readOnlyHint: true,
} as const;
const MAX_CYCLE_RESULT_BYTES = 32_768;
const result = (data: Record<string, unknown>) => {
	const text = JSON.stringify(data);
	if (new TextEncoder().encode(text).byteLength > MAX_CYCLE_RESULT_BYTES) {
		throw new ConvexError({ code: "RESOURCE_LIMIT_EXCEEDED" });
	}
	return {
		content: [{ text, type: "text" as const }, ...moneyWriteMessages(data)],
		structuredContent: data,
	};
};
const failure = (error: unknown, helpUrl: string) => ({
	...result({ code: safeErrorCode(error), helpUrl, retryable: false }),
	isError: true,
});

export function registerCycleReadTools(
	server: McpServer,
	backend: CycleReadBackend,
	helpUrl: string
): void {
	server.registerTool(
		"spendly_list_cycles",
		{
			annotations,
			description:
				"List owned cycles by date and status. End dates are exclusive. For past cycles with a plan, use status=history and plan=with_plan; use plan=without_plan for cycles without one. Hidden categories count, and an explicit zero is planned at zero. No amounts are returned. Use a YYYY-MM-DD date if no timezone is set. Follow nextCursor until complete, passing the returned referenceDate as date and keeping filters and sort unchanged. On RESOURCE_LIMIT_EXCEEDED, retry with a smaller limit.",
			inputSchema: listCyclesSchema,
			outputSchema: cyclePageSchema,
			title: "List expense cycles",
		},
		async (input) => {
			try {
				return result(cyclePageSchema.parse(await backend.list(input)));
			} catch (error) {
				return failure(error, helpUrl);
			}
		}
	);
	server.registerTool(
		"spendly_get_cycle",
		{
			annotations,
			description:
				"Read an owned cycle by stable ID, including its calendar range, status and revision. Missing and foreign IDs are indistinguishable. No expenses, monetary totals or mutations are included.",
			inputSchema: getCycleSchema,
			outputSchema: cycleDetailSchema,
			title: "Get expense cycle",
		},
		async (input) => {
			try {
				return result(cycleDetailSchema.parse(await backend.get(input)));
			} catch (error) {
				return failure(error, helpUrl);
			}
		}
	);
	server.registerTool(
		"spendly_find_cycles",
		{
			annotations,
			description:
				"Discover owned cycles by exact case-insensitive name, partial/fuzzy name, or date containment. Return candidates instead of silently choosing ambiguous matches. Continue cursor pages, including empty pages, while the search is incomplete; never claim no match or uniqueness from a partial scan. Freeze referenceDate as the explicit date on continuation; if containingDate was today, replace it with the returned containingDate to preserve the selector across midnight or timezone changes. Always obtain conversational confirmation of a partial/fuzzy-selected cycle before a later write, even when only one candidate appears. Exact ambiguous matches and overlapping date matches require asking which ID to use. This search never authorizes or performs writes.",
			inputSchema: findCyclesSchema,
			outputSchema: cycleFindPageSchema,
			title: "Find expense cycles",
		},
		async (input) => {
			try {
				return result(cycleFindPageSchema.parse(await backend.find(input)));
			} catch (error) {
				return failure(error, helpUrl);
			}
		}
	);
	server.registerTool(
		"spendly_adjacent_cycle",
		{
			annotations,
			description:
				"Read the previous/next owned cycle relative to an owned anchor ID using strict earlier/later start dates and deterministic date ordering. Equal-start cycles are not temporal predecessors/successors. Calendar ranges are start-inclusive/end-exclusive. Never use this lookup as approval for a write.",
			inputSchema: adjacentCyclesSchema,
			outputSchema: cycleAdjacentSchema,
			title: "Find previous or next cycle",
		},
		async (input) => {
			try {
				return result(cycleAdjacentSchema.parse(await backend.adjacent(input)));
			} catch (error) {
				return failure(error, helpUrl);
			}
		}
	);
}
