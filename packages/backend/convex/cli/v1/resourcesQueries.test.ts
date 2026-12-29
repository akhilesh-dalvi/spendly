// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "../../_generated/api";
import { forEachSequential } from "../../lib/async";
import schema from "../../schema";
import { modules } from "../../test.setup";

const setup = async () => {
	const test = convexTest(schema, modules);
	const owner = test.withIdentity({ subject: "cli-resource-owner" });
	const userId = await owner.mutation(api.users.create, {
		email: "owner@example.com",
	});
	const cycle = await owner.mutation(api.cycles.create, {
		endDate: "2026-02-01",
		name: "January",
		startDate: "2026-01-01",
	});
	return { cycle, owner, test, userId };
};

describe("CLI tag usage", () => {
	const list = api.cli.v1.resources.listTagsWithUsage;

	it("counts distinct owned expenses by tag ID across all dates and returns only tag fields and counts", async () => {
		const { owner, test, userId } = await setup();
		const other = test.withIdentity({ subject: "other-tag-owner" });
		const otherUserId = await other.mutation(api.users.create, {
			email: "other@example.com",
		});
		const travel = await owner.mutation(api.tags.create, { name: "Travel" });
		const errands = await owner.mutation(api.tags.create, { name: "Errands" });
		const otherTag = await other.mutation(api.tags.create, { name: "Travel" });

		await test.run(async ({ db }) => {
			const insert = async (
				date: string,
				tags: (typeof travel)[],
				ownerId = userId
			) =>
				await db.insert("expenses", {
					amount: 99,
					createdAt: 0,
					date,
					spentOn: "Synthetic expense",
					tagIds: tags,
					userId: ownerId,
				});
			await insert("2025-01-01", [travel, travel, otherTag]);
			await insert("2026-01-08", [travel]);
			await insert("2026-01-09", []);
			await insert("2026-01-10", [errands, otherTag], otherUserId);
		});

		const summaries = await owner.query(api.cli.v1.resources.listTags, {});
		expect(summaries.map((tag) => tag.id)).toEqual([errands, travel]);
		expect(await owner.query(list, {})).toEqual({
			complete: true,
			tags: summaries.map((tag) => ({
				...tag,
				usageCount: tag.id === travel ? 2 : 0,
			})),
		});
		await expect(test.query(list, {})).rejects.toMatchObject({
			data: { code: "AUTHENTICATION_REQUIRED" },
		});
	});

	it("allows 10,000 expenses but returns no counts above the row limit", async () => {
		const { owner, test, userId } = await setup();
		const tagId = await owner.mutation(api.tags.create, { name: "Travel" });
		const insert = async (count: number) =>
			await test.run(async ({ db }) => {
				await forEachSequential(Array.from({ length: count }), async () => {
					await db.insert("expenses", {
						amount: 1,
						createdAt: 0,
						date: "2026-01-03",
						tagIds: [tagId],
						userId,
					});
				});
			});
		await insert(10_000);
		expect(await owner.query(list, {})).toMatchObject({
			complete: true,
			tags: [{ id: tagId, usageCount: 10_000 }],
		});
		await insert(1);
		expect(await owner.query(list, {})).toMatchObject({
			complete: false,
			tags: [{ id: tagId, usageCount: null }],
		});
	}, 15_000);

	it("returns no counts when the expense byte limit interrupts the scan and skips it without tags", async () => {
		const { owner, test, userId } = await setup();
		const spentOn = "a".repeat(900_000);
		await test.run(async ({ db }) => {
			await forEachSequential(Array.from({ length: 5 }), async () => {
				await db.insert("expenses", {
					amount: 1,
					createdAt: 0,
					date: "2026-01-03",
					spentOn,
					userId,
				});
			});
		});
		expect(await owner.query(list, {})).toEqual({ complete: true, tags: [] });
		const tagId = await owner.mutation(api.tags.create, { name: "Errands" });
		expect(await owner.query(list, {})).toMatchObject({
			complete: false,
			tags: [{ id: tagId, usageCount: null }],
		});
	});
});

describe("CLI category type edit", () => {
	const preview = api.cli.v1.resources.previewCategoryTypeEdit;
	const edit = api.cli.v1.resources.editCategoryType;

	it("updates the same type in place and preserves linked records and omitted fields", async () => {
		const { cycle, owner, test } = await setup();
		const type = await owner.mutation(api.categories.createType, {
			name: "Travel",
			order: 20,
		});
		if (!type) {
			throw new Error("Expected category type");
		}
		const category = await owner.mutation(api.categories.create, {
			categoryTypeId: type._id,
			cycleId: cycle._id,
			isHidden: true,
			name: "Flights",
			plannedAmount: 250,
		});
		if (!category) {
			throw new Error("Expected category");
		}
		const expense = await owner.mutation(api.expenses.create, {
			amount: 85,
			categoryId: category._id,
			date: "2026-01-10",
		});
		const readLinks = async () =>
			await test.run(async (ctx) => [
				await ctx.db.get(category._id),
				await ctx.db.get(expense._id),
			]);
		const linkedBefore = await readLinks();
		const input = { categoryTypeId: type._id, name: "  Trips  " };
		const result = await owner.query(preview, input);
		expect(result).toMatchObject({
			after: { color: null, id: type._id, name: "Trips" },
			before: { color: null, id: type._id, name: "Travel" },
		});
		expect(await test.run(async (ctx) => await ctx.db.get(type._id))).toEqual(
			type
		);
		const request = {
			...input,
			expectedEditSnapshot: result.editSnapshot,
			idempotencyKey: "type-rename",
		};
		expect(await owner.mutation(edit, request)).toEqual(result.after);
		const color = { categoryTypeId: type._id, color: "#14b8a6" };
		const recolor = await owner.query(preview, color);
		expect(
			await owner.mutation(edit, {
				...color,
				expectedEditSnapshot: recolor.editSnapshot,
				idempotencyKey: "type-recolor",
			})
		).toEqual({ color: "#14b8a6", id: type._id, name: "Trips" });
		expect(await owner.mutation(edit, request)).toEqual(result.after);
		await expect(
			owner.mutation(edit, { ...request, name: "Tours" })
		).rejects.toMatchObject({ data: { code: "IDEMPOTENCY_CONFLICT" } });
		expect(await readLinks()).toEqual(linkedBefore);
		expect(await test.run(async (ctx) => await ctx.db.get(type._id))).toEqual({
			...type,
			color: "#14b8a6",
			name: "Trips",
		});
	});

	it("rejects stale state and changed patches and rechecks duplicates at save", async () => {
		const { owner } = await setup();
		const type = await owner.mutation(api.categories.createType, {
			color: "#3b82f6",
			name: "Travel",
		});
		if (!type) {
			throw new Error("Expected category type");
		}
		const input = { categoryTypeId: type._id, name: "Trips" };
		const reviewed = await owner.query(preview, input);
		const request = {
			...input,
			expectedEditSnapshot: reviewed.editSnapshot,
			idempotencyKey: "type-rename",
		};
		const conflict = { data: { code: "CATEGORY_TYPE_EDIT_CONFLICT" } };
		await expect(
			owner.mutation(edit, { ...request, color: "#14b8a6" })
		).rejects.toMatchObject(conflict);
		await owner.mutation(api.categories.updateType, {
			color: "#112233",
			id: type._id,
			name: "Travel",
		});
		await expect(owner.mutation(edit, request)).rejects.toMatchObject(conflict);
		const refreshed = await owner.query(preview, input);
		await owner.mutation(api.categories.createType, { name: "Trips" });
		const duplicate = { data: { code: "CATEGORY_TYPE_NAME_CONFLICT" } };
		await expect(owner.query(preview, input)).rejects.toMatchObject(duplicate);
		await expect(
			owner.mutation(edit, {
				...request,
				expectedEditSnapshot: refreshed.editSnapshot,
			})
		).rejects.toMatchObject(duplicate);
	});

	it("scopes type edits to the owner and validates both entry points", async () => {
		const { owner, test } = await setup();
		const stranger = test.withIdentity({ subject: "other-type-owner" });
		await stranger.mutation(api.users.create, { email: "other@example.com" });
		const type = await owner.mutation(api.categories.createType, {
			name: "Travel",
		});
		if (!type) {
			throw new Error("Expected category type");
		}
		const input = { categoryTypeId: type._id, name: "Trips" };
		const { editSnapshot } = await owner.query(preview, input);
		const commit = {
			expectedEditSnapshot: editSnapshot,
			idempotencyKey: "type-edit",
		};
		const notFound = { data: { code: "RESOURCE_NOT_FOUND" } };
		await expect(stranger.query(preview, input)).rejects.toMatchObject(
			notFound
		);
		await expect(
			stranger.mutation(edit, { ...input, ...commit })
		).rejects.toMatchObject(notFound);
		await expect(
			owner.query(preview, { ...input, categoryTypeId: "missing" })
		).rejects.toMatchObject(notFound);
		await forEachSequential(
			[
				{},
				{ color: "teal" },
				{ name: "\nTrips" },
				{ name: " ".repeat(3) },
				{ name: "a".repeat(101) },
			],
			async (patch) => {
				const invalid = { categoryTypeId: type._id, ...patch };
				const error = { data: { code: "INVALID_INPUT" } };
				await expect(owner.query(preview, invalid)).rejects.toMatchObject(
					error
				);
				await expect(
					owner.mutation(edit, { ...invalid, ...commit })
				).rejects.toMatchObject(error);
			}
		);
	});
});

describe("CLI category type usage", () => {
	const list = api.cli.v1.resources.listCategoryTypes;
	const limitError = { data: { code: "RESOURCE_LIMIT_EXCEEDED" } };

	it("counts owned categories across cycles, including hidden ones, and lists unused types", async () => {
		const { cycle, owner, test } = await setup();
		const next = await owner.mutation(api.cycles.create, {
			endDate: "2026-03-01",
			name: "February",
			startDate: "2026-02-01",
		});
		const travel = await owner.mutation(api.categories.createType, {
			color: "#14b8a6",
			name: "Travel",
		});
		const hobbies = await owner.mutation(api.categories.createType, {
			name: "Hobbies",
		});
		if (!(travel && hobbies)) {
			throw new Error("Expected category types");
		}
		await owner.mutation(api.categories.create, {
			categoryTypeId: travel._id,
			cycleId: cycle._id,
			name: "Flights",
		});
		await owner.mutation(api.categories.create, {
			categoryTypeId: travel._id,
			cycleId: next._id,
			isHidden: true,
			name: "Flights",
		});
		await owner.mutation(api.categories.create, {
			cycleId: cycle._id,
			name: "Unassigned",
		});
		const stranger = test.withIdentity({ subject: "cli-resource-stranger" });
		const strangerId = await stranger.mutation(api.users.create, {
			email: "stranger@example.com",
		});
		await test.run(async (ctx) => {
			await ctx.db.insert("categories", {
				categoryTypeId: travel._id,
				createdAt: 0,
				cycleId: cycle._id,
				name: "Foreign link",
				order: 0,
				userId: strangerId,
			});
		});
		const rows = await owner.query(list, {});
		expect(
			rows.filter(({ id }) => id === travel._id || id === hobbies._id)
		).toEqual([
			{ color: null, id: hobbies._id, name: "Hobbies", usageCount: 0 },
			{ color: "#14b8a6", id: travel._id, name: "Travel", usageCount: 2 },
		]);
		expect((await stranger.query(list, {})).map(({ id }) => id)).not.toContain(
			travel._id
		);
		await expect(test.query(list, {})).rejects.toMatchObject({
			data: { code: "AUTHENTICATION_REQUIRED" },
		});
	});

	// Seeding 10,001 records can exceed the default timeout under CI coverage.
	it("returns the exact category count at the scan boundary and rejects overflow", {
		timeout: 20_000,
	}, async () => {
		const { cycle, owner, test, userId } = await setup();
		const [type] = await owner.query(api.categories.listTypes, {});
		if (!type) {
			throw new Error("Expected a default category type");
		}
		const insert = async (count: number) => {
			await test.run(async (ctx) => {
				await forEachSequential(Array.from({ length: count }), async () => {
					await ctx.db.insert("categories", {
						categoryTypeId: type._id,
						createdAt: 0,
						cycleId: cycle._id,
						name: "Flights",
						order: 0,
						userId,
					});
				});
			});
		};
		await insert(10_000);
		expect(await owner.query(list, {})).toContainEqual(
			expect.objectContaining({ id: type._id, usageCount: 10_000 })
		);
		await insert(1);
		await expect(owner.query(list, {})).rejects.toMatchObject(limitError);
	});

	it("returns all types at the type boundary and rejects overflow", async () => {
		const { owner, test, userId } = await setup();
		const existing = await owner.query(list, {});
		const insert = async (count: number) => {
			await test.run(async (ctx) => {
				await forEachSequential(
					Array.from({ length: count }, (_, order) => order),
					async (order) => {
						await ctx.db.insert("category_types", {
							createdAt: 0,
							name: `Type ${order}`,
							order,
							userId,
						});
					}
				);
			});
		};
		await insert(1000 - existing.length);
		expect(await owner.query(list, {})).toHaveLength(1000);
		await insert(1);
		await expect(owner.query(list, {})).rejects.toMatchObject(limitError);
	});
});

describe("guarded CLI category type deletion", () => {
	const preview = api.cli.v1.resources.previewCategoryTypeDelete;
	const remove = api.cli.v1.resources.deleteCategoryType;

	const seedType = async () => {
		const fixture = await setup();
		const type = await fixture.owner.mutation(api.categories.createType, {
			name: "Travel",
		});
		if (!type) {
			throw new Error("Expected a type");
		}
		return { ...fixture, categoryTypeId: type._id };
	};

	it("reviews visible and hidden links across cycles, preserves financial records, and replays", async () => {
		const { categoryTypeId, cycle, owner, test } = await seedType();
		const feb = await owner.mutation(api.cycles.create, {
			endDate: "2026-03-01",
			name: "February",
			startDate: "2026-02-01",
		});
		const hotels = await owner.mutation(api.categories.create, {
			categoryTypeId,
			cycleId: cycle._id,
			name: "Hotels",
			plannedAmount: 100,
		});
		const flights = await owner.mutation(api.categories.create, {
			categoryTypeId,
			cycleId: feb._id,
			isHidden: true,
			name: "Flights",
			plannedAmount: 250,
		});
		const [accountType] = await owner.query(api.accountTypes.list, {});
		if (!(hotels && flights && accountType)) {
			throw new Error("Expected fixture resources");
		}
		const { id: accountId } = await owner.mutation(api.cli.v1.accounts.create, {
			accountTypeId: accountType._id,
			date: "2026-01-01",
			idempotencyKey: "type-delete-account",
			name: "Checking",
			startingBalance: 100,
		});
		const expense = await owner.mutation(api.cli.v1.expenses.create, {
			accountId,
			amount: 35,
			categoryId: hotels._id,
			date: "2026-01-02",
			idempotencyKey: "type-delete-expense",
		});
		const readFinancial = () =>
			test.run(async (ctx) => ({
				account: await ctx.db.get(accountId),
				expense: await ctx.db.get(expense.id),
				ledger: await ctx.db
					.query("account_transactions")
					.withIndex("by_accountId_date", (q) => q.eq("accountId", accountId))
					.collect(),
			}));
		const readSummary = () =>
			owner.query(api.cli.v1.resources.getSummary, {
				cycleId: cycle._id,
				today: "2026-01-02",
			});
		const before = await readFinancial();
		const summaryBefore = await readSummary();
		const countOnly = await owner.mutation(preview, { categoryTypeId });
		expect(countOnly.affectedCategoryCount).toBe(2);
		expect(countOnly).not.toHaveProperty("categories");
		const approval = await owner.mutation(preview, {
			categoryTypeId,
			includeCategories: true,
		});
		expect(approval.categories).toEqual(
			expect.arrayContaining([
				{ cycleId: cycle._id, id: hotels._id, isHidden: false, name: "Hotels" },
				{ cycleId: feb._id, id: flights._id, isHidden: true, name: "Flights" },
			])
		);
		const input = {
			agent: true,
			categoryTypeId,
			confirmationToken: approval.confirmationToken,
			idempotencyKey: "type-delete-commit",
		};
		const result = await owner.mutation(remove, input);
		expect(result).toMatchObject({ deleted: true, unlinkedCategoryCount: 2 });
		expect(
			await test.run(async (ctx) => [
				await ctx.db.get(categoryTypeId),
				await ctx.db.get(hotels._id),
				await ctx.db.get(flights._id),
			])
		).toEqual([
			null,
			{ ...hotels, categoryTypeId: undefined },
			{ ...flights, categoryTypeId: undefined },
		]);
		expect(await readFinancial()).toEqual(before);
		const summaryAfter = await readSummary();
		expect(summaryAfter.totalSpent).toBe(summaryBefore.totalSpent);
		expect(summaryAfter.totalPlanned).toBe(summaryBefore.totalPlanned);
		expect(
			summaryAfter.types.find((type) => type.typeId === categoryTypeId)
		).toBeUndefined();
		expect(
			summaryAfter.types.find((type) => type.typeId === null)
		).toMatchObject({
			categories: [
				{ categoryId: hotels._id, name: "Hotels", planned: 100, spent: 35 },
			],
			totalPlanned: 100,
			totalSpent: 35,
		});
		await expect(
			owner.mutation(api.categories.update, { categoryTypeId, id: hotels._id })
		).rejects.toThrow("UNAUTHORIZED");
		await expect(
			owner.mutation(api.categories.create, {
				categoryTypeId,
				cycleId: cycle._id,
				name: "Stale",
			})
		).rejects.toThrow("UNAUTHORIZED");
		await expect(
			owner.mutation(remove, {
				...input,
				idempotencyKey: "fresh-key-used-token",
			})
		).rejects.toMatchObject({
			data: { code: "DELETION_CONFIRMATION_INVALID" },
		});
		await test.run(
			async (ctx) => await ctx.db.delete(approval.confirmationToken)
		);
		expect(await owner.mutation(remove, input)).toEqual(result);
		await expect(
			owner.mutation(remove, { ...input, agent: false })
		).rejects.toMatchObject({ data: { code: "IDEMPOTENCY_CONFLICT" } });
	});

	it("rejects a same-count swap, new type metadata, expired approval, and foreign links", async () => {
		const { categoryTypeId, cycle, owner, test } = await seedType();
		const stranger = test.withIdentity({ subject: "cli-type-delete-stranger" });
		const strangerId = await stranger.mutation(api.users.create, {
			email: "stranger@example.com",
		});
		const strangerCycle = await stranger.mutation(api.cycles.create, {
			endDate: "2026-02-01",
			name: "January",
			startDate: "2026-01-01",
		});
		const first = await owner.mutation(api.categories.create, {
			categoryTypeId,
			cycleId: cycle._id,
			name: "First",
		});
		const second = await owner.mutation(api.categories.create, {
			cycleId: cycle._id,
			name: "Second",
		});
		if (!(first && second)) {
			throw new Error("Expected categories");
		}
		const approval = await owner.mutation(preview, { categoryTypeId });
		const input = {
			categoryTypeId,
			confirmationToken: approval.confirmationToken,
			idempotencyKey: "type-delete-stale",
		};
		const invalid = { data: { code: "DELETION_CONFIRMATION_INVALID" } };
		const notFound = { data: { code: "RESOURCE_NOT_FOUND" } };
		await expect(
			stranger.mutation(preview, { categoryTypeId })
		).rejects.toMatchObject(notFound);
		await expect(stranger.mutation(remove, input)).rejects.toMatchObject(
			invalid
		);
		await expect(
			stranger.mutation(api.categories.create, {
				categoryTypeId,
				cycleId: strangerCycle._id,
				name: "Foreign",
			})
		).rejects.toThrow("UNAUTHORIZED");
		await test.run(async (ctx) => {
			await ctx.db.patch(first._id, { categoryTypeId: undefined });
			await ctx.db.patch(second._id, { categoryTypeId });
		});
		await expect(owner.mutation(remove, input)).rejects.toMatchObject(invalid);
		const fresh = await owner.mutation(preview, { categoryTypeId });
		await owner.mutation(api.categories.updateType, {
			id: categoryTypeId,
			name: "Trips",
		});
		await expect(
			owner.mutation(remove, {
				...input,
				confirmationToken: fresh.confirmationToken,
			})
		).rejects.toMatchObject(invalid);
		const timed = await owner.mutation(preview, { categoryTypeId });
		await test.run(
			async (ctx) =>
				await ctx.db.patch(timed.confirmationToken, { expiresAt: 1 })
		);
		await expect(
			owner.mutation(remove, {
				...input,
				confirmationToken: timed.confirmationToken,
			})
		).rejects.toMatchObject({
			data: { code: "DELETION_CONFIRMATION_EXPIRED" },
		});
		const beforeForeign = await owner.mutation(preview, { categoryTypeId });
		// Simulate an inconsistent legacy assignment, not a supported Web write.
		await test.run(
			async (ctx) =>
				await ctx.db.insert("categories", {
					categoryTypeId,
					createdAt: 1,
					cycleId: strangerCycle._id,
					name: "Legacy",
					order: 0,
					userId: strangerId,
				})
		);
		await expect(
			owner.mutation(preview, { categoryTypeId })
		).rejects.toMatchObject(notFound);
		await expect(
			owner.mutation(remove, {
				...input,
				confirmationToken: beforeForeign.confirmationToken,
			})
		).rejects.toMatchObject(notFound);
		expect(
			await test.run(async (ctx) => await ctx.db.get(second._id))
		).toMatchObject({ categoryTypeId });
		expect(
			await test.run(async (ctx) => await ctx.db.get(categoryTypeId))
		).toMatchObject({ name: "Trips" });
	});

	it("allows an unused type and refuses over-limit preview or commit without unlinking", async () => {
		const { categoryTypeId, cycle, owner, test, userId } = await seedType();
		const empty = await owner.mutation(
			api.cli.v1.resources.createCategoryType,
			{ idempotencyKey: "create-unused-type", name: "Unused" }
		);
		const unused = await owner.mutation(preview, {
			categoryTypeId: empty.id,
			includeCategories: true,
		});
		expect(unused).toMatchObject({ affectedCategoryCount: 0, categories: [] });
		expect(
			await owner.mutation(remove, {
				categoryTypeId: empty.id,
				confirmationToken: unused.confirmationToken,
				idempotencyKey: "delete-unused-type",
			})
		).toMatchObject({ unlinkedCategoryCount: 0 });
		const insert = (count: number) =>
			test.run(async (ctx) => {
				await forEachSequential(
					Array.from({ length: count }).keys(),
					async (order) => {
						await ctx.db.insert("categories", {
							categoryTypeId,
							createdAt: 1,
							cycleId: cycle._id,
							name: "Linked",
							order,
							userId,
						});
					}
				);
			});
		await insert(500);
		const atLimit = await owner.mutation(preview, { categoryTypeId });
		expect(atLimit.affectedCategoryCount).toBe(500);
		await insert(1);
		const limit = { data: { code: "RESOURCE_LIMIT_EXCEEDED" } };
		await expect(
			owner.mutation(preview, { categoryTypeId })
		).rejects.toMatchObject(limit);
		await expect(
			owner.mutation(remove, {
				categoryTypeId,
				confirmationToken: atLimit.confirmationToken,
				idempotencyKey: "delete-over-limit",
			})
		).rejects.toMatchObject(limit);
		expect(
			await test.run(
				async (ctx) =>
					await ctx.db
						.query("categories")
						.withIndex("by_categoryTypeId", (q) =>
							q.eq("categoryTypeId", categoryTypeId)
						)
						.collect()
			)
		).toHaveLength(501);
	});
});

describe("guarded CLI category deletion", () => {
	const preview = api.cli.v1.resources.previewCategoryDelete;
	const remove = api.cli.v1.resources.deleteCategory;
	const seedDelete = async () => {
		const fixture = await setup();
		const { cycle, owner } = fixture;
		if (!cycle) {
			throw new Error("Expected cycle");
		}
		const category = await owner.mutation(api.categories.create, {
			cycleId: cycle._id,
			name: "Takeout",
			plannedAmount: 120,
		});
		if (!category) {
			throw new Error("Expected category");
		}
		return { ...fixture, categoryId: category._id };
	};

	it("previews exact links on request and deletes only the plan and category links, with replay", async () => {
		const { categoryId, owner, test } = await seedDelete();
		const [type] = await owner.query(api.accountTypes.list, {});
		if (!type) {
			throw new Error("Expected account type");
		}
		const { id: accountId } = await owner.mutation(api.cli.v1.accounts.create, {
			accountTypeId: type._id,
			date: "2026-01-01",
			idempotencyKey: "delete-plan-account",
			name: "Checking",
			startingBalance: 100,
		});
		const { id: expenseId } = await owner.mutation(api.cli.v1.expenses.create, {
			accountId,
			amount: 15,
			categoryId,
			date: "2026-01-02",
			idempotencyKey: "delete-plan-expense",
			spentOn: "Pizza",
		});
		const readExpense = () =>
			test.run(async (ctx) => await ctx.db.get(expenseId));
		const readAccountHistory = () =>
			Promise.all([
				owner.query(api.cli.v1.accounts.get, { accountId }),
				owner.query(api.cli.v1.accounts.listTransactions, { accountId }),
			]);
		const [expenseBefore, historyBefore] = await Promise.all([
			readExpense(),
			readAccountHistory(),
		]);
		const summary = await owner.mutation(preview, { categoryId });
		expect(summary.affectedExpenseCount).toBe(1);
		expect(summary).not.toHaveProperty("expenses");
		const reviewed = await owner.mutation(preview, {
			categoryId,
			includeExpenses: true,
		});
		expect(reviewed).toMatchObject({
			category: { plannedAmount: 120 },
			expenses: [{ amount: 15, description: "Pizza", id: expenseId }],
		});
		expect(await readExpense()).toEqual(expenseBefore);
		const input = {
			agent: true,
			categoryId,
			confirmationToken: reviewed.confirmationToken,
			idempotencyKey: "delete-plan-commit",
		};
		const result = await owner.mutation(remove, input);
		expect(result).toMatchObject({
			deleted: true,
			uncategorizedExpenseCount: 1,
		});
		expect(
			await test.run(async (ctx) => await ctx.db.get(categoryId))
		).toBeNull();
		const after = await readExpense();
		expect(after).not.toHaveProperty("categoryId");
		expect(after).toEqual({
			...expenseBefore,
			categoryId: undefined,
			lastModifiedSource: "cli_agent",
			revision: 2,
		});
		expect(await readAccountHistory()).toEqual(historyBefore);
		await test.run(
			async (ctx) => await ctx.db.delete(reviewed.confirmationToken)
		);
		expect(await owner.mutation(remove, input)).toEqual(result);
		await expect(
			owner.mutation(remove, { ...input, agent: false })
		).rejects.toMatchObject({ data: { code: "IDEMPOTENCY_CONFLICT" } });
	});

	it("refuses a same-count swap, foreign ownership and an expired confirmation", async () => {
		const { categoryId, owner, test, userId } = await seedDelete();
		const seedExpense = async () =>
			await test.run(
				async (ctx) =>
					await ctx.db.insert("expenses", {
						amount: 0,
						categoryId,
						createdAt: 1,
						date: "2026-01-02",
						userId,
					})
			);
		const first = await seedExpense();
		const reviewed = await owner.mutation(preview, { categoryId });
		const input = {
			categoryId,
			confirmationToken: reviewed.confirmationToken,
			idempotencyKey: "delete-stale-impact",
		};
		const second = await seedExpense();
		await test.run(
			async (ctx) => await ctx.db.patch(first, { categoryId: undefined })
		);
		await expect(owner.mutation(remove, input)).rejects.toMatchObject({
			data: { code: "DELETION_CONFIRMATION_INVALID" },
		});
		expect(
			await test.run(async (ctx) => await ctx.db.get(second))
		).toMatchObject({ categoryId });
		expect(
			await test.run(async (ctx) => await ctx.db.get(categoryId))
		).not.toBeNull();

		const other = test.withIdentity({ subject: "foreign-category-delete" });
		const foreignUser = await other.mutation(api.users.create, {
			email: "other@example.com",
		});
		await expect(other.mutation(remove, input)).rejects.toMatchObject({
			data: { code: "DELETION_CONFIRMATION_INVALID" },
		});
		await test.run(
			async (ctx) => await ctx.db.patch(second, { userId: foreignUser })
		);
		await expect(owner.mutation(preview, { categoryId })).rejects.toMatchObject(
			{ data: { code: "RESOURCE_NOT_FOUND" } }
		);
		await test.run(
			async (ctx) =>
				await ctx.db.patch(reviewed.confirmationToken, { expiresAt: 1 })
		);
		await expect(owner.mutation(remove, input)).rejects.toMatchObject({
			data: { code: "DELETION_CONFIRMATION_EXPIRED" },
		});
	});

	it.each([
		{ count: 101, description: "" },
		{ count: 2, description: "x".repeat(600_000) },
	])(
		"refuses excessive rows or bytes without modifying linked expenses (count: $count)",
		async ({ count, description }) => {
			const { categoryId, owner, test, userId } = await seedDelete();
			const { confirmationToken } = await owner.mutation(preview, {
				categoryId,
			});
			await test.run(async (ctx) => {
				await forEachSequential(
					Array.from({ length: count }, (_, index) => index),
					async (index) => {
						await ctx.db.insert("expenses", {
							amount: 1,
							categoryId,
							createdAt: index,
							date: "2026-01-02",
							spentOn: description,
							userId,
						});
					}
				);
			});
			await expect(
				owner.mutation(preview, { categoryId })
			).rejects.toMatchObject({ data: { code: "RESOURCE_LIMIT_EXCEEDED" } });
			const links = await test.run(
				async (ctx) =>
					await ctx.db
						.query("expenses")
						.withIndex("by_categoryId", (q) => q.eq("categoryId", categoryId))
						.collect()
			);
			await expect(
				owner.mutation(remove, {
					categoryId,
					confirmationToken,
					idempotencyKey: "over-limit-category-delete",
				})
			).rejects.toMatchObject({ data: { code: "RESOURCE_LIMIT_EXCEEDED" } });
			expect(links).toHaveLength(count);
			expect(
				await test.run(async (ctx) => await ctx.db.get(categoryId))
			).not.toBeNull();
		}
	);
});

describe("standalone CLI tag creation", () => {
	const preview = api.cli.v1.resources.previewTagCreate;
	const create = api.cli.v1.resources.createTag;

	it("previews without saving and creates an unused tag without changing financial state", async () => {
		const { owner } = await setup();
		const [type] = await owner.query(api.accountTypes.list, {});
		if (!type) {
			throw new Error("Expected an account type");
		}
		const { id: accountId } = await owner.mutation(api.cli.v1.accounts.create, {
			accountTypeId: type._id,
			date: "2026-01-01",
			idempotencyKey: "seed-tag-test-account",
			name: "Wallet",
			startingBalance: 100,
		});
		const { id: expenseId } = await owner.mutation(api.cli.v1.expenses.create, {
			accountId,
			amount: 5,
			date: "2026-01-02",
			idempotencyKey: "seed-tag-test-expense",
		});
		const readState = () =>
			Promise.all([
				owner.query(api.cli.v1.expenses.get, { expenseId }),
				owner.query(api.cli.v1.accounts.get, { accountId }),
				owner.query(api.cli.v1.accounts.listTransactions, { accountId }),
			]);
		const before = await readState();
		const input = { name: "  Work  " };
		expect(await owner.query(preview, input)).toEqual({ name: "Work" });
		expect(await owner.query(api.tags.list, {})).toEqual([]);

		const tag = await owner.mutation(create, {
			...input,
			idempotencyKey: "create-work-tag",
		});
		expect(tag).toEqual({ id: expect.any(String), name: "Work" });
		expect(await owner.query(api.tags.listWithUsage, {})).toEqual([
			expect.objectContaining({ _id: tag.id, name: "Work", usageCount: 0 }),
		]);
		expect(await readState()).toEqual(before);
	});

	it("rechecks case and whitespace on commit and scopes names and keys to the signed-in user", async () => {
		const { owner, test } = await setup();
		const other = test.withIdentity({ subject: "another-tag-owner" });
		await other.mutation(api.users.create, { email: "another@example.com" });
		const input = { name: "Work" };
		const request = { ...input, idempotencyKey: "same-tag-key" };
		await expect(test.query(preview, input)).rejects.toMatchObject({
			data: { code: "AUTHENTICATION_REQUIRED" },
		});
		await expect(test.mutation(create, request)).rejects.toMatchObject({
			data: { code: "AUTHENTICATION_REQUIRED" },
		});

		expect(await owner.query(preview, input)).toEqual(input);
		const webId = await owner.mutation(api.tags.create, { name: " wOrK " });
		const conflict = { data: { code: "TAG_NAME_CONFLICT", retryable: false } };
		await expect(owner.mutation(create, request)).rejects.toMatchObject(
			conflict
		);
		await expect(owner.query(preview, input)).rejects.toMatchObject(conflict);
		await expect(
			owner.mutation(create, { ...request, name: "wOrK" })
		).rejects.toMatchObject(conflict);
		expect(await owner.query(api.tags.list, {})).toEqual([
			expect.objectContaining({ _id: webId, name: " wOrK " }),
		]);

		await owner.mutation(create, { ...request, name: "Travel" });
		const otherTag = await other.mutation(create, request);
		expect(otherTag).toMatchObject(input);
		expect(otherTag.id).not.toBe(webId);
		expect(await other.query(api.tags.list, {})).toEqual([
			expect.objectContaining({ _id: otherTag.id, name: "Work" }),
		]);
	});

	it("replays the same request and rejects a new key for the same name", async () => {
		const { owner } = await setup();
		const request = { idempotencyKey: "replay-tag-key", name: "Work" };
		const [first, second] = await Promise.all([
			owner.mutation(create, request),
			owner.mutation(create, request),
		]);
		expect(second).toEqual(first);
		await expect(
			owner.mutation(create, { ...request, name: "Other" })
		).rejects.toMatchObject({ data: { code: "IDEMPOTENCY_CONFLICT" } });
		await expect(
			owner.mutation(create, { ...request, idempotencyKey: "new-work-key" })
		).rejects.toMatchObject({ data: { code: "TAG_NAME_CONFLICT" } });
		expect(await owner.query(api.tags.list, {})).toHaveLength(1);
	});

	it.each(["standalone", "inline"])(
		"creates only one tag when a competing %s request uses a case variant",
		async (competitor) => {
			const { owner } = await setup();
			const outcomes = await Promise.allSettled([
				owner.mutation(create, {
					idempotencyKey: "race-tag-key",
					name: "Work",
				}),
				competitor === "inline"
					? owner.mutation(api.cli.v1.expenses.create, {
							amount: 5,
							date: "2026-01-02",
							idempotencyKey: "race-expense-key",
							newTagNames: [" work "],
						})
					: owner.mutation(create, {
							idempotencyKey: "race-tag-variant-key",
							name: " work ",
						}),
			]);
			expect(outcomes).toEqual(
				expect.arrayContaining([
					expect.objectContaining({ status: "fulfilled" }),
					expect.objectContaining({
						reason: expect.objectContaining({
							data: expect.objectContaining({ code: "TAG_NAME_CONFLICT" }),
						}),
						status: "rejected",
					}),
				])
			);
			expect(await owner.query(api.tags.list, {})).toHaveLength(1);
		}
	);

	it.each(["   ", "x".repeat(101), "Work\u0007", "\nWork", "Work\u2028tag"])(
		"rejects invalid tag name %j during preview and save",
		async (name) => {
			const { owner } = await setup();
			const error = { data: { code: "INVALID_INPUT" } };
			await expect(owner.query(preview, { name })).rejects.toMatchObject(error);
			await expect(
				owner.mutation(create, { idempotencyKey: "invalid-tag-key", name })
			).rejects.toMatchObject(error);
			expect(await owner.query(api.tags.list, {})).toEqual([]);
		}
	);

	it("allows the last listable tag and preserves replay at the cap", async () => {
		const { owner, test, userId } = await setup();
		await test.run(async (ctx) => {
			await forEachSequential(
				Array.from({ length: 999 }, (_, index) => index),
				async (index) => {
					await ctx.db.insert("tags", {
						createdAt: 0,
						name: `Tag ${index}`,
						userId,
					});
				}
			);
		});
		const name = "🌱".repeat(100);
		const request = { idempotencyKey: "last-tag-key", name };
		expect(await owner.query(preview, { name })).toEqual({ name });
		const saved = await owner.mutation(create, request);
		const overflow = { name: "Overflow" };
		const error = { data: { code: "RESOURCE_LIMIT_EXCEEDED" } };
		await expect(owner.query(preview, overflow)).rejects.toMatchObject(error);
		await expect(
			owner.mutation(create, {
				...overflow,
				idempotencyKey: "overflow-tag-key",
			})
		).rejects.toMatchObject(error);
		expect(await owner.mutation(create, request)).toEqual(saved);
		expect(await owner.query(api.cli.v1.resources.listTags, {})).toHaveLength(
			1000
		);
	});
});

describe("standalone CLI category type creation", () => {
	const preview = api.cli.v1.resources.previewCategoryTypeCreate;
	const create = api.cli.v1.resources.createCategoryType;

	it("previews without writing and returns a type ID usable by category add", async () => {
		const { cycle, owner } = await setup();
		const before = await owner.query(api.categories.listTypes, {});
		const input = { name: "  Travel  " };
		const proposal = { color: "#3b82f6", name: "Travel" };
		expect(await owner.query(preview, input)).toEqual(proposal);
		expect(await owner.query(api.categories.listTypes, {})).toEqual(before);
		const request = { ...input, idempotencyKey: "travel-type-001" };
		const type = await owner.mutation(create, request);
		expect(type).toEqual({ ...proposal, id: expect.any(String) });
		expect(await owner.mutation(create, request)).toEqual(type);
		await expect(
			owner.mutation(create, { ...request, color: "#14b8a6" })
		).rejects.toMatchObject({ data: { code: "IDEMPOTENCY_CONFLICT" } });
		expect(await owner.query(api.categories.listTypes, {})).toEqual([
			...before,
			expect.objectContaining({ ...proposal, _id: type.id, order: 3 }),
		]);
		expect(
			await owner.query(api.cli.v1.resources.listCategories, {
				cycleId: cycle._id,
			})
		).toEqual([]);
		expect(
			await owner.query(api.cli.v1.resources.getSummary, {
				cycleId: cycle._id,
				today: "2026-01-10",
			})
		).toMatchObject({
			totalPlanned: 0,
			totalSpent: 0,
			types: expect.arrayContaining([
				{
					categories: [],
					totalPlanned: 0,
					totalSpent: 0,
					typeId: type.id,
					typeName: "Travel",
				},
			]),
		});
		expect(
			await owner.mutation(api.cli.v1.resources.createCategory, {
				categoryTypeId: type.id,
				cycleId: cycle._id,
				idempotencyKey: "flights-category-001",
				name: "Flights",
			})
		).toMatchObject({ categoryType: type });
	});

	it("rechecks duplicates at commit and keeps names and keys scoped to the user", async () => {
		const { owner, test } = await setup();
		const other = test.withIdentity({ subject: "another-category-type-owner" });
		await other.mutation(api.users.create, { email: "another@example.com" });
		const input = { color: "#14B8A6", name: "Travel" };
		const request = { ...input, idempotencyKey: "same-type-key" };
		await expect(test.query(preview, input)).rejects.toMatchObject({
			data: { code: "AUTHENTICATION_REQUIRED" },
		});
		await expect(test.mutation(create, request)).rejects.toMatchObject({
			data: { code: "AUTHENTICATION_REQUIRED" },
		});
		expect(await owner.query(preview, input)).toEqual(input);
		const webType = await owner.mutation(api.categories.createType, {
			name: input.name,
			order: 20,
		});
		await expect(owner.mutation(create, request)).rejects.toMatchObject({
			data: { code: "CATEGORY_TYPE_NAME_CONFLICT" },
		});
		await expect(owner.query(preview, input)).rejects.toMatchObject({
			data: { code: "CATEGORY_TYPE_NAME_CONFLICT" },
		});
		const otherType = await other.mutation(create, request);
		const lowercase = await owner.mutation(create, {
			...request,
			name: "travel",
		});
		expect(otherType).toMatchObject(input);
		expect(otherType.id).not.toBe(webType?._id);
		expect(await owner.query(api.categories.listTypes, {})).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ _id: lowercase.id, order: 21 }),
			])
		);
		expect(await owner.query(api.categories.listTypes, {})).not.toEqual(
			expect.arrayContaining([expect.objectContaining({ _id: otherType.id })])
		);
	});

	it.each([
		{ name: "   " },
		{ name: "a".repeat(101) },
		{ name: "\nTravel" },
		{ name: "Tra\u001bvel" },
		{ color: "red", name: "Travel" },
		{ color: "#123456\n", name: "Travel" },
	])(
		"rejects invalid type fields in both preview and save: %j",
		async (input) => {
			const { owner } = await setup();
			await expect(owner.query(preview, input)).rejects.toMatchObject({
				data: { code: "INVALID_INPUT" },
			});
			await expect(
				owner.mutation(create, { ...input, idempotencyKey: "invalid-type" })
			).rejects.toMatchObject({
				data: { code: "INVALID_INPUT" },
			});
			expect(await owner.query(api.categories.listTypes, {})).toHaveLength(3);
		}
	);

	it("allows the last usable type, rejects overflow, and still permits replay", async () => {
		const { cycle, owner, test, userId } = await setup();
		await test.run(async (ctx) => {
			const orders = Array.from({ length: 996 }, (_, index) => index + 3);
			await forEachSequential(orders, async (order) => {
				await ctx.db.insert("category_types", {
					createdAt: 0,
					name: `Type ${order}`,
					order,
					userId,
				});
			});
		});
		const input = { name: "Last type" };
		const request = { ...input, idempotencyKey: "last-type-key" };
		const type = await owner.mutation(create, request);
		const overflow = { name: "Overflow" };
		await expect(owner.query(preview, overflow)).rejects.toMatchObject({
			data: { code: "CATEGORY_TYPE_LIMIT_REACHED" },
		});
		await expect(
			owner.mutation(create, { ...overflow, idempotencyKey: "overflow-key" })
		).rejects.toMatchObject({ data: { code: "CATEGORY_TYPE_LIMIT_REACHED" } });
		expect(await owner.mutation(create, request)).toEqual(type);
		expect(await owner.query(api.categories.listTypes, {})).toHaveLength(1000);
		expect(
			await owner.query(api.cli.v1.resources.listCategories, {
				cycleId: cycle._id,
			})
		).toEqual([]);
	});
});

describe("standalone CLI category creation", () => {
	it("previews without writing and replays a saved category through the same key", async () => {
		const { owner, cycle } = await setup();
		const type = await owner.mutation(api.categories.createType, {
			name: "Repairs",
		});
		if (!type) {
			throw new Error("Expected category type");
		}
		const [accountType] = await owner.query(api.cli.v1.accountTypes.list, {});
		const account = await owner.mutation(api.cli.v1.accounts.create, {
			accountTypeId: accountType.id,
			date: "2026-01-10",
			idempotencyKey: "category-test-account",
			name: "Synthetic wallet",
			startingBalance: 100,
		});
		const expense = await owner.mutation(api.expenses.create, {
			accountId: account.id,
			amount: 15,
			date: "2026-01-10",
			spentOn: "Test purchase",
		});
		const expenseBefore = await owner.query(api.expenses.get, {
			expenseId: expense._id,
		});
		const input = {
			categoryTypeId: type._id,
			cycleId: cycle._id,
			icon: "🔧",
			name: "  Bike repairs  ",
			plannedAmount: 0,
		};
		expect(
			await owner.query(api.cli.v1.resources.previewCategoryCreate, input)
		).toEqual({
			categoryType: { color: null, id: type._id, name: "Repairs" },
			cycleId: cycle._id,
			cycleName: "January",
			icon: "🔧",
			name: "Bike repairs",
			plannedAmount: 0,
			preferredCurrency: "USD",
		});
		expect(
			await owner.query(api.categories.list, { cycleId: cycle._id })
		).toEqual([]);

		const request = { ...input, idempotencyKey: "category-bike-001" };
		// Discard the first response, as a caller would after a lost reply.
		await owner.mutation(api.cli.v1.resources.createCategory, request);
		const [persisted] = await owner.query(api.categories.list, {
			cycleId: cycle._id,
		});
		const saved = await owner.mutation(
			api.cli.v1.resources.createCategory,
			request
		);
		expect(saved.id).toBe(persisted._id);
		await expect(
			owner.mutation(api.cli.v1.resources.createCategory, {
				...request,
				plannedAmount: 1,
			})
		).rejects.toMatchObject({ data: { code: "IDEMPOTENCY_CONFLICT" } });
		expect(
			await owner.query(api.cli.v1.resources.listCategories, {
				cycleId: cycle._id,
			})
		).toEqual([
			expect.objectContaining({
				id: saved.id,
				isHidden: false,
				name: "Bike repairs",
				plannedAmount: 0,
			}),
		]);
		expect(
			await owner.query(api.categories.get, { id: saved.id })
		).toMatchObject({
			categoryTypeId: type._id,
			cycleId: cycle._id,
			icon: "🔧",
			plannedAmount: 0,
		});
		expect(
			await owner.query(api.expenses.get, { expenseId: expense._id })
		).toEqual(expenseBefore);
		expect(
			await owner.query(api.cli.v1.accounts.get, { accountId: account.id })
		).toMatchObject({ currentBalance: 85 });
	});

	it.each([
		{ name: "   " },
		{ name: "control\ncharacter" },
		{ plannedAmount: -1 },
		{ plannedAmount: Number.POSITIVE_INFINITY },
		{ plannedAmount: Number.NaN },
		{ plannedAmount: 2 ** 46 },
		{ plannedAmount: 0.001 },
	])(
		"rejects invalid input %j on preview and commit without writing",
		async (invalid) => {
			const { owner, cycle } = await setup();
			const input = { cycleId: cycle._id, name: "Repairs", ...invalid };
			await expect(
				owner.query(api.cli.v1.resources.previewCategoryCreate, input)
			).rejects.toMatchObject({
				data: { code: "INVALID_INPUT" },
			});
			await expect(
				owner.mutation(api.cli.v1.resources.createCategory, {
					...input,
					idempotencyKey: "invalid-category",
				})
			).rejects.toMatchObject({
				data: { code: "INVALID_INPUT" },
			});
			expect(
				await owner.query(api.categories.list, { cycleId: cycle._id })
			).toEqual([]);
		}
	);

	it("checks auth, cycle ownership and type ownership, and rechecks a type removed after preview", async () => {
		const { owner, test, cycle } = await setup();
		const other = test.withIdentity({ subject: "category-stranger" });
		await other.mutation(api.users.create, { email: "stranger@example.com" });
		const [foreignType] = await other.query(api.categories.listTypes, {});
		const type = await owner.mutation(api.categories.createType, {
			name: "To remove",
		});
		if (!type) {
			throw new Error("Expected category type");
		}
		const input = { cycleId: cycle._id, name: "Repairs" };
		const commit = { ...input, idempotencyKey: "category-auth-key" };
		await expect(
			test.mutation(api.cli.v1.resources.createCategory, commit)
		).rejects.toMatchObject({ data: { code: "AUTHENTICATION_REQUIRED" } });
		await expect(
			other.mutation(api.cli.v1.resources.createCategory, commit)
		).rejects.toMatchObject({ data: { code: "RESOURCE_NOT_FOUND" } });
		const foreignInput = { ...input, categoryTypeId: foreignType._id };
		await expect(
			owner.query(api.cli.v1.resources.previewCategoryCreate, foreignInput)
		).rejects.toMatchObject({ data: { code: "RESOURCE_NOT_FOUND" } });
		await expect(
			owner.mutation(api.cli.v1.resources.createCategory, {
				...commit,
				...foreignInput,
			})
		).rejects.toMatchObject({ data: { code: "RESOURCE_NOT_FOUND" } });
		await owner.query(api.cli.v1.resources.previewCategoryCreate, {
			...input,
			categoryTypeId: type._id,
		});
		await owner.mutation(api.categories.deleteType, { id: type._id });
		await expect(
			owner.mutation(api.cli.v1.resources.createCategory, {
				...commit,
				categoryTypeId: type._id,
			})
		).rejects.toMatchObject({ data: { code: "RESOURCE_NOT_FOUND" } });
		expect(
			await owner.query(api.categories.list, { cycleId: cycle._id })
		).toEqual([]);
	});

	it("guards reviewed numeric creates and replays a saved request after a currency change", async () => {
		const { cycle, owner, test, userId } = await setup();
		const { createCategory, listCategories, previewCategoryCreate } =
			api.cli.v1.resources;
		const fields = { cycleId: cycle._id, name: "Bike repairs" };
		const input = { ...fields, plannedAmount: 0 };
		await test.run(async ({ db }) => db.patch(userId, { currency: undefined }));
		const preview = await owner.query(previewCategoryCreate, input);
		expect(preview.preferredCurrency).toBe("USD");
		expect(await owner.query(previewCategoryCreate, fields)).not.toHaveProperty(
			"preferredCurrency"
		);
		const request = {
			...input,
			expectedPreferredCurrency: preview.preferredCurrency,
			idempotencyKey: "reviewed-category-create",
		};
		const readCategories = () =>
			owner.query(listCategories, { cycleId: cycle._id });
		await owner.mutation(api.users.updateCurrency, { currency: "EUR" });
		await expect(owner.mutation(createCategory, request)).rejects.toMatchObject(
			{
				data: { code: "PREFERRED_CURRENCY_CONFLICT", retryable: false },
			}
		);
		expect(await readCategories()).toEqual([]);

		const freshPreview = await owner.query(previewCategoryCreate, input);
		expect(freshPreview.preferredCurrency).toBe("EUR");
		const reviewed = {
			...request,
			expectedPreferredCurrency: freshPreview.preferredCurrency,
		};
		await test.run(async ({ db }) => db.patch(userId, { currency: " eur " }));
		const saved = await owner.mutation(createCategory, reviewed);
		expect(saved).not.toHaveProperty("preferredCurrency");
		const unguardedRequest = {
			...input,
			idempotencyKey: "legacy-category-create",
		};
		const legacy = await owner.mutation(createCategory, unguardedRequest);

		await owner.mutation(api.users.updateCurrency, { currency: "JPY" });
		expect(await owner.mutation(createCategory, reviewed)).toEqual(saved);
		expect(await owner.mutation(createCategory, unguardedRequest)).toEqual(
			legacy
		);
		await expect(owner.mutation(createCategory, request)).rejects.toMatchObject(
			{
				data: { code: "IDEMPOTENCY_CONFLICT" },
			}
		);
		expect(await readCategories()).toEqual([saved, legacy]);
	});

	it("allows a separate create with the same name and keeps omitted plans unset", async () => {
		const { owner, cycle } = await setup();
		await owner.mutation(api.categories.create, {
			cycleId: cycle._id,
			name: "Repairs",
			order: 8,
		});
		const saved = await owner.mutation(api.cli.v1.resources.createCategory, {
			cycleId: cycle._id,
			idempotencyKey: "category-same-name",
			name: "Repairs",
		});
		expect(saved).toMatchObject({
			categoryType: null,
			icon: null,
			isHidden: false,
			order: 9,
			plannedAmount: null,
		});
		expect(
			await owner.query(api.categories.get, { id: saved.id })
		).not.toHaveProperty("plannedAmount");
		expect(
			await owner.query(api.cli.v1.resources.listCategories, {
				cycleId: cycle._id,
			})
		).toHaveLength(2);
	});
});

describe("CLI category visibility", () => {
	const { listCategories, previewCategoryVisibility, setCategoryVisibility } =
		api.cli.v1.resources;
	const fixture = async () => {
		const context = await setup();
		const category = await context.owner.mutation(api.categories.create, {
			cycleId: context.cycle._id,
			icon: "🚲",
			name: "Bike repairs",
			plannedAmount: 75,
		});
		if (!category) {
			throw new Error("Expected category");
		}
		return { ...context, category, categoryId: category._id };
	};

	it("hides and restores entry choices without changing plans, history, reports, balances, or ledger", async () => {
		const { category, categoryId, cycle, owner } = await fixture();
		const [accountType] = await owner.query(api.cli.v1.accountTypes.list, {});
		const { id: accountId } = await owner.mutation(api.cli.v1.accounts.create, {
			accountTypeId: accountType.id,
			date: "2026-01-01",
			idempotencyKey: "visibility-wallet",
			name: "Test wallet",
			startingBalance: 100,
		});
		await forEachSequential(["02", "03", "04"], async (day) => {
			await owner.mutation(api.expenses.create, {
				accountId,
				amount: 8,
				categoryId,
				date: `2026-01-${day}`,
				spentOn: "Tune-up",
			});
		});
		const cycleArgs = { cycleId: cycle._id };
		const readFinancialState = () =>
			Promise.all([
				owner.query(api.cli.v1.expenses.list, { categoryId, ...cycleArgs }),
				owner.query(api.cli.v1.resources.getSummary, {
					...cycleArgs,
					today: "2026-01-05",
				}),
				owner.query(api.cli.v1.accounts.get, { accountId }),
				owner.query(api.cli.v1.accounts.listTransactions, { accountId }),
			]);
		const [history, summary, account, ledger] = await readFinancialState();
		expect(summary).toMatchObject({ totalPlanned: 75, totalSpent: 24 });
		const entry = { amount: 8, date: "2026-01-05", spentOn: "Tune-up" };
		await expect(
			owner.query(api.cli.v1.expenses.previewCreate, entry)
		).resolves.toMatchObject({ categoryId, categorySource: "history" });

		const transition = async (isHidden: boolean) => {
			const input = { categoryId, isHidden };
			const { editSnapshot, ...preview } = await owner.query(
				previewCategoryVisibility,
				input
			);
			expect(preview).toMatchObject({
				after: { isHidden },
				before: { isHidden: !isHidden },
				changed: true,
				id: categoryId,
			});
			await expect(
				owner.query(api.categories.get, { id: categoryId })
			).resolves.toEqual({ ...category, isHidden: !isHidden });
			const request = {
				...input,
				expectedEditSnapshot: editSnapshot,
				idempotencyKey: `visibility-${isHidden}`,
			};
			await expect(
				owner.mutation(setCategoryVisibility, request)
			).resolves.toEqual(preview);
			await expect(
				owner.mutation(setCategoryVisibility, request)
			).resolves.toEqual(preview);
			await expect(
				owner.query(api.categories.get, { id: categoryId })
			).resolves.toEqual({ ...category, isHidden });
			await expect(owner.query(listCategories, cycleArgs)).resolves.toEqual([
				expect.objectContaining({
					id: categoryId,
					isHidden,
					plannedAmount: 75,
				}),
			]);
			const context = await owner.query(api.cli.v1.context.get, {
				date: entry.date,
			});
			expect(context.categories.map(({ id }) => id)).toEqual(
				isHidden ? [] : [categoryId]
			);
			await expect(readFinancialState()).resolves.toEqual([
				history,
				summary,
				account,
				ledger,
			]);
		};
		await transition(true);
		await expect(
			owner.query(api.cli.v1.expenses.previewCreate, entry)
		).resolves.toMatchObject({ categorySource: "none" });
		await expect(
			owner.query(api.cli.v1.expenses.previewCreate, { ...entry, categoryId })
		).resolves.toMatchObject({
			categoryId,
			categorySource: "explicit",
		});
		await transition(false);
		await expect(
			owner.query(api.cli.v1.expenses.previewCreate, entry)
		).resolves.toMatchObject({ categoryId, categorySource: "history" });
	});

	it.each([true, false])(
		"rejects stale or mismatched saves, including a stale request whose target state now matches (%s)",
		async (isHidden) => {
			const { categoryId, cycle, owner } = await fixture();
			if (!isHidden) {
				await owner.mutation(api.categories.update, {
					id: categoryId,
					isHidden: true,
				});
			}
			const input = { categoryId, isHidden };
			const { editSnapshot } = await owner.query(
				previewCategoryVisibility,
				input
			);
			const request = {
				...input,
				expectedEditSnapshot: editSnapshot,
				idempotencyKey: "guard-visibility",
			};
			const another = await owner.mutation(api.categories.create, {
				cycleId: cycle._id,
				isHidden: !isHidden,
				name: "Bike repairs",
			});
			if (!another) {
				throw new Error("Expected another category");
			}
			const conflict = {
				data: { code: "CATEGORY_EDIT_CONFLICT", retryable: false },
			};
			await expect(
				owner.mutation(setCategoryVisibility, {
					...request,
					categoryId: another._id,
				})
			).rejects.toMatchObject(conflict);
			await expect(
				owner.mutation(setCategoryVisibility, {
					...request,
					isHidden: !isHidden,
				})
			).rejects.toMatchObject(conflict);
			await owner.mutation(api.categories.update, { id: categoryId, isHidden });
			await expect(
				owner.mutation(setCategoryVisibility, request)
			).rejects.toMatchObject(conflict);
			const { editSnapshot: fresh, ...noChange } = await owner.query(
				previewCategoryVisibility,
				input
			);
			expect(noChange).toMatchObject({
				after: { isHidden },
				before: { isHidden },
				changed: false,
			});
			await expect(
				owner.mutation(setCategoryVisibility, {
					...request,
					expectedEditSnapshot: fresh,
				})
			).resolves.toEqual(noChange);
		}
	);

	it("checks ownership on both paths and leaves an unrelated invalid plan alone", async () => {
		const { categoryId, owner, test } = await fixture();
		await test.run(
			async (ctx) =>
				await ctx.db.patch(categoryId, { plannedAmount: Number.NaN })
		);
		const stranger = test.withIdentity({ subject: "visibility-stranger" });
		await stranger.mutation(api.users.create, {
			email: "visibility@example.com",
		});
		const input = { categoryId, isHidden: true };
		const { editSnapshot } = await owner.query(
			previewCategoryVisibility,
			input
		);
		const request = {
			...input,
			expectedEditSnapshot: editSnapshot,
			idempotencyKey: "owner-visibility",
		};
		await forEachSequential(
			[
				[test, "AUTHENTICATION_REQUIRED"],
				[stranger, "RESOURCE_NOT_FOUND"],
			] as const,
			async ([client, code]) => {
				await expect(
					client.query(previewCategoryVisibility, input)
				).rejects.toMatchObject({ data: { code } });
				await expect(
					client.mutation(setCategoryVisibility, request)
				).rejects.toMatchObject({ data: { code } });
			}
		);
		await expect(
			owner.mutation(setCategoryVisibility, request)
		).resolves.toMatchObject({ changed: true });
		await expect(
			owner.query(api.categories.get, { id: categoryId })
		).resolves.toMatchObject({ isHidden: true, plannedAmount: Number.NaN });
	});
});

describe("standalone CLI category editing", () => {
	const editFixture = async () => {
		const fixture = await setup();
		const { cycle, owner } = fixture;
		const [type, replacement] = await owner.query(api.categories.listTypes, {});
		const category = await owner.mutation(api.categories.create, {
			categoryTypeId: type._id,
			cycleId: cycle._id,
			icon: "🚲",
			isHidden: true,
			name: "Repairs",
			order: 4,
			plannedAmount: 100,
		});
		if (!category) {
			throw new Error("Expected category");
		}
		return {
			...fixture,
			category,
			categoryId: category._id,
			replacement,
			type,
		};
	};

	it("previews and edits the same category, retaining omitted fields and financial links", async () => {
		const { category, categoryId, cycle, owner, replacement, type } =
			await editFixture();
		const [accountType] = await owner.query(api.cli.v1.accountTypes.list, {});
		const account = await owner.mutation(api.cli.v1.accounts.create, {
			accountTypeId: accountType.id,
			date: "2026-01-10",
			idempotencyKey: "edit-test-account",
			name: "Synthetic wallet",
			startingBalance: 100,
		});
		const expense = await owner.mutation(api.expenses.create, {
			accountId: account.id,
			amount: 15,
			categoryId,
			date: "2026-01-10",
		});
		const expenseArgs = { expenseId: expense._id };
		const accountArgs = { accountId: account.id };
		const expenseBefore = await owner.query(api.expenses.get, expenseArgs);
		const ledgerBefore = await owner.query(
			api.cli.v1.accounts.listTransactions,
			accountArgs
		);
		const cycleBefore = await owner.query(api.cli.v1.cycles.get, {
			cycleId: cycle._id,
		});
		const edit = { categoryId, icon: " 🔧 ", name: " Bike repairs " };
		const preview = await owner.query(
			api.cli.v1.resources.previewCategoryEdit,
			edit
		);
		expect(preview).toMatchObject({
			after: {
				categoryType: { id: type._id },
				icon: "🔧",
				id: categoryId,
				name: "Bike repairs",
				plannedAmount: 100,
			},
			before: { icon: "🚲", id: categoryId, name: "Repairs" },
			cycleName: cycle.name,
		});
		expect(await owner.query(api.categories.get, { id: categoryId })).toEqual(
			category
		);
		const saved = await owner.mutation(api.cli.v1.resources.editCategory, {
			...edit,
			expectedEditSnapshot: preview.editSnapshot,
			idempotencyKey: "rename-category",
		});
		expect(saved).toEqual(preview.after);

		const editAndSave = async (
			input: { categoryTypeId: string | null; plannedAmount: number | null },
			key: string
		) => {
			const args = { categoryId, ...input };
			const { editSnapshot } = await owner.query(
				api.cli.v1.resources.previewCategoryEdit,
				args
			);
			return await owner.mutation(api.cli.v1.resources.editCategory, {
				...args,
				expectedEditSnapshot: editSnapshot,
				idempotencyKey: key,
			});
		};
		const getSummary = async () =>
			await owner.query(api.cli.v1.resources.getSummary, {
				cycleId: cycle._id,
				today: "2026-01-10",
			});
		expect(
			await editAndSave(
				{ categoryTypeId: replacement._id, plannedAmount: 0 },
				"zero-category-plan"
			)
		).toMatchObject({
			categoryType: { id: replacement._id },
			plannedAmount: 0,
		});
		expect(await getSummary()).toMatchObject({
			categories: [
				expect.objectContaining({
					categoryId,
					difference: -15,
					planned: 0,
					spent: 15,
				}),
			],
			totalPlanned: 0,
			totalSpent: 15,
			types: expect.arrayContaining([
				expect.objectContaining({ totalSpent: 15, typeId: replacement._id }),
				expect.objectContaining({ totalSpent: 0, typeId: type._id }),
			]),
		});
		expect(
			await editAndSave(
				{ categoryTypeId: null, plannedAmount: null },
				"clear-category-plan"
			)
		).toEqual({
			...saved,
			categoryType: null,
			planCurrencySnapshot: undefined,
			plannedAmount: null,
		});
		const stored = await owner.query(api.categories.get, { id: categoryId });
		expect(stored).not.toHaveProperty("categoryTypeId");
		expect(stored).not.toHaveProperty("planCurrencySnapshot");
		expect(stored).not.toHaveProperty("plannedAmount");
		expect(await getSummary()).toMatchObject({
			categories: [
				expect.objectContaining({
					categoryId,
					difference: null,
					planned: null,
					spent: 15,
				}),
			],
			totalSpent: 15,
		});
		expect(await owner.query(api.expenses.get, expenseArgs)).toEqual({
			...expenseBefore,
			categoryIcon: "🔧",
			categoryName: "Bike repairs",
			categoryTypeColor: null,
		});
		expect(
			await owner.query(api.cli.v1.accounts.get, accountArgs)
		).toMatchObject({ currentBalance: 85 });
		expect(
			await owner.query(api.cli.v1.accounts.listTransactions, accountArgs)
		).toEqual(ledgerBefore);
		expect(
			await owner.query(api.cli.v1.cycles.get, { cycleId: cycle._id })
		).toEqual(cycleBefore);
	});

	it.each([
		{ before: "Infinity", repair: null, stored: Number.POSITIVE_INFINITY },
		{ before: "-Infinity", repair: 0, stored: Number.NEGATIVE_INFINITY },
		{ before: "NaN", repair: 25.5, stored: Number.NaN },
	])(
		"repairs a stored $before plan through a guarded edit",
		async ({ before, repair, stored }) => {
			const { categoryId, owner } = await editFixture();
			const storeLegacyPlan = async (plannedAmount: number) =>
				await owner.mutation(api.categories.update, {
					id: categoryId,
					plannedAmount,
				});
			await storeLegacyPlan(stored);
			const input = { categoryId, plannedAmount: repair };
			const preview = await owner.query(
				api.cli.v1.resources.previewCategoryEdit,
				input
			);
			expect(preview.before.plannedAmount).toBe(before);
			expect(preview.after.plannedAmount).toBe(repair);
			expect(
				await owner.query(api.categories.get, { id: categoryId })
			).toMatchObject({ plannedAmount: stored });
			await expect(
				owner.query(api.cli.v1.resources.previewCategoryEdit, {
					categoryId,
					name: "New name",
				})
			).rejects.toMatchObject({
				data: { code: "CATEGORY_PLAN_REPAIR_REQUIRED" },
			});
			const request = {
				...input,
				expectedEditSnapshot: preview.editSnapshot,
				idempotencyKey: "repair-legacy-plan",
			};
			await storeLegacyPlan(
				Number.isNaN(stored) ? Number.POSITIVE_INFINITY : Number.NaN
			);
			await expect(
				owner.mutation(api.cli.v1.resources.editCategory, request)
			).rejects.toMatchObject({ data: { code: "CATEGORY_EDIT_CONFLICT" } });
			const fresh = await owner.query(
				api.cli.v1.resources.previewCategoryEdit,
				input
			);
			const saved = await owner.mutation(api.cli.v1.resources.editCategory, {
				...request,
				expectedEditSnapshot: fresh.editSnapshot,
			});
			expect(saved.plannedAmount).toBe(repair);
			expect(
				(await owner.query(api.categories.get, { id: categoryId }))
					?.plannedAmount
			).toBe(repair ?? undefined);
		}
	);

	it("binds the snapshot to the category and patch and rejects stale Web changes", async () => {
		const { category, categoryId, cycle, owner } = await editFixture();
		const other = await owner.mutation(api.categories.create, {
			categoryTypeId: category.categoryTypeId,
			cycleId: cycle._id,
			icon: category.icon,
			name: category.name,
			plannedAmount: category.plannedAmount,
		});
		if (!other) {
			throw new Error("Expected a duplicate category");
		}
		const input = { categoryId, plannedAmount: null };
		const { editSnapshot } = await owner.query(
			api.cli.v1.resources.previewCategoryEdit,
			input
		);
		const request = {
			...input,
			expectedEditSnapshot: editSnapshot,
			idempotencyKey: "edit-snapshot-binding",
		};
		await forEachSequential(
			[{ categoryId: other._id }, { plannedAmount: 0 }],
			async (change) => {
				await expect(
					owner.mutation(api.cli.v1.resources.editCategory, {
						...request,
						...change,
					})
				).rejects.toMatchObject({
					data: { code: "CATEGORY_EDIT_CONFLICT", retryable: false },
				});
			}
		);
		await owner.mutation(api.categories.update, { icon: "🛠️", id: categoryId });
		await expect(
			owner.mutation(api.cli.v1.resources.editCategory, request)
		).rejects.toMatchObject({ data: { code: "CATEGORY_EDIT_CONFLICT" } });
		expect(await owner.query(api.categories.get, { id: categoryId })).toEqual({
			...category,
			icon: "🛠️",
		});
		expect(await owner.query(api.categories.get, { id: other._id })).toEqual(
			other
		);
	});

	it("binds a numeric plan edit to the effective currency and replays the original save", async () => {
		const { category, categoryId, owner, test, userId } = await editFixture();
		const { editCategory, previewCategoryEdit } = api.cli.v1.resources;
		const input = { categoryId, plannedAmount: 0 };
		const preview = await owner.query(previewCategoryEdit, input);
		expect(preview).toMatchObject({
			after: { plannedAmount: 0 },
			before: { plannedAmount: 100 },
			preferredCurrency: "USD",
		});
		await test.run(async ({ db }) => db.patch(userId, { currency: " usd " }));
		expect(await owner.query(previewCategoryEdit, input)).toEqual(preview);

		const request = {
			...input,
			expectedEditSnapshot: preview.editSnapshot,
			idempotencyKey: "reviewed-category-budget",
		};
		await owner.mutation(api.users.updateCurrency, { currency: "EUR" });
		await expect(owner.mutation(editCategory, request)).rejects.toMatchObject({
			data: { code: "CATEGORY_EDIT_CONFLICT", retryable: false },
		});
		expect(await owner.query(api.categories.get, { id: categoryId })).toEqual(
			category
		);

		const fresh = await owner.query(previewCategoryEdit, input);
		expect(fresh.preferredCurrency).toBe("EUR");
		const reviewed = { ...request, expectedEditSnapshot: fresh.editSnapshot };
		expect(await owner.mutation(editCategory, reviewed)).toEqual(fresh.after);

		await owner.mutation(api.users.updateCurrency, { currency: "JPY" });
		const changed = await owner.mutation(api.categories.update, {
			id: categoryId,
			plannedAmount: 200,
		});
		expect(await owner.mutation(editCategory, reviewed)).toEqual(fresh.after);
		expect(await owner.query(api.categories.get, { id: categoryId })).toEqual(
			changed
		);
	});

	it.each([
		{ expectedPlan: null, patch: { plannedAmount: null } },
		{ expectedPlan: 100, patch: { name: "Renamed" } },
	])(
		"allows an edit leaving plan $expectedPlan after a currency change",
		async ({ expectedPlan, patch }) => {
			const { categoryId, owner } = await editFixture();
			const { editCategory, previewCategoryEdit } = api.cli.v1.resources;
			const input = { categoryId, ...patch };
			const preview = await owner.query(previewCategoryEdit, input);
			expect(preview.preferredCurrency).toBe("USD");
			await owner.mutation(api.users.updateCurrency, { currency: "EUR" });
			expect(await owner.query(previewCategoryEdit, input)).toMatchObject({
				editSnapshot: preview.editSnapshot,
				preferredCurrency: "EUR",
			});
			expect(
				await owner.mutation(editCategory, {
					...input,
					expectedEditSnapshot: preview.editSnapshot,
					idempotencyKey: "edit-without-budget",
				})
			).toMatchObject({ plannedAmount: expectedPlan });
		}
	);

	it("replays the original result after intervening edits without writing again", async () => {
		const { categoryId, owner } = await editFixture();
		const input = { categoryId, plannedAmount: null };
		const { after, editSnapshot } = await owner.query(
			api.cli.v1.resources.previewCategoryEdit,
			input
		);
		const request = {
			...input,
			expectedEditSnapshot: editSnapshot,
			idempotencyKey: "edit-replay",
		};
		await owner.mutation(api.cli.v1.resources.editCategory, request);
		const changed = await owner.mutation(api.categories.update, {
			id: categoryId,
			plannedAmount: 200,
		});
		expect(
			await owner.mutation(api.cli.v1.resources.editCategory, request)
		).toEqual(after);
		await expect(
			owner.mutation(api.cli.v1.resources.editCategory, {
				...request,
				plannedAmount: 0,
			})
		).rejects.toMatchObject({ data: { code: "IDEMPOTENCY_CONFLICT" } });
		expect(await owner.query(api.categories.get, { id: categoryId })).toEqual(
			changed
		);
	});

	it("rechecks auth, category and type ownership, and rejects a replacement type deleted after preview", async () => {
		const { category, categoryId, owner, replacement, test } =
			await editFixture();
		const other = test.withIdentity({ subject: "cli-edit-stranger" });
		await other.mutation(api.users.create, { email: "stranger@example.com" });
		const [foreignType] = await other.query(api.categories.listTypes, {});
		const input = { categoryId, categoryTypeId: replacement._id };
		const { editSnapshot } = await owner.query(
			api.cli.v1.resources.previewCategoryEdit,
			input
		);
		const request = {
			...input,
			expectedEditSnapshot: editSnapshot,
			idempotencyKey: "edit-auth-check",
		};
		await forEachSequential(
			[
				[test, "AUTHENTICATION_REQUIRED"],
				[other, "RESOURCE_NOT_FOUND"],
			] as const,
			async ([client, code]) => {
				await expect(
					client.query(api.cli.v1.resources.previewCategoryEdit, input)
				).rejects.toMatchObject({ data: { code } });
				await expect(
					client.mutation(api.cli.v1.resources.editCategory, request)
				).rejects.toMatchObject({ data: { code } });
			}
		);
		await expect(
			owner.query(api.cli.v1.resources.previewCategoryEdit, {
				...input,
				categoryTypeId: foreignType._id,
			})
		).rejects.toMatchObject({ data: { code: "RESOURCE_NOT_FOUND" } });
		await expect(
			owner.mutation(api.cli.v1.resources.editCategory, {
				...request,
				categoryTypeId: foreignType._id,
			})
		).rejects.toMatchObject({ data: { code: "RESOURCE_NOT_FOUND" } });
		await owner.mutation(api.categories.deleteType, { id: replacement._id });
		await expect(
			owner.mutation(api.cli.v1.resources.editCategory, request)
		).rejects.toMatchObject({ data: { code: "RESOURCE_NOT_FOUND" } });
		expect(await owner.query(api.categories.get, { id: categoryId })).toEqual(
			category
		);
	});

	it.each([
		{},
		{ name: "   " },
		{ name: "a".repeat(101) },
		{ name: "embedded\ncontrol" },
		{ icon: "x".repeat(33) },
		{ plannedAmount: -1 },
		{ plannedAmount: Number.NaN },
		{ plannedAmount: Number.POSITIVE_INFINITY },
		{ plannedAmount: 2 ** 46 },
		{ plannedAmount: 0.001 },
	])("rejects invalid category patches %j without writing", async (invalid) => {
		const { category, categoryId, owner } = await editFixture();
		const args = { categoryId, ...invalid };
		await expect(
			owner.query(api.cli.v1.resources.previewCategoryEdit, args)
		).rejects.toMatchObject({ data: { code: "INVALID_INPUT" } });
		await expect(
			owner.mutation(api.cli.v1.resources.editCategory, {
				...args,
				expectedEditSnapshot: "0".repeat(64),
				idempotencyKey: "invalid-category-edit",
			})
		).rejects.toMatchObject({ data: { code: "INVALID_INPUT" } });
		expect(await owner.query(api.categories.get, { id: categoryId })).toEqual(
			category
		);
	});

	it("invalidates a copied plan preview only when the effective copy changes", async () => {
		const { categoryId, cycle, owner } = await editFixture();
		const source = { copyFromCycleId: cycle._id, includePlannedAmounts: true };
		const base = {
			...source,
			endDateExclusive: "2026-03-01",
			name: "February",
			startDate: "2026-02-01",
		};
		const omitted = { ...base, includePlannedAmounts: false };
		const empty = { ...base, copyCategoryIds: [] };
		const before = await owner.query(api.cli.v1.cycles.previewCreate, base);
		const skipPlanBefore = await owner.query(
			api.cli.v1.cycles.previewCreate,
			omitted
		);
		const emptyBefore = await owner.query(
			api.cli.v1.cycles.previewCreate,
			empty
		);
		const input = { categoryId, plannedAmount: null };
		const { editSnapshot } = await owner.query(
			api.cli.v1.resources.previewCategoryEdit,
			input
		);
		await owner.mutation(api.cli.v1.resources.editCategory, {
			...input,
			expectedEditSnapshot: editSnapshot,
			idempotencyKey: "edit-copy-source",
		});
		await expect(
			owner.mutation(api.cli.v1.cycles.create, {
				...base,
				expectedCopySnapshot: before.copySnapshot,
				idempotencyKey: "stale-category-copy",
			})
		).rejects.toMatchObject({ data: { code: "CYCLE_COPY_CONFLICT" } });
		expect(await owner.query(api.cli.v1.cycles.previewCreate, omitted)).toEqual(
			skipPlanBefore
		);
		expect(await owner.query(api.cli.v1.cycles.previewCreate, empty)).toEqual(
			emptyBefore
		);
		expect(
			await owner.query(api.cli.v1.cycles.previewCreate, base)
		).toMatchObject({
			copiedCategories: [{ plannedAmount: null, sourceCategoryId: categoryId }],
		});
	});
});

describe("CLI identity and resource queries", () => {
	it("distinguishes unauthenticated, authenticated-unregistered, and registered identities", async () => {
		const { test, owner, userId } = await setup();
		await expect(test.query(api.cli.v1.auth.identity, {})).rejects.toThrow(
			"UNAUTHENTICATED"
		);
		const unregistered = test.withIdentity({ subject: "not-registered" });
		expect(await unregistered.query(api.cli.v1.auth.identity, {})).toEqual({
			authenticated: true,
			backendUserId: null,
			currency: null,
			identitySubject: "not-registered",
			subjectMatchesBackendUser: false,
		});
		expect(await owner.query(api.cli.v1.auth.identity, {})).toEqual({
			authenticated: true,
			backendUserId: userId,
			currency: "USD",
			identitySubject: "cli-resource-owner",
			subjectMatchesBackendUser: true,
		});
	});

	it("lists account types in order, hides archived types by default, and presents legacy metadata", async () => {
		const { test, owner, userId } = await setup();
		const accountType = await owner.mutation(api.accountTypes.create, {
			balanceNature: "asset",
			color: "#123456",
			icon: "wallet",
			name: "Travel",
		});
		expect(
			await owner.query(api.accountTypes.getUsage, {
				accountTypeId: accountType._id,
			})
		).toEqual({ accountCount: 0, canDelete: true, hasMoreAccounts: false });
		await owner.mutation(api.accountTypes.archive, {
			accountTypeId: accountType._id,
			isArchived: true,
		});
		const legacyId = await test.run(
			async (ctx) =>
				await ctx.db.insert("account_types", {
					balanceNature: "asset",
					createdAt: 0,
					name: "Legacy",
					normalizedName: "legacy",
					order: 10,
					userId,
				})
		);
		expect(
			(await owner.query(api.cli.v1.accountTypes.list, {})).map(
				(type) => type.id
			)
		).not.toContain(accountType._id);
		const all = await owner.query(api.cli.v1.accountTypes.list, {
			includeArchived: true,
		});
		expect(all).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					color: "#123456",
					icon: "wallet",
					id: accountType._id,
					isArchived: true,
				}),
				{
					balanceNature: "asset",
					color: null,
					createdAt: "1970-01-01T00:00:00.000Z",
					icon: null,
					id: legacyId,
					isArchived: false,
					name: "Legacy",
					order: 10,
					updatedAt: "1970-01-01T00:00:00.000Z",
				},
			])
		);
		expect(all.map((type) => type.order)).toEqual(
			[...all.map((type) => type.order)].sort((a, b) => a - b)
		);
	});

	it("presents typed and untyped categories and alphabetically sorted tags", async () => {
		const { test, owner, userId, cycle } = await setup();
		const type = await owner.mutation(api.categories.createType, {
			name: "Plain",
		});
		if (!type) {
			throw new Error("Expected type");
		}
		const typed = await owner.mutation(api.categories.create, {
			categoryTypeId: type._id,
			cycleId: cycle._id,
			icon: "apple",
			isHidden: true,
			name: "Typed",
			order: 1,
			plannedAmount: 0,
		});
		const legacyId = await test.run(
			async (ctx) =>
				await ctx.db.insert("categories", {
					createdAt: 0,
					cycleId: cycle._id,
					name: "Legacy",
					order: 0,
					userId,
				})
		);
		expect(
			await owner.query(api.cli.v1.resources.listCategories, {
				cycleId: cycle._id,
			})
		).toEqual([
			{
				categoryType: null,
				createdAt: "1970-01-01T00:00:00.000Z",
				cycleId: cycle._id,
				icon: null,
				id: legacyId,
				isHidden: false,
				name: "Legacy",
				order: 0,
				plannedAmount: null,
			},
			expect.objectContaining({
				categoryType: { color: null, id: type._id, name: "Plain" },
				icon: "apple",
				id: typed?._id,
				isHidden: true,
				plannedAmount: 0,
			}),
		]);
		await owner.mutation(api.tags.create, { name: "Zulu" });
		await owner.mutation(api.tags.create, { name: "Alpha" });
		expect(
			(await owner.query(api.cli.v1.resources.listTags, {})).map(
				(tag) => tag.name
			)
		).toEqual(["Alpha", "Zulu"]);
		expect(
			await owner.query(api.cli.v1.resources.getCurrentCycle, {
				date: "2026-01-01",
			})
		).toMatchObject({ endDateExclusive: "2026-02-01", id: cycle._id });
		expect(
			await owner.query(api.cli.v1.resources.getCurrentCycle, {
				date: "2026-02-01",
			})
		).toBeNull();
	});

	it("summarizes uncategorized spending, missing and zero budgets, and ended cycles", async () => {
		const { owner, cycle } = await setup();
		const [type] = await owner.query(api.categories.listTypes, {});
		if (!type) {
			throw new Error("Expected type");
		}
		const budgeted = await owner.mutation(api.categories.create, {
			categoryTypeId: type._id,
			cycleId: cycle._id,
			name: "Food",
			plannedAmount: 100,
		});
		const zero = await owner.mutation(api.categories.create, {
			categoryTypeId: type._id,
			cycleId: cycle._id,
			name: "Zero",
			plannedAmount: 0,
		});
		await owner.mutation(api.categories.create, {
			cycleId: cycle._id,
			name: "Unplanned",
		});
		if (!(budgeted && zero)) {
			throw new Error("Expected categories");
		}
		await owner.mutation(api.expenses.create, {
			accountId: null,
			amount: 25,
			categoryId: budgeted._id,
			date: "2026-01-03",
		});
		await owner.mutation(api.expenses.create, {
			accountId: null,
			amount: 5,
			categoryId: budgeted._id,
			date: "2026-01-04",
		});
		await owner.mutation(api.expenses.create, {
			accountId: null,
			amount: 7,
			date: "2026-01-05",
		});
		const summary = await owner.query(api.cli.v1.resources.getSummary, {
			cycleId: cycle._id,
			today: "2026-02-01",
		});
		expect(summary).toMatchObject({
			daysRemaining: null,
			remaining: 63,
			totalPlanned: 100,
			totalSpent: 37,
		});
		expect(summary.categories).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					difference: 70,
					name: "Food",
					progressPercent: 30,
					spent: 30,
				}),
				expect.objectContaining({
					difference: 0,
					name: "Zero",
					planned: 0,
					progressPercent: null,
					spent: 0,
				}),
				expect.objectContaining({
					difference: null,
					name: "Unplanned",
					planned: null,
					progressPercent: null,
					spent: 0,
				}),
				expect.objectContaining({
					categoryId: null,
					name: "Uncategorized",
					spent: 7,
				}),
			])
		);
		expect(summary.types).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					totalPlanned: 100,
					totalSpent: 30,
					typeId: type._id,
				}),
				expect.objectContaining({
					totalPlanned: 0,
					totalSpent: 7,
					typeId: null,
				}),
			])
		);
		expect(
			await owner.query(api.cli.v1.resources.getSummary, {
				cycleId: cycle._id,
				today: "2026-01-31",
			})
		).toMatchObject({ daysRemaining: 1 });
	});

	it("returns stable public errors for authentication, setup, ownership, and invalid dates", async () => {
		const { test, owner, cycle } = await setup();
		await expect(
			test.query(api.cli.v1.resources.listTags, {})
		).rejects.toMatchObject({
			data: {
				code: "AUTHENTICATION_REQUIRED",
				details: {},
				message: "Authentication is required",
				retryable: false,
			},
		});
		await expect(
			test
				.withIdentity({ subject: "unregistered" })
				.query(api.cli.v1.accountTypes.list, {})
		).rejects.toMatchObject({
			data: { code: "ACCOUNT_SETUP_REQUIRED", retryable: false },
		});
		const stranger = test.withIdentity({ subject: "stranger" });
		await stranger.mutation(api.users.create, {
			email: "stranger@example.com",
		});
		await expect(
			stranger.query(api.cli.v1.resources.listCategories, {
				cycleId: cycle._id,
			})
		).rejects.toMatchObject({
			data: { code: "RESOURCE_NOT_FOUND", retryable: false },
		});
		await expect(
			owner.query(api.cli.v1.resources.getCurrentCycle, { date: "2026-02-30" })
		).rejects.toMatchObject({
			data: { code: "INVALID_INPUT", retryable: false },
		});
	});

	it("fails safely instead of returning truncated tags beyond the resource limit", async () => {
		const { test, owner, userId } = await setup();
		await test.run(async (ctx) => {
			await forEachSequential(
				Array.from({ length: 1001 }, (_, index) => index),
				async (index) => {
					await ctx.db.insert("tags", {
						createdAt: 0,
						name: `Tag ${index}`,
						userId,
					});
				}
			);
		});
		await expect(
			owner.query(api.cli.v1.resources.listTags, {})
		).rejects.toMatchObject({
			data: {
				code: "RESOURCE_LIMIT_EXCEEDED",
				message: "The request exceeds the supported resource limit",
				retryable: false,
			},
		});
	});
});
