#!/usr/bin/env node
/** Local provenance/reference audit. Never executes tools or authorizes rollout. */
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const CHECKLIST = "docs/features/spendly-mcp-checklist.md";
export const INVENTORY = "docs/features/spendly-web-action-inventory.md";
export const MANIFEST = "docs/mcp/capabilities.json";
const MCP = "packages/backend/convex/mcp";
const OPERATIONAL = new Set(["P10.08", "P10.09", "P11.02", "P11.04"]);
const STATUSES = new Set([
	"local_evidence",
	"pending",
	"blocked",
	"not_applicable",
]);
const PHASE_COUNTS = [18, 5, 5, 10, 9, 10, 5, 8, 15, 9, 9, 5];
const EXPECTED_IDS = PHASE_COUNTS.flatMap((count, phase) =>
	Array.from(
		{ length: count },
		(_, i) => `P${phase}.${String(i + 1).padStart(2, "0")}`
	)
);
const TEST_FILE = /\.test\.(?:ts|tsx|mjs|js)$/u;
const DATA_CAPABILITY = /^P(?:[1-9]\.\d{2}|0\.(?:10|16|17))$/u;
const TEST_CALL = /\b(?:it|test)\s*\(/u;
const ACCEPTANCE_CHECKED = /^\s+- \[x\] \*\*Verification\/acceptance\*\*/mu;
const TOOL_REGISTRATION =
	/\bserver\.registerTool\(\s*["'](spendly_[a-z_]+)["']/gu;
const NEWLINE = /\r?\n/u;
const CAPABILITY = /^- \*\*(P\d+\.\d{2})(?: — [RW/]+)?:\*\*/u;
const SECTION = /^## \d+\./u;
const NON_PAGE = /^## (?:13|14)\./u;
const BLOCK = /^\*\*[^*]+\*\*$/u;
const BULLET = /^\s*[-*+]\s+\S/u;
const TABLE = /^\s*\|/u;
const TABLE_HEADER = /^\s*\|\s*(?:---|Field\s*\||Action\s*\|)/u;
const LABEL = /\*\*(R\/W|R|W):\*\*/u;
const MARKUP = /[`*]/gu;
const NON_SLUG = /[^a-zA-Z0-9]+/gu;
const TRIM_DASH = /^-|-$/gu;
const lines = (text) => text.split(NEWLINE);
const present = (value) => typeof value === "string" && value.trim().length > 0;
const slug = (value) =>
	value
		.replace(MARKUP, "")
		.replace(NON_SLUG, "-")
		.replace(TRIM_DASH, "")
		.toLowerCase() || "root";
export function checklistCapabilities(text) {
	return lines(text).flatMap((sourceLine, index) => {
		const match = CAPABILITY.exec(sourceLine);
		return match
			? [
					{
						id: match[1],
						source: { line: index + 1, path: CHECKLIST, text: sourceLine },
					},
				]
			: [];
	});
}
export function checklistExclusions(text) {
	let active = false;
	const result = [];
	for (const [index, textLine] of lines(text).entries()) {
		if (textLine.startsWith("## ")) {
			active = textLine === "## Explicit exclusions from core completion";
		}
		if (
			active &&
			textLine.startsWith("| ") &&
			!textLine.startsWith("| Excluded area") &&
			!textLine.startsWith("| ---")
		) {
			result.push({
				id: `X${String(result.length + 1).padStart(2, "0")}`,
				source: { line: index + 1, path: CHECKLIST, text: textLine },
			});
		}
	}
	return result;
}
/** Includes unlabelled/nested financial affordances and field rows, not only R/W. */
export function inventoryActions(text) {
	let active = false;
	let page = "";
	let block = "";
	const counts = new Map();
	const result = [];
	for (const [index, textLine] of lines(text).entries()) {
		if (textLine.startsWith("## ")) {
			active = SECTION.test(textLine) && !NON_PAGE.test(textLine);
			page = textLine;
			block = "";
		}
		if (textLine.startsWith("### ")) {
			page = textLine.slice(4);
			block = "";
		}
		if (BLOCK.test(textLine.trim())) {
			block = textLine.replaceAll("**", "").trim();
		}
		if (
			!(
				active &&
				(BULLET.test(textLine) ||
					(TABLE.test(textLine) && !TABLE_HEADER.test(textLine)))
			)
		) {
			continue;
		}
		const key = slug(page);
		const ordinal = (counts.get(key) ?? 0) + 1;
		counts.set(key, ordinal);
		result.push({
			block,
			id: `WEB.${key}.${String(ordinal).padStart(2, "0")}`,
			label: LABEL.exec(textLine)?.[1] ?? null,
			page,
			source: { line: index + 1, path: INVENTORY, text: textLine },
		});
	}
	return result;
}
export function registeredTools(root) {
	const result = new Map();
	for (const name of readdirSync(resolve(root, MCP))) {
		if (!name.endsWith(".ts") || name.endsWith(".test.ts")) {
			continue;
		}
		const path = `${MCP}/${name}`;
		for (const match of readFileSync(resolve(root, path), "utf8").matchAll(
			TOOL_REGISTRATION
		)) {
			if (result.has(match[1])) {
				throw new Error(`Duplicate tool registration: ${match[1]}`);
			}
			result.set(match[1], path);
		}
	}
	return result;
}
function context(root) {
	const errors = [];
	const cache = new Map();
	const rootPath = realpathSync(root);
	const fail = (message) => errors.push(message);
	const read = (path) => readFileSync(resolve(root, path), "utf8");
	const checkFile = (path, owner) => {
		if (
			!present(path) ||
			isAbsolute(path) ||
			path.includes("\\") ||
			path.split("/").includes("..") ||
			path.includes("/_generated/")
		) {
			fail(`${owner}: invalid file reference ${String(path)}`);
			return false;
		}
		if (!cache.has(path)) {
			try {
				const full = realpathSync(resolve(root, path));
				const within = relative(rootPath, full);
				cache.set(
					path,
					!(within.startsWith("..") || isAbsolute(within)) &&
						statSync(full).isFile()
				);
			} catch {
				cache.set(path, false);
			}
		}
		if (!cache.get(path)) {
			fail(`${owner}: missing/unsafe referenced file ${path}`);
			return false;
		}
		return true;
	};
	const array = (value, owner) => {
		if (Array.isArray(value)) {
			return value;
		}
		fail(`${owner}: expected array`);
		return [];
	};
	const unique = (value, owner) => {
		const seen = new Map();
		for (const item of array(value, owner)) {
			if (!(item && present(item.id))) {
				fail(`${owner}: missing ID`);
				continue;
			}
			if (seen.has(item.id)) {
				fail(`${owner}: duplicate ID ${item.id}`);
			}
			seen.set(item.id, item);
		}
		return seen;
	};
	return {
		array,
		checkFile,
		errors,
		fail,
		read,
		referencedTools: new Set(),
		tools: registeredTools(root),
		unique,
	};
}
function sourceInventory(ctx, actual, expected, owner) {
	const allowed = new Set(expected.map(({ id }) => id));
	for (const entry of expected) {
		const found = actual.get(entry.id);
		if (!found) {
			ctx.fail(
				`${owner}: missing/unmapped ${entry.id} (${entry.source.path}:${entry.source.line})`
			);
			continue;
		}
		if (
			!found.source ||
			["path", "line", "text"].some(
				(key) => found.source[key] !== entry.source[key]
			)
		) {
			ctx.fail(`${entry.id}: corrupt/stale source provenance`);
		}
	}
	for (const id of actual.keys()) {
		if (!allowed.has(id)) {
			ctx.fail(`${owner}: unknown ID ${id}`);
		}
	}
}
function pendingAcceptance(ctx, value, owner) {
	if (
		!value ||
		Object.keys(value).sort().join(",") !== "actualChatGPT,actualClaude"
	) {
		ctx.fail(`${owner}: acceptance requires actualChatGPT and actualClaude`);
	}
	for (const host of ["actualChatGPT", "actualClaude"]) {
		const entry = value?.[host];
		if (
			entry?.status !== "pending" ||
			!Array.isArray(entry?.evidence) ||
			entry.evidence.length !== 0 ||
			Object.keys(entry).sort().join(",") !== "evidence,status"
		) {
			ctx.fail(
				`${owner}: ${host} acceptance must remain pending with empty evidence; local artifacts cannot auto-pass actual hosts`
			);
		}
	}
}
function implementationShape(ctx, id, impl, refs) {
	const total = Object.values(refs).reduce(
		(count, items) => count + items.length,
		0
	);
	if (OPERATIONAL.has(id)) {
		if (
			impl.status !== "not_applicable" ||
			total !== 0 ||
			!present(impl.nonToolReason)
		) {
			ctx.fail(
				`${id}: operational/sign-off IDs require not_applicable and no fake implementation/code references`
			);
		}
	} else if (impl.status === "not_applicable") {
		ctx.fail(`${id}: non-operational capability cannot be not_applicable`);
	}
	if (
		["local_evidence", "blocked"].includes(impl.status) &&
		!(refs.paths.length && refs.contracts.length && refs.tests.length)
	) {
		ctx.fail(
			`${id}: local evidence requires implementation, contract and test paths`
		);
	}
	if (!(refs.tools.length || present(impl.nonToolReason))) {
		ctx.fail(`${id}: no tools requires explicit nonToolReason`);
	}
}
function capabilityReferences(ctx, id, refs) {
	for (const path of [...refs.paths, ...refs.contracts, ...refs.tests]) {
		ctx.checkFile(path, id);
	}
	for (const path of refs.tests) {
		if (
			!TEST_FILE.test(path) ||
			(ctx.checkFile(path, id) && !TEST_CALL.test(ctx.read(path)))
		) {
			ctx.fail(`${id}: not an automated test file ${path}`);
		}
	}
	const seen = new Set();
	for (const ref of refs.tools) {
		if (!(ref && present(ref.name)) || ctx.tools.get(ref.name) !== ref.path) {
			ctx.fail(
				`${id}: unregistered tool or corrupt registration path ${ref?.name}`
			);
			continue;
		}
		if (seen.has(ref.name)) {
			ctx.fail(`${id}: duplicate tool reference ${ref.name}`);
		}
		seen.add(ref.name);
		ctx.referencedTools.add(ref.name);
		ctx.checkFile(ref.path, id);
	}
}
function codeTracksAudit(ctx, capabilities, expected, checklist) {
	const sourceLines = lines(checklist);
	for (const entry of expected) {
		const status = capabilities.get(entry.id)?.implementation?.status;
		if (!status || OPERATIONAL.has(entry.id)) {
			continue;
		}
		const checked =
			sourceLines[entry.source.line]?.includes("[x] **Code/local tests**") ??
			false;
		if (checked !== (status === "local_evidence")) {
			ctx.fail(
				`${entry.id}: implementation status must match the code/local-test track, not acceptance`
			);
		}
	}
	if (ACCEPTANCE_CHECKED.test(checklist)) {
		ctx.fail(
			"Local readiness must not check actual verification/acceptance tracks"
		);
	}
}
function capabilitiesAudit(ctx, capabilities) {
	for (const {
		id,
		implementation: impl,
		acceptance,
	} of capabilities.values()) {
		pendingAcceptance(ctx, acceptance, id);
		if (!(impl && STATUSES.has(impl.status))) {
			ctx.fail(`${id}: invalid implementation status`);
			continue;
		}
		const refs = Object.fromEntries(
			["paths", "contracts", "tests", "tools"].map((key) => [
				key,
				ctx.array(impl[key], `${id}.${key}`),
			])
		);
		implementationShape(ctx, id, impl, refs);
		capabilityReferences(ctx, id, refs);
	}
	for (const name of ctx.tools.keys()) {
		if (!ctx.referencedTools.has(name)) {
			ctx.fail(`registered tool missing capability mapping: ${name}`);
		}
	}
}
function actionDisposition(ctx, action, baseline, refs, gaps) {
	const { id, disposition } = action;
	switch (disposition) {
		case "mapped":
			if (!refs.capabilities.length) {
				ctx.fail(`${id}: mapped action has no capability`);
			}
			break;
		case "excluded":
			if (!refs.exclusions.length || refs.capabilities.length) {
				ctx.fail(
					`${id}: exclusion requires explicit checklist reference and no claimed coverage`
				);
			}
			break;
		case "gap":
			gaps.push({ id, note: action.note, source: action.source });
			if (refs.exclusions.length) {
				ctx.fail(`${id}: included gap cannot be relabelled an exclusion`);
			}
			break;
		case "context":
			if (
				baseline?.label ||
				!["Notes", "Rules and effects"].includes(baseline?.block) ||
				refs.capabilities.length ||
				refs.exclusions.length
			) {
				ctx.fail(
					`${id}: financial/action bullet cannot be dismissed as context`
				);
			}
			break;
		default:
			ctx.fail(`${id}: invalid disposition`);
	}
}
function actionReferences(ctx, action, capabilities, exclusions) {
	const { id } = action;
	const refs = {
		capabilities: ctx.array(action.capabilityIds, `${id}.capabilityIds`),
		exclusions: ctx.array(action.exclusionIds, `${id}.exclusionIds`),
	};
	for (const ref of refs.capabilities) {
		if (!capabilities.has(ref)) {
			ctx.fail(`${id}: unknown capability reference ${ref}`);
		} else if (
			action.disposition === "mapped" &&
			capabilities.get(ref).implementation?.status !== "local_evidence"
		) {
			ctx.fail(
				`${id}: mapped action references capability without local evidence ${ref}`
			);
		}
	}
	if (
		action.disposition === "mapped" &&
		refs.capabilities.length &&
		!refs.capabilities.some((capabilityId) =>
			DATA_CAPABILITY.test(capabilityId)
		)
	) {
		ctx.fail(
			`${id}: release/listing preparation cannot substitute for an included data capability`
		);
	}
	for (const ref of refs.exclusions) {
		if (!exclusions.has(ref)) {
			ctx.fail(`${id}: unknown/unapproved exclusion ${ref}`);
		}
	}
	return refs;
}
function actionsAudit(ctx, actions, expected, capabilities, exclusions) {
	const gaps = [];
	const expectedById = new Map(expected.map((entry) => [entry.id, entry]));
	for (const action of actions.values()) {
		const { id } = action;
		const baseline = expectedById.get(id);
		if (
			baseline &&
			(action.page !== baseline.page ||
				action.label !== baseline.label ||
				action.block !== baseline.block)
		) {
			ctx.fail(`${id}: incorrect page/R/W label/block`);
		}
		const refs = actionReferences(ctx, action, capabilities, exclusions);
		if (!present(action.note)) {
			ctx.fail(`${id}: audit rationale required`);
		}
		actionDisposition(ctx, action, baseline, refs, gaps);
	}
	if (
		gaps.length &&
		capabilities.get("P10.02")?.implementation?.status !== "blocked"
	) {
		ctx.fail("P10.02: unresolved included gaps must block the coverage score");
	}
	return gaps;
}
/** Source overrides support in-memory negative tests without editing this checkout. */
export function validateCoverage({
	root,
	manifest,
	checklistText,
	inventoryText,
}) {
	const ctx = context(root);
	const checklist = checklistText ?? ctx.read(CHECKLIST);
	const inventory = inventoryText ?? ctx.read(INVENTORY);
	const expected = checklistCapabilities(checklist);
	const expectedActions = inventoryActions(inventory);
	const expectedExclusions = checklistExclusions(checklist);
	if (expected.map(({ id }) => id).join(",") !== EXPECTED_IDS.join(",")) {
		ctx.fail(
			"Stable baseline must retain all 108 original capability IDs in order"
		);
	}
	if (expectedExclusions.length !== 8) {
		ctx.fail("Only the eight existing explicit exclusions are authorized");
	}
	if (manifest?.schemaVersion !== 1) {
		ctx.fail("unsupported schemaVersion (expected 1)");
	}
	if (
		!manifest ||
		Object.keys(manifest).sort().join(",") !==
			"capabilities,exclusions,schemaVersion,webActions"
	) {
		ctx.fail(
			"manifest requires only schemaVersion, capabilities, webActions, exclusions"
		);
	}
	const capabilities = ctx.unique(manifest?.capabilities, "capabilities");
	const actions = ctx.unique(manifest?.webActions, "webActions");
	const exclusions = ctx.unique(manifest?.exclusions, "exclusions");
	sourceInventory(ctx, capabilities, expected, "capabilities");
	sourceInventory(ctx, actions, expectedActions, "webActions");
	sourceInventory(ctx, exclusions, expectedExclusions, "exclusions");
	codeTracksAudit(ctx, capabilities, expected, checklist);
	capabilitiesAudit(ctx, capabilities);
	for (const exclusion of exclusions.values()) {
		if (exclusion.authority !== "existing_checklist_exclusion") {
			ctx.fail(
				`${exclusion.id}: only existing explicit checklist exclusions are allowed`
			);
		}
	}
	const gaps = actionsAudit(
		ctx,
		actions,
		expectedActions,
		capabilities,
		exclusions
	);
	const count = (disposition) =>
		[...actions.values()].filter((entry) => entry.disposition === disposition)
			.length;
	return {
		coreAccepted: false,
		counts: {
			actualHostAcceptances: 0,
			capabilities: capabilities.size,
			context: count("context"),
			excluded: count("excluded"),
			exclusions: exclusions.size,
			gaps: gaps.length,
			labelledReadWrite: expectedActions.filter((entry) => entry.label !== null)
				.length,
			mapped: count("mapped"),
			registeredTools: ctx.tools.size,
			webActions: actions.size,
		},
		coverageComplete: ctx.errors.length === 0 && gaps.length === 0,
		errors: ctx.errors,
		gaps,
	};
}
export function run(
	root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
) {
	try {
		const manifest = JSON.parse(readFileSync(resolve(root, MANIFEST), "utf8"));
		const result = validateCoverage({ manifest, root });
		console.info(JSON.stringify(result, null, 2));
		return result.coverageComplete ? 0 : 1;
	} catch {
		console.error(
			"MCP coverage audit failed: unreadable or malformed local artifacts (no acceptance recorded)."
		);
		return 1;
	}
}
if (
	process.argv[1] &&
	resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
	process.exitCode = run(
		process.argv[2] ? resolve(process.argv[2]) : undefined
	);
}
