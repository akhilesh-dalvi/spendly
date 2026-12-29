import { useLayoutEffect, useRef, useState } from "react";

/** An element's current width, for layouts that depend on more than the window. */
export function useAvailableWidth<TElement extends HTMLElement>() {
	const ref = useRef<TElement | null>(null);
	// Unlimited until measured, which happens before the first paint.
	const [width, setWidth] = useState(Number.POSITIVE_INFINITY);

	useLayoutEffect(() => {
		const element = ref.current;
		if (!element) {
			return;
		}
		// An element that is not laid out yet reports 0; assume the full window.
		const measure = () => setWidth(element.clientWidth || window.innerWidth);
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		window.addEventListener("resize", measure);
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", measure);
		};
	}, []);

	return { ref, width };
}
