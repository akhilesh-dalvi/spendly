import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../_generated/dataModel";
import { ANALYTICS_NOTICE_VERSION } from "../domain/analyticsPolicy";
import schema from "../schema";
import { modules } from "../test.setup";
import {
	cycleWritesEnabled,
	type McpScope,
	READ_SCOPE,
	WRITE_SCOPE,
} from "./config";
import {
	type CycleWriteCommand,
	cycleWriteBatchSchema,
	cycleWriteCommandSchema,
	cycleWriteReceiptSchema,
	prepareCycleCreateSchema,
	prepareCycleDatesSchema,
	prepareCycleRenameSchema,
} from "./cycleWriteContracts";
import {
	cycleWriteRefs,
	MAX_CYCLE_CATEGORY_SCAN,
	MAX_CYCLE_WRITE_SCAN,
	MAX_PENDING_CYCLE_OPERATIONS,
} from "./cycleWrites";
import { OPERATION_RETENTION_MS } from "./foundation";
import { cleanupExpiredRef } from "./maintenance";

const RESOURCE = "https://test-mcp.convex.site/mcp";
const createCommand = {
	endDate: "2026-04-01",
	name: "March",
	operation: "create",
	startDate: "2026-03-01",
} as const;
const operationId = (index = 0) => index.toString().padStart(43, "a");
const fixture = async (write = true) => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	vi.stubEnv("SPENDLY_MCP_CYCLE_READS_ENABLED", "true");
	vi.stubEnv("SPENDLY_MCP_CYCLE_WRITES_ENABLED", "true");
	const t = convexTest(schema, modules);
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "owner",
			createdAt: Date.now(),
			email: "owner@example.test",
		});
		const foreignUserId = await ctx.db.insert("users", {
			clerkId: "other",
			createdAt: Date.now(),
			email: "other@example.test",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "test-client",
			createdAt: Date.now(),
			name: "Fixture",
			redirectUris: ["https://client.test/callback"],
		});
		return { clientId, foreignUserId, userId };
	});
	let serial = 0;
	const connect = async (userId = ids.userId, writable = true) => {
		serial += 1;
		const tokenHash = serial.toString().padStart(64, "a");
		const connection = await t.run(async (ctx) => {
			const scopes: McpScope[] = writable
				? [READ_SCOPE, WRITE_SCOPE]
				: [READ_SCOPE];
			const connectionId = await ctx.db.insert("mcp_connections", {
				clientId: ids.clientId,
				createdAt: Date.now(),
				expiresAt: Date.now() + OPERATION_RETENTION_MS * 2,
				rateCount: 0,
				rateWindowStart: Date.now(),
				resource: RESOURCE,
				scopes,
				userId,
			});
			const tokenId = await ctx.db.insert("mcp_oauth_tokens", {
				connectionId,
				expiresAt: Date.now() + OPERATION_RETENTION_MS * 2,
				kind: "access",
				scopes,
				tokenHash,
			});
			return { connectionId, tokenId };
		});
		return { ...connection, credential: { resource: RESOURCE, tokenHash } };
	};
	const connection = await connect(ids.userId, write);
	const addCycle = async (
		values: Partial<Omit<Doc<"expense_cycles">, "_id" | "_creationTime">> = {}
	) =>
		await t.run(
			async (ctx) =>
				await ctx.db.insert("expense_cycles", {
					createdAt: Date.now(),
					endDate: "2026-04-01",
					name: "March",
					startDate: "2026-03-01",
					userId: ids.userId,
					...values,
				})
		);
	const prepare = async (
		command: CycleWriteCommand = createCommand,
		index = 0
	) =>
		await t.mutation(cycleWriteRefs.prepare, {
			...connection.credential,
			command,
			operationId: operationId(index),
		});
	const commit = async (index = 0) =>
		await t.mutation(cycleWriteRefs.commit, {
			...connection.credential,
			operationId: operationId(index),
		});
	const receipt = async (index = 0) =>
		await t.query(cycleWriteRefs.receipt, {
			...connection.credential,
			operationId: operationId(index),
		});
	const snapshot = async () =>
		await t.run(async (ctx) => ({
			accounts: await ctx.db.query("accounts").collect(),
			categories: await ctx.db.query("categories").collect(),
			cycles: await ctx.db.query("expense_cycles").collect(),
			expenses: await ctx.db.query("expenses").collect(),
			ledger: await ctx.db.query("account_transactions").collect(),
		}));
	return {
		t,
		...ids,
		...connection,
		addCycle,
		commit,
		connect,
		prepare,
		receipt,
		snapshot,
	};
};
type Fixture = Awaited<ReturnType<typeof fixture>>;
const rename = (
	cycleId: string,
	name = "Renamed",
	expectedRevision = 1
): CycleWriteCommand => ({
	cycleId,
	expectedRevision,
	name,
	operation: "rename",
});
const dates = (cycleId: string, expectedRevision = 1): CycleWriteCommand => ({
	cycleId,
	endDate: "2026-04-02",
	expectedRevision,
	operation: "change_dates",
	startDate: "2026-03-02",
});
const addCategory = async (
	f: Fixture,
	cycleId: Id<"expense_cycles">,
	foreign = false
) =>
	await f.t.run(
		async (ctx) =>
			await ctx.db.insert("categories", {
				createdAt: Date.now(),
				cycleId,
				icon: "star",
				isHidden: true,
				name: "Hidden",
				order: 3,
				plannedAmount: 42,
				userId: foreign ? f.foreignUserId : f.userId,
			})
	);
const addExpense = async (
	f: Fixture,
	values: {
		cycleId?: Id<"expense_cycles">;
		categoryId?: Id<"categories">;
		userId?: Id<"users">;
	}
) =>
	await f.t.run(
		async (ctx) =>
			await ctx.db.insert("expenses", {
				amount: 17,
				createdAt: Date.now(),
				date: "2026-03-05",
				userId: f.userId,
				...values,
			})
	);

afterEach(() => {
	vi.unstubAllEnvs();
	vi.useRealTimers();
});

describe("cycle write strict contracts", () => {
	it("normalizes nonblank names and accepts leap days with explicit exclusive ends", () => {
		expect(
			prepareCycleCreateSchema.parse({
				endDate: "2024-03-01",
				name: " March ",
				startDate: "2024-02-29",
			})
		).toEqual({
			endDate: "2024-03-01",
			name: "March",
			startDate: "2024-02-29",
		});
		expect(
			prepareCycleRenameSchema.parse({
				cycleId: "id",
				expectedRevision: 1,
				name: " New ",
			}).name
		).toBe("New");
		expect(
			prepareCycleDatesSchema.safeParse({
				cycleId: "id",
				endDate: "2024-03-01",
				expectedRevision: 1,
				startDate: "2024-02-29",
			}).success
		).toBe(true);
	});
	it.each([
		{ name: " " },
		{ name: "a".repeat(201) },
		{ startDate: "2026-02-29" },
		{ endDate: "2026-04-31" },
		{ startDate: "today" },
		{ endDate: "2026-03-01" },
		{ endDate: "2026-02-01" },
		{ startDate: "2026-3-01" },
		{ userId: "other" },
		{ confirmed: true },
		{ copyFromCycleId: "id" },
		{ copyCategoryIds: [] },
		{ categoryPlannedOverrides: [] },
		{ includePlannedAmounts: true },
		{ function: "expenses:create" },
		{ categoryId: "id" },
		{ operationId: operationId() },
	])("rejects invalid dates, names and unowned tool fields: %j", (override) => {
		const { operation: _operation, ...input } = createCommand;
		expect(
			prepareCycleCreateSchema.safeParse({ ...input, ...override }).success
		).toBe(false);
	});
	it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
		"rejects unsafe expectedRevision %s",
		(expectedRevision) => {
			expect(
				cycleWriteCommandSchema.safeParse(rename("id", "New", expectedRevision))
					.success
			).toBe(false);
			expect(
				cycleWriteCommandSchema.safeParse(dates("id", expectedRevision)).success
			).toBe(false);
		}
	);
	it("rejects cross-operation fields and general commands", () => {
		expect(
			cycleWriteCommandSchema.safeParse({
				...rename("id"),
				startDate: "2026-01-01",
			}).success
		).toBe(false);
		expect(
			cycleWriteCommandSchema.safeParse({ ...dates("id"), name: "New" }).success
		).toBe(false);
		expect(
			cycleWriteCommandSchema.safeParse({
				...createCommand,
				expectedRevision: 1,
			}).success
		).toBe(false);
		expect(
			cycleWriteCommandSchema.safeParse({ cycleId: "id", operation: "delete" })
				.success
		).toBe(false);
		expect(
			prepareCycleRenameSchema.safeParse({
				cycleId: "",
				expectedRevision: 1,
				name: "New",
			}).success
		).toBe(false);
	});
});

describe("cycle write permission and rollout guards", () => {
	it("requires both exact-true flags, defaulting off", () => {
		expect(cycleWritesEnabled({})).toBe(false);
		for (const value of [undefined, "false", "TRUE", "1"]) {
			expect(
				cycleWritesEnabled({
					SPENDLY_MCP_CYCLE_READS_ENABLED: "true",
					SPENDLY_MCP_CYCLE_WRITES_ENABLED: value,
				})
			).toBe(false);
			expect(
				cycleWritesEnabled({
					SPENDLY_MCP_CYCLE_READS_ENABLED: value,
					SPENDLY_MCP_CYCLE_WRITES_ENABLED: "true",
				})
			).toBe(false);
		}
		expect(
			cycleWritesEnabled({
				SPENDLY_MCP_CYCLE_READS_ENABLED: "true",
				SPENDLY_MCP_CYCLE_WRITES_ENABLED: "true",
			})
		).toBe(true);
	});
	it.each([
		"SPENDLY_MCP_CYCLE_READS_ENABLED",
		"SPENDLY_MCP_CYCLE_WRITES_ENABLED",
	])("checks %s at every entry point", async (flag) => {
		const f = await fixture();
		await f.prepare();
		vi.stubEnv(flag, "false");
		await expect(
			f.t.query(cycleWriteRefs.preflight, {
				...f.credential,
				command: createCommand,
			})
		).rejects.toThrow("FEATURE_NOT_ENABLED");
		await expect(f.prepare(createCommand, 1)).rejects.toThrow(
			"FEATURE_NOT_ENABLED"
		);
		await expect(f.commit()).rejects.toThrow("FEATURE_NOT_ENABLED");
		await expect(f.receipt()).rejects.toThrow("FEATURE_NOT_ENABLED");
	});
	it("read-only cannot preflight/prepare/commit, but can recover its user's receipt", async () => {
		const f = await fixture();
		await f.prepare();
		const reader = await f.connect(f.userId, false);
		await expect(
			f.t.query(cycleWriteRefs.preflight, {
				...reader.credential,
				command: createCommand,
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		await expect(
			f.t.mutation(cycleWriteRefs.prepare, {
				...reader.credential,
				command: createCommand,
				operationId: operationId(1),
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		await expect(
			f.t.mutation(cycleWriteRefs.commit, {
				...reader.credential,
				operationId: operationId(),
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		expect(
			await f.t.query(cycleWriteRefs.receipt, {
				...reader.credential,
				operationId: operationId(),
			})
		).toEqual(await f.receipt());
		expect((await f.snapshot()).cycles).toHaveLength(0);
	});
	it("foreign and missing operation IDs return the same error without leaking metadata", async () => {
		const f = await fixture();
		await f.prepare();
		const foreign = await f.connect(f.foreignUserId);
		for (const id of [operationId(), operationId(100)]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(
				f.t.query(cycleWriteRefs.receipt, {
					...foreign.credential,
					operationId: id,
				})
			).rejects.toThrow("RESOURCE_NOT_FOUND");
			await expect(
				f.t.mutation(cycleWriteRefs.commit, {
					...foreign.credential,
					operationId: id,
				})
			).rejects.toThrow("RESOURCE_NOT_FOUND");
		}
		expect((await f.receipt()).state).toBe("prepared");
	});
	it("foreign, malformed and deleted cycle IDs have identical safe errors", async () => {
		const f = await fixture();
		const foreignId = await f.addCycle({ userId: f.foreignUserId });
		const missingId = await f.addCycle();
		await f.t.run(async (ctx) => await ctx.db.delete(missingId));
		for (const cycleId of [foreignId, missingId, "not-an-id"]) {
			for (const command of [rename(cycleId), dates(cycleId)]) {
				// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
				await expect(f.prepare(command)).rejects.toThrow("RESOURCE_NOT_FOUND");
			}
		}
	});
	it.each(["", "a".repeat(42), "a".repeat(44), "!".repeat(43)])(
		"validates internal operation IDs: %j",
		async (id) => {
			const f = await fixture();
			await expect(
				f.t.mutation(cycleWriteRefs.prepare, {
					...f.credential,
					command: createCommand,
					operationId: id,
				})
			).rejects.toThrow("INVALID_INPUT");
			await expect(
				f.t.mutation(cycleWriteRefs.commit, {
					...f.credential,
					operationId: id,
				})
			).rejects.toThrow("INVALID_INPUT");
			await expect(
				f.t.query(cycleWriteRefs.receipt, { ...f.credential, operationId: id })
			).rejects.toThrow("INVALID_INPUT");
		}
	);
	it.each(["connection", "token", "resource", "scope"])(
		"revalidates changed authority at prepare/commit/receipt: %s",
		async (change) => {
			const f = await fixture();
			await f.prepare();
			await f.t.run(async (ctx) => {
				if (change === "connection") {
					await ctx.db.patch(f.connectionId, { revokedAt: Date.now() });
				} else if (change === "token") {
					await ctx.db.patch(f.tokenId, { expiresAt: Date.now() });
				} else if (change === "resource") {
					await ctx.db.patch(f.connectionId, {
						resource: "https://other.test/mcp",
					});
				} else {
					await ctx.db.patch(f.connectionId, { scopes: [READ_SCOPE] });
				}
			});
			await expect(f.prepare(createCommand, 1)).rejects.toThrow(
				"AUTHENTICATION_REQUIRED"
			);
			await expect(f.commit()).rejects.toThrow("AUTHENTICATION_REQUIRED");
			await expect(f.receipt()).rejects.toThrow("AUTHENTICATION_REQUIRED");
			expect((await f.snapshot()).cycles).toHaveLength(0);
		}
	);
});

describe("cycle create and durable recovery", () => {
	it("creates a real leap-day range and rejects internal copy/general-function inputs", async () => {
		const f = await fixture();
		await f.prepare({
			...createCommand,
			endDate: "2024-03-01",
			startDate: "2024-02-29",
		});
		expect(await f.commit()).toMatchObject({
			result: { endDate: "2024-03-01", startDate: "2024-02-29" },
			state: "committed",
		});
		for (const extra of [
			{ confirmed: true },
			{ userId: f.foreignUserId },
			{ copyFromCycleId: "x" },
			{ function: "expenses:create" },
		]) {
			const command = { ...createCommand, ...extra };
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(
				f.t.mutation(cycleWriteRefs.prepare, {
					...f.credential,
					command,
					operationId: operationId(1),
				})
			).rejects.toThrow();
		}
		expect(
			await f.t.run(
				async (ctx) => await ctx.db.query("mcp_cycle_operations").collect()
			)
		).toHaveLength(1);
	});
	it("preflights without writes, prepares only a receipt/audit, commits one minimal immutable snapshot", async () => {
		const f = await fixture();
		expect(
			await f.t.query(cycleWriteRefs.preflight, {
				...f.credential,
				command: { ...createCommand, name: " March " },
			})
		).toEqual({ command: createCommand });
		const before = await f.snapshot();
		const prepared = cycleWriteReceiptSchema.parse(await f.prepare());
		expect(prepared).toMatchObject({
			cycleId: null,
			errorCode: null,
			expectedRevision: null,
			noOp: null,
			result: null,
			state: "prepared",
		});
		expect(prepared.expiresAt - prepared.createdAt).toBe(
			OPERATION_RETENTION_MS
		);
		expect(await f.snapshot()).toEqual(before);
		const result = cycleWriteReceiptSchema.parse(await f.commit());
		expect(result).toMatchObject({
			noOp: false,
			result: {
				endDate: "2026-04-01",
				name: "March",
				revision: 1,
				source: "mcp",
				startDate: "2026-03-01",
			},
			state: "committed",
		});
		expect(result.cycleId).toBe(result.result?.id);
		expect(Object.keys(result.result ?? {}).sort()).toEqual([
			"endDate",
			"id",
			"name",
			"revision",
			"source",
			"startDate",
		]);
		expect((await f.snapshot()).cycles).toHaveLength(1);
		expect((await f.snapshot()).cycles[0]).toMatchObject({
			createdSource: "mcp",
			lastModifiedSource: "mcp",
		});
		expect((await f.snapshot()).categories).toHaveLength(0);
		const audit = await f.t.run(
			async (ctx) => await ctx.db.query("mcp_audit").collect()
		);
		expect(audit.map((row) => row.outcome)).toEqual(["prepared", "committed"]);
		for (const row of audit) {
			expect(row).toMatchObject({
				operation: "cycle_create",
				operationId: operationId(),
				source: "mcp",
			});
			expect(Object.keys(row).sort()).toEqual([
				"_creationTime",
				"_id",
				"connectionId",
				"createdAt",
				"operation",
				"operationId",
				"outcome",
				"source",
				"userId",
			]);
		}
		expect(await f.commit()).toEqual(result);
		expect(await f.receipt()).toEqual(result);
		expect((await f.snapshot()).cycles).toHaveLength(1);
		expect(
			await f.t.run(async (ctx) => await ctx.db.query("mcp_audit").collect())
		).toEqual(audit);
		const id = result.result?.id;
		if (!id) {
			throw new Error("Missing result ID");
		}
		await f.t.run(async (ctx) => {
			const normalized = ctx.db.normalizeId("expense_cycles", id);
			if (!normalized) {
				throw new Error("Invalid result ID");
			}
			await ctx.db.patch(normalized, { name: "Later edit", revision: 2 });
		});
		expect(await f.receipt()).toEqual(result);
		expect(
			cycleWriteBatchSchema.parse({ results: [result] }).results
		).toHaveLength(1);
	});
	it.each([
		{ endDate: "2026-03-01", startDate: "2026-02-01" },
		{ endDate: "2026-05-01", startDate: "2026-04-01" },
	])("accepts adjacent end == start: %j", async (range) => {
		const f = await fixture();
		await f.addCycle();
		await f.prepare({ ...createCommand, ...range });
		expect((await f.commit()).state).toBe("committed");
	});
	it.each([
		{ endDate: "2026-03-02", startDate: "2026-02-01" },
		{ endDate: "2026-04-01", startDate: "2026-03-01" },
		{ endDate: "2026-05-01", startDate: "2026-03-31" },
		{ endDate: "2026-03-10", startDate: "2026-03-05" },
		{ endDate: "2027-01-01", startDate: "2026-01-01" },
	])("rejects overlapping owned ranges without writing: %j", async (range) => {
		const f = await fixture();
		await f.addCycle();
		await expect(f.prepare({ ...createCommand, ...range })).rejects.toThrow(
			"CYCLE_OVERLAP"
		);
		expect(
			await f.t.run(
				async (ctx) => await ctx.db.query("mcp_cycle_operations").collect()
			)
		).toHaveLength(0);
	});
	it("does not consider another user's overlapping cycles", async () => {
		const f = await fixture();
		await f.addCycle({ userId: f.foreignUserId });
		await f.prepare();
		expect((await f.commit()).state).toBe("committed");
	});
	it("same payload under different server IDs is distinct; competing creates fail durably", async () => {
		const f = await fixture();
		await f.prepare();
		await f.prepare(createCommand, 1);
		const first = await f.commit();
		const second = await f.commit(1);
		expect(second).toMatchObject({
			errorCode: "CYCLE_OVERLAP",
			result: null,
			state: "failed",
		});
		expect(second.operationId).not.toBe(first.operationId);
		expect((await f.snapshot()).cycles).toHaveLength(1);
		const id = (await f.snapshot()).cycles[0]._id;
		await f.t.run(async (ctx) => await ctx.db.delete(id));
		expect(await f.commit(1)).toEqual(second);
		expect((await f.snapshot()).cycles).toHaveLength(0);
	});
	it("operation-ID collisions cannot replace a prepared or committed intention", async () => {
		const f = await fixture();
		await f.prepare();
		await expect(
			f.prepare({ ...createCommand, name: "Different" })
		).rejects.toThrow("INVALID_INPUT");
		const committed = await f.commit();
		await expect(
			f.prepare({
				...createCommand,
				endDate: "2027-04-01",
				startDate: "2027-03-01",
			})
		).rejects.toThrow("INVALID_INPUT");
		expect(await f.receipt()).toEqual(committed);
		const foreign = await f.connect(f.foreignUserId);
		await expect(
			f.t.mutation(cycleWriteRefs.prepare, {
				...foreign.credential,
				command: createCommand,
				operationId: operationId(),
			})
		).rejects.toThrow("INVALID_INPUT");
	});
	it("token refresh and reconnect preserve same-user commit/recovery without original connection authority", async () => {
		const f = await fixture();
		await f.prepare();
		const tokenHash = "r".repeat(64);
		await f.t.run(async (ctx) => {
			await ctx.db.patch(f.tokenId, { consumedAt: Date.now() });
			await ctx.db.insert("mcp_oauth_tokens", {
				connectionId: f.connectionId,
				expiresAt: Date.now() + 60_000,
				kind: "access",
				scopes: [READ_SCOPE, WRITE_SCOPE],
				tokenHash,
			});
		});
		const refreshed = { resource: RESOURCE, tokenHash };
		const prepared = await f.t.query(cycleWriteRefs.receipt, {
			...refreshed,
			operationId: operationId(),
		});
		expect(prepared.state).toBe("prepared");
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(f.connectionId, { revokedAt: Date.now() })
		);
		const fresh = await f.connect();
		const committed = await f.t.mutation(cycleWriteRefs.commit, {
			...fresh.credential,
			operationId: operationId(),
		});
		expect(committed.state).toBe("committed");
		expect(
			await f.t.mutation(cycleWriteRefs.commit, {
				...fresh.credential,
				operationId: operationId(),
			})
		).toEqual(committed);
		const reader = await f.connect(f.userId, false);
		expect(
			await f.t.query(cycleWriteRefs.receipt, {
				...reader.credential,
				operationId: operationId(),
			})
		).toEqual(committed);
		await expect(f.receipt()).rejects.toThrow("AUTHENTICATION_REQUIRED");
	});
	it("expired prepared and committed operations are unavailable even before cleanup", async () => {
		const f = await fixture();
		await f.prepare();
		await f.prepare(
			{ ...createCommand, endDate: "2027-04-01", startDate: "2027-03-01" },
			1
		);
		const committed = await f.commit(1);
		expect(await f.receipt(1)).toEqual(committed);
		vi.useFakeTimers();
		vi.setSystemTime(Date.now() + OPERATION_RETENTION_MS + 1);
		await expect(f.receipt()).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(f.commit()).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(f.commit(1)).rejects.toThrow("RESOURCE_NOT_FOUND");
		expect((await f.snapshot()).cycles).toHaveLength(1);
	});
});

describe("cycle rename and revision semantics", () => {
	it("allows last safe revision no-ops but rejects increment overflow before mutation", async () => {
		const f = await fixture();
		const cycleId = await f.addCycle({ revision: Number.MAX_SAFE_INTEGER });
		await expect(
			f.prepare(rename(cycleId, "New", Number.MAX_SAFE_INTEGER))
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await f.prepare(rename(cycleId, "March", Number.MAX_SAFE_INTEGER));
		expect(await f.commit()).toMatchObject({
			noOp: true,
			result: { revision: Number.MAX_SAFE_INTEGER },
			state: "committed",
		});
	});
	it("renames with expenses while preserving dates, categories, expenses and money state", async () => {
		const f = await fixture();
		const cycleId = await f.addCycle({
			createdSource: "web",
			lastModifiedSource: "cli",
		});
		const categoryId = await addCategory(f, cycleId);
		await addExpense(f, { categoryId, cycleId });
		const before = await f.snapshot();
		await f.prepare(rename(cycleId, " New "));
		const result = await f.commit();
		expect(result).toMatchObject({
			noOp: false,
			result: {
				endDate: "2026-04-01",
				id: cycleId,
				name: "New",
				revision: 2,
				source: "mcp",
				startDate: "2026-03-01",
			},
			state: "committed",
		});
		const after = await f.snapshot();
		expect(after).toEqual({
			...before,
			cycles: [
				{
					...before.cycles[0],
					lastModifiedSource: "mcp",
					name: "New",
					revision: 2,
				},
			],
		});
		expect(await f.commit()).toEqual(result);
	});
	it.each(["rename", "change_dates"])(
		"%s no-op keeps legacy revision and provenance stable",
		async (operation) => {
			const f = await fixture();
			const cycleId = await f.addCycle({
				createdSource: "web",
				lastModifiedSource: "cli",
			});
			const before = await f.snapshot();
			const command: CycleWriteCommand =
				operation === "rename"
					? rename(cycleId, " March ")
					: {
							cycleId,
							endDate: "2026-04-01",
							expectedRevision: 1,
							operation: "change_dates",
							startDate: "2026-03-01",
						};
			await f.prepare(command);
			expect(await f.commit()).toMatchObject({
				noOp: true,
				result: { revision: 1, source: "cli" },
				state: "committed",
			});
			expect(await f.snapshot()).toEqual(before);
		}
	);
	it("rejects stale legacy and explicit revisions at prepare and again at commit", async () => {
		const f = await fixture();
		const cycleId = await f.addCycle();
		await expect(f.prepare(rename(cycleId, "New", 2))).rejects.toThrow(
			"REVISION_CONFLICT"
		);
		await f.prepare(rename(cycleId));
		await f.t.run(async (ctx) => await ctx.db.patch(cycleId, { revision: 2 }));
		const before = await f.snapshot();
		const failed = await f.commit();
		expect(failed).toMatchObject({
			errorCode: "REVISION_CONFLICT",
			result: null,
			state: "failed",
		});
		expect(await f.snapshot()).toEqual(before);
		await f.t.run(
			async (ctx) => await ctx.db.patch(cycleId, { revision: undefined })
		);
		expect(await f.commit()).toEqual(failed);
	});
	it("validates ownership again when the entity disappears or changes owner", async () => {
		const f = await fixture();
		const cycleId = await f.addCycle();
		await f.prepare(rename(cycleId));
		await f.prepare(dates(cycleId), 1);
		await f.t.run(
			async (ctx) => await ctx.db.patch(cycleId, { userId: f.foreignUserId })
		);
		expect(await f.commit()).toMatchObject({
			errorCode: "RESOURCE_NOT_FOUND",
			state: "failed",
		});
		await f.t.run(async (ctx) => await ctx.db.delete(cycleId));
		expect(await f.commit(1)).toMatchObject({
			errorCode: "RESOURCE_NOT_FOUND",
			state: "failed",
		});
	});
	it("distinct identical rename intentions both get receipts, with the second a no-op when revision stays stable", async () => {
		const f = await fixture();
		const cycleId = await f.addCycle();
		await f.prepare(rename(cycleId, "March"));
		await f.prepare(rename(cycleId, "March"), 1);
		expect((await f.commit()).noOp).toBe(true);
		expect((await f.commit(1)).noOp).toBe(true);
		expect(
			await f.t.run(
				async (ctx) => await ctx.db.query("mcp_cycle_operations").collect()
			)
		).toHaveLength(2);
	});
});

describe("transactional cycle dates and expense reference guards", () => {
	it("failed date edits preserve existing financial accounts, expense fields and ledger entries exactly", async () => {
		const f = await fixture();
		const cycleId = await f.addCycle();
		await f.prepare(dates(cycleId));
		await f.t.run(async (ctx) => {
			const accountTypeId = await ctx.db.insert("account_types", {
				balanceNature: "asset",
				createdAt: Date.now(),
				name: "Bank",
				normalizedName: "bank",
				order: 0,
				userId: f.userId,
			});
			const accountId = await ctx.db.insert("accounts", {
				accountTypeId,
				createdAt: Date.now(),
				currentBalance: 83,
				name: "Cash",
				revision: 2,
				startingBalance: 100,
				userId: f.userId,
			});
			const expenseId = await ctx.db.insert("expenses", {
				accountId,
				amount: 17,
				createdAt: Date.now(),
				currencySnapshot: "USD",
				cycleId,
				date: "2026-03-05",
				revision: 1,
				spentOn: "Preserve me",
				userId: f.userId,
			});
			await ctx.db.insert("account_transactions", {
				accountId,
				amount: -17,
				balanceAfter: 83,
				createdAt: Date.now(),
				date: "2026-03-05",
				expenseId,
				type: "expense",
				userId: f.userId,
			});
		});
		const before = await f.snapshot();
		expect(await f.commit()).toMatchObject({
			errorCode: "CYCLE_HAS_EXPENSES",
			state: "failed",
		});
		expect(await f.snapshot()).toEqual(before);
	});
	it("changes only an empty cycle's dates/revision/source and preserves empty category configuration", async () => {
		const f = await fixture();
		const cycleId = await f.addCycle({ createdSource: "web", revision: 4 });
		await addCategory(f, cycleId);
		const before = await f.snapshot();
		await f.prepare(dates(cycleId, 4));
		expect(await f.commit()).toMatchObject({
			noOp: false,
			result: {
				endDate: "2026-04-02",
				revision: 5,
				source: "mcp",
				startDate: "2026-03-02",
			},
			state: "committed",
		});
		expect(await f.snapshot()).toEqual({
			...before,
			cycles: [
				{
					...before.cycles[0],
					endDate: "2026-04-02",
					lastModifiedSource: "mcp",
					revision: 5,
					startDate: "2026-03-02",
				},
			],
		});
	});
	it.each([
		"direct",
		"hidden",
		"category_only",
		"different_cycle",
		"foreign_category",
		"foreign_expense",
	])("blocks all linked expenses at prepare: %s", async (kind) => {
		const f = await fixture();
		const cycleId = await f.addCycle();
		const categoryId = await addCategory(
			f,
			cycleId,
			kind === "foreign_category"
		);
		const otherCycle = await f.addCycle({
			endDate: "2027-04-01",
			startDate: "2027-03-01",
		});
		const references = {
			categoryId: kind === "direct" ? undefined : categoryId,
			cycleId: kind === "direct" || kind === "hidden" ? cycleId : undefined,
			userId: kind === "foreign_expense" ? f.foreignUserId : f.userId,
		};
		await addExpense(f, {
			...references,
			cycleId: kind === "different_cycle" ? otherCycle : references.cycleId,
		});
		const before = await f.snapshot();
		await expect(f.prepare(dates(cycleId))).rejects.toThrow(
			"CYCLE_HAS_EXPENSES"
		);
		expect(await f.snapshot()).toEqual(before);
	});
	it.each([
		"direct",
		"existing_category",
		"new_category",
		"foreign_new_category",
	])(
		"rechecks references added after prepare without a cycle revision change: %s",
		async (kind) => {
			const f = await fixture();
			const cycleId = await f.addCycle();
			const existingCategory = await addCategory(f, cycleId);
			await f.prepare(dates(cycleId));
			const categoryId =
				kind === "existing_category"
					? existingCategory
					: await addCategory(f, cycleId, kind === "foreign_new_category");
			const expenseId = await addExpense(
				f,
				kind === "direct" ? { cycleId } : { categoryId }
			);
			const before = await f.snapshot();
			const failure = await f.commit();
			expect(failure).toMatchObject({
				errorCode: "CYCLE_HAS_EXPENSES",
				result: null,
				state: "failed",
			});
			expect(await f.snapshot()).toEqual(before);
			await f.t.run(async (ctx) => await ctx.db.delete(expenseId));
			expect(await f.commit()).toEqual(failure);
		}
	);
	it("rejects inconsistent category ownership even without an expense", async () => {
		const f = await fixture();
		const cycleId = await f.addCycle();
		await addCategory(f, cycleId, true);
		await expect(f.prepare(dates(cycleId))).rejects.toThrow(
			"DATA_INTEGRITY_ERROR"
		);
	});
	it("rechecks overlap transactionally and retains the failure after the blocker disappears", async () => {
		const f = await fixture();
		const cycleId = await f.addCycle();
		await f.prepare(dates(cycleId));
		const blocker = await f.addCycle({
			endDate: "2026-05-01",
			startDate: "2026-04-01",
		});
		const before = await f.snapshot();
		const failed = await f.commit();
		expect(failed).toMatchObject({
			errorCode: "CYCLE_OVERLAP",
			result: null,
			state: "failed",
		});
		expect(await f.snapshot()).toEqual(before);
		await f.t.run(async (ctx) => await ctx.db.delete(blocker));
		expect(await f.commit()).toEqual(failed);
	});
});

describe("safe failures, bounded scans, retention and storage", () => {
	it.each([
		{ startDate: "2026-02-30" },
		{ endDate: "2026-02-01" },
		{ endDate: "bad" },
		{ name: " " },
		{ revision: 0 },
		{ revision: 1.5 },
	])(
		"malformed stored data fails closed in the overlap range: %j",
		async (values) => {
			const f = await fixture();
			await f.addCycle({
				endDate: "2026-03-01",
				startDate: "2026-02-01",
				...values,
			});
			await expect(f.prepare()).rejects.toThrow("DATA_INTEGRITY_ERROR");
		}
	);
	it("stores a failure when live corruption appears after prepare, before any entity change", async () => {
		const f = await fixture();
		const id = await f.addCycle({
			endDate: "2026-02-01",
			startDate: "2026-01-01",
		});
		await f.prepare();
		await f.t.run(async (ctx) => await ctx.db.patch(id, { endDate: "bad" }));
		const before = await f.snapshot();
		expect(await f.commit()).toMatchObject({
			errorCode: "DATA_INTEGRITY_ERROR",
			state: "failed",
		});
		expect(await f.snapshot()).toEqual(before);
	});
	it("creates after more than 500 ended cycles without treating history as an overlap", async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			for (let index = 0; index < 600; index += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("expense_cycles", {
					createdAt: index,
					endDate: "2020-02-01",
					name: `Historical ${index}`,
					startDate: "2020-01-01",
					userId: f.userId,
				});
			}
		});
		await f.prepare();
		expect(await f.commit()).toMatchObject({
			result: {
				endDate: createCommand.endDate,
				startDate: createCommand.startDate,
			},
			state: "committed",
		});
	});

	// Two full-size tenants are seeded in order, also under concurrent coverage runs.
	it("bounds predecessor scans and does not silently sample cycles or scan foreign users", {
		timeout: 15_000,
	}, async () => {
		const f = await fixture();
		await f.t.run(async (ctx) => {
			for (let index = 0; index <= MAX_CYCLE_WRITE_SCAN; index += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("expense_cycles", {
					createdAt: index,
					endDate: "2026-02-01",
					name: "Foreign",
					startDate: "2026-01-01",
					userId: f.foreignUserId,
				});
			}
		});
		await f.prepare();
		await f.t.run(async (ctx) => {
			for (let index = 0; index <= MAX_CYCLE_WRITE_SCAN; index += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("expense_cycles", {
					createdAt: index,
					endDate: "2026-02-01",
					name: "Historical",
					startDate: "2026-01-01",
					userId: f.userId,
				});
			}
		});
		expect(await f.commit()).toMatchObject({
			errorCode: "RESOURCE_LIMIT_EXCEEDED",
			state: "failed",
		});
		await expect(f.prepare(createCommand, 1)).rejects.toThrow(
			"RESOURCE_LIMIT_EXCEEDED"
		);
		const cycleId = (await f.snapshot()).cycles.find(
			(cycle) => cycle.userId === f.userId
		)?._id;
		if (!cycleId) {
			throw new Error("Missing fixture cycle");
		}
		await f.prepare(rename(cycleId), 2);
		expect((await f.commit(2)).state).toBe("committed");
	});
	it("bounds category scans, including new categories between prepare and commit", async () => {
		const f = await fixture();
		const cycleId = await f.addCycle();
		await f.prepare(dates(cycleId));
		await f.t.run(async (ctx) => {
			for (let index = 0; index <= MAX_CYCLE_CATEGORY_SCAN; index += 1) {
				// biome-ignore lint/performance/noAwaitInLoops: Build or update the shared database fixture in deterministic order.
				await ctx.db.insert("categories", {
					createdAt: index,
					cycleId,
					name: "Category",
					order: index,
					userId: f.userId,
				});
			}
		});
		const before = await f.snapshot();
		expect(await f.commit()).toMatchObject({
			errorCode: "RESOURCE_LIMIT_EXCEEDED",
			state: "failed",
		});
		expect(await f.snapshot()).toEqual(before);
	});
	it("caps active pending operations with bounded indexed counts, releasing capacity on commit or expiry", async () => {
		const f = await fixture();
		for (let index = 0; index < MAX_PENDING_CYCLE_OPERATIONS; index += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: Complete each call before testing the next state or quota transition.
			await f.prepare(createCommand, index);
		}
		await expect(
			f.prepare(createCommand, MAX_PENDING_CYCLE_OPERATIONS)
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await expect(
			f.t.query(cycleWriteRefs.preflight, {
				...f.credential,
				command: createCommand,
			})
		).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
		await f.commit();
		await f.prepare(
			{ ...createCommand, endDate: "2027-04-01", startDate: "2027-03-01" },
			MAX_PENDING_CYCLE_OPERATIONS
		);
		vi.useFakeTimers();
		vi.setSystemTime(Date.now() + OPERATION_RETENTION_MS + 1);
		await f.prepare(
			{ ...createCommand, endDate: "2028-04-01", startDate: "2028-03-01" },
			MAX_PENDING_CYCLE_OPERATIONS + 1
		);
		expect(
			await f.t.run(
				async (ctx) => await ctx.db.query("mcp_cycle_operations").collect()
			)
		).toHaveLength(MAX_PENDING_CYCLE_OPERATIONS + 2);
	});
	it("provides expiry and audit indexes for parent cleanup, without deleting entity state", async () => {
		const f = await fixture();
		await f.prepare();
		await f.commit();
		const before = await f.snapshot();
		vi.useFakeTimers();
		vi.setSystemTime(Date.now() + OPERATION_RETENTION_MS + 1);
		await f.t.mutation(cleanupExpiredRef, {});
		expect(
			await f.t.run(
				async (ctx) => await ctx.db.query("mcp_cycle_operations").collect()
			)
		).toHaveLength(0);
		expect(
			await f.t.run(async (ctx) => await ctx.db.query("mcp_audit").collect())
		).toHaveLength(0);
		expect(await f.snapshot()).toEqual(before);
		await expect(f.receipt()).rejects.toThrow("RESOURCE_NOT_FOUND");
	});
	it("reports real invalid range separately and rejects malformed calendar dates", async () => {
		const f = await fixture();
		await expect(
			f.prepare({ ...createCommand, endDate: "2026-03-01" })
		).rejects.toThrow("INVALID_DATE_RANGE");
		await expect(
			f.prepare({ ...createCommand, startDate: "2026-02-29" })
		).rejects.toThrow("INVALID_INPUT");
	});
	it("unknown fatal errors after entity insertion roll back entity, receipt and audit together", async () => {
		const f = await fixture();
		await f.prepare();
		const before = await f.snapshot();
		// The receipt is deliberately corrupted to make result presentation throw AFTER
		// insertion/receipt/audit writes. Only unexpected fatal errors may reach here.
		await f.t.run(async (ctx) => {
			const operation = await ctx.db
				.query("mcp_cycle_operations")
				.withIndex("by_operationId", (q) => q.eq("operationId", operationId()))
				.unique();
			if (!operation) {
				throw new Error("Missing operation");
			}
			await ctx.db.patch(operation._id, { createdAt: -1 });
		});
		await expect(f.commit()).rejects.toThrow();
		expect(await f.snapshot()).toEqual(before);
		const stored = await f.t.run(
			async (ctx) => await ctx.db.query("mcp_cycle_operations").collect()
		);
		expect(stored[0]).toMatchObject({ result: null, state: "prepared" });
		expect(
			await f.t.run(async (ctx) => await ctx.db.query("mcp_audit").collect())
		).toHaveLength(1);
	});
});

it("reports only new MCP cycles, and whether another one existed", async () => {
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
	const first = await f.commit();
	await f.prepare(
		{ ...createCommand, endDate: "2026-05-01", startDate: "2026-04-01" },
		1
	);
	await f.commit(1);
	const cycleId = first.result?.id;
	if (!cycleId) {
		throw new Error("Missing created cycle");
	}
	await f.prepare(rename(cycleId), 2);
	await f.commit(2);
	const outcomes = await f.t.run(async (ctx) =>
		(await ctx.db.system.query("_scheduled_functions").collect()).map(
			(job) => job.args[0]
		)
	);
	expect(outcomes).toMatchObject([
		{ event: "cycle_created", flags: { is_repeat: false }, source: "mcp" },
		{ event: "cycle_created", flags: { is_repeat: true }, source: "mcp" },
	]);
	expect(outcomes).toHaveLength(2);
});
