import { fileURLToPath } from "node:url";
import { defineConfig, mergeConfig } from "vitest/config";
import base from "../../vitest.config.mts";

export default mergeConfig(
	base,
	defineConfig({
		resolve: { alias: { "@": fileURLToPath(new URL("../", import.meta.url)) } },
	})
);
