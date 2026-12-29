import { rejects } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
	constants,
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { verifyProductionShrinkwrap } from "./verify-production-shrinkwrap.mjs";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const packageDirectory = join(scriptDirectory, "..");
const packageMetadata = JSON.parse(
	readFileSync(join(packageDirectory, "package.json"), "utf8")
);
const verificationDirectory = mkdtempSync(
	join(tmpdir(), "spendly-package-verification-")
);
const tarballName = `spendly-${packageMetadata.version}.tgz`;
const tarballPath = join(verificationDirectory, tarballName);
const consumerDirectory = join(verificationDirectory, "consumer");
const npmCacheDirectory = join(verificationDirectory, "npm-cache");
const maximumTarballBytes = 5 * 1024 * 1024;
const allowedPackageFiles = new Set([
	"package/README.md",
	"package/LICENSE",
	"package/npm-shrinkwrap.json",
	"package/package.json",
]);
const unbundledConvexDependencyPath = /(?:^|\/)node_modules\/(?:convex|ws)$/u;
const forbiddenDependencyProtocolPattern =
	/^(?:catalog:|file:|link:|workspace:)/u;
const executablePermissionPattern = /[1357]/u;
const packedSecretPatterns = [
	/-----BEGIN [A-Z ]*PRIVATE KEY-----/u,
	/\b(?:pk|sk)_(?:live|test)_[A-Za-z0-9]{12,}\b/u,
	/\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\b/u,
];

const run = (command, args, options = {}) =>
	execFileSync(command, args, {
		cwd: packageDirectory,
		encoding: "utf8",
		env: { ...process.env, npm_config_cache: npmCacheDirectory },
		stdio: "pipe",
		...options,
	});

const assert = (condition, message) => {
	if (!condition) {
		throw new Error(message);
	}
};

const verifyInstalledConvexHttp = async (httpModuleUrl) => {
	const { createConvexHttpSession, isConvexError } = await import(
		httpModuleUrl.href
	);
	const fixtureUrl = "https://fixture.convex.cloud";
	const session = createConvexHttpSession(fixtureUrl, "fixture-token");
	const originalFetch = globalThis.fetch;
	globalThis.fetch = async (url, options) => {
		const request = new Request(url, options);
		const body = await request.json();
		assert(
			request.method === "POST" &&
				request.headers.get("Authorization") === "Bearer fixture-token" &&
				body.path === "fixture:operation",
			"Installed Convex HTTP session did not send the expected request"
		);
		if (url === `${fixtureUrl}/api/query`) {
			return Response.json({ status: "success", value: "fixture-result" });
		}
		assert(
			url === `${fixtureUrl}/api/mutation`,
			"Unexpected Convex HTTP endpoint"
		);
		return Response.json(
			{
				errorData: "fixture-data",
				errorMessage: "fixture error",
				status: "error",
			},
			{ status: 560 }
		);
	};
	try {
		assert(
			(await session.query("fixture:operation", {})) === "fixture-result",
			"Installed Convex HTTP session did not decode the query result"
		);
		await rejects(
			session.mutation("fixture:operation", {}),
			(error) => isConvexError(error) && error.data === "fixture-data"
		);
	} finally {
		globalThis.fetch = originalFetch;
		session.dispose();
	}
};

try {
	run("node", ["scripts/verify-release-metadata.mjs"]);
	run("npm", ["run", "build"]);
	run("npm", [
		"pack",
		"--ignore-scripts",
		"--pack-destination",
		verificationDirectory,
	]);
	assert(
		statSync(tarballPath).size <= maximumTarballBytes,
		"Tarball exceeds the 5 MiB release limit"
	);
	const entries = run("tar", ["-tf", tarballPath]);
	for (const path of [
		"index.js",
		"convex-http.js",
		"convex-LICENSE.txt",
		"THIRD-PARTY-NOTICES.txt",
	]) {
		assert(
			entries.includes(`package/dist/${path}\n`),
			`Tarball is missing ${path}`
		);
	}
	const entryList = entries.trim().split("\n");
	assert(
		entryList.every(
			(entry) =>
				allowedPackageFiles.has(entry) || entry.startsWith("package/dist/")
		),
		"Tarball contains a file outside the release allowlist"
	);
	assert(
		!entryList.some((entry) => entry.includes(".env")),
		"Tarball contains environment configuration"
	);
	assert(
		!entryList.some((entry) => entry.startsWith("package/development")),
		"Tarball contains development code"
	);
	assert(
		!entryList.some((entry) => entry.startsWith("package/src/")),
		"Tarball contains TypeScript sources"
	);
	assert(
		!entryList.includes("package/dist/output.js"),
		"Tarball contains stale build output"
	);
	assert(
		entryList.includes("package/npm-shrinkwrap.json"),
		"Tarball is missing npm-shrinkwrap.json"
	);
	for (const requiredFile of allowedPackageFiles) {
		assert(
			entryList.includes(requiredFile),
			`Tarball is missing ${requiredFile}`
		);
	}
	assert(
		run("tar", ["-xOf", tarballPath, "package/LICENSE"]) ===
			readFileSync(join(packageDirectory, "../../LICENSE"), "utf8"),
		"Packed license differs from the approved repository license"
	);
	const packedMetadata = JSON.parse(
		run("tar", ["-xOf", tarballPath, "package/package.json"])
	);
	assert(
		!("private" in packedMetadata) &&
			packedMetadata.license === "AGPL-3.0-only" &&
			packedMetadata.name === packageMetadata.name &&
			packedMetadata.version === packageMetadata.version,
		"Packed package identity differs from the source manifest"
	);
	assert(
		packedMetadata.engines?.node === ">=22",
		"Packed package has the wrong Node.js engine"
	);
	for (const dependencyGroup of [
		packedMetadata.dependencies,
		packedMetadata.devDependencies,
		packedMetadata.optionalDependencies,
		packedMetadata.peerDependencies,
	]) {
		for (const version of Object.values(dependencyGroup ?? {})) {
			assert(
				typeof version === "string" &&
					!forbiddenDependencyProtocolPattern.test(version),
				"Packed package contains a local or workspace dependency protocol"
			);
		}
	}
	assert(
		!Object.keys(packedMetadata.devDependencies ?? {}).some((name) =>
			name.startsWith("@spendly/")
		),
		"Packed package exposes internal Spendly package metadata"
	);
	for (const entry of entryList) {
		const contents = run("tar", ["-xOf", tarballPath, entry]);
		assert(
			!packedSecretPatterns.some((pattern) => pattern.test(contents)),
			`Tarball entry ${entry} contains secret-shaped content`
		);
	}
	const packedShrinkwrap = JSON.parse(
		run("tar", ["-xOf", tarballPath, "package/npm-shrinkwrap.json"])
	);
	verifyProductionShrinkwrap(packedShrinkwrap);
	assert(
		JSON.stringify(packedShrinkwrap.packages?.[""]?.dependencies) ===
			JSON.stringify(packedMetadata.dependencies),
		"Packed shrinkwrap does not match packed runtime dependencies"
	);
	const packedConfig = run("tar", [
		"-xOf",
		tarballPath,
		"package/dist/config.js",
	]);
	assert(
		packedConfig.includes("https://successful-donkey-782.convex.cloud") &&
			packedConfig.includes("https://clerk.spendly.akhileshdalvi.com"),
		"Tarball is missing the production configuration"
	);
	assert(
		!(
			packedConfig.includes("SPENDLY_CONVEX_URL") ||
			packedConfig.includes("SPENDLY_CLERK_ISSUER")
		),
		"Tarball can select source-only development configuration"
	);

	mkdirSync(consumerDirectory);
	writeFileSync(
		join(consumerDirectory, "package.json"),
		'{"name":"spendly-package-consumer","private":true,"version":"1.0.0"}\n'
	);
	run(
		"npm",
		["install", "--ignore-scripts", "--no-audit", "--no-fund", tarballPath],
		{
			cwd: consumerDirectory,
		}
	);
	const consumerLock = JSON.parse(
		readFileSync(join(consumerDirectory, "package-lock.json"), "utf8")
	);
	assert(
		!Object.keys(consumerLock.packages).some((path) =>
			unbundledConvexDependencyPath.test(path)
		),
		"Installing Spendly must not install Convex or ws"
	);
	const installedConfigUrl = pathToFileURL(
		join(consumerDirectory, "node_modules", "spendly", "dist", "config.js")
	);
	await verifyInstalledConvexHttp(
		new URL("./convex-http.js", installedConfigUrl)
	);
	const { PRODUCTION_CONFIG: installedConfig } = await import(
		installedConfigUrl.href
	);
	assert(
		installedConfig.authReady === true &&
			installedConfig.clientId === "T99oHEemr0oToUZU" &&
			installedConfig.environment === "production",
		"Installed CLI must enable authentication with the approved public production client ID"
	);

	const binaryPath = join(consumerDirectory, "node_modules", ".bin", "spendly");
	const permissionDigits = statSync(binaryPath).mode.toString(8).slice(-3);
	assert(
		executablePermissionPattern.test(permissionDigits),
		"Installed CLI entry is not executable"
	);
	const version = run(binaryPath, ["--version"], {
		cwd: verificationDirectory,
	}).trim();
	assert(
		version === packageMetadata.version,
		"Installed binary reported the wrong version"
	);

	const help = run(binaryPath, ["--help"], { cwd: verificationDirectory });
	assert(
		help.includes("Usage: spendly") &&
			help.includes("https://spendly.akhileshdalvi.com/docs/cli"),
		"Installed binary did not render help"
	);
	const jsonHelp = JSON.parse(
		run(binaryPath, ["auth", "--help", "--json"], {
			cwd: verificationDirectory,
		})
	);
	assert(
		jsonHelp.data?.help?.includes("Usage: spendly auth"),
		"JSON help did not use the success envelope"
	);
	assert(
		!(
			jsonHelp.data.help.includes("keychain-test") ||
			jsonHelp.data.help.includes("refresh-test")
		),
		"Production help exposed development-only commands"
	);

	const categoryEditHelp = run(binaryPath, ["categories", "edit", "--help"], {
		cwd: verificationDirectory,
	});
	assert(
		categoryEditHelp.includes("--if-edit-snapshot") &&
			categoryEditHelp.includes("--clear-category-type") &&
			categoryEditHelp.includes("--clear-planned-amount"),
		"Installed binary did not expose categories edit help"
	);

	for (const action of ["hide", "restore"]) {
		const visibilityHelp = run(binaryPath, ["categories", action, "--help"], {
			cwd: verificationDirectory,
		});
		assert(
			visibilityHelp.includes("<category-id>") &&
				visibilityHelp.includes("--dry-run") &&
				visibilityHelp.includes("--if-edit-snapshot") &&
				visibilityHelp.includes("--idempotency-key"),
			`Installed binary did not expose guarded categories ${action} help`
		);
	}

	const categoryDeleteHelp = run(
		binaryPath,
		["categories", "delete", "--help"],
		{
			cwd: verificationDirectory,
		}
	);
	assert(
		categoryDeleteHelp.includes("<category-id>") &&
			categoryDeleteHelp.includes("--dry-run") &&
			categoryDeleteHelp.includes("--include-expenses") &&
			categoryDeleteHelp.includes("--confirmation-token") &&
			categoryDeleteHelp.includes("--idempotency-key"),
		"Installed binary did not expose guarded categories delete help"
	);
	const categoryTypeDeleteHelp = run(
		binaryPath,
		["category-types", "delete", "--help"],
		{ cwd: verificationDirectory }
	);
	assert(
		categoryTypeDeleteHelp.includes("--dry-run") &&
			categoryTypeDeleteHelp.includes("--include-categories") &&
			categoryTypeDeleteHelp.includes("--confirmation-token") &&
			categoryTypeDeleteHelp.includes("--idempotency-key"),
		"Installed binary did not expose guarded category-types delete help"
	);

	const categoryTypeAddHelp = run(
		binaryPath,
		["category-types", "add", "--help"],
		{ cwd: verificationDirectory }
	);
	assert(
		categoryTypeAddHelp.includes("--color") &&
			categoryTypeAddHelp.includes("--dry-run") &&
			categoryTypeAddHelp.includes("--idempotency-key"),
		"Installed binary did not expose category-types add help"
	);

	const accountTypeAddHelp = run(
		binaryPath,
		["account-types", "add", "--help"],
		{ cwd: verificationDirectory }
	);
	assert(
		accountTypeAddHelp.includes("--balance-nature") &&
			accountTypeAddHelp.includes("--dry-run") &&
			accountTypeAddHelp.includes("--idempotency-key"),
		"Installed binary did not expose account-types add help"
	);

	const accountTypeEditHelp = run(
		binaryPath,
		["account-types", "edit", "--help"],
		{ cwd: verificationDirectory }
	);
	assert(
		accountTypeEditHelp.includes("--icon") &&
			accountTypeEditHelp.includes("--color") &&
			accountTypeEditHelp.includes("--balance-nature") &&
			accountTypeEditHelp.includes("--if-edit-snapshot") &&
			accountTypeEditHelp.includes("--idempotency-key") &&
			accountTypeEditHelp.includes("--dry-run"),
		"Installed binary did not expose account-types edit help"
	);

	const tagAddHelp = run(binaryPath, ["tags", "add", "--help"], {
		cwd: verificationDirectory,
	});
	assert(
		tagAddHelp.includes("--name") &&
			tagAddHelp.includes("--dry-run") &&
			tagAddHelp.includes("--idempotency-key"),
		"Installed binary did not expose tags add help"
	);

	const tagRenameHelp = run(binaryPath, ["tags", "rename", "--help"], {
		cwd: verificationDirectory,
	});
	assert(
		tagRenameHelp.includes("<tag-id>") &&
			tagRenameHelp.includes("--name") &&
			tagRenameHelp.includes("--if-edit-snapshot") &&
			tagRenameHelp.includes("--idempotency-key") &&
			tagRenameHelp.includes("--dry-run"),
		"Installed binary did not expose tags rename help"
	);

	const helpChecks = [
		{
			argument: "<code>",
			options: ["--dry-run", "--if-edit-snapshot", "--idempotency-key"],
			path: ["settings", "set-currency"],
		},
		{ argument: "<key>", options: [], path: ["expenses", "save-status"] },
		{
			options: ["--if-preferred-currency", "--if-balance-nature"],
			path: ["accounts", "add"],
		},
		{
			options: ["--if-preferred-currency", "--if-revision"],
			path: ["accounts", "adjust-balance"],
		},
		{
			options: [
				"--if-preferred-currency",
				"--if-from-revision",
				"--if-to-revision",
			],
			path: ["accounts", "transfer"],
		},
		{
			options: ["--cycle-id", "--if-preferred-currency", "--dry-run"],
			path: ["categories", "add"],
		},
		{ options: ["--if-preferred-currency"], path: ["expenses", "add"] },
		{
			options: ["--if-preferred-currency", "--if-revision"],
			path: ["expenses", "edit"],
		},
		{
			options: [
				"--if-preferred-currency",
				"--if-revision",
				"--confirmation-token",
			],
			path: ["expenses", "delete"],
		},
	];
	for (const { path, argument, options } of helpChecks) {
		const command = path.join(" ");
		const commandHelp = run(binaryPath, [...path, "--help"], {
			cwd: verificationDirectory,
		});
		const lines = commandHelp.split(/\r?\n/u);
		const usage = lines.find((line) =>
			line.startsWith(`Usage: spendly ${command} `)
		);
		assert(
			// biome-ignore lint/suspicious/noUnnecessaryConditions: Some help checks have no argument.
			usage && (!argument || usage.includes(argument)),
			`Installed binary did not expose ${command} usage`
		);
		for (const option of options) {
			assert(
				lines.some((line) => line.startsWith(`  ${option} `)),
				`Installed binary did not expose ${option} in ${command} help`
			);
		}
	}

	const invalidCommand = spawnSync(binaryPath, ["--json", "unknown"], {
		cwd: verificationDirectory,
		encoding: "utf8",
	});
	assert(
		invalidCommand.status === 2,
		"Invalid command did not use exit code 2"
	);
	assert(
		invalidCommand.stderr === "",
		"JSON mode wrote non-debug output to stderr"
	);
	const errorDocument = JSON.parse(invalidCommand.stdout);
	assert(errorDocument.schemaVersion === 1, "JSON schema version is not 1");
	assert(
		errorDocument.error?.code === "INVALID_COMMAND",
		"JSON error code is unstable"
	);

	const outputDirectory = process.env.SPENDLY_VERIFIED_PACK_DIR;
	if (outputDirectory) {
		copyFileSync(
			tarballPath,
			join(outputDirectory, tarballName),
			constants.COPYFILE_EXCL
		);
	}
	process.stdout.write(
		`Verified ${tarballName} outside the repository: metadata, size, files, lock, executable, install, version, help, JSON, and exit codes passed.\n`
	);
} finally {
	rmSync(verificationDirectory, { force: true, recursive: true });
}
