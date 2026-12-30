"use client";

import { env } from "@spendly/env/web";
import { showBrowserPreferences } from "@/lib/browser-consent";

/** Lets visitors change their analytics choice; signed-in people use Settings. */
export function PrivacyPreferencesButton() {
	if (env.NEXT_PUBLIC_POSTHOG_ENABLED !== true) {
		return null;
	}
	return (
		<button
			className="mx-auto w-fit cursor-pointer text-muted-foreground text-xs underline underline-offset-4 duration-150 hover:text-primary md:mx-0"
			onClick={showBrowserPreferences}
			type="button"
		>
			Privacy preferences
		</button>
	);
}
