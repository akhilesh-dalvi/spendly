import { createConvexHttpSession } from "./convex-http.js";
import { CliError } from "./errors.js";

export interface ConvexIdentityProof {
	authenticated: boolean;
	backendUserId: string | null;
	currency: string | null;
	identitySubject: string;
	subjectMatchesBackendUser: boolean;
}

export const proveConvexIdentity = async (options: {
	convexUrl: string;
	idToken: string;
}): Promise<ConvexIdentityProof> => {
	const session = createConvexHttpSession(options.convexUrl, options.idToken);
	try {
		return await session.query<ConvexIdentityProof>("cli/v1/auth:identity", {});
	} catch (error) {
		throw CliError.fromCause(
			error,
			"NETWORK_ERROR",
			"Convex rejected the authenticated identity proof",
			{
				retryable: true,
			}
		);
	} finally {
		session.dispose();
	}
};
