import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Doc } from "../_generated/dataModel";
import { ANALYTICS_NOTICE_VERSION } from "../domain/analyticsPolicy";
import schema from "../schema";
import { modules } from "../test.setup";
import { categoryFingerprint } from "./categoryWriteHelpers";
import { type McpScope, READ_SCOPE, WRITE_SCOPE } from "./config";
import { commit as commitMutation, cycleCopyRefs } from "./cycleCopies";
import {
	assertCycleCopyProposalBudget,
	cycleCopyJsonBytes,
	MAX_CYCLE_COPY_RECEIPT_BYTES,
	recoverCycleCopyReceipt,
} from "./cycleCopyBudgetHelpers";
import {
	type CycleCopyInput,
	compactCycleCopyReceipt,
	cycleCopyBatchInputSchema,
	cycleCopyBatchResultSchema,
	cycleCopyReceiptSchema,
	cycleCopyResultSchema,
	cycleCopyStatusReceiptSchema,
	prepareCycleCopySchema,
} from "./cycleCopyContracts";
import {
	MAX_CYCLE_COPY_CATEGORIES,
	MAX_CYCLE_COPY_SCAN,
	MAX_PENDING_CYCLE_COPIES,
} from "./cycleCopyHelpers";
import { OPERATION_RETENTION_MS } from "./foundation";

const RESOURCE = "https://test-mcp.convex.site/mcp";
const operationId = (index = 0) => index.toString().padStart(43, "a");
const fixture = async () => {
	for (const flag of [
		"CYCLE_READS",
		"CYCLE_WRITES",
		"EXPENSE_READS",
		"CATEGORY_READS",
		"CATEGORY_WRITES",
		"CYCLE_COPY",
	]) {
		vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, "true");
	}
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	const t = convexTest(schema, modules);
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "owner",
			createdAt: 1,
			currency: "USD",
			email: "owner@test.invalid",
		});
		const foreignUserId = await ctx.db.insert("users", {
			clerkId: "foreign",
			createdAt: 1,
			email: "foreign@test.invalid",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "fixture",
			createdAt: 1,
			name: "Fixture",
			redirectUris: ["https://client.test/callback"],
		});
		const sourceCycleId = await ctx.db.insert("expense_cycles", {
			createdAt: 1,
			endDate: "2026-04-01",
			name: " March ",
			startDate: "2026-03-01",
			userId,
		});
		const foreignCycleId = await ctx.db.insert("expense_cycles", {
			createdAt: 1,
			endDate: "2026-04-01",
			name: "Foreign",
			startDate: "2026-03-01",
			userId: foreignUserId,
		});
		const typeId = await ctx.db.insert("category_types", {
			color: "#112233",
			createdAt: 1,
			name: " Needs ",
			order: 8,
			userId,
		});
		const foreignTypeId = await ctx.db.insert("category_types", {
			createdAt: 1,
			name: "Foreign",
			userId: foreignUserId,
		});
		const categoryId = await ctx.db.insert("categories", {
			categoryTypeId: typeId,
			createdAt: 1,
			cycleId: sourceCycleId,
			icon: "🍎",
			isHidden: true,
			name: " Food ",
			order: 19,
			planCurrencySnapshot: "USD",
			plannedAmount: 10,
			userId,
		});
		const secondCategoryId = await ctx.db.insert("categories", {
			createdAt: 1,
			cycleId: sourceCycleId,
			name: "Travel",
			order: 3,
			userId,
		});
		const foreignCategoryId = await ctx.db.insert("categories", {
			createdAt: 1,
			cycleId: foreignCycleId,
			name: "Foreign",
			order: 0,
			userId: foreignUserId,
		});
		await ctx.db.insert("expenses", {
			amount: 4,
			categoryId,
			createdAt: 1,
			currencySnapshot: "USD",
			cycleId: sourceCycleId,
			date: "2026-03-05",
			userId,
		});
		return {
			categoryId,
			clientId,
			foreignCategoryId,
			foreignCycleId,
			foreignTypeId,
			foreignUserId,
			secondCategoryId,
			sourceCycleId,
			typeId,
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
	const input: CycleCopyInput = {
		endDate: "2026-05-01",
		name: "April",
		selection: { mode: "all" },
		sourceCycleId: ids.sourceCycleId,
		startDate: "2026-04-01",
	};
	const prepare = async (value: CycleCopyInput = input, index = 0) =>
		await t.mutation(cycleCopyRefs.prepare, {
			...connection.credential,
			input: value,
			operationId: operationId(index),
		});
	const preflight = async (value: CycleCopyInput = input) =>
		await t.query(cycleCopyRefs.preflight, {
			...connection.credential,
			input: value,
		});
	const commit = async (index = 0) =>
		await t.mutation(cycleCopyRefs.commit, {
			...connection.credential,
			operationId: operationId(index),
		});
	const receipt = async (index = 0) =>
		await t.query(cycleCopyRefs.receipt, {
			...connection.credential,
			operationId: operationId(index),
		});
	const entities = async () =>
		await t.run(async (ctx) => ({
			categories: await ctx.db.query("categories").collect(),
			cycles: await ctx.db.query("expense_cycles").collect(),
			expenses: await ctx.db.query("expenses").collect(),
			types: await ctx.db.query("category_types").collect(),
			users: await ctx.db.query("users").collect(),
		}));
	const records = async () =>
		await t.run(async (ctx) => ({
			audits: await ctx.db.query("mcp_audit").collect(),
			operations: await ctx.db.query("mcp_cycle_copy_operations").collect(),
		}));
	const patchOperation = async (
		values: Partial<Doc<"mcp_cycle_copy_operations">>
	) =>
		await t.run(async (ctx) => {
			const operation = await ctx.db
				.query("mcp_cycle_copy_operations")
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
		commit,
		connect,
		entities,
		input,
		patchOperation,
		preflight,
		prepare,
		receipt,
		records,
	};
};
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	vi.useRealTimers();
});

describe("cycle-copy explicit configuration contract", () => {
	it("requires strict explicit selection, real dates, safe order and unique IDs/overrides", async () => {
		const f = await fixture();
		for (const patch of [
			{ selection: undefined },
			{ selection: { categoryIds: [f.categoryId], mode: "all" } },
			{ selection: { categoryIds: [f.categoryId], mode: "none" } },
			{ selection: { categoryIds: [], mode: "subset" } },
			{
				selection: {
					categoryIds: [f.categoryId, f.categoryId],
					mode: "subset",
				},
			},
			{ selection: { hiddenFallback: true, mode: "all" } },
			{ startDate: "2026-02-30" },
			{ startDate: "2026-04-31" },
			{ endDate: "2026-04-01" },
			{ overrides: [{ order: 0.1, sourceCategoryId: f.categoryId }] },
			{ overrides: [{ currency: "USD", sourceCategoryId: f.categoryId }] },
			{
				overrides: [
					{ sourceCategoryId: f.categoryId },
					{ sourceCategoryId: f.categoryId },
				],
			},
		]) {
			expect(
				prepareCycleCopySchema.safeParse({ ...f.input, ...patch }).success
			).toBe(false);
		}
		expect(prepareCycleCopySchema.parse(f.input).copyPlans).toBe(false);
		expect(
			prepareCycleCopySchema.safeParse({
				...f.input,
				selection: { categoryIds: [], mode: "none" },
			}).success
		).toBe(true);
		expect(
			cycleCopyBatchInputSchema.safeParse({ operationIds: [] }).success
		).toBe(false);
		expect(
			cycleCopyBatchInputSchema.safeParse({
				operationIds: [operationId(), operationId()],
			}).success
		).toBe(false);
		expect(
			cycleCopyBatchInputSchema.safeParse({
				operationIds: Array.from({ length: 11 }, (_, i) => operationId(i)),
			}).success
		).toBe(false);
	});
	it("copies all, preserving stored spelling/type/style/hidden/order, without copying plans by default or any expenses/types/defaults", async () => {
		const f = await fixture();
		const before = await f.entities();
		const preview = await f.preflight();
		expect(preview.proposal.categories).toHaveLength(2);
		expect(await f.entities()).toEqual(before);
		const prepared = await f.prepare();
		expect(prepared.expiresAt - prepared.createdAt).toBe(
			OPERATION_RETENTION_MS
		);
		const receipt = await f.commit();
		const full = cycleCopyReceiptSchema.parse(receipt);
		expect(full.state).toBe("committed");
		expect(full.result?.copiedCount).toBe(2);
		const after = await f.entities();
		expect(after.expenses).toEqual(before.expenses);
		expect(after.types).toEqual(before.types);
		expect(after.users).toEqual(before.users);
		expect(
			after.categories.filter((category) =>
				before.categories.some((old) => old._id === category._id)
			)
		).toEqual(before.categories);
		expect(
			after.categories.find(
				(category) =>
					category.cycleId === full.result?.cycleId &&
					category.name === " Food "
			)
		).toMatchObject({
			categoryTypeId: f.typeId,
			createdSource: "mcp",
			icon: "🍎",
			isHidden: true,
			lastModifiedSource: "mcp",
			order: 19,
			revision: 1,
		});
		expect(
			after.categories
				.filter((category) => category.cycleId === full.result?.cycleId)
				.every((category) => category.plannedAmount === undefined)
		).toBe(true);
		expect(
			after.cycles.find((cycle) => cycle._id === full.result?.cycleId)
		).toMatchObject({ createdSource: "mcp", name: "April", revision: 1 });
		expect(Object.keys((await f.records()).audits[0] ?? {}).sort()).toEqual(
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
	});
	it.each([undefined, []])(
		"copy-none is explicit, copies no configuration and does not scan even an oversized/corrupt category set (%j)",
		async (categoryIds) => {
			const f = await fixture();
			await f.t.run(async (ctx) => {
				for (let i = 0; i < 101; i += 1) {
					// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
					await ctx.db.insert("categories", {
						createdAt: 1,
						cycleId: f.sourceCycleId,
						name: "",
						order: i,
						userId: f.foreignUserId,
					});
				}
			});
			await f.prepare({ ...f.input, selection: { categoryIds, mode: "none" } });
			expect(
				cycleCopyReceiptSchema.parse(await f.commit()).result?.copiedCount
			).toBe(0);
		}
	);
	it("copies only an owned source subset, applies explicit overrides, and never guesses hidden fallback", async () => {
		const f = await fixture();
		await f.prepare({
			...f.input,
			overrides: [
				{
					currency: "USD",
					icon: null,
					isHidden: false,
					name: "Meals",
					order: 0,
					plannedAmount: 0,
					sourceCategoryId: f.categoryId,
					typeId: null,
				},
			],
			selection: { categoryIds: [f.categoryId], mode: "subset" },
		});
		const { result } = cycleCopyReceiptSchema.parse(await f.commit());
		const created = (await f.entities()).categories.filter(
			(category) => category.cycleId === result?.cycleId
		);
		expect(created).toHaveLength(1);
		expect(created[0]).toMatchObject({
			isHidden: false,
			name: "Meals",
			order: 0,
			planCurrencySnapshot: "USD",
			plannedAmount: 0,
		});
		expect(created[0]?.categoryTypeId).toBeUndefined();
		expect(created[0]?.icon).toBeUndefined();
	});
	it("rejects overrides outside selection, foreign source/category/type and wrong source parent", async () => {
		const f = await fixture();
		for (const input of [
			{ ...f.input, sourceCycleId: f.foreignCycleId },
			{
				...f.input,
				selection: {
					categoryIds: [f.foreignCategoryId],
					mode: "subset" as const,
				},
			},
			{
				...f.input,
				overrides: [
					{ sourceCategoryId: f.categoryId, typeId: f.foreignTypeId },
				],
			},
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
			await expect(f.preflight(input)).rejects.toThrow("RESOURCE_NOT_FOUND");
		}
		await expect(
			f.prepare({
				...f.input,
				overrides: [{ name: "Not selected", sourceCategoryId: f.categoryId }],
				selection: { categoryIds: [f.secondCategoryId], mode: "subset" },
			})
		).rejects.toThrow("INVALID_INPUT");
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.secondCategoryId, { cycleId: f.foreignCycleId });
		});
		await expect(
			f.preflight({
				...f.input,
				selection: { categoryIds: [f.secondCategoryId], mode: "subset" },
			})
		).rejects.toThrow("CATEGORY_CYCLE_MISMATCH");
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.categoryId, { categoryTypeId: f.foreignTypeId });
		});
		await expect(
			f.preflight({
				...f.input,
				overrides: [{ sourceCategoryId: f.categoryId, typeId: null }],
			})
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		expect((await f.records()).operations).toHaveLength(0);
	});
});

describe("cycle-copy monetary identity", () => {
	it("copies verified plans with disclosed destination unit/default source, and null clears while zero remains a plan", async () => {
		const f = await fixture();
		const preview = await f.preflight({ ...f.input, copyPlans: true });
		expect(preview.proposal).toMatchObject({
			currency: "USD",
			currencySource: "user_default",
		});
		expect(preview.proposal.categories[0]).toMatchObject({
			planCurrencySnapshot: "USD",
			plannedAmount: 10,
		});
		await f.prepare({
			...f.input,
			copyPlans: true,
			currency: "USD",
			overrides: [
				{ plannedAmount: null, sourceCategoryId: f.categoryId },
				{ plannedAmount: 0, sourceCategoryId: f.secondCategoryId },
			],
		});
		const full = cycleCopyReceiptSchema.parse(await f.commit());
		expect(full.proposal.currencySource).toBe("explicit");
		const categories = (await f.entities()).categories.filter(
			(category) => category.cycleId === full.result?.cycleId
		);
		expect(
			categories.find((category) => category.name === " Food ")?.plannedAmount
		).toBeUndefined();
		expect(
			categories.find((category) => category.name === "Travel")
		).toMatchObject({ planCurrencySnapshot: "USD", plannedAmount: 0 });
	});
	it.each([undefined, "XXX", "EUR", "USD"])(
		"copies a fractional stored plan in JPY regardless of its saved currency %s",
		async (planCurrencySnapshot) => {
			const f = await fixture();
			await f.t.run(async ({ db }) => {
				await db.patch(f.userId, { currency: "JPY" });
				await db.patch(f.categoryId, {
					planCurrencySnapshot,
					plannedAmount: 12.345,
				});
			});
			const p = await f.prepare({ ...f.input, copyPlans: true });
			expect(p.proposal).toMatchObject({
				categories: [
					{ planCurrencySnapshot: "JPY", plannedAmount: 12.345 },
					expect.anything(),
				],
				currency: "JPY",
			});
			expect((await f.commit()).state).toBe("committed");
		}
	);
	it("ignores unknown unselected money; explicit new amounts can replace unknown source plans only with copyPlans false", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.categoryId, { planCurrencySnapshot: undefined });
		});
		await f.preflight({
			...f.input,
			copyPlans: true,
			selection: { categoryIds: [f.secondCategoryId], mode: "subset" },
		});
		await f.prepare({
			...f.input,
			copyPlans: false,
			overrides: [{ plannedAmount: 10, sourceCategoryId: f.categoryId }],
		});
		expect(
			cycleCopyReceiptSchema.parse(await f.commit()).proposal.categories[0]
		).toMatchObject({ planCurrencySnapshot: "USD", plannedAmount: 10 });
	});
	it("defaults to USD, validates explicit currencies and enforces precision for new overrides", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.userId, { currency: undefined });
		});
		expect(
			(await f.preflight({ ...f.input, copyPlans: true })).proposal.currency
		).toBe("USD");
		await f.preflight({ ...f.input, copyPlans: true, currency: "USD" });
		await f.preflight({ ...f.input, currency: "USD" });
		await expect(
			f.preflight({
				...f.input,
				currency: "USD",
				overrides: [
					{ currency: "EUR", plannedAmount: 1, sourceCategoryId: f.categoryId },
				],
			})
		).rejects.toThrow("MONEY_CURRENCY_MISMATCH");
		await f.t.run(({ db }) => db.patch(f.userId, { currency: "JPY" }));
		await expect(
			f.preflight({
				...f.input,
				currency: "JPY",
				overrides: [{ plannedAmount: 1.5, sourceCategoryId: f.categoryId }],
			})
		).rejects.toThrow("MONEY_PRECISION_INVALID");
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.secondCategoryId, {
				planCurrencySnapshot: "EUR",
				plannedAmount: 0,
			});
		});
		const preview = await f.preflight({
			...f.input,
			copyPlans: true,
			currency: "JPY",
		});
		expect(preview.proposal.categories).toContainEqual(
			expect.objectContaining({
				planCurrencySnapshot: "JPY",
				plannedAmount: 0,
				sourceCategoryId: f.secondCategoryId,
			})
		);
	});
});

describe("cycle-copy reviewed snapshot and durable atomic recovery", () => {
	it.each([
		"category",
		"add",
		"remove",
		"source_name",
		"source_dates",
		"profile",
		"type",
		"owner",
	])(
		"rejects stale raw web dependency without revision increments: %s",
		async (change) => {
			const f = await fixture();
			await f.prepare();
			await f.t.run(async (ctx) => {
				if (change === "category") {
					await ctx.db.patch(f.categoryId, { icon: "🥕" });
				}
				if (change === "add") {
					await ctx.db.insert("categories", {
						createdAt: 1,
						cycleId: f.sourceCycleId,
						name: "New",
						order: 99,
						userId: f.userId,
					});
				}
				if (change === "remove") {
					await ctx.db.delete(f.secondCategoryId);
				}
				if (change === "source_name") {
					await ctx.db.patch(f.sourceCycleId, { name: "Changed" });
				}
				if (change === "source_dates") {
					await ctx.db.patch(f.sourceCycleId, { startDate: "2026-03-02" });
				}
				if (change === "profile") {
					await ctx.db.patch(f.userId, { currency: "EUR" });
				}
				if (change === "type") {
					await ctx.db.patch(f.typeId, { color: "#445566" });
				}
				if (change === "owner") {
					await ctx.db.patch(f.categoryId, { userId: f.foreignUserId });
				}
			});
			const before = await f.entities();
			const failed = await f.commit();
			expect(failed.state).toBe("failed");
			const errors = {
				owner: "RESOURCE_NOT_FOUND",
				profile: "PREFERRED_CURRENCY_CHANGED",
			} as const;
			expect(failed.errorCode).toBe(
				change === "owner" || change === "profile"
					? errors[change]
					: "REVISION_CONFLICT"
			);
			expect(await f.entities()).toEqual(before);
			expect(await f.commit()).toEqual(failed);
			expect(await f.receipt()).toEqual(failed);
		}
	);
	it("copy-none still binds the full source cycle snapshot", async () => {
		const f = await fixture();
		await f.prepare({ ...f.input, selection: { mode: "none" } });
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.sourceCycleId, { name: "New spelling" });
		});
		expect(await f.commit()).toMatchObject({
			errorCode: "REVISION_CONFLICT",
			state: "failed",
		});
	});
	it.each(["selected_edit", "selected_delete", "type_owner"])(
		"subset revalidates selected configuration: %s",
		async (change) => {
			const f = await fixture();
			await f.prepare({
				...f.input,
				selection: { categoryIds: [f.categoryId], mode: "subset" },
			});
			await f.t.run(async (ctx) => {
				if (change === "selected_edit") {
					await ctx.db.patch(f.categoryId, { order: 2 });
				}
				if (change === "selected_delete") {
					await ctx.db.delete(f.categoryId);
				}
				if (change === "type_owner") {
					await ctx.db.patch(f.typeId, { userId: f.foreignUserId });
				}
			});
			expect((await f.commit()).state).toBe("failed");
			expect((await f.entities()).cycles).toHaveLength(2);
		}
	);
	it("revalidates profile monetary defaults and newly overlapping cycles at prepare/commit", async () => {
		const f = await fixture();
		await f.preflight({ ...f.input, copyPlans: true });
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.userId, { currency: "EUR" });
		});
		expect(
			(await f.prepare({ ...f.input, copyPlans: true })).proposal.currency
		).toBe("EUR");
		await f.t.run(async (ctx) => {
			await ctx.db.insert("expense_cycles", {
				createdAt: 1,
				endDate: "2026-05-15",
				name: "Concurrent",
				startDate: "2026-04-15",
				userId: f.userId,
			});
		});
		expect(await f.commit()).toMatchObject({
			errorCode: "CYCLE_OVERLAP",
			state: "failed",
		});
	});
	it("replays immutable original IDs/mappings without fresh entity lookup; distinct IDs remain distinct intentions subject to overlap", async () => {
		const f = await fixture();
		await f.prepare();
		await f.prepare(f.input, 1);
		const full = cycleCopyReceiptSchema.parse(await f.commit());
		expect(await f.commit()).toEqual(full);
		expect(await f.commit(1)).toMatchObject({
			errorCode: "CYCLE_OVERLAP",
			state: "failed",
		});
		await f.t.run(async (ctx) => {
			await ctx.db.delete(f.sourceCycleId);
			const id = ctx.db.normalizeId(
				"expense_cycles",
				full.result?.cycleId ?? ""
			);
			if (id) {
				await ctx.db.delete(id);
			}
			for (const mapping of full.result?.categoryMappings ?? []) {
				const categoryId = ctx.db.normalizeId("categories", mapping.categoryId);
				if (categoryId) {
					// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
					await ctx.db.delete(categoryId);
				}
			}
		});
		expect(await f.commit()).toEqual(full);
		expect(await f.receipt()).toEqual(full);
		await expect(f.prepare()).rejects.toThrow();
	});
	it("revalidates feature gates and scopes at every boundary, including read-only status and reconnect/refresh", async () => {
		const f = await fixture();
		await f.prepare();
		const readOnly = await f.connect(false);
		const args = { ...readOnly.credential, operationId: operationId() };
		await expect(f.t.mutation(cycleCopyRefs.commit, args)).rejects.toThrow(
			"WRITE_PERMISSION_REQUIRED"
		);
		expect((await f.t.query(cycleCopyRefs.receipt, args)).state).toBe(
			"prepared"
		);
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.connectionId, { revokedAt: Date.now() });
		});
		await expect(f.commit()).rejects.toThrow();
		const refreshed = await f.connect();
		const committed = await f.t.mutation(cycleCopyRefs.commit, {
			...refreshed.credential,
			operationId: operationId(),
		});
		expect(committed.state).toBe("committed");
		expect(await f.t.query(cycleCopyRefs.receipt, args)).toEqual(committed);
		const foreign = await f.connect(false, f.foreignUserId);
		await expect(
			f.t.query(cycleCopyRefs.receipt, {
				...foreign.credential,
				operationId: operationId(),
			})
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		for (const flag of ["CYCLE_COPY", "CYCLE_WRITES", "CATEGORY_WRITES"]) {
			vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, "TRUE");
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(f.t.query(cycleCopyRefs.receipt, args)).rejects.toThrow(
				"FEATURE_NOT_ENABLED"
			);
			await expect(
				f.t.mutation(cycleCopyRefs.commit, {
					...refreshed.credential,
					operationId: operationId(),
				})
			).rejects.toThrow("FEATURE_NOT_ENABLED");
			await expect(f.preflight()).rejects.toThrow("FEATURE_NOT_ENABLED");
			await expect(f.prepare(f.input, 5)).rejects.toThrow(
				"FEATURE_NOT_ENABLED"
			);
			vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, "true");
		}
	});
	it("expires after thirty days without effects and detects tampered prepared records", async () => {
		const f = await fixture();
		await f.prepare();
		await f.prepare(f.input, 1);
		vi.useFakeTimers();
		vi.advanceTimersByTime(OPERATION_RETENTION_MS + 1);
		await expect(f.receipt()).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(f.commit()).rejects.toThrow("RESOURCE_NOT_FOUND");
		vi.useRealTimers();
		// A new test database avoids rewinding Convex’s monotonic transaction clock.
		const tampered = await fixture();
		await tampered.prepare();
		await tampered.patchOperation({
			input: { ...tampered.input, name: "Tampered" },
		});
		expect(await tampered.commit()).toMatchObject({
			errorCode: "REVISION_CONFLICT",
			state: "failed",
		});
		expect((await tampered.entities()).cycles).toHaveLength(2);
	});
	it("rolls back a cycle and first category when the second category insertion throws", async () => {
		const f = await fixture();
		await f.prepare();
		const before = await f.entities();
		const records = await f.records();
		await expect(
			f.t.run(async (ctx) => {
				const insert = ctx.db.insert.bind(ctx.db);
				const spy = vi
					.spyOn(ctx.db, "insert")
					.mockImplementationOnce(insert)
					.mockImplementationOnce(insert)
					.mockRejectedValueOnce(new Error("second category insert failure"));
				try {
					if (
						!("_handler" in commitMutation) ||
						typeof commitMutation._handler !== "function"
					) {
						throw new Error("Convex test handler is unavailable");
					}
					return await commitMutation._handler(ctx, {
						...f.credential,
						operationId: operationId(),
					});
				} finally {
					spy.mockRestore();
				}
			})
		).rejects.toThrow("second category insert failure");
		expect(await f.entities()).toEqual(before);
		expect(await f.records()).toEqual(records);
		expect((await f.commit()).state).toBe("committed");
	});
	it("rolls back cycle, every new category, operation and audit on a post-insert result failure", async () => {
		const f = await fixture();
		await f.prepare();
		const before = await f.entities();
		const records = await f.records();
		vi.spyOn(cycleCopyResultSchema, "parse").mockImplementationOnce(() => {
			throw new Error("injected result failure");
		});
		await expect(f.commit()).rejects.toThrow("injected result failure");
		expect(await f.entities()).toEqual(before);
		expect(await f.records()).toEqual(records);
		expect((await f.commit()).state).toBe("committed");
	});
	it("rolls back post-write receipt/audit state and preparation receipt failures", async () => {
		const f = await fixture();
		vi.spyOn(cycleCopyReceiptSchema, "parse").mockImplementationOnce(() => {
			throw new Error("prepare receipt failure");
		});
		await expect(f.prepare()).rejects.toThrow("prepare receipt failure");
		expect(await f.records()).toEqual({ audits: [], operations: [] });
		await f.prepare();
		const before = await f.entities();
		const records = await f.records();
		vi.spyOn(cycleCopyReceiptSchema, "safeParse").mockImplementationOnce(() => {
			throw new Error("terminal receipt failure");
		});
		await expect(f.commit()).rejects.toThrow("terminal receipt failure");
		expect(await f.entities()).toEqual(before);
		expect(await f.records()).toEqual(records);
	});
});

describe("cycle-copy bounds and compact recovery", () => {
	it("bounds all-source scans at 100, never truncates; subset/none remain usable on oversized sources", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			for (let i = 2; i < MAX_CYCLE_COPY_CATEGORIES + 1; i += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("categories", {
					createdAt: 1,
					cycleId: f.sourceCycleId,
					name: `C${i}`,
					order: i,
					userId: f.userId,
				});
			}
		});
		await expect(f.preflight()).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await expect(f.prepare()).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await f.preflight({
			...f.input,
			selection: { categoryIds: [f.categoryId], mode: "subset" },
		});
		await f.prepare({ ...f.input, selection: { mode: "none" } });
		expect((await f.commit()).state).toBe("committed");
	});
	it("rechecks the full source cap inside commit and durably fails without creating a destination", async () => {
		const f = await fixture();
		await f.prepare();
		await f.t.run(async (ctx) => {
			for (let i = 2; i <= MAX_CYCLE_COPY_CATEGORIES; i += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("categories", {
					createdAt: 1,
					cycleId: f.sourceCycleId,
					name: "Added",
					order: i,
					userId: f.userId,
				});
			}
		});
		const before = await f.entities();
		expect(await f.commit()).toMatchObject({
			errorCode: "RESOURCE_LIMIT_EXCEEDED",
			state: "failed",
		});
		expect(await f.entities()).toEqual(before);
	});
	it("enforces separate per-user 20-pending capacity in preflight and prepare before new receipts", async () => {
		const f = await fixture();
		for (let i = 0; i < MAX_PENDING_CYCLE_COPIES; i += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
			await f.prepare(f.input, i);
		}
		await expect(f.preflight()).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await expect(f.prepare(f.input, 21)).rejects.toThrow(
			"RESOURCE_LIMIT_EXCEEDED"
		);
		expect((await f.records()).operations).toHaveLength(20);
		expect((await f.commit()).state).toBe("committed");
	});
	it("uses the owned indexed 10k predecessor bound, rejects overlap, and permits adjacent dates", async () => {
		const f = await fixture();
		await expect(
			f.preflight({ ...f.input, startDate: "2026-03-31" })
		).rejects.toThrow("CYCLE_OVERLAP");
		await f.preflight();
		await f.t.run(async (ctx) => {
			for (let i = 0; i < MAX_CYCLE_COPY_SCAN; i += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("expense_cycles", {
					createdAt: 1,
					endDate: "2000-01-02",
					name: "Old",
					startDate: "2000-01-01",
					userId: f.userId,
				});
			}
		});
		await expect(f.preflight()).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
	});
	it("rejects an oversized worst-case terminal proposal before operation creation", async () => {
		const f = await fixture();
		const preview = await f.preflight();
		const large = {
			...preview.proposal,
			categories: Array.from({ length: 100 }, (_, i) => ({
				...preview.proposal.categories[0],
				name: "🍎".repeat(100),
				sourceCategoryId: `${i}${"s".repeat(199)}`.slice(0, 200),
			})),
		};
		expect(() => assertCycleCopyProposalBudget(large, Date.now())).toThrow(
			"RESOURCE_LIMIT_EXCEEDED"
		);
		await f.t.run(async (ctx) => {
			for (let i = 2; i < 100; i += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("categories", {
					createdAt: 1,
					cycleId: f.sourceCycleId,
					icon: "🍎".repeat(40),
					name: "🍎".repeat(100),
					order: i,
					userId: f.userId,
				});
			}
		});
		await expect(f.preflight()).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await expect(f.prepare()).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		expect((await f.records()).operations).toHaveLength(0);
	});
	it("rejects a newly oversized proposal at commit before any entity effects", async () => {
		const f = await fixture();
		await f.prepare();
		await f.t.run(async (ctx) => {
			for (let i = 2; i < MAX_CYCLE_COPY_CATEGORIES; i += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("categories", {
					createdAt: 1,
					cycleId: f.sourceCycleId,
					icon: "🍎".repeat(40),
					name: "🍎".repeat(100),
					order: i,
					userId: f.userId,
				});
			}
		});
		const before = await f.entities();
		expect(await f.commit()).toMatchObject({
			errorCode: "RESOURCE_LIMIT_EXCEEDED",
			state: "failed",
		});
		expect(await f.entities()).toEqual(before);
	});
	it("preserves read-compatible 200-character names and zero source plans, while applying a separately owned type override", async () => {
		const f = await fixture();
		const typeId = await f.t.run(async (ctx) => {
			await ctx.db.patch(f.categoryId, {
				name: ` ${"n".repeat(198)} `,
				plannedAmount: 0,
			});
			await ctx.db.patch(f.sourceCycleId, { name: ` ${"c".repeat(198)} ` });
			return await ctx.db.insert("category_types", {
				createdAt: 1,
				name: ` ${"t".repeat(198)} `,
				userId: f.userId,
			});
		});
		await f.prepare({
			...f.input,
			copyPlans: true,
			overrides: [{ sourceCategoryId: f.categoryId, typeId }],
		});
		const full = cycleCopyReceiptSchema.parse(await f.commit());
		expect(full.proposal.sourceCycle.name).toHaveLength(200);
		expect(full.proposal.categories[0]).toMatchObject({
			name: ` ${"n".repeat(198)} `,
			planCurrencySnapshot: "USD",
			plannedAmount: 0,
			type: { id: typeId, name: ` ${"t".repeat(198)} ` },
		});
	});
	it.each(["cycle", "category", "type"])(
		"fails closed for unreadable or unsafe stored dependency: %s",
		async (kind) => {
			const f = await fixture();
			await f.t.run(async (ctx) => {
				if (kind === "cycle") {
					await ctx.db.patch(f.sourceCycleId, { startDate: "2026-02-30" });
				}
				if (kind === "category") {
					await ctx.db.patch(f.categoryId, { revision: 1.5 });
				}
				if (kind === "type") {
					await ctx.db.patch(f.typeId, { name: " " });
				}
			});
			await expect(f.prepare()).rejects.toThrow("DATA_INTEGRITY_ERROR");
			expect((await f.records()).operations).toHaveLength(0);
		}
	);
	it("always compacts batch results by omitting proposal AND mappings, preserves cycle/count and recovers legacy-invalid proposal metadata", async () => {
		const f = await fixture();
		await f.prepare();
		const full = cycleCopyReceiptSchema.parse(await f.commit());
		const expanded = {
			...full,
			result: {
				...full.result,
				categoryMappings: Array.from({ length: 100 }, () => ({
					categoryId: "d".repeat(64),
					sourceCategoryId: "s".repeat(200),
				})),
				copiedCount: 100,
			},
		};
		const compact = compactCycleCopyReceipt(expanded);
		expect(compact).toMatchObject({
			detailsOmitted: true,
			result: { copiedCount: 100, cycleId: full.result?.cycleId },
			state: "committed",
		});
		expect("proposal" in compact).toBe(false);
		expect(compact.result && "categoryMappings" in compact.result).toBe(false);
		const batch = cycleCopyBatchResultSchema.parse({
			results: Array.from({ length: 10 }, (_, i) => ({
				...compact,
				operationId: operationId(i),
			})),
		});
		expect(cycleCopyJsonBytes(batch)).toBeLessThan(
			MAX_CYCLE_COPY_RECEIPT_BYTES
		);
		expect(cycleCopyStatusReceiptSchema.safeParse(compact).success).toBe(true);
		expect(recoverCycleCopyReceipt(full)).toEqual(full);
		expect(
			recoverCycleCopyReceipt({ ...expanded, proposal: { legacy: true } })
		).toEqual(compact);
		await f.patchOperation({
			proposal: {
				...full.proposal,
				sourceCycle: { ...full.proposal.sourceCycle, name: "x".repeat(201) },
			},
		});
		expect(await f.receipt()).toEqual(compactCycleCopyReceipt(full));
		expect(await f.commit()).toEqual(compactCycleCopyReceipt(full));
	});
	it("fingerprints full raw source/config values rather than revision alone or key ordering", async () => {
		expect(await categoryFingerprint({ icon: "A", revision: 1 })).not.toBe(
			await categoryFingerprint({ icon: "B", revision: 1 })
		);
		expect(await categoryFingerprint({ icon: "A", revision: 1 })).toBe(
			await categoryFingerprint({ icon: "A", revision: 1 })
		);
	});
});

it("reports a copied MCP cycle as another cycle", async () => {
	vi.useFakeTimers();
	const f = await fixture();
	vi.stubEnv("POSTHOG_ENABLED", "true");
	vi.stubEnv("POSTHOG_PROJECT_TOKEN", "fake-token");
	await f.t.run(async (ctx) => {
		await ctx.db.insert("analytics_consent", {
			decision: "granted",
			generation: 1,
			noticeVersion: ANALYTICS_NOTICE_VERSION,
			updatedAt: Date.now(),
			userId: f.userId,
		});
	});
	await f.prepare();
	await f.commit();
	await f.commit();
	const outcomes = await f.t.run(async (ctx) =>
		(await ctx.db.system.query("_scheduled_functions").collect()).map(
			(job) => job.args[0]
		)
	);
	expect(outcomes).toMatchObject([
		{ event: "cycle_created", flags: { is_repeat: true }, source: "mcp" },
	]);
	expect(outcomes).toHaveLength(1);
});
