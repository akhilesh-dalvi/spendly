import { auth } from "@clerk/nextjs/server";
import { cycleMoneyReviewSchema } from "@spendly/backend/convex/mcp/cycleMoneyReviewContracts";
import { fetchQuery } from "convex/nextjs";
import type { Metadata } from "next";
import { getCycleMoneyReview } from "@/lib/cycle-money-api";
import { LinkError } from "../../link-error";
import { CycleMoneyReviewClient } from "./review-client";

export const metadata: Metadata = { title: "Review cycle currency | Spendly" };
const CYCLE_ID = /^[a-zA-Z0-9_-]{1,200}$/u;
const unavailable =
	"Cycle currency review is unavailable. Reopen the link as its owner. Reviews require complete sources and cover at most 100 unlabelled records within the response-size limit. Nothing was confirmed here.";

export default async function CycleMoneyReviewPage({
	params,
	searchParams,
}: {
	params: Promise<{ cycleId: string }>;
	searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
	const [{ cycleId }, query] = await Promise.all([params, searchParams]);
	if (!CYCLE_ID.test(cycleId) || Object.keys(query).length !== 0) {
		return <LinkError message={unavailable} />;
	}
	try {
		const { userId, getToken, sessionClaims } = await auth();
		if (!userId) {
			return (
				<LinkError message="Sign in to Spendly and reopen this review link." />
			);
		}
		// Match ConvexProviderWithClerk: integration sessions already target Convex.
		const token =
			sessionClaims?.aud === "convex"
				? await getToken()
				: await getToken({ template: "convex" });
		if (!token) {
			return <LinkError message={unavailable} />;
		}
		const review = cycleMoneyReviewSchema.parse(
			await fetchQuery(getCycleMoneyReview, { cycleId }, { token })
		);
		if (review.cycle.id !== cycleId) {
			return <LinkError message={unavailable} />;
		}
		return (
			<CycleMoneyReviewClient
				key={`${userId}:${review.snapshotHash}`}
				ownerId={userId}
				review={review}
			/>
		);
	} catch {
		// Never include backend payloads, credentials or financial data in diagnostics.
		return <LinkError message={unavailable} />;
	}
}
