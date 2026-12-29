import { query } from "../_generated/server";
import { loadMcpConfig } from "./config";

/** Public endpoint metadata only; never exposes keys, grants or user data. */
export const get = query({
	args: {},
	handler: () => {
		const config = loadMcpConfig();
		return config ? { endpoint: config.resource } : null;
	},
});
