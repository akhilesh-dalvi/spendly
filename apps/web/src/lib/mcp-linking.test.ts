import { getFunctionName } from "convex/server";
import { describe, expect, it } from "vitest";
import {
	approveAuthorization,
	denyAuthorization,
	getAuthorizationRequest,
	listConnections,
	revokeConnection,
} from "./mcp-api";
import {
	type AuthorizationDisplay,
	approvalArgs,
	authorizationRedirect,
	callbackHostname,
	connectionStatus,
	HIGH_IMPACT_SCOPE,
	isIanaTimezone,
	parseAuthorizationDisplay,
	parseAuthorizationRequest,
	parseConnections,
	READ_SCOPE,
	safeMcpError,
	serializeMcpConfig,
	WRITE_SCOPE,
} from "./mcp-linking";

const request = "a".repeat(43);
const initial = JSON.stringify({
	client_id: "b".repeat(43),
	code_challenge: "c".repeat(43),
	code_challenge_method: "S256",
	redirect_uri: "https://client.example/oauth/callback?app=spendly",
	resource: "https://mcp.example/mcp",
	response_type: "code",
	scope: `${READ_SCOPE} ${WRITE_SCOPE}`,
	state: "public-state",
});
const display: AuthorizationDisplay = {
	clientName: "AI platform",
	expiresAt: 2000,
	redirectUri: "https://client.example/oauth/callback?app=spendly",
	request,
	requestedScopes: [READ_SCOPE, WRITE_SCOPE],
	resource: "https://mcp.example/mcp",
};

it("uses the agreed public Convex contract names without generated API edits", () => {
	expect(
		[
			getAuthorizationRequest,
			approveAuthorization,
			denyAuthorization,
			listConnections,
			revokeConnection,
		].map(getFunctionName)
	).toEqual([
		"mcp/oauth:getAuthorizationRequest",
		"mcp/oauth:approveAuthorization",
		"mcp/oauth:denyAuthorization",
		"mcp/connections:list",
		"mcp/connections:revoke",
	]);
});

describe("authorization query validation", () => {
	it("accepts only one opaque request handle", () => {
		expect(parseAuthorizationRequest(request)).toBe(request);
		for (const value of [
			undefined,
			"",
			[request],
			[request, request],
			`${request}&redirect=https://evil.example`,
			"token",
			"a".repeat(44),
			` ${request}`,
		]) {
			expect(parseAuthorizationRequest(value)).toBeNull();
		}
	});
	it("accepts bounded public JSON only for inspection, not consent", () => {
		expect(parseAuthorizationRequest(initial)).toBe(initial);
		expect(approvalArgs(initial, display.requestedScopes)).toBeNull();
		const params = JSON.parse(initial);
		for (const override of [
			{ userId: "caller-user" },
			{ subject: "caller-subject" },
			{ request },
			{ redirectUrl: "https://evil.example" },
			{ access_token: "session-token" },
			{ response_type: "token" },
			{ redirect_uri: "javascript:evil" },
			{ redirect_uri: "https://user:secret@client.example/callback" },
			{ resource: "https://localhost/mcp" },
			{ resource: "https://127.0.0.1/mcp" },
			{ resource: "https://mcp.example/not-mcp" },
			{ resource: "https://mcp.example/mcp?token=secret" },
			{ scope: "spendly:write" },
			{ scope: "spendly:read spendly:read" },
			{ code_challenge: "short" },
			{ code_challenge_method: "plain" },
			{ state: "x".repeat(1025) },
			{ state: "\u202eevil" },
		]) {
			expect(
				parseAuthorizationRequest(JSON.stringify({ ...params, ...override }))
			).toBeNull();
		}
		for (const value of [
			`{"state":"duplicate",${initial.slice(1)}`,
			`${initial} `,
			"null",
			"[]",
			"{}",
			"x".repeat(8193),
			[initial, initial],
		]) {
			expect(parseAuthorizationRequest(value)).toBeNull();
		}
	});
	it("validates display data and strips unrelated fields", () => {
		expect(
			parseAuthorizationDisplay(
				{ ...display, privateFinancialPayload: "secret" },
				1000
			)
		).toEqual(display);
		expect(callbackHostname(display)).toBe("client.example");
	});
	it("rejects expired, malformed, unknown, duplicate, and write-only scopes", () => {
		for (const value of [
			null,
			{},
			{ ...display, request: initial },
			{ ...display, request: undefined },
			{ ...display, resource: "https://evil.example/help" },
			{ ...display, resource: "https://localhost/mcp" },
			{ ...display, redirectUri: "https://client.example/../callback" },
			{ ...display, expiresAt: 1000 },
			{ ...display, clientName: "\u202eevil" },
			{ ...display, redirectUri: "javascript:alert(1)" },
			{ ...display, requestedScopes: [WRITE_SCOPE] },
			{ ...display, requestedScopes: [READ_SCOPE, READ_SCOPE] },
			{ ...display, requestedScopes: [READ_SCOPE, "spendly:delete"] },
		]) {
			expect(parseAuthorizationDisplay(value, 1000)).toBeNull();
		}
	});
});

describe("registered backend redirects", () => {
	it("accepts code and denial redirects from an object response only", () => {
		for (const query of [
			"code=opaque-code&state=opaque-state",
			"error=access_denied&state=opaque-state",
			"state=opaque-state&iss=https%3A%2F%2Fmcp.example&code=opaque-code",
			"state=opaque-state&iss=https%3A%2F%2Fmcp.example&error=access_denied",
		]) {
			const redirectUrl = `${display.redirectUri}&${query}`;
			expect(authorizationRedirect({ redirectUrl }, display.redirectUri)).toBe(
				redirectUrl
			);
		}
	});
	it("rejects arbitrary destinations, unsafe schemes, credentials, fragments, and injected parameters", () => {
		for (const redirectUrl of [
			"javascript:alert(1)",
			"data:text/html,secret",
			"//client.example/oauth/callback",
			"http://client.example/oauth/callback",
			"https://evil.example/oauth/callback?app=spendly",
			"https://client.example/other?app=spendly",
			"https://user:secret@client.example/oauth/callback?app=spendly",
			`${display.redirectUri}#token=secret`,
			`${display.redirectUri}&access_token=secret`,
			"https://client.example/oauth/callback?app=changed",
		]) {
			expect(
				authorizationRedirect({ redirectUrl }, display.redirectUri)
			).toBeNull();
		}
		for (const result of [
			display.redirectUri,
			null,
			{},
			{ redirectUrl: 5 },
			{ redirectUrl: display.redirectUri, token: "secret" },
		]) {
			expect(authorizationRedirect(result, display.redirectUri)).toBeNull();
		}
	});
	it("preserves repeated registered query values exactly", () => {
		const registered = "https://client.example/callback?app=one&app=two";
		expect(
			authorizationRedirect(
				{ redirectUrl: `${registered}&code=abc` },
				registered
			)
		).not.toBeNull();
		expect(
			authorizationRedirect(
				{ redirectUrl: "https://client.example/callback?app=one&code=abc" },
				registered
			)
		).toBeNull();
	});
});

describe("grouped high-impact consent validation", () => {
	const scopes = [READ_SCOPE, WRITE_SCOPE, HIGH_IMPACT_SCOPE];
	it("accepts explicit grouped requests/displays but rejects missing dependencies and duplicate scopes", () => {
		const grouped = JSON.stringify({
			...JSON.parse(initial),
			scope: scopes.join(" "),
		});
		expect(parseAuthorizationRequest(grouped)).toBe(grouped);
		expect(
			parseAuthorizationDisplay({ ...display, requestedScopes: scopes }, 1000)
				?.requestedScopes
		).toEqual(scopes);
		for (const invalid of [
			[HIGH_IMPACT_SCOPE],
			[READ_SCOPE, HIGH_IMPACT_SCOPE],
			[WRITE_SCOPE, HIGH_IMPACT_SCOPE],
			[...scopes, HIGH_IMPACT_SCOPE],
		]) {
			expect(
				parseAuthorizationRequest(
					JSON.stringify({ ...JSON.parse(initial), scope: invalid.join(" ") })
				)
			).toBeNull();
			expect(
				parseAuthorizationDisplay(
					{ ...display, requestedScopes: invalid },
					1000
				)
			).toBeNull();
			expect(
				parseConnections([
					{
						clientName: "Client",
						createdAt: 1000,
						expiresAt: 2000,
						id: "c",
						scopes: invalid,
					},
				])
			).toBeNull();
		}
	});
	it("never derives high-impact consent from ordinary write permission or an unrequested group", () => {
		expect(approvalArgs(request, scopes, { allowWrite: true })).toEqual({
			allowWrite: true,
			request,
		});
		expect(
			approvalArgs(request, [READ_SCOPE, WRITE_SCOPE], {
				allowHighImpact: true,
				allowWrite: true,
			})?.allowHighImpact
		).toBe(false);
		expect(
			approvalArgs(request, scopes, {
				allowHighImpact: true,
				allowWrite: false,
			})?.allowHighImpact
		).toBe(false);
		expect(
			approvalArgs(request, scopes, { allowHighImpact: true, allowWrite: true })
		).toEqual({ allowHighImpact: true, allowWrite: true, request });
	});
});

describe("explicit consent serialization", () => {
	it("defaults to reads and never infers or submits a timezone", () => {
		expect(approvalArgs(request, display.requestedScopes)).toEqual({
			allowWrite: false,
			request,
		});
		expect(
			JSON.stringify(
				approvalArgs(request, display.requestedScopes, {
					timezone: "Asia/Kolkata",
				})
			)
		).toBe(JSON.stringify({ allowWrite: false, request }));
	});
	it("requires both the requested scope and explicit write selection", () => {
		expect(
			approvalArgs(request, [READ_SCOPE], { allowWrite: true })?.allowWrite
		).toBe(false);
		expect(
			approvalArgs(request, display.requestedScopes, { allowWrite: true })
				?.allowWrite
		).toBe(true);
	});
	it("saves a timezone only with explicit intent and successful validation", () => {
		expect(
			approvalArgs(request, display.requestedScopes, {
				saveTimezone: true,
				timezone: " Asia/Kolkata ",
			})
		).toEqual({ allowWrite: false, request, timezone: "Asia/Kolkata" });
		for (const timezone of [
			undefined,
			"",
			"Mars/Olympus",
			"+05:30",
			"Asia/Kolkata\n",
			"EST",
			"a".repeat(101),
		]) {
			expect(isIanaTimezone(timezone ?? "")).toBe(false);
		}
		expect(
			approvalArgs(request, [READ_SCOPE], {
				saveTimezone: true,
				timezone: "Mars/Olympus",
			})
		).toBeNull();
		expect(approvalArgs("invalid", [READ_SCOPE])).toBeNull();
		expect(isIanaTimezone("UTC")).toBe(true);
	});
});

describe("connections and safe errors", () => {
	const connection = {
		clientName: "Platform",
		createdAt: 1000,
		expiresAt: 3000,
		id: "grant",
		scopes: [READ_SCOPE],
	};
	it("validates grants and removes unrelated payload", () => {
		expect(parseConnections([{ ...connection, token: "private" }])).toEqual([
			connection,
		]);
		expect(parseConnections([])).toEqual([]);
		for (const value of [
			null,
			{},
			[connection, connection],
			[{ ...connection, scopes: [WRITE_SCOPE] }],
			[{ ...connection, expiresAt: 500 }],
			[{ ...connection, clientName: "\u0000" }],
		]) {
			expect(parseConnections(value)).toBeNull();
		}
	});
	it("labels revoked and expired grants without claiming host connectivity", () => {
		expect(connectionStatus(connection, 2000)).toBe("Active");
		expect(connectionStatus(connection, 3000)).toBe("Expired");
		expect(connectionStatus({ ...connection, revokedAt: 0 }, 2000)).toBe(
			"Revoked"
		);
	});
	it("never echoes errors or private payloads", () => {
		const secret =
			"private-token bank-balance person@example.com https://client.example?code=secret";
		for (const failure of [
			"request",
			"setup",
			"decision",
			"connections",
			"revoke",
		] as const) {
			expect(safeMcpError(failure, new Error(secret))).toBe(
				safeMcpError(failure)
			);
			expect(safeMcpError(failure, { data: secret })).not.toContain(secret);
		}
	});
});

it("serializes an operator-supplied HTTPS endpoint, without credentials or inferred deployment", () => {
	expect(
		JSON.parse(serializeMcpConfig("https://mcp.example/mcp") ?? "{}")
	).toEqual({ mcpServers: { spendly: { url: "https://mcp.example/mcp" } } });
	for (const endpoint of [
		"",
		"/mcp",
		"http://mcp.example/mcp",
		"javascript:alert(1)",
		"https://user:secret@mcp.example/mcp",
		"https://mcp.example/mcp?token=secret",
		"https://mcp.example/mcp#secret",
		"https://mcp.example/help",
	]) {
		expect(serializeMcpConfig(endpoint)).toBeNull();
	}
});
