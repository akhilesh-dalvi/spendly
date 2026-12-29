import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import { type McpScope, READ_SCOPE, WRITE_SCOPE } from "./config";
import { cycleCopyRefs } from "./cycleCopies";
import {
	type CycleCopyInput,
	compactCycleCopyReceipt,
	cycleCopyBatchResultSchema,
	cycleCopyReceiptSchema,
	cycleCopyResultSchema,
} from "./cycleCopyContracts";
import { sha256 } from "./oauth";
import { legacyPermissions } from "./permissionContracts";

// Fictional local records, real native/MCP handlers. No live host or financial writes.
// convex-test's relative HTTP fetch uses this synthetic origin.
const RESOURCE = "https://some.convex.site/mcp";
const WEB = "https://spendly.test";
const ISSUER = "https://clerk.test";
const operationId = (index = 0) => index.toString().padStart(43, "p");
const fixture = async () => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", WEB);
	vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", ISSUER);
	for (const flag of [
		"CYCLE_READS",
		"CYCLE_WRITES",
		"CATEGORY_READS",
		"CATEGORY_WRITES",
		"EXPENSE_READS",
		"ACCOUNT_READS",
		"TAG_READS",
		"REPORTS",
		"CYCLE_COPY",
	]) {
		vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, "true");
	}
	const t = convexTest(schema, modules);
	const token = "p".repeat(43);
	const scopes: McpScope[] = [READ_SCOPE, WRITE_SCOPE];
	const ids = await t.run(async ({ db }) => {
		const userId = await db.insert("users", {
			clerkId: "plan-copy-owner",
			createdAt: 1,
			currency: "INR",
			email: "owner@example.test",
		});
		const clientId = await db.insert("mcp_oauth_clients", {
			clientHash: "plan-copy",
			createdAt: 1,
			name: "Fixture",
			redirectUris: ["https://client.test/callback"],
		});
		const connectionId = await db.insert("mcp_connections", {
			clientId,
			createdAt: Date.now(),
			expiresAt: Date.now() + 600_000,
			permissions: { ...legacyPermissions(scopes), editRecords: false },
			rateCount: 0,
			rateWindowStart: Date.now(),
			resource: RESOURCE,
			scopes,
			userId,
		});
		await db.insert("mcp_oauth_tokens", {
			connectionId,
			expiresAt: Date.now() + 600_000,
			kind: "access",
			scopes,
			tokenHash: await sha256(token),
		});
		const accountTypeId = await db.insert("account_types", {
			balanceNature: "asset",
			createdAt: 1,
			name: "Cash",
			normalizedName: "cash",
			order: 0,
			userId,
		});
		const accountId = await db.insert("accounts", {
			accountTypeId,
			createdAt: 1,
			currency: "INR",
			currentBalance: 1000,
			name: "Cash",
			startingBalance: 1000,
			userId,
		});
		await db.patch(userId, { defaultAccountId: accountId });
		await db.insert("account_transactions", {
			accountId,
			amount: 1000,
			balanceAfter: 1000,
			createdAt: 1,
			currencySnapshot: "INR",
			date: "2026-03-15",
			type: "opening_balance",
			userId,
		});
		return { accountId, connectionId, userId };
	});
	const native = t.withIdentity({
		azp: WEB,
		issuer: ISSUER,
		subject: "plan-copy-owner",
	});
	const source = await native.mutation(api.cycles.create, {
		endDate: "2026-04-12",
		name: "First pay period",
		startDate: "2026-03-15",
	});
	const type = await native.mutation(api.categories.createType, {
		color: "#112233",
		name: "Needs",
	});
	if (!type) {
		throw new Error("Missing source type fixture");
	}
	const groceries = await native.mutation(api.categories.create, {
		categoryTypeId: type._id,
		cycleId: source._id,
		icon: "🥕",
		isHidden: true,
		name: "Groceries",
		order: 7,
		plannedAmount: 5000,
	});
	const travel = await native.mutation(api.categories.create, {
		cycleId: source._id,
		icon: "🚆",
		name: "Travel",
		order: 2,
		plannedAmount: 2000,
	});
	const unselected = await native.mutation(api.categories.create, {
		cycleId: source._id,
		name: "Unselected legacy plan",
		plannedAmount: 123,
	});
	if (!(groceries && travel && unselected)) {
		throw new Error("Missing source category fixture");
	}
	await t.run(async ({ db }) => {
		await db.patch(unselected._id, { planCurrencySnapshot: undefined });
		await db.insert("expenses", {
			amount: 350,
			categoryId: groceries._id,
			createdAt: 1,
			currencySnapshot: "INR",
			cycleId: source._id,
			date: "2026-03-20",
			spentOn: "Fictional groceries",
			userId: ids.userId,
		});
	});
	const credential = { resource: RESOURCE, tokenHash: await sha256(token) };
	const input: CycleCopyInput = {
		copyPlans: true,
		currency: "INR",
		endDate: "2026-05-10",
		name: "Next pay period",
		overrides: [{ plannedAmount: 5500, sourceCategoryId: groceries._id }],
		selection: { categoryIds: [travel._id, groceries._id], mode: "subset" },
		sourceCycleId: source._id,
		startDate: "2026-04-12",
	};
	const state = async () =>
		await t.run(async ({ db }) => ({
			accounts: await db.query("accounts").collect(),
			accountTypes: await db.query("account_types").collect(),
			categories: await db.query("categories").collect(),
			cycles: await db.query("expense_cycles").collect(),
			expenses: await db.query("expenses").collect(),
			ledger: await db.query("account_transactions").collect(),
			transfers: await db.query("account_transfers").collect(),
			types: await db.query("category_types").collect(),
			users: await db.query("users").collect(),
		}));
	const records = async () =>
		await t.run(async ({ db }) => ({
			audits: await db.query("mcp_audit").collect(),
			operations: await db.query("mcp_cycle_copy_operations").collect(),
		}));
	const prepare = async (value = input, index = 0) =>
		await t.mutation(cycleCopyRefs.prepare, {
			...credential,
			input: value,
			operationId: operationId(index),
		});
	const commit = async (index = 0) =>
		await t.mutation(cycleCopyRefs.commit, {
			...credential,
			operationId: operationId(index),
		});
	const receipt = async (index = 0) =>
		await t.query(cycleCopyRefs.receipt, {
			...credential,
			operationId: operationId(index),
		});
	const connect = async () => {
		const client = new Client(
			{ name: "plan-copy-fixture", version: "1.0.0" },
			{
				supportedProtocolVersions: ["2025-11-25"],
				versionNegotiation: { mode: "legacy" },
			}
		);
		await client.connect(
			new StreamableHTTPClientTransport(new URL(RESOURCE), {
				fetch: async (url, init) => {
					const parsed = new URL(url);
					return await t.fetch(parsed.pathname + parsed.search, init);
				},
				requestInit: { headers: { Authorization: `Bearer ${token}` } },
			})
		);
		return client;
	};
	return {
		...ids,
		commit,
		connect,
		groceries,
		input,
		native,
		prepare,
		receipt,
		records,
		source,
		state,
		t,
		travel,
		type,
		unselected,
	};
};

type Fixture = Awaited<ReturnType<typeof fixture>>;
const editNativePlan = async (
	f: Fixture,
	surface: "web" | "cli",
	categoryId: Id<"categories">,
	plannedAmount: number
) => {
	if (surface === "web") {
		await f.native.mutation(api.categories.update, {
			id: categoryId,
			plannedAmount,
		});
		return;
	}
	const fields = { categoryId, plannedAmount };
	const preview = await f.native.query(
		api.cli.v1.resources.previewCategoryEdit,
		fields
	);
	await f.native.mutation(api.cli.v1.resources.editCategory, {
		...fields,
		expectedEditSnapshot: preview.editSnapshot,
		idempotencyKey: `f050-edit-${categoryId}`,
	});
};

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

describe("F052 individual copied-plan clearing", () => {
	it("clears only new Travel over SDK/HTTP, retaining its category/type and recovering the same operation without duplicates", async () => {
		const f = await fixture();
		await f.native.mutation(api.categories.update, {
			categoryTypeId: f.type._id,
			id: f.travel._id,
			isHidden: true,
		});
		const before = await f.state();
		const client = await f.connect();
		try {
			const prepared = cycleCopyReceiptSchema.parse(
				(
					await client.callTool({
						arguments: {
							...f.input,
							overrides: [
								{ plannedAmount: null, sourceCategoryId: f.travel._id },
							],
						},
						name: "spendly_prepare_cycle_copy",
					})
				).structuredContent
			);
			expect(prepared.proposal.categories).toEqual([
				{
					icon: "🚆",
					isHidden: true,
					name: "Travel",
					order: 2,
					planCurrencySnapshot: null,
					plannedAmount: null,
					revision: 1,
					sourceCategoryId: f.travel._id,
					type: { id: f.type._id, name: "Needs" },
				},
				{
					icon: "🥕",
					isHidden: true,
					name: "Groceries",
					order: 7,
					planCurrencySnapshot: "INR",
					plannedAmount: 5000,
					revision: 1,
					sourceCategoryId: f.groceries._id,
					type: { id: f.type._id, name: "Needs" },
				},
			]);
			expect(await f.state()).toEqual(before);
			const commitArgs = { operationIds: [prepared.operationId] };
			// Ignore the first reply as if the host lost it; recover this same ID.
			await client.callTool({
				arguments: commitArgs,
				name: "spendly_commit_cycle_copies",
			});
			const saved = cycleCopyReceiptSchema.parse(
				(
					await client.callTool({
						arguments: { operationId: prepared.operationId },
						name: "spendly_cycle_copy_status",
					})
				).structuredContent
			);
			expect(saved.state).toBe("committed");
			expect(saved.proposal).toEqual(prepared.proposal);
			expect(saved.result?.copiedCount).toBe(2);
			const after = await f.state();
			const copied = after.categories.filter(
				(row) => row.cycleId === saved.result?.cycleId
			);
			expect(copied).toHaveLength(2);
			expect(copied[0]).toMatchObject({
				categoryTypeId: f.type._id,
				icon: "🚆",
				isHidden: true,
				name: "Travel",
				order: 2,
				revision: 1,
			});
			expect(copied[0]).not.toHaveProperty("plannedAmount");
			expect(copied[0]).not.toHaveProperty("planCurrencySnapshot");
			expect(copied[1]).toMatchObject({
				categoryTypeId: f.type._id,
				name: "Groceries",
				planCurrencySnapshot: "INR",
				plannedAmount: 5000,
			});
			expect(after.cycles).toHaveLength(before.cycles.length + 1);
			expect({
				...after,
				categories: after.categories.filter(
					(row) => row.cycleId !== saved.result?.cycleId
				),
				cycles: after.cycles.filter((row) => row._id !== saved.result?.cycleId),
			}).toEqual(before);
			const replay = cycleCopyBatchResultSchema.parse(
				(
					await client.callTool({
						arguments: commitArgs,
						name: "spendly_commit_cycle_copies",
					})
				).structuredContent
			);
			expect(replay.results).toEqual([compactCycleCopyReceipt(saved)]);
			expect(await f.state()).toEqual(after);
			expect((await f.records()).operations).toHaveLength(1);
			expect((await f.records()).audits.map((row) => row.outcome)).toEqual([
				"prepared",
				"committed",
			]);
		} finally {
			await client.close();
		}
	});

	it("atomically clears, inherits and overrides different plans, rolling back a post-write failure before same-ID recovery", async () => {
		const f = await fixture();
		const extra = await f.native.mutation(api.categories.create, {
			cycleId: f.source._id,
			name: "Emergency fund",
			plannedAmount: 700,
		});
		if (!extra) {
			throw new Error("Missing mixed-plan fixture");
		}
		await f.prepare({
			...f.input,
			overrides: [
				{ plannedAmount: null, sourceCategoryId: f.travel._id },
				{ plannedAmount: 750.25, sourceCategoryId: extra._id },
			],
			selection: {
				categoryIds: [f.travel._id, f.groceries._id, extra._id],
				mode: "subset",
			},
		});
		const before = await f.state();
		const records = await f.records();
		vi.spyOn(cycleCopyResultSchema, "parse").mockImplementationOnce(() => {
			throw new Error("F052 post-write failure");
		});
		await expect(f.commit()).rejects.toThrow("F052 post-write failure");
		expect(await f.state()).toEqual(before);
		expect(await f.records()).toEqual(records);
		expect((await f.receipt()).state).toBe("prepared");
		const saved = cycleCopyReceiptSchema.parse(await f.commit());
		expect(saved.proposal.categories.map((row) => row.plannedAmount)).toEqual([
			null,
			5000,
			750.25,
		]);
		const after = await f.state();
		expect(
			after.categories
				.filter((row) => row.cycleId === saved.result?.cycleId)
				.map((row) => [row.name, row.plannedAmount, row.planCurrencySnapshot])
		).toEqual([
			["Travel", undefined, undefined],
			["Groceries", 5000, "INR"],
			["Emergency fund", 750.25, "INR"],
		]);
		expect({
			...after,
			categories: after.categories.filter(
				(row) => row.cycleId !== saved.result?.cycleId
			),
			cycles: after.cycles.filter((row) => row._id !== saved.result?.cycleId),
		}).toEqual(before);
		expect(await f.commit()).toEqual(saved);
		expect(await f.receipt()).toEqual(saved);
		expect(await f.state()).toEqual(after);
		expect(after.cycles).toHaveLength(before.cycles.length + 1);
		expect((await f.records()).operations).toHaveLength(1);
	});

	it.each(["web", "cli"] as const)(
		"clears Travel through the real %s create contract using an override entry without an amount",
		async (surface) => {
			const f = await fixture();
			const before = await f.state();
			// Native clear is an entry { id }, unlike MCP's explicit null amount.
			const input = {
				categoryPlannedOverrides: [{ id: f.travel._id }],
				copyCategoryIds: [f.travel._id, f.groceries._id],
				copyFromCycleId: f.source._id,
				includePlannedAmounts: true,
				name: f.input.name,
				startDate: f.input.startDate,
			};
			let cycleId: string;
			if (surface === "web") {
				cycleId = (
					await f.native.mutation(api.cycles.create, {
						...input,
						endDate: f.input.endDate,
					})
				)._id;
			} else {
				const fields = { ...input, endDateExclusive: f.input.endDate };
				const preview = await f.native.query(
					api.cli.v1.cycles.previewCreate,
					fields
				);
				expect(preview.copiedCategories).toEqual([
					{
						name: "Travel",
						plannedAmount: null,
						sourceCategoryId: f.travel._id,
					},
					{
						name: "Groceries",
						planCurrencySnapshot: "INR",
						plannedAmount: 5000,
						sourceCategoryId: f.groceries._id,
					},
				]);
				expect(await f.state()).toEqual(before);
				const args = {
					...fields,
					expectedCopySnapshot: preview.copySnapshot,
					idempotencyKey: "f052-native-clear",
				};
				const created = await f.native.mutation(api.cli.v1.cycles.create, args);
				cycleId = created.cycle.id;
				expect(await f.native.mutation(api.cli.v1.cycles.create, args)).toEqual(
					created
				);
			}
			const after = await f.state();
			const copied = after.categories.filter((row) => row.cycleId === cycleId);
			expect(
				copied.map((row) => [
					row.name,
					row.plannedAmount,
					row.planCurrencySnapshot,
				])
			).toEqual([
				["Travel", undefined, undefined],
				["Groceries", 5000, "INR"],
			]);
			expect(after.cycles).toHaveLength(before.cycles.length + 1);
			expect({
				...after,
				categories: after.categories.filter((row) => row.cycleId !== cycleId),
				cycles: after.cycles.filter((row) => row._id !== cycleId),
			}).toEqual(before);
		}
	);

	it.each([
		[undefined, 2000, "MONEY_CURRENCY_UNKNOWN"],
		["XXX", 2000, "MONEY_CURRENCY_UNSUPPORTED"],
		["USD", 2000, "MONEY_CURRENCY_MISMATCH"],
		["INR", 0.001, "MONEY_PRECISION_INVALID"],
		["INR", -1, "MONEY_AMOUNT_INVALID"],
		["INR", Number.MAX_SAFE_INTEGER, "MONEY_AMOUNT_UNSAFE"],
	] as const)(
		"does not bypass copied-source validation with null: %s/%s",
		async (currency, amount, error) => {
			const f = await fixture();
			await f.t.run(async ({ db }) => {
				await db.patch(f.travel._id, {
					planCurrencySnapshot: currency,
					plannedAmount: amount,
				});
			});
			const before = await f.state();
			await expect(
				f.prepare({
					...f.input,
					overrides: [{ plannedAmount: null, sourceCategoryId: f.travel._id }],
				})
			).rejects.toThrow(error);
			expect(await f.state()).toEqual(before);
			expect(await f.records()).toEqual({ audits: [], operations: [] });
		}
	);

	it("allows ordinary planless creation without source-money copying or invented units, retaining both categories and unknown source history", async () => {
		const f = await fixture();
		await f.t.run(async ({ db }) => {
			await db.patch(f.travel._id, { planCurrencySnapshot: undefined });
			await db.patch(f.userId, { currency: undefined });
		});
		const before = await f.state();
		const prepared = await f.prepare({
			...f.input,
			copyPlans: false,
			currency: undefined,
			overrides: [{ plannedAmount: null, sourceCategoryId: f.travel._id }],
		});
		expect(prepared.proposal).toMatchObject({
			currency: null,
			currencySource: "none",
		});
		expect(
			prepared.proposal.categories.map((row) => [
				row.plannedAmount,
				row.planCurrencySnapshot,
			])
		).toEqual([
			[null, null],
			[null, null],
		]);
		const saved = cycleCopyReceiptSchema.parse(await f.commit());
		const after = await f.state();
		const copied = after.categories.filter(
			(row) => row.cycleId === saved.result?.cycleId
		);
		expect(copied).toHaveLength(2);
		for (const row of copied) {
			expect(row).not.toHaveProperty("plannedAmount");
			expect(row).not.toHaveProperty("planCurrencySnapshot");
		}
		expect({
			...after,
			categories: after.categories.filter(
				(row) => row.cycleId !== saved.result?.cycleId
			),
			cycles: after.cycles.filter((row) => row._id !== saved.result?.cycleId),
		}).toEqual(before);
	});

	it("clears a recorded zero source plan to absence rather than carrying its amount or currency into the new category", async () => {
		const f = await fixture();
		await editNativePlan(f, "web", f.travel._id, 0);
		const before = await f.state();
		await f.prepare({
			...f.input,
			overrides: [{ plannedAmount: null, sourceCategoryId: f.travel._id }],
		});
		const saved = cycleCopyReceiptSchema.parse(await f.commit());
		const after = await f.state();
		const cleared = after.categories.find(
			(row) => row.cycleId === saved.result?.cycleId && row.name === "Travel"
		);
		expect(cleared).toBeDefined();
		expect(cleared).not.toHaveProperty("plannedAmount");
		expect(cleared).not.toHaveProperty("planCurrencySnapshot");
		expect(after.categories.find((row) => row._id === f.travel._id)).toEqual(
			before.categories.find((row) => row._id === f.travel._id)
		);
		expect(
			after.categories.find((row) => row._id === f.travel._id)
		).toMatchObject({ planCurrencySnapshot: "INR", plannedAmount: 0 });
	});

	it.each(["web", "cli"] as const)(
		"binds the cleared source plan even when a real %s edit leaves the destination proposal unchanged",
		async (surface) => {
			const f = await fixture();
			const input = {
				...f.input,
				overrides: [{ plannedAmount: null, sourceCategoryId: f.travel._id }],
			};
			const prepared = await f.prepare(input);
			await editNativePlan(f, surface, f.travel._id, 2500);
			const before = await f.state();
			const failed = await f.commit();
			expect(failed).toMatchObject({
				errorCode: "REVISION_CONFLICT",
				result: null,
				state: "failed",
			});
			expect(await f.state()).toEqual(before);
			expect(await f.commit()).toEqual(failed);
			expect(await f.receipt()).toEqual(failed);
			const fresh = await f.prepare(input, 1);
			expect(fresh.proposal).toEqual(prepared.proposal);
			const saved = cycleCopyReceiptSchema.parse(await f.commit(1));
			expect(saved.state).toBe("committed");
			const after = await f.state();
			expect(
				after.categories.find((row) => row._id === f.travel._id)?.plannedAmount
			).toBe(2500);
			const cleared = after.categories.find(
				(row) => row.cycleId === saved.result?.cycleId && row.name === "Travel"
			);
			expect(cleared).toBeDefined();
			expect(cleared).not.toHaveProperty("plannedAmount");
			expect(cleared).not.toHaveProperty("planCurrencySnapshot");
		}
	);
});

describe("F050 next-cycle plan intent", () => {
	it("copies selected native plans over SDK/HTTP, overrides Groceries only, and recovers a dropped response without new records", async () => {
		const f = await fixture();
		const before = await f.state();
		const client = await f.connect();
		try {
			const prepared = cycleCopyReceiptSchema.parse(
				(
					await client.callTool({
						arguments: f.input,
						name: "spendly_prepare_cycle_copy",
					})
				).structuredContent
			);
			expect(prepared.proposal).toMatchObject({
				copyPlans: true,
				currency: "INR",
				currencySource: "explicit",
				destination: {
					endDate: "2026-05-10",
					name: "Next pay period",
					startDate: "2026-04-12",
				},
				sourceCycle: {
					endDate: "2026-04-12",
					id: f.source._id,
					name: "First pay period",
					startDate: "2026-03-15",
				},
			});
			expect(prepared.proposal.categories).toEqual([
				{
					icon: "🚆",
					isHidden: false,
					name: "Travel",
					order: 2,
					planCurrencySnapshot: "INR",
					plannedAmount: 2000,
					revision: 1,
					sourceCategoryId: f.travel._id,
					type: null,
				},
				{
					icon: "🥕",
					isHidden: true,
					name: "Groceries",
					order: 7,
					planCurrencySnapshot: "INR",
					plannedAmount: 5500,
					revision: 1,
					sourceCategoryId: f.groceries._id,
					type: { id: f.type._id, name: "Needs" },
				},
			]);
			expect(await f.state()).toEqual(before);
			const commitArgs = { operationIds: [prepared.operationId] };
			// The client loses the first response; status must recover that SAME identity.
			await client.callTool({
				arguments: commitArgs,
				name: "spendly_commit_cycle_copies",
			});
			const saved = cycleCopyReceiptSchema.parse(
				(
					await client.callTool({
						arguments: { operationId: prepared.operationId },
						name: "spendly_cycle_copy_status",
					})
				).structuredContent
			);
			expect(saved.state).toBe("committed");
			expect(saved.result?.copiedCount).toBe(2);
			expect(saved.proposal).toEqual(prepared.proposal);
			const after = await f.state();
			expect(after.cycles).toHaveLength(before.cycles.length + 1);
			expect(after.categories).toHaveLength(before.categories.length + 2);
			expect(
				after.cycles.find((row) => row._id === saved.result?.cycleId)
			).toMatchObject({ ...prepared.proposal.destination, revision: 1 });
			for (const mapping of saved.result?.categoryMappings ?? []) {
				const proposal = prepared.proposal.categories.find(
					(row) => row.sourceCategoryId === mapping.sourceCategoryId
				);
				const created = after.categories.find(
					(row) => row._id === mapping.categoryId
				);
				expect(created?.categoryTypeId).toBe(proposal?.type?.id);
				expect(created).toMatchObject({
					cycleId: saved.result?.cycleId,
					icon: proposal?.icon,
					isHidden: proposal?.isHidden,
					name: proposal?.name,
					order: proposal?.order,
					planCurrencySnapshot: "INR",
					plannedAmount: proposal?.plannedAmount,
					revision: 1,
				});
			}
			expect({
				...after,
				categories: after.categories.filter(
					(row) => row.cycleId !== saved.result?.cycleId
				),
				cycles: after.cycles.filter((row) => row._id !== saved.result?.cycleId),
			}).toEqual(before);
			const replay = cycleCopyBatchResultSchema.parse(
				(
					await client.callTool({
						arguments: commitArgs,
						name: "spendly_commit_cycle_copies",
					})
				).structuredContent
			);
			expect(replay.results).toEqual([compactCycleCopyReceipt(saved)]);
			expect(await f.state()).toEqual(after);
			expect((await f.records()).operations).toHaveLength(1);
			expect((await f.records()).audits.map((row) => row.outcome)).toEqual([
				"prepared",
				"committed",
			]);
		} finally {
			await client.close();
		}
	});

	it.each([
		{ copyPlans: true, groceries: 5000, override: undefined, travel: 2000 },
		{ copyPlans: true, groceries: 0, override: 0, travel: 2000 },
		{ copyPlans: false, groceries: 5500, override: 5500, travel: null },
		{ copyPlans: undefined, groceries: 5500, override: 5500, travel: null },
	])(
		"preserves omitted versus explicit override intent: %j",
		async (testCase) => {
			const f = await fixture();
			const prepared = await f.prepare({
				...f.input,
				copyPlans: testCase.copyPlans,
				overrides: [
					{
						plannedAmount: testCase.override,
						sourceCategoryId: f.groceries._id,
					},
				],
			});
			expect(
				prepared.proposal.categories.map((row) => row.plannedAmount)
			).toEqual([testCase.travel, testCase.groceries]);
			const saved = cycleCopyReceiptSchema.parse(await f.commit());
			const categories = (await f.state()).categories.filter(
				(row) => row.cycleId === saved.result?.cycleId
			);
			expect(
				categories.map((row) => [row.name, row.plannedAmount ?? null])
			).toEqual([
				["Travel", testCase.travel],
				["Groceries", testCase.groceries],
			]);
			expect(
				categories.find((row) => row.name === "Travel")?.planCurrencySnapshot
			).toBe(testCase.travel === null ? undefined : "INR");
		}
	);

	it("copies unset and recorded zero source plans distinctly, without manufacturing a plan unit for unset", async () => {
		const f = await fixture();
		await f.t.run(async ({ db }) => {
			await db.patch(f.travel._id, {
				planCurrencySnapshot: undefined,
				plannedAmount: undefined,
			});
		});
		await editNativePlan(f, "web", f.groceries._id, 0);
		await f.prepare({ ...f.input, overrides: [] });
		const saved = cycleCopyReceiptSchema.parse(await f.commit());
		expect(
			saved.proposal.categories.map((row) => [
				row.plannedAmount,
				row.planCurrencySnapshot,
			])
		).toEqual([
			[null, null],
			[0, "INR"],
		]);
		expect(
			(await f.state()).categories
				.filter((row) => row.cycleId === saved.result?.cycleId)
				.map((row) => [row.plannedAmount, row.planCurrencySnapshot])
		).toEqual([
			[undefined, undefined],
			[0, "INR"],
		]);
	});

	it.each([
		{ amount: 5500.25, currency: "INR" },
		{ amount: 5500, currency: "JPY" },
	] as const)(
		"records an exact new $currency override without copying/relabeling INR source money",
		async ({ currency, amount }) => {
			const f = await fixture();
			await f.prepare({
				...f.input,
				copyPlans: false,
				currency,
				overrides: [
					{
						currency,
						plannedAmount: amount,
						sourceCategoryId: f.groceries._id,
					},
				],
			});
			const saved = cycleCopyReceiptSchema.parse(await f.commit());
			expect(saved.proposal.categories[1]).toMatchObject({
				planCurrencySnapshot: currency,
				plannedAmount: amount,
			});
			const after = await f.state();
			expect(
				after.categories.find(
					(row) =>
						row.cycleId === saved.result?.cycleId && row.name === "Groceries"
				)
			).toMatchObject({
				planCurrencySnapshot: currency,
				plannedAmount: amount,
			});
			expect(
				after.categories.find((row) => row._id === f.groceries._id)
			).toMatchObject({ planCurrencySnapshot: "INR", plannedAmount: 5000 });
		}
	);

	it("does not promote an actual cycle-report owner declaration to historical plan-copy evidence", async () => {
		const f = await fixture();
		await f.t.run(async ({ db }) => {
			await db.patch(f.groceries._id, { planCurrencySnapshot: undefined });
		});
		const review = await f.native.query(api.mcp.cycleMoneyReview.get, {
			cycleId: f.source._id,
		});
		await f.native.mutation(api.mcp.cycleMoneyReview.confirm, {
			currency: "INR",
			cycleId: f.source._id,
			snapshotHash: review.snapshotHash,
		});
		expect(
			(
				await f.native.query(api.mcp.cycleMoneyReview.get, {
					cycleId: f.source._id,
				})
			).confirmation
		).toMatchObject({ currency: "INR", planCount: 2 });
		const before = await f.state();
		await expect(f.prepare()).rejects.toThrow("MONEY_CURRENCY_UNKNOWN");
		expect(await f.state()).toEqual(before);
		expect(await f.records()).toEqual({ audits: [], operations: [] });
		await f.prepare({ ...f.input, copyPlans: false });
		const saved = cycleCopyReceiptSchema.parse(await f.commit());
		expect(saved.proposal.categories.map((row) => row.plannedAmount)).toEqual([
			null,
			5500,
		]);
		expect(
			(await f.state()).categories.find((row) => row._id === f.groceries._id)
				?.planCurrencySnapshot
		).toBeUndefined();
	});

	it("does not infer a zero legacy plan's currency from explicit destination currency or today's preference", async () => {
		const f = await fixture();
		await f.t.run(async ({ db }) => {
			await db.patch(f.groceries._id, {
				planCurrencySnapshot: undefined,
				plannedAmount: 0,
			});
		});
		const before = await f.state();
		await expect(f.prepare()).rejects.toThrow("MONEY_CURRENCY_UNKNOWN");
		expect(await f.state()).toEqual(before);
	});
});

describe("F050 native creation contract", () => {
	it.each([
		{ preference: "INR", surface: "web" },
		{ preference: "INR", surface: "cli" },
		{ preference: "USD", surface: "web" },
		{ preference: "USD", surface: "cli" },
	] as const)(
		"creates through $surface with $preference preference, preserving source money rather than relabeling history",
		async ({ surface, preference }) => {
			const f = await fixture();
			await f.t.run(async ({ db }) => {
				await db.patch(f.userId, { currency: preference });
			});
			const before = await f.state();
			const input = {
				categoryPlannedOverrides: [
					{ id: f.groceries._id, plannedAmount: 5500 },
				],
				copyCategoryIds: [f.travel._id, f.groceries._id],
				copyFromCycleId: f.source._id,
				includePlannedAmounts: true,
				name: f.input.name,
				startDate: f.input.startDate,
			};
			let cycleId: string;
			if (surface === "web") {
				const created = await f.native.mutation(api.cycles.create, {
					...input,
					endDate: f.input.endDate,
				});
				cycleId = created._id;
			} else {
				const fields = { ...input, endDateExclusive: f.input.endDate };
				const preview = await f.native.query(
					api.cli.v1.cycles.previewCreate,
					fields
				);
				expect(await f.state()).toEqual(before);
				expect(preview.copiedCategories).toEqual([
					{
						name: "Travel",
						plannedAmount: 2000,
						...(preference === "INR" ? { planCurrencySnapshot: "INR" } : {}),
						sourceCategoryId: f.travel._id,
					},
					{
						name: "Groceries",
						planCurrencySnapshot: preference,
						plannedAmount: 5500,
						sourceCategoryId: f.groceries._id,
					},
				]);
				const args = {
					...fields,
					expectedCopySnapshot: preview.copySnapshot,
					idempotencyKey: "f050-native-copy",
				};
				const created = await f.native.mutation(api.cli.v1.cycles.create, args);
				cycleId = created.cycle.id;
				expect(await f.native.mutation(api.cli.v1.cycles.create, args)).toEqual(
					created
				);
			}
			const after = await f.state();
			expect(after.cycles).toHaveLength(before.cycles.length + 1);
			expect(after.categories).toHaveLength(before.categories.length + 2);
			expect(after.cycles.find((row) => row._id === cycleId)).toMatchObject({
				endDate: "2026-05-10",
				name: "Next pay period",
				startDate: "2026-04-12",
			});
			const copied = after.categories.filter((row) => row.cycleId === cycleId);
			expect(
				copied.map((row) => [
					row.name,
					row.plannedAmount,
					row.planCurrencySnapshot,
				])
			).toEqual([
				["Travel", 2000, preference === "INR" ? "INR" : undefined],
				["Groceries", 5500, preference],
			]);
			expect(copied[1]).toMatchObject({
				categoryTypeId: f.type._id,
				icon: "🥕",
				isHidden: true,
				order: 7,
			});
			expect({
				...after,
				categories: after.categories.filter((row) => row.cycleId !== cycleId),
				cycles: after.cycles.filter((row) => row._id !== cycleId),
			}).toEqual(before);
			if (preference === "USD") {
				// Native labels follow preference, but unchanged inherited money has no
				// compatible new snapshot. It is NOT now a verified 2,000 USD plan.
				await expect(
					f.prepare({
						...f.input,
						currency: "USD",
						endDate: "2026-06-07",
						overrides: [],
						selection: { mode: "all" },
						sourceCycleId: cycleId,
						startDate: "2026-05-10",
					})
				).rejects.toThrow("MONEY_CURRENCY_UNKNOWN");
				expect(await f.state()).toEqual(after);
			}
		}
	);
});

describe("F050 native freshness and create authority", () => {
	it.each([
		{ selected: "overridden", surface: "web" },
		{ selected: "overridden", surface: "cli" },
		{ selected: "preserved", surface: "web" },
		{ selected: "preserved", surface: "cli" },
	] as const)(
		"rejects a stale $selected plan after a real $surface edit, then requires a fresh decision",
		async ({ surface, selected }) => {
			const f = await fixture();
			await f.prepare();
			await editNativePlan(
				f,
				surface,
				selected === "overridden" ? f.groceries._id : f.travel._id,
				2500
			);
			const before = await f.state();
			const failed = await f.commit();
			expect(failed).toMatchObject({
				errorCode: "REVISION_CONFLICT",
				result: null,
				state: "failed",
			});
			expect(await f.state()).toEqual(before);
			expect(await f.receipt()).toEqual(failed);
			expect(await f.commit()).toEqual(failed);
			await f.prepare(f.input, 1);
			const saved = cycleCopyReceiptSchema.parse(await f.commit(1));
			expect(saved.proposal.categories.map((row) => row.plannedAmount)).toEqual(
				[selected === "preserved" ? 2500 : 2000, 5500]
			);
			expect(
				(await f.state()).categories.find((row) => row._id === f.groceries._id)
					?.plannedAmount
			).toBe(selected === "overridden" ? 2500 : 5000);
		}
	);

	it.each(["web", "cli"] as const)(
		"rejects incompatible new %s source money after a changed preference, without silently converting it",
		async (surface) => {
			const f = await fixture();
			await f.prepare();
			await f.t.run(async ({ db }) => {
				await db.patch(f.userId, { currency: "USD" });
			});
			await editNativePlan(f, surface, f.travel._id, 2500);
			const before = await f.state();
			expect(
				before.categories.find((row) => row._id === f.travel._id)
			).toMatchObject({ planCurrencySnapshot: "USD", plannedAmount: 2500 });
			expect(await f.commit()).toMatchObject({
				errorCode: "MONEY_CURRENCY_MISMATCH",
				state: "failed",
			});
			await expect(f.prepare(f.input, 1)).rejects.toThrow(
				"MONEY_CURRENCY_MISMATCH"
			);
			expect(await f.state()).toEqual(before);
		}
	);

	it("rechecks create permission, not edit permission, when committing new plans", async () => {
		const f = await fixture();
		await f.prepare();
		await f.t.run(async ({ db }) => {
			await db.patch(f.connectionId, {
				permissions: {
					...legacyPermissions([READ_SCOPE, WRITE_SCOPE]),
					createRecords: false,
					editRecords: true,
				},
			});
		});
		const before = await f.state();
		const records = await f.records();
		await expect(f.prepare(f.input, 1)).rejects.toThrow(
			"WRITE_PERMISSION_REQUIRED"
		);
		await expect(f.commit()).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		expect((await f.receipt()).state).toBe("prepared");
		expect(await f.state()).toEqual(before);
		expect(await f.records()).toEqual(records);
		await f.t.run(async ({ db }) => {
			await db.patch(f.connectionId, {
				permissions: {
					...legacyPermissions([READ_SCOPE, WRITE_SCOPE]),
					editRecords: false,
				},
			});
		});
		expect((await f.commit()).state).toBe("committed");
	});

	it("rolls back all copied money and receipt/audit writes after a post-entity failure, then retries the same ID once", async () => {
		const f = await fixture();
		await f.prepare();
		const before = await f.state();
		const records = await f.records();
		vi.spyOn(cycleCopyResultSchema, "parse").mockImplementationOnce(() => {
			throw new Error("F050 post-write failure");
		});
		await expect(f.commit()).rejects.toThrow("F050 post-write failure");
		expect(await f.state()).toEqual(before);
		expect(await f.records()).toEqual(records);
		expect((await f.receipt()).state).toBe("prepared");
		const saved = cycleCopyReceiptSchema.parse(await f.commit());
		expect(saved.proposal.categories.map((row) => row.plannedAmount)).toEqual([
			2000, 5500,
		]);
		expect(await f.commit()).toEqual(saved);
		expect((await f.state()).cycles).toHaveLength(before.cycles.length + 1);
		expect((await f.state()).categories).toHaveLength(
			before.categories.length + 2
		);
	});
});
