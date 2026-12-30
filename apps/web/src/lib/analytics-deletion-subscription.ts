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
