import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { configuration, createClient, stagingGuard } from "./client.mjs";
import { dashboards, manualGates, validateManifests } from "./manifests.mjs";
import { applyManifests } from "./setup.mjs";
import {
	checkDeleted,
	cleanup,
	fixtures,
	syntheticSubject,
	verifyIngestion,
} from "./verify.mjs";

function validateFlags(flags) {
	const allowed = new Set([
		"--apply",
		"--dry-run",
		"--ingest",
		"--cleanup",
		"--check-cleanup",
	]);
	if (
		flags.some((flag) => !allowed.has(flag)) ||
		new Set(flags).size !== flags.length ||
		(flags.includes("--apply") && flags.includes("--dry-run"))
	) {
		throw new Error("Invalid flags");
	}
}
export async function run(args, env = process.env, fetcher = fetch) {
	const [command = "manifest", ...flags] = args;
	validateFlags(flags);
	const manifest = validateManifests();
	const apply = flags.includes("--apply");
	const modes = flags.filter((flag) =>
		["--ingest", "--cleanup", "--check-cleanup"].includes(flag)
	);
	if (command !== "verify" && modes.length) {
		throw new Error("Verification flags require verify command");
	}
	if (command === "manifest" && !apply) {
		return { ...manifest, dashboards, manualGates };
	}
	if (command === "readiness" && !apply) {
		return { ...manifest, manualGates, productionReady: false };
	}
	if (command === "setup") {
		if (!apply) {
			return {
				...manifest,
				manualGates,
				mode: "offline dry-run",
				operations: "Upsert owned dashboards/insights only",
			};
		}
		return {
			...(await applyManifests(createClient(configuration(env), fetcher))),
			manualGates,
			productionReady: false,
		};
	}
	if (command === "verify" && modes.length <= 1) {
		if (!apply) {
			return {
				fixture: fixtures(randomUUID()),
				manualGates,
				mode: "offline dry-run",
				next: "Isolated EU staging only: --apply with exactly one of --ingest, --cleanup, --check-cleanup",
			};
		}
		if (modes.length !== 1) {
			throw new Error("Select one verification operation");
		}
		stagingGuard(env);
		const subject = syntheticSubject(env);
		const client = createClient(
			configuration(env, modes[0] === "--ingest"),
			fetcher
		);
		if (modes[0] === "--cleanup") {
			return await cleanup(client, subject);
		}
		if (modes[0] === "--check-cleanup") {
			return await checkDeleted(client, subject);
		}
		return await verifyIngestion(client, subject);
	}
	throw new Error("Invalid command");
}
if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(process.argv[1]).href
) {
	try {
		const report = await run(process.argv.slice(2));
		process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
	} catch {
		// Even assertion errors or vendor fetch failures can contain private values.
		process.stderr.write(
			"Analytics operation failed; no credentials or API bodies reported. Check flags/environment and the operations runbook.\n"
		);
		process.exitCode = 1;
	}
}
