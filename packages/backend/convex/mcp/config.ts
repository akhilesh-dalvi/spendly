export const READ_SCOPE = "spendly:read";
export const WRITE_SCOPE = "spendly:write";
export const HIGH_IMPACT_SCOPE = "spendly:high-impact";
export const MCP_SCOPES = [READ_SCOPE, WRITE_SCOPE, HIGH_IMPACT_SCOPE] as const;
export type McpScope = (typeof MCP_SCOPES)[number];
export interface McpConfig {
	issuer: string;
	resource: string;
	webOrigin: string;
}

const HTTPS_PREFIX = /^https:\/\//;
const LOCAL_HOST =
	/^(localhost|.*\.localhost|.*\.local|.*\.internal|127\..*|0\.0\.0\.0|\[.*\]|\d+\.\d+\.\d+\.\d+)$/i;

export function trustedHttpsUrl(value: string): URL | null {
	if (value.length > 2048 || !HTTPS_PREFIX.test(value)) {
		return null;
	}
	try {
		const url = new URL(value);
		if (
			url.protocol !== "https:" ||
			url.username ||
			url.password ||
			url.hash ||
			LOCAL_HOST.test(url.hostname) ||
			!url.hostname.includes(".")
		) {
			return null;
		}
		return url;
	} catch {
		return null;
	}
}

/** Missing or malformed deployment configuration never enables the authority. */
export function loadMcpConfig(
	env: Record<string, string | undefined> = process.env
): McpConfig | null {
	const resourceValue = env.SPENDLY_MCP_RESOURCE_URL;
	const webValue = env.SPENDLY_WEB_URL;
	if (!(resourceValue && webValue)) {
		return null;
	}
	const resource = trustedHttpsUrl(resourceValue);
	const web = trustedHttpsUrl(webValue);
	if (
		!(resource && web) ||
		resource.pathname !== "/mcp" ||
		resource.search ||
		resource.href !== resourceValue ||
		web.pathname !== "/" ||
		web.search ||
		(webValue !== web.origin && webValue !== `${web.origin}/`)
	) {
		return null;
	}
	return {
		issuer: resource.origin,
		resource: resource.href,
		webOrigin: web.origin,
	};
}

export function parseScopes(scope?: string): McpScope[] {
	if (scope === undefined || scope === "") {
		return [READ_SCOPE];
	}
	if (scope.length > 100) {
		throw new Error("invalid_scope");
	}
	const scopes = scope.split(" ");
	if (
		scopes.some((item) => !MCP_SCOPES.some((known) => known === item)) ||
		!scopes.includes(READ_SCOPE) ||
		(scopes.includes(HIGH_IMPACT_SCOPE) && !scopes.includes(WRITE_SCOPE)) ||
		new Set(scopes).size !== scopes.length
	) {
		throw new Error("invalid_scope");
	}
	return MCP_SCOPES.filter((item) => scopes.includes(item));
}

/** Stored credentials must obey the same grant dependencies as new requests. */
export function validScopeGrant(scopes: readonly string[]): boolean {
	if (scopes.length === 0) {
		return false;
	}
	try {
		return parseScopes(scopes.join(" ")).length === scopes.length;
	} catch {
		return false;
	}
}

/** Operator-only rollout switch; leave unset until the live Phase 0 gate passes. */
export function cycleReadsEnabled(
	env: Record<string, string | undefined> = process.env
): boolean {
	return env.SPENDLY_MCP_CYCLE_READS_ENABLED === "true";
}

/** Cycle writes never piggyback on enabling read-only discovery. */
export function cycleWritesEnabled(
	env: Record<string, string | undefined> = process.env
): boolean {
	return (
		cycleReadsEnabled(env) && env.SPENDLY_MCP_CYCLE_WRITES_ENABLED === "true"
	);
}

/** Financial records remain closed until their independent rollout is authorized. */
export function expenseReadsEnabled(
	env: Record<string, string | undefined> = process.env
): boolean {
	return (
		cycleReadsEnabled(env) && env.SPENDLY_MCP_EXPENSE_READS_ENABLED === "true"
	);
}

export function expenseWritesEnabled(
	env: Record<string, string | undefined> = process.env
): boolean {
	return (
		expenseReadsEnabled(env) &&
		env.SPENDLY_MCP_EXPENSE_WRITES_ENABLED === "true"
	);
}

/** Category metadata/plan discovery has a separate rollout from expense tools. */
export function categoryReadsEnabled(
	env: Record<string, string | undefined> = process.env
): boolean {
	return (
		expenseReadsEnabled(env) &&
		env.SPENDLY_MCP_CATEGORY_READS_ENABLED === "true"
	);
}

export function categoryWritesEnabled(
	env: Record<string, string | undefined> = process.env
): boolean {
	return (
		categoryReadsEnabled(env) &&
		env.SPENDLY_MCP_CATEGORY_WRITES_ENABLED === "true"
	);
}

export function accountReadsEnabled(
	env: Record<string, string | undefined> = process.env
): boolean {
	return (
		categoryReadsEnabled(env) &&
		env.SPENDLY_MCP_ACCOUNT_READS_ENABLED === "true"
	);
}

export function accountWritesEnabled(
	env: Record<string, string | undefined> = process.env
): boolean {
	return (
		accountReadsEnabled(env) &&
		env.SPENDLY_MCP_ACCOUNT_WRITES_ENABLED === "true"
	);
}

export function tagReadsEnabled(
	env: Record<string, string | undefined> = process.env
): boolean {
	return (
		accountReadsEnabled(env) && env.SPENDLY_MCP_TAG_READS_ENABLED === "true"
	);
}
export function tagWritesEnabled(
	env: Record<string, string | undefined> = process.env
): boolean {
	return tagReadsEnabled(env) && env.SPENDLY_MCP_TAG_WRITES_ENABLED === "true";
}
export function expenseEditsEnabled(
	env: Record<string, string | undefined> = process.env
): boolean {
	return (
		tagWritesEnabled(env) &&
		expenseWritesEnabled(env) &&
		env.SPENDLY_MCP_EXPENSE_EDITS_ENABLED === "true"
	);
}
export function cycleCopyEnabled(
	env: Record<string, string | undefined> = process.env
): boolean {
	return (
		cycleWritesEnabled(env) &&
		categoryWritesEnabled(env) &&
		env.SPENDLY_MCP_CYCLE_COPY_ENABLED === "true"
	);
}
/** Grouped consequential access is independent of ordinary create/edit consent. */
export function highImpactEnabled(
	env: Record<string, string | undefined> = process.env
): boolean {
	return (
		env.SPENDLY_MCP_HIGH_IMPACT_ENABLED === "true" &&
		expenseEditsEnabled(env) &&
		cycleCopyEnabled(env) &&
		accountWritesEnabled(env)
	);
}
/** Reporting is read-only but remains separately gated for monetary exposure. */
export function reportsEnabled(
	env: Record<string, string | undefined> = process.env
): boolean {
	return tagReadsEnabled(env) && env.SPENDLY_MCP_REPORTS_ENABLED === "true";
}
export function preferencesWritesEnabled(
	env: Record<string, string | undefined> = process.env
): boolean {
	return (
		tagReadsEnabled(env) &&
		env.SPENDLY_MCP_PREFERENCES_WRITES_ENABLED === "true"
	);
}
export function requireMcpConfig(): McpConfig {
	const config = loadMcpConfig();
	if (!config) {
		throw new Error("MCP_NOT_CONFIGURED");
	}
	return config;
}
