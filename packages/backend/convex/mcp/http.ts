import { createMcpHandler } from "@modelcontextprotocol/server";
import { type HttpRouter, makeFunctionReference } from "convex/server";
import { type ActionCtx, httpAction } from "../_generated/server";
import { createAccountBackends } from "./accountHttpBackend";
import { createCategoryBackends } from "./categoryHttpBackend";
import {
	cycleReadsEnabled,
	cycleWritesEnabled,
	HIGH_IMPACT_SCOPE,
	highImpactEnabled,
	loadMcpConfig,
	MCP_SCOPES,
	type McpConfig,
	READ_SCOPE,
	WRITE_SCOPE,
} from "./config";
import { cycleRefs } from "./cycles";
import type { CycleReadBackend } from "./cycleTools";
import type { CycleWriteCommand } from "./cycleWriteContracts";
import { cycleWriteRefs } from "./cycleWrites";
import type { CycleWriteBackend } from "./cycleWriteTools";
import { createExpenseBackends } from "./expenseHttpBackend";
import { foundationRefs } from "./foundation";
import { createHighImpactBackend } from "./highImpactHttpBackend";
import { oauthRefs, sha256 } from "./oauth";
import { retainReceipt } from "./receiptRetention";
import { createReportBackends } from "./reportHttpBackend";
import { createRevisionBackends } from "./revisionHttpBackend";
import {
	createFoundationServer,
	HIGH_IMPACT_TOOLS,
	WRITE_TOOLS,
} from "./server";
import { createTagBackends } from "./tagHttpBackend";

export const MAX_REQUEST_BYTES = 32_768;
export const MAX_RESPONSE_BYTES = 131_072;
// The combined fixed tool schemas exceed the call-result envelope.
// Only authenticated tools/list gets this bounded catalog budget; tool results
// retain the smaller response budget and their independent 32 KiB payload cap.
const MAX_CATALOG_RESPONSE_BYTES = 524_288;
const responseBudget = (body: object): number =>
	"method" in body && body.method === "tools/list"
		? MAX_CATALOG_RESPONSE_BYTES
		: MAX_RESPONSE_BYTES;
export const REQUEST_TIMEOUT_MS = 10_000;
const BEARER = /^Bearer ([A-Za-z0-9_-]{43})$/iu;
const mintRef = makeFunctionReference<
	"action",
	{ count: number },
	Array<{ secret: string; hash: string }>
>("mcp/crypto:mintCredentials");
const response = (
	status: number,
	code: string,
	headers: Record<string, string> = {}
) =>
	new Response(JSON.stringify({ code }), {
		headers: {
			"Cache-Control": "no-store",
			"Content-Type": "application/json",
			...headers,
		},
		status,
	});
const challenge = (config: McpConfig, write = false, high = false) => {
	let code = "AUTHENTICATION_REQUIRED";
	const limitedScopes = write ? [READ_SCOPE, WRITE_SCOPE] : [READ_SCOPE];
	// Advertise the full request only when its rollout gate is open. Consent
	// may still narrow it to read-only, and the server enforces every scope.
	const scopes = high || highImpactEnabled() ? MCP_SCOPES : limitedScopes;
	if (high) {
		code = "HIGH_IMPACT_PERMISSION_REQUIRED";
	} else if (write) {
		code = "WRITE_PERMISSION_REQUIRED";
	}
	const scope = scopes.join(" ");
	return response(write || high ? 403 : 401, code, {
		"WWW-Authenticate": `Bearer error="${write || high ? "insufficient_scope" : "invalid_token"}", resource_metadata="${config.issuer}/.well-known/oauth-protected-resource/mcp", scope="${scope}"`,
	});
};

const readBounded = async (
	body: ReadableStream<Uint8Array> | null,
	limit: number,
	signal: AbortSignal
): Promise<string> => {
	if (!body) {
		return "";
	}
	const reader = body.getReader();
	const chunks: Uint8Array[] = [];
	let length = 0;
	const cancel = async () => {
		try {
			await reader.cancel();
		} catch {
			/* Already closed; nothing remains to cancel. */
		}
	};
	signal.addEventListener("abort", cancel, { once: true });
	try {
		while (true) {
			if (signal.aborted) {
				throw new Error("TIMEOUT");
			}
			// biome-ignore lint/performance/noAwaitInLoops: Read stream chunks in order to enforce the size and deadline bounds.
			const { done, value } = await reader.read();
			if (done) {
				break;
			}
			length += value.length;
			if (length > limit) {
				throw new Error("SIZE_LIMIT");
			}
			chunks.push(value);
		}
		if (signal.aborted) {
			throw new Error("TIMEOUT");
		}
	} catch (error) {
		await cancel();
		throw error;
	} finally {
		signal.removeEventListener("abort", cancel);
		reader.releaseLock();
	}
	const bytes = new Uint8Array(length);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.length;
	}
	return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
};

const writeRequested = (body: unknown, tools = WRITE_TOOLS): boolean => {
	if (
		!body ||
		typeof body !== "object" ||
		!("method" in body) ||
		body.method !== "tools/call" ||
		!("params" in body)
	) {
		return false;
	}
	const { params } = body;
	return (
		!!params &&
		typeof params === "object" &&
		"name" in params &&
		typeof params.name === "string" &&
		tools.has(params.name)
	);
};
const permissionChallenge = (
	body: unknown,
	scopes: readonly string[],
	config: McpConfig
): Response | null => {
	if (
		writeRequested(body, HIGH_IMPACT_TOOLS) &&
		!scopes.includes(HIGH_IMPACT_SCOPE)
	) {
		return challenge(config, true, true);
	}
	if (writeRequested(body) && !scopes.includes(WRITE_SCOPE)) {
		return challenge(config, true);
	}
	return null;
};
const corsHeaders = (request: Request): Record<string, string> => {
	const origin = request.headers.get("Origin");
	return origin
		? {
				"Access-Control-Allow-Headers":
					"Authorization, Content-Type, MCP-Protocol-Version, MCP-Session-Id",
				"Access-Control-Allow-Methods": "POST, GET, DELETE, OPTIONS",
				"Access-Control-Allow-Origin": origin,
				"Access-Control-Expose-Headers":
					"WWW-Authenticate, MCP-Protocol-Version, Retry-After",
				Vary: "Origin",
			}
		: {};
};
const trustedRequest = (request: Request, config: McpConfig): boolean => {
	const origin = request.headers.get("Origin");
	const allowed = new Set([
		config.issuer,
		config.webOrigin,
		"https://chatgpt.com",
		"https://chat.openai.com",
		"https://claude.ai",
	]);
	return (
		new URL(request.url).origin === config.issuer &&
		(!origin || allowed.has(origin))
	);
};

const serve = async (
	ctx: ActionCtx,
	request: Request,
	config: McpConfig,
	signal: AbortSignal
): Promise<Response> => {
	const match = BEARER.exec(request.headers.get("Authorization") ?? "");
	if (!match) {
		return challenge(config);
	}
	const credential = {
		resource: config.resource,
		tokenHash: await sha256(match[1]),
	};
	const principal = await ctx.runMutation(oauthRefs.verifyAccess, credential);
	if (!principal) {
		return challenge(config);
	}
	if ("rateLimited" in principal) {
		const retryAfter = Math.max(1, Math.min(60, principal.retryAfterSeconds));
		return response(429, "RATE_LIMITED", { "Retry-After": String(retryAfter) });
	}
	if (request.method !== "POST") {
		return response(405, "METHOD_NOT_ALLOWED", { Allow: "POST, OPTIONS" });
	}
	if (
		!(request.headers.get("Content-Type") ?? "")
			.toLowerCase()
			.startsWith("application/json")
	) {
		return response(415, "UNSUPPORTED_MEDIA_TYPE");
	}
	let body: unknown;
	try {
		body = JSON.parse(
			await readBounded(request.body, MAX_REQUEST_BYTES, signal)
		);
	} catch (error) {
		if (error instanceof Error && error.message === "SIZE_LIMIT") {
			return response(413, "REQUEST_LIMIT");
		}
		throw error;
	}
	if (Array.isArray(body) || !body || typeof body !== "object") {
		return response(400, "INVALID_INPUT");
	}
	const missingPermission = permissionChallenge(body, principal.scopes, config);
	if (missingPermission) {
		return missingPermission;
	}
	const cycles: CycleReadBackend | undefined = cycleReadsEnabled()
		? {
				adjacent: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(cycleRefs.adjacent, {
						...credential,
						...input,
					});
				},
				find: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(cycleRefs.find, {
						...credential,
						...input,
					});
				},
				get: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(cycleRefs.get, { ...credential, ...input });
				},
				list: async (input) => {
					signal.throwIfAborted();
					return await ctx.runQuery(cycleRefs.list, {
						...credential,
						...input,
					});
				},
			}
		: undefined;
	const prepareCycle = async (command: CycleWriteCommand) => {
		signal.throwIfAborted();
		await ctx.runQuery(cycleWriteRefs.preflight, { ...credential, command });
		signal.throwIfAborted();
		const [minted] = await ctx.runAction(mintRef, { count: 1 });
		signal.throwIfAborted();
		return await ctx.runMutation(cycleWriteRefs.prepare, {
			...credential,
			command,
			operationId: minted.secret,
		});
	};
	const cycleWrites: CycleWriteBackend | undefined = cycleWritesEnabled()
		? {
				commit: async (operationId) => {
					signal.throwIfAborted();
					return await ctx.runMutation(cycleWriteRefs.commit, {
						...credential,
						operationId,
					});
				},
				prepareCreate: async (input) =>
					await prepareCycle({ operation: "create", ...input }),
				prepareDates: async (input) =>
					await prepareCycle({ operation: "change_dates", ...input }),
				prepareRename: async (input) =>
					await prepareCycle({ operation: "rename", ...input }),
				receipt: async (operationId) => {
					signal.throwIfAborted();
					return retainReceipt(
						await ctx.runQuery(cycleWriteRefs.receipt, {
							...credential,
							operationId,
						})
					);
				},
			}
		: undefined;
	const { expenses, expenseWrites } = createExpenseBackends(
		ctx,
		credential,
		signal
	);
	const { categories, categoryWrites } = createCategoryBackends(
		ctx,
		credential,
		signal
	);
	const { accounts, accountWrites } = createAccountBackends(
		ctx,
		credential,
		signal
	);
	const { tags, tagWrites } = createTagBackends(ctx, credential, signal);
	const { expenseEdits, cycleCopies } = createRevisionBackends(
		ctx,
		credential,
		signal
	);
	const highImpact = createHighImpactBackend(ctx, credential, signal);
	const { reports, preferences } = createReportBackends(
		ctx,
		credential,
		signal
	);
	const handler = createMcpHandler(
		() =>
			createFoundationServer(
				{
					commit: async (operationId) =>
						await ctx.runMutation(foundationRefs.commit, {
							...credential,
							operationId,
						}),
					context: async (input) =>
						await ctx.runQuery(foundationRefs.context, {
							...credential,
							...input,
						}),
					prepareTimezone: async (input) => {
						const [minted] = await ctx.runAction(mintRef, { count: 1 });
						if (signal.aborted) {
							throw new Error("TIMEOUT");
						}
						return await ctx.runMutation(foundationRefs.prepareTimezone, {
							...credential,
							...input,
							operationId: minted.secret,
						});
					},
					receipt: async (operationId) =>
						retainReceipt(
							await ctx.runQuery(foundationRefs.receipt, {
								...credential,
								operationId,
							})
						),
				},
				`${config.webOrigin}/mcp`,
				signal,
				cycles,
				cycleWrites,
				expenses,
				expenseWrites,
				categories,
				categoryWrites,
				accounts,
				accountWrites,
				tags,
				tagWrites,
				expenseEdits,
				cycleCopies,
				highImpact,
				reports,
				preferences
			),
		{
			keepAliveMs: 0,
			legacy: "stateless",
			maxSubscriptions: 0,
			onerror: () => undefined,
			responseMode: "json",
		}
	);
	try {
		const served = await handler.fetch(request, {
			authInfo: {
				clientId: principal.connectionId,
				expiresAt: principal.expiresAt / 1000,
				resource: new URL(config.resource),
				scopes: principal.scopes,
				token: match[1],
			},
			parsedBody: body,
		});
		// Legacy stateless responses may use SSE framing. Consume the finite call
		// under the same deadline before returning it; never publish a long-lived
		// stream with its timeout already cleared or let a batch continue afterward.
		const text = await readBounded(served.body, responseBudget(body), signal);
		return new Response(served.status === 204 ? null : text, {
			headers: served.headers,
			status: served.status,
		});
	} finally {
		await handler.close();
	}
};

export const handleMcpRequest = async (
	ctx: ActionCtx,
	request: Request
): Promise<Response> => {
	const config = loadMcpConfig();
	if (!config) {
		return response(503, "MCP_NOT_CONFIGURED");
	}
	if (!trustedRequest(request, config)) {
		return response(403, "ORIGIN_NOT_ALLOWED");
	}
	const cors = corsHeaders(request);
	if (request.method === "OPTIONS") {
		return new Response(null, { headers: cors, status: 204 });
	}
	const controller = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const deadline = new Promise<never>((_resolve, reject) => {
		timer = setTimeout(() => {
			controller.abort();
			reject(new Error("TIMEOUT"));
		}, REQUEST_TIMEOUT_MS);
	});
	try {
		const served = await Promise.race([
			serve(ctx, request, config, controller.signal),
			deadline,
		]);
		const headers = new Headers(served.headers);
		headers.set("Cache-Control", "no-store");
		for (const [key, value] of Object.entries(cors)) {
			headers.set(key, value);
		}
		return new Response(served.body, { headers, status: served.status });
	} catch (error) {
		const message = error instanceof Error ? error.message : "";
		if (message === "TIMEOUT") {
			return response(504, "OUTCOME_UNKNOWN", cors);
		}
		if (error instanceof SyntaxError) {
			return response(400, "INVALID_INPUT", cors);
		}
		return response(503, "SERVICE_UNAVAILABLE", cors);
	} finally {
		if (timer !== undefined) {
			clearTimeout(timer);
		}
	}
};

const handler = httpAction(handleMcpRequest);
export const registerMcpRoutes = (router: HttpRouter): void => {
	for (const method of ["POST", "GET", "DELETE", "OPTIONS"] as const) {
		router.route({ handler, method, path: "/mcp" });
	}
};
