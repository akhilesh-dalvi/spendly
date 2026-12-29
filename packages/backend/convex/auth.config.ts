import type { AuthConfig } from "convex/server";
import { loadMcpConfig } from "./mcp/config";

const clerkDomain = process.env.CLERK_JWT_ISSUER_DOMAIN;

type OptionalAuthSetting =
	"CLERK_CLI_OAUTH_CLIENT_ID" | "SPENDLY_MCP_RESOURCE_URL" | "SPENDLY_WEB_URL";

const readOptionalSetting = (key: OptionalAuthSetting): string | undefined => {
	try {
		return process.env[key];
	} catch (error) {
		// Convex's auth-config evaluator throws when an optional variable is absent.
		if (
			error instanceof Error &&
			error.message.includes(
				`Environment variable ${key} is used in auth config file but its value was not set`
			)
		) {
			return undefined;
		}
		throw error;
	}
};

if (!clerkDomain) {
	throw new Error("CLERK_JWT_ISSUER_DOMAIN is required");
}

const cliOAuthClientId = readOptionalSetting("CLERK_CLI_OAUTH_CLIENT_ID");
const mcpResource = readOptionalSetting("SPENDLY_MCP_RESOURCE_URL");
const mcpConfig =
	mcpResource &&
	loadMcpConfig({
		SPENDLY_MCP_RESOURCE_URL: mcpResource,
		SPENDLY_WEB_URL: readOptionalSetting("SPENDLY_WEB_URL"),
	});

const customClerkProvider = (applicationID: string) => ({
	algorithm: "RS256" as const,
	applicationID,
	issuer: clerkDomain,
	jwks: `${clerkDomain}/.well-known/jwks.json`,
	type: "customJwt" as const,
});
// Preserve existing Clerk OIDC on deployments with no valid MCP setup. MCP
// needs the verified azp claim that the default OIDC provider does not expose.
const webProvider = mcpConfig
	? customClerkProvider("convex")
	: { applicationID: "convex", domain: clerkDomain };

export default {
	providers: [
		webProvider,
		...(cliOAuthClientId ? [customClerkProvider(cliOAuthClientId)] : []),
	],
} satisfies AuthConfig;
