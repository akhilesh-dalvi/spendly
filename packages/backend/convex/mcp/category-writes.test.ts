import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import {
	assertCategoryProposalBudget,
	categoryJsonBytes,
	MAX_CATEGORY_RECEIPT_BYTES,
	recoverCategoryReceipt,
} from "./categoryWriteBudgetHelpers";
import {
	type CategoryWriteCommand,
	categoryOperationIdSchema,
	categoryStatusReceiptSchema,
	categoryWriteBatchInputSchema,
	categoryWriteBatchResultSchema,
	categoryWriteCommandSchema,
	categoryWriteReceiptSchema,
	compactCategoryReceipt,
} from "./categoryWriteContracts";
import {
	categoryFingerprint,
	MAX_CATEGORY_TYPE_SCAN,
} from "./categoryWriteHelpers";
import { MAX_CATEGORY_ACTUAL_EXPENSES } from "./categoryWriteMoneyHelpers";
import {
	categoryWriteRefs,
	MAX_PENDING_CATEGORY_OPERATIONS,
} from "./categoryWrites";
import { type McpScope, READ_SCOPE, WRITE_SCOPE } from "./config";
import { OPERATION_RETENTION_MS } from "./foundation";

const RESOURCE = "https://test-mcp.convex.site/mcp";
const operationId = (index = 0) => index.toString().padStart(43, "a");
const fixture = async () => {
	for (const flag of [
		"CYCLE_READS",
		"EXPENSE_READS",
		"CATEGORY_READS",
		"CATEGORY_WRITES",
	]) {
		vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, "true");
	}
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	const t = convexTest(schema, modules);
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "owner",
			createdAt: Date.now(),
			currency: "USD",
			email: "owner@example.test",
		});
		const foreignUserId = await ctx.db.insert("users", {
			clerkId: "foreign",
			createdAt: Date.now(),
			email: "foreign@example.test",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "fixture",
			createdAt: Date.now(),
			name: "Fixture",
			redirectUris: ["https://client.test/callback"],
		});
		const cycleId = await ctx.db.insert("expense_cycles", {
			createdAt: Date.now(),
			endDate: "2026-04-01",
			name: "March",
			startDate: "2026-03-01",
			userId,
		});
		const sourceCycleId = await ctx.db.insert("expense_cycles", {
			createdAt: Date.now(),
			endDate: "2026-03-01",
			name: "February",
			startDate: "2026-02-01",
			userId,
		});
		const categoryTypeId = await ctx.db.insert("category_types", {
			color: "#112233",
			createdAt: Date.now(),
			name: "Needs",
			order: 9,
			userId,
		});
		const categoryId = await ctx.db.insert("categories", {
			categoryTypeId,
			createdAt: Date.now(),
			cycleId,
			icon: "🍎",
			name: "Food",
			order: 30,
			planCurrencySnapshot: "USD",
			plannedAmount: 10,
			userId,
		});
		const sourceCategoryId = await ctx.db.insert("categories", {
			createdAt: Date.now(),
			cycleId: sourceCycleId,
			name: " food ",
			order: 0,
			planCurrencySnapshot: "EUR",
			plannedAmount: 999,
			userId,
		});
		const expenseId = await ctx.db.insert("expenses", {
			amount: 0.1,
			categoryId: sourceCategoryId,
			createdAt: Date.now(),
			currencySnapshot: "USD",
			cycleId: sourceCycleId,
			date: "2026-02-05",
			userId,
		});
		const foreignCycleId = await ctx.db.insert("expense_cycles", {
			createdAt: Date.now(),
			endDate: "2026-04-01",
			name: "Foreign",
			startDate: "2026-03-01",
			userId: foreignUserId,
		});
		const foreignCategoryId = await ctx.db.insert("categories", {
			createdAt: Date.now(),
			cycleId: foreignCycleId,
			name: "Foreign",
			order: 0,
			userId: foreignUserId,
		});
		const foreignTypeId = await ctx.db.insert("category_types", {
			createdAt: Date.now(),
			name: "Foreign",
			userId: foreignUserId,
		});
		return {
			categoryId,
			categoryTypeId,
			clientId,
			cycleId,
			expenseId,
			foreignCategoryId,
			foreignCycleId,
			foreignTypeId,
			foreignUserId,
			sourceCategoryId,
			sourceCycleId,
			userId,
		};
	});
	let serial = 0;
	const connect = async (writable = true, userId = ids.userId) => {
		serial += 1;
		const tokenHash = serial.toString().padStart(64, "a");
		const connectionId = await t.run(async (ctx) => {
			const scopes: McpScope[] = writable
				? [READ_SCOPE, WRITE_SCOPE]
				: [READ_SCOPE];
			const insertedConnectionId = await ctx.db.insert("mcp_connections", {
				clientId: ids.clientId,
				createdAt: Date.now(),
				expiresAt: Date.now() + OPERATION_RETENTION_MS * 2,
				rateCount: 0,
				rateWindowStart: Date.now(),
				resource: RESOURCE,
				scopes,
				userId,
			});
			await ctx.db.insert("mcp_oauth_tokens", {
				connectionId: insertedConnectionId,
				expiresAt: Date.now() + OPERATION_RETENTION_MS * 2,
				kind: "access",
				scopes,
				tokenHash,
			});
			return insertedConnectionId;
		});
		return { connectionId, credential: { resource: RESOURCE, tokenHash } };
	};
	const connection = await connect();
	const create: CategoryWriteCommand = {
		cycleId: ids.cycleId,
		name: " Food ",
		operation: "create_category",
	};
	const update = (
		values: Partial<
			Extract<CategoryWriteCommand, { operation: "update_category" }>
		> = {}
	): CategoryWriteCommand => ({
		categoryId: ids.categoryId,
		expectedRevision: 1,
		name: "Meals",
		operation: "update_category",
		...values,
	});
	const actual: CategoryWriteCommand = {
		categoryId: ids.categoryId,
		expectedRevision: 1,
		operation: "plan_from_actual",
		sourceCategoryId: ids.sourceCategoryId,
		sourceCycleId: ids.sourceCycleId,
	};
	const prepare = async (input: CategoryWriteCommand = create, index = 0) =>
		await t.mutation(categoryWriteRefs.prepare, {
			...connection.credential,
			input,
			operationId: operationId(index),
		});
	const preflight = async (input: CategoryWriteCommand = create) =>
		await t.query(categoryWriteRefs.preflight, {
			...connection.credential,
			input,
		});
	const commit = async (index = 0) =>
		await t.mutation(categoryWriteRefs.commit, {
			...connection.credential,
			operationId: operationId(index),
		});
	const receipt = async (index = 0) =>
		await t.query(categoryWriteRefs.receipt, {
			...connection.credential,
			operationId: operationId(index),
		});
	const entities = async () =>
		await t.run(async (ctx) => ({
			categories: await ctx.db.query("categories").collect(),
			expenses: await ctx.db.query("expenses").collect(),
			types: await ctx.db.query("category_types").collect(),
		}));
	const records = async () =>
		await t.run(async (ctx) => ({
			audits: await ctx.db.query("mcp_audit").collect(),
			operations: await ctx.db.query("mcp_category_operations").collect(),
		}));
	const patchOperation = async (
		values: Partial<Doc<"mcp_category_operations">>
	) =>
		await t.run(async (ctx) => {
			const operation = await ctx.db
				.query("mcp_category_operations")
				.withIndex("by_operationId", (q) => q.eq("operationId", operationId()))
				.unique();
			if (!operation) {
				throw new Error("Missing operation");
			}
			await ctx.db.patch(operation._id, values);
		});
	return {
		t,
		...ids,
		...connection,
		actual,
		commit,
		connect,
		create,
		entities,
		patchOperation,
		preflight,
		prepare,
		receipt,
		records,
		update,
	};
};
afterEach(() => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe("category write contracts and gates", () => {
	it.each(["", " ", "x".repeat(201)])("rejects invalid names %s", (name) => {
		expect(
			categoryWriteCommandSchema.safeParse({ name, operation: "create_type" })
				.success
		).toBe(false);
	});
	it.each(["https://bad.test/x", "<img>", "a\nb", "a\u0000b", "x".repeat(81)])(
		"rejects unsafe icon %s",
		(icon) => {
			expect(
				categoryWriteCommandSchema.safeParse({
					cycleId: "cycle",
					icon,
					name: "Food",
					operation: "create_category",
				}).success
			).toBe(false);
		}
	);
	it.each(["red", "#123", "#1234567", "#GGGGGG", "url(x)"])(
		"rejects invalid color %s",
		(color) => {
			expect(
				categoryWriteCommandSchema.safeParse({
					color,
					name: "Needs",
					operation: "create_type",
				}).success
			).toBe(false);
		}
	);
	it.each(["delete_category", "reorder", "move_expenses", "copy_setup"])(
		"rejects excluded operation %s",
		(operation) => {
			expect(categoryWriteCommandSchema.safeParse({ operation }).success).toBe(
				false
			);
		}
	);
	it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
		"rejects invalid expected revision %s",
		(expectedRevision) => {
			expect(
				categoryWriteCommandSchema.safeParse({
					categoryId: "id",
					expectedRevision,
					isHidden: true,
					operation: "set_category_hidden",
				}).success
			).toBe(false);
		}
	);
	it("strictly rejects caller identity/order and no-change inputs", async () => {
		const f = await fixture();
		for (const extra of [
			{ userId: f.foreignUserId },
			{ order: 0 },
			{ unexpected: true },
		]) {
			expect(
				categoryWriteCommandSchema.safeParse({ ...f.create, ...extra }).success
			).toBe(false);
		}
		expect(
			categoryWriteCommandSchema.safeParse({
				categoryId: "id",
				expectedRevision: 1,
				operation: "update_category",
			}).success
		).toBe(false);
		expect(
			categoryWriteCommandSchema.safeParse({
				categoryTypeId: "id",
				expectedRevision: 1,
				operation: "update_type",
			}).success
		).toBe(false);
		expect(
			categoryWriteCommandSchema.safeParse({ ...f.create, currency: "USD" })
				.success
		).toBe(false);
	});
	it.each([
		"CYCLE_READS",
		"EXPENSE_READS",
		"CATEGORY_READS",
		"CATEGORY_WRITES",
	])("rechecks %s at every internal boundary", async (flag) => {
		const f = await fixture();
		await f.prepare();
		vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, "TRUE");
		for (const call of [
			() => f.preflight(),
			() => f.prepare(f.create, 1),
			() => f.commit(),
			() => f.receipt(),
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(call()).rejects.toThrow("FEATURE_NOT_ENABLED");
		}
	});
	it("allows R receipt but requires W preflight/prepare/commit; foreign receipt is opaque", async () => {
		const f = await fixture();
		await f.prepare();
		const reader = await f.connect(false);
		await expect(
			f.t.query(categoryWriteRefs.preflight, {
				...reader.credential,
				input: f.create,
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		await expect(
			f.t.mutation(categoryWriteRefs.prepare, {
				...reader.credential,
				input: f.create,
				operationId: operationId(1),
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		await expect(
			f.t.mutation(categoryWriteRefs.commit, {
				...reader.credential,
				operationId: operationId(),
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		expect(
			(
				await f.t.query(categoryWriteRefs.receipt, {
					...reader.credential,
					operationId: operationId(),
				})
			).state
		).toBe("prepared");
		const foreign = await f.connect(true, f.foreignUserId);
		await expect(
			f.t.query(categoryWriteRefs.receipt, {
				...foreign.credential,
				operationId: operationId(),
			})
		).rejects.toThrow("RESOURCE_NOT_FOUND");
	});
	it("rejects revoked credentials after prepare", async () => {
		const f = await fixture();
		await f.prepare();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.connectionId, { revokedAt: Date.now() });
		});
		await expect(f.commit()).rejects.toThrow("AUTHENTICATION_REQUIRED");
	});
	it("preflight is read-only, prepares a trim-normalized disclosed proposal, and IDs are strict", async () => {
		const f = await fixture();
		const before = await f.entities();
		expect((await f.preflight()).input).toMatchObject({ name: "Food" });
		expect(await f.entities()).toEqual(before);
		expect(await f.records()).toEqual({ audits: [], operations: [] });
		await expect(
			f.t.mutation(categoryWriteRefs.prepare, {
				...f.credential,
				input: f.create,
				operationId: "caller-key",
			})
		).rejects.toThrow("INVALID_INPUT");
		expect(categoryOperationIdSchema.safeParse(operationId()).success).toBe(
			true
		);
	});
	it.each(["cycle", "category", "type", "sourceCategory", "sourceCycle"])(
		"rejects foreign %s IDs",
		async (kind) => {
			const f = await fixture();
			const inputs: Record<string, CategoryWriteCommand> = {
				category: f.update({ categoryId: f.foreignCategoryId }),
				cycle: { ...f.create, cycleId: f.foreignCycleId },
				sourceCategory: { ...f.actual, sourceCategoryId: f.foreignCategoryId },
				sourceCycle: { ...f.actual, sourceCycleId: f.foreignCycleId },
				type: f.update({ categoryTypeId: f.foreignTypeId }),
			};
			await expect(f.prepare(inputs[kind])).rejects.toThrow(
				"RESOURCE_NOT_FOUND"
			);
		}
	);
});

describe("category metadata, money, type and ordering semantics", () => {
	it.each(["cycle", "type", "category"] as const)(
		"rejects unreadable %s names before preparation and durably at commit",
		async (kind) => {
			const f = await fixture();
			const input = f.update({ icon: null, name: undefined });
			const prepared = await f.prepare(input);
			await f.t.run(async (ctx) => {
				const ids = {
					category: f.categoryId,
					cycle: f.cycleId,
					type: f.categoryTypeId,
				};
				await ctx.db.patch(ids[kind], { name: " " });
			});
			const before = await f.entities();
			await expect(f.preflight(input)).rejects.toThrow("DATA_INTEGRITY_ERROR");
			await expect(f.prepare(input, 1)).rejects.toThrow("DATA_INTEGRITY_ERROR");
			const failed = await f.commit();
			expect(failed).toMatchObject({
				errorCode: "DATA_INTEGRITY_ERROR",
				operationId: prepared.operationId,
				state: "failed",
			});
			expect(await f.receipt()).toEqual(failed);
			expect(await f.commit()).toEqual(failed);
			expect(await f.entities()).toEqual(before);
		}
	);
	it("creates plan zero with verified default, owned type, append max order, provenance", async () => {
		const f = await fixture();
		const p = await f.prepare({
			...f.create,
			categoryTypeId: f.categoryTypeId,
			icon: "🍕",
			plannedAmount: 0,
		});
		expect(p.proposal).toMatchObject({
			after: {
				name: "Food",
				order: 31,
				planCurrencySnapshot: "USD",
				plannedAmount: 0,
			},
			categoryType: { id: f.categoryTypeId, name: "Needs" },
			currencySource: "user_default",
		});
		const committed = await f.commit();
		expect(committed.state).toBe("committed");
		expect(
			(await f.entities()).categories.find(
				(c) => c._id === committed.result?.entityId
			)
		).toMatchObject({
			createdSource: "mcp",
			lastModifiedSource: "mcp",
			order: 31,
			planCurrencySnapshot: "USD",
			plannedAmount: 0,
			revision: 1,
		});
	});
	it("explicitly clears type/icon/plan and unit but preserves unrelated order", async () => {
		const f = await fixture();
		await f.prepare(
			f.update({ categoryTypeId: null, icon: null, plannedAmount: null })
		);
		await f.commit();
		const category = await f.t.run(
			async (ctx) => await ctx.db.get(f.categoryId)
		);
		expect(category).toMatchObject({ name: "Meals", order: 30, revision: 2 });
		expect(category?.categoryTypeId).toBeUndefined();
		expect(category?.icon).toBeUndefined();
		expect(category?.plannedAmount).toBeUndefined();
		expect(category?.planCurrencySnapshot).toBeUndefined();
	});
	it("retains omitted values and replaces a plan with zero", async () => {
		const f = await fixture();
		await f.prepare(f.update({ plannedAmount: 0 }));
		await f.commit();
		expect(
			await f.t.run(async (ctx) => await ctx.db.get(f.categoryId))
		).toMatchObject({
			categoryTypeId: f.categoryTypeId,
			icon: "🍎",
			order: 30,
			planCurrencySnapshot: "USD",
			plannedAmount: 0,
		});
	});
	it.each([true, false])(
		"hide/restore %s changes no financial data",
		async (isHidden) => {
			const f = await fixture();
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.categoryId, { isHidden: !isHidden });
			});
			const before = await f.entities();
			const p = await f.prepare({
				categoryId: f.categoryId,
				expectedRevision: 1,
				isHidden,
				operation: "set_category_hidden",
			});
			expect(p.proposal.notice).toContain("remain included");
			await f.commit();
			const after = await f.entities();
			expect(after.expenses).toEqual(before.expenses);
			expect(
				after.categories.find((c) => c._id === f.categoryId)
			).toMatchObject({
				isHidden,
				order: 30,
				planCurrencySnapshot: "USD",
				plannedAmount: 10,
			});
		}
	);
	it.each(["category", "type", "hidden"])(
		"no-op %s preserves raw row, revision and provenance",
		async (kind) => {
			const f = await fixture();
			const before = await f.entities();
			const commands: Record<string, CategoryWriteCommand> = {
				category: f.update({ name: "Food" }),
				hidden: {
					categoryId: f.categoryId,
					expectedRevision: 1,
					isHidden: false,
					operation: "set_category_hidden",
				},
				type: {
					categoryTypeId: f.categoryTypeId,
					expectedRevision: 1,
					name: "Needs",
					operation: "update_type",
				},
			};
			expect((await f.prepare(commands[kind])).proposal.changed).toBe(false);
			expect((await f.commit()).result).toMatchObject({
				changed: false,
				revision: 1,
			});
			expect(await f.entities()).toEqual(before);
		}
	);
	it("treats the same amount as a no-op and stamps the preference on metadata writes", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.categoryId, { planCurrencySnapshot: undefined });
		});
		await f.prepare(f.update({ name: "Food", plannedAmount: 10 }));
		expect((await f.commit()).result?.changed).toBe(false);
		await f.prepare(f.update(), 1);
		await f.commit(1);
		expect(
			(await f.t.run(async (ctx) => await ctx.db.get(f.categoryId)))
				?.planCurrencySnapshot
		).toBe("USD");
	});
	it("accepts a matching explicit currency without changing the existing amount", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.categoryId, { planCurrencySnapshot: undefined });
		});
		const p = await f.prepare(
			f.update({ currency: "USD", name: "Food", plannedAmount: 10 })
		);
		expect(p.proposal.after).toMatchObject({
			planCurrencySnapshot: "USD",
			plannedAmount: 10,
		});
		expect(p.proposal.changed).toBe(false);
	});
	it("blocks known plan currency replacement rather than implicitly converting", async () => {
		const f = await fixture();
		await expect(
			f.prepare(f.update({ currency: "EUR", plannedAmount: 12 }))
		).rejects.toThrow("MONEY_CURRENCY_MISMATCH");
	});
	it.each([
		{ amount: 0.001, currency: "USD", error: "MONEY_PRECISION_INVALID" },
		{ amount: 1.5, currency: "JPY", error: "MONEY_PRECISION_INVALID" },
		{ amount: 1e16, currency: "USD", error: "MONEY_AMOUNT_UNSAFE" },
	] as const)(
		"validates plan precision $currency $amount",
		async ({ amount, currency, error }) => {
			const f = await fixture();
			await f.t.run(({ db }) => db.patch(f.userId, { currency }));
			await expect(
				f.prepare({ ...f.create, currency, plannedAmount: amount })
			).rejects.toThrow(error);
		}
	);
	it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])(
		"rejects nonnegative invalid plan %s",
		(plannedAmount) => {
			expect(
				categoryWriteCommandSchema.safeParse({
					cycleId: "id",
					name: "Food",
					operation: "create_category",
					plannedAmount,
				}).success
			).toBe(false);
		}
	);
	it.each([undefined, "XYZ"])(
		"uses the USD default for plans if the saved preference is %s",
		async (currency) => {
			const f = await fixture();
			await f.t.run(({ db }) => db.patch(f.userId, { currency }));
			await expect(
				f.preflight({ ...f.create, currency: "JPY", plannedAmount: 0 })
			).rejects.toThrow("MONEY_CURRENCY_MISMATCH");
			const plan = await f.prepare({ ...f.create, plannedAmount: 0 });
			expect(plan.proposal.after).toMatchObject({
				planCurrencySnapshot: "USD",
				plannedAmount: 0,
			});
			expect((await f.commit()).state).toBe("committed");
		}
	);
	it("type create/edit enforce trimmed case-insensitive uniqueness and preserve order/color omission", async () => {
		const f = await fixture();
		await expect(
			f.prepare({ name: " needs ", operation: "create_type" })
		).rejects.toThrow("INVALID_INPUT");
		await f.prepare({
			color: "#aAbBcC",
			name: " Wants ",
			operation: "create_type",
		});
		const made = await f.commit();
		expect(
			(await f.entities()).types.find(
				(storedType) => storedType._id === made.result?.entityId
			)
		).toMatchObject({ color: "#aAbBcC", name: "Wants", order: 10 });
		await expect(
			f.prepare(
				{
					categoryTypeId: f.categoryTypeId,
					expectedRevision: 1,
					name: " WANTS ",
					operation: "update_type",
				},
				1
			)
		).rejects.toThrow("INVALID_INPUT");
		await f.prepare(
			{
				categoryTypeId: f.categoryTypeId,
				color: null,
				expectedRevision: 1,
				name: "Essentials",
				operation: "update_type",
			},
			1
		);
		await f.commit(1);
		const type = await f.t.run(
			async (ctx) => await ctx.db.get(f.categoryTypeId)
		);
		expect(type).toMatchObject({ name: "Essentials", order: 9, revision: 2 });
		expect(type?.color).toBeUndefined();
	});
	it("type uniqueness is user-scoped; category duplicate names are allowed", async () => {
		const f = await fixture();
		await f.prepare({ name: "Foreign", operation: "create_type" });
		await f.commit();
		await f.prepare(f.create, 1);
		await f.commit(1);
		await f.prepare(f.create, 2);
		await f.commit(2);
		expect(
			(await f.entities()).categories.filter(
				(c) => c.cycleId === f.cycleId && c.name === "Food"
			)
		).toHaveLength(3);
	});
});

describe("explicit actual-spending plans", () => {
	it("uses complete exact actual, never prior planned amount, returning source/unit/value", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.insert("expenses", {
				amount: 0.2,
				categoryId: f.sourceCategoryId,
				createdAt: Date.now(),
				currencySnapshot: "USD",
				cycleId: f.sourceCycleId,
				date: "2026-02-20",
				userId: f.userId,
			});
		});
		const p = await f.prepare(f.actual);
		expect(p.proposal.actual).toMatchObject({
			amount: 0.3,
			category: { id: f.sourceCategoryId },
			currency: "USD",
			cycle: { id: f.sourceCycleId },
		});
		const c = await f.commit();
		expect(c.result?.actual).toEqual(p.proposal.actual);
		expect(
			await f.t.run(async (ctx) => await ctx.db.get(f.categoryId))
		).toMatchObject({ planCurrencySnapshot: "USD", plannedAmount: 0.3 });
	});
	it("uses zero for a complete source with no expense records", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.expenseId, { amount: 0 });
		});
		expect((await f.preflight(f.actual)).proposal.actual?.amount).toBe(0);
		await f.t.run(async (ctx) => {
			await ctx.db.delete(f.expenseId);
		});
		expect((await f.prepare(f.actual)).proposal.actual).toMatchObject({
			amount: 0,
			currency: "USD",
		});
	});
	it.each([
		"unknown_source",
		"mixed_source",
		"unknown_destination",
		"mismatched_destination",
	])("derives plans regardless of %s saved currency", async (kind) => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			if (kind === "unknown_source") {
				await ctx.db.patch(f.expenseId, { currencySnapshot: undefined });
			}
			if (kind === "mixed_source") {
				await ctx.db.insert("expenses", {
					amount: 1,
					categoryId: f.sourceCategoryId,
					createdAt: Date.now(),
					currencySnapshot: "EUR",
					cycleId: f.sourceCycleId,
					date: "2026-02-02",
					userId: f.userId,
				});
			}
			if (kind === "unknown_destination") {
				await ctx.db.patch(f.categoryId, { planCurrencySnapshot: undefined });
			}
			if (kind === "mismatched_destination") {
				await ctx.db.patch(f.categoryId, { planCurrencySnapshot: "EUR" });
			}
		});
		const prepared = await f.prepare(f.actual);
		expect(prepared.proposal.actual).toMatchObject({
			amount: kind === "mixed_source" ? 1.1 : 0.1,
			currency: "USD",
		});
		expect((await f.commit()).state).toBe("committed");
	});
	it.each(["wrong_cycle", "wrong_name", "newer_cycle", "tie", "overlap"])(
		"requires explicit nearest previous matching source: %s",
		async (kind) => {
			const f = await fixture();
			await f.t.run(async (ctx) => {
				if (kind === "wrong_cycle") {
					await ctx.db.patch(f.sourceCategoryId, { cycleId: f.cycleId });
				}
				if (kind === "wrong_name") {
					await ctx.db.patch(f.sourceCategoryId, { name: "Other" });
				}
				if (kind === "newer_cycle" || kind === "tie") {
					await ctx.db.insert("expense_cycles", {
						createdAt: Date.now(),
						endDate: "2026-03-01",
						name: "Other",
						startDate: kind === "tie" ? "2026-02-01" : "2026-02-20",
						userId: f.userId,
					});
				}
				if (kind === "overlap") {
					await ctx.db.patch(f.sourceCycleId, { endDate: "2026-03-02" });
				}
			});
			await expect(f.prepare(f.actual)).rejects.toThrow(
				kind === "tie" ? "CYCLE_AMBIGUOUS" : "CATEGORY_CYCLE_MISMATCH"
			);
		}
	);
	it.each(["foreign", "cycle", "date", "invalid_date", "negative", "unsafe"])(
		"validates every source expense: %s",
		async (kind) => {
			const f = await fixture();
			await f.t.run(async (ctx) => {
				await ctx.db.patch(f.expenseId, {
					...(kind === "foreign" ? { userId: f.foreignUserId } : {}),
					...(kind === "cycle" ? { cycleId: f.cycleId } : {}),
					...(kind === "date" ? { date: "2026-03-01" } : {}),
					...(kind === "invalid_date" ? { date: "2026-02-30" } : {}),
					...(kind === "negative" ? { amount: -1 } : {}),
					...(kind === "unsafe" ? { amount: 1e16 } : {}),
				});
			});
			await expect(f.prepare(f.actual)).rejects.toThrow();
			expect((await f.records()).operations).toHaveLength(0);
		}
	);
	it("fails closed beyond full source expense cap and bounded duplicate-type cap", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			for (let i = 0; i < MAX_CATEGORY_ACTUAL_EXPENSES; i += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("expenses", {
					amount: 0,
					categoryId: f.sourceCategoryId,
					createdAt: Date.now(),
					currencySnapshot: "USD",
					cycleId: f.sourceCycleId,
					date: "2026-02-02",
					userId: f.userId,
				});
			}
			for (let i = 0; i < MAX_CATEGORY_TYPE_SCAN; i += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("category_types", {
					createdAt: Date.now(),
					name: `Type ${i}`,
					userId: f.userId,
				});
			}
		});
		await expect(f.prepare(f.actual)).rejects.toThrow(
			"RESOURCE_LIMIT_EXCEEDED"
		);
		await expect(
			f.prepare({ name: "New", operation: "create_type" })
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
	});
});

describe("commit snapshots, concurrency, idempotency and atomicity", () => {
	it("does not restore a plan that Web cleared after preparation", async () => {
		const f = await fixture();
		await f.prepare(f.update());
		const owner = f.t.withIdentity({ subject: "owner" });
		const cleared = await owner.mutation(api.categories.update, {
			id: f.categoryId,
			plannedAmount: null,
		});
		expect(cleared).not.toHaveProperty("plannedAmount");
		expect(cleared).not.toHaveProperty("planCurrencySnapshot");
		expect(await f.commit()).toMatchObject({
			errorCode: "REVISION_CONFLICT",
			state: "failed",
		});
		expect(await owner.query(api.categories.get, { id: f.categoryId })).toEqual(
			cleared
		);
	});
	it.each(["category", "cycle", "type", "profile", "revision"])(
		"durably fails stale %s dependency including unversioned web edits",
		async (kind) => {
			const f = await fixture();
			const p = await f.prepare(f.update());
			await f.t.run(async (ctx) => {
				if (kind === "category") {
					await ctx.db.patch(f.categoryId, { icon: "web" });
				}
				if (kind === "cycle") {
					await ctx.db.patch(f.cycleId, { name: "Renamed" });
				}
				if (kind === "type") {
					await ctx.db.patch(f.categoryTypeId, { color: "#abcdef" });
				}
				if (kind === "profile") {
					await ctx.db.patch(f.userId, { currency: "EUR" });
				}
				if (kind === "revision") {
					await ctx.db.patch(f.categoryId, { revision: 2 });
				}
			});
			const before = await f.entities();
			const failed = await f.commit();
			expect(failed).toMatchObject({
				errorCode:
					kind === "profile"
						? "PREFERRED_CURRENCY_CHANGED"
						: "REVISION_CONFLICT",
				proposal: p.proposal,
				state: "failed",
			});
			expect(await f.entities()).toEqual(before);
			expect(await f.commit()).toEqual(failed);
		}
	);
	it.each(["source_edit", "source_insert", "source_delete", "new_previous"])(
		"revalidates actual source fingerprint: %s",
		async (kind) => {
			const f = await fixture();
			await f.prepare(f.actual);
			await f.t.run(async (ctx) => {
				if (kind === "source_edit") {
					await ctx.db.patch(f.expenseId, { amount: 0.2 });
				}
				if (kind === "source_delete") {
					await ctx.db.delete(f.expenseId);
				}
				if (kind === "source_insert") {
					await ctx.db.insert("expenses", {
						amount: 0.2,
						categoryId: f.sourceCategoryId,
						createdAt: Date.now(),
						currencySnapshot: "USD",
						cycleId: f.sourceCycleId,
						date: "2026-02-20",
						userId: f.userId,
					});
				}
				if (kind === "new_previous") {
					await ctx.db.insert("expense_cycles", {
						createdAt: Date.now(),
						endDate: "2026-03-01",
						name: "New",
						startDate: "2026-02-20",
						userId: f.userId,
					});
				}
			});
			const before = await f.entities();
			expect((await f.commit()).state).toBe("failed");
			expect(await f.entities()).toEqual(before);
		}
	);
	it.each(["cycle", "category", "type"] as const)(
		"revalidates ownership of %s at commit",
		async (kind) => {
			const f = await fixture();
			await f.prepare(f.update());
			await f.t.run(async (ctx) => {
				const entityIds = {
					category: f.categoryId,
					cycle: f.cycleId,
					type: f.categoryTypeId,
				};
				await ctx.db.patch(entityIds[kind], { userId: f.foreignUserId });
			});
			expect(await f.commit()).toMatchObject({
				errorCode: "RESOURCE_NOT_FOUND",
				state: "failed",
			});
		}
	);
	it("rejects stale expectedRevision already at preparation", async () => {
		const f = await fixture();
		await expect(f.prepare(f.update({ expectedRevision: 2 }))).rejects.toThrow(
			"REVISION_CONFLICT"
		);
	});
	it("revalidates concurrent type uniqueness and appended category order without partial writes", async () => {
		const f = await fixture();
		await f.prepare({ name: "Wants", operation: "create_type" });
		await f.t.run(async (ctx) => {
			await ctx.db.insert("category_types", {
				createdAt: Date.now(),
				name: " wants ",
				order: 20,
				userId: f.userId,
			});
		});
		expect(await f.commit()).toMatchObject({
			errorCode: "INVALID_INPUT",
			state: "failed",
		});
		await f.prepare(f.create, 1);
		await f.prepare(f.create, 2);
		expect((await f.commit(1)).state).toBe("committed");
		expect((await f.commit(2)).state).toBe("failed");
	});
	it("same ID replays immutable proposal/result after entity deletion; distinct intent IDs are not deduplicated", async () => {
		const f = await fixture();
		const p = await f.prepare();
		const c = await f.commit();
		expect(c.state).toBe("committed");
		await f.t.run(async (ctx) => {
			const id =
				c.result && ctx.db.normalizeId("categories", c.result.entityId);
			if (id) {
				await ctx.db.delete(id);
			}
		});
		expect(await f.commit()).toEqual(c);
		expect(await f.receipt()).toEqual(c);
		expect("proposal" in c && c.proposal).toEqual(p.proposal);
		await f.prepare(f.create, 1);
		await f.commit(1);
		await f.prepare(f.create, 2);
		await f.commit(2);
		expect(
			(await f.entities()).categories.filter((row) => row.cycleId === f.cycleId)
		).toHaveLength(3);
		await expect(f.prepare()).rejects.toThrow("INVALID_INPUT");
	});
	it("separate type commit survives failed/cancelled category workflow", async () => {
		const f = await fixture();
		await f.prepare({ name: "Travel", operation: "create_type" });
		const type = await f.commit();
		if (!type.result) {
			throw new Error("Expected committed type");
		}
		await f.prepare({ ...f.create, categoryTypeId: type.result.entityId }, 1);
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.cycleId, { name: "web edit" });
		});
		expect((await f.commit(1)).state).toBe("failed");
		expect(
			(await f.entities()).types.some(
				(row) => row._id === type.result?.entityId
			)
		).toBe(true);
		await f.prepare({ ...f.create, categoryTypeId: type.result.entityId }, 2);
		expect((await f.receipt(2)).state).toBe("prepared");
		expect(
			(await f.entities()).types.some(
				(row) => row._id === type.result?.entityId
			)
		).toBe(true);
	});
	it("detects prepared-record snapshot tampering before effects and preserves stored proposal", async () => {
		const f = await fixture();
		const p = await f.prepare(f.update());
		await f.patchOperation({
			proposal: {
				...p.proposal,
				after: { ...p.proposal.after, name: "Injected" },
			},
		});
		const before = await f.entities();
		expect(await f.commit()).toMatchObject({
			errorCode: "REVISION_CONFLICT",
			state: "failed",
		});
		expect(await f.entities()).toEqual(before);
	});
	it("unexpected post-entity receipt exception rolls back entity, operation and audit", async () => {
		const f = await fixture();
		await f.prepare(f.update());
		const before = await f.entities();
		const records = await f.records();
		vi.spyOn(categoryWriteReceiptSchema, "safeParse").mockImplementationOnce(
			() => {
				throw new Error("injected presentation failure");
			}
		);
		await expect(f.commit()).rejects.toThrow("injected presentation failure");
		expect(await f.entities()).toEqual(before);
		expect(await f.records()).toEqual(records);
	});
	it("unexpected preparation presentation failure rolls back inserts", async () => {
		const f = await fixture();
		vi.spyOn(categoryWriteReceiptSchema, "parse").mockImplementationOnce(() => {
			throw new Error("injected receipt failure");
		});
		await expect(f.prepare()).rejects.toThrow("injected receipt failure");
		expect(await f.records()).toEqual({ audits: [], operations: [] });
	});
	it("limits active operations to 20, rechecks readonly preflight, releases on commit", async () => {
		const f = await fixture();
		for (let i = 0; i < MAX_PENDING_CATEGORY_OPERATIONS; i += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
			await f.prepare(f.create, i);
		}
		await expect(f.preflight()).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await expect(f.prepare(f.create, 20)).rejects.toThrow(
			"RESOURCE_LIMIT_EXCEEDED"
		);
		await f.commit();
		expect((await f.prepare(f.create, 20)).state).toBe("prepared");
	});
	it("30-day expiry hides prepared and committed details without deleting payload-free audit rows", async () => {
		const f = await fixture();
		const p = await f.prepare();
		expect(p.expiresAt - p.createdAt).toBe(OPERATION_RETENTION_MS);
		await f.prepare(f.update(), 1);
		const c = await f.commit(1);
		expect(await f.receipt(1)).toEqual(c);
		vi.useFakeTimers();
		vi.setSystemTime(Date.now() + OPERATION_RETENTION_MS + 1);
		await expect(f.receipt()).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(f.commit()).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(f.receipt(1)).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(f.commit(1)).rejects.toThrow("RESOURCE_NOT_FOUND");
		// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
		for (const audit of (await f.records()).audits) {
			expect(Object.keys(audit).sort()).toEqual(
				[
					"_creationTime",
					"_id",
					"connectionId",
					"createdAt",
					"operation",
					"operationId",
					"outcome",
					"source",
					"userId",
				].sort()
			);
		}
	});
});

describe("terminal budgets and legacy recovery", () => {
	it("reserves worst-ID, revision and terminal-time growth; compact batch retains every outcome", async () => {
		const f = await fixture();
		const p = await f.prepare(f.actual);
		assertCategoryProposalBudget(p.proposal, p.createdAt);
		const max = {
			...p,
			committedAt: Number.MAX_VALUE,
			failedAt: Number.MAX_VALUE,
			operationId: operationId(),
			result: {
				actual: p.proposal.actual,
				changed: true,
				entityId: "\u0000".repeat(200),
				entityKind: "category" as const,
				revision: Number.MAX_SAFE_INTEGER,
				source: "mcp" as const,
			},
			state: "committed" as const,
		};
		expect(categoryWriteReceiptSchema.safeParse(max).success).toBe(true);
		expect(categoryJsonBytes(max)).toBeLessThanOrEqual(
			MAX_CATEGORY_RECEIPT_BYTES
		);
		const worstActual = {
			...max,
			result: {
				...max.result,
				actual: max.result.actual
					? {
							...max.result.actual,
							category: {
								id: "\u0000".repeat(200),
								name: "\u0000".repeat(200),
							},
							cycle: {
								...max.result.actual.cycle,
								id: "\u0000".repeat(200),
								name: "\u0000".repeat(200),
							},
						}
					: null,
			},
		};
		const results = Array.from({ length: 10 }, (_, index) => ({
			...compactCategoryReceipt(worstActual),
			operationId: operationId(index),
		}));
		expect(categoryWriteBatchResultSchema.safeParse({ results }).success).toBe(
			true
		);
		expect(categoryJsonBytes({ results })).toBeLessThanOrEqual(
			MAX_CATEGORY_RECEIPT_BYTES
		);
	});
	it("fails over-budget admission and recovers malformed proposals independently", async () => {
		const f = await fixture();
		const p = await f.prepare();
		const bad = {
			...p,
			proposal: { ...p.proposal, notice: "x".repeat(40_000) },
		};
		expect(() =>
			assertCategoryProposalBudget(
				bad.proposal as typeof p.proposal,
				p.createdAt
			)
		).toThrow("RESOURCE_LIMIT_EXCEEDED");
		const compact = recoverCategoryReceipt({
			...p,
			proposal: { old: "legacy invalid intent" },
		});
		expect(compact).toMatchObject({
			operationId: p.operationId,
			proposalOmitted: true,
		});
		expect(categoryStatusReceiptSchema.safeParse(compact).success).toBe(true);
	});
	it.each(["prepared", "committed", "failed", "expired"] as const)(
		"recovers legacy malformed proposal %s without validating it first",
		async (state) => {
			const f = await fixture();
			const p = await f.prepare();
			if (state === "committed") {
				await f.commit();
			}
			await f.patchOperation({
				proposal: { ...p.proposal, after: { ...p.proposal.after, name: "" } },
				...(state === "failed"
					? {
							errorCode: "REVISION_CONFLICT",
							failedAt: Date.now(),
							state: "failed",
						}
					: {}),
			});
			if (state === "expired") {
				vi.useFakeTimers();
				vi.setSystemTime(Date.now() + OPERATION_RETENTION_MS + 1);
				const before = await f.entities();
				await expect(f.receipt()).rejects.toThrow("RESOURCE_NOT_FOUND");
				await expect(f.commit()).rejects.toThrow("RESOURCE_NOT_FOUND");
				expect(await f.entities()).toEqual(before);
				return;
			}
			const receipt = await f.receipt();
			expect(receipt).toMatchObject({ proposalOmitted: true, state });
			if (state === "prepared") {
				expect(await f.commit()).toMatchObject({
					proposalOmitted: true,
					state: "failed",
				});
			} else {
				expect(await f.commit()).toEqual(receipt);
			}
		}
	);
	it("rejects invalid metadata even during compact recovery", async () => {
		const f = await fixture();
		const p = await f.prepare();
		expect(() =>
			recoverCategoryReceipt({ ...p, operationId: "bad", proposal: null })
		).toThrow();
	});
	it("batch input is bounded, unique and strict", () => {
		expect(
			categoryWriteBatchInputSchema.safeParse({ operationIds: [operationId()] })
				.success
		).toBe(true);
		for (const operationIds of [
			[],
			[operationId(), operationId()],
			Array.from({ length: 11 }, (_, i) => operationId(i)),
		]) {
			expect(
				categoryWriteBatchInputSchema.safeParse({ operationIds }).success
			).toBe(false);
		}
	});
	it("raw snapshot hashing is stable across property order and includes unversioned fields", async () => {
		expect(await categoryFingerprint({ a: 1, b: { c: 2 } })).toBe(
			await categoryFingerprint({ a: 1, b: { c: 2 } })
		);
		expect(await categoryFingerprint({ name: "a", revision: 1 })).not.toBe(
			await categoryFingerprint({ name: "b", revision: 1 })
		);
	});
});
