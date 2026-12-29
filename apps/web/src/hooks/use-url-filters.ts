import { usePathname, useSearchParams } from "next/navigation";
import {
	createLoader,
	type ParserMap,
	type UrlKeys,
	useQueryStates,
} from "nuqs";
import { useState } from "react";

/** Filters hold text and lists of it, so equal ones read the same here. */
const toKey = (filters: object) =>
	JSON.stringify(
		Object.entries(filters).sort(([a], [b]) => a.localeCompare(b))
	);

/** Describes a page's filters: how each is read, and its name in the URL. */
export function defineUrlFilters<Parsers extends ParserMap>(
	parsers: Parsers,
	urlKeys: UrlKeys<Parsers>
) {
	return {
		load: createLoader(parsers, { urlKeys }),
		parsers,
		urlKeys,
	};
}

/**
 * The filters in the URL of the page at `path`. A dialog such as an expense
 * opens over the page at its own address, without them, so they are held until
 * it closes to keep the reader's place.
 */
export function useUrlFilters<Parsers extends ParserMap>(
	path: string,
	{ load, parsers, urlKeys }: ReturnType<typeof defineUrlFilters<Parsers>>
) {
	const [urlFilters, setFilters] = useQueryStates(parsers, {
		history: "push",
		scroll: false,
		shallow: true,
		urlKeys,
	});
	const isCovered = usePathname() !== path;
	const searchParams = useSearchParams();
	const [kept, setKept] = useState(urlFilters);
	const [isHeld, setIsHeld] = useState(false);
	const current = toKey(urlFilters);
	if (isCovered) {
		if (!isHeld) {
			setIsHeld(true);
		}
	} else if (isHeld) {
		// The filters follow the URL a moment late once the page is back.
		if (current === toKey(load(searchParams))) {
			setIsHeld(false);
		}
	} else if (toKey(kept) !== current) {
		setKept(urlFilters);
	}
	return [isCovered || isHeld ? kept : urlFilters, setFilters] as const;
}
