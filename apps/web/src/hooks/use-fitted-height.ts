import { useLayoutEffect, useRef, useState } from "react";

const MIN_HEIGHT = 320;
/** Pagination and page padding that should stay on screen below the table. */
const SPACE_BELOW = 104;

/** The height left in the window for an element, so it scrolls within itself. */
export function useFittedHeight<TElement extends HTMLElement>(
	enabled: boolean
) {
	const ref = useRef<TElement | null>(null);
	const [height, setHeight] = useState<number>();

	useLayoutEffect(() => {
		if (!enabled) {
			return;
		}
		const measure = () => {
			if (ref.current) {
				const top = ref.current.getBoundingClientRect().top + window.scrollY;
				setHeight(Math.max(MIN_HEIGHT, window.innerHeight - top - SPACE_BELOW));
			}
		};
		measure();
		// Filters above the table can wrap or appear and push it down.
		const observer = new ResizeObserver(measure);
		observer.observe(document.body);
		window.addEventListener("resize", measure);
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", measure);
		};
	}, [enabled]);

	return { maxHeight: enabled ? height : undefined, ref };
}
