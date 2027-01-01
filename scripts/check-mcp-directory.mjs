import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DIRECTORY_DRAFT = "docs/mcp/directory/draft.json";
const MCP = "packages/backend/convex/mcp";
const TOOL_REGISTRATION =
	/\bserver\.registerTool\(\s*["'](spendly_[a-z_]+)["']/gu;
const SOURCES = [
	"https://developers.openai.com/plugins/deploy/submission",
	"https://developers.openai.com/plugins/deploy/app-review",
	"https://claude.com/docs/connectors/building/submission",
	"https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy",
];
const GATES = [
	"productionIdentityAndIngress",
	"actualChatGPT",
	"actualClaude",
	"currencyPresentation",
	"highImpactPolicy",
	"operationalOwnersAndMonitoring",
	"privacyLegalAndSupportApproval",
	"publisherAndBrandApproval",
];
const PUBLIC_FIELDS = [
	"resourceUrl",
	"webOrigin",
	"websiteUrl",
	"documentationUrl",
	"privacyPolicyUrl",
	"termsUrl",
	"supportUrl",
	"supportContact",
	"publisherIdentity",
	"releaseReference",
	"reviewVideoUrl",
];
const SVG_UNSAFE =
	/<(?:[\w-]+:)?(?:script|foreignObject|image|use)\b|\bon[a-z]+\s*=|\b(?:href|src)\s*=|url\s*\(|@import|<!DOCTYPE|<!ENTITY/iu;
const SVG_TAG = /^\s*<svg\b[^>]*>/u;
const SVG_WIDTH = /\swidth="(\d+)"/u;
const SVG_HEIGHT = /\sheight="(\d+)"/u;
const present = (value, max = 2000) =>
	typeof value === "string" && value.trim().length > 0 && value.length <= max;
export function registeredTools(root) {
	const result = new Set();
	for (const name of readdirSync(resolve(root, MCP))) {
		if (!name.endsWith(".ts") || name.endsWith(".test.ts")) {
			continue;
		}
		const source = readFileSync(resolve(root, MCP, name), "utf8");
		for (const match of source.matchAll(TOOL_REGISTRATION)) {
			if (result.has(match[1])) {
				throw new Error(`Duplicate tool registration: ${match[1]}`);
			}
			result.add(match[1]);
		}
	}
	return result;
}
function validation(root) {
	const errors = [];
	const fail = (message) => errors.push(message);
	const keys = (value, expected, label) => {
		if (
			!value ||
			typeof value !== "object" ||
			Array.isArray(value) ||
			Object.keys(value).sort().join(",") !== [...expected].sort().join(",")
		) {
			fail(
				`${label}: unexpected fields or shape; no credentials/attestations belong in this draft`
			);
			return false;
		}
		return true;
	};
	const file = (path, extension, label) => {
		if (
			!present(path) ||
			isAbsolute(path) ||
			path.includes("\\") ||
			path.split("/").includes("..") ||
			!path.endsWith(extension)
		) {
			fail(`${label}: invalid local artifact path`);
			return null;
		}
		try {
			const full = realpathSync(resolve(root, path));
			const within = relative(realpathSync(root), full);
			if (
				within.startsWith("..") ||
				isAbsolute(within) ||
				!statSync(full).isFile()
			) {
				fail(`${label}: artifact outside checkout`);
				return null;
			}
			return full;
		} catch {
			fail(`${label}: missing local artifact`);
			return null;
		}
	};
	return { errors, fail, file, keys };
}
function listingAudit(ctx, listing) {
	if (
		!ctx.keys(
			listing,
			[
				"name",
				"oneLiner",
				"description",
				"categories",
				"iconPath",
				"brandApproval",
			],
			"listing"
		)
	) {
		return;
	}
	for (const [key, max] of [
		["name", 100],
		["oneLiner", 200],
		["description", 2000],
	]) {
		if (!present(listing[key], max)) {
			ctx.fail(`listing.${key}: missing or oversized copy`);
		}
	}
	if (
		!Array.isArray(listing.categories) ||
		listing.categories.length < 1 ||
		listing.categories.length > 5 ||
		!listing.categories.every((item) => present(item, 100))
	) {
		ctx.fail("listing.categories: choose 1–5 draft category suggestions");
	}
	if (listing.brandApproval !== "pending") {
		ctx.fail("Brand ownership/approval cannot be inferred from a local asset");
	}
	const icon = ctx.file(listing.iconPath, ".svg", "iconPath");
	if (!icon) {
		return;
	}
	const { size } = statSync(icon);
	if (size > 5 * 1024 * 1024) {
		ctx.fail("Icon exceeds the current 5-MiB preparation limit");
		return;
	}
	const svg = readFileSync(icon, "utf8");
	const [rootTag = ""] = SVG_TAG.exec(svg) ?? [];
	const width = Number(SVG_WIDTH.exec(rootTag)?.[1]);
	const height = Number(SVG_HEIGHT.exec(rootTag)?.[1]);
	if (
		!Number.isSafeInteger(width) ||
		width !== height ||
		width < 48 ||
		SVG_UNSAFE.test(svg)
	) {
		ctx.fail(
			"Icon must be a square ≥48 SVG without scripts, event handlers or external references"
		);
	}
}
function accessAndGates(ctx, draft) {
	if (ctx.keys(draft.deployment, PUBLIC_FIELDS, "deployment")) {
		for (const key of PUBLIC_FIELDS) {
			if (draft.deployment[key] !== null) {
				ctx.fail(
					`deployment.${key}: approval/verification pending; do not invent public values or review evidence`
				);
			}
		}
	}
	if (
		ctx.keys(
			draft.reviewAccess,
			["status", "containsCredentials"],
			"reviewAccess"
		) &&
		(draft.reviewAccess.status !== "pending_private_provisioning" ||
			draft.reviewAccess.containsCredentials !== false)
	) {
		ctx.fail(
			"Reviewer access must remain privately unprovisioned; no secrets in artifacts"
		);
	}
	if (ctx.keys(draft.gates, GATES, "gates")) {
		for (const gate of GATES) {
			if (draft.gates[gate] !== "pending") {
				ctx.fail(
					`${gate}: local preparation cannot close an actual acceptance gate`
				);
			}
		}
	}
	hostsAudit(ctx, draft.hosts);
}
function hostsAudit(ctx, hosts) {
	if (!ctx.keys(hosts, ["chatgpt", "claude"], "hosts")) {
		return;
	}
	for (const name of ["chatgpt", "claude"]) {
		const host = hosts[name];
		if (
			!ctx.keys(
				host,
				["state", "approvalEvidence", "publicationEvidence", "publishedUrl"],
				name
			)
		) {
			continue;
		}
		if (
			host.state !== "not_submitted" ||
			host.publishedUrl !== null ||
			!Array.isArray(host.approvalEvidence) ||
			host.approvalEvidence.length ||
			!Array.isArray(host.publicationEvidence) ||
			host.publicationEvidence.length
		) {
			ctx.fail(
				`${name}: no actual submission, approval or publication evidence exists in local preparation`
			);
		}
	}
}
function caseAudit(ctx, item, group, tools, seen) {
	if (
		!ctx.keys(
			item,
			["id", "prompt", "tools", "expected", "status"],
			`reviewCases.${group}`
		)
	) {
		return;
	}
	if (!present(item.id, 20) || seen.has(item.id)) {
		ctx.fail("Review scenario IDs must be unique and bounded");
	}
	seen.add(item.id);
	if (!(present(item.prompt) && present(item.expected))) {
		ctx.fail("Review scenario needs bounded prompt and expected behavior");
	}
	if (item.status !== "not_run_on_hosts") {
		ctx.fail("Review scenarios are not actual-host test evidence");
	}
	if (
		!(
			Array.isArray(item.tools) && item.tools.every((tool) => tools.has(tool))
		) ||
		(group === "positive" && !item.tools.length)
	) {
		ctx.fail("Review scenario references missing or unknown registered tools");
	}
}
function casesAudit(ctx, cases, tools) {
	if (!ctx.keys(cases, ["positive", "negative"], "reviewCases")) {
		return;
	}
	const seen = new Set();
	for (const [group, count] of [
		["positive", 5],
		["negative", 3],
	]) {
		const values = cases[group];
		if (!Array.isArray(values) || values.length !== count) {
			ctx.fail(
				`reviewCases.${group}: exactly ${count} scenarios required by the current preparation plan`
			);
			continue;
		}
		for (const item of values) {
			caseAudit(ctx, item, group, tools, seen);
		}
	}
}
export function validateDirectoryDraft({ root, draft }) {
	const ctx = validation(root);
	if (
		!ctx.keys(
			draft,
			[
				"schemaVersion",
				"state",
				"publicationAuthorized",
				"sources",
				"listing",
				"deployment",
				"reviewAccess",
				"gates",
				"hosts",
				"reviewCases",
			],
			"draft"
		)
	) {
		return {
			blockers: ["Unreviewed draft"],
			errors: ctx.errors,
			submissionReady: false,
		};
	}
	if (
		draft.schemaVersion !== 1 ||
		draft.state !== "local_draft" ||
		draft.publicationAuthorized !== false
	) {
		ctx.fail(
			"Only unauthorised local preparation is supported; no publication action or attestation"
		);
	}
	if (
		!Array.isArray(draft.sources) ||
		JSON.stringify(draft.sources) !== JSON.stringify(SOURCES)
	) {
		ctx.fail(
			"Official source references must be explicit; re-review changed directory requirements"
		);
	}
	listingAudit(ctx, draft.listing);
	accessAndGates(ctx, draft);
	casesAudit(ctx, draft.reviewCases, registeredTools(root));
	return {
		blockers: [
			"Separate submission/publication authorization",
			...GATES,
			...PUBLIC_FIELDS,
			"Private reviewer provisioning and real host runs",
			"Vendor package/portal validation and real review media",
		],
		errors: ctx.errors,
		submissionReady: false,
	};
}
export function runDirectoryCheck({
	root = resolve(dirname(fileURLToPath(import.meta.url)), ".."),
	requireReady = false,
} = {}) {
	try {
		const draft = JSON.parse(
			readFileSync(resolve(root, DIRECTORY_DRAFT), "utf8")
		);
		const result = validateDirectoryDraft({ draft, root });
		console.info(
			JSON.stringify(
				{ localDraftValid: result.errors.length === 0, ...result },
				null,
				2
			)
		);
		return result.errors.length || requireReady ? 1 : 0;
	} catch {
		console.error(
			"Directory draft check failed: missing or malformed local artifacts; no submission or approval recorded."
		);
		return 1;
	}
}
if (
	process.argv[1] &&
	resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
	const args = process.argv.slice(2);
	if (args.length > 1 || (args.length === 1 && args[0] !== "--require-ready")) {
		console.error(
			"Usage: node scripts/check-mcp-directory.mjs [--require-ready] (no network or publication)"
		);
		process.exitCode = 1;
	} else {
		process.exitCode = runDirectoryCheck({
			requireReady: args[0] === "--require-ready",
		});
	}
}
