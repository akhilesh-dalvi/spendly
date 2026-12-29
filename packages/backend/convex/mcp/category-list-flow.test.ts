import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { forEachSequential } from "../lib/async";
import schema from "../schema";
import { modules } from "../test.setup";
import {
	type CategoryListInput,
	type CategoryPage,
	categoryDetailSchema,
	categoryPageSchema,
} from "./categoryReadContracts";
import { READ_SCOPE } from "./config";
import { cycleFindPageSchema } from "./cycleContracts";
import { sha256 } from "./oauth";

// Fictional records, real native mutations and SDK/HTTP reads. No live host or data.
// convex-test's relative HTTP fetch uses this synthetic origin.
const RESOURCE = "https://some.convex.site/mcp";
const WEB = "https://spendly.test";
const ISSUER = "https://clerk.test";
type Surface = "web" | "cli";
const SURFACES: Surface[] = ["web", "cli"];

const present = <T>(value: T | null): T => {
	if (value === null) {
		throw new Error("Missing native fixture record");
	}
	return value;
};
const fixture = async () => {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", WEB);
	vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", ISSUER);
	for (const flag of ["CYCLE_READS", "EXPENSE_READS", "CATEGORY_READS"]) {
		vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, "true");
	}
	const t = convexTest(schema, modules);
	const token = "l".repeat(43);
	const ids = await t.run(async ({ db }) => {
		const userId = await db.insert("users", {
			clerkId: "category-list-owner",
			createdAt: 1,
			currency: "INR",
			email: "owner@example.test",
			timezone: "Asia/Kolkata",
		});
		const foreignUserId = await db.insert("users", {
			clerkId: "category-list-other",
			createdAt: 1,
			currency: "INR",
			email: "other@example.test",
		});
		const clientId = await db.insert("mcp_oauth_clients", {
			clientHash: "category-list",
			createdAt: 1,
			name: "Fixture",
			redirectUris: ["https://client.test/callback"],
		});
		const connectionId = await db.insert("mcp_connections", {
			clientId,
			createdAt: Date.now(),
			expiresAt: Date.now() + 600_000,
			rateCount: 0,
			rateWindowStart: Date.now(),
			resource: RESOURCE,
			scopes: [READ_SCOPE],
			userId,
		});
		await db.insert("mcp_oauth_tokens", {
			connectionId,
			expiresAt: Date.now() + 600_000,
			kind: "access",
			scopes: [READ_SCOPE],
			tokenHash: await sha256(token),
		});
		return { foreignUserId, userId };
	});
	const signedIn = (subject: string) =>
		t.withIdentity({ azp: WEB, issuer: ISSUER, subject });
	const native = signedIn("category-list-owner");
	const cycle = await native.mutation(api.cycles.create, {
		endDate: "2026-04-12",
		name: "March pay period",
		startDate: "2026-03-15",
	});
	const nextCycle = await native.mutation(api.cycles.create, {
		endDate: "2026-05-10",
		name: "April pay period",
		startDate: "2026-04-12",
	});
	const needs = present(
		await native.mutation(api.categories.createType, {
			color: "#112233",
			name: "Needs",
		})
	);
	const wants = present(
		await native.mutation(api.categories.createType, {
			color: "#445566",
			name: "Wants",
		})
	);
	// Creation order deliberately differs from the saved display order.
	const travel = present(
		await native.mutation(api.categories.create, {
			cycleId: cycle._id,
			icon: "🚆",
			isHidden: true,
			name: "Travel",
			order: 2,
			plannedAmount: 2000,
		})
	);
	const groceries = present(
		await native.mutation(api.categories.create, {
			categoryTypeId: needs._id,
			cycleId: cycle._id,
			icon: "🥕",
			name: "Groceries",
			order: 0,
			plannedAmount: 5000,
		})
	);
	const gifts = present(
		await native.mutation(api.categories.create, {
			cycleId: cycle._id,
			name: "Gifts",
			order: 3,
		})
	);
	const coffee = present(
		await native.mutation(api.categories.create, {
			categoryTypeId: wants._id,
			cycleId: cycle._id,
			icon: "☕",
			name: "Coffee",
			order: 1,
			plannedAmount: 0,
		})
	);
	const nextGroceries = present(
		await native.mutation(api.categories.create, {
			categoryTypeId: needs._id,
			cycleId: nextCycle._id,
			icon: "🛒",
			name: "Groceries",
			plannedAmount: 9000,
		})
	);
	const addExpenses = async (
		count: number,
		values: Partial<Omit<Doc<"expenses">, "_id" | "_creationTime">> = {}
	) =>
		await t.run(
			async ({ db }) =>
				await forEachSequential(
					Array.from({ length: count }),
					async () =>
						await db.insert("expenses", {
							amount: 1,
							createdAt: 1,
							currencySnapshot: "INR",
							cycleId: cycle._id,
							date: "2026-03-20",
							userId: ids.userId,
							...values,
						})
				)
		);
	await addExpenses(1, { amount: 350, categoryId: groceries._id });
	await addExpenses(1, { amount: 75 });
	const state = async () =>
		await t.run(async ({ db }) => ({
			audits: await db.query("mcp_audit").collect(),
			categories: await db.query("categories").collect(),
			cycles: await db.query("expense_cycles").collect(),
			expenses: await db.query("expenses").collect(),
			operations: await db.query("mcp_category_operations").collect(),
			types: await db.query("category_types").collect(),
			users: await db.query("users").collect(),
		}));
	const call = async (name: string, args: Record<string, unknown>) => {
		const client = new Client(
			{ name: "category-list-fixture", version: "1.0.0" },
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
		try {
			return await client.callTool({ arguments: args, name });
		} finally {
			await client.close();
		}
	};
	const list = async (
		input: Partial<CategoryListInput> = {}
	): Promise<CategoryPage> =>
		categoryPageSchema.parse(
			(
				await call("spendly_list_categories", {
					cycleId: cycle._id,
					...input,
				})
			).structuredContent
		);
	/** Follow every continuation; optionally act between the first two pages. */
	const browse = async (
		input: Partial<CategoryListInput>,
		afterFirst?: () => Promise<unknown>
	): Promise<CategoryPage[]> => {
		const page = await list(input);
		await afterFirst?.();
		return page.nextCursor === null
			? [page]
			: [page, ...(await browse({ ...input, cursor: page.nextCursor }))];
	};
	return {
		...ids,
		addExpenses,
		browse,
		call,
		coffee,
		cycle,
		gifts,
		groceries,
		list,
		native,
		needs,
		nextCycle,
		nextGroceries,
		signedIn,
		state,
		t,
		travel,
		wants,
	};
};
type Fixture = Awaited<ReturnType<typeof fixture>>;

const cli = api.cli.v1.resources;
const editCategory = async (
	f: Fixture,
	surface: Surface,
	categoryId: Id<"categories">,
	fields: {
		categoryTypeId?: Id<"category_types">;
		icon?: string;
		name?: string;
		plannedAmount?: number;
	}
) => {
	if (surface === "web") {
		await f.native.mutation(api.categories.update, {
			id: categoryId,
			...fields,
		});
		return;
	}
	const input = { categoryId, ...fields };
	const { editSnapshot } = await f.native.query(cli.previewCategoryEdit, input);
	await f.native.mutation(cli.editCategory, {
		...input,
		expectedEditSnapshot: editSnapshot,
		idempotencyKey: `f058-edit-${categoryId}`,
	});
};
const setHidden = async (
	f: Fixture,
	surface: Surface,
	categoryId: Id<"categories">,
	isHidden: boolean
) => {
	if (surface === "web") {
		await f.native.mutation(api.categories.update, {
			id: categoryId,
			isHidden,
		});
		return;
	}
	const input = { categoryId, isHidden };
	const { editSnapshot } = await f.native.query(
		cli.previewCategoryVisibility,
		input
	);
	await f.native.mutation(cli.setCategoryVisibility, {
		...input,
		expectedEditSnapshot: editSnapshot,
		idempotencyKey: `f058-hidden-${categoryId}`,
	});
};
const removeCategory = async (
	f: Fixture,
	surface: Surface,
	categoryId: Id<"categories">
) => {
	if (surface === "web") {
		await f.native.mutation(api.categories.remove, { categoryId });
		return;
	}
	const { confirmationToken } = await f.native.mutation(
		cli.previewCategoryDelete,
		{ categoryId }
	);
	await f.native.mutation(cli.deleteCategory, {
		categoryId,
		confirmationToken,
		idempotencyKey: `f058-delete-${categoryId}`,
	});
};
const editType = async (
	f: Fixture,
	surface: Surface,
	id: Id<"category_types">,
	fields: { color: string; name: string }
) => {
	if (surface === "web") {
		await f.native.mutation(api.categories.updateType, { id, ...fields });
		return;
	}
	const input = { categoryTypeId: id, ...fields };
	const { editSnapshot } = await f.native.query(
		cli.previewCategoryTypeEdit,
		input
	);
	await f.native.mutation(cli.editCategoryType, {
		...input,
		expectedEditSnapshot: editSnapshot,
		idempotencyKey: `f058-type-${id}`,
	});
};
const removeType = async (
	f: Fixture,
	surface: Surface,
	id: Id<"category_types">
) => {
	if (surface === "web") {
		await f.native.mutation(api.categories.deleteType, { id });
		return;
	}
	const { confirmationToken } = await f.native.mutation(
		cli.previewCategoryTypeDelete,
		{ categoryTypeId: id }
	);
	await f.native.mutation(cli.deleteCategoryType, {
		categoryTypeId: id,
		confirmationToken,
		idempotencyKey: `f058-type-delete-${id}`,
	});
};

const names = (page: CategoryPage) => page.categories.map((row) => row.name);
const details = (page: CategoryPage) =>
	page.categories.map((row) => ({
		hidden: row.isHidden,
		icon: row.icon,
		id: row.id,
		name: row.name,
		plan: [row.plan.amount, row.plan.currency, row.plan.moneyStatus],
		type: row.categoryType,
	}));

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

describe("F058 cycle category details", () => {
	it("finds the named cycle and lists every category with its icon, type, plan and hidden state, matching Web and CLI without writes", async () => {
		const f = await fixture();
		const before = await f.state();
		const found = cycleFindPageSchema.parse(
			(await f.call("spendly_find_cycles", { query: "March pay period" }))
				.structuredContent
		);
		expect(found.cycles.map((cycle) => cycle.id)).toEqual([f.cycle._id]);
		const page = await f.list({
			cycleId: found.cycles[0].id,
			includeHidden: true,
		});
		const needs = { color: "#112233", id: f.needs._id, name: "Needs" };
		const wants = { color: "#445566", id: f.wants._id, name: "Wants" };
		expect(details(page)).toEqual([
			{
				hidden: false,
				icon: "🥕",
				id: f.groceries._id,
				name: "Groceries",
				plan: [5000, "INR", "known"],
				type: needs,
			},
			{
				hidden: false,
				icon: "☕",
				id: f.coffee._id,
				name: "Coffee",
				plan: [0, "INR", "known"],
				type: wants,
			},
			{
				hidden: true,
				icon: "🚆",
				id: f.travel._id,
				name: "Travel",
				plan: [2000, "INR", "known"],
				type: null,
			},
			{
				hidden: false,
				icon: null,
				id: f.gifts._id,
				name: "Gifts",
				plan: [null, null, "unset"],
				type: null,
			},
		]);
		expect(page).toMatchObject({
			complete: true,
			cycle: {
				endDate: "2026-04-12",
				id: f.cycle._id,
				name: "March pay period",
				startDate: "2026-03-15",
			},
			globalFilteredCount: 4,
			includeHidden: true,
			nextCursor: null,
			pageMatchedCount: 4,
		});

		const args = { cycleId: f.cycle._id };
		const cliRows = await f.native.query(cli.listCategories, args);
		expect(
			page.categories.map((row) => ({
				categoryType: row.categoryType,
				icon: row.icon,
				id: row.id,
				isHidden: row.isHidden,
				name: row.name,
				plannedAmount: row.plannedAmount,
			}))
		).toEqual(
			cliRows.map((row) => ({
				categoryType: row.categoryType,
				icon: row.icon,
				id: row.id,
				isHidden: row.isHidden,
				name: row.name,
				plannedAmount: row.plannedAmount,
			}))
		);
		const webRows = await f.native.query(api.categories.list, args);
		expect(
			new Map(
				page.categories.map((row) => [
					row.id,
					[row.name, row.icon, row.categoryType?.name, row.plannedAmount],
				])
			)
		).toEqual(
			new Map(
				webRows.map((row) => [
					row._id,
					[row.name, row.icon ?? null, row.typeName, row.plannedAmount ?? null],
				])
			)
		);
		expect(await f.state()).toEqual(before);
	});

	it("omits hidden categories by default yet says so, and never reports a hidden category as missing", async () => {
		const f = await fixture();
		const page = await f.list();
		expect(names(page)).toEqual(["Groceries", "Coffee", "Gifts"]);
		// Four rows examined, three returned, and the filter itself is disclosed.
		expect(page).toMatchObject({
			globalFilteredCount: 3,
			includeHidden: false,
			pageMatchedCount: 3,
			scanned: 4,
		});
		const { category } = categoryDetailSchema.parse(
			(await f.call("spendly_get_category", { categoryId: f.travel._id }))
				.structuredContent
		);
		expect(category).toMatchObject({
			isHidden: true,
			name: "Travel",
			plan: { amount: 2000, available: true, currency: "INR" },
		});
	});

	it("keeps each cycle's same-named categories apart and refuses another owner's cycle", async () => {
		const f = await fixture();
		expect(details(await f.list({ cycleId: f.nextCycle._id }))).toEqual([
			{
				hidden: false,
				icon: "🛒",
				id: f.nextGroceries._id,
				name: "Groceries",
				plan: [9000, "INR", "known"],
				type: { color: "#112233", id: f.needs._id, name: "Needs" },
			},
		]);
		const other = f.signedIn("category-list-other");
		const foreign = await other.mutation(api.cycles.create, {
			endDate: "2026-04-12",
			name: "March pay period",
			startDate: "2026-03-15",
		});
		await other.mutation(api.categories.create, {
			cycleId: foreign._id,
			name: "Private category",
		});
		const denied = await f.call("spendly_list_categories", {
			cycleId: foreign._id,
			includeHidden: true,
		});
		expect(denied).toMatchObject({
			isError: true,
			structuredContent: { code: "RESOURCE_NOT_FOUND" },
		});
		expect(JSON.stringify(denied)).not.toContain("Private category");
	});

	it("does not turn uncategorized spending into a category, even in a cycle with no categories", async () => {
		const f = await fixture();
		const empty = await f.native.mutation(api.cycles.create, {
			endDate: "2026-06-07",
			name: "May pay period",
			startDate: "2026-05-10",
		});
		await f.addExpenses(1, { cycleId: empty._id, date: "2026-05-12" });
		expect(
			await f.list({ cycleId: empty._id, includeHidden: true })
		).toMatchObject({
			categories: [],
			complete: true,
			globalFilteredCount: 0,
			scanned: 0,
		});
	});

	it.each([
		{ order: ["Groceries", "Coffee", "Travel", "Gifts"], sort: "order_asc" },
		{ order: ["Gifts", "Travel", "Coffee", "Groceries"], sort: "order_desc" },
	] as const)(
		"browses $sort in bounded pages without gaps, repeats or a premature complete count",
		async ({ order, sort }) => {
			const f = await fixture();
			const pages = await f.browse({ includeHidden: true, limit: 3, sort });
			expect(pages.map(names)).toEqual([order.slice(0, 3), order.slice(3)]);
			expect(pages[0]).toMatchObject({
				complete: false,
				globalFilteredCount: null,
				pageMatchedCount: 3,
				scanIncomplete: true,
			});
			// The last page finishes the scan; its own count is still page-only.
			expect(pages[1]).toMatchObject({
				complete: true,
				globalFilteredCount: null,
				pageMatchedCount: 1,
			});
		}
	);

	it("selects types by ID, so same-label types stay distinct and null means untyped", async () => {
		const f = await fixture();
		// Current native forms prevent this duplicate; older records can have it.
		const sameLabel = await f.t.run(
			async ({ db }) =>
				await db.insert("category_types", {
					color: "#ABCDEF",
					createdAt: 1,
					name: "Needs",
					userId: f.userId,
				})
		);
		await editCategory(f, "web", f.coffee._id, { categoryTypeId: sameLabel });
		const select = async (categoryTypeId: string | null) =>
			details(await f.list({ categoryTypeId, includeHidden: true })).map(
				({ name, type }) => [name, type?.id ?? null, type?.color ?? null]
			);
		expect(await select(f.needs._id)).toEqual([
			["Groceries", f.needs._id, "#112233"],
		]);
		expect(await select(sameLabel)).toEqual([["Coffee", sameLabel, "#ABCDEF"]]);
		expect(await select(null)).toEqual([
			["Travel", null, null],
			["Gifts", null, null],
		]);
	});
});

describe("F058 plan evidence", () => {
	it("shows each plan's own recorded unit and keeps unknown or unsupported history unlabelled", async () => {
		const f = await fixture();
		await f.t.run(async ({ db }) => {
			await db.patch(f.groceries._id, { planCurrencySnapshot: undefined });
			await db.patch(f.coffee._id, { planCurrencySnapshot: undefined });
			await db.patch(f.travel._id, { planCurrencySnapshot: "XXX" });
		});
		await editCategory(f, "web", f.gifts._id, { plannedAmount: 40 });
		const page = await f.list({ includeHidden: true });
		expect(
			page.categories.map(({ name, plan, planCurrencySnapshot }) => ({
				available: plan.available,
				plan: [plan.amount, plan.currency, plan.currencySource],
				planCurrencySnapshot,
				row: [name, plan.moneyStatus],
			}))
		).toEqual([
			{
				available: false,
				plan: [5000, null, "unknown"],
				planCurrencySnapshot: null,
				row: ["Groceries", "unknown"],
			},
			// A recorded zero with no unit is still not "unset".
			{
				available: false,
				plan: [0, null, "unknown"],
				planCurrencySnapshot: null,
				row: ["Coffee", "unknown"],
			},
			{
				available: false,
				plan: [2000, null, "unknown"],
				planCurrencySnapshot: "XXX",
				row: ["Travel", "unsupported"],
			},
			{
				available: true,
				plan: [40, "INR", "plan_snapshot"],
				planCurrencySnapshot: "INR",
				row: ["Gifts", "known"],
			},
		]);
		// Listing never offers a combined plan figure, least of all across units.
		expect(page).not.toHaveProperty("totals");
	});

	it("does not relabel saved plans when the preferred currency changes; only a newly entered plan uses it", async () => {
		const f = await fixture();
		const before = await f.list({ includeHidden: true });
		await f.native.mutation(api.users.updateCurrency, { currency: "USD" });
		expect(await f.list({ includeHidden: true })).toEqual(before);
		await editCategory(f, "web", f.gifts._id, { plannedAmount: 25 });
		expect(
			details(await f.list({ includeHidden: true })).map((row) => row.plan)
		).toEqual([
			[5000, "INR", "known"],
			[0, "INR", "known"],
			[2000, "INR", "known"],
			[25, "USD", "known"],
		]);
	});
});

describe("F058 fresh native changes", () => {
	it.each(SURFACES)(
		"reflects %s name, icon, type, plan and visibility edits on the next read",
		async (surface) => {
			const f = await fixture();
			await editCategory(f, surface, f.gifts._id, {
				categoryTypeId: f.wants._id,
				icon: "🎁",
				name: "Presents",
				plannedAmount: 750,
			});
			await setHidden(f, surface, f.gifts._id, true);
			await setHidden(f, surface, f.travel._id, false);
			const page = await f.list({ includeHidden: true });
			expect(details(page).slice(2)).toEqual([
				{
					hidden: false,
					icon: "🚆",
					id: f.travel._id,
					name: "Travel",
					plan: [2000, "INR", "known"],
					type: null,
				},
				{
					hidden: true,
					icon: "🎁",
					id: f.gifts._id,
					name: "Presents",
					plan: [750, "INR", "known"],
					type: { color: "#445566", id: f.wants._id, name: "Wants" },
				},
			]);
			expect(names(await f.list())).toEqual(["Groceries", "Coffee", "Travel"]);
		}
	);

	it("reflects a CLI plan clear as unset, not zero", async () => {
		const f = await fixture();
		const input = { categoryId: f.groceries._id, plannedAmount: null };
		const preview = await f.native.query(cli.previewCategoryEdit, input);
		await f.native.mutation(cli.editCategory, {
			...input,
			expectedEditSnapshot: preview.editSnapshot,
			idempotencyKey: "f058-clear-plan",
		});
		expect((await f.list()).categories[0]).toMatchObject({
			name: "Groceries",
			plan: {
				amount: null,
				available: false,
				currency: null,
				moneyStatus: "unset",
			},
			planCurrencySnapshot: null,
			plannedAmount: null,
		});
	});

	it.each(SURFACES)(
		"follows a %s type rename and recolor, then lists its categories as untyped once it is deleted",
		async (surface) => {
			const f = await fixture();
			await editType(f, surface, f.needs._id, {
				color: "#778899",
				name: "Essentials",
			});
			const type = { color: "#778899", id: f.needs._id, name: "Essentials" };
			const typeOf = async (cycleId: string) =>
				(await f.list({ cycleId })).categories[0].categoryType;
			// One shared type, so both cycles' categories follow it.
			expect(await typeOf(f.cycle._id)).toEqual(type);
			expect(await typeOf(f.nextCycle._id)).toEqual(type);

			await removeType(f, surface, f.needs._id);
			const page = await f.list({ includeHidden: true });
			expect(names(page)).toEqual(["Groceries", "Coffee", "Travel", "Gifts"]);
			expect(page.categories[0]).toMatchObject({
				categoryType: null,
				icon: "🥕",
				plan: { amount: 5000, currency: "INR" },
			});
			expect(await typeOf(f.nextCycle._id)).toBeNull();
			expect(
				await f.call("spendly_list_categories", {
					categoryTypeId: f.needs._id,
					cycleId: f.cycle._id,
				})
			).toMatchObject({
				isError: true,
				structuredContent: { code: "RESOURCE_NOT_FOUND" },
			});
		}
	);

	it.each(SURFACES)(
		"drops a category deleted through %s even when hidden ones are included, leaving its expense uncategorized",
		async (surface) => {
			const f = await fixture();
			await removeCategory(f, surface, f.groceries._id);
			const page = await f.list({ includeHidden: true });
			expect(names(page)).toEqual(["Coffee", "Travel", "Gifts"]);
			expect(
				await f.call("spendly_get_category", { categoryId: f.groceries._id })
			).toMatchObject({
				isError: true,
				structuredContent: { code: "RESOURCE_NOT_FOUND" },
			});
			const { expenses } = await f.state();
			expect(
				expenses.map(({ amount, categoryId }) => [amount, categoryId])
			).toEqual([
				[350, undefined],
				[75, undefined],
			]);
		}
	);

	it("reads later pages as they are now: continuations are not a frozen snapshot", async () => {
		const f = await fixture();
		const pages = await f.browse(
			{ includeHidden: true, limit: 2 },
			async () => {
				await editCategory(f, "web", f.groceries._id, { name: "Food" });
				await editCategory(f, "web", f.travel._id, { name: "Trips" });
				await setHidden(f, "cli", f.gifts._id, true);
			}
		);
		expect(pages.map(names)).toEqual([
			["Groceries", "Coffee"],
			["Trips", "Gifts"],
		]);
		expect(pages[1].categories[1].isHidden).toBe(true);
		// Only a fresh read corrects the already returned first page.
		expect(names(await f.list({ includeHidden: true }))).toEqual([
			"Food",
			"Coffee",
			"Trips",
			"Gifts",
		]);
	});
});

describe("F058 response and work bounds", () => {
	it("refuses an oversized page rather than dropping categories, and smaller pages return them all", async () => {
		const f = await fixture();
		const expected = Array.from({ length: 50 }, (_, index) => `Extra ${index}`);
		await forEachSequential(expected.entries(), async ([index, name]) => {
			await f.native.mutation(api.categories.create, {
				categoryTypeId: f.needs._id,
				cycleId: f.nextCycle._id,
				icon: "📦",
				name,
				order: index + 1,
				plannedAmount: 100,
			});
		});
		const input = { cycleId: f.nextCycle._id, limit: 50 };
		expect(await f.call("spendly_list_categories", input)).toMatchObject({
			isError: true,
			structuredContent: { code: "RESOURCE_LIMIT_EXCEEDED" },
		});
		const pages = await f.browse({ cycleId: f.nextCycle._id });
		expect(pages.flatMap(names)).toEqual(["Groceries", ...expected]);
		expect(pages.map((page) => page.complete)).toEqual([false, false, true]);
	});

	it("refuses a page whose linked expenses exceed the read budget, and smaller pages still list the metadata", async () => {
		const f = await fixture();
		// 500 each is allowed per category, but 2,000 plus four rows is not per page.
		await f.addExpenses(499, { categoryId: f.groceries._id });
		await forEachSequential(
			[f.coffee, f.travel, f.gifts],
			async ({ _id }) => await f.addExpenses(500, { categoryId: _id })
		);
		const all = { cycleId: f.cycle._id, includeHidden: true };
		expect(await f.call("spendly_list_categories", all)).toMatchObject({
			isError: true,
			structuredContent: { code: "RESOURCE_LIMIT_EXCEEDED" },
		});
		const pages = await f.browse({ includeHidden: true, limit: 2 });
		expect(pages.flatMap(names)).toEqual([
			"Groceries",
			"Coffee",
			"Travel",
			"Gifts",
		]);
		expect(
			pages.flatMap((page) =>
				page.categories.map((row) => row.usage.expenseCount)
			)
		).toEqual([500, 500, 500, 500]);
	});
});
