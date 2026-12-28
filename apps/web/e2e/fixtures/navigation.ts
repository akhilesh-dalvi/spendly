import { useMemo, useSyncExternalStore } from "react";

const subscribe = (notify: () => void) => {
	window.addEventListener("popstate", notify);
	return () => window.removeEventListener("popstate", notify);
};
const read = () => window.location.href;
export function navigate(path: string) {
	history.pushState(null, "", path);
	window.dispatchEvent(new PopStateEvent("popstate"));
}
export function usePathname() {
	useSyncExternalStore(subscribe, read);
	return window.location.pathname;
}
export function useSearchParams() {
	const href = useSyncExternalStore(subscribe, read);
	return useMemo(() => new URL(href).searchParams, [href]);
}
