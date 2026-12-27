import { convexTest } from "convex-test";
import { describe, expect, it, vi } from "vitest";
import { api } from "../../_generated/api";
import { forEachSequential } from "../../lib/async";
import schema from "../../schema";
import { modules } from "../../test.setup";

const setup = async () => {
	const test = convexTest(schema, modules);
	const client = test.withIdentity({ subject: "cycle-owner" });
	const userId = await client.mutation(api.users.create, {
		email: "cycle-owner@example.com",
	});
	return { client, test, userId };
};

const input = {
	endDateExclusive: "2026-10-01",
	name: "  September  ",
	startDate: "2026-09-01",
};

const expectCode = async (operation: Promise<unknown>, code: string) => {
	let caught: unknown;
	try {
		await operation;
	} catch (error) {
		caught = error;
	}
	const data =
		typeof caught === "object" && caught !== null && "data" in caught
			? caught.data
			: undefined;
	if (
		typeof data !== "object" ||
		data === null ||
		!("code" in data) ||
		data.code !== code ||
		!("retryable" in data) ||
		data.retryable !== false
	) {
		throw new Error(`Expected ${code}, received ${JSON.stringify(data)}`);
	}
};

const sourceFixture = async () => {
	const setupResult = await setup();
	const { client } = setupResult;
	const source = await client.mutation(api.cycles.create, {
		endDate: "2026-09-01",
		name: "August",
		startDate: "2026-08-01",
	});
	if (!source) {
		throw new Error("Expected source cycle");
	}
	const food = await client.mutation(api.categories.create, {
		cycleId: source._id,
		icon: "utensils",
		isHidden: true,
		name: "Food",
		order: 0,
		plannedAmount: 100,
	});
	const rent = await client.mutation(api.categories.create, {
		cycleId: source._id,
		name: "Rent",
		order: 1,
		plannedAmount: 500,
	});
	if (!(food && rent)) {
		throw new Error("Expected source categories");
	}
	return { ...setupResult, food, rent, source };
};

describe("authenticated CLI cycle CRUD", () => {
	it("rejects copying source categories changed after the reviewed preview", async () => {
		const { client, source, food } = await sourceFixture();
		const request = {
			...input,
			copyFromCycleId: source._id,
			includePlannedAmounts: true,
		};
		const preview = await client.query(
			api.cli.v1.cycles.previewCreate,
			request
		);
		await client.mutation(api.categories.update, {
			id: food._id,
			name: "Changed food",
			plannedAmount: 999,
		});
		await expectCode(
			client.mutation(api.cli.v1.cycles.create, {
				...request,
				expectedCopySnapshot: preview.copySnapshot,
				idempotencyKey: "reviewed-copy-change",
			}),
			"CYCLE_COPY_CONFLICT"
		);
		expect(
			await client.query(api.cli.v1.resources.listCycles, {})
		).toHaveLength(1);
	});
	it.each([
		{ name: "rename", patch: { name: "Changed food" } },
		{ name: "plan", patch: { plannedAmount: 999 } },
		{ name: "icon", patch: { icon: "car" } },
		{ name: "visibility", patch: { isHidden: false } },
		{ name: "order", patch: { order: 20 } },
	])(
		"rejects an intervening copied-category $name change",
		async ({ patch }) => {
			const { client, source, food } = await sourceFixture();
			const request = {
				...input,
				copyFromCycleId: source._id,
				includePlannedAmounts: true,
			};
			const preview = await client.query(
				api.cli.v1.cycles.previewCreate,
				request
			);
			await client.mutation(api.categories.update, { id: food._id, ...patch });
			await expectCode(
				client.mutation(api.cli.v1.cycles.create, {
					...request,
					expectedCopySnapshot: preview.copySnapshot,
					idempotencyKey: "changed-copy-field",
				}),
				"CYCLE_COPY_CONFLICT"
			);
			expect(
				await client.query(api.cli.v1.resources.listCycles, {})
			).toHaveLength(1);
		}
	);
	it.each(["add", "delete"] as const)(
		"rejects an intervening category %s when copying all",
		async (change) => {
			const { client, source, food } = await sourceFixture();
			const request = { ...input, copyFromCycleId: source._id };
			const preview = await client.query(
				api.cli.v1.cycles.previewCreate,
				request
			);
			if (change === "add") {
				await client.mutation(api.categories.create, {
					cycleId: source._id,
					name: "New category",
				});
			} else {
				await client.mutation(api.categories.remove, { categoryId: food._id });
			}
			await expectCode(
				client.mutation(api.cli.v1.cycles.create, {
					...request,
					expectedCopySnapshot: preview.copySnapshot,
					idempotencyKey: "changed-copy-selection",
				}),
				"CYCLE_COPY_CONFLICT"
			);
			expect(
				await client.query(api.cli.v1.resources.listCycles, {})
			).toHaveLength(1);
		}
	);
	it("requires a preview snapshot for source copying and permits a freshly reviewed copy", async () => {
		const { client, source, food } = await sourceFixture();
		const request = { ...input, copyFromCycleId: source._id };
		await expectCode(
			client.mutation(api.cli.v1.cycles.create, {
				...request,
				idempotencyKey: "missing-copy-snapshot",
			}),
			"INVALID_INPUT"
		);
		const before = await client.query(api.cli.v1.cycles.previewCreate, request);
		await client.mutation(api.categories.update, {
			id: food._id,
			name: "Reviewed new food",
		});
		const after = await client.query(api.cli.v1.cycles.previewCreate, request);
		expect(after.copySnapshot).not.toEqual(before.copySnapshot);
		const result = await client.mutation(api.cli.v1.cycles.create, {
			...request,
			expectedCopySnapshot: after.copySnapshot,
			idempotencyKey: "fresh-reviewed-copy",
		});
		expect(result.copiedCategories).toEqual(after.copiedCategories);
	});
	it.each(["subset", "none", "overridden-plan"] as const)(
		"ignores changes that do not change the effective %s copy",
		async (mode) => {
			const { client, source, food, rent } = await sourceFixture();
			const request = {
				...input,
				copyCategoryIds: mode === "none" ? [] : [food._id],
				copyFromCycleId: source._id,
				includePlannedAmounts: true,
				...(mode === "overridden-plan"
					? { categoryPlannedOverrides: [{ id: food._id, plannedAmount: 10 }] }
					: {}),
			};
			const preview = await client.query(
				api.cli.v1.cycles.previewCreate,
				request
			);
			if (mode === "overridden-plan") {
				await client.mutation(api.categories.update, {
					id: food._id,
					plannedAmount: 999,
				});
			} else {
				await client.mutation(api.categories.update, {
					id: rent._id,
					name: "Unselected change",
				});
				await client.mutation(api.categories.create, {
					cycleId: source._id,
					name: "Unselected new category",
				});
			}
			const result = await client.mutation(api.cli.v1.cycles.create, {
				...request,
				expectedCopySnapshot: preview.copySnapshot,
				idempotencyKey: "unchanged-effective-copy",
			});
			expect(result.copiedCategories).toEqual(preview.copiedCategories);
		}
	);
	it.each(["source", "selection", "override"] as const)(
		"rejects using a reviewed snapshot with changed %s inputs",
		async (change) => {
			const { client, source, food } = await sourceFixture();
			const request = {
				...input,
				copyFromCycleId: source._id,
				includePlannedAmounts: true,
			};
			const preview = await client.query(
				api.cli.v1.cycles.previewCreate,
				request
			);
			let changed = { ...request };
			if (change === "source") {
				const otherSource = await client.mutation(api.cycles.create, {
					endDate: "2026-08-01",
					name: "July",
					startDate: "2026-07-01",
				});
				changed = { ...request, copyFromCycleId: otherSource._id };
			}
			await expectCode(
				client.mutation(api.cli.v1.cycles.create, {
					...changed,
					...(change === "selection" ? { copyCategoryIds: [food._id] } : {}),
					...(change === "override"
						? {
								categoryPlannedOverrides: [
									{ id: food._id, plannedAmount: 777 },
								],
							}
						: {}),
					expectedCopySnapshot: preview.copySnapshot,
					idempotencyKey: "changed-reviewed-copy-input",
				}),
				"CYCLE_COPY_CONFLICT"
			);
		}
	);
	it.each(["empty-source", "explicit-none", "no-source-guard"] as const)(
		"rejects missing or irrelevant guards for %s",
		async (mode) => {
			const { client, source, food, rent } = await sourceFixture();
			if (mode === "empty-source") {
				await client.mutation(api.categories.remove, { categoryId: food._id });
				await client.mutation(api.categories.remove, { categoryId: rent._id });
			}
			await expectCode(
				client.mutation(api.cli.v1.cycles.create, {
					...input,
					...(mode === "no-source-guard"
						? { expectedCopySnapshot: "a".repeat(64) }
						: { copyFromCycleId: source._id }),
					...(mode === "explicit-none" ? { copyCategoryIds: [] } : {}),
					idempotencyKey: "invalid-copy-guard",
				}),
				"INVALID_INPUT"
			);
			expect(
				await client.query(api.cli.v1.resources.listCycles, {})
			).toHaveLength(1);
		}
	);
	it("replays an already committed copy after its source is removed without refreshing the snapshot", async () => {
		const { client, source } = await sourceFixture();
		const inputWithSource = { ...input, copyFromCycleId: source._id };
		const preview = await client.query(
			api.cli.v1.cycles.previewCreate,
			inputWithSource
		);
		const request = {
			...inputWithSource,
			expectedCopySnapshot: preview.copySnapshot,
			idempotencyKey: "replay-reviewed-copy",
		};
		const saved = await client.mutation(api.cli.v1.cycles.create, request);
		await client.mutation(api.cycles.remove, { id: source._id });
		expect(await client.mutation(api.cli.v1.cycles.create, request)).toEqual(
			saved
		);
		await expectCode(
			client.mutation(api.cli.v1.cycles.create, { ...request, agent: true }),
			"IDEMPOTENCY_CONFLICT"
		);
		await expectCode(
			client.mutation(api.cli.v1.cycles.create, {
				...request,
				expectedCopySnapshot: "b".repeat(64),
			}),
			"IDEMPOTENCY_CONFLICT"
		);
		expect(
			await client.query(api.cli.v1.resources.listCycles, {})
		).toHaveLength(1);
	});
	it("rejects changing the copied category type since preview", async () => {
		const { client, source, food } = await sourceFixture();
		const request = { ...input, copyFromCycleId: source._id };
		const preview = await client.query(
			api.cli.v1.cycles.previewCreate,
			request
		);
		const type = await client.mutation(api.categories.createType, {
			name: "Travel",
		});
		if (!type) {
			throw new Error("Expected category type");
		}
		await client.mutation(api.categories.update, {
			categoryTypeId: type._id,
			id: food._id,
		});
		await expectCode(
			client.mutation(api.cli.v1.cycles.create, {
				...request,
				expectedCopySnapshot: preview.copySnapshot,
				idempotencyKey: "changed-copy-type",
			}),
			"CYCLE_COPY_CONFLICT"
		);
	});
	it.each(["foreign-category", "cross-cycle-expense"] as const)(
		"blocks deletion of inconsistent legacy relationships: %s",
		async (scenario) => {
			const { test, client, source, food } = await sourceFixture();
			if (scenario === "foreign-category") {
				const foreign = test.withIdentity({ subject: "foreign-cycle-owner" });
				const foreignUserId = await foreign.mutation(api.users.create, {
					email: "foreign-cycle-owner@example.com",
				});
				await test.run(async (ctx) => {
					await ctx.db.patch(food._id, { userId: foreignUserId });
				});
			} else {
				await client.mutation(api.cli.v1.cycles.create, {
					...input,
					idempotencyKey: "linked-cycle-create",
				});
				const expense = await client.mutation(api.cli.v1.expenses.create, {
					amount: 10,
					date: "2026-09-02",
					idempotencyKey: "legacy-linked-expense",
				});
				await test.run(async (ctx) => {
					await ctx.db.patch(expense.id, { categoryId: food._id });
				});
			}
			await expectCode(
				client.mutation(api.cli.v1.cycles.previewDelete, {
					cycleId: source._id,
				}),
				scenario === "foreign-category"
					? "RESOURCE_NOT_FOUND"
					: "CYCLE_HAS_EXPENSES"
			);
			expect(
				await client.query(api.cli.v1.cycles.get, { cycleId: source._id })
			).toMatchObject({ id: source._id, name: "August" });
		}
	);
	it.each(["all", "subset", "none", "amounts", "overrides"] as const)(
		"previews and commits category copy: %s",
		async (mode) => {
			const { client, source, food, rent } = await sourceFixture();
			const copyCategoryIds = mode === "subset" ? [food._id] : undefined;
			const request = {
				...input,
				categoryPlannedOverrides:
					mode === "overrides"
						? [{ id: food._id }, { id: rent._id, plannedAmount: 0 }]
						: undefined,
				copyCategoryIds: mode === "none" ? [] : copyCategoryIds,
				copyFromCycleId: source._id,
				includePlannedAmounts: mode === "amounts" || mode === "overrides",
			};
			let expected = [
				{
					name: "Food",
					plannedAmount: mode === "amounts" ? 100 : null,
					sourceCategoryId: food._id,
				},
				{
					name: "Rent",
					plannedAmount: mode === "amounts" ? 500 : null,
					sourceCategoryId: rent._id,
				},
			];
			if (mode === "subset") {
				expected = expected.slice(0, 1);
			}
			if (mode === "none") {
				expected = [];
			}
			if (mode === "overrides") {
				expected[1] = {
					name: "Rent",
					plannedAmount: 0,
					sourceCategoryId: rent._id,
				};
			}
			const preview = await client.query(
				api.cli.v1.cycles.previewCreate,
				request
			);
			expect(preview).toMatchObject({ copiedCategories: expected });
			expect(
				await client.query(api.cli.v1.resources.listCycles, {})
			).toHaveLength(1);
			const result = await client.mutation(api.cli.v1.cycles.create, {
				...request,
				expectedCopySnapshot: preview.copySnapshot,
				idempotencyKey: `copy-${mode}-cycle`,
			});
			expect(result.copiedCategories).toMatchObject(expected);
			const categories = await client.query(
				api.cli.v1.resources.listCategories,
				{
					cycleId: result.cycle.id,
				}
			);
			expect(
				categories.map(({ name, plannedAmount }) => ({ name, plannedAmount }))
			).toEqual(
				expected.map(({ name, plannedAmount }) => ({ name, plannedAmount }))
			);
			if (categories.length) {
				expect(categories[0]).toMatchObject({
					icon: "utensils",
					isHidden: true,
					order: 0,
				});
			}
		}
	);
	it.each([
		{ includePlannedAmounts: true, selection: "omitted" },
		{ includePlannedAmounts: true, selection: "empty" },
		{ includePlannedAmounts: false, selection: "empty" },
	] as const)(
		"Web creation distinguishes $selection category selection with prefill=$includePlannedAmounts",
		async ({ selection, includePlannedAmounts }) => {
			const { client, source, food } = await sourceFixture();
			await client.mutation(api.categories.update, {
				id: food._id,
				plannedAmount: 0,
			});
			const before = await client.query(api.categories.list, {
				cycleId: source._id,
			});
			const created = await client.mutation(api.cycles.create, {
				copyFromCycleId: source._id,
				endDate: input.endDateExclusive,
				name: input.name,
				startDate: input.startDate,
				...(selection === "empty" ? { copyCategoryIds: [] } : {}),
				includePlannedAmounts,
			});
			if (!created) {
				throw new Error("Expected created cycle");
			}
			const copied = await client.query(api.categories.list, {
				cycleId: created._id,
			});
			if (selection === "empty") {
				expect(copied).toEqual([]);
			} else {
				expect(copied).toHaveLength(2);
				expect(
					copied.find((category) => category.name === "Food")
				).toMatchObject({ plannedAmount: 0 });
			}
			expect(
				await client.query(api.categories.list, { cycleId: source._id })
			).toEqual(before);
			expect(
				await client.query(api.cycles.get, { cycleId: source._id })
			).toEqual(source);
		}
	);

	it("keeps empty copy options without a source compatible with web creation", async () => {
		const { client } = await setup();
		const options = {
			categoryPlannedOverrides: [],
			copyCategoryIds: [],
			includePlannedAmounts: true,
		};
		expect(
			await client.query(api.cli.v1.cycles.previewCreate, {
				...input,
				...options,
			})
		).toMatchObject({ copiedCategories: [] });
		const cycle = await client.mutation(api.cycles.create, {
			endDate: input.endDateExclusive,
			name: input.name,
			startDate: input.startDate,
			...options,
		});
		expect(
			await client.query(api.cli.v1.resources.listCategories, {
				cycleId: cycle._id,
			})
		).toEqual([]);
	});

	it("maps malformed identifiers to INVALID_INPUT inside the CLI facade", async () => {
		const { client } = await setup();
		await expectCode(
			client.query(api.cli.v1.cycles.get, { cycleId: "malformed" }),
			"INVALID_INPUT"
		);
		await expectCode(
			client.query(api.cli.v1.cycles.previewUpdate, {
				cycleId: "malformed",
				name: "Edit",
			}),
			"INVALID_INPUT"
		);
		await expectCode(
			client.mutation(api.cli.v1.cycles.previewDelete, {
				cycleId: "malformed",
			}),
			"INVALID_INPUT"
		);
		await expectCode(
			client.query(api.cli.v1.cycles.previewCreate, {
				...input,
				copyFromCycleId: "malformed",
			}),
			"INVALID_INPUT"
		);
		const { cycle } = await client.mutation(api.cli.v1.cycles.create, {
			...input,
			idempotencyKey: "malformed-category",
		});
		await expectCode(
			client.query(api.cli.v1.cycles.previewCreate, {
				copyCategoryIds: ["malformed"],
				copyFromCycleId: cycle.id,
				endDateExclusive: "2026-11-01",
				name: "October",
				startDate: "2026-10-01",
			}),
			"INVALID_INPUT"
		);
	});

	it("confirms deletion without financial writes, cascades categories, clears onboarding and replays the committed result", async () => {
		const { client, test, userId, source, food } = await sourceFixture();
		await test.run(async (ctx) => {
			await ctx.db.patch(userId, {
				onboardingCycleId: source._id,
				onboardingPath: "plan",
				onboardingStep: "categories",
			});
		});
		const preview = await client.mutation(api.cli.v1.cycles.previewDelete, {
			cycleId: source._id,
		});
		expect(preview).toMatchObject({
			categoryCount: 2,
			confirmationToken: expect.any(String),
			cycle: { id: source._id, revision: 1 },
			expiresAt: expect.any(String),
		});
		expect(
			await client.query(api.cli.v1.resources.listCycles, {})
		).toHaveLength(1);
		expect(
			await client.query(api.cli.v1.resources.listCategories, {
				cycleId: source._id,
			})
		).toHaveLength(2);
		const request = {
			confirmationToken: preview.confirmationToken,
			cycleId: source._id,
			expectedRevision: 1,
			idempotencyKey: "delete-confirmed-cycle",
		};
		const result = await client.mutation(api.cli.v1.cycles.remove, request);
		expect(result).toEqual({
			cycle: preview.cycle,
			deleted: true,
			deletedCategoryCount: 2,
		});
		expect(await client.mutation(api.cli.v1.cycles.remove, request)).toEqual(
			result
		);
		expect(await client.query(api.cli.v1.resources.listCycles, {})).toEqual([]);
		await expect(
			client.query(api.categories.get, { id: food._id })
		).rejects.toBeDefined();
		expect(
			(await client.query(api.users.getOnboardingState, {}))?.cycle
		).toBeNull();
		await expectCode(
			client.mutation(api.cli.v1.cycles.remove, {
				...request,
				idempotencyKey: "used-confirmation-key",
			}),
			"DELETION_CONFIRMATION_INVALID"
		);
		await expectCode(
			client.mutation(api.cli.v1.cycles.remove, { ...request, agent: true }),
			"IDEMPOTENCY_CONFLICT"
		);
	});

	it("guards deletion when expenses exist or are linked after preview, including expenses outside edited dates", async () => {
		const { client, source } = await sourceFixture();
		const preview = await client.mutation(api.cli.v1.cycles.previewDelete, {
			cycleId: source._id,
		});
		await client.mutation(api.cli.v1.expenses.create, {
			amount: 2,
			date: "2026-08-02",
			idempotencyKey: "expense-after-preview",
		});
		await client.mutation(api.cycles.update, {
			id: source._id,
			startDate: "2026-08-03",
		});
		await expectCode(
			client.mutation(api.cli.v1.cycles.previewDelete, { cycleId: source._id }),
			"CYCLE_HAS_EXPENSES"
		);
		await expectCode(
			client.mutation(api.cli.v1.cycles.remove, {
				confirmationToken: preview.confirmationToken,
				cycleId: source._id,
				expectedRevision: 1,
				idempotencyKey: "stale-delete-cycle",
			}),
			"CYCLE_REVISION_CONFLICT"
		);
		await expect(
			client.mutation(api.cycles.remove, { id: source._id })
		).rejects.toBeDefined();
		const { cycle } = await client.mutation(api.cli.v1.cycles.create, {
			...input,
			idempotencyKey: "another-delete-cycle",
		});
		const another = await client.mutation(api.cli.v1.cycles.previewDelete, {
			cycleId: cycle.id,
		});
		await client.mutation(api.cli.v1.expenses.create, {
			amount: 3,
			date: "2026-09-02",
			idempotencyKey: "second-expense-after-preview",
		});
		await expectCode(
			client.mutation(api.cli.v1.cycles.remove, {
				confirmationToken: another.confirmationToken,
				cycleId: cycle.id,
				expectedRevision: 1,
				idempotencyKey: "guard-delete-cycle",
			}),
			"CYCLE_HAS_EXPENSES"
		);
	});

	it("expires confirmations at the five-minute boundary", async () => {
		vi.useFakeTimers();
		try {
			vi.setSystemTime(new Date("2026-08-31T23:59:00Z"));
			const { client, source } = await sourceFixture();
			// Move beyond fixture commit timestamps before measuring the exact TTL.
			vi.setSystemTime(new Date("2026-09-01T00:00:00Z"));
			const preview = await client.mutation(api.cli.v1.cycles.previewDelete, {
				cycleId: source._id,
			});
			expect(preview.expiresAt).toBe("2026-09-01T00:05:00.000Z");
			vi.setSystemTime(new Date("2026-09-01T00:05:00Z"));
			await expectCode(
				client.mutation(api.cli.v1.cycles.remove, {
					confirmationToken: preview.confirmationToken,
					cycleId: source._id,
					expectedRevision: 1,
					idempotencyKey: "expired-delete-cycle",
				}),
				"DELETION_CONFIRMATION_EXPIRED"
			);
			expect(
				await client.query(api.cli.v1.resources.listCycles, {})
			).toHaveLength(1);
		} finally {
			vi.useRealTimers();
		}
	});

	it.each(["add", "edit", "remove"] as const)(
		"invalidates confirmation when category snapshot changes: %s",
		async (change) => {
			const { client, source, food } = await sourceFixture();
			const preview = await client.mutation(api.cli.v1.cycles.previewDelete, {
				cycleId: source._id,
			});
			if (change === "add") {
				await client.mutation(api.categories.create, {
					cycleId: source._id,
					name: "New",
				});
			}
			if (change === "edit") {
				await client.mutation(api.categories.update, {
					id: food._id,
					name: "Changed",
				});
			}
			if (change === "remove") {
				await client.mutation(api.categories.remove, { categoryId: food._id });
			}
			await expectCode(
				client.mutation(api.cli.v1.cycles.remove, {
					confirmationToken: preview.confirmationToken,
					cycleId: source._id,
					expectedRevision: 1,
					idempotencyKey: "snapshot-delete-cycle",
				}),
				"DELETION_CONFIRMATION_INVALID"
			);
			const fresh = await client.mutation(api.cli.v1.cycles.previewDelete, {
				cycleId: source._id,
			});
			expect(
				(
					await client.mutation(api.cli.v1.cycles.remove, {
						confirmationToken: fresh.confirmationToken,
						cycleId: source._id,
						expectedRevision: 1,
						idempotencyKey: "fresh-snapshot-delete",
					})
				).deletedCategoryCount
			).toBe(fresh.categoryCount);
		}
	);

	it("rejects foreign, mismatched and malformed deletion confirmations without exposing another user's cycle", async () => {
		const { test, client, source } = await sourceFixture();
		const other = test.withIdentity({ subject: "delete-other" });
		await other.mutation(api.users.create, {
			email: "delete-other@example.com",
		});
		const { cycle } = await client.mutation(api.cli.v1.cycles.create, {
			...input,
			idempotencyKey: "token-other-cycle",
		});
		const preview = await client.mutation(api.cli.v1.cycles.previewDelete, {
			cycleId: source._id,
		});
		await expectCode(
			other.mutation(api.cli.v1.cycles.previewDelete, { cycleId: source._id }),
			"RESOURCE_NOT_FOUND"
		);
		await expectCode(
			other.mutation(api.cli.v1.cycles.remove, {
				confirmationToken: preview.confirmationToken,
				cycleId: source._id,
				expectedRevision: 1,
				idempotencyKey: "foreign-token-delete",
			}),
			"DELETION_CONFIRMATION_INVALID"
		);
		await forEachSequential(
			[
				{ cycleId: cycle.id },
				{ expectedRevision: 2 },
				{ confirmationToken: "not-a-token" },
			],
			async (invalid) => {
				await expectCode(
					client.mutation(api.cli.v1.cycles.remove, {
						confirmationToken: preview.confirmationToken,
						cycleId: source._id,
						expectedRevision: 1,
						idempotencyKey: "invalid-token-delete",
						...invalid,
					}),
					"DELETION_CONFIRMATION_INVALID"
				);
			}
		);
	});

	it("previews partial updates, detects web edits, and commits without reassigning expenses", async () => {
		const { client } = await setup();
		const { cycle } = await client.mutation(api.cli.v1.cycles.create, {
			...input,
			idempotencyKey: "cycle-for-update",
		});
		const linked = await client.mutation(api.cli.v1.expenses.create, {
			amount: 10,
			date: "2026-09-05",
			idempotencyKey: "linked-expense",
		});
		const unassigned = await client.mutation(api.cli.v1.expenses.create, {
			amount: 20,
			date: "2026-10-05",
			idempotencyKey: "unassigned-expense",
		});
		const preview = await client.query(api.cli.v1.cycles.previewUpdate, {
			cycleId: cycle.id,
			endDateExclusive: "2026-10-10",
			expectedRevision: 1,
			name: "  Revised  ",
			startDate: "2026-09-10",
		});
		expect(preview).toEqual({
			after: {
				...cycle,
				endDateExclusive: "2026-10-10",
				name: "Revised",
				revision: 2,
				startDate: "2026-09-10",
			},
			before: cycle,
		});
		expect(
			await client.query(api.cli.v1.cycles.get, { cycleId: cycle.id })
		).toEqual(cycle);
		await client.mutation(api.cycles.update, {
			id: cycle.id,
			name: "Web edit",
		});
		const request = {
			cycleId: cycle.id,
			endDateExclusive: "2026-10-10",
			expectedRevision: 1,
			idempotencyKey: "update-revised",
			name: "Revised",
			startDate: "2026-09-10",
		};
		await expectCode(
			client.mutation(api.cli.v1.cycles.update, request),
			"CYCLE_REVISION_CONFLICT"
		);
		await expectCode(
			client.query(api.cli.v1.cycles.previewUpdate, {
				cycleId: cycle.id,
				expectedRevision: 1,
			}),
			"CYCLE_REVISION_CONFLICT"
		);
		const result = await client.mutation(api.cli.v1.cycles.update, {
			...request,
			expectedRevision: 2,
		});
		expect(result).toEqual({ ...preview.after, revision: 3 });
		expect(
			await client.mutation(api.cli.v1.cycles.update, {
				...request,
				expectedRevision: 2,
			})
		).toEqual(result);
		expect(
			(await client.query(api.cli.v1.expenses.get, { expenseId: linked.id }))
				.cycle?.id
		).toBe(cycle.id);
		expect(
			(
				await client.query(api.cli.v1.expenses.get, {
					expenseId: unassigned.id,
				})
			).cycle
		).toBeNull();
		await expectCode(
			client.mutation(api.cli.v1.cycles.update, {
				...request,
				expectedRevision: 3,
			}),
			"IDEMPOTENCY_CONFLICT"
		);
	});

	it("defaults legacy revisions to one and increments every onboarding cycle write", async () => {
		const { test, client, userId } = await setup();
		const cycleId = await test.run(async (ctx) => {
			const id = await ctx.db.insert("expense_cycles", {
				createdAt: 1,
				endDate: "2026-10-01",
				name: "Legacy",
				startDate: "2026-09-01",
				userId,
			});
			await ctx.db.patch(userId, {
				onboardingCycleId: id,
				onboardingPath: "plan",
				onboardingStep: "cycle",
			});
			return id;
		});
		expect(
			(await client.query(api.cli.v1.cycles.get, { cycleId })).revision
		).toBe(1);
		await client.mutation(api.cycles.saveOnboardingCycle, {
			endDate: "2026-10-01",
			name: "Onboarding",
			startDate: "2026-09-01",
		});
		expect(
			(await client.query(api.cli.v1.cycles.get, { cycleId })).revision
		).toBe(2);
		expect(
			(await client.query(api.users.getOnboardingState, {}))?.cycle?._id
		).toBe(cycleId);
		await client.mutation(api.cycles.update, {
			endDate: "2026-10-02",
			id: cycleId,
		});
		expect(
			(await client.query(api.cli.v1.cycles.get, { cycleId })).revision
		).toBe(3);
	});

	it("validates partial update names, real dates, revisions, and half-open overlap", async () => {
		const { client, source } = await sourceFixture();
		const { cycle } = await client.mutation(api.cli.v1.cycles.create, {
			...input,
			idempotencyKey: "update-validation",
		});
		await forEachSequential(
			[
				{ name: " " },
				{ startDate: "2026-09-31" },
				{ endDateExclusive: "2026-09-01" },
				{ expectedRevision: 0 },
				{ expectedRevision: 1.5 },
			],
			async (invalid) => {
				await expectCode(
					client.query(api.cli.v1.cycles.previewUpdate, {
						cycleId: cycle.id,
						...invalid,
					}),
					"INVALID_INPUT"
				);
			}
		);
		await expectCode(
			client.query(api.cli.v1.cycles.previewUpdate, {
				cycleId: cycle.id,
				startDate: "2026-08-31",
			}),
			"CYCLE_OVERLAP"
		);
		expect(
			(
				await client.query(api.cli.v1.cycles.previewUpdate, {
					cycleId: source._id,
					endDateExclusive: "2026-09-01",
				})
			).after.revision
		).toBe(2);
	});

	it("rejects unauthenticated reads, foreign resources and unsafe copies through both CLI and web", async () => {
		const { test, client, source, food } = await sourceFixture();
		const other = test.withIdentity({ subject: "other-owner" });
		await other.mutation(api.users.create, {
			email: "other-owner@example.com",
		});
		await expectCode(
			test.query(api.cli.v1.cycles.get, { cycleId: source._id }),
			"AUTHENTICATION_REQUIRED"
		);
		await expectCode(
			other.query(api.cli.v1.cycles.get, { cycleId: source._id }),
			"RESOURCE_NOT_FOUND"
		);
		await expectCode(
			other.query(api.cli.v1.cycles.previewCreate, {
				...input,
				copyFromCycleId: source._id,
			}),
			"RESOURCE_NOT_FOUND"
		);
		await expectCode(
			other.mutation(api.cli.v1.cycles.create, {
				...input,
				copyFromCycleId: source._id,
				idempotencyKey: "foreign-source",
			}),
			"RESOURCE_NOT_FOUND"
		);
		await expect(
			other.mutation(api.cycles.create, {
				copyFromCycleId: source._id,
				endDate: input.endDateExclusive,
				name: "Foreign copy",
				startDate: input.startDate,
			})
		).rejects.toBeDefined();
		const foreignCycle = await other.mutation(api.cycles.create, {
			endDate: "2026-08-01",
			name: "Other",
			startDate: "2026-07-01",
		});
		if (!foreignCycle) {
			throw new Error("Expected foreign cycle");
		}
		const foreignCategory = await other.mutation(api.categories.create, {
			cycleId: foreignCycle._id,
			name: "Private",
		});
		if (!foreignCategory) {
			throw new Error("Expected foreign category");
		}
		await forEachSequential(
			[
				{ copyCategoryIds: [foreignCategory._id] },
				{
					categoryPlannedOverrides: [
						{ id: foreignCategory._id, plannedAmount: 1 },
					],
				},
			],
			async (copyInput) => {
				await expectCode(
					client.query(api.cli.v1.cycles.previewCreate, {
						...input,
						copyFromCycleId: source._id,
						...copyInput,
					}),
					"RESOURCE_NOT_FOUND"
				);
			}
		);
		const foreignTypeId = await test.run(async (ctx) => {
			const foreignUser = await ctx.db
				.query("users")
				.withIndex("by_clerkId", (q) => q.eq("clerkId", "other-owner"))
				.unique();
			if (!foreignUser) {
				throw new Error("Expected foreign user");
			}
			return await ctx.db.insert("category_types", {
				createdAt: 1,
				name: "Private type",
				userId: foreignUser._id,
			});
		});
		await test.run(async (ctx) => {
			await ctx.db.patch(food._id, { categoryTypeId: foreignTypeId });
		});
		await expectCode(
			client.query(api.cli.v1.cycles.previewCreate, {
				...input,
				copyFromCycleId: source._id,
			}),
			"RESOURCE_NOT_FOUND"
		);
		expect(
			await client.query(api.cli.v1.resources.listCycles, {})
		).toHaveLength(1);
	});

	it.each([
		{ name: " " },
		{ startDate: "2026-02-30" },
		{ startDate: "2026-9-01" },
		{ endDateExclusive: "2026-09-01" },
		{ startDate: "2026-10-02" },
	])("returns INVALID_INPUT for invalid cycle values %j", async (invalid) => {
		const { client } = await setup();
		await expectCode(
			client.query(api.cli.v1.cycles.previewCreate, { ...input, ...invalid }),
			"INVALID_INPUT"
		);
		await expectCode(
			client.mutation(api.cli.v1.cycles.create, {
				...input,
				...invalid,
				idempotencyKey: "invalid-create",
			}),
			"INVALID_INPUT"
		);
		expect(await client.query(api.cli.v1.resources.listCycles, {})).toEqual([]);
	});

	it("rejects bad planned overrides, non-source selections, duplicate IDs and overlap while allowing adjacent cycles", async () => {
		const { client, source, food, rent } = await sourceFixture();
		await forEachSequential(
			[
				{ categoryPlannedOverrides: [{ id: food._id, plannedAmount: -1 }] },
				{
					categoryPlannedOverrides: [
						{ id: food._id, plannedAmount: Number.POSITIVE_INFINITY },
					],
				},
				{ copyCategoryIds: [food._id, food._id] },
				{ categoryPlannedOverrides: [{ id: food._id }, { id: food._id }] },
				{
					categoryPlannedOverrides: [{ id: rent._id }],
					copyCategoryIds: [food._id],
				},
			],
			async (invalid) => {
				await expectCode(
					client.query(api.cli.v1.cycles.previewCreate, {
						...input,
						copyFromCycleId: source._id,
						...invalid,
					}),
					"INVALID_INPUT"
				);
			}
		);
		await expectCode(
			client.query(api.cli.v1.cycles.previewCreate, {
				...input,
				copyCategoryIds: [food._id],
			}),
			"INVALID_INPUT"
		);
		await expectCode(
			client.query(api.cli.v1.cycles.previewCreate, {
				...input,
				startDate: "2026-08-31",
			}),
			"CYCLE_OVERLAP"
		);
		const result = await client.mutation(api.cli.v1.cycles.create, {
			...input,
			idempotencyKey: "adjacent-create",
		});
		expect(result.copiedCategories).toEqual([]);
		await expectCode(
			client.mutation(api.cli.v1.cycles.create, {
				...input,
				idempotencyKey: "adjacent-create",
				name: "Changed request",
			}),
			"IDEMPOTENCY_CONFLICT"
		);
	});

	it("previews without creating a cycle, creates once, and retrieves a revisioned detail without changing resources", async () => {
		const { client } = await setup();
		expect(await client.query(api.cli.v1.cycles.previewCreate, input)).toEqual({
			...input,
			copiedCategories: [],
			name: "September",
		});
		expect(await client.query(api.cli.v1.resources.listCycles, {})).toEqual([]);
		const request = { ...input, idempotencyKey: "create-september" };
		const result = await client.mutation(api.cli.v1.cycles.create, request);
		expect(result).toMatchObject({
			copiedCategories: [],
			cycle: { name: "September", revision: 1 },
		});
		expect(await client.mutation(api.cli.v1.cycles.create, request)).toEqual(
			result
		);
		expect(
			await client.query(api.cli.v1.cycles.get, { cycleId: result.cycle.id })
		).toEqual(result.cycle);
		const { revision: _revision, ...summary } = result.cycle;
		expect(await client.query(api.cli.v1.resources.listCycles, {})).toEqual([
			summary,
		]);
		expect(
			await client.query(api.cli.v1.resources.getCurrentCycle, {
				date: "2026-09-01",
			})
		).toEqual(summary);
	});
});
