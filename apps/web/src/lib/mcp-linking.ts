import {
	type ConnectionPermissions,
	connectionPermissionsSchema,
	legacyPermissions,
	permissionsFitScopes,
	SENSITIVE_ACTIONS,
} from "@spendly/backend/convex/mcp/permissionContracts";
import { z } from "zod";

const MAX_DATE_TIMESTAMP = 8_640_000_000_000_000;
const OPAQUE_REQUEST = /^[A-Za-z0-9_-]{43}$/;
const TIMEZONE_NAME = /^(?:[A-Za-z_+-]+(?:\/[A-Za-z0-9_+-]+)+|UTC)$/;
const HTTPS_URL = /^https:\/\//;
const NON_PUBLIC_HOST =
	/^(localhost|.*\.localhost|.*\.local|.*\.internal|127\..*|0\.0\.0\.0|\[.*\]|\d+\.\d+\.\d+\.\d+)$/i;
const UNSAFE_TEXT = /[\p{Cc}\p{Cf}]/u;
const OAUTH_REDIRECT_KEYS = new Set([
	"code",
	"state",
	"error",
	"error_description",
	"error_uri",
	"iss",
]);

export const READ_SCOPE = "spendly:read";
export const WRITE_SCOPE = "spendly:write";
export const HIGH_IMPACT_SCOPE = "spendly:high-impact";
const SCOPES = [READ_SCOPE, WRITE_SCOPE, HIGH_IMPACT_SCOPE] as const;

function validScopes(scopes: readonly string[]): boolean {
	return (
		scopes.includes(READ_SCOPE) &&
		(!scopes.includes(HIGH_IMPACT_SCOPE) || scopes.includes(WRITE_SCOPE)) &&
		scopes.every((scope) => SCOPES.some((known) => known === scope)) &&
		new Set(scopes).size === scopes.length
	);
}

const scopeRequestSchema = z
	.string()
	.max(100)
	.refine((scope) => scope === "" || validScopes(scope.split(" ")));

const publicRequestSchema = z
	.object({
		client_id: z.string().regex(OPAQUE_REQUEST),
		code_challenge: z.string().regex(OPAQUE_REQUEST),
		code_challenge_method: z.literal("S256"),
		redirect_uri: z.string().max(2048),
		resource: z.string().max(2048),
		response_type: z.literal("code"),
		scope: scopeRequestSchema.optional(),
		state: z
			.string()
			.min(1)
			.max(1024)
			.refine((value) => !UNSAFE_TEXT.test(value)),
	})
	.strict();

const displaySchema = z.object({
	clientName: z
		.string()
		.trim()
		.min(1)
		.max(100)
		.refine((value) => !UNSAFE_TEXT.test(value)),
	expiresAt: z.number().int().positive().max(MAX_DATE_TIMESTAMP),
	redirectUri: z.string().max(2048),
	request: z.string().regex(OPAQUE_REQUEST),
	requestedScopes: z.array(z.enum(SCOPES)).min(1).max(3),
	resource: z.string().max(2048),
});
export type AuthorizationDisplay = z.infer<typeof displaySchema>;
export interface ApprovalArgs {
	allowHighImpact?: boolean;
	allowWrite: boolean;
	permissions?: ConnectionPermissions;
	request: string;
	timezone?: string;
}

/** Accept an initial public request or an existing opaque draft, never identity. */
export function parseAuthorizationRequest(value: unknown): string | null {
	if (
		typeof value !== "string" ||
		new TextEncoder().encode(value).byteLength > 8192
	) {
		return null;
	}
	if (OPAQUE_REQUEST.test(value)) {
		return value;
	}
	try {
		const json: unknown = JSON.parse(value);
		const result = publicRequestSchema.safeParse(json);
		if (!result.success || JSON.stringify(json) !== value) {
			return null;
		}
		const callback = httpsUrl(result.data.redirect_uri);
		return callback?.href === result.data.redirect_uri &&
			isMcpResource(result.data.resource)
			? value
			: null;
	} catch {
		return null;
	}
}

function isMcpResource(value: string): boolean {
	const url = httpsUrl(value);
	return !!url && url.href === value && url.pathname === "/mcp" && !url.search;
}

function httpsUrl(value: string): URL | null {
	if (!HTTPS_URL.test(value) || UNSAFE_TEXT.test(value)) {
		return null;
	}
	try {
		const url = new URL(value);
		return url.protocol === "https:" &&
			!url.username &&
			!url.password &&
			!url.hash &&
			!NON_PUBLIC_HOST.test(url.hostname) &&
			url.hostname.includes(".")
			? url
			: null;
	} catch {
		return null;
	}
}

export function parseAuthorizationDisplay(
	value: unknown,
	now = Date.now()
): AuthorizationDisplay | null {
	const result = displaySchema.safeParse(value);
	if (!result.success) {
		return null;
	}
	const display = result.data;
	if (
		httpsUrl(display.redirectUri)?.href !== display.redirectUri ||
		!isMcpResource(display.resource) ||
		display.expiresAt <= now ||
		!validScopes(display.requestedScopes)
	) {
		return null;
	}
	return display;
}

export function callbackHostname(display: AuthorizationDisplay): string {
	return new URL(display.redirectUri).hostname;
}

/** Only a backend response may supply the destination; never the page query. */
export function authorizationRedirect(
	value: unknown,
	registeredUri: string
): string | null {
	const result = z
		.object({ redirectUrl: z.string().max(8192) })
		.strict()
		.safeParse(value);
	if (!result.success) {
		return null;
	}
	const target = httpsUrl(result.data.redirectUrl);
	const registered = httpsUrl(registeredUri);
	if (
		!(target && registered) ||
		target.origin !== registered.origin ||
		target.pathname !== registered.pathname
	) {
		return null;
	}
	for (const key of new Set(registered.searchParams.keys())) {
		if (
			!OAUTH_REDIRECT_KEYS.has(key) &&
			JSON.stringify(target.searchParams.getAll(key)) !==
				JSON.stringify(registered.searchParams.getAll(key))
		) {
			return null;
		}
	}
	for (const key of target.searchParams.keys()) {
		if (!(registered.searchParams.has(key) || OAUTH_REDIRECT_KEYS.has(key))) {
			return null;
		}
	}
	return target.href;
}

export function isIanaTimezone(value: string): boolean {
	if (value.length > 100 || !TIMEZONE_NAME.test(value)) {
		return false;
	}
	try {
		return !!new Intl.DateTimeFormat("en", {
			timeZone: value,
		}).resolvedOptions().timeZone;
	} catch {
		return false;
	}
}

export function approvalArgs(
	request: string,
	requestedScopes: string[],
	options: {
		allowWrite?: boolean;
		allowHighImpact?: boolean;
		saveTimezone?: boolean;
		timezone?: string;
	} = {}
): ApprovalArgs | null {
	// Only the nonce returned by authenticated inspection may be consented to.
	if (!(OPAQUE_REQUEST.test(request) && validScopes(requestedScopes))) {
		return null;
	}
	const args: ApprovalArgs = {
		allowWrite:
			options.allowWrite === true && requestedScopes.includes(WRITE_SCOPE),
		request,
	};
	// Absence preserves legacy read/write serialization; it never implies consent.
	if (options.allowHighImpact !== undefined) {
		args.allowHighImpact =
			options.allowHighImpact === true &&
			args.allowWrite &&
			requestedScopes.includes(HIGH_IMPACT_SCOPE);
	}
	if (options.saveTimezone) {
		const timezone = options.timezone?.trim() ?? "";
		if (!isIanaTimezone(timezone)) {
			return null;
		}
		args.timezone = timezone;
	}
	return args;
}

export function canOfferFullAccess(scopes: readonly string[]): boolean {
	return scopes.length === SCOPES.length && validScopes(scopes);
}

export function permissionApprovalArgs(
	display: AuthorizationDisplay,
	permissions: ConnectionPermissions
): ApprovalArgs | null {
	const parsed = connectionPermissionsSchema.safeParse(permissions);
	if (
		!(
			parsed.success &&
			permissionsFitScopes(parsed.data, display.requestedScopes)
		)
	) {
		return null;
	}
	const allowHighImpact = SENSITIVE_ACTIONS.some(
		({ key }) => parsed.data[key] !== "blocked"
	);
	const args = approvalArgs(display.request, display.requestedScopes, {
		allowHighImpact,
		allowWrite:
			parsed.data.createRecords || parsed.data.editRecords || allowHighImpact,
	});
	return args ? { ...args, permissions: parsed.data } : null;
}

type McpFailure = "request" | "setup" | "decision" | "connections" | "revoke";
const SAFE_ERRORS: Record<McpFailure, string> = {
	connections: "We couldn’t load your connections.",
	decision:
		"Linking could not be completed. Start a new connection from your AI platform. An unsuccessful permission upgrade does not remove your existing read access.",
	request:
		"This link request is missing, invalid, expired, or unavailable. Start connecting again from your AI platform. If you have not set up Spendly, open Spendly first, then reconnect.",
	revoke:
		"We couldn’t confirm the app was disconnected. Refresh the list to check whether it still has access.",
	setup:
		"No existing Spendly setup was found. Open Spendly and finish setup, then start a new connection from your AI platform.",
};

/** Deliberately ignores raw exceptions, URLs, tokens, and financial data. */
export function safeMcpError(failure: McpFailure, _error?: unknown): string {
	return SAFE_ERRORS[failure];
}

export interface McpConnection {
	clientName: string;
	createdAt: number;
	expiresAt: number;
	id: string;
	permissions?: ConnectionPermissions;
	permissionsRevision?: number;
	revokedAt?: number;
	scopes: string[];
}
const connectionsSchema = z.array(
	z.object({
		clientName: displaySchema.shape.clientName,
		createdAt: z.number().int().nonnegative().max(MAX_DATE_TIMESTAMP),
		expiresAt: z.number().int().positive().max(MAX_DATE_TIMESTAMP),
		id: z.string().min(1).max(200),
		permissions: connectionPermissionsSchema.optional(),
		permissionsRevision: z
			.number()
			.int()
			.positive()
			.max(Number.MAX_SAFE_INTEGER)
			.optional(),
		revokedAt: z
			.number()
			.int()
			.nonnegative()
			.max(MAX_DATE_TIMESTAMP)
			.optional(),
		scopes: displaySchema.shape.requestedScopes,
	})
);
export function parseConnections(value: unknown): McpConnection[] | null {
	const result = connectionsSchema.safeParse(value);
	if (
		!result.success ||
		new Set(result.data.map(({ id }) => id)).size !== result.data.length ||
		result.data.some(
			({ scopes, permissions, createdAt, expiresAt }) =>
				!validScopes(scopes) ||
				expiresAt <= createdAt ||
				!permissionsFitScopes(permissions ?? legacyPermissions(scopes), scopes)
		)
	) {
		return null;
	}
	return result.data;
}

export function connectionStatus(
	connection: McpConnection,
	now = Date.now()
): "Revoked" | "Expired" | "Active" {
	if (connection.revokedAt !== undefined) {
		return "Revoked";
	}
	return connection.expiresAt <= now ? "Expired" : "Active";
}

export function serializeMcpConfig(endpoint: string): string | null {
	if (endpoint.length > 2048) {
		return null;
	}
	const url = httpsUrl(endpoint.trim());
	if (url?.pathname !== "/mcp" || url.search) {
		return null;
	}
	return JSON.stringify(
		{ mcpServers: { spendly: { url: url.href } } },
		null,
		2
	);
}
