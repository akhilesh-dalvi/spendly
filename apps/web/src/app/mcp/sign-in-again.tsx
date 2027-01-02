"use client";

import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { getSignInAddress } from "../../lib/sign-in-address";

const signIn = () => window.location.assign(getSignInAddress());

/** For a page that was open when the sign-in ended. */
export function SignInAgain() {
	return (
		<Alert>
			<AlertTitle>Sign in to continue</AlertTitle>
			<AlertDescription>
				<p>You’ve been signed out. We’ll bring you back to this request.</p>
				<Button onClick={signIn} size="sm">
					Sign in
				</Button>
			</AlertDescription>
		</Alert>
	);
}
