import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import {
	type TagWriteProposal,
	tagWriteResultSchema,
} from "./tagWriteContracts";

/** No catching after effects: entity + receipt + audit roll back on unexpected faults. */
export const applyTagWrite = async (
	ctx: MutationCtx,
	userId: Id<"users">,
	proposal: TagWriteProposal,
	now: number
) => {
	let entityId = proposal.expenseId ?? proposal.tagId;
	if (proposal.changed && proposal.operation === "update_expense_tags") {
		const id = entityId && ctx.db.normalizeId("expenses", entityId);
		if (!id) {
			throw new Error("Missing resolved expense ID");
		}
		const tagIds = proposal.after.map((tag) => {
			const tagId = tag.id && ctx.db.normalizeId("tags", tag.id);
			if (!tagId) {
				throw new Error("Missing resolved tag ID");
			}
			return tagId;
		});
		// Intentionally ONLY these fields. No currency, account, ledger or default reads/writes.
		await ctx.db.patch(id, {
			lastModifiedSource: "mcp",
			revision: proposal.afterRevision,
			tagIds,
		});
	} else if (proposal.changed) {
		const after = proposal.after[0];
		if (!after) {
			throw new Error("Missing resolved tag");
		}
		const values = {
			lastModifiedSource: "mcp" as const,
			name: after.name,
			revision: after.revision,
			updatedAt: now,
		};
		if (proposal.created) {
			entityId = await ctx.db.insert("tags", {
				...values,
				createdAt: now,
				createdSource: "mcp",
				userId,
			});
		} else {
			const id = entityId && ctx.db.normalizeId("tags", entityId);
			if (!id) {
				throw new Error("Missing resolved rename ID");
			}
			await ctx.db.patch(id, values);
		}
	}
	return tagWriteResultSchema.parse({
		changed: proposal.changed,
		created: proposal.created,
		entityId,
		entityKind:
			proposal.operation === "update_expense_tags" ? "expense" : "tag",
		reused: proposal.reused,
		revision: proposal.afterRevision,
		source: "mcp",
	});
};
