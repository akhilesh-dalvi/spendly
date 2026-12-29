import { type FunctionArgs, makeFunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../_generated/api";
import { forEachSequential } from "../lib/async";
import schema from "../schema";
import { modules } from "../test.setup";
import { categoryReadRefs } from "./categoryReads";
import type { CycleMoneyReview } from "./cycleMoneyReviewContracts";
import { highImpactRefs } from "./highImpact";
import type { HighImpactApprovalView } from "./highImpactContracts";
import { reportRefs } from "./reports";

const getReview = makeFunctionReference<
	"query",
	{ cycleId: string },
	CycleMoneyReview
>("mcp/cycleMoneyReview:get");
const confirmReview = makeFunctionReference<
	"mutation",
	{ cycleId: string; currency: string; snapshotHash: string },
	{ confirmedAt: number; currency: string }
>("mcp/cycleMoneyReview:confirm");

const RESOURCE = "https://cycle-money.convex.site/mcp";
const WEB = "https://spendly.test";
const ISSUER = "https://clerk.test";
const fixture = async () => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", WEB);
	vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", ISSUER);
	for (const flag of [
		"CYCLE_READS",
		"EXPENSE_READS",
		"CATEGORY_READS",
		"ACCOUNT_READS",
		"TAG_READS",
		"REPORTS",
	]) {
		vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, "true");
	}
	const t = convexTest(schema, modules);
	const ids = await t.run(async ({ db }) => {
		const userId = await db.insert("users", {
			clerkId: "cycle-money-owner",
			createdAt: 1,
			currency: "USD",
			email: "owner@example.test",
			timezone: "Asia/Kolkata",
		});
		const cycleId = await db.insert("expense_cycles", {
			createdAt: 1,
			endDate: "2026-05-15",
			name: "Pay cycle",
			startDate: "2026-04-15",
			userId,
		});
		const categoryId = await db.insert("categories", {
			createdAt: 1,
			cycleId,
			name: "Plan",
			order: 0,
			plannedAmount: 10_000,
			userId,
		});
		const expenseId = await db.insert("expenses", {
			amount: 2000,
			categoryId,
			createdAt: 1,
			cycleId,
			date: "2026-04-20",
			spentOn: "Fictional purchase",
			userId,
		});
		const clientId = await db.insert("mcp_oauth_clients", {
			clientHash: "cycle-money-client",
			createdAt: 1,
			name: "Cycle reader",
			redirectUris: ["https://client.test/callback"],
		});
		const connectionId = await db.insert("mcp_connections", {
			clientId,
			createdAt: Date.now(),
			expiresAt: Date.now() + 86_400_000,
			rateCount: 0,
			rateWindowStart: Date.now(),
			resource: RESOURCE,
			scopes: ["spendly:read"],
			userId,
		});
		await db.insert("mcp_oauth_tokens", {
			connectionId,
			expiresAt: Date.now() + 86_400_000,
			kind: "access",
			scopes: ["spendly:read"],
			tokenHash: "a".repeat(64),
		});
		return { categoryId, connectionId, cycleId, expenseId, userId };
	});
	const web = t.withIdentity({
		azp: WEB,
		issuer: ISSUER,
		subject: "cycle-money-owner",
	});
	const args = {
		cycleId: ids.cycleId,
		referenceDate: "2026-05-05",
		resource: RESOURCE,
		tokenHash: "a".repeat(64),
	};
	return { ...ids, args, t, web };
};
const readAvailableCycle = async (
	f: Awaited<ReturnType<typeof fixture>>,
	input: FunctionArgs<typeof reportRefs.cycle>
) => {
	const report = await f.t.query(reportRefs.cycle, input);
	if ("code" in report) {
		throw new ConvexError(report);
	}
	return report;
};
afterEach(() => {
	vi.unstubAllEnvs();
	vi.useRealTimers();
});

it("returns cycle days and an owned review link, never money totals, for unlabelled history", async () => {
	const f = await fixture();
	// Recovery is an ordinary query result, never financial data in an exception.
	const result = await f.t.query(reportRefs.cycle, f.args);
	expect(result).toMatchObject({
		code: "MONEY_CURRENCY_UNKNOWN",
		cycleCurrencyReview: {
			coverage: { full: true },
			cycle: {
				daysRemaining: 10,
				endDate: "2026-05-15",
				id: f.cycleId,
				startDate: "2026-04-15",
			},
			missingExpenseCount: 1,
			missingPlanCount: 1,
			referenceDate: "2026-05-05",
			reviewUrl: `${WEB}/mcp/cycle-money/${f.cycleId}`,
		},
	});
	expect(result).not.toHaveProperty("totals");
});

it("lets the signed-in owner confirm INR for this cycle without rewriting its historical records", async () => {
	const f = await fixture();
	const original = await f.t.run(async ({ db }) => ({
		category: await db.get(f.categoryId),
		expense: await db.get(f.expenseId),
		user: await db.get(f.userId),
	}));
	const view = await f.web.query(getReview, { cycleId: f.cycleId });
	expect(view.rows).toEqual([
		expect.objectContaining({ amount: 2000, id: f.expenseId, kind: "expense" }),
		expect.objectContaining({ amount: 10_000, id: f.categoryId, kind: "plan" }),
	]);
	expect(view.recordedCurrencies).toEqual([]);
	expect(view.confirmation).toBeNull();
	const confirmation = await f.web.mutation(confirmReview, {
		currency: "INR",
		cycleId: f.cycleId,
		snapshotHash: view.snapshotHash,
	});
	expect(confirmation.currency).toBe("INR");
	const report = await readAvailableCycle(f, f.args);
	expect(report.totals.groups).toEqual([
		expect.objectContaining({
			currency: "INR",
			planned: 10_000,
			remaining: 8000,
			spent: 2000,
		}),
	]);
	expect(report.cycle.daysRemaining).toBe(10);
	expect(report.moneySource).toBe("persisted_snapshots_and_owner_confirmation");
	expect(report.ownerConfirmation).toMatchObject({
		currency: "INR",
		expenseCount: 1,
		planCount: 1,
	});
	expect(report.recentActivity[0].currencySource).toBe(
		"cycle_owner_confirmation"
	);
	expect(report.text).toContain("Owner-confirmed");
	expect(await f.web.query(getReview, { cycleId: f.cycleId })).toMatchObject({
		confirmation: { currency: "INR" },
	});
	expect(
		await f.t.run(async ({ db }) => ({
			category: await db.get(f.categoryId),
			expense: await db.get(f.expenseId),
			user: await db.get(f.userId),
		}))
	).toEqual(original);
});

it.each([
	{ identity: null, name: "anonymous" },
	{
		identity: {
			azp: "cli-client",
			issuer: ISSUER,
			subject: "cycle-money-owner",
		},
		name: "CLI",
	},
	{
		identity: {
			azp: WEB,
			issuer: "https://other.test",
			subject: "cycle-money-owner",
		},
		name: "wrong issuer",
	},
	{
		identity: { issuer: ISSUER, subject: "cycle-money-owner" },
		name: "missing browser origin",
	},
	{
		identity: { azp: WEB, issuer: ISSUER, subject: "missing-user" },
		name: "unprovisioned user",
	},
])("rejects $name review/confirmation callers", async ({ identity }) => {
	const f = await fixture();
	const caller = identity ? f.t.withIdentity(identity) : f.t;
	await expect(
		caller.query(getReview, { cycleId: f.cycleId })
	).rejects.toThrow();
	await expect(
		caller.mutation(confirmReview, {
			currency: "INR",
			cycleId: f.cycleId,
			snapshotHash: "a".repeat(64),
		})
	).rejects.toThrow();
	await expect(readAvailableCycle(f, f.args)).rejects.toThrow(
		"MONEY_CURRENCY_UNKNOWN"
	);
});

it("denies foreign cycles and caller-provided identity or bearer fields", async () => {
	const f = await fixture();
	const otherCycleId = await f.t.run(async ({ db }) => {
		const other = await db.insert("users", {
			clerkId: "other",
			createdAt: 1,
			email: "other@example.test",
		});
		return await db.insert("expense_cycles", {
			createdAt: 1,
			endDate: "2026-05-15",
			name: "Private cycle",
			startDate: "2026-04-15",
			userId: other,
		});
	});
	const view = await f.web.query(getReview, { cycleId: f.cycleId });
	await expect(
		f.web.query(getReview, { cycleId: otherCycleId })
	).rejects.toThrow("RESOURCE_NOT_FOUND");
	await expect(
		f.web.mutation(confirmReview, {
			currency: "INR",
			cycleId: otherCycleId,
			snapshotHash: view.snapshotHash,
		})
	).rejects.toThrow("RESOURCE_NOT_FOUND");
	await forEachSequential(
		[
			{ userId: f.userId },
			{ tokenHash: "a".repeat(64) },
			{ confirmed: true },
			{ currency: "INR" },
		],
		async (extra) => {
			await expect(
				f.web.query(getReview, { cycleId: f.cycleId, ...extra })
			).rejects.toThrow();
		}
	);
	await forEachSequential(
		[{ userId: f.userId }, { tokenHash: "a".repeat(64) }, { confirmed: true }],
		async (extra) => {
			await expect(
				f.web.mutation(confirmReview, {
					currency: "INR",
					cycleId: f.cycleId,
					snapshotHash: view.snapshotHash,
					...extra,
				})
			).rejects.toThrow();
		}
	);
});

it.each(["web-expense", "cli-expense", "web-plan", "cli-plan", "new-expense"])(
	"requires renewed review after a %s change and rejects the stale page",
	async (change) => {
		const f = await fixture();
		const view = await f.web.query(getReview, { cycleId: f.cycleId });
		const request = {
			currency: "INR",
			cycleId: f.cycleId,
			snapshotHash: view.snapshotHash,
		};
		await f.web.mutation(confirmReview, request);
		if (change === "web-expense") {
			await f.web.mutation(api.expenses.update, {
				amount: 2100,
				id: f.expenseId,
			});
		} else if (change === "cli-expense") {
			await f.web.mutation(api.cli.v1.expenses.update, {
				amount: 2100,
				expectedRevision: 1,
				expenseId: f.expenseId,
				idempotencyKey: "f001-cli-edit",
			});
		} else if (change === "web-plan") {
			await f.web.mutation(api.categories.update, {
				id: f.categoryId,
				plannedAmount: 11_000,
			});
		} else if (change === "cli-plan") {
			const fields = { categoryId: f.categoryId, plannedAmount: 11_000 };
			const preview = await f.web.query(
				api.cli.v1.resources.previewCategoryEdit,
				fields
			);
			await f.web.mutation(api.cli.v1.resources.editCategory, {
				...fields,
				expectedEditSnapshot: preview.editSnapshot,
				idempotencyKey: "f001-cli-plan",
			});
		} else {
			await f.web.mutation(api.expenses.create, {
				accountId: null,
				amount: 10,
				date: "2026-05-05",
			});
		}
		await expect(f.web.mutation(confirmReview, request)).rejects.toThrow(
			"REVISION_CONFLICT"
		);
		await expect(readAvailableCycle(f, f.args)).rejects.toThrow(
			"MONEY_CURRENCY_UNKNOWN"
		);
		const fresh = await f.web.query(getReview, { cycleId: f.cycleId });
		expect(fresh.confirmation).toBeNull();
		await f.web.mutation(confirmReview, {
			...request,
			snapshotHash: fresh.snapshotHash,
		});
		const reviewed = await readAvailableCycle(f, f.args);
		expect(reviewed.ownerConfirmation?.currency).toBe("INR");
		const expenseBudget =
			change === "new-expense"
				? { planned: 10_000, remaining: 8000, spent: 2000 }
				: { planned: 10_000, remaining: 7900, spent: 2100 };
		// A replacement plan records today's USD for the NEW amount. The old
		// expense remains owner-reviewed INR: there is no cross-currency remainder.
		const groups = change.endsWith("-plan")
			? [
					{ currency: "INR", planned: null, remaining: null, spent: 2000 },
					{ currency: "USD", planned: 11_000, remaining: 11_000, spent: 0 },
				]
			: [{ currency: "INR", ...expenseBudget }];
		expect(reviewed.rows.find((row) => row.key === f.categoryId)).toMatchObject(
			{
				metrics: { groups },
				sourceCategoryIds: [f.categoryId],
			}
		);
	}
);

const confirm = async (
	f: Awaited<ReturnType<typeof fixture>>,
	currency = "INR"
) => {
	const view = await f.web.query(getReview, { cycleId: f.cycleId });
	const request = {
		currency,
		cycleId: f.cycleId,
		snapshotHash: view.snapshotHash,
	};
	const receipt = await f.web.mutation(confirmReview, request);
	return { receipt, request };
};

it("exposes a reviewed category budget through the cycle report without upgrading standalone category evidence", async () => {
	const f = await fixture();
	const { resource, tokenHash, referenceDate } = f.args;
	const credential = { resource, tokenHash };
	await confirm(f);
	const cycle = await readAvailableCycle(f, { ...f.args, query: "Plan" });
	expect(cycle.rows).toMatchObject([
		{
			key: f.categoryId,
			metrics: {
				groups: [
					{
						currency: "INR",
						planned: 10_000,
						progressPercent: 20,
						progressState: "percentage",
						remaining: 8000,
						spent: 2000,
					},
				],
			},
			sourceCategoryIds: [f.categoryId],
		},
	]);
	expect(cycle.moneySource).toBe("persisted_snapshots_and_owner_confirmation");
	expect(cycle.ownerConfirmation).toMatchObject({
		currency: "INR",
		expenseCount: 1,
		planCount: 1,
	});
	const detail = await f.t.query(categoryReadRefs.get, {
		...credential,
		categoryId: f.categoryId,
	});
	expect(detail.category).toMatchObject({
		plan: { available: false, currency: null, currencySource: "unknown" },
		planCurrencySnapshot: null,
		usage: { available: false, error: "MONEY_CURRENCY_UNKNOWN", totals: null },
	});
	const list = await f.t.query(categoryReadRefs.list, {
		...credential,
		cycleId: f.cycleId,
	});
	expect(list.categories).toEqual([detail.category]);
	await expect(
		f.t.query(reportRefs.category, {
			...credential,
			categoryId: f.categoryId,
			referenceDate,
		})
	).rejects.toThrow("MONEY_CURRENCY_UNKNOWN");
});

it("groups owner-reviewed and recorded money by type without mixing their evidence or currencies", async () => {
	const f = await fixture();
	const typeId = await f.t.run(async ({ db }) => {
		const id = await db.insert("category_types", {
			createdAt: 1,
			name: "Essentials",
			userId: f.userId,
		});
		await db.patch(f.categoryId, { categoryTypeId: id });
		const recorded = await db.insert("categories", {
			categoryTypeId: id,
			createdAt: 1,
			cycleId: f.cycleId,
			name: "Recorded",
			order: 1,
			planCurrencySnapshot: "INR",
			plannedAmount: 5000,
			userId: f.userId,
		});
		await forEachSequential(["INR", "EUR"], async (currencySnapshot) => {
			await db.insert("expenses", {
				amount: 100,
				categoryId: recorded,
				createdAt: 1,
				currencySnapshot,
				cycleId: f.cycleId,
				date: "2026-04-21",
				userId: f.userId,
			});
		});
		return id;
	});
	const args = { ...f.args, breakdown: "type" };
	await expect(readAvailableCycle(f, args)).rejects.toThrow(
		"MONEY_CURRENCY_UNKNOWN"
	);
	await confirm(f);
	const report = await readAvailableCycle(f, args);
	expect(report.rows).toMatchObject([
		{
			key: typeId,
			metrics: {
				groups: [
					{ currency: "EUR", planned: null, remaining: null, spent: 100 },
					{
						currency: "INR",
						planned: 15_000,
						remaining: 12_900,
						spent: 2100,
					},
				],
			},
		},
	]);
	expect(report.moneySource).toBe("persisted_snapshots_and_owner_confirmation");
	expect(report.ownerConfirmation).toMatchObject({
		currency: "INR",
		expenseCount: 1,
		planCount: 1,
	});
});

it.each([
	{ change: "assign", renew: true, spent: { Essentials: 2000 } },
	{ change: "remove", renew: true, spent: { "No type": 2000 } },
	// A label is not money evidence: the reviewed records are byte-for-byte the same.
	{ change: "rename", renew: false, spent: { Basics: 2000 } },
])(
	"keeps reviewed type totals bound to the exact records after a type $change",
	async ({ change, renew, spent }) => {
		const f = await fixture();
		const type = await f.web.mutation(api.categories.createType, {
			name: "Essentials",
		});
		if (!type) {
			throw new Error("Type creation returned no type");
		}
		const assign = async () =>
			await f.web.mutation(api.categories.update, {
				categoryTypeId: type._id,
				id: f.categoryId,
			});
		if (change !== "assign") {
			await assign();
		}
		const { request } = await confirm(f);
		if (change === "assign") {
			await assign();
		} else if (change === "remove") {
			await f.web.mutation(api.categories.deleteType, { id: type._id });
		} else {
			await f.web.mutation(api.categories.updateType, {
				id: type._id,
				name: "Basics",
			});
		}
		const args = { ...f.args, breakdown: "type" };
		if (renew) {
			await expect(readAvailableCycle(f, args)).rejects.toThrow(
				"MONEY_CURRENCY_UNKNOWN"
			);
			await expect(f.web.mutation(confirmReview, request)).rejects.toThrow(
				"REVISION_CONFLICT"
			);
			await confirm(f);
		}
		const report = await readAvailableCycle(f, args);
		expect(
			Object.fromEntries(
				report.rows.map((row) => [row.name, row.metrics.groups[0]?.spent])
			)
		).toEqual(spent);
		expect(report.ownerConfirmation?.currency).toBe("INR");
	}
);

it("recovers a repeated confirmation and rejects stale conflicting pages, including after a correction", async () => {
	const f = await fixture();
	const { receipt, request } = await confirm(f);
	expect(await f.web.mutation(confirmReview, request)).toEqual(receipt);
	await expect(
		f.web.mutation(confirmReview, { ...request, currency: "EUR" })
	).rejects.toThrow("REVISION_CONFLICT");
	await confirm(f, "EUR");
	await expect(f.web.mutation(confirmReview, request)).rejects.toThrow(
		"REVISION_CONFLICT"
	);
	expect((await readAvailableCycle(f, f.args)).totals.groups).toEqual([
		expect.objectContaining({
			currency: "EUR",
			planned: 10_000,
			remaining: 8000,
			spent: 2000,
		}),
	]);
});

it("keeps owner-confirmed INR after a preference change while preserving native scalar summaries", async () => {
	const f = await fixture();
	await confirm(f);
	await f.web.mutation(api.users.updateCurrency, { currency: "EUR" });
	const report = await readAvailableCycle(f, f.args);
	expect(report.totals.groups[0]).toMatchObject({
		currency: "INR",
		remaining: 8000,
	});
	expect(
		await f.web.query(api.aggregations.getCycleSummary, { cycleId: f.cycleId })
	).toMatchObject({ totalPlanned: 10_000, totalSpent: 2000 });
	// Native scalar summaries remain unchanged, rather than being rebuilt here.
	expect(
		await f.web.query(api.cli.v1.resources.getSummary, {
			cycleId: f.cycleId,
			today: "2026-05-05",
		})
	).toMatchObject({ totalPlanned: 10_000, totalSpent: 2000 });
	await expect(
		f.t.query(reportRefs.category, {
			categoryId: f.categoryId,
			referenceDate: "2026-05-05",
			resource: RESOURCE,
			tokenHash: f.args.tokenHash,
		})
	).rejects.toThrow("MONEY_CURRENCY_UNKNOWN");
	await expect(
		f.t.query(reportRefs.expenses, {
			referenceDate: "2026-05-05",
			resource: RESOURCE,
			tokenHash: f.args.tokenHash,
		})
	).rejects.toThrow("MONEY_CURRENCY_UNKNOWN");
});

it("keeps recorded EUR separate and never relabels it with the owner-confirmed INR", async () => {
	const f = await fixture();
	const knownId = await f.t.run(async ({ db }) =>
		db.insert("expenses", {
			amount: 10,
			createdAt: 1,
			currencySnapshot: "EUR",
			cycleId: f.cycleId,
			date: "2026-05-01",
			userId: f.userId,
		})
	);
	const view = await f.web.query(getReview, { cycleId: f.cycleId });
	expect(view.recordedCurrencies).toEqual(["EUR"]);
	expect(view.rows.map((row) => row.id)).not.toContain(knownId);
	await confirm(f);
	const report = await readAvailableCycle(f, f.args);
	expect(report.totals.groups).toEqual([
		expect.objectContaining({
			currency: "EUR",
			planned: null,
			remaining: null,
			spent: 10,
		}),
		expect.objectContaining({
			currency: "INR",
			planned: 10_000,
			remaining: 8000,
			spent: 2000,
		}),
	]);
	expect(
		report.recentActivity.find((row) => row.id === knownId)?.currencySource
	).toBe("expense_snapshot");
	await expect(
		readAvailableCycle(f, { ...f.args, sort: "spent_desc" })
	).rejects.toThrow("CURRENCY_REQUIRED");
});

it.each([undefined, 0])(
	"preserves missing versus zero plans after owner review (%s)",
	async (plannedAmount) => {
		const f = await fixture();
		await f.t.run(async ({ db }) => db.patch(f.categoryId, { plannedAmount }));
		await confirm(f);
		const report = await readAvailableCycle(f, f.args);
		expect(report.totals.groups[0]).toMatchObject({
			planned: plannedAmount ?? null,
			remaining: plannedAmount === undefined ? null : -2000,
			spent: 2000,
		});
		expect(report.rows.find((row) => row.key === f.categoryId)).toMatchObject({
			metrics: {
				groups: [
					{
						budgetStatus: plannedAmount === undefined ? "no_plan" : "overspent",
						currency: "INR",
						planned: plannedAmount ?? null,
						remaining: plannedAmount === undefined ? null : -2000,
						spent: 2000,
					},
				],
			},
		});
	}
);

it("requires currency evidence even when legacy spending and its plan are both zero", async () => {
	const f = await fixture();
	await f.t.run(async ({ db }) => {
		await db.patch(f.expenseId, { amount: 0 });
		await db.patch(f.categoryId, { plannedAmount: 0 });
	});
	expect(await f.t.query(reportRefs.cycle, f.args)).toMatchObject({
		code: "MONEY_CURRENCY_UNKNOWN",
	});
	await confirm(f);
	const report = await readAvailableCycle(f, f.args);
	expect(report.totals.groups).toEqual([
		expect.objectContaining({
			currency: "INR",
			planned: 0,
			remaining: 0,
			spent: 0,
		}),
	]);
});

it.each(["web", "cli", "mcp"])(
	"removes only the deleted cycle's currency confirmation through %s",
	async (surface) => {
		const f = await fixture();
		await f.t.run(async ({ db }) => db.delete(f.expenseId));
		await confirm(f);
		const other = await f.web.mutation(api.cycles.create, {
			endDate: "2026-07-01",
			name: "Keep",
			startDate: "2026-06-01",
		});
		await f.web.mutation(api.categories.create, {
			cycleId: other._id,
			name: "Keep plan",
			plannedAmount: 10,
		});
		// Make the second plan legacy too, so both confirmations are real owner reviews.
		await f.t.run(async ({ db }) => {
			const category = await db
				.query("categories")
				.withIndex("by_cycleId", (q) => q.eq("cycleId", other._id))
				.unique();
			if (!category) {
				throw new Error("Missing plan fixture");
			}
			await db.patch(category._id, { planCurrencySnapshot: undefined });
		});
		const otherView = await f.web.query(getReview, { cycleId: other._id });
		await f.web.mutation(confirmReview, {
			currency: "USD",
			cycleId: other._id,
			snapshotHash: otherView.snapshotHash,
		});
		const before = await f.t.run(async ({ db }) =>
			db
				.query("mcp_cycle_money_confirmations")
				.withIndex("by_userId_cycleId", (q) => q.eq("userId", f.userId))
				.collect()
		);
		expect(before).toHaveLength(2);
		if (surface === "web") {
			await f.web.mutation(api.cycles.remove, { id: f.cycleId });
		} else if (surface === "cli") {
			const preview = await f.web.mutation(api.cli.v1.cycles.previewDelete, {
				cycleId: f.cycleId,
			});
			await f.web.mutation(api.cli.v1.cycles.remove, {
				confirmationToken: preview.confirmationToken,
				cycleId: f.cycleId,
				expectedRevision: 1,
				idempotencyKey: "f001-delete-reviewed-cycle",
			});
		} else {
			for (const flag of [
				"CYCLE_WRITES",
				"EXPENSE_WRITES",
				"CATEGORY_WRITES",
				"ACCOUNT_WRITES",
				"TAG_WRITES",
				"EXPENSE_EDITS",
				"CYCLE_COPY",
				"HIGH_IMPACT",
			]) {
				vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, "true");
			}
			await f.t.run(async ({ db }) => {
				const token = await db
					.query("mcp_oauth_tokens")
					.withIndex("by_hash", (q) => q.eq("tokenHash", f.args.tokenHash))
					.unique();
				if (!token) {
					throw new Error("Missing token fixture");
				}
				const scopes = [
					"spendly:read",
					"spendly:write",
					"spendly:high-impact",
				] as const;
				await db.patch(f.connectionId, { scopes: [...scopes] });
				await db.patch(token._id, { scopes: [...scopes] });
			});
			const credential = { resource: RESOURCE, tokenHash: f.args.tokenHash };
			const operationId = "q".repeat(43);
			await f.t.mutation(highImpactRefs.prepare, {
				...credential,
				input: {
					cycleId: f.cycleId,
					expectedRevision: 1,
					operation: "delete_cycle",
				},
				operationId,
			});
			const getApproval = makeFunctionReference<
				"mutation",
				{ operationId: string },
				HighImpactApprovalView
			>("mcp/highImpactApproval:get");
			const approve = makeFunctionReference<
				"mutation",
				{ operationId: string; snapshotHash: string },
				{ accepted: boolean }
			>("mcp/highImpactApproval:approve");
			const approval = await f.web.mutation(getApproval, { operationId });
			expect(
				await f.web.mutation(approve, {
					operationId,
					snapshotHash: approval.snapshotHash,
				})
			).toEqual({ accepted: true });
			expect(
				(
					await f.t.mutation(highImpactRefs.commit, {
						...credential,
						operationId,
					})
				).state
			).toBe("committed");
		}
		const after = await f.t.run(async ({ db }) =>
			db
				.query("mcp_cycle_money_confirmations")
				.withIndex("by_userId_cycleId", (q) => q.eq("userId", f.userId))
				.collect()
		);
		expect(after).toEqual(before.filter((row) => row.cycleId === other._id));
		await expect(
			f.web.query(getReview, { cycleId: f.cycleId })
		).rejects.toThrow("RESOURCE_NOT_FOUND");
	}
);

it("does not infer monetary zero or a currency for a truly empty cycle", async () => {
	const f = await fixture();
	await f.t.run(async ({ db }) => {
		await db.delete(f.expenseId);
		await db.delete(f.categoryId);
	});
	const report = await readAvailableCycle(f, f.args);
	expect(report.totals.groups).toEqual([]);
	expect(report.cycle.daysRemaining).toBe(10);
	expect(report.ownerConfirmation).toBeUndefined();
	await expect(confirm(f)).rejects.toThrow("INVALID_INPUT");
});

it.each(["XXX", "usd", ""])(
	"does not accept unsupported or normalized guesses as currency (%s)",
	async (currency) => {
		const f = await fixture();
		await expect(confirm(f, currency)).rejects.toThrow("INVALID_INPUT");
		await expect(readAvailableCycle(f, f.args)).rejects.toThrow(
			"MONEY_CURRENCY_UNKNOWN"
		);
	}
);

it.each([
	{ amount: 0.001, currency: "INR", error: "MONEY_PRECISION_INVALID" },
	{ amount: 0.1, currency: "JPY", error: "MONEY_PRECISION_INVALID" },
	{ amount: 1e100, currency: "INR", error: "MONEY_AMOUNT_UNSAFE" },
])(
	"never rounds or makes unsafe unknown money usable ($currency / $amount)",
	async ({ amount, currency, error }) => {
		const f = await fixture();
		await f.t.run(async ({ db }) => db.patch(f.expenseId, { amount }));
		await expect(confirm(f, currency)).rejects.toThrow(error);
		await expect(readAvailableCycle(f, f.args)).rejects.toThrow(
			"MONEY_CURRENCY_UNKNOWN"
		);
	}
);

it("does not use review to replace unsupported recorded currency", async () => {
	const f = await fixture();
	await f.t.run(async ({ db }) =>
		db.patch(f.expenseId, { currencySnapshot: "XXX" })
	);
	await expect(f.web.query(getReview, { cycleId: f.cycleId })).rejects.toThrow(
		"MONEY_CURRENCY_UNSUPPORTED"
	);
	await expect(readAvailableCycle(f, f.args)).rejects.toThrow(
		"MONEY_CURRENCY_UNSUPPORTED"
	);
});

it("pins owner-confirmed report continuations to the declaration as well as the records", async () => {
	const f = await fixture();
	await f.t.run(async ({ db }) =>
		db.insert("categories", {
			createdAt: 1,
			cycleId: f.cycleId,
			name: "No plan",
			order: 1,
			userId: f.userId,
		})
	);
	await confirm(f);
	const first = await readAvailableCycle(f, { ...f.args, limit: 1 });
	expect(first.page.nextCursor).not.toBeNull();
	await confirm(f, "EUR");
	await expect(
		readAvailableCycle(f, {
			...f.args,
			cursor: first.page.nextCursor,
			limit: 1,
		})
	).rejects.toThrow("REVISION_CONFLICT");
});

it("retains local-day boundaries even while money needs review, without server UTC fallback", async () => {
	vi.useFakeTimers();
	vi.setSystemTime(new Date("2026-05-14T20:00:00Z"));
	const f = await fixture();
	const args = { ...f.args, referenceDate: undefined };
	await expect(readAvailableCycle(f, args)).rejects.toMatchObject({
		data: {
			cycleCurrencyReview: {
				cycle: { daysRemaining: 0, status: "history" },
				referenceDate: "2026-05-15",
			},
		},
	});
	await f.t.run(async ({ db }) =>
		db.patch(f.userId, { timezone: "America/Los_Angeles" })
	);
	await expect(readAvailableCycle(f, args)).rejects.toMatchObject({
		data: {
			cycleCurrencyReview: {
				cycle: { daysRemaining: 1, status: "current" },
				referenceDate: "2026-05-14",
			},
		},
	});
	await f.t.run(async ({ db }) => db.patch(f.userId, { timezone: undefined }));
	await expect(readAvailableCycle(f, args)).rejects.toThrow(
		"TIMEZONE_REQUIRED"
	);
	await confirm(f);
	expect((await readAvailableCycle(f, f.args)).cycle.daysRemaining).toBe(10);
});

it("requires the existing report rollout gates for both browser reads and declarations", async () => {
	const f = await fixture();
	const view = await f.web.query(getReview, { cycleId: f.cycleId });
	vi.stubEnv("SPENDLY_MCP_REPORTS_ENABLED", "false");
	await expect(f.web.query(getReview, { cycleId: f.cycleId })).rejects.toThrow(
		"FEATURE_NOT_ENABLED"
	);
	await expect(
		f.web.mutation(confirmReview, {
			currency: "INR",
			cycleId: f.cycleId,
			snapshotHash: view.snapshotHash,
		})
	).rejects.toThrow("FEATURE_NOT_ENABLED");
	await expect(readAvailableCycle(f, f.args)).rejects.toThrow(
		"FEATURE_NOT_ENABLED"
	);
});

it("reviews all 100 eligible records, but refuses a larger declaration rather than sampling it", async () => {
	const f = await fixture();
	await f.t.run(async ({ db }) => {
		await forEachSequential(Array.from({ length: 98 }), async () => {
			await db.insert("expenses", {
				amount: 1,
				createdAt: 1,
				cycleId: f.cycleId,
				date: "2026-05-01",
				userId: f.userId,
			});
		});
	});
	const view = await f.web.query(getReview, { cycleId: f.cycleId });
	expect(view.rows).toHaveLength(100);
	await confirm(f);
	expect((await readAvailableCycle(f, f.args)).totals.groups[0]).toMatchObject({
		remaining: 7902,
		spent: 2098,
	});
	await f.t.run(async ({ db }) =>
		db.insert("expenses", {
			amount: 1,
			createdAt: 1,
			cycleId: f.cycleId,
			date: "2026-05-01",
			userId: f.userId,
		})
	);
	await expect(f.web.query(getReview, { cycleId: f.cycleId })).rejects.toThrow(
		"RESOURCE_LIMIT_EXCEEDED"
	);
	await expect(
		f.web.mutation(confirmReview, {
			currency: "INR",
			cycleId: f.cycleId,
			snapshotHash: view.snapshotHash,
		})
	).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
	expect(await f.t.query(reportRefs.cycle, f.args)).toMatchObject({
		code: "MONEY_CURRENCY_UNKNOWN",
		cycleCurrencyReview: {
			missingExpenseCount: 100,
			missingPlanCount: 1,
			reviewLimit: 100,
			reviewState: "record_limit_exceeded",
			reviewUrl: null,
		},
	});
});

const jsonBytes = (value: unknown) =>
	new TextEncoder().encode(JSON.stringify(value)).byteLength;
const nearLimitFixture = async (targetBytes: number) => {
	const f = await fixture();
	const expenseIds = await f.t.run(async ({ db }) => {
		await db.patch(f.expenseId, { spentOn: "" });
		const ids = [f.expenseId];
		await forEachSequential(Array.from({ length: 15 }), async () => {
			ids.push(
				await db.insert("expenses", {
					amount: 1,
					createdAt: 1,
					cycleId: f.cycleId,
					date: "2026-05-01",
					spentOn: "",
					userId: f.userId,
				})
			);
		});
		return ids;
	});
	const empty = await f.web.query(getReview, { cycleId: f.cycleId });
	let remaining = targetBytes - jsonBytes(empty);
	if (remaining < 0 || remaining > expenseIds.length * 2000) {
		throw new Error("Invalid boundary fixture");
	}
	await f.t.run(async ({ db }) => {
		await forEachSequential(expenseIds, async (id) => {
			const length = Math.min(2000, remaining);
			remaining -= length;
			await db.patch(id, { spentOn: "x".repeat(length) });
		});
	});
	return f;
};

it("rejects an unconfirmed review that fits only before its declaration metadata is added", async () => {
	const f = await nearLimitFixture(32_760);
	await expect(f.web.query(getReview, { cycleId: f.cycleId })).rejects.toThrow(
		"RESOURCE_LIMIT_EXCEEDED"
	);
	await expect(
		f.web.mutation(confirmReview, {
			currency: "INR",
			cycleId: f.cycleId,
			snapshotHash: "a".repeat(64),
		})
	).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
	expect(await f.t.query(reportRefs.cycle, f.args)).toMatchObject({
		code: "MONEY_CURRENCY_UNKNOWN",
	});
});

it("keeps a near-limit saved declaration readable, replayable and correctable", async () => {
	const f = await nearLimitFixture(32_640);
	const view = await f.web.query(getReview, { cycleId: f.cycleId });
	expect(jsonBytes(view)).toBe(32_640);
	const request = {
		currency: "INR",
		cycleId: f.cycleId,
		snapshotHash: view.snapshotHash,
	};
	const receipt = await f.web.mutation(confirmReview, request);
	const saved = await f.web.query(getReview, { cycleId: f.cycleId });
	expect(saved.confirmation?.currency).toBe("INR");
	expect(jsonBytes(saved)).toBeLessThanOrEqual(32_768);
	expect(await f.web.mutation(confirmReview, request)).toEqual(receipt);
	await f.web.mutation(confirmReview, {
		...request,
		currency: "EUR",
		snapshotHash: saved.snapshotHash,
	});
	const corrected = await f.web.query(getReview, { cycleId: f.cycleId });
	expect(corrected.confirmation?.currency).toBe("EUR");
	expect(jsonBytes(corrected)).toBeLessThanOrEqual(32_768);
});

it("refuses oversized review details without truncating records or saving currency evidence", async () => {
	const f = await fixture();
	await f.t.run(async ({ db }) => {
		await forEachSequential(Array.from({ length: 20 }), async () => {
			await db.insert("expenses", {
				amount: 1,
				createdAt: 1,
				cycleId: f.cycleId,
				date: "2026-05-01",
				spentOn: "x".repeat(2000),
				userId: f.userId,
			});
		});
	});
	await expect(f.web.query(getReview, { cycleId: f.cycleId })).rejects.toThrow(
		"RESOURCE_LIMIT_EXCEEDED"
	);
	await expect(
		f.web.mutation(confirmReview, {
			currency: "INR",
			cycleId: f.cycleId,
			snapshotHash: "a".repeat(64),
		})
	).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
	await expect(readAvailableCycle(f, f.args)).rejects.toThrow(
		"MONEY_CURRENCY_UNKNOWN"
	);
});

it("uses existing native Web/CLI snapshots on new writes, including a native account without stored currency", async () => {
	const f = await fixture();
	await f.web.mutation(api.users.updateCurrency, { currency: "INR" });
	const typeId = await f.t.run(async ({ db }) =>
		db.insert("account_types", {
			balanceNature: "asset",
			createdAt: 1,
			name: "Cash",
			normalizedName: "cash",
			order: 0,
			userId: f.userId,
		})
	);
	const account = await f.web.mutation(api.accounts.create, {
		accountTypeId: typeId,
		name: "Native wallet",
		startingBalance: 20_000,
	});
	const cycle = await f.web.mutation(api.cycles.create, {
		endDate: "2026-06-15",
		name: "Next pay cycle",
		startDate: "2026-05-15",
	});
	const category = await f.web.mutation(api.cli.v1.resources.createCategory, {
		cycleId: cycle._id,
		idempotencyKey: "f001-new-plan",
		name: "Plan",
		plannedAmount: 10_000,
	});
	await f.web.mutation(api.expenses.create, {
		accountId: account._id,
		amount: 500,
		categoryId: category.id,
		date: "2026-05-20",
	});
	await f.web.mutation(api.cli.v1.expenses.create, {
		accountId: account._id,
		amount: 1500,
		categoryId: category.id,
		date: "2026-05-21",
		idempotencyKey: "f001-new-spend",
	});
	const args = { ...f.args, cycleId: cycle._id, referenceDate: "2026-06-05" };
	const report = await readAvailableCycle(f, args);
	expect(report.totals.groups).toEqual([
		expect.objectContaining({
			currency: "INR",
			planned: 10_000,
			remaining: 8000,
			spent: 2000,
		}),
	]);
	expect(report.cycle.daysRemaining).toBe(10);
	expect(report.moneySource).toBe("persisted_expense_and_plan_snapshots_only");
	expect(report.ownerConfirmation).toBeUndefined();
	expect(
		await f.web.query(api.aggregations.getCycleSummary, { cycleId: cycle._id })
	).toMatchObject({ remaining: 8000, totalSpent: 2000 });
	expect(
		await f.web.query(api.cli.v1.resources.getSummary, {
			cycleId: cycle._id,
			today: "2026-06-05",
		})
	).toMatchObject({ daysRemaining: 10, remaining: 8000, totalSpent: 2000 });
	expect(
		(await f.t.run(async ({ db }) => db.get(account._id)))?.currency
	).toBeUndefined();
});
