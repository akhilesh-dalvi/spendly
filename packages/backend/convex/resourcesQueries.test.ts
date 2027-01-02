// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import { forEachSequential } from "./lib/async";
import schema from "./schema";
import { modules } from "./test.setup";

const setup = async () => {
	const test = convexTest(schema, modules);
	const owner = test.withIdentity({ subject: "resource-owner" });
	const stranger = test.withIdentity({ subject: "resource-stranger" });
	const userId = await owner.mutation(api.users.create, {
		email: "owner@example.com",
	});
	await stranger.mutation(api.users.create, { email: "stranger@example.com" });
	const cycle = await owner.mutation(api.cycles.create, {
		endDate: "2026-02-01",
		name: "January",
		startDate: "2026-01-01",
	});
	return { cycle, owner, stranger, test, userId };
};

describe("web categories and tags", () => {
	it("counts category type usage and detaches categories when a type is deleted", async () => {
		const { owner, cycle } = await setup();
		const type = await owner.mutation(api.categories.createType, {
			color: "#112233",
			name: "Custom",
		});
		if (!type) {
			throw new Error("Expected category type");
		}
		expect(type.order).toBe(3);
		const unused = await owner.mutation(api.categories.createType, {
			name: "Unused",
			order: 20,
		});
		const category = await owner.mutation(api.categories.create, {
			categoryTypeId: type._id,
			cycleId: cycle._id,
			name: "Food",
		});
		await owner.mutation(api.categories.create, {
			categoryTypeId: type._id,
			cycleId: cycle._id,
			name: "Rent",
		});
		await owner.mutation(api.categories.create, {
			cycleId: cycle._id,
			isHidden: true,
			name: "Other",
			order: 10,
		});
		expect(await owner.query(api.categories.listTypesWithUsage, {})).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ _id: type._id, usageCount: 2 }),
				expect.objectContaining({ _id: unused?._id, usageCount: 0 }),
			])
		);
		expect(
			await owner.query(api.categories.list, { cycleId: cycle._id })
		).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					name: "Food",
					typeColor: "#112233",
					typeName: "Custom",
				}),
				expect.objectContaining({ isHidden: true, name: "Other" }),
			])
		);
		await expect(
			owner.mutation(api.categories.createType, { name: "Custom" })
		).rejects.toThrow("already exists");
		await expect(
			owner.mutation(api.categories.updateType, {
				id: type._id,
				name: "Unused",
			})
		).rejects.toThrow("already exists");
		expect(
			await owner.mutation(api.categories.updateType, {
				color: "#445566",
				id: type._id,
				name: "Custom",
				order: 5,
			})
		).toMatchObject({ color: "#445566", name: "Custom", order: 5 });
		expect(
			await owner.mutation(api.categories.updateType, {
				color: "#778899",
				id: type._id,
				name: "Renamed",
				order: 6,
			})
		).toMatchObject({ name: "Renamed" });
		expect(
			await owner.mutation(api.categories.deleteType, { id: type._id })
		).toEqual({ success: true });
		if (!category) {
			throw new Error("Expected category");
		}
		expect(
			await owner.query(api.categories.get, { id: category._id })
		).not.toHaveProperty("categoryTypeId");
		expect(
			(await owner.query(api.categories.listTypes, {})).map((item) => item._id)
		).not.toContain(type._id);
	});

	it("clears a category's type and plan with null, and keeps what is left out", async () => {
		const { owner, cycle } = await setup();
		const type = await owner.mutation(api.categories.createType, {
			name: "Clearable",
		});
		const category = await owner.mutation(api.categories.create, {
			categoryTypeId: type?._id,
			cycleId: cycle._id,
			name: "Groceries",
			plannedAmount: 100,
		});
		if (!category) {
			throw new Error("Category was not created");
		}
		expect(
			await owner.mutation(api.categories.update, {
				id: category._id,
				name: "Food",
			})
		).toMatchObject({
			categoryTypeId: type?._id,
			planCurrencySnapshot: "USD",
			plannedAmount: 100,
		});
		await owner.mutation(api.users.updateCurrency, { currency: "EUR" });
		expect(
			await owner.mutation(api.categories.update, {
				id: category._id,
				plannedAmount: 100,
			})
		).toMatchObject({ planCurrencySnapshot: "EUR", plannedAmount: 100 });
		const cleared = await owner.mutation(api.categories.update, {
			categoryTypeId: null,
			id: category._id,
			plannedAmount: null,
		});
		expect(cleared).toMatchObject({ name: "Food" });
		expect(cleared).not.toHaveProperty("categoryTypeId");
		expect(cleared).not.toHaveProperty("planCurrencySnapshot");
		expect(cleared).not.toHaveProperty("plannedAmount");
		expect(
			await owner.mutation(api.categories.update, {
				id: category._id,
				plannedAmount: 0,
			})
		).toMatchObject({ planCurrencySnapshot: "EUR", plannedAmount: 0 });
	});

	it("blocks foreign and deleted category types and categories", async () => {
		const { owner, stranger, cycle } = await setup();
		const type = await owner.mutation(api.categories.createType, {
			name: "Private",
		});
		const category = await owner.mutation(api.categories.create, {
			cycleId: cycle._id,
			name: "Private",
		});
		if (!(type && category)) {
			throw new Error("Expected resources");
		}
		await expect(
			stranger.mutation(api.categories.updateType, {
				id: type._id,
				name: "Stolen",
			})
		).rejects.toThrow("UNAUTHORIZED");
		await expect(
			stranger.mutation(api.categories.deleteType, { id: type._id })
		).rejects.toThrow("UNAUTHORIZED");
		await expect(
			stranger.query(api.categories.get, { id: category._id })
		).rejects.toThrow("NOT_FOUND");
		await expect(
			stranger.query(api.categories.list, { cycleId: cycle._id })
		).rejects.toThrow("UNAUTHORIZED");
		await owner.mutation(api.categories.deleteType, { id: type._id });
		await expect(
			owner.mutation(api.categories.updateType, { id: type._id, name: "Gone" })
		).rejects.toThrow("UNAUTHORIZED");
		await expect(
			owner.mutation(api.categories.deleteType, { id: type._id })
		).rejects.toThrow("UNAUTHORIZED");
		await owner.mutation(api.categories.remove, { categoryId: category._id });
		await expect(
			owner.query(api.categories.get, { id: category._id })
		).rejects.toThrow("NOT_FOUND");
	});

	it("offers only previous-cycle names not already used, case insensitively", async () => {
		const { owner, cycle } = await setup();
		expect(
			await owner.query(api.categories.listPreviousCycleUnused, {
				currentCycleId: cycle._id,
			})
		).toEqual([]);
		await owner.mutation(api.categories.create, {
			cycleId: cycle._id,
			name: "Food",
		});
		const rent = await owner.mutation(api.categories.create, {
			cycleId: cycle._id,
			name: "Rent",
		});
		const next = await owner.mutation(api.cycles.create, {
			endDate: "2026-03-01",
			name: "February",
			startDate: "2026-02-01",
		});
		await owner.mutation(api.categories.create, {
			cycleId: next._id,
			name: "FOOD",
		});
		expect(
			await owner.query(api.categories.listPreviousCycleUnused, {
				currentCycleId: next._id,
			})
		).toEqual([rent]);
	});

	it("seeds defaults once for a legacy user without category types", async () => {
		const test = convexTest(schema, modules);
		const owner = test.withIdentity({ subject: "legacy-types" });
		await test.run(
			async (ctx) =>
				await ctx.db.insert("users", {
					clerkId: "legacy-types",
					createdAt: 0,
					email: "legacy@example.com",
				})
		);
		await owner.mutation(api.categories.seedDefaults, {});
		await owner.mutation(api.categories.seedDefaults, {});
		expect(
			(await owner.query(api.categories.listTypes, {})).map((type) => type.name)
		).toEqual(["Needs", "Wants", "Savings"]);
	});

	it("rejects duplicate Web creates and renames without changing tags, expense links, or money", async () => {
		const { owner } = await setup();
		const sharedId = await owner.mutation(api.tags.create, { name: "Shared" });
		const paddedId = await owner.mutation(api.tags.create, {
			name: " Padded ",
		});
		const tagId = await owner.mutation(api.tags.create, { name: "Other" });
		const [type] = await owner.query(api.accountTypes.list, {});
		if (!type) {
			throw new Error("Expected an account type");
		}
		const { id: accountId } = await owner.mutation(api.cli.v1.accounts.create, {
			accountTypeId: type._id,
			date: "2026-01-01",
			idempotencyKey: "seed-tag-conflict-account",
			name: "Wallet",
			startingBalance: 100,
		});
		const { id: expenseId } = await owner.mutation(api.cli.v1.expenses.create, {
			accountId,
			amount: 5,
			date: "2026-01-02",
			idempotencyKey: "seed-tag-conflict-expense",
			tagIds: [sharedId, paddedId, tagId],
		});
		const readState = () =>
			Promise.all([
				owner.query(api.tags.list, {}),
				owner.query(api.expenses.get, { expenseId }),
				owner.query(api.cli.v1.accounts.get, { accountId }),
				owner.query(api.cli.v1.accounts.listTransactions, { accountId }),
			]);
		const before = await readState();
		const conflict = { data: "TAG_NAME_CONFLICT" };
		await forEachSequential(
			["Shared", "sHARED", " Shared ", "Padded"],
			async (name) => {
				await expect(
					owner.mutation(api.tags.create, { name })
				).rejects.toMatchObject(conflict);
				expect(await readState()).toEqual(before);
				await expect(
					owner.mutation(api.tags.update, { name, tagId })
				).rejects.toMatchObject(conflict);
				expect(await readState()).toEqual(before);
			}
		);
	});

	it("accepts unchanged names and same-key fixes, even beside an old duplicate", async () => {
		const { owner, test, userId } = await setup();
		const tagId = await owner.mutation(api.tags.create, { name: "Work" });
		expect(
			await owner.mutation(api.tags.update, { name: "WORK", tagId })
		).toMatchObject({ name: "WORK" });
		const duplicateId = await test.run((ctx) =>
			ctx.db.insert("tags", {
				createdAt: 0,
				name: " Work ",
				userId,
			})
		);
		const before = await owner.query(api.tags.list, {});
		expect(
			await owner.mutation(api.tags.update, { name: "WORK", tagId })
		).toEqual(before.find((tag) => tag._id === tagId));
		expect(await owner.query(api.tags.list, {})).toEqual(before);
		expect(
			await owner.mutation(api.tags.update, { name: "  wOrK  ", tagId })
		).toMatchObject({ name: "  wOrK  " });
		expect(
			await owner.mutation(api.tags.update, {
				name: "Offsite",
				tagId: duplicateId,
			})
		).toMatchObject({ name: "Offsite" });
		expect(await owner.query(api.tags.list, {})).toEqual([
			expect.objectContaining({ _id: tagId, name: "  wOrK  " }),
			expect.objectContaining({ _id: duplicateId, name: "Offsite" }),
		]);
	});

	it("scopes names to the owner and preserves raw Web input on create and update", async () => {
		const { owner, stranger } = await setup();
		const longName = "w".repeat(300);
		const tagId = await owner.mutation(api.tags.create, { name: longName });
		const otherId = await stranger.mutation(api.tags.create, {
			name: longName,
		});
		expect(otherId).not.toBe(tagId);
		expect(await owner.query(api.tags.list, {})).toEqual([
			expect.objectContaining({ _id: tagId, name: longName }),
		]);
		const rawName = "  New\u0007tag  ";
		await stranger.mutation(api.tags.create, { name: rawName });
		expect(
			await owner.mutation(api.tags.update, { name: rawName, tagId })
		).toMatchObject({ name: rawName });
		expect(await owner.query(api.tags.list, {})).toEqual([
			expect.objectContaining({ _id: tagId, name: rawName }),
		]);
		expect(await stranger.query(api.tags.list, {})).toEqual([
			expect.objectContaining({ _id: otherId, name: longName }),
			expect.objectContaining({ name: rawName }),
		]);
	});

	it("reports usage and removes only the deleted tag from expenses", async () => {
		const { owner, cycle } = await setup();
		const tagId = await owner.mutation(api.tags.create, { name: "Shared" });
		const otherId = await owner.mutation(api.tags.create, { name: "Other" });
		const expense = await owner.mutation(api.expenses.create, {
			accountId: null,
			amount: 5,
			date: "2026-01-03",
			tagIds: [tagId, otherId],
		});
		await owner.mutation(api.expenses.create, {
			accountId: null,
			amount: 2,
			date: "2026-01-04",
			tagIds: [tagId],
		});
		const untouched = await owner.mutation(api.expenses.create, {
			accountId: null,
			amount: 1,
			date: "2026-01-05",
		});
		expect(await owner.query(api.tags.listWithUsage, {})).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ _id: tagId, usageCount: 2 }),
				expect.objectContaining({ _id: otherId, usageCount: 1 }),
			])
		);
		expect(
			await owner.mutation(api.tags.update, { name: "Renamed", tagId })
		).toMatchObject({ name: "Renamed" });
		expect(await owner.mutation(api.tags.remove, { tagId })).toEqual({
			success: true,
		});
		expect(
			await owner.query(api.expenses.get, { expenseId: expense._id })
		).toMatchObject({
			cycleId: cycle._id,
			lastModifiedSource: "web",
			revision: 2,
			tagIds: [otherId],
			tagNames: ["Other"],
		});
		expect(
			await owner.query(api.expenses.get, { expenseId: untouched._id })
		).toMatchObject({ revision: 1, tagNames: [] });
		expect(
			(await owner.query(api.tags.list, {})).map((tag) => tag._id)
		).toEqual([otherId]);
		await owner.mutation(api.tags.remove, { tagId: otherId });
		expect(await owner.query(api.tags.listWithUsage, {})).toEqual([]);
	});

	it("rejects tag modifications by strangers or after deletion", async () => {
		const { owner, stranger } = await setup();
		const tagId = await owner.mutation(api.tags.create, { name: "Private" });
		expect(await stranger.query(api.tags.list, {})).toEqual([]);
		await expect(
			stranger.mutation(api.tags.update, { name: "Stolen", tagId })
		).rejects.toThrow("Tag not found");
		await expect(stranger.mutation(api.tags.remove, { tagId })).rejects.toThrow(
			"Tag not found"
		);
		await owner.mutation(api.tags.remove, { tagId });
		await expect(
			owner.mutation(api.tags.update, { name: "Gone", tagId })
		).rejects.toThrow("Tag not found");
		await expect(owner.mutation(api.tags.remove, { tagId })).rejects.toThrow(
			"Tag not found"
		);
	});
});
