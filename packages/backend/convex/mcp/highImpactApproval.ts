import { v } from "convex/values";
import { mutation } from "../_generated/server";
import { fail } from "./errors";
import {
	highImpactApprovalDecision,
	highImpactApprovalView,
} from "./highImpact";
import {
	highImpactApprovalViewSchema,
	highImpactOperationIdSchema,
	highImpactSnapshotHashSchema,
} from "./highImpactContracts";
import { requireExistingWebUser } from "./oauth";

const decisionArgs = { operationId: v.string(), snapshotHash: v.string() };

/** Uncached, read-only view: its expiry and ownership checks run on every request. */
export const get = mutation({
	args: { operationId: v.string() },
	handler: async (ctx, args) => {
		const user = await requireExistingWebUser(ctx);
		if (!highImpactOperationIdSchema.safeParse(args.operationId).success) {
			return fail("INVALID_INPUT");
		}
		return highImpactApprovalViewSchema.parse(
			await highImpactApprovalView(ctx, user._id, args.operationId)
		);
	},
});

export const approve = mutation({
	args: decisionArgs,
	handler: async (ctx, args) => {
		const user = await requireExistingWebUser(ctx);
		if (
			!(
				highImpactOperationIdSchema.safeParse(args.operationId).success &&
				highImpactSnapshotHashSchema.safeParse(args.snapshotHash).success
			)
		) {
			return fail("INVALID_INPUT");
		}
		const receipt = await highImpactApprovalDecision(
			ctx,
			user._id,
			args.operationId,
			args.snapshotHash,
			"approve"
		);
		// Do not throw on a terminal failure receipt: that would undo its persistence.
		return {
			...(receipt.errorCode === "PREFERRED_CURRENCY_CHANGED"
				? { currencyChanged: true }
				: {}),
			accepted:
				receipt.state === "prepared" &&
				receipt.approvalExpiresAt !== null &&
				receipt.approvalExpiresAt > Date.now(),
		};
	},
	returns: v.object({
		accepted: v.boolean(),
		currencyChanged: v.optional(v.boolean()),
	}),
});

export const deny = mutation({
	args: decisionArgs,
	handler: async (ctx, args) => {
		const user = await requireExistingWebUser(ctx);
		if (
			!(
				highImpactOperationIdSchema.safeParse(args.operationId).success &&
				highImpactSnapshotHashSchema.safeParse(args.snapshotHash).success
			)
		) {
			return fail("INVALID_INPUT");
		}
		const receipt = await highImpactApprovalDecision(
			ctx,
			user._id,
			args.operationId,
			args.snapshotHash,
			"deny"
		);
		return {
			accepted:
				receipt.state === "failed" && receipt.errorCode === "APPROVAL_DENIED",
		};
	},
	returns: v.object({ accepted: v.boolean() }),
});
