"use client";

import { useUser } from "@clerk/nextjs";
import { api } from "@spendly/backend/convex/_generated/api";
import { useAction, useConvex, useConvexAuth } from "convex/react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
	approveAuthorization,
	denyAuthorization,
	getAuthorizationRequest,
} from "../../../lib/mcp-api";
import {
	type ApprovalArgs,
	type AuthorizationDisplay,
	authorizationRedirect,
	parseAuthorizationDisplay,
	safeMcpError,
} from "../../../lib/mcp-linking";
import { LinkError } from "../link-error";
import { ConsentForm } from "./consent-form";

export function AuthorizeClient({ request }: { request: string }) {
	const { user } = useUser();
	const { isAuthenticated, isLoading } = useConvexAuth();
	const convex = useConvex();
	const inspect = useAction(getAuthorizationRequest);
	const approve = useAction(approveAuthorization);
	const deny = useAction(denyAuthorization);
	const [display, setDisplay] = useState<AuthorizationDisplay | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [pending, setPending] = useState(false);
	const deciding = useRef<boolean>(false);

	useEffect(() => {
		if (!isAuthenticated) {
			return;
		}
		let cancelled = false;
		async function load() {
			try {
				const setup = await convex.query(api.users.getOnboardingState, {});
				if (cancelled) {
					return;
				}
				if (!setup) {
					setError(safeMcpError("setup"));
					return;
				}
				const result = parseAuthorizationDisplay(await inspect({ request }));
				if (cancelled) {
					return;
				}
				if (!result) {
					setError(safeMcpError("request"));
					return;
				}
				setDisplay(result);
			} catch {
				if (!cancelled) {
					setError(safeMcpError("request"));
				}
			}
		}
		load();
		return () => {
			cancelled = true;
		};
	}, [convex, inspect, isAuthenticated, request]);

	const decide = useCallback(
		async (args?: ApprovalArgs) => {
			if (!(display && isAuthenticated) || deciding.current) {
				return;
			}
			if (display.expiresAt <= Date.now()) {
				setError(safeMcpError("request"));
				return;
			}
			deciding.current = true;
			setPending(true);
			try {
				const result = args
					? await approve({ ...args, request: display.request })
					: await deny({ request: display.request });
				const redirect = authorizationRedirect(result, display.redirectUri);
				if (!redirect) {
					setError(safeMcpError("decision"));
					return;
				}
				window.location.assign(redirect);
			} catch {
				setError(safeMcpError("decision"));
			} finally {
				// A completed request is single-use. On uncertainty, start a fresh flow.
				setPending(false);
			}
		},
		[approve, deny, display, isAuthenticated]
	);
	const handleDeny = useCallback(() => decide(), [decide]);

	if (isLoading) {
		return <output>Checking your Spendly login…</output>;
	}
	if (!isAuthenticated) {
		return (
			<LinkError message="Your login is unavailable. Reload this page to sign in and return to this link request." />
		);
	}
	if (error) {
		return <LinkError message={error} />;
	}
	if (!display) {
		return <output>Loading the link request…</output>;
	}
	return (
		<ConsentForm
			display={display}
			identity={
				user?.primaryEmailAddress?.emailAddress ??
				user?.fullName ??
				"your Spendly login"
			}
			onAllow={decide}
			onDeny={handleDeny}
			pending={pending}
		/>
	);
}
