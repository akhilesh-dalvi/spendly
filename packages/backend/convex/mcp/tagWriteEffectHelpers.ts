import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { INITIAL_REVISION } from "../domain/revisions";
import {
	type TagWriteProposal,
	tagWriteResultSchema,
} from "./tagWriteContracts";

export const insertMcpTag = async (
	ctx: MutationCtx,
	userId: Id<"users">,
	name: string,
	now: number
) =>
	await ctx.db.insert("tags", {
		createdAt: now,
		createdSource: "mcp",
		lastModifiedSource: "mcp",
		name,
		revision: INITIAL_REVISION,
		updatedAt: now,
		userId,
	});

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
		const [after] = proposal.after;
		if (!after) {
			throw new Error("Missing resolved tag");
		}
		if (proposal.created) {
			entityId = await insertMcpTag(ctx, userId, after.name, now);
		} else {
			const id = entityId && ctx.db.normalizeId("tags", entityId);
			if (!id) {
				throw new Error("Missing resolved rename ID");
			}
			await ctx.db.patch(id, {
				lastModifiedSource: "mcp",
				name: after.name,
				revision: after.revision,
				updatedAt: now,
			});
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
