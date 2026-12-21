import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import { internal } from "../../_generated/api";
import { forEachSequential } from "../../lib/async";
import schema from "../../schema";
import { modules } from "../../test.setup";

const bridgeSchema = defineSchema({
	...schema.tables,
	accounts: defineTable({
		...schema.tables.accounts.validator.fields,
		currency: v.optional(v.string()),
	}),
});

it("removes legacy account currency in bounded pages without changing financial records", async () => {
	const test = convexTest(bridgeSchema, modules);
	const before = await test.run(async ({ db }) => {
		const userId = await db.insert("users", {
			clerkId: "migration-owner",
			createdAt: 0,
			currency: "EUR",
			email: "migration@example.test",
		});
		const accountTypeId = await db.insert("account_types", {
			balanceNature: "asset",
			createdAt: 0,
			name: "Cash",
			normalizedName: "cash",
			order: 0,
			userId,
		});
		const common = {
			accountTypeId,
			createdAt: 0,
			currentBalance: 50,
			name: "Wallet",
			revision: 4,
			startingBalance: 50,
			updatedAt: 3,
			userId,
		};
		const accountId = await db.insert("accounts", {
			...common,
			currency: "USD",
			isArchived: true,
		});
		await forEachSequential(Array.from({ length: 99 }), async () => {
			await db.insert("accounts", common);
		});
		await db.insert("accounts", { ...common, currency: "GBP" });
		const entryId = await db.insert("account_transactions", {
			accountId,
			amount: 50,
			balanceAfter: 50,
			createdAt: 0,
			date: "2026-01-01",
			type: "opening_balance",
			userId,
		});
		return { accountId, common, entry: await db.get(entryId), entryId, userId };
	});

	const migrate = internal.cli.v1.maintenance.removeAccountCurrencies;
	const first = await test.mutation(migrate, {});
	expect(first).toMatchObject({ isDone: false, updated: 1 });
	if (!first.continueCursor) {
		throw new Error("Expected a second migration page");
	}
	expect(
		await test.mutation(migrate, { cursor: first.continueCursor })
	).toEqual({
		continueCursor: null,
		isDone: true,
		updated: 1,
	});
	expect(await test.mutation(migrate, {})).toMatchObject({ updated: 0 });
	await test.run(async ({ db }) => {
		const accounts = await db.query("accounts").collect();
		expect(accounts).toHaveLength(101);
		expect(accounts.every((account) => !("currency" in account))).toBe(true);
		expect(await db.get(before.accountId)).toMatchObject({
			...before.common,
			isArchived: true,
		});
		expect(await db.get(before.entryId)).toEqual(before.entry);
		expect(await db.get(before.userId)).toMatchObject({ currency: "EUR" });
	});
});
