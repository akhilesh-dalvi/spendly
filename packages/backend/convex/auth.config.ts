import type { AuthConfig } from "convex/server";

const clerkDomain = process.env.CLERK_JWT_ISSUER_DOMAIN;

const readCliOAuthClientId = (): string | undefined => {
	try {
		return process.env.CLERK_CLI_OAUTH_CLIENT_ID;
	} catch (error) {
		// Convex throws on missing env reads; CLI OAuth is optional for web-only deployments.
		if (
			error instanceof Error &&
			error.message.includes(
				"Environment variable CLERK_CLI_OAUTH_CLIENT_ID is used in auth config file but its value was not set"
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

const cliOAuthClientId = readCliOAuthClientId();

const webProvider = {
	algorithm: "RS256" as const,
	applicationID: "convex",
	issuer: clerkDomain,
	jwks: `${clerkDomain}/.well-known/jwks.json`,
	// OIDC consumes azp without exposing it in UserIdentity. Explicit JWT
	// verification preserves that signed claim for MCP's browser-origin check,
	// while retaining the same Clerk issuer, signing keys and web audience.
	type: "customJwt" as const,
};

export default {
	providers: [
		webProvider,
		...(cliOAuthClientId
			? [
					{
						algorithm: "RS256" as const,
						applicationID: cliOAuthClientId,
						issuer: clerkDomain,
						jwks: `${clerkDomain}/.well-known/jwks.json`,
						type: "customJwt" as const,
					},
				]
			: []),
	],
} satisfies AuthConfig;
