"use client";

import { useUser } from "@clerk/nextjs";
import { useConvex, useConvexAuth, useMutation } from "convex/react";
import { CircleCheck, CircleX } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import {
	canDecideHighImpact,
	type HighImpactApprovalView,
	highImpactApprovalError,
	parseHighImpactApproval,
} from "../../../../lib/high-impact-approval";
import {
	approveHighImpact,
	denyHighImpact,
	getHighImpactApproval,
} from "../../../../lib/mcp-api";
import { LinkError } from "../../link-error";
import { ApprovalForm } from "./approval-form";

export function ApprovalClient({ operationId }: { operationId: string }) {
	const { user } = useUser();
	const { isAuthenticated, isLoading } = useConvexAuth();
	const convex = useConvex();
	const approve = useMutation(approveHighImpact);
	const deny = useMutation(denyHighImpact);
	const [loaded, setLoaded] = useState<{
		ownerId: string;
		view: HighImpactApprovalView;
	} | null>(null);
	const [failed, setFailed] = useState(false);
	const [pending, setPending] = useState(false);
	const [decision, setDecision] = useState<"approve" | "deny" | null>(null);
	const [expired, setExpired] = useState(false);
	const deciding = useRef<boolean>(false);
	const ownerId = user?.id;

	useEffect(() => {
		if (!(isAuthenticated && ownerId)) {
			return;
		}
		let cancelled = false;
		async function load(authenticatedOwnerId: string) {
			try {
				const view = parseHighImpactApproval(
					await convex.mutation(getHighImpactApproval, { operationId }),
					operationId
				);
				if (cancelled) {
					return;
				}
				if (!view) {
					setFailed(true);
					return;
				}
				setLoaded({ ownerId: authenticatedOwnerId, view });
			} catch {
				if (!cancelled) {
					setFailed(true);
				}
			}
		}
		load(ownerId);
		return () => {
			cancelled = true;
		};
	}, [convex, isAuthenticated, operationId, ownerId]);

	useEffect(() => {
		if (!loaded) {
			return;
		}
		const timer = setTimeout(
			() => setExpired(true),
			Math.max(0, loaded.view.preparedExpiresAt - Date.now())
		);
		return () => clearTimeout(timer);
	}, [loaded]);

	const decide = useCallback(
		async (next: "approve" | "deny") => {
			if (
				!(isAuthenticated && loaded && loaded.ownerId === ownerId) ||
				deciding.current
			) {
				return;
			}
			if (!canDecideHighImpact(loaded.view)) {
				setFailed(true);
				return;
			}
			deciding.current = true;
			setPending(true);
			try {
				const args = {
					operationId: loaded.view.operationId,
					snapshotHash: loaded.view.snapshotHash,
				};
				const result =
					next === "approve" ? await approve(args) : await deny(args);
				if (result?.accepted !== true) {
					setFailed(true);
					return;
				}
				setDecision(next);
			} catch {
				setFailed(true);
			} finally {
				// On uncertainty do not retry, fetch a replacement hash, or downgrade permissions.
				setPending(false);
			}
		},
		[approve, deny, isAuthenticated, loaded, ownerId]
	);

	if (isLoading) {
		return <output>Checking your Spendly login…</output>;
	}
	if (!(isAuthenticated && user)) {
		return (
			<LinkError message="Sign in to Spendly and reopen this approval link. An AI connection token cannot approve an operation." />
		);
	}
	if (failed) {
		return <LinkError message={highImpactApprovalError()} />;
	}
	if (!loaded || loaded.ownerId !== ownerId) {
		return (
			<Skeleton
				aria-label="Loading the operation preview"
				className="mx-auto h-56 w-full max-w-2xl"
			/>
		);
	}
	if (decision) {
		const approved = decision === "approve";
		return (
			<Alert className="mx-auto max-w-2xl">
				{approved ? <CircleCheck /> : <CircleX />}
				<AlertTitle>
					{approved ? "Approval recorded" : "Request declined"}
				</AlertTitle>
				<AlertDescription>
					No operation was applied here.{" "}
					{approved
						? "Return to your AI app to finish this request before approval expires. Don’t start it again."
						: "Return to your AI app to check the request."}
				</AlertDescription>
			</Alert>
		);
	}
	if (expired || !canDecideHighImpact(loaded.view)) {
		return <LinkError message={highImpactApprovalError()} />;
	}
	return (
		<ApprovalForm onDecision={decide} pending={pending} view={loaded.view} />
	);
}
