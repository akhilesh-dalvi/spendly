import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
	DIRECTORY_DRAFT,
	registeredTools,
	validateDirectoryDraft,
} from "./check-mcp-directory.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const original = JSON.parse(
	readFileSync(new URL(`../${DIRECTORY_DRAFT}`, import.meta.url), "utf8")
);
const fixture = () => structuredClone(original);
const validate = (draft = fixture()) => validateDirectoryDraft({ draft, root });
test("validates bounded directory copy, safe existing icon, registered review tools without readiness", () => {
	const result = validate();
	assert.deepEqual(result.errors, []);
	assert.equal(result.submissionReady, false);
	assert.ok(
		result.blockers.includes("Separate submission/publication authorization")
	);
	assert.ok(result.blockers.includes("actualChatGPT"));
	assert.ok(result.blockers.includes("actualClaude"));
	assert.equal(original.reviewCases.positive.length, 5);
	assert.equal(original.reviewCases.negative.length, 3);
});
test("finds every uniquely registered tool", () => {
	const tools = registeredTools(root);
	assert.equal(tools.size, 59);
	assert.ok(tools.has("spendly_account_totals"));
	assert.ok(tools.has("spendly_tag_usage"));
});
const mutations = [
	[
		"publication authorization",
		(d) => {
			d.publicationAuthorized = true;
		},
	],
	[
		"submitted state",
		(d) => {
			d.state = "published";
		},
	],
	[
		"invented endpoint",
		(d) => {
			d.deployment.resourceUrl = "https://unverified.example/mcp";
		},
	],
	[
		"invented support address",
		(d) => {
			d.deployment.supportContact = "invented@example.test";
		},
	],
	[
		"invented video",
		(d) => {
			d.deployment.reviewVideoUrl = "https://unverified.example/demo";
		},
	],
	[
		"brand attestation",
		(d) => {
			d.listing.brandApproval = "approved";
		},
	],
	[
		"fake host gate",
		(d) => {
			d.gates.actualClaude = "passed";
		},
	],
	[
		"approval evidence",
		(d) => {
			d.hosts.chatgpt.approvalEvidence = ["local-sdk"];
		},
	],
	[
		"published URL",
		(d) => {
			d.hosts.claude.publishedUrl = "https://unverified.example/listing";
		},
	],
	[
		"private credentials field",
		(d) => {
			d.reviewAccess.password = "synthetic-do-not-store";
		},
	],
	[
		"credential-bearing marker",
		(d) => {
			d.reviewAccess.containsCredentials = true;
		},
	],
	[
		"nonofficial sources",
		(d) => {
			d.sources[0] = "https://untrusted.example";
		},
	],
	[
		"missing positive case",
		(d) => {
			d.reviewCases.positive.pop();
		},
	],
	[
		"extra negative case",
		(d) => {
			d.reviewCases.negative.push(d.reviewCases.negative[0]);
		},
	],
	[
		"duplicate case ID",
		(d) => {
			d.reviewCases.positive[0].id = d.reviewCases.negative[0].id;
		},
	],
	[
		"unknown tool",
		(d) => {
			d.reviewCases.positive[0].tools = ["spendly_arbitrary_dispatch"];
		},
	],
	[
		"fake host execution",
		(d) => {
			d.reviewCases.positive[0].status = "passed";
		},
	],
	[
		"oversized listing",
		(d) => {
			d.listing.description = "x".repeat(2001);
		},
	],
	[
		"too many categories",
		(d) => {
			d.listing.categories = new Array(6).fill("Finance");
		},
	],
	[
		"path traversal",
		(d) => {
			d.listing.iconPath = "../outside.svg";
		},
	],
	[
		"missing icon",
		(d) => {
			d.listing.iconPath = "missing.svg";
		},
	],
];
for (const [name, mutate] of mutations) {
	test(`rejects ${name} rather than treating it as publication evidence`, () => {
		const draft = fixture();
		mutate(draft);
		const result = validate(draft);
		assert.ok(result.errors.length > 0);
		assert.equal(result.submissionReady, false);
		assert.ok(!JSON.stringify(result).includes("synthetic-do-not-store"));
	});
}
test("an explicit submission-ready check fails even when every local artifact is valid", () => {
	const result = spawnSync(
		process.execPath,
		["scripts/check-mcp-directory.mjs", "--require-ready"],
		{ cwd: root, encoding: "utf8", shell: false }
	);
	assert.equal(result.status, 1);
	const output = JSON.parse(result.stdout);
	assert.equal(output.localDraftValid, true);
	assert.equal(output.submissionReady, false);
});
test("the default command performs local validation only and rejects unrelated command arguments", () => {
	const checked = spawnSync(
		process.execPath,
		["scripts/check-mcp-directory.mjs"],
		{ cwd: root, encoding: "utf8", shell: false }
	);
	assert.equal(checked.status, 0);
	assert.equal(JSON.parse(checked.stdout).submissionReady, false);
	const refused = spawnSync(
		process.execPath,
		["scripts/check-mcp-directory.mjs", "--submit"],
		{ cwd: root, encoding: "utf8", shell: false }
	);
	assert.equal(refused.status, 1);
	assert.ok(refused.stderr.includes("no network or publication"));
});
