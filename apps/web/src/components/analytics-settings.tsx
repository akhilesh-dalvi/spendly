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
import {
	Card,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import {
	type DeletionObservation,
	deletionStatusText,
	observeAnalyticsDeletion,
} from "@/lib/analytics-deletion-subscription";
import {
	rejectBrowserMeasurement,
	showBrowserPreferences,
} from "@/lib/browser-consent";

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
			toast.success(
				"Analytics deletion requested. Check the status for completion."
			);
		} catch {
			setDeletion({ observation: { state: "unavailable" }, subject });
			toast.error(
				"Browser analytics is off here. Analytics deletion could not be requested; retry when the server is available."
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
				} else {
					await rejectBrowserMeasurement();
					await withdraw({ expectedSubject: userId });
				}
				toast.success(
					allow
						? "Signed-in analytics allowed"
						: "Signed-in analytics withdrawn"
				);
			} catch {
				toast.error(
					allow
						? "Could not allow signed-in analytics. Please retry."
						: "Browser analytics is off here. Signed-in withdrawal failed; retry to stop CLI and other devices."
				);
			} finally {
				setPending(false);
			}
		},
		[consent, convex, record, userId, withdraw]
	);

	const allowAnalytics = useCallback(async () => await save(true), [save]);
	const withdrawAnalytics = useCallback(async () => await save(false), [save]);
	const changeDialog = useCallback(
		(open: boolean) => setDialogSubject(open ? (userId ?? null) : null),
		[userId]
	);

	let status = consent.enabled
		? "Loading signed-in preference…"
		: "Browser capture is disabled. Loading signed-in preference…";
	if (consent.userReady) {
		status = consent.userAllowed
			? "Signed-in analytics is allowed."
			: "Signed-in analytics is off.";
	}
	return (
		<Card>
			<CardHeader>
				<CardTitle>Product analytics</CardTitle>
				<CardDescription>
					Allow product analytics to help improve Spendly. Signed-in usage
					includes successful web, CLI, and agent operations. We do not collect
					expense amounts, balances, notes, names, or raw URLs. Analytics is
					optional and never changes expense tracking.
				</CardDescription>
			</CardHeader>
			<CardContent className="flex flex-col gap-3">
				<p aria-live="polite" className="text-sm">
					{status}
				</p>
				{!consent.enabled && (
					<p className="text-muted-foreground text-sm">
						Browser capture is disabled on this deployment. You can still
						withdraw signed-in analytics or request analytics deletion.
					</p>
				)}
				<p className="text-muted-foreground text-sm">
					Browser measurement is {consent.browserAllowed ? "allowed" : "off"} on
					this device. Signed-in browser tracking requires both choices. A
					browser-only grant does not permit CLI or agent analytics. Withdrawal
					stops future collection, not deletion of already-collected data.
				</p>
				<Link className="text-sm underline" href={"/privacy" as Route}>
					Read the privacy notice
				</Link>
				<p aria-live="polite" className="text-sm">
					{deletionStatusText(observation)}
				</p>
				{consent.enabled ? (
					<Button onClick={showBrowserPreferences} variant="outline">
						Browser privacy preferences
					</Button>
				) : null}
			</CardContent>
			<CardFooter className="flex flex-wrap gap-2">
				<Button
					disabled={
						pending ||
						!consent.enabled ||
						!consent.userReady ||
						consent.userAllowed ||
						deletionBlocked
					}
					onClick={allowAnalytics}
					variant="outline"
				>
					Allow signed-in analytics
				</Button>
				<Button
					disabled={pending || !userId}
					onClick={withdrawAnalytics}
					variant="outline"
				>
					Withdraw signed-in analytics
				</Button>
				<AlertDialog onOpenChange={changeDialog}>
					<AlertDialogTrigger asChild>
						<Button disabled={pending || !userId} variant="destructive">
							Delete analytics data
						</Button>
					</AlertDialogTrigger>
					<AlertDialogContent>
						<AlertDialogHeader>
							<AlertDialogTitle>Delete analytics data?</AlertDialogTitle>
							<AlertDialogDescription>
								This permanently erases this signed-in user's analytics,
								including linked vendor identities and events. It does not
								delete expenses, financial data, or your Clerk account. Browser
								analytics stops here immediately; future capture and new grants
								are blocked until server erasure completes. Requests already
								dispatched cannot be recalled. Withdrawal alone does not erase
								past data.
							</AlertDialogDescription>
						</AlertDialogHeader>
						<AlertDialogFooter>
							<AlertDialogCancel>Cancel</AlertDialogCancel>
							<AlertDialogAction
								disabled={pending || !userId || dialogSubject !== userId}
								onClick={erase}
								variant="destructive"
							>
								Confirm analytics deletion
							</AlertDialogAction>
						</AlertDialogFooter>
					</AlertDialogContent>
				</AlertDialog>
			</CardFooter>
		</Card>
	);
}
