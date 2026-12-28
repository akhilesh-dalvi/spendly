import { fileURLToPath } from "node:url";
import { createServer } from "vite";

if (process.env.SPENDLY_BROWSER_QA !== "local") {
	throw new Error(
		"The isolated browser fixture requires SPENDLY_BROWSER_QA=local"
	);
}
const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const server = await createServer({
	configFile: false,
	css: { postcss: { plugins: [] } },
	envDir: false,
	esbuild: { jsx: "automatic" },
	resolve: {
		alias: [
			{ find: "@", replacement: path("../src") },
			{ find: "@clerk/nextjs", replacement: path("./fixtures/auth.ts") },
			{ find: "convex/react", replacement: path("./fixtures/convex.ts") },
			{ find: "@spendly/env/web", replacement: path("./fixtures/env.ts") },
			{
				find: "next/navigation",
				replacement: path("./fixtures/navigation.ts"),
			},
			{ find: "next/link", replacement: path("./fixtures/link.tsx") },
		],
	},
	root: path("./"),
	server: { host: "127.0.0.1", port: 4179, strictPort: true },
});
await server.listen();
