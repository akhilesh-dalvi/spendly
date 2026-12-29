import {
	type GenericActionCtx,
	type GenericDataModel,
	type HttpRouter,
	httpActionGeneric,
} from "convex/server";
import {
	loadMcpConfig,
	MCP_SCOPES,
	parseScopes,
	requireMcpConfig,
} from "./config";
import {
	MAX_PUBLIC_REQUEST_BYTES,
	mintRef,
	oauthRefs,
	parsePublicAuthorization,
	pkceChallenge,
	publicAuthorizationArgs,
	sha256,
} from "./oauth";

const MAX_BODY_BYTES = 8192;
const REQUEST_TIMEOUT_MS = 10_000;
class OutcomeUnknown extends Error {}
const ensureActive = (signal: AbortSignal): void => {
	if (signal.aborted) {
		throw new OutcomeUnknown();
	}
};
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const ERROR_CODES = new Set([
	"invalid_request",
	"invalid_client_metadata",
	"invalid_redirect_uri",
	"invalid_scope",
	"invalid_target",
	"invalid_grant",
	"unsupported_grant_type",
	"temporarily_unavailable",
]);
type Ctx = GenericActionCtx<GenericDataModel>;
const headers = {
	"Access-Control-Allow-Headers": "Content-Type",
	"Access-Control-Allow-Methods": "GET, POST, OPTIONS",
	"Access-Control-Allow-Origin": "*",
	"Cache-Control": "no-store",
	"Content-Type": "application/json",
	Pragma: "no-cache",
	"X-Content-Type-Options": "nosniff",
};
const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { headers, status });
const redirect = (location: string) =>
	new Response(null, {
		headers: {
			...headers,
			Location: location,
			"Referrer-Policy": "no-referrer",
		},
		status: 302,
	});
const fail = (code: string): never => {
	throw new Error(code);
};
function secret(value: string | undefined): string {
	if (!(value && SECRET.test(value))) {
		return fail("invalid_grant");
	}
	return value;
}

async function boundedBody(
	request: Request,
	signal: AbortSignal
): Promise<string> {
	ensureActive(signal);
	const reader = request.body?.getReader();
	if (!reader) {
		return fail("invalid_request");
	}
	let size = 0;
	const parts: Uint8Array[] = [];
	let rejectAbort: (error: OutcomeUnknown) => void = () => undefined;
	const aborted = new Promise<never>((_resolve, reject) => {
		rejectAbort = reject;
	});
	const cancel = () => {
		// Cancellation must not itself stall the deadline or expose reader errors.
		reader.cancel().catch(() => undefined);
	};
	const onAbort = () => {
		cancel();
		rejectAbort(new OutcomeUnknown());
	};
	signal.addEventListener("abort", onAbort, { once: true });
	try {
		while (true) {
			ensureActive(signal);
			// biome-ignore lint/performance/noAwaitInLoops: Read one chunk at a time so abort and body limits apply before the next read.
			const { done, value } = await Promise.race([reader.read(), aborted]);
			ensureActive(signal);
			if (done) {
				break;
			}
			size += value.byteLength;
			if (size > MAX_BODY_BYTES) {
				cancel();
				return fail("invalid_request");
			}
			parts.push(value);
		}
	} catch (error) {
		cancel();
		throw error;
	} finally {
		signal.removeEventListener("abort", onAbort);
		reader.releaseLock();
	}
	const bytes = new Uint8Array(size);
	let offset = 0;
	for (const part of parts) {
		bytes.set(part, offset);
		offset += part.byteLength;
	}
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		return fail("invalid_request");
	}
}
function parameters(
	params: URLSearchParams,
	allowed: string[]
): Partial<Record<string, string>> {
	const result: Partial<Record<string, string>> = {};
	const seen = new Set<string>();
	for (const [key, value] of params) {
		if (!allowed.includes(key) || seen.has(key)) {
			return fail("invalid_request");
		}
		seen.add(key);
		result[key] = value;
	}
	return result;
}
async function form(request: Request, allowed: string[], signal: AbortSignal) {
	if (
		request.headers.has("Authorization") ||
		request.headers.get("Content-Type")?.split(";")[0].trim() !==
			"application/x-www-form-urlencoded"
	) {
		return fail("invalid_request");
	}
	return parameters(
		new URLSearchParams(await boundedBody(request, signal)),
		allowed
	);
}
// Native application redirects are outside the supported HTTPS web-client policy.
function isWebApplication(value: unknown): boolean {
	return value === undefined || value === "web";
}

async function register(
	ctx: Ctx,
	request: Request,
	signal: AbortSignal
): Promise<Response> {
	if (
		request.headers.has("Authorization") ||
		request.headers.get("Content-Type")?.split(";")[0].trim() !==
			"application/json"
	) {
		return fail("invalid_client_metadata");
	}
	const body = await boundedBody(request, signal);
	let metadata: unknown;
	try {
		metadata = JSON.parse(body);
	} catch {
		return fail("invalid_client_metadata");
	}
	if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
		return fail("invalid_client_metadata");
	}
	const fields = metadata as Record<string, unknown>;
	const allowed = [
		"application_type",
		"client_name",
		"redirect_uris",
		"token_endpoint_auth_method",
		"grant_types",
		"response_types",
		"scope",
	];
	if (
		Object.keys(fields).some((key) => !allowed.includes(key)) ||
		!isWebApplication(fields.application_type) ||
		(fields.token_endpoint_auth_method !== undefined &&
			fields.token_endpoint_auth_method !== "none") ||
		(fields.client_name !== undefined &&
			typeof fields.client_name !== "string") ||
		!Array.isArray(fields.redirect_uris) ||
		!fields.redirect_uris.every(
			(uri): uri is string => typeof uri === "string"
		) ||
		(fields.scope !== undefined && typeof fields.scope !== "string")
	) {
		return fail("invalid_client_metadata");
	}
	let scope: string;
	try {
		scope = parseScopes(fields.scope).join(" ");
	} catch {
		return fail("invalid_client_metadata");
	}
	const clientName =
		typeof fields.client_name === "string" ? fields.client_name : "MCP client";
	const grants = fields.grant_types ?? ["authorization_code", "refresh_token"];
	const responses = fields.response_types ?? ["code"];
	if (
		!Array.isArray(grants) ||
		grants.length !== 2 ||
		!grants.includes("authorization_code") ||
		!grants.includes("refresh_token") ||
		!Array.isArray(responses) ||
		responses.length !== 1 ||
		responses[0] !== "code"
	) {
		return fail("invalid_client_metadata");
	}
	const args = { name: clientName, redirectUris: fields.redirect_uris };
	ensureActive(signal);
	const admitted = await ctx.runMutation(oauthRefs.preflight, {
		request: {
			operation: "registration",
			...args,
		},
	});
	if ("error" in admitted) {
		return json(
			{ error: admitted.error },
			admitted.error === "temporarily_unavailable" ? 503 : 400
		);
	}
	ensureActive(signal);
	const [client] = await ctx.runAction(mintRef, { count: 1 });
	ensureActive(signal);
	const result = await ctx.runMutation(oauthRefs.registerClient, {
		...args,
		admission: admitted.admission,
		clientHash: client.hash,
	});
	if ("error" in result) {
		return json({ error: result.error }, 503);
	}
	return json(
		{
			application_type: "web",
			client_id: client.secret,
			client_id_issued_at: Math.floor(Date.now() / 1000),
			client_name: clientName.trim(),
			grant_types: ["authorization_code", "refresh_token"],
			redirect_uris: fields.redirect_uris,
			response_types: ["code"],
			scope,
			token_endpoint_auth_method: "none",
		},
		201
	);
}
async function authorize(
	ctx: Ctx,
	request: Request,
	signal: AbortSignal
): Promise<Response> {
	if (
		request.headers.has("Authorization") ||
		new TextEncoder().encode(request.url).byteLength > MAX_PUBLIC_REQUEST_BYTES
	) {
		return fail("invalid_request");
	}
	// Display-language hints grant no authority and stay outside consent requests.
	const { ui_locales: _uiLocales, ...params } = parameters(
		new URL(request.url).searchParams,
		[
			"response_type",
			"client_id",
			"redirect_uri",
			"resource",
			"state",
			"code_challenge",
			"code_challenge_method",
			"scope",
			"ui_locales",
		]
	);
	if (
		params.response_type !== "code" ||
		params.code_challenge_method !== "S256" ||
		!params.redirect_uri ||
		!params.resource ||
		!params.state ||
		!params.code_challenge
	) {
		return fail("invalid_request");
	}
	const normalized = JSON.stringify(
		parsePublicAuthorization(JSON.stringify(params))
	);
	const args = await publicAuthorizationArgs(normalized);
	ensureActive(signal);
	await ctx.runQuery(oauthRefs.validatePublicAuthorization, args);
	ensureActive(signal);
	// Only bounded public OAuth parameters cross login. Registration is not
	// proof of legitimacy: anonymous clients get no authorization reservation.
	const target = new URL("/mcp/authorize", requireMcpConfig().webOrigin);
	target.searchParams.set("request", normalized);
	if (
		new TextEncoder().encode(target.href).byteLength > MAX_PUBLIC_REQUEST_BYTES
	) {
		return fail("invalid_request");
	}
	return redirect(target.href);
}
async function token(
	ctx: Ctx,
	request: Request,
	signal: AbortSignal
): Promise<Response> {
	const params = await form(
		request,
		[
			"grant_type",
			"client_id",
			"code",
			"redirect_uri",
			"resource",
			"code_verifier",
			"refresh_token",
			"scope",
		],
		signal
	);
	if (
		params.grant_type !== "authorization_code" &&
		params.grant_type !== "refresh_token"
	) {
		return fail("unsupported_grant_type");
	}
	if (!params.resource) {
		return fail("invalid_target");
	}
	const isCode = params.grant_type === "authorization_code";
	if (
		(isCode &&
			(!(params.redirect_uri && params.code_verifier) ||
				params.refresh_token !== undefined ||
				params.scope !== undefined)) ||
		(!isCode &&
			(params.code !== undefined ||
				params.redirect_uri !== undefined ||
				params.code_verifier !== undefined))
	) {
		return fail("invalid_request");
	}
	const credentialHash = await sha256(
		secret(isCode ? params.code : params.refresh_token)
	);
	const challenge =
		isCode && params.code_verifier
			? await pkceChallenge(params.code_verifier)
			: undefined;
	const args = {
		challenge,
		clientHash: await sha256(secret(params.client_id)),
		credentialHash,
		grantType: isCode
			? ("authorization_code" as const)
			: ("refresh_token" as const),
		redirectUri: params.redirect_uri,
		resource: params.resource,
		scope: params.scope,
	};
	ensureActive(signal);
	const admitted = await ctx.runMutation(oauthRefs.preflight, {
		request: {
			operation: "token",
			...args,
		},
	});
	if ("error" in admitted) {
		return json(
			{ error: admitted.error },
			admitted.error === "temporarily_unavailable" ? 503 : 400
		);
	}
	ensureActive(signal);
	const [access, refresh] = await ctx.runAction(mintRef, { count: 2 });
	ensureActive(signal);
	const result = await ctx.runMutation(oauthRefs.exchangeToken, {
		...args,
		accessHash: access.hash,
		admission: admitted.admission,
		refreshHash: refresh.hash,
	});
	if ("error" in result) {
		return json(
			{ error: result.error },
			result.error === "temporarily_unavailable" ? 503 : 400
		);
	}
	return json({
		access_token: access.secret,
		expires_in: result.expiresIn,
		refresh_token: refresh.secret,
		resource: params.resource,
		scope: result.scopes.join(" "),
		token_type: "Bearer",
	});
}
async function revoke(
	ctx: Ctx,
	request: Request,
	signal: AbortSignal
): Promise<Response> {
	const params = await form(
		request,
		["token", "client_id", "resource", "token_type_hint"],
		signal
	);
	if (
		!(params.resource && params.client_id && params.token) ||
		params.token.length > 2048
	) {
		return fail("invalid_request");
	}
	if (
		params.token_type_hint !== undefined &&
		params.token_type_hint !== "access_token" &&
		params.token_type_hint !== "refresh_token"
	) {
		return fail("invalid_request");
	}
	const args = {
		clientHash: await sha256(params.client_id),
		resource: params.resource,
		tokenHash: await sha256(params.token),
	};
	ensureActive(signal);
	await ctx.runMutation(oauthRefs.revokeToken, args);
	return new Response(null, { headers, status: 200 });
}

function errorResponse(error: unknown, signal: AbortSignal): Response {
	if (error instanceof OutcomeUnknown || signal.aborted) {
		return json(
			{ code: "OUTCOME_UNKNOWN", error: "temporarily_unavailable" },
			504
		);
	}
	const message = error instanceof Error ? error.message : "";
	const code = [...ERROR_CODES].find(
		(candidate) =>
			message === candidate || message.includes(`Uncaught Error: ${candidate}`)
	);
	if (!code) {
		return json(
			{ code: "OUTCOME_UNKNOWN", error: "temporarily_unavailable" },
			503
		);
	}
	return json({ error: code }, code === "temporarily_unavailable" ? 503 : 400);
}

/**
 * HTTP actions are not a JWT authentication bypass: deployment ingress may
 * validate Authorization before executing JS. Never forward MCP opaque bearers
 * as Convex RPC auth. Parent MCP transport must use an explicit credential body
 * or custom header envelope if ingress rejects Authorization. convex-test
 * executes JS directly and cannot establish deployed ingress behavior.
 */
export function registerOAuthRoutes(router: HttpRouter): void {
	const guarded = (
		handler: (
			ctx: Ctx,
			request: Request,
			signal: AbortSignal
		) => Promise<Response> | Response
	) =>
		httpActionGeneric(async (ctx, request) => {
			if (!loadMcpConfig()) {
				return json({ error: "temporarily_unavailable" }, 503);
			}
			const controller = new AbortController();
			let rejectAbort: (error: OutcomeUnknown) => void = () => undefined;
			const aborted = new Promise<never>((_resolve, reject) => {
				rejectAbort = reject;
			});
			const onAbort = () => {
				controller.abort();
				rejectAbort(new OutcomeUnknown());
			};
			request.signal.addEventListener("abort", onAbort, { once: true });
			const timer = setTimeout(onAbort, REQUEST_TIMEOUT_MS);
			try {
				if (request.signal.aborted) {
					throw new OutcomeUnknown();
				}
				return await Promise.race([
					handler(ctx, request, controller.signal),
					aborted,
				]);
			} catch (error) {
				return errorResponse(error, controller.signal);
			} finally {
				clearTimeout(timer);
				request.signal.removeEventListener("abort", onAbort);
			}
		});
	const discovery = guarded(() => {
		const { issuer } = requireMcpConfig();
		return json({
			authorization_endpoint: `${issuer}/oauth/authorize`,
			authorization_response_iss_parameter_supported: true,
			code_challenge_methods_supported: ["S256"],
			grant_types_supported: ["authorization_code", "refresh_token"],
			issuer,
			registration_endpoint: `${issuer}/oauth/register`,
			response_types_supported: ["code"],
			revocation_endpoint: `${issuer}/oauth/revoke`,
			revocation_endpoint_auth_methods_supported: ["none"],
			scopes_supported: MCP_SCOPES,
			token_endpoint: `${issuer}/oauth/token`,
			token_endpoint_auth_methods_supported: ["none"],
		});
	});
	const protectedResource = guarded(() => {
		const config = requireMcpConfig();
		return json({
			authorization_servers: [config.issuer],
			bearer_methods_supported: ["header"],
			resource: config.resource,
			resource_name: "Spendly MCP",
			scopes_supported: MCP_SCOPES,
		});
	});
	for (const path of [
		"/.well-known/oauth-authorization-server",
		"/.well-known/oauth-protected-resource",
		"/.well-known/oauth-protected-resource/mcp",
		"/oauth/register",
		"/oauth/authorize",
		"/oauth/token",
		"/oauth/revoke",
	]) {
		router.route({
			handler: httpActionGeneric(() =>
				Promise.resolve(new Response(null, { headers, status: 204 }))
			),
			method: "OPTIONS",
			path,
		});
	}
	router.route({
		handler: discovery,
		method: "GET",
		path: "/.well-known/oauth-authorization-server",
	});
	for (const path of [
		"/.well-known/oauth-protected-resource",
		"/.well-known/oauth-protected-resource/mcp",
	]) {
		router.route({ handler: protectedResource, method: "GET", path });
	}
	router.route({
		handler: guarded(register),
		method: "POST",
		path: "/oauth/register",
	});
	router.route({
		handler: guarded(authorize),
		method: "GET",
		path: "/oauth/authorize",
	});
	router.route({
		handler: guarded(token),
		method: "POST",
		path: "/oauth/token",
	});
	router.route({
		handler: guarded(revoke),
		method: "POST",
		path: "/oauth/revoke",
	});
}
