// biome-ignore-all lint/suspicious/noUnnecessaryConditions: Mutable refs and subscription callbacks change between effect and transport checks.
import { useEffect, useRef } from "react";

/** An entry is consumed once, including denied entries; never backfill on grant. */
export function useAnalyticsEntry(
	capture: (() => void) | undefined,
	eligible: boolean
) {
	const consumed = useRef(false);
	useEffect(() => {
		if (consumed.current) {
			return;
		}
		consumed.current = true;
		if (eligible) {
			capture?.();
		}
	}, [capture, eligible]);
}
