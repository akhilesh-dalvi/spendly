import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
	assertRelease,
	validateReleaseInputs,
} from "./verify-release-artifact.mjs";

const runIdPattern = /^[1-9]\d*$/u;

const assertWorkflowPassed = async (environment, request, workflow, suite) => {
	const { SOURCE_COMMIT: commit } = environment;
	// GitHub's status=success filter can omit completed, successful runs.
	const runs = await request(
		`actions/workflows/${workflow}/runs?head_sha=${commit}&event=push&per_page=100`
	);
	assertRelease(
		runs.workflow_runs.some(
			(workflowRun) =>
				workflowRun.head_sha === commit &&
				workflowRun.head_branch === "master" &&
				workflowRun.event === "push" &&
				workflowRun.status === "completed" &&
				workflowRun.conclusion === "success" &&
				workflowRun.head_repository?.full_name === environment.GITHUB_REPOSITORY
		),
		`The ${suite} must pass on this master commit`
	);
};

export const readCandidateRun = async (environment, request) => {
	assertRelease(
		runIdPattern.test(environment.CANDIDATE_RUN ?? ""),
		"Candidate run must be a numeric workflow run ID"
	);
	const run = await request(`actions/runs/${environment.CANDIDATE_RUN}`);
	assertRelease(
		run.path === ".github/workflows/cli-release-candidate.yml" &&
			run.head_branch === "master" &&
			run.event === "workflow_dispatch" &&
			run.status === "completed" &&
			run.conclusion === "success" &&
			run.head_repository?.full_name === environment.GITHUB_REPOSITORY,
		"Candidate must come from the successful master candidate workflow for this commit"
	);
	return run;
};

export const verifyReleaseSource = async (environment, request, mode) => {
	validateReleaseInputs(environment);
	const { SOURCE_COMMIT: commit, RELEASE_VERSION: version } = environment;
	assertRelease(
		environment.GITHUB_REPOSITORY === "akhilesh-dalvi/spendly",
		"Unexpected release repository"
	);
	assertRelease(
		environment.GITHUB_REF === "refs/heads/master" &&
			(mode !== "candidate" || environment.GITHUB_SHA === commit),
		"Dispatch the release workflow from the exact reviewed master commit"
	);
	if (mode === "candidate") {
		const master = await request("commits/master");
		assertRelease(
			master.sha === commit,
			"master moved; freeze and review a new candidate"
		);
	} else {
		const comparison = await request(`compare/${commit}...master?per_page=1`);
		assertRelease(
			comparison.merge_base_commit?.sha === commit &&
				["ahead", "identical"].includes(comparison.status),
			"Candidate commit is no longer on master"
		);
	}

	if (mode !== "candidate") {
		const tag = await request(`commits/refs%2Ftags%2Fv${version}`);
		assertRelease(
			tag.sha === commit,
			"Release tag does not identify the candidate commit"
		);
		const release = await request(`releases/tags/v${version}`);
		assertRelease(
			release.tag_name === `v${version}` &&
				!release.draft &&
				release.body?.trim(),
			"A published GitHub Release with release notes is required"
		);
	}
	if (mode === "identity") {
		return;
	}
	await assertWorkflowPassed(
		environment,
		request,
		"cli-ci.yml",
		"complete CLI readiness suite"
	);
	await assertWorkflowPassed(
		environment,
		request,
		"cli-macos.yml",
		"CLI macOS readiness suite"
	);
	if (mode === "candidate") {
		return;
	}
	const run = await readCandidateRun(environment, request);
	assertRelease(
		run.head_sha === commit,
		"Candidate must come from the successful master candidate workflow for this commit"
	);
};

export const requestReleaseApi = async (path) => {
	const response = await fetch(
		`https://api.github.com/repos/akhilesh-dalvi/spendly/${path}`,
		{
			headers: {
				Accept: "application/vnd.github+json",
				Authorization: `Bearer ${process.env.GH_TOKEN}`,
				"X-GitHub-Api-Version": "2022-11-28",
			},
		}
	);
	assertRelease(
		response.ok,
		`GitHub release verification failed (${response.status})`
	);
	return await response.json();
};

if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
	const [, , mode] = process.argv;
	assertRelease(
		["candidate", "publish", "identity"].includes(mode),
		"Expected candidate, publish, or identity verification mode"
	);
	await verifyReleaseSource(process.env, requestReleaseApi, mode);
	process.stdout.write(
		"Verified reviewed release source and required hosted gates.\n"
	);
}
