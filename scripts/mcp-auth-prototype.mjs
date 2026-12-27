// Non-production auth-boundary model. No Clerk adapter, MCP transport, live
// backend, or public route is installed by this prototype. The injected verifier
// represents trusted server-side OAuth verification, not client-supplied claims.

const READ_SCOPE = "spendly:read";
const WRITE_SCOPE = "spendly:write";
const BEARER_PATTERN = /^Bearer ([^\s]+)$/u;

const respond = (status, code, resource, context) => {
	const headers = { "Content-Type": "application/json" };
	if (status === 401 || status === 403) {
		headers["WWW-Authenticate"] =
			`Bearer resource_metadata="${resource.origin}/.well-known/oauth-protected-resource", scope="${READ_SCOPE}"`;
	}
	return new Response(JSON.stringify(context ?? { code }), { headers, status });
};

const isVerifiedIdentity = (identity, issuer, resource, now) =>
	identity !== null &&
	typeof identity === "object" &&
	identity.active === true &&
	identity.tokenType === "oauth" &&
	identity.issuer === issuer &&
	identity.resource === resource &&
	typeof identity.subject === "string" &&
	identity.subject.length > 0 &&
	Number.isFinite(identity.expiresAt) &&
	identity.expiresAt > now &&
	Array.isArray(identity.scopes) &&
	identity.scopes.every((scope) => typeof scope === "string");

const isOperationInput = (input) =>
	input !== null &&
	typeof input === "object" &&
	!Array.isArray(input) &&
	Object.keys(input).every((key) => key === "operation");

const operationFailure = (input, scopes, resourceUrl) => {
	if (!isOperationInput(input)) {
		return respond(400, "INVALID_INPUT", resourceUrl);
	}
	const isWriteProbe = input.operation === "write.permission_check";
	if (input.operation !== "context.read" && !isWriteProbe) {
		// A broad write grant cannot activate an unimplemented operation.
		return respond(403, "OPERATION_NOT_ENABLED", resourceUrl);
	}
	if (isWriteProbe && !scopes.includes(WRITE_SCOPE)) {
		return respond(403, "INSUFFICIENT_SCOPE", resourceUrl);
	}
	return null;
};

const invokePrototypeOperation = async ({
	identity,
	isWriteProbe,
	resolveUser,
	readContext,
	resourceUrl,
}) => {
	try {
		const user = await resolveUser(identity.subject);
		if (!user) {
			return respond(409, "ACCOUNT_SETUP_REQUIRED", resourceUrl);
		}
		if (isWriteProbe) {
			// Permission-only dry run: never calls a mutation or enables a writer.
			return respond(200, undefined, resourceUrl, {
				writePermissionVerified: true,
			});
		}
		// No caller-selected user ID, scope, backend function or bearer token
		// reaches the domain callback; production uses internal functions only.
		const context = await readContext(user);
		return respond(200, undefined, resourceUrl, context);
	} catch {
		return respond(503, "BACKEND_UNAVAILABLE", resourceUrl);
	}
};

/**
 * Trusted verifier output is a prototype-normalized shape, NOT the Clerk SDK
 * payload. Production must validate/map the provider's actual token semantics,
 * resource binding and revocation rather than decode and trust bearer JSON.
 * The resource must be proven by provider verification, not filled in from
 * configured expectations merely to satisfy this model's comparison.
 */
export const createPrototypeFacade = ({
	issuer,
	resource,
	verifyAccessToken,
	resolveUser,
	readContext,
	now = () => Date.now() / 1000,
}) => {
	const resourceUrl = new URL(resource);
	if (
		resourceUrl.protocol !== "https:" ||
		new URL(issuer).protocol !== "https:"
	) {
		throw new Error("Prototype issuer and resource must use HTTPS");
	}

	return async (request) => {
		if (request.method !== "POST") {
			return respond(405, "METHOD_NOT_ALLOWED", resourceUrl);
		}
		const bearer = BEARER_PATTERN.exec(
			request.headers.get("Authorization") ?? ""
		);
		if (!bearer || bearer[1].length > 20_000) {
			return respond(401, "AUTHENTICATION_REQUIRED", resourceUrl);
		}

		let identity;
		try {
			identity = await verifyAccessToken(bearer[1]);
		} catch {
			// Provider outages must not become an anonymous or permissive fallback.
			return respond(503, "AUTH_VERIFICATION_UNAVAILABLE", resourceUrl);
		}
		if (!isVerifiedIdentity(identity, issuer, resource, now())) {
			return respond(401, "AUTHENTICATION_REQUIRED", resourceUrl);
		}
		if (!identity.scopes.includes(READ_SCOPE)) {
			return respond(403, "INSUFFICIENT_SCOPE", resourceUrl);
		}

		let input;
		try {
			input = await request.json();
		} catch {
			return respond(400, "INVALID_INPUT", resourceUrl);
		}
		const failure = operationFailure(input, identity.scopes, resourceUrl);
		if (failure) {
			return failure;
		}

		return await invokePrototypeOperation({
			identity,
			isWriteProbe: input.operation === "write.permission_check",
			readContext,
			resolveUser,
			resourceUrl,
		});
	};
};
