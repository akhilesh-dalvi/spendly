import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
	CHECKLIST,
	checklistCapabilities,
	checklistExclusions,
	INVENTORY,
	inventoryActions,
	MANIFEST,
	registeredTools,
	validateCoverage,
} from "./check-mcp-coverage.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const manifest = JSON.parse(
	readFileSync(new URL(`../${MANIFEST}`, import.meta.url), "utf8")
);
const checklist = readFileSync(
	new URL(`../${CHECKLIST}`, import.meta.url),
	"utf8"
);
const inventory = readFileSync(
	new URL(`../${INVENTORY}`, import.meta.url),
	"utf8"
);
const fixture = () => structuredClone(manifest);
const capability = (data, id = "P1.01") =>
	data.capabilities.find((entry) => entry.id === id);
const mapped = (data) =>
	data.webActions.find((entry) => entry.disposition === "mapped");
const uncheckCode = (id) => {
	const entry = checklistCapabilities(checklist).find((item) => item.id === id);
	const source = checklist.split("\n");
	source[entry.source.line] = source[entry.source.line].replace(
		"[x] **Code/local tests**",
		"[ ] **Code/local tests**"
	);
	return source.join("\n");
};
const validate = (data = fixture(), extra = {}) =>
	validateCoverage({ manifest: data, root, ...extra });
test("maps all 108 stable capabilities, all 57 registered tools and every baseline action without accepting hosts", () => {
	const result = validate();
	assert.deepEqual(result.errors, []);
	assert.deepEqual(result.gaps, []);
	assert.equal(result.coverageComplete, true);
	assert.equal(result.coreAccepted, false);
	assert.equal(result.counts.capabilities, 108);
	assert.equal(result.counts.registeredTools, 57);
	assert.equal(result.counts.webActions, 287);
	assert.equal(result.counts.labelledReadWrite, 97);
	assert.equal(result.counts.actualHostAcceptances, 0);
	assert.equal(
		new Set(checklistCapabilities(checklist).map(({ id }) => id)).size,
		108
	);
	assert.equal(checklistExclusions(checklist).length, 8);
	assert.equal(registeredTools(root).size, 57);
});
const mutations = [
	[
		"missing capability",
		(m) => m.capabilities.pop(),
		"missing/unmapped P11.05",
	],
	[
		"duplicate capability",
		(m) => m.capabilities.push(m.capabilities[0]),
		"duplicate ID",
	],
	["missing action", (m) => m.webActions.pop(), "missing/unmapped WEB."],
	[
		"stale source line",
		(m) => {
			m.webActions[0].source.line += 1;
		},
		"corrupt/stale source provenance",
	],
	[
		"changed source text",
		(m) => {
			m.capabilities[0].source.text = "Changed capability";
		},
		"corrupt/stale source provenance",
	],
	[
		"unregistered tool",
		(m) => {
			capability(m).implementation.tools[0].name = "spendly_arbitrary_dispatch";
		},
		"unregistered tool",
	],
	[
		"wrong registration file",
		(m) => {
			capability(m).implementation.tools[0].path =
				"packages/backend/convex/mcp/oauth.ts";
		},
		"corrupt registration path",
	],
	[
		"missing implementation",
		(m) => {
			capability(m).implementation.paths = ["missing.ts"];
		},
		"missing/unsafe referenced file",
	],
	[
		"traversal reference",
		(m) => {
			capability(m).implementation.paths = ["../outside.ts"];
		},
		"invalid file reference",
	],
	[
		"generated file reference",
		(m) => {
			capability(m).implementation.paths = [
				"packages/backend/convex/_generated/api.d.ts",
			];
		},
		"invalid file reference",
	],
	[
		"non-test evidence",
		(m) => {
			capability(m).implementation.tests = [
				"packages/backend/convex/mcp/config.ts",
			];
		},
		"not an automated test file",
	],
	[
		"missing contract evidence",
		(m) => {
			capability(m).implementation.contracts = [];
		},
		"local evidence requires",
	],
	[
		"invented exclusion",
		(m) => {
			m.exclusions.push({ authority: "new_exclusion", id: "X99" });
		},
		"unknown ID X99",
	],
	[
		"unapproved exclusion pointer",
		(m) => {
			mapped(m).exclusionIds = ["X99"];
		},
		"unknown/unapproved exclusion",
	],
	[
		"financial action hidden as context",
		(m) => {
			const a = mapped(m);
			a.disposition = "context";
			a.capabilityIds = [];
		},
		"cannot be dismissed as context",
	],
	[
		"empty mapped action",
		(m) => {
			mapped(m).capabilityIds = [];
		},
		"mapped action has no capability",
	],
	[
		"unsupported capability pointer",
		(m) => {
			mapped(m).capabilityIds = ["P999.99"];
		},
		"unknown capability reference",
	],
	[
		"directory preparation substituted for a financial capability",
		(m) => {
			mapped(m).capabilityIds = ["P11.01"];
		},
		"listing preparation cannot substitute",
	],
	[
		"operational sign-off fabricated as code",
		(m) => {
			capability(m, "P10.08").implementation.status = "local_evidence";
		},
		"operational/sign-off IDs",
	],
	[
		"missing audit rationale",
		(m) => {
			mapped(m).note = "";
		},
		"audit rationale required",
	],
	[
		"fake ChatGPT acceptance",
		(m) => {
			capability(m).acceptance.actualChatGPT = {
				evidence: ["fixture"],
				status: "passed",
			};
		},
		"acceptance must remain pending",
	],
	[
		"fake Claude evidence",
		(m) => {
			capability(m).acceptance.actualClaude.evidence = ["local-sdk"];
		},
		"acceptance must remain pending",
	],
];
for (const [name, mutate, expected] of mutations) {
	test(`fails closed on ${name}`, () => {
		const data = fixture();
		mutate(data);
		const result = validate(data);
		assert.equal(result.coverageComplete, false);
		assert.equal(result.coreAccepted, false);
		assert.ok(
			result.errors.some((error) => error.includes(expected)),
			result.errors.join("\n")
		);
	});
}
test("new unlabelled or labelled inventory actions cannot silently disappear", () => {
	for (const text of [
		"- Save a newly added persistent financial setting.",
		"- **W:** Perform a new financial operation.",
	]) {
		const changed = inventory.replace(
			"## 13. Features not available on the web",
			`### Newly introduced financial action\n\n${text}\n\n## 13. Features not available on the web`
		);
		assert.equal(
			inventoryActions(changed).length,
			inventoryActions(inventory).length + 1
		);
		const result = validate(fixture(), { inventoryText: changed });
		assert.equal(result.coverageComplete, false);
		assert.ok(
			result.errors.some((error) =>
				error.includes("missing/unmapped WEB.newly-introduced-financial-action")
			)
		);
	}
});
test("an honestly recorded included gap blocks P10.02 and cannot become an exclusion", () => {
	const data = fixture();
	const action = mapped(data);
	action.disposition = "gap";
	action.note = "Explicit unresolved included capability";
	capability(data, "P10.02").implementation.status = "blocked";
	const extra = { checklistText: uncheckCode("P10.02") };
	const result = validate(data, extra);
	assert.deepEqual(result.errors, []);
	assert.equal(result.gaps.length, 1);
	assert.equal(result.coverageComplete, false);
	action.exclusionIds = ["X01"];
	assert.ok(
		validate(data).errors.some((error) =>
			error.includes("gap cannot be relabelled")
		)
	);
});
test("a gap cannot leave the baseline audit marked complete", () => {
	const data = fixture();
	mapped(data).disposition = "gap";
	assert.ok(
		validate(data).errors.some((error) =>
			error.includes("P10.02: unresolved included gaps")
		)
	);
});
test("reopening a code track invalidates a stale local-evidence claim", () => {
	const result = validate(fixture(), { checklistText: uncheckCode("P2.02") });
	assert.equal(result.coverageComplete, false);
	assert.ok(
		result.errors.some((error) =>
			error.includes("P2.02: implementation status must match")
		)
	);
});
test("local readiness cannot turn an acceptance checkbox into proof", () => {
	const changed = checklist.replace(
		"[ ] **Verification/acceptance**",
		"[x] **Verification/acceptance**"
	);
	const result = validate(fixture(), { checklistText: changed });
	assert.equal(result.coreAccepted, false);
	assert.ok(
		result.errors.some((error) =>
			error.includes("must not check actual verification/acceptance")
		)
	);
});

test("deleting both source and manifest IDs cannot redefine the 108-item baseline", () => {
	const data = fixture();
	data.capabilities = data.capabilities.filter(({ id }) => id !== "P11.05");
	const changed = checklist.replace(
		checklistCapabilities(checklist).at(-1).source.text,
		"Removed baseline item"
	);
	assert.ok(
		validate(data, { checklistText: changed }).errors.some((error) =>
			error.includes("108 original capability IDs")
		)
	);
});
