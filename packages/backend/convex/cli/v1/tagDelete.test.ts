// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api, internal } from "../../_generated/api";
import { forEachSequential } from "../../lib/async";
import schema from "../../schema";
import { modules } from "../../test.setup";

const { previewTagDelete: preview, deleteTag: remove } = api.cli.v1.resources;
const error = (code: string) => ({ data: { code, retryable: false } });

const setup = async () => {
	const test = convexTest(schema, modules);
	const owner = test.withIdentity({ subject: "tag-owner" });
	const userId = await owner.mutation(api.users.create, {
		email: "owner@example.com",
	});
	const tagId = await owner.mutation(api.tags.create, { name: "Work" });
	const approve = async () => {
		const planned = await owner.mutation(preview, { tagId });
		return {
			...planned,
			request: {
				confirmationToken: planned.confirmationToken,
				idempotencyKey: "delete-tag-key",
				tagId,
			},
		};
	};
	return { approve, owner, tagId, test, userId };
};

describe("standalone CLI tag deletion", () => {
	it("detaches across history once per record and preserves all other expense and financial fields", async () => {
		const { approve, owner, tagId, test } = await setup();
		const other = await owner.mutation(api.tags.create, { name: "Travel" });
		const [type] = await owner.query(api.accountTypes.list, {});
		if (!type) {
			throw new Error("Expected an account type");
		}
		const { id: accountId } = await owner.mutation(api.cli.v1.accounts.create, {
			accountTypeId: type._id,
			date: "2026-01-01",
			idempotencyKey: "seed-delete-account",
			name: "Wallet",
			startingBalance: 100,
		});
		const { id: first } = await owner.mutation(api.cli.v1.expenses.create, {
			accountId,
			amount: 5,
			date: "2026-01-02",
			idempotencyKey: "seed-delete-expense",
			tagIds: [tagId, other],
		});
		const second = await owner.mutation(api.expenses.create, {
			accountId: null,
			amount: 2,
			date: "2025-02-01",
			tagIds: [tagId],
		});
		const third = await owner.mutation(api.expenses.create, {
			accountId: null,
			amount: 3,
			date: "2026-02-01",
			tagIds: [other],
		});
		await test.run(
			async (ctx) =>
				await ctx.db.patch(first, { tagIds: [tagId, other, tagId] })
		);
		const readExpenses = () =>
			test.run(
				async (ctx) =>
					await Promise.all([
						ctx.db.get(first),
						ctx.db.get(second._id),
						ctx.db.get(third._id),
					])
			);
		const finances = () =>
			Promise.all([
				owner.query(api.cli.v1.accounts.get, { accountId }),
				owner.query(api.cli.v1.accounts.listTransactions, { accountId }),
			]);
		const [beforeFirst, beforeSecond, beforeThird] = await readExpenses();
		const financialState = await finances();
		const { request, ...planned } = await approve();
		expect(planned).toEqual({
			affectedExpenseCount: 2,
			confirmationToken: expect.any(String),
			expiresAt: expect.any(String),
			tag: { id: tagId, name: "Work" },
		});
		expect(await readExpenses()).toEqual([
			beforeFirst,
			beforeSecond,
			beforeThird,
		]);
		const input = { ...request, agent: true };
		const result = { deleted: true, detachedExpenseCount: 2, tagId };
		expect(await owner.mutation(remove, input)).toEqual(result);
		expect(await owner.query(api.tags.list, {})).toEqual([
			expect.objectContaining({ _id: other }),
		]);
		const expected = [
			{
				...beforeFirst,
				lastModifiedSource: "cli_agent",
				revision: 2,
				tagIds: [other],
			},
			{
				...beforeSecond,
				lastModifiedSource: "cli_agent",
				revision: 2,
				tagIds: [],
			},
			beforeThird,
		];
		expect(await readExpenses()).toEqual(expected);
		expect(await finances()).toEqual(financialState);
		await test.mutation(internal.cli.v1.maintenance.cleanupExpired, {
			now: Date.parse(planned.expiresAt) + 1,
		});
		expect(
			await test.run(async (ctx) => await ctx.db.get(planned.confirmationToken))
		).toBeNull();
		expect(await owner.mutation(remove, input)).toEqual(result);
		await expect(owner.mutation(remove, request)).rejects.toMatchObject(
			error("IDEMPOTENCY_CONFLICT")
		);
		await expect(
			owner.mutation(remove, { ...input, idempotencyKey: "new-delete-key" })
		).rejects.toMatchObject(error("DELETION_CONFIRMATION_INVALID"));
		expect(await readExpenses()).toEqual(expected);
	});

	it("rejects a same-count link swap and a rename without making partial writes", async () => {
		const { approve, owner, tagId } = await setup();
		const first = await owner.mutation(api.expenses.create, {
			accountId: null,
			amount: 1,
			tagIds: [tagId],
		});
		const second = await owner.mutation(api.expenses.create, {
			accountId: null,
			amount: 2,
		});
		const initial = await approve();
		await owner.mutation(api.expenses.update, { id: first._id, tagIds: [] });
		await owner.mutation(api.expenses.update, {
			id: second._id,
			tagIds: [tagId],
		});
		const stale = error("DELETION_CONFIRMATION_INVALID");
		await expect(owner.mutation(remove, initial.request)).rejects.toMatchObject(
			stale
		);
		const swapped = await approve();
		expect(swapped.affectedExpenseCount).toBe(initial.affectedExpenseCount);
		await owner.mutation(api.tags.update, { name: "Renamed", tagId });
		await expect(owner.mutation(remove, swapped.request)).rejects.toMatchObject(
			stale
		);
		expect(
			await owner.query(api.expenses.get, { expenseId: second._id })
		).toMatchObject({ revision: 2, tagIds: [tagId] });
		expect(
			await owner.mutation(remove, (await approve()).request)
		).toMatchObject({ detachedExpenseCount: 1 });
		expect(
			await owner.query(api.expenses.get, { expenseId: second._id })
		).toMatchObject({ lastModifiedSource: "cli", revision: 3, tagIds: [] });
	});

	it("rejects foreign, wrong-target, expired, and unknown confirmations even for an unused tag", async () => {
		const { approve, owner, tagId, test } = await setup();
		const stranger = test.withIdentity({ subject: "tag-stranger" });
		await stranger.mutation(api.users.create, {
			email: "stranger@example.com",
		});
		await expect(stranger.mutation(preview, { tagId })).rejects.toMatchObject(
			error("RESOURCE_NOT_FOUND")
		);
		await expect(
			owner.mutation(preview, { tagId: "malformed" })
		).rejects.toMatchObject(error("RESOURCE_NOT_FOUND"));
		const { affectedExpenseCount, confirmationToken, request } =
			await approve();
		expect(affectedExpenseCount).toBe(0);
		const another = await owner.mutation(api.tags.create, { name: "Other" });
		const invalid = error("DELETION_CONFIRMATION_INVALID");
		await expect(stranger.mutation(remove, request)).rejects.toMatchObject(
			invalid
		);
		await expect(
			owner.mutation(remove, { ...request, tagId: another })
		).rejects.toMatchObject(invalid);
		await expect(
			owner.mutation(remove, { ...request, confirmationToken: "unknown" })
		).rejects.toMatchObject(invalid);
		await test.run(
			async (ctx) => await ctx.db.patch(confirmationToken, { expiresAt: 0 })
		);
		await expect(owner.mutation(remove, request)).rejects.toMatchObject(
			error("DELETION_CONFIRMATION_EXPIRED")
		);
		expect(await owner.mutation(remove, (await approve()).request)).toEqual({
			deleted: true,
			detachedExpenseCount: 0,
			tagId,
		});
	});

	it("never deletes partially when the linked expense cap is exceeded after preview", async () => {
		const { approve, owner, tagId, test, userId } = await setup();
		const { request } = await approve();
		await test.run(async (ctx) => {
			await forEachSequential(Array.from({ length: 101 }), async () => {
				await ctx.db.insert("expenses", {
					amount: 1,
					createdAt: 0,
					date: "2026-01-01",
					tagIds: [tagId],
					userId,
				});
			});
		});
		await expect(owner.mutation(remove, request)).rejects.toMatchObject(
			error("RESOURCE_LIMIT_EXCEEDED")
		);
		await expect(owner.mutation(preview, { tagId })).rejects.toMatchObject(
			error("RESOURCE_LIMIT_EXCEEDED")
		);
		const state = await test.run(
			async (ctx) =>
				await Promise.all([
					ctx.db.get(tagId),
					ctx.db.query("expenses").collect(),
					ctx.db.query("cli_tag_deletion_confirmations").collect(),
				])
		);
		expect(state[0]).not.toBeNull();
		expect(state[1]).toHaveLength(101);
		expect(
			state[1].every(
				(expense) =>
					expense.tagIds?.includes(tagId) && expense.revision === undefined
			)
		).toBe(true);
		expect(state[2]).toEqual([
			expect.not.objectContaining({ usedAt: expect.any(Number) }),
		]);
	});

	it("cannot approve an unused tag if unrelated expense history exceeds the read budget", async () => {
		const { owner, tagId, test, userId } = await setup();
		await test.run(async (ctx) => {
			const spentOn = "x".repeat(600_000);
			await forEachSequential(Array.from({ length: 7 }), async () => {
				await ctx.db.insert("expenses", {
					amount: 1,
					createdAt: 0,
					date: "2026-01-01",
					spentOn,
					userId,
				});
			});
		});
		await expect(owner.mutation(preview, { tagId })).rejects.toMatchObject(
			error("RESOURCE_LIMIT_EXCEEDED")
		);
		expect(
			await test.run(
				async (ctx) =>
					await ctx.db.query("cli_tag_deletion_confirmations").collect()
			)
		).toEqual([]);
	});

	it("cannot leave a dangling link when an expense attachment races a deletion", async () => {
		const { approve, owner, tagId, test } = await setup();
		const { request } = await approve();
		const outcomes = await Promise.allSettled([
			owner.mutation(remove, request),
			owner.mutation(api.expenses.create, {
				accountId: null,
				amount: 1,
				tagIds: [tagId],
			}),
		]);
		expect(
			outcomes.filter(({ status }) => status === "fulfilled")
		).toHaveLength(1);
		const tag = await test.run(async (ctx) => await ctx.db.get(tagId));
		const expenses = await test.run(
			async (ctx) => await ctx.db.query("expenses").collect()
		);
		expect(expenses.some((expense) => expense.tagIds?.includes(tagId))).toBe(
			tag !== null
		);
	});
});
