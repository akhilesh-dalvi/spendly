"use client";

import { useUser } from "@clerk/nextjs";
import { api } from "@spendly/backend/convex/_generated/api";
import { resolvePreferredCurrency } from "@spendly/backend/convex/domain/currencies";
import { useConvex, useConvexAuth, useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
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

const isCurrencyConflict = (error: unknown) => {
	const data: unknown = error instanceof ConvexError ? error.data : null;
	return (
		data !== null &&
		typeof data === "object" &&
		"code" in data &&
		data.code === "PREFERRED_CURRENCY_CHANGED"
	);
};

const differsFromPreference = (
	prepared: string | undefined,
	preferred: string | undefined
) => prepared !== undefined && prepared !== resolvePreferredCurrency(preferred);

function DecisionNotice({ decision }: { decision: "approve" | "deny" }) {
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

export function ApprovalClient({ operationId }: { operationId: string }) {
	const { user } = useUser();
	const { isAuthenticated, isLoading } = useConvexAuth();
	const convex = useConvex();
	const profile = useQuery(api.users.get, isAuthenticated ? {} : "skip");
	const approve = useMutation(approveHighImpact);
	const deny = useMutation(denyHighImpact);
	const [loaded, setLoaded] = useState<{
		ownerId: string;
		view: HighImpactApprovalView;
	} | null>(null);
	const [failure, setFailure] = useState<"currency" | "unavailable" | null>(
		null
	);
	const [pending, setPending] = useState(false);
	const [decision, setDecision] = useState<"approve" | "deny" | null>(null);
	const [expired, setExpired] = useState(false);
	const deciding = useRef<boolean>(false);
	const ownerId = user?.id;
	const preparedCurrency = loaded?.view.preparedCurrency;
	const waitingForCurrency =
		preparedCurrency !== undefined && profile === undefined;
	const staleCurrency =
		loaded?.ownerId === ownerId &&
		Boolean(profile) &&
		differsFromPreference(preparedCurrency, profile?.currency);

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
					setFailure("unavailable");
					return;
				}
				setLoaded({ ownerId: authenticatedOwnerId, view });
			} catch (error) {
				if (!cancelled) {
					setFailure(isCurrencyConflict(error) ? "currency" : "unavailable");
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
				deciding.current ||
				staleCurrency ||
				waitingForCurrency
			) {
				return;
			}
			if (!canDecideHighImpact(loaded.view)) {
				setFailure("unavailable");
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
					const changed =
						result && "currencyChanged" in result && result.currencyChanged;
					setFailure(changed ? "currency" : "unavailable");
					return;
				}
				setDecision(next);
			} catch {
				setFailure("unavailable");
			} finally {
				// On uncertainty do not retry, fetch a replacement hash, or downgrade permissions.
				setPending(false);
			}
		},
		[
			approve,
			deny,
			isAuthenticated,
			loaded,
			ownerId,
			staleCurrency,
			waitingForCurrency,
		]
	);

	if (isLoading) {
		return <output>Checking your Spendly login…</output>;
	}
	if (!(isAuthenticated && user)) {
		return (
			<LinkError message="Sign in to Spendly and reopen this approval link. An AI connection token cannot approve an operation." />
		);
	}
	if ((failure === "currency" || staleCurrency) && !decision) {
		return (
			<Alert className="mx-auto max-w-2xl">
				<AlertTitle>Your currency changed</AlertTitle>
				<AlertDescription>
					Nothing was saved. Ask ChatGPT or Claude to prepare the request again.
				</AlertDescription>
			</Alert>
		);
	}
	if (failure) {
		return <LinkError message={highImpactApprovalError()} />;
	}
	if (!loaded || loaded.ownerId !== ownerId || waitingForCurrency) {
		return (
			<Skeleton
				aria-label="Loading the operation preview"
				className="mx-auto h-56 w-full max-w-2xl"
			/>
		);
	}
	if (decision) {
		return <DecisionNotice decision={decision} />;
	}
	if (expired || !canDecideHighImpact(loaded.view)) {
		return <LinkError message={highImpactApprovalError()} />;
	}
	return (
		<ApprovalForm onDecision={decide} pending={pending} view={loaded.view} />
	);
}
