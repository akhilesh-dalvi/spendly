import { trustedHttpsUrl } from "./config";
import { fail } from "./errors";

/** Pure routing helper. Callers must supply the configured origin and owned IDs.
 * Links use ordinary authenticated web routes, never signed/auth-bypass URLs. */
export const reportLink = (
	webOrigin: string,
	kind: "cycles" | "categories" | "expenses" | "accounts" | "settings",
	id?: string
): string => {
	const origin = trustedHttpsUrl(webOrigin);
	if (
		!origin ||
		origin.origin !== webOrigin ||
		origin.pathname !== "/" ||
		origin.search ||
		(kind !== "settings" && (!id || id === "." || id === ".."))
	) {
		return fail("DATA_INTEGRITY_ERROR");
	}
	const url =
		kind === "settings"
			? `${webOrigin}/settings`
			: `${webOrigin}/${kind}/${encodeURIComponent(id ?? "")}`;
	if (url.length > 2048) {
		return fail("RESOURCE_LIMIT_EXCEEDED");
	}
	return url;
};
