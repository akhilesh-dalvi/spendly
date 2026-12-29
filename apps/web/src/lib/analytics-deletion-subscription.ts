export interface AnalyticsDeletion {
	completedAt: number | null;
	requestedAt: number | null;
	status: "none" | "pending" | "complete" | "blocked";
}

export type DeletionObservation =
	| { state: "loading" }
	| { state: "unavailable" }
	| { state: "ready"; value: AnalyticsDeletion };

/** Optional backend failures never escape into the financial application tree. */
export function observeAnalyticsDeletion(
	createWatch: () => {
		onUpdate: (callback: () => void) => () => void;
		localQueryResult: () => AnalyticsDeletion | undefined;
	},
	update: (observation: DeletionObservation) => void
): () => void {
	let active = true;
	let unsubscribe: (() => void) | undefined;
	try {
		const watch = createWatch();
		const refresh = () => {
			if (!active) {
				return;
			}
			try {
				const value = watch.localQueryResult();
				update(value ? { state: "ready", value } : { state: "loading" });
			} catch {
				update({ state: "unavailable" });
			}
		};
		unsubscribe = watch.onUpdate(refresh);
		refresh();
	} catch {
		update({ state: "unavailable" });
	}
	return () => {
		active = false;
		try {
			unsubscribe?.();
		} catch {
			/* Optional cleanup must not interrupt navigation. */
		}
	};
}

export function deletionStatusText(observation: DeletionObservation): string {
	if (observation.state === "loading") {
		return "Loading analytics deletion status…";
	}
	if (observation.state === "unavailable") {
		return "Analytics deletion status is unavailable. Retry when the server is available.";
	}
	switch (observation.value.status) {
		case "none":
			return "No analytics deletion request.";
		case "pending":
			return "Analytics deletion is pending. Future analytics and new grants are blocked until it completes.";
		case "blocked":
			return "Analytics deletion is blocked, not complete. Server or vendor configuration needs attention; retry later. New analytics grants remain blocked.";
		case "complete":
			return "Analytics deletion is complete. Analytics remains off unless you grant it again.";
		default:
			return "Analytics deletion status is unavailable.";
	}
}
