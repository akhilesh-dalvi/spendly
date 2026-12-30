"use client";

import type { Route } from "next";
import Link from "next/link";
import { useCallback, useState, useSyncExternalStore } from "react";
import { useAnalyticsConsent } from "@/components/analytics-consent-provider";
import { Button } from "@/components/ui/button";
import {
	hasRejectedBrowserMeasurement,
	subscribeBrowserMeasurement,
} from "@/lib/browser-consent";
import { useAnalyticsChoice } from "@/lib/use-analytics-choice";

type Progress = "asking" | "saving" | "failed" | "shared" | "declined";

/** Asks people who haven't chosen yet. Ignoring it shares nothing. */
export function AnalyticsQuestion() {
	const { undecided } = useAnalyticsConsent();
	const choose = useAnalyticsChoice();
	const hasRejected = useSyncExternalStore(
		subscribeBrowserMeasurement,
		hasRejectedBrowserMeasurement,
		() => false
	);
	const [progress, setProgress] = useState<Progress>("asking");

	const answer = useCallback(
		async (allow: boolean) => {
			setProgress("saving");
			try {
				await choose(allow);
				setProgress(allow ? "shared" : "declined");
			} catch {
				setProgress("failed");
			}
		},
		[choose]
	);
	const share = useCallback(async () => await answer(true), [answer]);
	const decline = useCallback(async () => await answer(false), [answer]);

	// A no given in the banner already answers this.
	if (progress === "asking" && (!undecided || hasRejected)) {
		return null;
	}
	const isAnswered = progress === "shared" || progress === "declined";
	return (
		<section
			aria-labelledby="analytics-question"
			className="border-t px-5 py-7 text-center sm:px-10"
		>
			<h2 className="font-semibold" id="analytics-question">
				Help make Spendly better?
			</h2>
			{isAnswered ? null : (
				<>
					<p className="mx-auto mt-1 max-w-lg text-pretty text-muted-foreground text-sm leading-6">
						Share which features you use on the web, in the CLI and with AI
						agents, so we know what to improve. This never includes your
						amounts, balances, notes or names.
					</p>
					<div className="mx-auto mt-4 grid max-w-xs grid-cols-2 gap-3">
						<Button
							disabled={progress === "saving"}
							onClick={share}
							variant="outline"
						>
							Share usage
						</Button>
						<Button
							disabled={progress === "saving"}
							onClick={decline}
							variant="outline"
						>
							No thanks
						</Button>
					</div>
				</>
			)}
			<p aria-live="polite" className="mt-2 text-sm empty:hidden">
				{progress === "shared" ? "Thanks, sharing is on." : null}
				{progress === "declined" ? "Okay, sharing is off." : null}
				{progress === "failed"
					? "Your choice couldn’t be saved. Try again."
					: null}
			</p>
			<p className="mt-3 text-muted-foreground text-xs">
				Change this any time in Settings.{" "}
				<Link
					className="underline underline-offset-4 hover:text-foreground"
					href={"/privacy" as Route}
					rel="noopener noreferrer"
					target="_blank"
				>
					Privacy Policy
				</Link>
			</p>
		</section>
	);
}
