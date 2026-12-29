import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const backend = new URL("../packages/backend/", import.meta.url);
const require = createRequire(new URL("package.json", backend));
const { build } = require(
	require.resolve("esbuild", { paths: [require.resolve("convex")] })
);
const MODULE_COMPONENT = /^[a-zA-Z0-9_.]+$/u;
const FUNCTION_REFERENCE = /["'](mcp\/[a-zA-Z0-9_/-]+):([a-zA-Z0-9_]+)["']/gu;
const MODULE_SYNTAX = /^\s{0,100}(import|export)/mu;
const NODE_DIRECTIVE = /^\s*["']use node["'];?/u;
const EXTENSIONS = new Set([
	".js",
	".ts",
	".jsx",
	".tsx",
	".mjs",
	".cjs",
	".mts",
	".cts",
]);

/** Mirrors Convex entry-point selection: helpers also ship, tests/config do not. */
export function isRuntimeEntry(path) {
	const base = basename(path);
	return (
		EXTENSIONS.has(extname(path)) &&
		!path.startsWith("_generated/") &&
		!base.startsWith(".") &&
		!base.startsWith("#") &&
		base !== "schema.ts" &&
		base !== "schema.js" &&
		base.split(".").length === 2 &&
		!path.includes(" ")
	);
}

/** Convex runtime module-path grammar, applied to actual emitted bundle paths. */
export function invalidModulePaths(paths) {
	return paths.filter((path) =>
		path.split("/").some((component) => !MODULE_COMPONENT.test(component))
	);
}

function runtimeEntries(dir) {
	const entries = { browser: [], node: [] };
	for (const path of readdirSync(dir, { recursive: true })) {
		if (!isRuntimeEntry(path)) {
			continue;
		}
		const source = readFileSync(resolve(dir, path), "utf8");
		if (extname(path) === ".ts" && !MODULE_SYNTAX.test(source)) {
			continue;
		}
		entries[NODE_DIRECTIVE.test(source) ? "node" : "browser"].push(path);
	}
	return entries;
}

export function validateFunctionReferences(source, exportsByModule, path) {
	let references = 0;
	for (const match of source.matchAll(FUNCTION_REFERENCE)) {
		if (!exportsByModule.get(`${match[1]}.js`)?.has(match[2])) {
			throw new Error(
				`Unresolved Convex reference ${match[1]}:${match[2]} in ${path}`
			);
		}
		references += 1;
	}
	return references;
}

function checkSourceReferences(sourceDir, exportsByModule) {
	let references = 0;
	for (const path of readdirSync(sourceDir, { recursive: true })) {
		if (isRuntimeEntry(path)) {
			const source = readFileSync(resolve(sourceDir, path), "utf8");
			references += validateFunctionReferences(source, exportsByModule, path);
		}
	}
	return references;
}

export async function checkRuntimeBundle() {
	const dir = fileURLToPath(new URL("convex/", backend));
	const entries = runtimeEntries(dir);
	const paths = [];
	const exportsByModule = new Map();
	for (const [platform, entryPoints] of Object.entries(entries)) {
		if (entryPoints.length === 0) {
			continue;
		}
		// In-memory only: no Convex CLI, codegen, .env loading or deployment.
		// biome-ignore lint/performance/noAwaitInLoops: Inspect each platform build before considering the next platform.
		const result = await build({
			absWorkingDir: dir,
			bundle: true,
			chunkNames: "_deps/[hash]",
			entryPoints,
			format: "esm",
			metafile: true,
			outbase: ".",
			outdir: "out",
			platform,
			splitting: true,
			target: "esnext",
			write: false,
		});
		for (const [path, output] of Object.entries(result.metafile.outputs)) {
			const modulePath = path.slice("out/".length);
			paths.push(modulePath);
			if (output.entryPoint) {
				exportsByModule.set(modulePath, new Set(output.exports));
			}
		}
	}
	const invalid = invalidModulePaths(paths);
	if (invalid.length > 0) {
		throw new Error(
			`Invalid Convex runtime module paths:\n${invalid.join("\n")}`
		);
	}
	// Manual references are not checked by generated Convex types. Check actual
	// web/backend source literals against emitted modules and their exports too.
	const webDir = fileURLToPath(new URL("../../apps/web/src/", backend));
	const references =
		checkSourceReferences(dir, exportsByModule) +
		checkSourceReferences(webDir, exportsByModule);
	return { modules: paths.length, references };
}

if (
	process.argv[1] &&
	fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
	const result = await checkRuntimeBundle();
	process.stdout.write(
		`Convex runtime bundle: ${result.modules} valid module paths, ${result.references} resolved literal MCP references (local build only; no deployment or environment loading).\n`
	);
}
