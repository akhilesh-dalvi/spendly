import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import { type McpScope, READ_SCOPE, WRITE_SCOPE } from "./config";
import {
	expenseEditReceiptSchema,
	prepareExpenseEditSchema,
} from "./expenseEditContracts";
import { expenseEditRefs } from "./expenseEdits";
import { expenseDetailSchema, expensePageSchema } from "./expenseReadContracts";
import { expenseReadRefs } from "./expenseReads";
import {
	expenseWriteReceiptSchema,
	prepareExpenseCreateSchema,
} from "./expenseWriteContracts";
import { expenseWriteRefs } from "./expenseWrites";

// Synthetic in-memory entry points, not deployed authentication or host evidence.
const RESOURCE = "https://test-mcp.convex.site/mcp";
const DATE = "2026-03-15";
const CLAIMED_IDENTITY = "Claimed actor: Web administrator; model: fictional";
const operationId = (serial: number) => serial.toString().padStart(43, "p");
type NativeSource = "web" | "cli" | "cli_agent";
type Source = NativeSource | "mcp";
const creationSources: Source[] = ["web", "cli", "cli_agent", "mcp"];
const nativeSources: NativeSource[] = ["web", "cli", "cli_agent"];

const fixture = async () => {
	vi.useFakeTimers();
	vi.setSystemTime(new Date("2026-03-15T10:00:00.000Z"));
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	for (const flag of [
		"CYCLE_READS",
		"EXPENSE_READS",
		"EXPENSE_WRITES",
		"CATEGORY_READS",
		"ACCOUNT_READS",
		"TAG_READS",
		"TAG_WRITES",
		"EXPENSE_EDITS",
	]) {
		vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, "true");
	}
	const t = convexTest(schema, modules);
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "provenance-owner",
			createdAt: Date.now(),
			currency: "INR",
			email: "private-owner@example.test",
		});
		const otherUserId = await ctx.db.insert("users", {
			clerkId: "provenance-other",
			createdAt: Date.now(),
			email: "private-other@example.test",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "provenance-client",
			createdAt: Date.now(),
			name: "Unverified caller-provided model name",
			redirectUris: ["https://client.test/callback"],
		});
		const accountTypeId = await ctx.db.insert("account_types", {
			balanceNature: "asset",
			createdAt: Date.now(),
			name: "Cash",
			normalizedName: "cash",
			order: 0,
			userId,
		});
		const accountId = await ctx.db.insert("accounts", {
			accountTypeId,
			createdAt: Date.now(),
			currency: "INR",
			currentBalance: 1000,
			name: "Wallet",
			revision: 1,
			startingBalance: 1000,
			userId,
		});
		await ctx.db.patch(userId, { defaultAccountId: accountId });
		return { accountId, clientId, otherUserId, userId };
	});
	const connect = async (
		userId: Id<"users">,
		writable: boolean,
		hash: string
	) => {
		const scopes: McpScope[] = writable
			? [READ_SCOPE, WRITE_SCOPE]
			: [READ_SCOPE];
		const connectionId = await t.run(async (ctx) => {
			const id = await ctx.db.insert("mcp_connections", {
				clientId: ids.clientId,
				createdAt: Date.now(),
				expiresAt: Date.now() + 86_400_000,
				rateCount: 0,
				rateWindowStart: Date.now(),
				resource: RESOURCE,
				scopes,
				userId,
			});
			await ctx.db.insert("mcp_oauth_tokens", {
				connectionId: id,
				expiresAt: Date.now() + 86_400_000,
				kind: "access",
				scopes,
				tokenHash: hash.repeat(64),
			});
			return id;
		});
		return {
			connectionId,
			credential: { resource: RESOURCE, tokenHash: hash.repeat(64) },
		};
	};
	const writer = await connect(ids.userId, true, "a");
	const reader = await connect(ids.userId, false, "b");
	const foreign = await connect(ids.otherUserId, false, "c");
	const web = t.withIdentity({ subject: "provenance-owner" });
	const other = t.withIdentity({ subject: "provenance-other" });
	const snapshot = async () =>
		await t.run(async (ctx) => ({
			accounts: await ctx.db.query("accounts").collect(),
			audits: await ctx.db.query("mcp_audit").collect(),
			connections: await ctx.db.query("mcp_connections").collect(),
			createOperations: await ctx.db.query("mcp_expense_operations").collect(),
			editOperations: await ctx.db
				.query("mcp_expense_edit_operations")
				.collect(),
			expenses: await ctx.db.query("expenses").collect(),
			idempotency: await ctx.db.query("cli_idempotency").collect(),
			ledger: await ctx.db.query("account_transactions").collect(),
			users: await ctx.db.query("users").collect(),
		}));
	const create = async (source: Source) => {
		if (source === "web") {
			return (
				await web.mutation(api.expenses.create, {
					accountId: ids.accountId,
					amount: 350,
					date: DATE,
					spentOn: CLAIMED_IDENTITY,
				})
			)._id;
		}
		if (source !== "mcp") {
			return (
				await web.mutation(api.cli.v1.expenses.create, {
					accountId: ids.accountId,
					agent: source === "cli_agent",
					amount: 350,
					date: DATE,
					idempotencyKey: "native-create",
					spentOn: CLAIMED_IDENTITY,
				})
			).id;
		}
		await t.mutation(expenseWriteRefs.prepare, {
			...writer.credential,
			input: {
				accountId: ids.accountId,
				amount: 350,
				date: DATE,
				note: CLAIMED_IDENTITY,
			},
			operationId: operationId(1),
		});
		const receipt = expenseWriteReceiptSchema.parse(
			await t.mutation(expenseWriteRefs.commit, {
				...writer.credential,
				operationId: operationId(1),
			})
		);
		const id = await t.run(async (ctx) =>
			ctx.db.normalizeId("expenses", receipt.result?.expenseId ?? "")
		);
		if (!id) {
			throw new Error("Expected a committed synthetic expense ID");
		}
		return id;
	};
	const editNative = async (
		expenseId: Id<"expenses">,
		source: NativeSource,
		expectedRevision: number
	) => {
		vi.advanceTimersByTime(10);
		if (source === "web") {
			return await web.mutation(api.expenses.update, {
				id: expenseId,
				spentOn: "Native correction",
			});
		}
		return await web.mutation(api.cli.v1.expenses.update, {
			agent: source === "cli_agent",
			expectedRevision,
			expenseId,
			idempotencyKey: "native-edit",
			spentOn: "Native correction",
		});
	};
	const detail = async (expenseId: Id<"expenses">) =>
		expenseDetailSchema.parse(
			await t.query(expenseReadRefs.get, { ...reader.credential, expenseId })
		).expense;
	return {
		...ids,
		create,
		detail,
		editNative,
		foreign,
		other,
		reader,
		snapshot,
		t,
		web,
		writer,
	};
};

afterEach(() => {
	vi.unstubAllEnvs();
	vi.useRealTimers();
});

describe("recorded expense provenance through real entry points", () => {
	it.each(
		creationSources.flatMap((createdSource) =>
			nativeSources.map((lastSource) => ({ createdSource, lastSource }))
		)
	)(
		"preserves $createdSource creation through MCP then $lastSource edits without replay restamping",
		async ({ createdSource, lastSource }) => {
			const f = await fixture();
			const expenseId = await f.create(createdSource);
			const initial = await f.detail(expenseId);
			expect(initial).toMatchObject({
				amount: 350,
				createdSource,
				currency: "INR",
				lastModifiedSource: createdSource,
				note: CLAIMED_IDENTITY,
				revision: 1,
			});
			const financialBefore = await f.snapshot();
			vi.advanceTimersByTime(10);
			const prepared = expenseEditReceiptSchema.parse(
				await f.t.mutation(expenseEditRefs.prepare, {
					...f.writer.credential,
					input: {
						expectedRevision: 1,
						expenseId,
						note: "MCP correction",
					},
					operationId: operationId(2),
				})
			);
			expect(prepared).toMatchObject({
				committedAt: null,
				proposal: {
					after: { note: "MCP correction", revision: 2 },
					before: { note: CLAIMED_IDENTITY, revision: 1 },
					changed: true,
					changedFields: ["note"],
					financial: false,
				},
				result: null,
				state: "prepared",
			});
			expect(await f.detail(expenseId)).toEqual(initial);
			vi.advanceTimersByTime(10);
			const committed = expenseEditReceiptSchema.parse(
				await f.t.mutation(expenseEditRefs.commit, {
					...f.writer.credential,
					operationId: operationId(2),
				})
			);
			expect(committed).toMatchObject({
				committedAt: Date.now(),
				createdAt: prepared.createdAt,
				proposal: prepared.proposal,
				result: { changed: true, expenseId, revision: 2, source: "mcp" },
				state: "committed",
			});
			expect(await f.detail(expenseId)).toMatchObject({
				createdAt: initial.createdAt,
				createdSource,
				lastModifiedSource: "mcp",
				revision: 2,
			});
			await f.editNative(expenseId, lastSource, 2);
			const beforeReads = await f.snapshot();
			const current = await f.detail(expenseId);
			expect(current).toMatchObject({
				amount: 350,
				createdAt: initial.createdAt,
				createdSource,
				currency: "INR",
				lastModifiedSource: lastSource,
				note: "Native correction",
				revision: 3,
			});
			const native = await f.web.query(api.expenses.get, { expenseId });
			expect(native).toMatchObject({
				createdSource,
				lastModifiedSource: lastSource,
				revision: 3,
			});
			const plain = await f.web.query(api.cli.v1.expenses.get, { expenseId });
			expect(plain).not.toHaveProperty("actionSource");
			expect(
				await f.web.query(api.cli.v1.expenses.get, {
					expenseId,
					withSource: true,
				})
			).toEqual({
				...plain,
				actionSource: { basis: "last_modified", origin: lastSource },
			});
			const page = expensePageSchema.parse(
				await f.t.query(expenseReadRefs.list, f.reader.credential)
			);
			expect(page.expenses).toEqual([current]);
			expect(page.pageTotals).toEqual([{ amount: 350, currency: "INR" }]);
			expect(
				await f.t.query(expenseEditRefs.receipt, {
					...f.reader.credential,
					operationId: operationId(2),
				})
			).toEqual(committed);
			expect(
				await f.t.mutation(expenseEditRefs.commit, {
					...f.writer.credential,
					operationId: operationId(2),
				})
			).toEqual(committed);
			if (createdSource === "mcp") {
				const original = await f.t.query(expenseWriteRefs.receipt, {
					...f.reader.credential,
					operationId: operationId(1),
				});
				expect(original).toMatchObject({
					result: { expenseId, revision: 1, source: "mcp" },
					state: "committed",
				});
				expect(
					await f.t.mutation(expenseWriteRefs.commit, {
						...f.writer.credential,
						operationId: operationId(1),
					})
				).toEqual(original);
			}
			expect(await f.snapshot()).toEqual(beforeReads);
			expect(beforeReads.accounts).toEqual(financialBefore.accounts);
			expect(beforeReads.ledger).toEqual(financialBefore.ledger);
			expect(beforeReads.users).toEqual(financialBefore.users);
			expect(beforeReads.accounts).toMatchObject([{ currentBalance: 650 }]);
			expect(beforeReads.ledger).toMatchObject([
				{ amount: -350, currencySnapshot: "INR", source: createdSource },
			]);
			for (const value of [current, page, plain, committed]) {
				const serialized = JSON.stringify(value);
				for (const secret of [
					"private-owner@example.test",
					"provenance-owner",
					f.writer.credential.tokenHash,
					f.writer.connectionId,
					"Unverified caller-provided model name",
				]) {
					expect(serialized).not.toContain(secret);
				}
			}
			expect(current).not.toHaveProperty("updatedAt");
			expect(current).not.toHaveProperty("changedFields");
			expect(current).not.toHaveProperty("history");
		}
	);

	it.each([undefined, false, true])(
		"records CLI agent=%s intentionally, not from caller text",
		async (agent) => {
			const f = await fixture();
			const created = await f.web.mutation(api.cli.v1.expenses.create, {
				agent,
				amount: 350,
				date: DATE,
				idempotencyKey: "agent-default",
				spentOn: CLAIMED_IDENTITY,
			});
			expect(await f.detail(created.id)).toMatchObject({
				createdSource: agent ? "cli_agent" : "cli",
				lastModifiedSource: agent ? "cli_agent" : "cli",
			});
			const before = await f.snapshot();
			await f.web.query(api.cli.v1.expenses.previewCreate, {
				amount: 10,
				date: DATE,
				spentOn: "Preview claiming MCP origin",
			});
			expect(await f.snapshot()).toEqual(before);
		}
	);

	it.each(["web", "cli"])(
		"rejects an injected source on the native %s creation path",
		async (source) => {
			const f = await fixture();
			const before = await f.snapshot();
			const input = {
				amount: 350,
				createdSource: "mcp",
				date: DATE,
			};
			const cliInput = { ...input, idempotencyKey: "spoofed-source" };
			const attempt =
				source === "web"
					? f.web.mutation(api.expenses.create, input)
					: f.web.mutation(api.cli.v1.expenses.create, cliInput);
			await expect(attempt).rejects.toThrow("createdSource");
			expect(await f.snapshot()).toEqual(before);
		}
	);

	it("does not stamp a no-change MCP commit as the latest expense modification", async () => {
		const f = await fixture();
		const expenseId = await f.create("web");
		const before = await f.detail(expenseId);
		await f.t.mutation(expenseEditRefs.prepare, {
			...f.writer.credential,
			input: { expectedRevision: 1, expenseId, note: CLAIMED_IDENTITY },
			operationId: operationId(3),
		});
		const receipt = await f.t.mutation(expenseEditRefs.commit, {
			...f.writer.credential,
			operationId: operationId(3),
		});
		expect(receipt).toMatchObject({
			result: { changed: false, revision: 1, source: "mcp" },
			state: "committed",
		});
		expect(await f.detail(expenseId)).toEqual(before);
	});
});

const legacySources: {
	createdSource?: Source;
	lastModifiedSource?: Source;
}[] = [
	{},
	{ createdSource: "cli_agent" },
	{ lastModifiedSource: "mcp" },
	{ createdSource: "web", lastModifiedSource: "cli" },
];

describe("legacy expense provenance and authorization", () => {
	it.each(legacySources)(
		"keeps missing metadata unknown and labels only the supported fallback: %j",
		async (sources) => {
			const f = await fixture();
			const expenseId = await f.t.run(async (ctx) =>
				ctx.db.insert("expenses", {
					...sources,
					amount: 350,
					createdAt: 1,
					date: DATE,
					userId: f.userId,
				})
			);
			const before = await f.snapshot();
			expect(await f.detail(expenseId)).toMatchObject({
				createdAt: 1,
				createdSource: sources.createdSource ?? null,
				currency: null,
				lastModifiedSource: sources.lastModifiedSource ?? null,
				moneyStatus: "unknown",
				revision: 1,
			});
			const creationFallback = sources.createdSource
				? { basis: "creation_fallback", origin: sources.createdSource }
				: null;
			const actionSource = sources.lastModifiedSource
				? { basis: "last_modified", origin: sources.lastModifiedSource }
				: creationFallback;
			expect(
				await f.web.query(api.cli.v1.expenses.get, {
					expenseId,
					withSource: true,
				})
			).toMatchObject({ actionSource });
			expect(await f.snapshot()).toEqual(before);
			await f.editNative(expenseId, "web", 1);
			expect(await f.detail(expenseId)).toMatchObject({
				createdAt: 1,
				createdSource: sources.createdSource ?? null,
				currency: null,
				lastModifiedSource: "web",
				revision: 2,
			});
			const stored = await f.t.run(async (ctx) => ctx.db.get(expenseId));
			expect(stored).not.toHaveProperty("currencySnapshot");
			if (!sources.createdSource) {
				expect(stored).not.toHaveProperty("createdSource");
			}
		}
	);

	it("denies foreign and unauthenticated provenance reads without financial or audit writes", async () => {
		const f = await fixture();
		const expenseId = await f.create("web");
		const before = await f.snapshot();
		await expect(
			f.t.query(expenseReadRefs.get, { ...f.foreign.credential, expenseId })
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(
			f.other.query(api.cli.v1.expenses.get, { expenseId, withSource: true })
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(
			f.other.query(api.expenses.get, { expenseId })
		).rejects.toThrow("NOT_FOUND");
		await expect(
			f.t.query(api.cli.v1.expenses.get, { expenseId, withSource: true })
		).rejects.toThrow("AUTHENTICATION_REQUIRED");
		const foreignPage = expensePageSchema.parse(
			await f.t.query(expenseReadRefs.list, f.foreign.credential)
		);
		expect(foreignPage.expenses).toEqual([]);
		await expect(
			f.t.mutation(expenseEditRefs.prepare, {
				...f.reader.credential,
				input: { expectedRevision: 1, expenseId, note: "Unauthorized" },
				operationId: operationId(4),
			})
		).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		expect(await f.snapshot()).toEqual(before);
	});

	it.each(["revoked", "expired"])(
		"revalidates %s connections before exposing provenance",
		async (state) => {
			const f = await fixture();
			const expenseId = await f.create("mcp");
			await f.t.run(async (ctx) => {
				await ctx.db.patch(
					f.reader.connectionId,
					state === "revoked"
						? { revokedAt: Date.now() }
						: { expiresAt: Date.now() }
				);
			});
			const before = await f.snapshot();
			await expect(f.detail(expenseId)).rejects.toThrow(
				"AUTHENTICATION_REQUIRED"
			);
			await expect(
				f.t.query(expenseWriteRefs.receipt, {
					...f.reader.credential,
					operationId: operationId(1),
				})
			).rejects.toThrow("AUTHENTICATION_REQUIRED");
			expect(await f.snapshot()).toEqual(before);
		}
	);

	it("rejects caller-supplied attribution fields rather than accepting identity claims", () => {
		for (const claim of [
			{ createdSource: "web" },
			{ lastModifiedSource: "cli_agent" },
			{ source: "web" },
			{ agent: true },
			{ actor: "verified-human" },
			{ model: "claimed-model" },
		]) {
			expect(
				prepareExpenseCreateSchema.safeParse({ amount: 350, ...claim }).success
			).toBe(false);
			expect(
				prepareExpenseEditSchema.safeParse({
					expectedRevision: 1,
					expenseId: "synthetic-expense",
					note: "Correction",
					...claim,
				}).success
			).toBe(false);
		}
	});
});
