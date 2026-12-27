import {
	type HighImpactApprovalView,
	highImpactApprovalViewSchema,
	highImpactOperationIdSchema,
} from "@spendly/backend/convex/mcp/highImpactContracts";

export type { HighImpactApprovalView } from "@spendly/backend/convex/mcp/highImpactContracts";

export function parseApprovalOperationId(value: unknown): string | null {
	const parsed = highImpactOperationIdSchema.safeParse(value);
	return parsed.success ? parsed.data : null;
}

/** The shared strict schema is authoritative; never accept caller-supplied effects. */
export function parseHighImpactApproval(
	value: unknown,
	operationId: string
): HighImpactApprovalView | null {
	const parsed = highImpactApprovalViewSchema.safeParse(value);
	if (!parsed.success || parsed.data.operationId !== operationId) {
		return null;
	}
	const view = parsed.data;
	const dates = [view.preparedExpiresAt, view.approvalExpiresAt];
	if (
		dates.some(
			(date) => date !== null && !Number.isFinite(new Date(date).getTime())
		)
	) {
		return null;
	}
	return view;
}

export function canDecideHighImpact(
	view: HighImpactApprovalView,
	now = Date.now()
): boolean {
	return (
		view.state === "prepared" &&
		view.preparedExpiresAt > now &&
		view.approvalExpiresAt === null
	);
}

/** Raw exceptions may contain financial information or credentials. Never render them. */
export function highImpactApprovalError(): string {
	return "This operation cannot be approved here. It may be unavailable, changed, expired, declined, revoked, or belong to another account. Do not assume approval or execution succeeded. Do not retry as an ordinary write; return to the connected platform to check this operation’s status or request a fresh preview.";
}

export const HIGH_IMPACT_TITLES: Record<
	HighImpactApprovalView["proposal"]["operation"],
	string
> = {
	delete_account_type: "Delete account type",
	delete_category: "Delete category",
	delete_category_type: "Delete category type",
	delete_cycle: "Delete cycle",
	delete_expense: "Delete expense",
	delete_tag: "Delete tag",
	reconcile_account: "Reconcile account balance",
	set_account_archived: "Archive or reactivate account",
	set_account_type_archived: "Archive or reactivate account type",
	transfer: "Transfer between Spendly accounts",
};
