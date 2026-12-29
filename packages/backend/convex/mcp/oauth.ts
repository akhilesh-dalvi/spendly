import {
	type ApiFromModules,
	actionGeneric,
	type DataModelFromSchemaDefinition,
	defineSchema,
	type FunctionArgs,
	type FunctionReturnType,
	type GenericMutationCtx,
	type GenericQueryCtx,
	internalMutationGeneric,
	internalQueryGeneric,
	type MutationBuilder,
	makeFunctionReference,
	type QueryBuilder,
} from "convex/server";
import { type Infer, v } from "convex/values";
import { z } from "zod";
import type { DataModel } from "../_generated/dataModel";
import {
	HIGH_IMPACT_SCOPE,
	highImpactEnabled,
	loadMcpConfig,
	parseScopes,
	READ_SCOPE,
	requireMcpConfig,
	trustedHttpsUrl,
	validScopeGrant,
	WRITE_SCOPE,
} from "./config";
import { validateTimezone } from "./dates";
import {
	authorizationQuotaKey,
	oauthTables,
	principalValidator,
	rateLimitedValidator,
} from "./oauthSchema";

import {
	type ConnectionPermissions,
	legacyPermissions,
} from "./permissionContracts";
import {
	connectionPermissionsValidator,
	validatePermissions,
} from "./permissions";

// These types let the parent integrate schema/codegen independently of this module.
type OAuthModel = DataModel &
	DataModelFromSchemaDefinition<ReturnType<typeof oauthSchema>>;
const oauthSchema = () => defineSchema(oauthTables);
const internalMutation = internalMutationGeneric as MutationBuilder<
	OAuthModel,
	"internal"
>;
const internalQuery = internalQueryGeneric as QueryBuilder<
	OAuthModel,
	"internal"
>;
type Ctx = GenericMutationCtx<OAuthModel>;
export const ACCESS_TTL_MS = 10 * 60_000;
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60_000;
export const REQUEST_TTL_MS = 10 * 60_000;
export const CODE_TTL_MS = 60_000;
export const REQUESTS_PER_MINUTE = 120;
const HASH = /^[a-f0-9]{64}$/;
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
const CONTROL = /[\p{Cc}\p{Cf}]/u;
export const MAX_ACTIVE_CONNECTIONS = 20;
export const AUTHORIZATIONS_PER_USER = 20;
export const MAX_PUBLIC_REQUEST_BYTES = 8192;

// Public OAuth parameters only. No identity, pending nonce or credentials may
// ride through login. Canonical flat JSON also rejects duplicate/escaped keys.
const publicAuthorizationSchema = z
	.object({
		client_id: z.string().regex(SECRET),
		code_challenge: z.string().regex(SECRET),
		code_challenge_method: z.literal("S256"),
		redirect_uri: z.string().max(2048),
		resource: z.string().max(2048),
		response_type: z.literal("code"),
		scope: z.string().max(100).optional(),
		state: z
			.string()
			.min(1)
			.max(1024)
			.refine((value) => !CONTROL.test(value)),
	})
	.strict();

export function parsePublicAuthorization(request: string) {
	if (new TextEncoder().encode(request).byteLength > MAX_PUBLIC_REQUEST_BYTES) {
		throw new Error("invalid_request");
	}
	let value: unknown;
	try {
		value = JSON.parse(request);
	} catch {
		// Parser error details could contain request values.
		value = null;
	}
	const parsed = publicAuthorizationSchema.safeParse(value);
	if (!parsed.success || JSON.stringify(value) !== request) {
		throw new Error("invalid_request");
	}
	const args = parsed.data;
	const redirect = trustedHttpsUrl(args.redirect_uri);
	if (
		!redirect ||
		redirect.href !== args.redirect_uri ||
		CONTROL.test(args.redirect_uri)
	) {
		throw new Error("invalid_request");
	}
	configuredResource(args.resource);
	return { ...args, scope: parseScopes(args.scope).join(" ") };
}

export async function publicAuthorizationArgs(request: string) {
	const params = parsePublicAuthorization(request);
	return {
		challenge: params.code_challenge,
		clientHash: await sha256(params.client_id),
		redirectUri: params.redirect_uri,
		resource: params.resource,
		scope: params.scope,
		state: params.state,
	};
}

/** Fingerprint opaque credentials; this does not verify or parse JWTs. */
export async function sha256(value: string): Promise<string> {
	const bytes = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(value)
	);
	return Array.from(new Uint8Array(bytes), (byte) =>
		byte.toString(16).padStart(2, "0")
	).join("");
}
export async function pkceChallenge(verifier: string): Promise<string> {
	if (!VERIFIER.test(verifier)) {
		throw new Error("invalid_grant");
	}
	const bytes = new Uint8Array(
		await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))
	);
	return btoa(String.fromCharCode(...bytes))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replaceAll("=", "");
}
const checkHash = (hash: string) => {
	if (!HASH.test(hash)) {
		throw new Error("invalid_request");
	}
};
const configuredResource = (resource: string) => {
	if (resource !== requireMcpConfig().resource) {
		throw new Error("invalid_target");
	}
};

async function quota(ctx: Ctx, key: string, maximum: number): Promise<boolean> {
	const now = Date.now();
	const row = await ctx.db
		.query("mcp_oauth_limits")
		.withIndex("by_key", (q) => q.eq("key", key))
		.unique();
	if (!row) {
		await ctx.db.insert("mcp_oauth_limits", {
			count: 1,
			key,
			windowStart: now,
		});
		return true;
	}
	const fresh = now >= row.windowStart + 60_000;
	if (!fresh && row.count >= maximum) {
		return false;
	}
	await ctx.db.patch(row._id, {
		count: fresh ? 1 : row.count + 1,
		windowStart: fresh ? now : row.windowStart,
	});
	return true;
}

export async function requireExistingWebUser(
	ctx: Ctx | GenericQueryCtx<OAuthModel>
) {
	const identity = await ctx.auth.getUserIdentity();
	const issuer = process.env.CLERK_JWT_ISSUER_DOMAIN;
	// The Clerk JWT provider retains signed azp (the requesting browser origin).
	// The default OIDC parser consumes azp without exposing it in UserIdentity.
	// Require that web origin, not a CLI OAuth client ID, without inventing a
	// new provider or assuming an audience claim survives identity mapping.
	const { webOrigin } = requireMcpConfig();
	if (
		!(
			identity &&
			issuer &&
			identity.issuer === issuer &&
			identity.azp === webOrigin
		)
	) {
		throw new Error("UNAUTHENTICATED");
	}
	const user = await ctx.db
		.query("users")
		.withIndex("by_clerkId", (q) => q.eq("clerkId", identity.subject))
		.unique();
	if (!user || user.deletedAt !== undefined) {
		throw new Error("USER_NOT_FOUND");
	}
	return user;
}

const registrationArgs = {
	name: v.string(),
	redirectUris: v.array(v.string()),
};
const authorizationArgs = {
	challenge: v.string(),
	clientHash: v.string(),
	redirectUri: v.string(),
	resource: v.string(),
	scope: v.optional(v.string()),
	state: v.string(),
};
const tokenArgs = {
	challenge: v.optional(v.string()),
	clientHash: v.string(),
	credentialHash: v.string(),
	grantType: v.union(
		v.literal("authorization_code"),
		v.literal("refresh_token")
	),
	redirectUri: v.optional(v.string()),
	resource: v.string(),
	scope: v.optional(v.string()),
};
const preflightArgs = v.union(
	v.object({ operation: v.literal("registration"), ...registrationArgs }),
	v.object({ operation: v.literal("authorization"), ...authorizationArgs }),
	v.object({ operation: v.literal("token"), ...tokenArgs })
);
type AdmissionArgs = Infer<typeof preflightArgs>;
type AdmissionId = OAuthModel["mcp_oauth_admissions"]["document"]["_id"];
type AdmissionResult =
	| { admission: AdmissionId }
	| {
			error:
				| "invalid_request"
				| "invalid_grant"
				| "invalid_scope"
				| "temporarily_unavailable";
	  };
const admissionArg = { admission: v.optional(v.id("mcp_oauth_admissions")) };
const unavailable = { error: "temporarily_unavailable" } as const;
const invalidGrant = { error: "invalid_grant" } as const;
const ADMISSION_TTL_MS = 10_000;

async function admissionBinding(
	ctx: Ctx,
	args: AdmissionArgs
): Promise<string> {
	let values: unknown[];
	switch (args.operation) {
		case "registration":
			values = [args.operation, args.name, args.redirectUris];
			break;
		case "authorization":
			values = [
				args.operation,
				args.clientHash,
				args.redirectUri,
				args.resource,
				args.state,
				args.challenge,
				args.scope,
				(await requireExistingWebUser(ctx))._id,
			];
			break;
		case "token":
			values = [
				args.operation,
				args.grantType,
				args.credentialHash,
				args.clientHash,
				args.resource,
				args.redirectUri,
				args.challenge,
				args.scope,
			];
			break;
		default:
			throw new Error("invalid_request");
	}
	return await sha256(JSON.stringify(values));
}

async function consumeAdmission(
	ctx: Ctx,
	id: AdmissionId,
	args: AdmissionArgs
): Promise<boolean> {
	const row = await ctx.db.get(id);
	if (!row) {
		return false;
	}
	// Delete even expired/mismatched receipts and return failures so this commits.
	await ctx.db.delete(id);
	return (
		row.expiresAt > Date.now() &&
		row.binding === (await admissionBinding(ctx, args))
	);
}

async function admitRegistration(
	ctx: Ctx,
	args: Infer<typeof registrationValidator>,
	reserved = false
) {
	requireMcpConfig();
	if (
		!args.name.trim() ||
		args.name.length > 100 ||
		CONTROL.test(args.name) ||
		args.redirectUris.length < 1 ||
		args.redirectUris.length > 5 ||
		new Set(args.redirectUris).size !== args.redirectUris.length
	) {
		throw new Error("invalid_client_metadata");
	}
	for (const uri of args.redirectUris) {
		const url = trustedHttpsUrl(uri);
		if (!url || url.href !== uri) {
			throw new Error("invalid_redirect_uri");
		}
	}
	if (!(reserved || (await quota(ctx, "registration", 30)))) {
		return unavailable;
	}
	return { ok: true } as const;
}
const registrationValidator = v.object(registrationArgs);
const authorizationValidator = v.object(authorizationArgs);
const tokenValidator = v.object(tokenArgs);

export const registerClient = internalMutation({
	args: { ...registrationArgs, ...admissionArg, clientHash: v.string() },
	handler: async (ctx, args) => {
		checkHash(args.clientHash);
		if (
			args.admission !== undefined &&
			!(await consumeAdmission(ctx, args.admission, {
				operation: "registration",
				...args,
			}))
		) {
			return { error: "invalid_request" } as const;
		}
		const result = await admitRegistration(
			ctx,
			args,
			args.admission !== undefined
		);
		if ("error" in result) {
			return result;
		}
		await ctx.db.insert("mcp_oauth_clients", {
			clientHash: args.clientHash,
			createdAt: Date.now(),
			name: args.name.trim(),
			redirectUris: args.redirectUris,
		});
		return { ok: true } as const;
	},
});

async function validateAuthorization(
	ctx: Ctx | GenericQueryCtx<OAuthModel>,
	args: Infer<typeof authorizationValidator>
) {
	configuredResource(args.resource);
	checkHash(args.clientHash);
	if (
		!args.state ||
		args.state.length > 1024 ||
		CONTROL.test(args.state) ||
		!SECRET.test(args.challenge)
	) {
		throw new Error("invalid_request");
	}
	const redirect = trustedHttpsUrl(args.redirectUri);
	if (
		!redirect ||
		redirect.href !== args.redirectUri ||
		CONTROL.test(args.redirectUri)
	) {
		throw new Error("invalid_request");
	}
	const scopes = parseScopes(args.scope);
	requireAvailableScopes(scopes);
	const client = await ctx.db
		.query("mcp_oauth_clients")
		.withIndex("by_hash", (q) => q.eq("clientHash", args.clientHash))
		.unique();
	if (!client?.redirectUris.includes(args.redirectUri)) {
		return { error: "invalid_request" } as const;
	}
	return { client, scopes };
}

/** Anonymous validation is read-only: no reservations, quotas or pending drafts. */
export const validatePublicAuthorization = internalQuery({
	args: authorizationArgs,
	handler: async (ctx, args) => {
		const result = await validateAuthorization(ctx, args);
		if ("error" in result) {
			throw new Error(result.error);
		}
		return null;
	},
});

async function admitAuthorization(
	ctx: Ctx,
	args: Infer<typeof authorizationValidator>
) {
	const user = await requireExistingWebUser(ctx);
	const validated = await validateAuthorization(ctx, args);
	if ("error" in validated) {
		return validated;
	}
	if (
		!(
			(await quota(
				ctx,
				authorizationQuotaKey(user._id),
				AUTHORIZATIONS_PER_USER
			)) &&
			(await quota(ctx, "authenticated-authorization", REQUESTS_PER_MINUTE))
		)
	) {
		return unavailable;
	}
	return validated;
}

export const beginAuthorization = internalMutation({
	args: { ...authorizationArgs, ...admissionArg, requestHash: v.string() },
	handler: async (ctx, args) => {
		checkHash(args.requestHash);
		if (
			args.admission !== undefined &&
			!(await consumeAdmission(ctx, args.admission, {
				operation: "authorization",
				...args,
			}))
		) {
			return { error: "invalid_request" } as const;
		}
		const owner =
			args.admission === undefined
				? undefined
				: await requireExistingWebUser(ctx);
		// The no-receipt path is internal-only, retained for opaque fixtures.
		// Remotely callable actions always reserve with a verified owner first.
		const result = await validateAuthorization(ctx, args);
		if ("error" in result) {
			return result;
		}
		await ctx.db.insert("mcp_oauth_requests", {
			challenge: args.challenge,
			clientId: result.client._id,
			expiresAt: Date.now() + REQUEST_TTL_MS,
			redirectUri: args.redirectUri,
			requestHash: args.requestHash,
			resource: args.resource,
			scopes: result.scopes,
			state: args.state,
			userId: owner?._id,
		});
		return { ok: true } as const;
	},
});

function requireAvailableScopes(scopes: readonly string[]): void {
	if (!validScopeGrant(scopes)) {
		throw new Error("invalid_scope");
	}
	if (scopes.includes(HIGH_IMPACT_SCOPE) && !highImpactEnabled()) {
		throw new Error("temporarily_unavailable");
	}
}

function isValidTimezone(value: string): boolean {
	try {
		validateTimezone(value);
		return true;
	} catch {
		return false;
	}
}

async function boundRequest(ctx: Ctx, pendingHash: string) {
	requireMcpConfig();
	checkHash(pendingHash);
	const user = await requireExistingWebUser(ctx);
	const request = await ctx.db
		.query("mcp_oauth_requests")
		.withIndex("by_hash", (q) => q.eq("requestHash", pendingHash))
		.unique();
	if (
		!request ||
		request.completedAt !== undefined ||
		request.expiresAt <= Date.now() ||
		request.resource !== requireMcpConfig().resource ||
		(request.userId !== undefined && request.userId !== user._id)
	) {
		throw new Error("INVALID_AUTHORIZATION_REQUEST");
	}
	if (request.userId === undefined) {
		await ctx.db.patch(request._id, { userId: user._id });
	}
	return { request, user };
}

export const inspectAuthorization = internalMutation({
	args: { requestHash: v.string() },
	handler: async (ctx, args) => {
		const { request } = await boundRequest(ctx, args.requestHash);
		requireAvailableScopes(request.scopes);
		const client = await ctx.db.get(request.clientId);
		if (!client?.redirectUris.includes(request.redirectUri)) {
			throw new Error("INVALID_AUTHORIZATION_REQUEST");
		}
		return {
			clientName: client.name,
			expiresAt: request.expiresAt,
			redirectUri: request.redirectUri,
			requestedScopes: request.scopes,
			resource: request.resource,
		};
	},
});

const consentArgs = {
	permissions: v.optional(connectionPermissionsValidator),
	requestHash: v.string(),
	timezone: v.optional(v.string()),
};
async function prepareConsent(
	ctx: Ctx,
	args: {
		requestHash: string;
		timezone?: string;
		deny: boolean;
		allowWrite?: boolean;
		allowHighImpact?: boolean;
		permissions?: ConnectionPermissions;
	}
) {
	const { request, user } = await boundRequest(ctx, args.requestHash);
	if (!args.deny) {
		requireAvailableScopes(request.scopes);
		if (
			args.allowHighImpact &&
			!(args.allowWrite && request.scopes.includes(HIGH_IMPACT_SCOPE))
		) {
			throw new Error("invalid_scope");
		}
	}
	if (args.timezone !== undefined && !isValidTimezone(args.timezone)) {
		throw new Error("INVALID_TIMEZONE");
	}
	const client = await ctx.db.get(request.clientId);
	if (!client?.redirectUris.includes(request.redirectUri)) {
		throw new Error("INVALID_AUTHORIZATION_REQUEST");
	}
	if (!args.deny) {
		const active = await ctx.db
			.query("mcp_connections")
			.withIndex("by_userId_revokedAt_expiresAt", (q) =>
				q
					.eq("userId", user._id)
					.eq("revokedAt", undefined)
					.gt("expiresAt", Date.now())
			)
			.take(MAX_ACTIVE_CONNECTIONS);
		if (active.length >= MAX_ACTIVE_CONNECTIONS) {
			throw new Error("CONNECTION_LIMIT_REACHED");
		}
	}
	const scopes = [READ_SCOPE];
	if (args.allowWrite && request.scopes.includes(WRITE_SCOPE)) {
		scopes.push(WRITE_SCOPE);
	}
	if (args.allowHighImpact) {
		scopes.push(HIGH_IMPACT_SCOPE);
	}
	const permissions = args.deny
		? legacyPermissions([READ_SCOPE])
		: validatePermissions(
				args.permissions ?? legacyPermissions(scopes),
				scopes
			);
	return { permissions, request, scopes, user };
}
export const preflightConsent = internalMutation({
	args: {
		...consentArgs,
		allowHighImpact: v.optional(v.boolean()),
		allowWrite: v.optional(v.boolean()),
	},
	handler: async (ctx, args) => {
		await prepareConsent(ctx, { ...args, deny: false });
		return null;
	},
});
export const completeAuthorization = internalMutation({
	args: {
		...consentArgs,
		allowHighImpact: v.optional(v.boolean()),
		allowWrite: v.boolean(),
		codeHash: v.optional(v.string()),
		deny: v.boolean(),
	},
	handler: async (ctx, args) => {
		const { request, user, scopes, permissions } = await prepareConsent(
			ctx,
			args
		);
		if (!args.deny) {
			if (!args.codeHash) {
				throw new Error("invalid_request");
			}
			checkHash(args.codeHash);
			const now = Date.now();
			const timezone =
				args.timezone === undefined
					? undefined
					: new Intl.DateTimeFormat("en", {
							timeZone: args.timezone,
						}).resolvedOptions().timeZone;
			if (timezone !== undefined && timezone !== user.timezone) {
				// Explicit web consent may save a preference even for a read-only MCP
				// grant. This is never a side effect of a read tool or host guess.
				await ctx.db.patch(user._id, {
					mcpPreferencesRevision: (user.mcpPreferencesRevision ?? 1) + 1,
					timezone,
				});
			}
			const connectionId = await ctx.db.insert("mcp_connections", {
				clientId: request.clientId,
				createdAt: now,
				// An abandoned code does not occupy an active grant for 30 days.
				expiresAt: now + CODE_TTL_MS,
				permissions,
				permissionsRevision: 1,
				rateCount: 0,
				rateWindowStart: now,
				resource: request.resource,
				scopes: parseScopes(scopes.join(" ")),
				timezone,
				userId: user._id,
			});
			await ctx.db.insert("mcp_oauth_codes", {
				challenge: request.challenge,
				codeHash: args.codeHash,
				connectionId,
				expiresAt: now + CODE_TTL_MS,
				redirectUri: request.redirectUri,
			});
		}
		await ctx.db.patch(request._id, { completedAt: Date.now() });
		return { redirectUri: request.redirectUri, state: request.state };
	},
});

async function isLiveConnection(
	ctx: Ctx,
	connection: OAuthModel["mcp_connections"]["document"]
): Promise<boolean> {
	if (
		connection.expiresAt <= Date.now() ||
		connection.revokedAt !== undefined ||
		!validScopeGrant(connection.scopes)
	) {
		return false;
	}
	const user = await ctx.db.get(connection.userId);
	return user !== null && user.deletedAt === undefined;
}

function matchesCodeExchange(
	code: OAuthModel["mcp_oauth_codes"]["document"],
	redirectUris: string[],
	args: { redirectUri?: string; challenge?: string; scope?: string }
): boolean {
	return (
		args.redirectUri === code.redirectUri &&
		redirectUris.includes(code.redirectUri) &&
		args.challenge === code.challenge &&
		args.scope === undefined
	);
}

function exchangeScopes(
	connection: OAuthModel["mcp_connections"]["document"],
	refresh: OAuthModel["mcp_oauth_tokens"]["document"] | null,
	scope?: string
) {
	const previousScopes = refresh?.scopes ?? connection.scopes;
	const scopes = scope === undefined ? previousScopes : parseScopes(scope);
	if (
		!(validScopeGrant(previousScopes) && validScopeGrant(scopes)) ||
		scopes.some(
			(value) =>
				!(previousScopes.includes(value) && connection.scopes.includes(value))
		)
	) {
		return null;
	}
	return scopes;
}

async function tokenCredential(ctx: Ctx, args: Infer<typeof tokenValidator>) {
	const code =
		args.grantType === "authorization_code"
			? await ctx.db
					.query("mcp_oauth_codes")
					.withIndex("by_hash", (q) => q.eq("codeHash", args.credentialHash))
					.unique()
			: null;
	const refresh =
		args.grantType === "refresh_token"
			? await ctx.db
					.query("mcp_oauth_tokens")
					.withIndex("by_hash", (q) => q.eq("tokenHash", args.credentialHash))
					.unique()
			: null;
	const credential = code ?? refresh;
	if (!credential || refresh?.kind === "access") {
		return null;
	}
	return { code, credential, refresh };
}

async function admitToken(
	ctx: Ctx,
	args: Infer<typeof tokenValidator>,
	reserved = false
) {
	configuredResource(args.resource);
	checkHash(args.credentialHash);
	checkHash(args.clientHash);
	const client = await ctx.db
		.query("mcp_oauth_clients")
		.withIndex("by_hash", (q) => q.eq("clientHash", args.clientHash))
		.unique();
	if (!client) {
		return (await quota(ctx, "unknown-token-attempts", 600))
			? invalidGrant
			: unavailable;
	}
	// Attempts are not valid-token reservations. A single known client cannot
	// burn another client's global budget using random credentials.
	if (!(reserved || (await quota(ctx, `token-attempts:${client._id}`, 120)))) {
		return unavailable;
	}
	const reject = async (
		error: "invalid_grant" | "invalid_scope" = "invalid_grant"
	) =>
		(await quota(ctx, "invalid-token-attempts", 600)) ? { error } : unavailable;
	const found = await tokenCredential(ctx, args);
	if (!found) {
		return await reject();
	}
	const { code, refresh, credential } = found;
	const connection = await ctx.db.get(credential.connectionId);
	if (
		!connection ||
		connection.clientId !== client._id ||
		connection.resource !== args.resource
	) {
		return await reject();
	}
	if (code && !matchesCodeExchange(code, client.redirectUris, args)) {
		return await reject();
	}
	// Commit revocation by returning an error, not throwing (which rolls back).
	if (credential.consumedAt !== undefined) {
		await ctx.db.patch(connection._id, {
			revokedAt: connection.revokedAt ?? Date.now(),
		});
		return await reject();
	}
	if (
		credential.expiresAt <= Date.now() ||
		!(await isLiveConnection(ctx, connection))
	) {
		return await reject();
	}
	const scopes = exchangeScopes(connection, refresh, args.scope);
	if (!scopes) {
		return await reject("invalid_scope");
	}
	if (
		!(
			reserved ||
			((await quota(ctx, `token:${client._id}`, 60)) &&
				(await quota(ctx, "token", 300)))
		)
	) {
		return unavailable;
	}
	return { connection, credential, scopes };
}

/** Reserve quota before calling Node entropy. No public admission writes or IP trust. */
export const preflight = internalMutation({
	args: { request: preflightArgs },
	handler: async (ctx, { request: args }): Promise<AdmissionResult> => {
		let result:
			| Awaited<ReturnType<typeof admitRegistration>>
			| Awaited<ReturnType<typeof admitAuthorization>>
			| Awaited<ReturnType<typeof admitToken>>;
		switch (args.operation) {
			case "registration":
				result = await admitRegistration(ctx, args);
				break;
			case "authorization":
				result = await admitAuthorization(ctx, args);
				break;
			case "token":
				result = await admitToken(ctx, args);
				break;
			default:
				throw new Error("invalid_request");
		}
		if ("error" in result && result.error !== undefined) {
			return { error: result.error };
		}
		// Reclaim abandoned reservations with a bounded indexed read.
		const expired = await ctx.db
			.query("mcp_oauth_admissions")
			.withIndex("by_expiresAt", (q) => q.lte("expiresAt", Date.now()))
			.take(100);
		for (const row of expired) {
			// biome-ignore lint/performance/noAwaitInLoops: Delete expired admissions in this transaction before creating another.
			await ctx.db.delete(row._id);
		}
		const admission = await ctx.db.insert("mcp_oauth_admissions", {
			binding: await admissionBinding(ctx, args),
			expiresAt: Date.now() + ADMISSION_TTL_MS,
		});
		return { admission };
	},
});

export const exchangeToken = internalMutation({
	args: {
		...tokenArgs,
		...admissionArg,
		accessHash: v.string(),
		refreshHash: v.string(),
	},
	handler: async (ctx, args) => {
		checkHash(args.accessHash);
		checkHash(args.refreshHash);
		if (
			args.admission !== undefined &&
			!(await consumeAdmission(ctx, args.admission, {
				operation: "token",
				...args,
			}))
		) {
			return invalidGrant;
		}
		const result = await admitToken(ctx, args, args.admission !== undefined);
		if ("error" in result) {
			return result;
		}
		const { credential, connection, scopes } = result;
		const now = Date.now();
		// Rotation must not extend consent indefinitely after the browser identity disappears.
		const grantExpiresAt = connection.createdAt + REFRESH_TTL_MS;
		if (grantExpiresAt <= now) {
			return invalidGrant;
		}
		const accessExpiresAt = Math.min(now + ACCESS_TTL_MS, grantExpiresAt);
		await ctx.db.patch(credential._id, { consumedAt: now });
		await ctx.db.patch(connection._id, { expiresAt: grantExpiresAt });
		await ctx.db.insert("mcp_oauth_tokens", {
			connectionId: connection._id,
			expiresAt: accessExpiresAt,
			kind: "access",
			scopes,
			tokenHash: args.accessHash,
		});
		await ctx.db.insert("mcp_oauth_tokens", {
			connectionId: connection._id,
			expiresAt: grantExpiresAt,
			kind: "refresh",
			scopes,
			tokenHash: args.refreshHash,
		});
		return { expiresIn: Math.floor((accessExpiresAt - now) / 1000), scopes };
	},
});

export const revokeToken = internalMutation({
	args: { clientHash: v.string(), resource: v.string(), tokenHash: v.string() },
	handler: async (ctx, args) => {
		configuredResource(args.resource);
		checkHash(args.tokenHash);
		checkHash(args.clientHash);
		const token = await ctx.db
			.query("mcp_oauth_tokens")
			.withIndex("by_hash", (q) => q.eq("tokenHash", args.tokenHash))
			.unique();
		if (!token) {
			return null;
		}
		const connection = await ctx.db.get(token.connectionId);
		const client = await ctx.db
			.query("mcp_oauth_clients")
			.withIndex("by_hash", (q) => q.eq("clientHash", args.clientHash))
			.unique();
		if (
			connection &&
			client &&
			connection.clientId === client._id &&
			connection.resource === args.resource &&
			connection.revokedAt === undefined
		) {
			await ctx.db.patch(connection._id, { revokedAt: Date.now() });
		}
		return null;
	},
});

export const verifyAccess = internalMutation({
	args: { resource: v.string(), tokenHash: v.string() },
	handler: async (
		ctx,
		args
	): Promise<
		Infer<typeof principalValidator> | Infer<typeof rateLimitedValidator> | null
	> => {
		const config = loadMcpConfig();
		if (
			!config ||
			args.resource !== config.resource ||
			!HASH.test(args.tokenHash)
		) {
			return null;
		}
		const token = await ctx.db
			.query("mcp_oauth_tokens")
			.withIndex("by_hash", (q) => q.eq("tokenHash", args.tokenHash))
			.unique();
		if (
			token?.kind !== "access" ||
			token.consumedAt !== undefined ||
			token.expiresAt <= Date.now()
		) {
			return null;
		}
		const connection = await ctx.db.get(token.connectionId);
		if (
			!(connection && (await isLiveConnection(ctx, connection))) ||
			connection.resource !== args.resource ||
			!validScopeGrant(token.scopes) ||
			token.scopes.some((scope) => !connection.scopes.includes(scope))
		) {
			return null;
		}
		const fresh = Date.now() >= connection.rateWindowStart + 60_000;
		if (!fresh && connection.rateCount >= REQUESTS_PER_MINUTE) {
			return {
				rateLimited: true as const,
				retryAfterSeconds: Math.max(
					1,
					Math.min(
						60,
						Math.ceil((connection.rateWindowStart + 60_000 - Date.now()) / 1000)
					)
				),
			};
		}
		await ctx.db.patch(connection._id, {
			rateCount: fresh ? 1 : connection.rateCount + 1,
			rateWindowStart: fresh ? Date.now() : connection.rateWindowStart,
		});
		return {
			connectionId: connection._id,
			expiresAt: token.expiresAt,
			scopes: token.scopes,
			userId: connection.userId,
		};
	},
	returns: v.union(principalValidator, rateLimitedValidator, v.null()),
});

// Named refs keep this worktree usable before the parent regenerates api.d.ts.
type OAuthApi = ApiFromModules<{
	oauth: {
		preflight: typeof preflight;
		validatePublicAuthorization: typeof validatePublicAuthorization;
		preflightConsent: typeof preflightConsent;
		registerClient: typeof registerClient;
		beginAuthorization: typeof beginAuthorization;
		inspectAuthorization: typeof inspectAuthorization;
		completeAuthorization: typeof completeAuthorization;
		exchangeToken: typeof exchangeToken;
		revokeToken: typeof revokeToken;
		verifyAccess: typeof verifyAccess;
	};
}>["oauth"];
export const oauthRefs = {
	beginAuthorization: makeFunctionReference<
		"mutation",
		FunctionArgs<OAuthApi["beginAuthorization"]>,
		FunctionReturnType<OAuthApi["beginAuthorization"]>
	>("mcp/oauth:beginAuthorization"),
	completeAuthorization: makeFunctionReference<
		"mutation",
		FunctionArgs<OAuthApi["completeAuthorization"]>,
		FunctionReturnType<OAuthApi["completeAuthorization"]>
	>("mcp/oauth:completeAuthorization"),
	exchangeToken: makeFunctionReference<
		"mutation",
		FunctionArgs<OAuthApi["exchangeToken"]>,
		FunctionReturnType<OAuthApi["exchangeToken"]>
	>("mcp/oauth:exchangeToken"),
	inspectAuthorization: makeFunctionReference<
		"mutation",
		FunctionArgs<OAuthApi["inspectAuthorization"]>,
		FunctionReturnType<OAuthApi["inspectAuthorization"]>
	>("mcp/oauth:inspectAuthorization"),
	preflight: makeFunctionReference<
		"mutation",
		FunctionArgs<OAuthApi["preflight"]>,
		FunctionReturnType<OAuthApi["preflight"]>
	>("mcp/oauth:preflight"),
	preflightConsent: makeFunctionReference<
		"mutation",
		FunctionArgs<OAuthApi["preflightConsent"]>,
		FunctionReturnType<OAuthApi["preflightConsent"]>
	>("mcp/oauth:preflightConsent"),
	registerClient: makeFunctionReference<
		"mutation",
		FunctionArgs<OAuthApi["registerClient"]>,
		FunctionReturnType<OAuthApi["registerClient"]>
	>("mcp/oauth:registerClient"),
	revokeToken: makeFunctionReference<
		"mutation",
		FunctionArgs<OAuthApi["revokeToken"]>,
		FunctionReturnType<OAuthApi["revokeToken"]>
	>("mcp/oauth:revokeToken"),
	validatePublicAuthorization: makeFunctionReference<
		"query",
		FunctionArgs<OAuthApi["validatePublicAuthorization"]>,
		FunctionReturnType<OAuthApi["validatePublicAuthorization"]>
	>("mcp/oauth:validatePublicAuthorization"),
	verifyAccess: makeFunctionReference<
		"mutation",
		FunctionArgs<OAuthApi["verifyAccess"]>,
		FunctionReturnType<OAuthApi["verifyAccess"]>
	>("mcp/oauth:verifyAccess"),
};
export const mintRef = makeFunctionReference<
	"action",
	{ count: number },
	{ secret: string; hash: string }[]
>("mcp/crypto:mintCredentials");

async function requestHash(request: string) {
	if (!SECRET.test(request)) {
		throw new Error("INVALID_AUTHORIZATION_REQUEST");
	}
	return await sha256(request);
}
export const getAuthorizationRequest = actionGeneric({
	args: { request: v.string() },
	handler: async (ctx, args) => {
		if (SECRET.test(args.request)) {
			const display = await ctx.runMutation(oauthRefs.inspectAuthorization, {
				requestHash: await requestHash(args.request),
			});
			return { ...display, request: args.request };
		}
		const authorization = await publicAuthorizationArgs(args.request);
		// Verified issuer + signed azp + existing user, then user/global quotas,
		// all checked transactionally BEFORE Node entropy. No caller identity.
		const admitted = await ctx.runMutation(oauthRefs.preflight, {
			request: {
				operation: "authorization",
				...authorization,
			},
		});
		if ("error" in admitted) {
			throw new Error(admitted.error);
		}
		const [pending] = await ctx.runAction(mintRef, { count: 1 });
		const result = await ctx.runMutation(oauthRefs.beginAuthorization, {
			...authorization,
			admission: admitted.admission,
			requestHash: pending.hash,
		});
		if ("error" in result) {
			throw new Error(result.error);
		}
		const display = await ctx.runMutation(oauthRefs.inspectAuthorization, {
			requestHash: pending.hash,
		});
		return { ...display, request: pending.secret };
	},
});
function consentRedirect(redirectUri: string, state: string): URL {
	const redirect = new URL(redirectUri);
	for (const key of [
		"code",
		"error",
		"error_description",
		"error_uri",
		"state",
		"iss",
	]) {
		redirect.searchParams.delete(key);
	}
	redirect.searchParams.set("state", state);
	redirect.searchParams.set("iss", requireMcpConfig().issuer);
	return redirect;
}

export const approveAuthorization = actionGeneric({
	args: {
		allowHighImpact: v.optional(v.boolean()),
		allowWrite: v.boolean(),
		permissions: v.optional(connectionPermissionsValidator),
		request: v.string(),
		timezone: v.optional(v.string()),
	},
	handler: async (ctx, args) => {
		const hash = await requestHash(args.request);
		await ctx.runMutation(oauthRefs.preflightConsent, {
			allowHighImpact: args.allowHighImpact,
			allowWrite: args.allowWrite,
			permissions: args.permissions,
			requestHash: hash,
			timezone: args.timezone,
		});
		const [code] = await ctx.runAction(mintRef, { count: 1 });
		const result = await ctx.runMutation(oauthRefs.completeAuthorization, {
			allowHighImpact: args.allowHighImpact,
			allowWrite: args.allowWrite,
			codeHash: code.hash,
			deny: false,
			permissions: args.permissions,
			requestHash: hash,
			timezone: args.timezone,
		});
		const redirect = consentRedirect(result.redirectUri, result.state);
		redirect.searchParams.set("code", code.secret);
		return { redirectUrl: redirect.href };
	},
	returns: v.object({ redirectUrl: v.string() }),
});
export const denyAuthorization = actionGeneric({
	args: { request: v.string() },
	handler: async (ctx, args) => {
		const result = await ctx.runMutation(oauthRefs.completeAuthorization, {
			allowWrite: false,
			deny: true,
			requestHash: await requestHash(args.request),
		});
		const redirect = consentRedirect(result.redirectUri, result.state);
		redirect.searchParams.set("error", "access_denied");
		return { redirectUrl: redirect.href };
	},
	returns: v.object({ redirectUrl: v.string() }),
});
