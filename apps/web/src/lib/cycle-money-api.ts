import type { CycleMoneyReview } from "@spendly/backend/convex/mcp/cycleMoneyReviewContracts";
import { makeFunctionReference } from "convex/server";

export const getCycleMoneyReview = makeFunctionReference<
	"query",
	{ cycleId: string },
	CycleMoneyReview
>("mcp/cycleMoneyReview:get");
export const confirmCycleMoney = makeFunctionReference<
	"mutation",
	{ currency: string; cycleId: string; snapshotHash: string },
	{ confirmedAt: number; currency: string }
>("mcp/cycleMoneyReview:confirm");
