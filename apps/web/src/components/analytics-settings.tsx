"use client";

import { useAuth } from "@clerk/nextjs";
import { api } from "@spendly/backend/convex/_generated/api";
import { ANALYTICS_NOTICE_VERSION } from "@spendly/backend/convex/domain/analyticsPolicy";
import { useConvex, useMutation } from "convex/react";
import type { Route } from "next";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useAnalyticsConsent } from "@/components/analytics-consent-provider";
import { SettingsRow } from "@/components/settings-row";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
	type DeletionObservation,
	observeAnalyticsDeletion,
} from "@/lib/analytics-deletion-subscription";
import {
	allowBrowserMeasurement,
	readBrowserMeasurement,
	rejectBrowserMeasurement,
} from "@/lib/browser-consent";

type Consent = ReturnType<typeof useAnalyticsConsent>;

/** The one thing worth saying about the choice, or nothing when it is clear. */
function getStatus(
	consent: Consent,
	deletion: DeletionObservation
): string | null {
	const deletionStatus =
		deletion.state === "ready" ? deletion.value.status : undefined;
	if (deletionStatus === "pending") {
		return "Deleting your analytics data. Sharing stays off until it’s done.";
	}
	if (deletionStatus === "blocked") {
		return "Your analytics data isn’t deleted yet. Sharing stays off until it is. Try deleting it again later.";
	}
	if (consent.userFailed) {
		return "Your choice couldn’t be loaded. Reload the page to try again.";
	}
	if (!consent.userReady) {
		return "Loading your choice…";
	}
	if (consent.userAllowed) {
		return null;
	}
	if (!consent.enabled) {
		return "Sharing isn’t available right now.";
	}
	if (deletion.state === "unavailable") {
		return "Sharing can’t be turned on right now. Try again later.";
	}
	return deletionStatus === "complete"
		? "Your analytics data was deleted."
		: null;
}

/** This browser keeps its own choice, which can differ from the account's. */
function getBrowserDifference(consent: Consent) {
	if (
		!(consent.enabled && consent.userReady) ||
		consent.userAllowed === consent.browserAllowed
	) {
		return null;
	}
	return consent.userAllowed
		? { action: "Include it", text: "This browser isn’t included." }
		: {
				action: "Stop",
				text: "Visits while signed out are still shared from this browser.",
			};
}

export function AnalyticsSettings() {
	const consent = useAnalyticsConsent();
	const { userId } = useAuth();
	const convex = useConvex();
	const record = useMutation(api.consent.record);
	const withdraw = useMutation(api.consent.withdraw);
	const requestDeletion = useMutation(api.analyticsDeletion.request);
	const [pending, setPending] = useState(false);
	const [dialogSubject, setDialogSubject] = useState<string | null>(null);
	const [deletion, setDeletion] = useState<{
		subject: string;
		observation: DeletionObservation;
	} | null>(null);
	useEffect(() => {
		setDeletion(null);
		if (!userId) {
			return;
		}
		return observeAnalyticsDeletion(
			() => convex.watchQuery(api.analyticsDeletion.get, {}),
			(nextObservation) =>
				setDeletion({ observation: nextObservation, subject: userId })
		);
	}, [convex, userId]);
	const observation: DeletionObservation =
		deletion && deletion.subject === userId
			? deletion.observation
			: { state: "loading" };
	const deletionBlocked =
		observation.state !== "ready" ||
		observation.value.status === "pending" ||
		observation.value.status === "blocked";

	const erase = useCallback(async () => {
		if (!userId || dialogSubject !== userId) {
			toast.error("Account changed. Open the confirmation again.");
			return;
		}
		const subject = userId;
		setPending(true);
		// Do not display a prior completed request as completion of this new request.
		setDeletion({ observation: { state: "loading" }, subject });
		consent.stop();
		try {
			await rejectBrowserMeasurement();
			await requestDeletion({ expectedSubject: subject });
			// Accepted is not completed: only the server's status can confirm erasure.
			toast.success("Deletion requested. Settings shows when it’s done.");
		} catch {
			setDeletion({ observation: { state: "unavailable" }, subject });
			toast.error(
				"Your analytics data wasn’t deleted. Sharing is off in this browser. Try again."
			);
		} finally {
			setPending(false);
		}
	}, [consent, dialogSubject, requestDeletion, userId]);

	const save = useCallback(
		async (allow: boolean) => {
			setPending(true);
			if (!allow) {
				// Stop locally before waiting for the server; do not revoke authentication.
				consent.stop();
			}
			try {
				if (!userId) {
					throw new Error("Signed-in preference subject is unavailable");
				}
				if (allow) {
					// Snapshot the already-observed grant generation at the actual click.
					// Do not refresh it asynchronously and relabel a stale queued choice.
					const state = convex
						.watchQuery(api.consent.get, {})
						.localQueryResult();
					if (!state || state.subject !== userId) {
						throw new Error("Signed-in preference is unresolved");
					}
					await record({
						decision: "granted",
						expectedGeneration: state.generation ?? 0,
						expectedSubject: userId,
						noticeVersion: ANALYTICS_NOTICE_VERSION,
					});
					// Only once the account's choice is saved, so a failure shares nothing.
					await allowBrowserMeasurement();
				} else {
					await rejectBrowserMeasurement();
					await withdraw({ expectedSubject: userId });
				}
				toast.success(allow ? "Sharing turned on" : "Sharing turned off");
			} catch {
				toast.error(
					allow
						? "Sharing couldn’t be turned on. Try again."
						: "Sharing is off in this browser only. Try again to turn it off everywhere."
				);
			} finally {
				setPending(false);
			}
		},
		[consent, convex, record, userId, withdraw]
	);

	/** Gives this browser the same choice as the account. */
	const matchBrowser = useCallback(async () => {
		const include = consent.userAllowed;
		setPending(true);
		await (include ? allowBrowserMeasurement() : rejectBrowserMeasurement());
		setPending(false);
		// A browser that blocks storage cannot keep the choice.
		if (readBrowserMeasurement() === include) {
			toast.success(
				include ? "This browser is included" : "Sharing stopped in this browser"
			);
		} else {
			toast.error("This browser couldn’t be changed. Try again.");
		}
	}, [consent.userAllowed]);
	const turnOff = useCallback(async () => await save(false), [save]);
	const changeDialog = useCallback(
		(open: boolean) => setDialogSubject(open ? (userId ?? null) : null),
		[userId]
	);

	const status = getStatus(consent, observation);
	const browserDifference = getBrowserDifference(consent);
	const canTurnOn = consent.enabled && consent.userReady && !deletionBlocked;
	return (
		<SettingsRow
			control={
				consent.userFailed ? (
					// The choice is unknown, but turning it off must still be possible.
					<Button
						disabled={pending || !userId}
						onClick={turnOff}
						size="sm"
						variant="outline"
					>
						Turn off
					</Button>
				) : (
					<Switch
						aria-describedby="settings-analytics-description"
						aria-labelledby="settings-analytics-label"
						checked={consent.userAllowed}
						disabled={pending || !userId || !(consent.userAllowed || canTurnOn)}
						onCheckedChange={save}
					/>
				)
			}
			description="Share which features you use on the web, in the CLI and with AI agents. This never includes your amounts, balances, notes or names."
			id="settings-analytics"
			title="Help improve Spendly"
		>
			<p aria-live="polite" className="empty:hidden">
				{status}
			</p>
			{browserDifference ? (
				<p>
					{browserDifference.text}{" "}
					<Button
						className="h-auto p-0 align-baseline underline"
						disabled={pending}
						onClick={matchBrowser}
						size="sm"
						variant="link"
					>
						{browserDifference.action}
					</Button>
				</p>
			) : null}
			<div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
				<Link
					className="text-muted-foreground underline underline-offset-4 hover:text-foreground"
					href={"/privacy" as Route}
				>
					Privacy Policy
				</Link>
				<AlertDialog onOpenChange={changeDialog}>
					<AlertDialogTrigger asChild>
						<Button
							className="h-auto p-0 text-destructive"
							disabled={pending || !userId}
							size="sm"
							variant="link"
						>
							Delete analytics data
						</Button>
					</AlertDialogTrigger>
					<AlertDialogContent>
						<AlertDialogHeader>
							<AlertDialogTitle>Delete analytics data?</AlertDialogTitle>
							<AlertDialogDescription>
								This permanently deletes the analytics linked to your account
								and turns sharing off. Your expenses and your account stay.
							</AlertDialogDescription>
						</AlertDialogHeader>
						<AlertDialogFooter>
							<AlertDialogCancel>Cancel</AlertDialogCancel>
							<AlertDialogAction
								disabled={pending || !userId || dialogSubject !== userId}
								onClick={erase}
								variant="destructive"
							>
								Delete data
							</AlertDialogAction>
						</AlertDialogFooter>
					</AlertDialogContent>
				</AlertDialog>
			</div>
		</SettingsRow>
	);
}
