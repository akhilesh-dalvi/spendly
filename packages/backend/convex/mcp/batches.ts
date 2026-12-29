import { safeErrorCode } from "./errors";

export interface CommitFailure {
	errorCode: string;
	operationId: string;
	state: "failed" | "unknown" | "not_attempted";
}

/** One transaction per operation; no atomic batch and no newly minted retry identity. */
export const commitIndividually = async <
	Receipt extends { operationId: string },
>(
	operationIds: readonly string[],
	commit: (operationId: string) => Promise<Receipt>,
	signal?: AbortSignal
): Promise<Array<Receipt | CommitFailure>> => {
	const results: Array<Receipt | CommitFailure> = [];
	let stopped = false;
	for (const operationId of operationIds) {
		if (stopped || signal?.aborted) {
			results.push({
				errorCode: "OUTCOME_UNKNOWN",
				operationId,
				state: "not_attempted",
			});
			continue;
		}
		try {
			// biome-ignore lint/performance/noAwaitInLoops: Complete each independent operation before deciding whether to attempt the next.
			results.push(await commit(operationId));
		} catch (error) {
			const code = safeErrorCode(error);
			const uncertain = code === "INTERNAL_ERROR" || code === "OUTCOME_UNKNOWN";
			results.push({
				errorCode: uncertain ? "OUTCOME_UNKNOWN" : code,
				operationId,
				state: uncertain ? "unknown" : "failed",
			});
			stopped = uncertain || code === "AUTHENTICATION_REQUIRED";
		}
	}
	return results;
};
