import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
	assertRelease,
	validateReleaseInputs,
} from "./verify-release-artifact.mjs";

const stableVersion = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u;

const isNewer = (version, previous) => {
	const current = version.split(".").map(BigInt);
	const prior = previous.split(".").map(BigInt);
	const changed = current.findIndex((part, index) => part !== prior[index]);
	return changed !== -1 && current[changed] > prior[changed];
};

export const verifyPublicationMode = async (environment, request = fetch) => {
	validateReleaseInputs(environment);
	const version = environment.RELEASE_VERSION;
	assertRelease(
		!["0.1.0", "0.1.1", "0.1.2"].includes(version),
		"Historical bootstrap and superseded candidates cannot be staged"
	);
	const response = await request("https://registry.npmjs.org/spendly", {
		cache: "no-store",
		signal: AbortSignal.timeout(10_000),
	});
	assertRelease(
		response.status === 200,
		"Unexpected npm package state; verify availability and ownership before continuing"
	);
	const metadata = await response.json();
	assertRelease(
		metadata.name === "spendly" &&
			metadata.versions &&
			Object.keys(metadata.versions).length > 0,
		"Unexpected npm package metadata"
	);
	assertRelease(
		!Object.hasOwn(metadata.versions, version),
		`spendly@${version} is already published; do not stage it again`
	);
	for (const tag of ["next", "latest"]) {
		const previous = metadata["dist-tags"]?.[tag];
		if (previous === undefined) {
			continue;
		}
		assertRelease(
			typeof previous === "string" &&
				stableVersion.test(previous) &&
				isNewer(version, previous),
			`Candidate must be newer than the current npm ${tag} tag`
		);
	}
};

if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
	await verifyPublicationMode(process.env);
	process.stdout.write(
		"Verified the npm package exists and this version is not published.\n"
	);
}
