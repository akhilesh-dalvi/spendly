import { afterEach, describe, expect, it, vi } from "vitest";

const clerkDomain = "https://clerk.example.com";
const expectedWebProvider = { applicationID: "convex", domain: clerkDomain };
const expectedMcpWebProvider = {
	algorithm: "RS256",
	applicationID: "convex",
	issuer: clerkDomain,
	jwks: `${clerkDomain}/.well-known/jwks.json`,
	type: "customJwt",
};
const originalProcess = process;

const setEnvironment = (
	cliClientId: string | undefined,
	options: {
		issuer?: string;
		cliReadError?: Error;
		mcpResource?: string;
		mcpWeb?: string;
		mcpReadError?: Error;
	} = {}
): void => {
	const env = new Proxy(
		{
			...originalProcess.env,
			CLERK_CLI_OAUTH_CLIENT_ID: cliClientId,
			CLERK_JWT_ISSUER_DOMAIN: options.issuer ?? clerkDomain,
			SPENDLY_MCP_RESOURCE_URL: options.mcpResource,
			SPENDLY_WEB_URL: options.mcpWeb,
		},
		{
			get(target, property, receiver) {
				if (property === "CLERK_CLI_OAUTH_CLIENT_ID" && options.cliReadError) {
					throw options.cliReadError;
				}
				if (property === "SPENDLY_MCP_RESOURCE_URL" && options.mcpReadError) {
					throw options.mcpReadError;
				}
				return Reflect.get(target, property, receiver);
			},
		}
	);
	vi.stubGlobal("process", { ...originalProcess, env });
	vi.resetModules();
};

afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetModules();
});

describe("Clerk authentication configuration", () => {
	it("keeps Web authentication when CLI OAuth is unset", async () => {
		setEnvironment(undefined);
		const { default: config } = await import("./auth.config");
		expect(config.providers).toEqual([expectedWebProvider]);
	});

	it("handles Convex's missing optional environment-variable error", async () => {
		setEnvironment(undefined, {
			cliReadError: new Error(
				"Environment variable CLERK_CLI_OAUTH_CLIENT_ID is used in auth config file but its value was not set.\nGo set it in the dashboard or using `npx convex env set`"
			),
		});
		const { default: config } = await import("./auth.config");
		expect(config.providers).toEqual([expectedWebProvider]);
	});

	it("preserves OIDC if Convex reports missing optional MCP configuration", async () => {
		setEnvironment(undefined, {
			mcpReadError: new Error(
				"Environment variable SPENDLY_MCP_RESOURCE_URL is used in auth config file but its value was not set."
			),
		});
		const { default: config } = await import("./auth.config");
		expect(config.providers).toEqual([expectedWebProvider]);
	});
	it.each([
		["https://backend.convex.site/mcp", undefined],
		["https://backend.convex.site/not-mcp", "https://spendly.example.com"],
	])(
		"preserves OIDC for partial or invalid MCP configuration",
		async (mcpResource, mcpWeb) => {
			setEnvironment(undefined, { mcpResource, mcpWeb });
			const { default: config } = await import("./auth.config");
			expect(config.providers).toEqual([expectedWebProvider]);
		}
	);
	it("uses the verified azp-preserving provider only with valid MCP configuration", async () => {
		setEnvironment(undefined, {
			mcpResource: "https://backend.convex.site/mcp",
			mcpWeb: "https://spendly.example.com",
		});
		const { default: config } = await import("./auth.config");
		expect(config.providers).toEqual([expectedMcpWebProvider]);
	});
	it("keeps CLI OAuth disabled for an empty client ID", async () => {
		setEnvironment("");
		const { default: config } = await import("./auth.config");
		expect(config.providers).toHaveLength(1);
	});

	it("requires the exact configured audience and issuer for CLI tokens", async () => {
		setEnvironment("approved-public-client-id");
		const { default: config } = await import("./auth.config");
		expect(config.providers).toEqual([
			expectedWebProvider,
			{
				algorithm: "RS256",
				applicationID: "approved-public-client-id",
				issuer: clerkDomain,
				jwks: `${clerkDomain}/.well-known/jwks.json`,
				type: "customJwt",
			},
		]);
	});

	it("still rejects a missing required Web issuer", async () => {
		setEnvironment(undefined, { issuer: "" });
		await expect(import("./auth.config")).rejects.toThrow(
			"CLERK_JWT_ISSUER_DOMAIN is required"
		);
	});

	it("does not hide other environment read failures", async () => {
		const cliReadError = new Error("Environment service unavailable");
		setEnvironment(undefined, { cliReadError });
		await expect(import("./auth.config")).rejects.toThrow(cliReadError);
	});
});
