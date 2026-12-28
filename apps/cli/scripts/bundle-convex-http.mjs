import { copyFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const packageDirectory = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);
const convexDirectory = dirname(
	realpathSync(require.resolve("convex/package.json"))
);
const entryPoint = realpathSync(
	resolve(packageDirectory, "src/convex-http.ts")
);
const sdkDirectory = resolve(convexDirectory, "dist/esm");
const browserDirectory = resolve(sdkDirectory, "browser");
const realtimeDirectory = resolve(browserDirectory, "sync");
const realtimeClient = resolve(browserDirectory, "simple_client.js");
const result = await build({
	absWorkingDir: packageDirectory,
	// The public browser entry also imports the realtime client. Bundle the
	// HTTP implementation from this exact, pinned SDK release instead.
	alias: { "convex/browser": resolve(browserDirectory, "http_client.js") },
	bundle: true,
	entryPoints: [entryPoint],
	format: "esm",
	metafile: true,
	outfile: "dist/convex-http.js",
	platform: "neutral",
	sourcemap: true,
	target: "node22",
	write: false,
});

const output = result.metafile.outputs["dist/convex-http.js"];
if (output.imports.length > 0) {
	throw new Error("The Convex HTTP bundle must not have runtime imports");
}
for (const [input, { bytesInOutput }] of Object.entries(output.inputs)) {
	if (bytesInOutput === 0) {
		continue;
	}
	const path = realpathSync(resolve(packageDirectory, input));
	if (path === entryPoint) {
		continue;
	}
	if (
		!path.startsWith(`${sdkDirectory}${sep}`) ||
		path.startsWith(`${realtimeDirectory}${sep}`) ||
		path === realtimeClient
	) {
		throw new Error(`Unexpected module in the Convex HTTP bundle: ${input}`);
	}
}

for (const file of result.outputFiles) {
	writeFileSync(file.path, file.contents);
}
copyFileSync(
	resolve(convexDirectory, "LICENSE"),
	resolve(packageDirectory, "dist/convex-LICENSE.txt")
);
copyFileSync(
	resolve(packageDirectory, "third-party/NOTICE.txt"),
	resolve(packageDirectory, "dist/THIRD-PARTY-NOTICES.txt")
);
