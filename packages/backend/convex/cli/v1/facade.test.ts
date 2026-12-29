// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.

import { convexTest } from "convex-test";
import { describe, expect, it, vi } from "vitest";
import { api, internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { forEachSequential } from "../../lib/async";
import schema from "../../schema";
import { modules } from "../../test.setup";
// biome-ignore lint/performance/noNamespaceImport: Spy on the presenter to inject a post-write failure.
import * as presenters from "./presenters";

const createBackendTest = () => convexTest(schema, modules);
type BackendTest = ReturnType<typeof createBackendTest>;

const createAuthenticatedUser = async (test: BackendTest, subject: string) => {
	const client = test.withIdentity({
		email: `${subject}@example.com`,
		subject,
	});
	const userId = await client.mutation(api.users.create, {
		email: `${subject}@example.com`,
		name: subject,
	});
	const [accountType] = await client.query(api.accountTypes.list, {});
	if (!accountType) {
		throw new Error("Expected a seeded account type");
	}
	return { accountType, client, userId };
};

const expectCliError = async (
	operation: Promise<unknown>,
	code: string
): Promise<void> => {
	let caught: unknown;
	try {
		await operation;
	} catch (error) {
		caught = error;
	}
	if (caught === undefined) {
		throw new Error(`Expected ${code} but the operation succeeded`);
	}
	const data =
		typeof caught === "object" && caught !== null && "data" in caught
			? caught.data
			: caught;
	if (
		typeof data !== "object" ||
		data === null ||
		!("code" in data) ||
		data.code !== code ||
		!("retryable" in data) ||
		data.retryable !== false
	) {
		throw new Error(`Expected ${code} but received ${JSON.stringify(data)}`);
	}
};

const getCliErrorCode = (error: unknown): unknown => {
	const data =
		typeof error === "object" && error !== null && "data" in error
			? error.data
			: error;
	return typeof data === "object" && data !== null && "code" in data
		? data.code
		: undefined;
};

const createAccount = async (
	client: Awaited<ReturnType<typeof createAuthenticatedUser>>["client"],
	accountTypeId: Id<"account_types">,
	options: { key: string; name: string; startingBalance: number }
) =>
	await client.mutation(api.cli.v1.accounts.create, {
		accountTypeId,
		date: "2026-09-01",
		idempotencyKey: options.key,
		name: options.name,
		startingBalance: options.startingBalance,
	});

describe("cli/v1 facade", () => {
	it("previews inline tags without writing and recovers a confirmed add by key", async () => {
		const test = createBackendTest();
		const { client, accountType } = await createAuthenticatedUser(
			test,
			"inline-owner"
		);
		const other = await createAuthenticatedUser(test, "inline-other");
		const account = await createAccount(client, accountType._id, {
			key: "inline-wallet-key",
			name: "Wallet",
			startingBalance: 100,
		});
		const input = {
			amount: 15,
			date: "2026-09-01",
			newTagNames: ["  Pilot  "],
		};
		const idempotencyKey = "inline-add-key";
		const check = { idempotencyKey };
		const status = () => client.query(api.cli.v1.expenses.saveStatus, check);

		expect(await status()).toEqual({ status: "not_recorded" });
		expect(
			await client.query(api.cli.v1.expenses.previewCreate, input)
		).toMatchObject({
			newTagNames: ["Pilot"],
			tagIds: [],
		});
		expect(await client.query(api.tags.list, {})).toEqual([]);
		expect((await client.query(api.cli.v1.expenses.list, {})).items).toEqual(
			[]
		);
		expect(await status()).toEqual({ status: "not_recorded" });

		// Simulate the caller losing the commit response; recover without the draft.
		await client.mutation(api.cli.v1.expenses.create, { ...input, ...check });
		const [saved] = (await client.query(api.cli.v1.expenses.list, {})).items;
		expect(saved?.tags).toMatchObject([{ name: "Pilot" }]);
		expect(await status()).toEqual({
			expenseId: saved?.id,
			operation: "add",
			revision: 1,
			status: "saved",
		});
		expect(
			await other.client.query(api.cli.v1.expenses.saveStatus, check)
		).toEqual({ status: "not_recorded" });
		await expectCliError(
			test.query(api.cli.v1.expenses.saveStatus, check),
			"AUTHENTICATION_REQUIRED"
		);
		expect(
			await client.mutation(api.cli.v1.expenses.create, { ...input, ...check })
		).toMatchObject({ id: saved?.id });
		expect(await client.query(api.tags.list, {})).toHaveLength(1);
		expect(
			(await client.query(api.cli.v1.expenses.list, {})).items
		).toHaveLength(1);
		expect(
			await client.query(api.cli.v1.accounts.get, { accountId: account.id })
		).toMatchObject({ currentBalance: 85 });
	});

	it("edits with existing and new tags, rechecks conflicts, and leaves balances and ledger unchanged", async () => {
		const test = createBackendTest();
		const { client, accountType } = await createAuthenticatedUser(
			test,
			"inline-edit"
		);
		const account = await createAccount(client, accountType._id, {
			key: "inline-edit-wallet",
			name: "Wallet",
			startingBalance: 100,
		});
		const priorTag = await client.mutation(api.tags.create, { name: "Work" });
		const expense = await client.mutation(api.cli.v1.expenses.create, {
			amount: 15,
			date: "2026-09-01",
			idempotencyKey: "inline-edit-seed",
			tagIds: [priorTag],
		});
		const ledger = () =>
			client.query(api.cli.v1.accounts.listTransactions, {
				accountId: account.id,
			});
		const originalLedger = await ledger();
		const input = {
			expectedRevision: expense.revision,
			expenseId: expense.id,
			tagIds: [priorTag],
		};
		const preview = await client.query(api.cli.v1.expenses.previewUpdate, {
			...input,
			newTagNames: ["Pilot"],
		});
		expect(preview).toMatchObject({
			accountEffects: [],
			newTagNames: ["Pilot"],
		});
		expect(await client.query(api.tags.list, {})).toHaveLength(1);

		await client.mutation(api.tags.create, { name: "pILOT" });
		const duplicateKey = "inline-conflict-key";
		await expectCliError(
			client.mutation(api.cli.v1.expenses.update, {
				...input,
				idempotencyKey: duplicateKey,
				newTagNames: ["Different", "Pilot"],
			}),
			"TAG_NAME_CONFLICT"
		);
		await expectCliError(
			client.mutation(api.cli.v1.expenses.update, {
				...input,
				idempotencyKey: "inline-invalid-name",
				newTagNames: ["\u0007Pilot"],
			}),
			"INVALID_INPUT"
		);
		expect(
			await client.query(api.cli.v1.expenses.saveStatus, {
				idempotencyKey: duplicateKey,
			})
		).toEqual({ status: "not_recorded" });
		expect(
			await client.query(api.cli.v1.expenses.get, { expenseId: expense.id })
		).toMatchObject({ revision: 1, tags: [{ id: priorTag, name: "Work" }] });

		const idempotencyKey = "inline-edit-key";
		const request = { ...input, idempotencyKey, newTagNames: ["Conference"] };
		const edited = await client.mutation(api.cli.v1.expenses.update, request);
		expect(edited).toMatchObject({
			accountEffects: [],
			revision: 2,
			tags: [{ id: priorTag, name: "Work" }, { name: "Conference" }],
		});
		expect(
			await client.query(api.cli.v1.expenses.saveStatus, { idempotencyKey })
		).toEqual({
			expenseId: expense.id,
			operation: "edit",
			revision: 2,
			status: "saved",
		});
		expect(await client.mutation(api.cli.v1.expenses.update, request)).toEqual(
			edited
		);
		await expectCliError(
			client.mutation(api.cli.v1.expenses.update, {
				...input,
				idempotencyKey: "inline-stale-edit",
				newTagNames: ["Stale"],
			}),
			"EXPENSE_REVISION_CONFLICT"
		);
		expect(
			(await client.query(api.tags.list, {})).map((tag) => tag.name).sort()
		).toEqual(["Conference", "Work", "pILOT"]);
		expect(await ledger()).toEqual(originalLedger);
		expect(
			await client.query(api.cli.v1.accounts.get, { accountId: account.id })
		).toMatchObject({ currentBalance: 85 });
	});

	it("rolls back tags, expense, balance, ledger, and save status on late failure", async () => {
		const test = createBackendTest();
		const { client, accountType } = await createAuthenticatedUser(
			test,
			"inline-rollback"
		);
		const account = await createAccount(client, accountType._id, {
			key: "rollback-wallet",
			name: "Wallet",
			startingBalance: 100,
		});
		const ledger = () =>
			client.query(api.cli.v1.accounts.listTransactions, {
				accountId: account.id,
			});
		const originalLedger = await ledger();
		const idempotencyKey = "inline-rollback-key";
		const lateFailure = vi
			.spyOn(presenters, "presentExpense")
			.mockRejectedValueOnce(new Error("Simulated late failure"));
		try {
			await expectCliError(
				client.mutation(api.cli.v1.expenses.create, {
					accountId: account.id,
					amount: 15,
					date: "2026-09-01",
					idempotencyKey,
					newTagNames: ["Pilot"],
				}),
				"INTERNAL_ERROR"
			);
		} finally {
			lateFailure.mockRestore();
		}
		expect(
			await client.query(api.cli.v1.expenses.saveStatus, { idempotencyKey })
		).toEqual({ status: "not_recorded" });
		expect(await client.query(api.tags.list, {})).toEqual([]);
		expect((await client.query(api.cli.v1.expenses.list, {})).items).toEqual(
			[]
		);
		expect(await ledger()).toEqual(originalLedger);
		expect(
			await client.query(api.cli.v1.accounts.get, { accountId: account.id })
		).toMatchObject({ currentBalance: 100 });
	});

	it("returns stable authentication and cross-user ownership errors", async () => {
		const test = createBackendTest();
		await expectCliError(
			test.query(api.cli.v1.context.get, { date: "2026-09-02" }),
			"AUTHENTICATION_REQUIRED"
		);
		const alice = await createAuthenticatedUser(test, "facade-alice");
		const bob = await createAuthenticatedUser(test, "facade-bob");
		const expense = await alice.client.mutation(api.cli.v1.expenses.create, {
			amount: 12,
			date: "2026-09-01",
			idempotencyKey: "alice-expense-1",
		});

		await expectCliError(
			bob.client.query(api.cli.v1.expenses.get, { expenseId: expense.id }),
			"RESOURCE_NOT_FOUND"
		);
		await expectCliError(
			bob.client.query(api.cli.v1.expenses.get, {
				expenseId: expense.id,
				withSource: true,
			}),
			"RESOURCE_NOT_FOUND"
		);
	});

	it("returns expense action origin only when requested, with an explicit legacy fallback", async () => {
		const test = createBackendTest();
		const { client } = await createAuthenticatedUser(
			test,
			"expense-origin-read"
		);
		const { id: expenseId } = await client.mutation(
			api.cli.v1.expenses.create,
			{
				amount: 12,
				date: "2026-09-01",
				idempotencyKey: "origin-expense",
			}
		);
		const getWithSource = () =>
			client.query(api.cli.v1.expenses.get, { expenseId, withSource: true });
		const unflagged = await client.query(api.cli.v1.expenses.get, {
			expenseId,
		});
		expect(unflagged).not.toHaveProperty("actionSource");
		expect(await getWithSource()).toEqual({
			...unflagged,
			actionSource: { basis: "last_modified", origin: "cli" },
		});

		await test.run(async (ctx) => {
			await ctx.db.patch(expenseId, {
				lastModifiedSource: undefined,
				revision: 2,
			});
		});
		expect(await getWithSource()).toMatchObject({
			actionSource: { basis: "creation_fallback", origin: "cli" },
			revision: 2,
		});

		await test.run(async (ctx) => {
			await ctx.db.patch(expenseId, { createdSource: undefined });
		});
		expect(await getWithSource()).toMatchObject({ actionSource: null });
	});

	it("reads only opted-in account origin with precedence and legacy fallback", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "account-origin-owner");
		const other = await createAuthenticatedUser(test, "account-origin-other");
		const account = await createAccount(owner.client, owner.accountType._id, {
			key: "account-origin-wallet",
			name: "Wallet",
			startingBalance: 100,
		});
		const { get, list } = api.cli.v1.accounts;
		const args = { accountId: account.id };
		const readSource = () =>
			owner.client.query(get, { ...args, withSource: true });
		await owner.client.mutation(api.accounts.archive, {
			...args,
			isArchived: true,
		});
		const plain = await owner.client.query(get, args);
		expect(plain).not.toHaveProperty("actionSource");
		expect(await readSource()).toEqual({
			...plain,
			actionSource: { basis: "last_modified", origin: "web" },
		});
		const [listed] = await owner.client.query(list, { includeArchived: true });
		expect(listed).toEqual(plain);

		await test.run(async (ctx) => {
			await ctx.db.patch(account.id, { lastModifiedSource: undefined });
		});
		expect(await readSource()).toEqual({
			...plain,
			actionSource: { basis: "creation_fallback", origin: "cli" },
		});
		await test.run(async (ctx) => {
			await ctx.db.patch(account.id, { createdSource: undefined });
		});
		expect(await readSource()).toEqual({ ...plain, actionSource: null });
		expect(await owner.client.query(get, args)).toEqual(plain);
		await expectCliError(
			other.client.query(get, { ...args, withSource: true }),
			"RESOURCE_NOT_FOUND"
		);
	});

	it("adds ledger balances up by date on every page, leaving stored ones alone", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "ledger-by-date");
		const accountId = (
			await owner.client.mutation(api.cli.v1.accounts.create, {
				accountTypeId: owner.accountType._id,
				date: "2026-09-02",
				idempotencyKey: "ledger-by-date-wallet",
				name: "Wallet",
				startingBalance: 1000,
			})
		).id;
		// Recorded out of order: twice on one day, then before the opening day.
		await forEachSequential(
			[
				{ date: "2026-09-10", newBalance: 800 },
				{ date: "2026-09-05", newBalance: 750 },
				{ date: "2026-09-05", newBalance: 740 },
				{ date: "2026-09-01", newBalance: 700 },
			],
			async (adjustment) => {
				await owner.client.mutation(api.accounts.updateBalance, {
					accountId,
					...adjustment,
				});
			}
		);
		const readStored = () =>
			test.run(
				async (ctx) =>
					await ctx.db
						.query("account_transactions")
						.withIndex("by_accountId_date", (q) => q.eq("accountId", accountId))
						.collect()
			);
		const stored = await readStored();
		const { listTransactions } = api.cli.v1.accounts;
		const all = await owner.client.query(listTransactions, { accountId });
		expect(
			all.items.map(({ amount, balanceAfter, date }) => [
				date,
				amount,
				balanceAfter,
			])
		).toEqual([
			["2026-09-10", -200, 700],
			["2026-09-05", -10, 900],
			["2026-09-05", -50, 910],
			["2026-09-02", 1000, 960],
			["2026-09-01", -40, 960],
		]);

		const paged: typeof all.items = [];
		let cursor: string | undefined;
		await forEachSequential([1, 2, 2], async (limit) => {
			const page = await owner.client.query(listTransactions, {
				accountId,
				cursor,
				limit,
			});
			paged.push(...page.items);
			cursor = page.nextCursor ?? undefined;
		});
		expect(paged).toEqual(all.items);
		expect(await readStored()).toEqual(stored);
	});

	it("reads each ledger row's own origin without changing cursors or financial data", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "ledger-origin-owner");
		const other = await createAuthenticatedUser(test, "ledger-origin-other");
		const account = await createAccount(owner.client, owner.accountType._id, {
			key: "ledger-origin-wallet",
			name: "Wallet",
			startingBalance: 100,
		});
		const { get, listTransactions, adjustBalance } = api.cli.v1.accounts;
		const args = { accountId: account.id };
		await owner.client.mutation(adjustBalance, {
			...args,
			agent: true,
			date: "2026-09-02",
			expectedRevision: account.revision,
			idempotencyKey: "ledger-origin-agent",
			newBalance: 90,
		});
		await owner.client.mutation(api.accounts.updateBalance, {
			...args,
			date: "2026-09-03",
			newBalance: 85,
		});
		const openingId = account.openingTransaction.id;
		await test.run(async (ctx) => {
			await ctx.db.patch(openingId, { source: undefined });
		});

		const beforeAccount = await owner.client.query(get, args);
		const plain = await owner.client.query(listTransactions, args);
		expect(plain.items).toHaveLength(3);
		for (const item of plain.items) {
			expect(item).not.toHaveProperty("actionSource");
		}
		const firstArgs = { ...args, limit: 1 };
		const first = await owner.client.query(listTransactions, firstArgs);
		const flaggedFirst = await owner.client.query(listTransactions, {
			...firstArgs,
			withSource: true,
		});
		expect(flaggedFirst).toEqual({
			...first,
			items: first.items.map((item) => ({
				...item,
				actionSource: { basis: "recorded", origin: "web" },
			})),
		});
		expect(flaggedFirst.hasMore).toBe(true);
		expect(flaggedFirst.nextCursor).not.toBeNull();

		const remainingArgs = {
			...args,
			cursor: flaggedFirst.nextCursor ?? "",
			limit: 2,
		};
		const remaining = await owner.client.query(listTransactions, remainingArgs);
		const flaggedRemaining = await owner.client.query(listTransactions, {
			...remainingArgs,
			withSource: true,
		});
		expect(remaining.items).toEqual(plain.items.slice(1));
		expect(flaggedRemaining).toEqual({
			...remaining,
			items: [
				{
					...remaining.items[0],
					actionSource: { basis: "recorded", origin: "cli_agent" },
				},
				{ ...remaining.items[1], actionSource: null },
			],
		});
		expect(await owner.client.query(get, args)).toEqual(beforeAccount);
		expect(await owner.client.query(listTransactions, args)).toEqual(plain);
		await expectCliError(
			other.client.query(listTransactions, { ...args, withSource: true }),
			"RESOURCE_NOT_FOUND"
		);
	});

	it("records Web, direct CLI, and agent CLI provenance", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "action-provenance");
		const agentAccount = await owner.client.mutation(
			api.cli.v1.accounts.create,
			{
				accountTypeId: owner.accountType._id,
				agent: true,
				date: "2026-09-01",
				idempotencyKey: "agent-account",
				name: "Agent account",
				startingBalance: 100,
			}
		);
		const directAccount = await createAccount(
			owner.client,
			owner.accountType._id,
			{
				key: "direct-account",
				name: "Direct account",
				startingBalance: 50,
			}
		);
		const agentExpense = await owner.client.mutation(
			api.cli.v1.expenses.create,
			{
				accountId: agentAccount.id,
				agent: true,
				amount: 10,
				date: "2026-09-02",
				idempotencyKey: "agent-expense",
			}
		);

		const initialSources = await test.run(async (ctx) => ({
			agentAccount: await ctx.db.get(agentAccount.id),
			agentExpense: await ctx.db.get(agentExpense.id),
			directAccount: await ctx.db.get(directAccount.id),
			expenseTransactions: await ctx.db
				.query("account_transactions")
				.withIndex("by_expenseId", (queryBuilder) =>
					queryBuilder.eq("expenseId", agentExpense.id)
				)
				.collect(),
		}));
		expect(initialSources.agentAccount).toMatchObject({
			createdSource: "cli_agent",
			lastModifiedSource: "cli_agent",
		});
		expect(initialSources.directAccount).toMatchObject({
			createdSource: "cli",
			lastModifiedSource: "cli",
		});
		expect(initialSources.agentExpense).toMatchObject({
			createdSource: "cli_agent",
			lastModifiedSource: "cli_agent",
		});
		expect(initialSources.expenseTransactions).toHaveLength(1);
		expect(initialSources.expenseTransactions[0]?.source).toBe("cli_agent");

		await expectCliError(
			owner.client.mutation(api.cli.v1.accounts.create, {
				accountTypeId: owner.accountType._id,
				date: "2026-09-01",
				idempotencyKey: "agent-account",
				name: "Agent account",
				startingBalance: 100,
			}),
			"IDEMPOTENCY_CONFLICT"
		);

		const webUpdatedExpense = await owner.client.mutation(api.expenses.update, {
			amount: 12,
			id: agentExpense.id,
		});
		expect(webUpdatedExpense).toMatchObject({
			createdSource: "cli_agent",
			lastModifiedSource: "web",
		});
		expect(
			await owner.client.query(api.cli.v1.expenses.get, {
				expenseId: agentExpense.id,
				withSource: true,
			})
		).toMatchObject({
			actionSource: { basis: "last_modified", origin: "web" },
		});
		const webUpdateSources = await test.run(async (ctx) => ({
			account: await ctx.db.get(agentAccount.id),
			transactions: await ctx.db
				.query("account_transactions")
				.withIndex("by_expenseId", (queryBuilder) =>
					queryBuilder.eq("expenseId", agentExpense.id)
				)
				.collect(),
		}));
		expect(webUpdateSources.account?.lastModifiedSource).toBe("web");
		expect(webUpdateSources.transactions).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ amount: -2, source: "web" }),
			])
		);

		const [fromAccount, toAccount] = await Promise.all([
			owner.client.query(api.cli.v1.accounts.get, {
				accountId: agentAccount.id,
			}),
			owner.client.query(api.cli.v1.accounts.get, {
				accountId: directAccount.id,
			}),
		]);
		const transfer = await owner.client.mutation(api.cli.v1.accounts.transfer, {
			agent: true,
			amount: 5,
			date: "2026-09-03",
			expectedFromRevision: fromAccount.revision,
			expectedToRevision: toAccount.revision,
			fromAccountId: fromAccount.id,
			idempotencyKey: "agent-transfer",
			toAccountId: toAccount.id,
		});
		const transferSources = await test.run(async (ctx) => ({
			fromAccount: await ctx.db.get(fromAccount.id),
			fromTransaction: await ctx.db.get(transfer.fromTransaction.id),
			toAccount: await ctx.db.get(toAccount.id),
			toTransaction: await ctx.db.get(transfer.toTransaction.id),
			transfer: await ctx.db.get(transfer.id),
		}));
		expect(transferSources.fromAccount?.lastModifiedSource).toBe("cli_agent");
		expect(transferSources.toAccount?.lastModifiedSource).toBe("cli_agent");
		expect(transferSources.fromTransaction?.source).toBe("cli_agent");
		expect(transferSources.toTransaction?.source).toBe("cli_agent");
		expect(transferSources.transfer?.source).toBe("cli_agent");
	});

	it("keeps create dry runs, commits, replay, and revisions consistent", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "expense-flow");
		const account = await createAccount(owner.client, owner.accountType._id, {
			key: "expense-account",
			name: "Everyday",
			startingBalance: 100,
		});
		const input = {
			amount: 15,
			date: "2026-09-01",
			spentOn: "  Lunch  ",
		};
		const preview = await owner.client.query(
			api.cli.v1.expenses.previewCreate,
			input
		);
		const created = await owner.client.mutation(api.cli.v1.expenses.create, {
			...input,
			idempotencyKey: "expense-create-key",
		});
		const replay = await owner.client.mutation(api.cli.v1.expenses.create, {
			...input,
			idempotencyKey: "expense-create-key",
		});

		expect(preview).toMatchObject({
			accountEffects: [
				{
					accountId: account.id,
					balanceAfter: 85,
					balanceBefore: 100,
					delta: -15,
				},
			],
			accountId: account.id,
			accountSource: "user_default",
			amount: created.amount,
			date: created.date,
			revision: 1,
			spentOn: "Lunch",
		});
		expect(created.accountEffects).toEqual(preview.accountEffects);
		expect(created).toMatchObject({
			accountSource: "user_default",
			categorySource: "none",
		});
		expect(replay).toEqual(created);
		expect(
			(await owner.client.query(api.cli.v1.expenses.list, {})).items
		).toHaveLength(1);
		await expectCliError(
			owner.client.mutation(api.cli.v1.expenses.create, {
				...input,
				amount: 20,
				idempotencyKey: "expense-create-key",
			}),
			"IDEMPOTENCY_CONFLICT"
		);

		const updateInput = {
			amount: 18,
			expectedRevision: created.revision,
			expenseId: created.id,
		};
		const updatePreview = await owner.client.query(
			api.cli.v1.expenses.previewUpdate,
			updateInput
		);
		const updated = await owner.client.mutation(api.cli.v1.expenses.update, {
			...updateInput,
			agent: true,
			idempotencyKey: "expense-update-key",
		});
		const updateReplay = await owner.client.mutation(
			api.cli.v1.expenses.update,
			{
				agent: true,
				amount: 18,
				expectedRevision: created.revision,
				expenseId: created.id,
				idempotencyKey: "expense-update-key",
			}
		);
		expect(updatePreview).toMatchObject({
			accountEffects: [
				{
					accountId: account.id,
					balanceAfter: 82,
					balanceBefore: 85,
					delta: -3,
				},
			],
			after: { amount: 18, revision: 2 },
			before: { amount: 15, revision: 1 },
		});
		expect(updated.accountEffects).toEqual(updatePreview.accountEffects);
		expect(updated.revision).toBe(2);
		expect(updateReplay).toEqual(updated);
		const updateSources = await test.run(async (ctx) => ({
			expense: await ctx.db.get(updated.id),
			transactions: await ctx.db
				.query("account_transactions")
				.withIndex("by_expenseId", (queryBuilder) =>
					queryBuilder.eq("expenseId", updated.id)
				)
				.collect(),
		}));
		expect(updateSources.expense?.lastModifiedSource).toBe("cli_agent");
		expect(updateSources.transactions).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ amount: -3, source: "cli_agent" }),
			])
		);
		expect(
			await owner.client.query(api.cli.v1.accounts.get, {
				accountId: account.id,
			})
		).toMatchObject({ currentBalance: 82 });
		await expectCliError(
			owner.client.mutation(api.cli.v1.expenses.update, {
				amount: 19,
				expectedRevision: created.revision,
				expenseId: created.id,
				idempotencyKey: "expense-stale-key",
			}),
			"EXPENSE_REVISION_CONFLICT"
		);

		const destination = await createAccount(
			owner.client,
			owner.accountType._id,
			{
				key: "expense-destination-account",
				name: "Savings",
				startingBalance: 200,
			}
		);
		const moveInput = {
			accountId: destination.id,
			expectedRevision: updated.revision,
			expenseId: updated.id,
		};
		const movePreview = await owner.client.query(
			api.cli.v1.expenses.previewUpdate,
			moveInput
		);
		const moved = await owner.client.mutation(api.cli.v1.expenses.update, {
			...moveInput,
			idempotencyKey: "expense-move-key",
		});
		expect(movePreview.accountEffects).toEqual([
			{
				accountId: account.id,
				accountName: "Everyday",
				balanceAfter: 100,
				balanceBefore: 82,
				currency: "USD",
				delta: 18,
			},
			{
				accountId: destination.id,
				accountName: "Savings",
				balanceAfter: 182,
				balanceBefore: 200,
				currency: "USD",
				delta: -18,
			},
		]);
		expect(moved).toMatchObject({
			account: { id: destination.id },
			accountEffects: movePreview.accountEffects,
			revision: 3,
		});

		const clearInput = {
			accountId: null,
			expectedRevision: moved.revision,
			expenseId: moved.id,
		};
		const clearPreview = await owner.client.query(
			api.cli.v1.expenses.previewUpdate,
			clearInput
		);
		const cleared = await owner.client.mutation(api.cli.v1.expenses.update, {
			...clearInput,
			idempotencyKey: "expense-clear-account-key",
		});
		expect(clearPreview.accountEffects).toEqual([
			{
				accountId: destination.id,
				accountName: "Savings",
				balanceAfter: 200,
				balanceBefore: 182,
				currency: "USD",
				delta: 18,
			},
		]);
		expect(cleared).toMatchObject({
			account: null,
			accountEffects: clearPreview.accountEffects,
			revision: 4,
		});
		expect(
			await owner.client.query(api.cli.v1.accounts.get, {
				accountId: account.id,
			})
		).toMatchObject({ currentBalance: 100 });
		expect(
			await owner.client.query(api.cli.v1.accounts.get, {
				accountId: destination.id,
			})
		).toMatchObject({ currentBalance: 200 });
	});

	it("requires a current single-use deletion confirmation and replays success", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "delete-flow");
		const account = await createAccount(owner.client, owner.accountType._id, {
			key: "delete-account-key",
			name: "Delete account",
			startingBalance: 100,
		});
		const expense = await owner.client.mutation(api.cli.v1.expenses.create, {
			amount: 10,
			date: "2026-09-01",
			idempotencyKey: "delete-expense-key",
		});
		const preview = await owner.client.mutation(
			api.cli.v1.expenses.previewDelete,
			{ expenseId: expense.id }
		);
		const deleted = await owner.client.mutation(api.cli.v1.expenses.remove, {
			agent: true,
			confirmationToken: preview.confirmationToken,
			expectedRevision: preview.revision,
			expenseId: expense.id,
			idempotencyKey: "expense-delete-key",
		});
		const replay = await owner.client.mutation(api.cli.v1.expenses.remove, {
			agent: true,
			confirmationToken: preview.confirmationToken,
			expectedRevision: preview.revision,
			expenseId: expense.id,
			idempotencyKey: "expense-delete-key",
		});

		expect(deleted).toMatchObject({
			accountEffects: [
				{
					accountId: account.id,
					balanceAfter: 100,
					balanceBefore: 90,
					delta: 10,
				},
			],
			deleted: true,
			expense: { id: expense.id },
		});
		expect(preview.accountEffects).toEqual(deleted.accountEffects);
		expect(replay).toEqual(deleted);
		expect(
			await owner.client.query(api.cli.v1.accounts.get, {
				accountId: account.id,
			})
		).toMatchObject({ currentBalance: 100 });
		const deletionSources = await test.run(async (ctx) => ({
			account: await ctx.db.get(account.id),
			transactions: await ctx.db
				.query("account_transactions")
				.withIndex("by_expenseId", (queryBuilder) =>
					queryBuilder.eq("expenseId", expense.id)
				)
				.collect(),
		}));
		expect(deletionSources.account?.lastModifiedSource).toBe("cli_agent");
		expect(deletionSources.transactions).toHaveLength(2);
		expect(
			deletionSources.transactions.find(
				(transaction) => transaction.amount === 10
			)?.source
		).toBe("cli_agent");
		await expectCliError(
			owner.client.mutation(api.cli.v1.expenses.remove, {
				confirmationToken: preview.confirmationToken,
				expectedRevision: preview.revision,
				expenseId: expense.id,
				idempotencyKey: "another-delete-key",
			}),
			"DELETION_CONFIRMATION_INVALID"
		);
	});

	it("does not create provenance tombstones for unassigned expense deletion", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "unassigned-delete");
		const expense = await owner.client.mutation(api.cli.v1.expenses.create, {
			agent: true,
			amount: 7,
			date: "2026-09-01",
			idempotencyKey: "unassigned-expense",
		});
		const preview = await owner.client.mutation(
			api.cli.v1.expenses.previewDelete,
			{ expenseId: expense.id }
		);
		await owner.client.mutation(api.cli.v1.expenses.remove, {
			agent: true,
			confirmationToken: preview.confirmationToken,
			expectedRevision: preview.revision,
			expenseId: expense.id,
			idempotencyKey: "unassigned-delete",
		});

		const persisted = await test.run(async (ctx) => ({
			expense: await ctx.db.get(expense.id),
			transactions: await ctx.db
				.query("account_transactions")
				.withIndex("by_expenseId", (queryBuilder) =>
					queryBuilder.eq("expenseId", expense.id)
				)
				.collect(),
		}));
		expect(persisted.expense).toBeNull();
		expect(persisted.transactions).toEqual([]);
	});

	it("rejects expired deletion capabilities and cleans expired records", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "expiry-flow");
		const expense = await owner.client.mutation(api.cli.v1.expenses.create, {
			amount: 8,
			date: "2026-09-01",
			idempotencyKey: "expiry-create-key",
		});
		const preview = await owner.client.mutation(
			api.cli.v1.expenses.previewDelete,
			{ expenseId: expense.id }
		);
		await test.run(async (ctx) => {
			await ctx.db.patch(preview.confirmationToken, { expiresAt: 1 });
			const record = await ctx.db
				.query("cli_idempotency")
				.withIndex("by_userId_key", (queryBuilder) =>
					queryBuilder.eq("userId", owner.userId).eq("key", "expiry-create-key")
				)
				.unique();
			if (!record) {
				throw new Error("Expected an idempotency record");
			}
			await ctx.db.patch(record._id, { expiresAt: 1 });
		});
		await expectCliError(
			owner.client.mutation(api.cli.v1.expenses.remove, {
				confirmationToken: preview.confirmationToken,
				expectedRevision: preview.revision,
				expenseId: expense.id,
				idempotencyKey: "expiry-delete-key",
			}),
			"DELETION_CONFIRMATION_EXPIRED"
		);

		const cleanup = await test.mutation(
			internal.cli.v1.maintenance.cleanupExpired,
			{ now: 2 }
		);
		expect(cleanup).toEqual({
			deletionConfirmations: 1,
			idempotencyRecords: 1,
		});
		const afterRetention = await owner.client.mutation(
			api.cli.v1.expenses.create,
			{
				amount: 8,
				date: "2026-09-01",
				idempotencyKey: "expiry-create-key",
			}
		);
		expect(afterRetention.id).not.toBe(expense.id);
	});

	it("invalidates a deletion preview when the expense revision changes", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "stale-delete");
		const expense = await owner.client.mutation(api.cli.v1.expenses.create, {
			amount: 9,
			date: "2026-09-01",
			idempotencyKey: "stale-delete-create",
		});
		const preview = await owner.client.mutation(
			api.cli.v1.expenses.previewDelete,
			{ expenseId: expense.id }
		);
		await owner.client.mutation(api.cli.v1.expenses.update, {
			amount: 11,
			expectedRevision: expense.revision,
			expenseId: expense.id,
			idempotencyKey: "stale-delete-update",
		});

		await expectCliError(
			owner.client.mutation(api.cli.v1.expenses.remove, {
				confirmationToken: preview.confirmationToken,
				expectedRevision: preview.revision,
				expenseId: expense.id,
				idempotencyKey: "stale-delete-commit",
			}),
			"EXPENSE_REVISION_CONFLICT"
		);
	});

	it("binds transfers to both account revisions and replays atomically", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "transfer-flow");
		const source = await createAccount(owner.client, owner.accountType._id, {
			key: "source-account",
			name: "Source",
			startingBalance: 100,
		});
		const destination = await createAccount(
			owner.client,
			owner.accountType._id,
			{ key: "destination-account", name: "Destination", startingBalance: 25 }
		);
		const preview = await owner.client.mutation(
			api.cli.v1.accounts.previewTransfer,
			{
				amount: 30,
				date: "2026-09-02",
				expectedFromRevision: source.revision,
				expectedToRevision: destination.revision,
				fromAccountId: source.id,
				toAccountId: destination.id,
			}
		);
		expect(preview).toMatchObject({
			fromBalanceAfter: 70,
			toBalanceAfter: 55,
		});

		await owner.client.mutation(api.cli.v1.accounts.adjustBalance, {
			accountId: destination.id,
			date: "2026-09-02",
			expectedRevision: destination.revision,
			idempotencyKey: "destination-adjustment",
			newBalance: 30,
		});
		await expectCliError(
			owner.client.mutation(api.cli.v1.accounts.transfer, {
				amount: 30,
				date: "2026-09-02",
				expectedFromRevision: source.revision,
				expectedToRevision: destination.revision,
				fromAccountId: source.id,
				idempotencyKey: "stale-transfer",
				toAccountId: destination.id,
			}),
			"ACCOUNT_REVISION_CONFLICT"
		);
		const currentDestination = await owner.client.query(
			api.cli.v1.accounts.get,
			{ accountId: destination.id }
		);
		const transfer = await owner.client.mutation(api.cli.v1.accounts.transfer, {
			amount: 30,
			date: "2026-09-02",
			expectedFromRevision: source.revision,
			expectedToRevision: currentDestination.revision,
			fromAccountId: source.id,
			idempotencyKey: "valid-transfer",
			toAccountId: destination.id,
		});
		const replay = await owner.client.mutation(api.cli.v1.accounts.transfer, {
			amount: 30,
			date: "2026-09-02",
			expectedFromRevision: source.revision,
			expectedToRevision: currentDestination.revision,
			fromAccountId: source.id,
			idempotencyKey: "valid-transfer",
			toAccountId: destination.id,
		});
		expect(transfer.fromAccount.currentBalance).toBe(70);
		expect(transfer.toAccount.currentBalance).toBe(60);
		expect(transfer.warnings).toEqual([]);
		expect(transfer.fromTransaction).toMatchObject({
			accountId: source.id,
			amount: -30,
			balanceAfter: 70,
			relatedId: transfer.id,
			type: "transfer_out",
		});
		expect(transfer.toTransaction).toMatchObject({
			accountId: destination.id,
			amount: 30,
			balanceAfter: 60,
			relatedId: transfer.id,
			type: "transfer_in",
		});
		expect(replay).toEqual(transfer);
	});

	it("keeps account create and update dry runs aligned with commits", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "account-dry-runs");
		const createInput = {
			accountTypeId: owner.accountType._id,
			date: "2026-09-02",
			name: "  Daily cash  ",
			startingBalance: -10,
		};
		const preview = await owner.client.mutation(
			api.cli.v1.accounts.previewCreate,
			createInput
		);
		const created = await owner.client.mutation(api.cli.v1.accounts.create, {
			...createInput,
			idempotencyKey: "account-dry-run-create",
		});
		expect(created).toMatchObject({
			accountType: preview.accountType,
			currency: preview.currency,
			currentBalance: preview.currentBalance,
			name: preview.name,
			openingTransaction: {
				amount: -10,
				balanceAfter: -10,
				date: "2026-09-02",
				type: "opening_balance",
			},
			revision: preview.revision,
			startingBalance: preview.startingBalance,
		});
		const createReplay = await owner.client.mutation(
			api.cli.v1.accounts.create,
			{
				...createInput,
				idempotencyKey: "account-dry-run-create",
			}
		);
		expect(createReplay).toEqual(created);

		const updateInput = {
			accountId: created.id,
			expectedRevision: created.revision,
			name: "  Pocket cash  ",
		};
		const updatePreview = await owner.client.mutation(
			api.cli.v1.accounts.previewUpdate,
			updateInput
		);
		const updated = await owner.client.mutation(api.cli.v1.accounts.update, {
			...updateInput,
			agent: true,
			idempotencyKey: "account-dry-run-update",
		});
		const updateReplay = await owner.client.mutation(
			api.cli.v1.accounts.update,
			{
				...updateInput,
				agent: true,
				idempotencyKey: "account-dry-run-update",
			}
		);
		expect(updated).toMatchObject({
			name: updatePreview.after.name,
			revision: updatePreview.after.revision,
		});
		expect(updatePreview.before).toMatchObject({
			name: created.name,
			revision: created.revision,
		});
		expect(updateReplay).toEqual(updated);
		expect(
			await test.run(async (ctx) => await ctx.db.get(created.id))
		).toMatchObject({
			createdSource: "cli",
			lastModifiedSource: "cli_agent",
		});
	});

	it("enforces archive, reactivate, and default account lifecycle rules", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "account-lifecycle");
		const account = await createAccount(owner.client, owner.accountType._id, {
			key: "lifecycle-account",
			name: "Lifecycle",
			startingBalance: 10,
		});
		const archivePreview = await owner.client.mutation(
			api.cli.v1.accounts.previewArchive,
			{ accountId: account.id, expectedRevision: account.revision }
		);
		expect(archivePreview).toMatchObject({
			after: { isArchived: true, isDefault: false, revision: 2 },
			before: { isArchived: false, isDefault: true, revision: 1 },
		});
		const archived = await owner.client.mutation(api.cli.v1.accounts.archive, {
			accountId: account.id,
			expectedRevision: account.revision,
			idempotencyKey: "archive-account-key",
		});
		expect(archived).toMatchObject({
			isArchived: true,
			isDefault: false,
			revision: 2,
		});
		expect(
			await test.run(async (ctx) => await ctx.db.get(account.id))
		).toMatchObject({ lastModifiedSource: "cli" });
		await expectCliError(
			owner.client.mutation(api.cli.v1.accounts.previewSetDefault, {
				accountId: account.id,
				expectedRevision: archived.revision,
			}),
			"ACCOUNT_ARCHIVED"
		);
		await expectCliError(
			owner.client.mutation(api.cli.v1.accounts.previewBalanceAdjustment, {
				accountId: account.id,
				date: "2026-09-03",
				expectedRevision: archived.revision,
				newBalance: 20,
			}),
			"ACCOUNT_ARCHIVED"
		);

		const reactivated = await owner.client.mutation(
			api.cli.v1.accounts.reactivate,
			{
				accountId: account.id,
				agent: true,
				expectedRevision: archived.revision,
				idempotencyKey: "reactivate-account-key",
			}
		);
		expect(reactivated).toMatchObject({
			isArchived: false,
			isDefault: false,
			revision: 3,
		});
		expect(
			await test.run(async (ctx) => await ctx.db.get(account.id))
		).toMatchObject({ lastModifiedSource: "cli_agent" });
		const defaultAccount = await owner.client.mutation(
			api.cli.v1.accounts.setDefault,
			{
				accountId: account.id,
				agent: true,
				expectedRevision: reactivated.revision,
				idempotencyKey: "default-account-key",
			}
		);
		expect(defaultAccount).toMatchObject({
			isDefault: true,
			revision: 4,
		});
		expect(
			await test.run(async (ctx) => await ctx.db.get(account.id))
		).toMatchObject({ lastModifiedSource: "cli_agent" });
	});

	it("archives lifecycle batches atomically with per-account revisions", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(
			test,
			"account-batch-lifecycle"
		);
		const first = await createAccount(owner.client, owner.accountType._id, {
			key: "batch-account-first",
			name: "Batch first",
			startingBalance: 10,
		});
		const second = await createAccount(owner.client, owner.accountType._id, {
			key: "batch-account-second",
			name: "Batch second",
			startingBalance: 20,
		});
		const accounts = [
			{ accountId: first.id, expectedRevision: first.revision },
			{ accountId: second.id, expectedRevision: second.revision },
		];
		const preview = await owner.client.mutation(
			api.cli.v1.accounts.previewArchiveBatch,
			{ accounts }
		);
		expect(preview).toMatchObject([
			{ after: { isArchived: true, revision: 2 }, before: { revision: 1 } },
			{ after: { isArchived: true, revision: 2 }, before: { revision: 1 } },
		]);

		await expectCliError(
			owner.client.mutation(api.cli.v1.accounts.archiveBatch, {
				accounts: [accounts[0], { ...accounts[1], expectedRevision: 999 }],
				idempotencyKey: "archive-batch-stale",
			}),
			"ACCOUNT_REVISION_CONFLICT"
		);
		const unchanged = await Promise.all([
			owner.client.query(api.cli.v1.accounts.get, { accountId: first.id }),
			owner.client.query(api.cli.v1.accounts.get, { accountId: second.id }),
		]);
		expect(unchanged).toMatchObject([
			{ isArchived: false, revision: 1 },
			{ isArchived: false, revision: 1 },
		]);

		const archived = await owner.client.mutation(
			api.cli.v1.accounts.archiveBatch,
			{ accounts, idempotencyKey: "archive-batch-valid" }
		);
		const replay = await owner.client.mutation(
			api.cli.v1.accounts.archiveBatch,
			{
				accounts,
				idempotencyKey: "archive-batch-valid",
			}
		);
		expect(archived).toMatchObject([
			{ isArchived: true, revision: 2 },
			{ isArchived: true, revision: 2 },
		]);
		expect(replay).toEqual(archived);

		const reactivateAccounts = archived.map((account) => ({
			accountId: account.id,
			expectedRevision: account.revision,
		}));
		const reactivatePreview = await owner.client.mutation(
			api.cli.v1.accounts.previewReactivateBatch,
			{ accounts: reactivateAccounts }
		);
		expect(reactivatePreview).toMatchObject([
			{ after: { isArchived: false, revision: 3 } },
			{ after: { isArchived: false, revision: 3 } },
		]);
		const reactivated = await owner.client.mutation(
			api.cli.v1.accounts.reactivateBatch,
			{
				accounts: reactivateAccounts,
				idempotencyKey: "reactivate-batch-valid",
			}
		);
		expect(reactivated).toMatchObject([
			{ isArchived: false, revision: 3 },
			{ isArchived: false, revision: 3 },
		]);
	});

	it("returns adjustment ledger references and preserves zero-delta no-ops", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "adjustment-results");
		const account = await createAccount(owner.client, owner.accountType._id, {
			key: "adjustment-account",
			name: "Adjustable",
			startingBalance: 20,
		});
		const preview = await owner.client.mutation(
			api.cli.v1.accounts.previewBalanceAdjustment,
			{
				accountId: account.id,
				date: "2026-09-03",
				expectedRevision: account.revision,
				newBalance: -5,
				note: "  Reconcile  ",
			}
		);
		expect(preview).toMatchObject({
			adjustment: -25,
			resultingBalance: -5,
			warnings: ["NEGATIVE_BALANCE"],
		});
		const adjusted = await owner.client.mutation(
			api.cli.v1.accounts.adjustBalance,
			{
				accountId: account.id,
				agent: true,
				date: "2026-09-03",
				expectedRevision: account.revision,
				idempotencyKey: "negative-adjustment-key",
				newBalance: -5,
				note: "  Reconcile  ",
			}
		);
		expect(adjusted).toMatchObject({
			account: { currentBalance: -5, revision: 2 },
			adjustment: -25,
			transaction: {
				accountId: account.id,
				amount: -25,
				balanceAfter: -5,
				note: "Reconcile",
				type: "manual_adjustment",
			},
			warnings: ["NEGATIVE_BALANCE"],
		});
		const adjustmentSources = await test.run(async (ctx) => ({
			account: await ctx.db.get(account.id),
			transaction: adjusted.transaction
				? await ctx.db.get(adjusted.transaction.id)
				: null,
		}));
		expect(adjustmentSources.account?.lastModifiedSource).toBe("cli_agent");
		expect(adjustmentSources.transaction?.source).toBe("cli_agent");
		const noOp = await owner.client.mutation(
			api.cli.v1.accounts.adjustBalance,
			{
				accountId: account.id,
				date: "2026-09-03",
				expectedRevision: adjusted.account.revision,
				idempotencyKey: "zero-adjustment-key",
				newBalance: -5,
			}
		);
		expect(noOp).toMatchObject({
			account: { currentBalance: -5, revision: 2 },
			adjustment: 0,
			transaction: null,
		});
		expect(
			await test.run(async (ctx) => await ctx.db.get(account.id))
		).toMatchObject({ lastModifiedSource: "cli_agent", revision: 2 });
	});

	it("rejects archived account types and previews transfers in the preferred currency", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "account-validation");
		const source = await createAccount(owner.client, owner.accountType._id, {
			key: "validation-source",
			name: "Source",
			startingBalance: 100,
		});
		const destination = await createAccount(
			owner.client,
			owner.accountType._id,
			{ key: "validation-destination", name: "Destination", startingBalance: 0 }
		);
		const archivedTypeId = await test.run(
			async (ctx) =>
				await ctx.db.insert("account_types", {
					balanceNature: "asset",
					createdAt: 1,
					isArchived: true,
					name: "Archived type",
					normalizedName: "archived type",
					order: 100,
					userId: owner.userId,
				})
		);
		await expectCliError(
			owner.client.mutation(api.cli.v1.accounts.previewCreate, {
				accountTypeId: archivedTypeId,
				date: "2026-09-03",
				name: "Invalid",
				startingBalance: 0,
			}),
			"INVALID_INPUT"
		);
		await expectCliError(
			owner.client.mutation(api.cli.v1.accounts.previewUpdate, {
				accountId: source.id,
				accountTypeId: archivedTypeId,
				expectedRevision: source.revision,
			}),
			"INVALID_INPUT"
		);
		expect(
			await owner.client.mutation(api.cli.v1.accounts.previewTransfer, {
				amount: 5,
				date: "2026-09-03",
				expectedFromRevision: source.revision,
				expectedToRevision: destination.revision,
				fromAccountId: source.id,
				toAccountId: destination.id,
			})
		).toMatchObject({ amount: 5, currency: "USD" });
	});

	it("allows only one competing update at the same expense revision", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "concurrent-updates");
		const expense = await owner.client.mutation(api.cli.v1.expenses.create, {
			amount: 5,
			date: "2026-09-02",
			idempotencyKey: "concurrent-create-key",
		});

		const results = await Promise.allSettled([
			owner.client.mutation(api.cli.v1.expenses.update, {
				amount: 6,
				expectedRevision: expense.revision,
				expenseId: expense.id,
				idempotencyKey: "concurrent-update-one",
			}),
			owner.client.mutation(api.cli.v1.expenses.update, {
				amount: 7,
				expectedRevision: expense.revision,
				expenseId: expense.id,
				idempotencyKey: "concurrent-update-two",
			}),
		]);
		const fulfilled = results.filter((result) => result.status === "fulfilled");
		const rejected = results.filter((result) => result.status === "rejected");

		expect(fulfilled).toHaveLength(1);
		expect(rejected).toHaveLength(1);
		expect(getCliErrorCode(rejected[0]?.reason)).toBe(
			"EXPENSE_REVISION_CONFLICT"
		);
		const current = await owner.client.query(api.cli.v1.expenses.get, {
			expenseId: expense.id,
		});
		expect(current.revision).toBe(2);
	});

	it("returns aggregated context and cursor-stable account transactions", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "context-flow");
		const account = await createAccount(owner.client, owner.accountType._id, {
			key: "context-account",
			name: "Wallet",
			startingBalance: 100,
		});
		const context = await owner.client.query(api.cli.v1.context.get, {
			date: "2026-09-01",
			timezone: "Asia/Kolkata",
		});
		expect(context).toMatchObject({
			accounts: [{ id: account.id }],
			capabilities: { schemaVersion: 1 },
			currency: "USD",
			dateSource: "explicit",
			timezone: "Asia/Kolkata",
			userId: owner.userId,
		});
		await owner.client.mutation(api.cli.v1.accounts.adjustBalance, {
			accountId: account.id,
			date: "2026-09-01",
			expectedRevision: account.revision,
			idempotencyKey: "context-adjustment",
			newBalance: 90,
		});

		const firstPage = await owner.client.query(
			api.cli.v1.accounts.listTransactions,
			{ accountId: account.id, limit: 1 }
		);
		expect(firstPage.items).toHaveLength(1);
		const allIds = new Set(firstPage.items.map((item) => item.id));
		if (firstPage.nextCursor) {
			const secondPage = await owner.client.query(
				api.cli.v1.accounts.listTransactions,
				{
					accountId: account.id,
					cursor: firstPage.nextCursor,
					limit: 1,
				}
			);
			for (const item of secondPage.items) {
				expect(allIds.has(item.id)).toBe(false);
			}
		}
	});

	it("initializes legacy revisions and increments Web and ledger mutations", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "revision-migration");
		const legacy = await test.run(async (ctx) => {
			const accountId = await ctx.db.insert("accounts", {
				accountTypeId: owner.accountType._id,
				createdAt: 1,
				currentBalance: 50,
				name: "Legacy account",
				startingBalance: 50,
				userId: owner.userId,
			});
			const expenseId = await ctx.db.insert("expenses", {
				accountId,
				amount: 5,
				createdAt: 1,
				date: "2026-09-01",
				spentOn: " Legacy Shop ",
				userId: owner.userId,
			});
			return { accountId, expenseId };
		});

		const [accountMigration, expenseMigration, searchMigration] =
			await Promise.all([
				test.mutation(
					internal.cli.v1.maintenance.initializeAccountRevisions,
					{}
				),
				test.mutation(
					internal.cli.v1.maintenance.initializeExpenseRevisions,
					{}
				),
				test.mutation(
					internal.cli.v1.maintenance.initializeExpenseSearchFields,
					{}
				),
			]);
		expect(accountMigration.updated).toBe(1);
		expect(expenseMigration.updated).toBe(1);
		expect(searchMigration.updated).toBe(1);
		const initialized = await test.run(async (ctx) => ({
			account: await ctx.db.get(legacy.accountId),
			expense: await ctx.db.get(legacy.expenseId),
		}));
		expect(initialized.account?.revision).toBe(1);
		expect(initialized.expense?.revision).toBe(1);
		expect(initialized.expense?.normalizedSpentOn).toBe("legacy shop");

		const webExpense = await owner.client.mutation(api.expenses.create, {
			accountId: legacy.accountId,
			amount: 10,
			date: "2026-09-02",
		});
		expect(webExpense.revision).toBe(1);
		const webUpdated = await owner.client.mutation(api.expenses.update, {
			amount: 12,
			id: webExpense._id,
		});
		expect(webUpdated.revision).toBe(2);
		const accountAfterLedgerWrites = await owner.client.query(
			api.cli.v1.accounts.get,
			{ accountId: legacy.accountId }
		);
		expect(accountAfterLedgerWrites.revision).toBe(3);
	});

	it("applies category inference only to create after three matching histories", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "category-inference");
		const august = await owner.client.mutation(api.cycles.create, {
			endDate: "2026-09-01",
			name: "August",
			startDate: "2026-08-01",
		});
		const september = await owner.client.mutation(api.cycles.create, {
			endDate: "2026-10-01",
			name: "September",
			startDate: "2026-09-01",
		});
		if (!(august && september)) {
			throw new Error("Expected cycles");
		}
		const augustCategory = await owner.client.mutation(api.categories.create, {
			cycleId: august._id,
			name: "Groceries",
		});
		const septemberCategory = await owner.client.mutation(
			api.categories.create,
			{ cycleId: september._id, name: "Groceries" }
		);
		if (!(augustCategory && septemberCategory)) {
			throw new Error("Expected categories");
		}
		await forEachSequential(
			["2026-08-10", "2026-08-20", "2026-08-30"].entries(),
			async ([index, date]) => {
				await owner.client.mutation(api.cli.v1.expenses.create, {
					amount: 10 + index,
					categoryId: augustCategory._id,
					date,
					idempotencyKey: `history-expense-${index}`,
					spentOn: "Local Market",
				});
			}
		);
		await test.run(async (ctx) => {
			await forEachSequential(
				Array.from({ length: 501 }, (_, value) => value),
				async (index) => {
					await ctx.db.insert("expenses", {
						amount: 1,
						categoryId: augustCategory._id,
						createdAt: 1000 + index,
						cycleId: august._id,
						date: "2026-08-31",
						normalizedSpentOn: `noise ${index}`,
						revision: 1,
						spentOn: `Noise ${index}`,
						userId: owner.userId,
					});
				}
			);
		});
		const preview = await owner.client.query(
			api.cli.v1.expenses.previewCreate,
			{ amount: 20, date: "2026-09-02", spentOn: " local market " }
		);
		expect(preview).toMatchObject({
			categoryId: septemberCategory._id,
			categorySource: "history",
		});
	});

	it("increments expense revisions for indirect Web tag and category edits", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "indirect-revisions");
		const cycle = await owner.client.mutation(api.cycles.create, {
			endDate: "2026-10-01",
			name: "September",
			startDate: "2026-09-01",
		});
		if (!cycle) {
			throw new Error("Expected a cycle");
		}
		const category = await owner.client.mutation(api.categories.create, {
			cycleId: cycle._id,
			name: "Food",
		});
		const tagId = await owner.client.mutation(api.tags.create, {
			name: "work",
		});
		if (!category) {
			throw new Error("Expected a category");
		}
		const expense = await owner.client.mutation(api.cli.v1.expenses.create, {
			amount: 14,
			categoryId: category._id,
			date: "2026-09-02",
			idempotencyKey: "indirect-revision-create",
			tagIds: [tagId],
		});

		await owner.client.mutation(api.tags.remove, { tagId });
		const afterTagRemoval = await owner.client.query(api.cli.v1.expenses.get, {
			expenseId: expense.id,
		});
		expect(afterTagRemoval).toMatchObject({ revision: 2, tags: [] });

		await owner.client.mutation(api.categories.remove, {
			categoryId: category._id,
		});
		const afterCategoryRemoval = await owner.client.query(
			api.cli.v1.expenses.get,
			{ expenseId: expense.id }
		);
		expect(afterCategoryRemoval).toMatchObject({
			category: null,
			revision: 3,
		});
	});

	it("paginates expenses deterministically without duplicate records", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "expense-pagination");
		await forEachSequential(
			["2026-09-01", "2026-09-02", "2026-09-03"].entries(),
			async ([index, date]) => {
				await owner.client.mutation(api.cli.v1.expenses.create, {
					amount: index + 1,
					date,
					idempotencyKey: `pagination-expense-${index}`,
				});
			}
		);

		const seenIds = new Set<string>();
		async function visitPage(cursor?: string): Promise<void> {
			const page = await owner.client.query(api.cli.v1.expenses.list, {
				cursor,
				limit: 1,
			});
			for (const expense of page.items) {
				expect(seenIds.has(expense.id)).toBe(false);
				seenIds.add(expense.id);
			}
			if (page.nextCursor) {
				await visitPage(page.nextCursor);
			}
		}
		await visitPage();

		expect(seenIds.size).toBe(3);
	});

	it("searches older owned rows through empty windows without duplicating tied entries", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "search-owner");
		const other = await createAuthenticatedUser(test, "search-other");
		const tag = await owner.client.mutation(api.tags.create, {
			name: "Travel",
		});
		const expectedIds = await test.run(async ({ db }) => {
			const row = {
				amount: 48,
				createdAt: 1,
				date: "2026-02-11",
				spentOn: "Rail pass",
				userId: owner.userId,
			};
			await forEachSequential(
				Array.from({ length: 84 }, (_, index) => index),
				async () => {
					await db.insert("expenses", {
						...row,
						date: "2026-09-01",
						spentOn: "Fictional groceries",
						tagIds: [tag],
					});
				}
			);
			await db.insert("expenses", {
				...row,
				tagIds: [tag],
				userId: other.userId,
			});
			await db.insert("expenses", row);
			return [
				await db.insert("expenses", { ...row, tagIds: [tag] }),
				await db.insert("expenses", { ...row, tagIds: [tag] }),
			];
		});

		const args = {
			from: "2026-02-11",
			limit: 21,
			search: "  rAiL PaSs ",
			tagIds: [tag],
		};
		const first = await owner.client.query(api.cli.v1.expenses.search, args);
		expect(first).toMatchObject({ hasMore: true, items: [] });
		const cursor = first.nextCursor;
		if (!cursor) {
			throw new Error("Expected a search cursor");
		}
		expect(cursor.toLowerCase()).not.toContain("rail pass");
		await expectCliError(
			owner.client.query(api.cli.v1.expenses.search, {
				...args,
				cursor,
				search: "other",
			}),
			"INVALID_INPUT"
		);
		await expectCliError(
			owner.client.query(api.cli.v1.expenses.search, {
				...args,
				cursor,
				limit: 20,
			}),
			"INVALID_INPUT"
		);
		await expectCliError(
			owner.client.query(api.cli.v1.expenses.list, { cursor }),
			"INVALID_INPUT"
		);
		const unfiltered = await owner.client.query(api.cli.v1.expenses.search, {
			limit: 1,
			search: "rail pass",
		});
		if (!unfiltered.nextCursor) {
			throw new Error("Expected a search cursor");
		}
		await expectCliError(
			other.client.query(api.cli.v1.expenses.search, {
				cursor: unfiltered.nextCursor,
				limit: 1,
				search: "rail pass",
			}),
			"INVALID_INPUT"
		);

		const seenIds: string[] = [];
		let page = first;
		for (let window = 1; page.nextCursor && window <= 6; window += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: Each request needs the previous page cursor.
			page = await owner.client.query(api.cli.v1.expenses.search, {
				...args,
				cursor: page.nextCursor,
				search: "rail pass",
			});
			if (window < 4) {
				expect(page.items).toEqual([]);
			}
			seenIds.push(...page.items.map((expense) => expense.id));
		}
		expect(page.hasMore).toBe(false);
		expect(seenIds).toHaveLength(expectedIds.length);
		expect(new Set(seenIds)).toEqual(new Set(expectedIds));

		const tied = await owner.client.query(api.cli.v1.expenses.search, {
			...args,
			limit: 1,
			to: "2026-02-11",
		});
		if (!tied.nextCursor) {
			throw new Error("Expected a continuation for tied dates");
		}
		const second = await owner.client.query(api.cli.v1.expenses.search, {
			...args,
			cursor: tied.nextCursor,
			limit: 1,
			to: "2026-02-11",
		});
		expect(
			new Set([...tied.items, ...second.items].map((expense) => expense.id))
		).toEqual(new Set(expectedIds));
	});

	it("retries an oversized search window without skipping its first or last match", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "search-byte-limit");
		const expected = await test.run(async ({ db }) => {
			const row = { amount: 48, createdAt: 1, userId: owner.userId };
			const newest = await db.insert("expenses", {
				...row,
				date: "2026-09-30",
				spentOn: "Rail pass",
			});
			await forEachSequential([1, 2, 3, 4, 5], async (createdAt) => {
				await db.insert("expenses", {
					...row,
					createdAt,
					date: "2026-09-15",
					spentOn: "x".repeat(450_000),
				});
			});
			const oldest = await db.insert("expenses", {
				...row,
				date: "2026-09-01",
				spentOn: "Rail pass",
			});
			return [newest, oldest];
		});
		const read = async (cursor?: string) =>
			await owner.client.query(api.cli.v1.expenses.search, {
				cursor,
				limit: 8,
				search: "rail pass",
			});
		let page = await read();
		expect(page).toMatchObject({ hasMore: true, items: [] });
		const seen: string[] = [];
		await forEachSequential([1, 2, 3, 4], async () => {
			if (page.nextCursor) {
				page = await read(page.nextCursor);
				seen.push(...page.items.map((expense) => expense.id));
			}
		});
		expect(seen).toEqual(expected);
		expect(page.hasMore).toBe(false);
	});

	it("matches real displayed dates, category and archived account names but not placeholders or amounts", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "search-labels");
		const account = await createAccount(owner.client, owner.accountType._id, {
			key: "search-label-account",
			name: "Travel Card",
			startingBalance: 0,
		});
		const cycle = await owner.client.mutation(api.cycles.create, {
			endDate: "2026-03-01",
			name: "Fictional Cycle",
			startDate: "2026-02-01",
		});
		if (!cycle) {
			throw new Error("Expected a cycle");
		}
		const category = await owner.client.mutation(api.categories.create, {
			cycleId: cycle._id,
			name: "Commuting",
		});
		if (!category) {
			throw new Error("Expected a category");
		}
		const expenseId = await test.run(async ({ db }) => {
			await db.patch(account.id, { isArchived: true });
			const row = {
				amount: 48,
				createdAt: 1,
				date: "2026-02-11",
				userId: owner.userId,
			};
			await db.insert("expenses", { ...row, date: "2026-02-12" });
			return await db.insert("expenses", {
				...row,
				accountId: account.id,
				categoryId: category._id,
				cycleId: cycle._id,
			});
		});
		await forEachSequential(
			["2026-02-11", "AVEL CARD", "ommut"],
			async (search) => {
				const page = await owner.client.query(api.cli.v1.expenses.search, {
					search,
				});
				expect(page.items.map((expense) => expense.id)).toEqual([expenseId]);
			}
		);
		await forEachSequential(
			[
				"48",
				"Unassigned",
				"Uncategorized",
				"Fictional Cycle",
				"card commuting",
			],
			async (search) => {
				expect(
					await owner.client.query(api.cli.v1.expenses.search, { search })
				).toEqual({
					hasMore: false,
					items: [],
					nextCursor: null,
				});
			}
		);
		expect(
			(
				await owner.client.query(api.cli.v1.expenses.search, {
					search: "card",
					unassigned: true,
				})
			).items
		).toEqual([]);
	});

	it("totals only owned expenses matching inclusive dates and every tag", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "total-owner");
		const other = await createAuthenticatedUser(test, "total-other");
		const firstTag = await owner.client.mutation(api.tags.create, {
			name: "Travel",
		});
		const secondTag = await owner.client.mutation(api.tags.create, {
			name: "Work",
		});
		const foreignTag = await other.client.mutation(api.tags.create, {
			name: "Foreign",
		});
		await test.run(async ({ db }) => {
			await db.patch(owner.userId, { currency: "INR" });
			const rows = [
				{
					amount: 12.24,
					date: "2026-09-01",
					tagIds: [firstTag, secondTag],
					userId: owner.userId,
				},
				{
					amount: 0.25,
					date: "2026-09-30",
					tagIds: [firstTag, secondTag],
					userId: owner.userId,
				},
				{
					amount: 100,
					date: "2026-09-30",
					tagIds: [firstTag],
					userId: owner.userId,
				},
				{
					amount: 100,
					date: "2026-10-01",
					tagIds: [firstTag, secondTag],
					userId: owner.userId,
				},
				{
					amount: 100,
					date: "2026-09-30",
					tagIds: [firstTag, secondTag],
					userId: other.userId,
				},
			];
			await forEachSequential(rows, async (row) => {
				await db.insert("expenses", { ...row, createdAt: 1 });
			});
		});

		expect(
			await owner.client.query(api.cli.v1.expenses.totals, {
				from: "2026-09-01",
				tagIds: [firstTag, secondTag],
				to: "2026-09-30",
				unassigned: true,
				uncategorized: true,
			})
		).toEqual({ amount: 12.49, currency: "INR", matchedCount: 2 });
		expect(
			await owner.client.query(api.cli.v1.expenses.totals, {
				from: "2026-11-01",
			})
		).toEqual({
			amount: 0,
			currency: null,
			matchedCount: 0,
		});
		await expectCliError(
			owner.client.query(api.cli.v1.expenses.totals, { tagIds: [foreignTag] }),
			"RESOURCE_NOT_FOUND"
		);
	});

	it.each(["from", "to"] as const)(
		"rejects an explicitly empty %s date bound for list, search and totals",
		async (bound) => {
			const test = createBackendTest();
			const { client } = await createAuthenticatedUser(
				test,
				"empty-expense-date"
			);
			const filters = { [bound]: "" };
			await expectCliError(
				client.query(api.cli.v1.expenses.list, filters),
				"INVALID_INPUT"
			);
			await expectCliError(
				client.query(api.cli.v1.expenses.search, {
					...filters,
					search: "rail",
				}),
				"INVALID_INPUT"
			);
			await expectCliError(
				client.query(api.cli.v1.expenses.totals, filters),
				"INVALID_INPUT"
			);
		}
	);

	it("totals archived and unassigned expenses using the preferred currency", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "total-currency");
		const account = await createAccount(owner.client, owner.accountType._id, {
			key: "total-archive-key",
			name: "Archived Wallet",
			startingBalance: 100,
		});
		await test.run(async ({ db }) => {
			await db.patch(owner.userId, { currency: "USD" });
			await db.patch(account.id, { isArchived: true });
			const common = { createdAt: 1, date: "2026-09-01", userId: owner.userId };
			await db.insert("expenses", {
				...common,
				accountId: account.id,
				amount: 25,
			});
			await db.insert("expenses", { ...common, amount: 2 });
		});

		expect(
			await owner.client.query(api.cli.v1.expenses.totals, {
				accountId: account.id,
			})
		).toEqual({
			amount: 25,
			currency: "USD",
			matchedCount: 1,
		});
		expect(await owner.client.query(api.cli.v1.expenses.totals, {})).toEqual({
			amount: 27,
			currency: "USD",
			matchedCount: 2,
		});
	});

	it("succeeds at the candidate cap and rejects over-cap scans even with no matches", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "total-cap");
		const tag = await owner.client.mutation(api.tags.create, {
			name: "Sparse",
		});
		await test.run(async ({ db }) => {
			await forEachSequential(
				Array.from({ length: 501 }, (_, i) => i),
				async (i) => {
					await db.insert("expenses", {
						amount: 1,
						createdAt: i,
						date: i < 500 ? "2026-09-01" : "2026-09-02",
						userId: owner.userId,
					});
				}
			);
		});

		expect(
			await owner.client.query(api.cli.v1.expenses.totals, { to: "2026-09-01" })
		).toMatchObject({
			amount: 500,
			matchedCount: 500,
		});
		await expectCliError(
			owner.client.query(api.cli.v1.expenses.totals, { tagIds: [tag] }),
			"RESOURCE_LIMIT_EXCEEDED"
		);
	});

	it("returns stable supporting reads and exclusive cycle boundaries", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "supporting-reads");
		const other = await createAuthenticatedUser(test, "supporting-reads-other");
		const september = await owner.client.mutation(api.cycles.create, {
			endDate: "2026-10-01",
			name: "September",
			startDate: "2026-09-01",
		});
		const october = await owner.client.mutation(api.cycles.create, {
			endDate: "2026-11-01",
			name: "October",
			startDate: "2026-10-01",
		});
		if (!(september && october)) {
			throw new Error("Expected cycles");
		}
		const category = await owner.client.mutation(api.categories.create, {
			cycleId: september._id,
			name: "Food",
			plannedAmount: 100,
		});
		if (!category) {
			throw new Error("Expected a category");
		}
		await owner.client.mutation(api.tags.create, { name: "essential" });
		await owner.client.mutation(api.cli.v1.expenses.create, {
			amount: 25,
			categoryId: category._id,
			date: "2026-09-30",
			idempotencyKey: "supporting-read-expense",
		});

		const [
			cycles,
			septemberCurrent,
			octoberCurrent,
			categories,
			tags,
			summary,
		] = await Promise.all([
			owner.client.query(api.cli.v1.resources.listCycles, {}),
			owner.client.query(api.cli.v1.resources.getCurrentCycle, {
				date: "2026-09-30",
			}),
			owner.client.query(api.cli.v1.resources.getCurrentCycle, {
				date: "2026-10-01",
			}),
			owner.client.query(api.cli.v1.resources.listCategories, {
				cycleId: september._id,
			}),
			owner.client.query(api.cli.v1.resources.listTags, {}),
			owner.client.query(api.cli.v1.resources.getSummary, {
				cycleId: september._id,
				today: "2026-09-02",
			}),
		]);

		expect(cycles.map((cycle) => cycle.id)).toEqual([
			october._id,
			september._id,
		]);
		expect(septemberCurrent?.id).toBe(september._id);
		expect(octoberCurrent?.id).toBe(october._id);
		expect(categories).toMatchObject([
			{ id: category._id, name: "Food", plannedAmount: 100 },
		]);
		expect(tags).toMatchObject([{ name: "essential" }]);
		expect(summary).toMatchObject({
			cycle: { id: september._id },
			daysRemaining: 29,
			remaining: 75,
			totalPlanned: 100,
			totalSpent: 25,
		});
		await expectCliError(
			other.client.query(api.cli.v1.resources.listCategories, {
				cycleId: september._id,
			}),
			"RESOURCE_NOT_FOUND"
		);
	});

	it("preserves the CLI local-default date source in context", async () => {
		const test = createBackendTest();
		const owner = await createAuthenticatedUser(test, "local-context-date");
		const context = await owner.client.query(api.cli.v1.context.get, {
			date: "2026-09-02",
			dateSource: "local_default",
			timezone: "Asia/Kolkata",
		});

		expect(context).toMatchObject({
			dateSource: "local_default",
			effectiveDate: "2026-09-02",
			timezone: "Asia/Kolkata",
		});
	});
});
