import { useEffect, useState } from "react";

const getStorageKey = (id: string) => `spendly:search:${id}`;

function readSearch(id: string) {
	try {
		return window.sessionStorage.getItem(getStorageKey(id)) ?? "";
	} catch {
		// Rendering on the server, or storage is blocked.
		return "";
	}
}

/**
 * Search text that survives a refresh. It can hold private notes, so it stays
 * in this tab rather than the URL, and goes away on leaving the page.
 */
export function useSavedSearch(id: string) {
	const [search, setSearch] = useState(() => readSearch(id));

	useEffect(() => {
		const key = getStorageKey(id);
		try {
			window.sessionStorage.setItem(key, search);
		} catch {
			// The text then simply lasts until the page closes.
		}
		// A refresh skips this; navigating within the app does not.
		return () => {
			try {
				window.sessionStorage.removeItem(key);
			} catch {
				// Nothing was stored.
			}
		};
	}, [id, search]);

	return [search, setSearch] as const;
}
