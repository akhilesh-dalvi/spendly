import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
	assertRelease,
	validateReleaseInputs,
} from "./verify-release-artifact.mjs";
import {
	readCandidateRun,
	requestReleaseApi,
	verifyReleaseSource,
} from "./verify-release-source.mjs";

const commitPattern = /^[a-f0-9]{40}$/u;

export const resolveReleaseCandidate = async (environment, request) => {
	const run = await readCandidateRun(environment, request);
	const commit = run.head_sha;
	assertRelease(
		typeof commit === "string" && commitPattern.test(commit),
		"Invalid candidate commit"
	);
	const manifest = await request(
		`contents/apps/cli/package.json?ref=${commit}`
	);
	assertRelease(
		manifest.encoding === "base64" && typeof manifest.content === "string",
		"Missing candidate package manifest"
	);
	const { name, version } = JSON.parse(
		Buffer.from(manifest.content, "base64").toString("utf8")
	);
	assertRelease(
		name === "spendly" && typeof version === "string",
		"Unexpected candidate package manifest"
	);
	const identity = { RELEASE_VERSION: version, SOURCE_COMMIT: commit };
	validateReleaseInputs(identity);
	await verifyReleaseSource(
		{ ...environment, ...identity },
		request,
		"publish"
	);
	return identity;
};

if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
	const { RELEASE_VERSION: version, SOURCE_COMMIT: commit } =
		await resolveReleaseCandidate(process.env, requestReleaseApi);
	appendFileSync(
		process.env.GITHUB_OUTPUT,
		`version=${version}\ncommit=${commit}\n`
	);
}
