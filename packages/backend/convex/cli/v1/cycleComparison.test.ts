// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import { forEachSequential } from "../../lib/async";
import schema from "../../schema";
import { modules } from "../../test.setup";

const setup = async () => {
	const test = convexTest(schema, modules);
	const owner = test.withIdentity({ subject: "comparison-owner" });
	const userId = await owner.mutation(api.users.create, {
		email: "compare@example.com",
	});
	const [first, second] = await test.run(
		async (ctx) =>
			await Promise.all([
				ctx.db.insert("expense_cycles", {
					createdAt: 0,
					endDate: "2026-02-01",
					name: "January",
					startDate: "2026-01-01",
					userId,
				}),
				ctx.db.insert("expense_cycles", {
					createdAt: 0,
					endDate: "2026-03-01",
					name: "February",
					startDate: "2026-02-01",
					userId,
				}),
			])
	);
	const compare = (cycleIds: string[] = [first, second], currency = "USD") =>
		owner.query(api.cli.v1.cycles.compare, { currency, cycleIds });
	const insertCategory = (
		cycleId: Id<"expense_cycles">,
		name: string,
		fields: Pick<Doc<"categories">, "isHidden" | "plannedAmount"> = {}
	) =>
		test.run(
			async (ctx) =>
				await ctx.db.insert("categories", {
					createdAt: 0,
					cycleId,
					name,
					order: 0,
					userId,
					...fields,
				})
		);
	const insertExpense = (
		cycleId: Id<"expense_cycles">,
		amount: number,
		fields: Pick<Doc<"expenses">, "accountId" | "categoryId"> = {}
	) =>
		test.run(
			async (ctx) =>
				await ctx.db.insert("expenses", {
					amount,
					createdAt: 0,
					cycleId,
					date: "2026-01-02",
					userId,
					...fields,
				})
		);
	return {
		compare,
		first,
		insertCategory,
		insertExpense,
		second,
		test,
		userId,
	};
};

describe("CLI cycle comparison", () => {
	it("preserves request order and distinguishes duplicates, renamed categories, zeros and the uncategorized bucket", async () => {
		const { compare, first, second, insertCategory, insertExpense } =
			await setup();
		const groceries = await insertCategory(first, "Groceries", {
			plannedAmount: 100,
		});
		const hidden = await insertCategory(first, "Groceries", { isHidden: true });
		const groceries2 = await insertCategory(second, "Groceries", {
			plannedAmount: 0,
		});
		const groceriesLower = await insertCategory(second, "groceries");
		const transport = await insertCategory(first, "Transport");
		const transit = await insertCategory(second, "Transit");
		const named = await insertCategory(second, "Uncategorized");
		await insertExpense(first, 25, { categoryId: groceries });
		await insertExpense(first, 10, { categoryId: hidden });
		await insertExpense(second, 10);
		const comparison = await compare([second, first]);
		const cell = (
			id: Id<"categories">,
			spent = 0,
			planned: number | null = null
		) => ({ categories: [{ hidden: false, id }], planned, spent });
		expect(comparison).toEqual({
			cycles: [
				{
					endDateExclusive: "2026-03-01",
					id: second,
					name: "February",
					planned: 0,
					spent: 10,
					startDate: "2026-02-01",
				},
				{
					endDateExclusive: "2026-02-01",
					id: first,
					name: "January",
					planned: 100,
					spent: 35,
					startDate: "2026-01-01",
				},
			],
			rows: [
				{
					cells: [
						cell(groceries2, 0, 0),
						{
							categories: [
								{ hidden: false, id: groceries },
								{ hidden: true, id: hidden },
							],
							planned: 100,
							spent: 35,
						},
					],
					kind: "category",
					name: "Groceries",
				},
				{ cells: [cell(transit), null], kind: "category", name: "Transit" },
				{ cells: [null, cell(transport)], kind: "category", name: "Transport" },
				{ cells: [cell(named), null], kind: "category", name: "Uncategorized" },
				{
					cells: [cell(groceriesLower), null],
					kind: "category",
					name: "groceries",
				},
				{
					cells: [
						{ categories: [], planned: null, spent: 10 },
						{ categories: [], planned: null, spent: 0 },
					],
					kind: "uncategorized",
					name: "Uncategorized",
				},
			],
		});
	});

	it("enforces access, distinct IDs, and a supported currency at the backend", async () => {
		const { compare, first, second, test, userId } = await setup();
		const unauthorized = test.withIdentity({
			subject: "other-comparison-user",
		});
		const otherId = await unauthorized.mutation(api.users.create, {
			email: "other@example.com",
		});
		const addCycle = (ownerId: Id<"users">) =>
			test.run(
				async (ctx) =>
					await ctx.db.insert("expense_cycles", {
						createdAt: 0,
						endDate: "2026-05-01",
						name: "April",
						startDate: "2026-04-01",
						userId: ownerId,
					})
			);
		const foreign = await addCycle(otherId);
		const extra = await Promise.all([
			addCycle(userId),
			addCycle(userId),
			addCycle(userId),
			addCycle(userId),
		]);
		const five = [second, first, ...extra.slice(0, 3)];
		expect((await compare(five)).cycles.map(({ id }) => id)).toEqual(five);
		await forEachSequential(
			[[first], [first, first], [first, second, ...extra]],
			async (ids) => {
				await expect(compare(ids)).rejects.toMatchObject({
					data: {
						code: "INVALID_INPUT",
						message: "Select 2 to 5 distinct cycle IDs",
					},
				});
			}
		);
		await forEachSequential([foreign, "invalid"], async (id) => {
			await expect(compare([first, id])).rejects.toMatchObject({
				data: { code: "RESOURCE_NOT_FOUND" },
			});
		});
		await expect(compare([first, second], "XYZ")).rejects.toMatchObject({
			data: { code: "INVALID_INPUT" },
		});
		await expect(
			test.query(api.cli.v1.cycles.compare, {
				currency: "USD",
				cycleIds: [first, second],
			})
		).rejects.toMatchObject({ data: { code: "AUTHENTICATION_REQUIRED" } });
	});

	it("does not treat a relabeled preference as historical currency or override a recorded mismatch", async () => {
		const {
			compare,
			first,
			second,
			insertExpense,
			insertCategory,
			userId,
			test,
		} = await setup();
		const accountId = await test.run(async (ctx) => {
			await ctx.db.patch(userId, { currency: "INR" });
			const accountTypeId = await ctx.db.insert("account_types", {
				balanceNature: "asset",
				color: "#000000",
				createdAt: 0,
				name: "Wallet",
				normalizedName: "wallet",
				order: 0,
				userId,
			});
			return await ctx.db.insert("accounts", {
				accountTypeId,
				createdAt: 0,
				currentBalance: 80,
				isArchived: true,
				name: "Legacy",
				startingBalance: 100,
				userId,
			});
		});
		const categoryId = await insertCategory(first, "Groceries", {
			plannedAmount: 10,
		});
		await insertExpense(first, 2, { categoryId });
		await insertExpense(second, 5, { accountId });
		expect((await compare()).cycles).toMatchObject([
			{ planned: 10, spent: 2 },
			{ planned: null, spent: 5 },
		]);
		await test.run(
			async (ctx) => await ctx.db.patch(accountId, { currency: " eur " })
		);
		await expect(compare()).rejects.toMatchObject({
			data: {
				code: "INVALID_INPUT",
				message: expect.stringContaining("recorded currency"),
			},
		});
		expect((await compare([first, second], "EUR")).cycles).toMatchObject([
			{ spent: 2 },
			{ spent: 5 },
		]);
	});

	it("rejects an expense with a category outside its cycle instead of losing it from the breakdown", async () => {
		const { compare, first, second, insertExpense, insertCategory } =
			await setup();
		await insertExpense(first, 2, {
			categoryId: await insertCategory(second, "Transit"),
		});
		await expect(compare()).rejects.toMatchObject({
			data: {
				code: "INVALID_INPUT",
				message: expect.stringContaining("outside its cycle"),
			},
		});
	});

	it("totals exactly 5,000 expenses across cycles and rejects one more", async () => {
		const { compare, first, second, insertExpense, test, userId } =
			await setup();
		await test.run(async (ctx) => {
			await forEachSequential(
				Array.from({ length: 5000 }, (_, index) => index),
				async (index) => {
					await ctx.db.insert("expenses", {
						amount: 1,
						createdAt: 0,
						cycleId: index < 2500 ? first : second,
						date: index < 2500 ? "2026-01-02" : "2026-02-02",
						userId,
					});
				}
			);
		});
		const comparison = await compare();
		expect(comparison.cycles.map(({ spent }) => spent)).toEqual([2500, 2500]);
		await insertExpense(first, 1);
		await expect(compare()).rejects.toMatchObject({
			data: { code: "RESOURCE_LIMIT_EXCEEDED" },
		});
	});

	it("rejects a selection over the category limit, even when each cycle fits", async () => {
		const { compare, first, second, test, userId } = await setup();
		await test.run(async (ctx) => {
			await forEachSequential(
				Array.from({ length: 1001 }, (_, index) => index),
				async (index) => {
					await ctx.db.insert("categories", {
						createdAt: 0,
						cycleId: index < 999 ? first : second,
						name: "Groceries",
						order: index,
						userId,
					});
				}
			);
		});
		await expect(compare()).rejects.toMatchObject({
			data: { code: "RESOURCE_LIMIT_EXCEEDED" },
		});
	});
});
