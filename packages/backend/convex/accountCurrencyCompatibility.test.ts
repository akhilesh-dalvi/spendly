// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";

const setup = async (recordedIdentity = true) => {
	const test = convexTest(schema, modules);
	const owner = test.withIdentity({ subject: "account-currency-owner" });
	const userId = await owner.mutation(api.users.create, {
		email: "account-currency@example.com",
	});
	const [type] = await owner.query(api.accountTypes.list, {});
	if (!type) {
		throw new Error("Expected account type");
	}
	const account = await owner.mutation(api.accounts.create, {
		accountTypeId: type._id,
		date: "2026-09-01",
		name: "Recorded USD account",
		startingBalance: 100,
	});
	if (recordedIdentity) {
		// Represent the explicit identity owned by an MCP-created account, not a
		// per-account currency setting on the preference-based Web/CLI surface.
		await test.run(
			async (ctx) => await ctx.db.patch(account._id, { currency: "USD" })
		);
	}
	return { account, owner, test, type, userId };
};

describe("read-only recorded balance", () => {
	it("keeps the recorded unit after a preference change and leaves existing reads alone", async () => {
		const { account, owner } = await setup();
		await owner.mutation(api.users.updateCurrency, { currency: "EUR" });
		const args = { accountId: account._id };
		const expected = {
			amount: 100,
			currency: "USD",
			id: account._id,
			moneyStatus: "known",
			name: account.name,
		};
		expect(await owner.query(api.accounts.getRecordedBalance, args)).toEqual(
			expected
		);
		expect(
			await owner.query(api.cli.v1.accounts.getRecordedBalance, args)
		).toEqual(expected);
		expect(await owner.query(api.accounts.get, args)).toEqual(account);
		expect(await owner.query(api.cli.v1.accounts.get, args)).toMatchObject({
			currency: "EUR",
			currentBalance: 100,
		});
	});

	it("does not use an opening ledger entry or preference to fill a missing account unit", async () => {
		const { owner, type } = await setup(false);
		await owner.mutation(api.users.updateCurrency, { currency: "INR" });
		const legacy = await owner.mutation(api.accounts.create, {
			accountTypeId: type._id,
			date: "2026-09-01",
			name: "Legacy cash",
			startingBalance: 0,
		});
		const args = { accountId: legacy._id };
		const ledger = await owner.query(api.accounts.listTransactions, args);
		expect(ledger).toEqual([
			expect.objectContaining({ amount: 0, currencySnapshot: "INR" }),
		]);
		const expected = {
			amount: 0,
			currency: null,
			id: legacy._id,
			moneyStatus: "unknown",
			name: "Legacy cash",
		};
		expect(await owner.query(api.accounts.getRecordedBalance, args)).toEqual(
			expected
		);
		expect(
			await owner.query(api.cli.v1.accounts.getRecordedBalance, args)
		).toEqual(expected);
		expect(await owner.query(api.accounts.listTransactions, args)).toEqual(
			ledger
		);
	});

	it.each([
		[
			{ currency: "INR", currentBalance: -25.2 },
			{ amount: -25.2, currency: "INR", moneyStatus: "known" },
		],
		[
			{ currency: "XYZ", currentBalance: -0.125 },
			{ amount: -0.125, currency: null, moneyStatus: "unsupported" },
		],
		[
			{ currency: "JPY", startingBalance: 0.5 },
			{ amount: null, currency: null, moneyStatus: "unavailable" },
		],
		[
			{ currency: undefined, currentBalance: Number.MAX_SAFE_INTEGER + 1 },
			{ amount: null, currency: null, moneyStatus: "unavailable" },
		],
	])(
		"keeps signs and fails closed on unusable saved amounts: %j",
		async (patch, expected) => {
			const { account, owner, test } = await setup();
			await test.run(async (ctx) => await ctx.db.patch(account._id, patch));
			const args = { accountId: account._id };
			const result = { ...expected, id: account._id, name: account.name };
			expect(await owner.query(api.accounts.getRecordedBalance, args)).toEqual(
				result
			);
			expect(
				await owner.query(api.cli.v1.accounts.getRecordedBalance, args)
			).toEqual(result);
		}
	);

	it("does not disclose an owned balance to another user or a signed-out client", async () => {
		const { account, test } = await setup();
		const outsider = test.withIdentity({ subject: "outside-account-owner" });
		await outsider.mutation(api.users.create, {
			email: "outsider@example.com",
		});
		const args = { accountId: account._id };
		await expect(
			outsider.query(api.accounts.getRecordedBalance, args)
		).rejects.toThrow("UNAUTHORIZED");
		await expect(
			outsider.query(api.cli.v1.accounts.getRecordedBalance, args)
		).rejects.toThrow("RESOURCE_NOT_FOUND");
		await expect(
			test.query(api.accounts.getRecordedBalance, args)
		).rejects.toThrow("UNAUTHENTICATED");
		await expect(
			test.query(api.cli.v1.accounts.getRecordedBalance, args)
		).rejects.toThrow("AUTHENTICATION_REQUIRED");
	});
});

describe("legacy currency evidence preview", () => {
	it("keeps the saved account amount unlabelled while showing recorded ledger and expense evidence", async () => {
		const { owner, type } = await setup(false);
		await owner.mutation(api.users.updateCurrency, { currency: "INR" });
		const account = await owner.mutation(api.accounts.create, {
			accountTypeId: type._id,
			date: "2026-09-01",
			name: "Legacy cash",
			startingBalance: 100,
		});
		await owner.mutation(api.expenses.create, {
			accountId: account._id,
			amount: 25,
			date: "2026-09-02",
			spentOn: "Fictional expense",
		});
		const args = { accountId: account._id };
		const expected = {
			account: {
				current: { amount: 75, currency: null, moneyStatus: "unknown" },
				opening: { amount: 100, currency: null, moneyStatus: "unknown" },
			},
			expenses: [
				expect.objectContaining({
					date: "2026-09-02",
					money: { amount: 25, currency: "INR", moneyStatus: "known" },
				}),
			],
			ledger: [
				expect.objectContaining({
					amount: { amount: 100, currency: "INR", moneyStatus: "known" },
					type: "opening_balance",
				}),
				expect.objectContaining({
					amount: { amount: -25, currency: null, moneyStatus: "unknown" },
					balanceAfter: { amount: 75, currency: null, moneyStatus: "unknown" },
				}),
			],
			limitations: [],
			status: "preview",
		};
		const result = await owner.query(
			api.accounts.getLegacyCurrencyReview,
			args
		);
		expect(result).toMatchObject(expected);
		await owner.mutation(api.users.updateCurrency, { currency: "USD" });
		expect(
			await owner.query(api.accounts.getLegacyCurrencyReview, args)
		).toEqual(result);
		expect(
			await owner.query(api.accounts.getRecordedBalance, args)
		).toMatchObject({
			currency: null,
			moneyStatus: "unknown",
		});
	});

	it("updates the preview when a raw record changes and withholds unsafe amounts", async () => {
		const { account, owner, test } = await setup(false);
		const args = { accountId: account._id };
		const before = await owner.query(
			api.accounts.getLegacyCurrencyReview,
			args
		);
		const [opening] = await owner.query(api.accounts.listTransactions, args);
		if (!(before.status === "preview" && opening)) {
			throw new Error("Expected opening evidence");
		}
		await test.run(async (ctx) => {
			await ctx.db.patch(opening._id, {
				balanceAfter: Number.POSITIVE_INFINITY,
				currencySnapshot: "JPY",
			});
		});
		const after = await owner.query(api.accounts.getLegacyCurrencyReview, args);
		expect(after).toMatchObject({
			ledger: [
				expect.objectContaining({
					amount: { amount: 100, currency: "JPY", moneyStatus: "known" },
					balanceAfter: {
						amount: null,
						currency: null,
						moneyStatus: "unavailable",
					},
				}),
			],
			limitations: ["opening_incomplete"],
			status: "preview",
		});
		if (after.status !== "preview") {
			throw new Error("Expected changed evidence");
		}
		expect(after.snapshot).not.toBe(before.snapshot);
	});

	it("flags unlinked expenses and does not read the other side of transfers", async () => {
		const { account, owner, test, userId } = await setup(false);
		await test.run(async (ctx) => {
			await ctx.db.insert("expenses", {
				accountId: account._id,
				amount: 5,
				createdAt: 1,
				date: "2026-09-02",
				userId,
			});
			await ctx.db.insert("account_transactions", {
				accountId: account._id,
				amount: 25,
				balanceAfter: 125,
				createdAt: 1,
				date: "2026-09-03",
				type: "transfer_in",
				userId,
			});
		});
		expect(
			await owner.query(api.accounts.getLegacyCurrencyReview, {
				accountId: account._id,
			})
		).toMatchObject({
			limitations: [
				"expense_links_incomplete",
				"transfer_counterparts_not_reviewed",
			],
			status: "preview",
		});
	});

	it("marks negative expense amounts invalid without rounding or replacing them with zero", async () => {
		const { account, owner, test, userId } = await setup(false);
		await test.run(async (ctx) => {
			await ctx.db.insert("expenses", {
				accountId: account._id,
				amount: -5,
				createdAt: 1,
				currencySnapshot: "USD",
				date: "2026-09-02",
				userId,
			});
		});
		expect(
			await owner.query(api.accounts.getLegacyCurrencyReview, {
				accountId: account._id,
			})
		).toMatchObject({
			expenses: [
				expect.objectContaining({
					money: { amount: null, currency: null, moneyStatus: "unavailable" },
				}),
			],
			status: "preview",
		});
	});

	it("refuses a partial preview when the combined account sources exceed the row limit", async () => {
		const { account, owner, test, userId } = await setup(false);
		await test.run(async (ctx) => {
			await Promise.all(
				Array.from({ length: 49 }, (_, index) =>
					ctx.db.insert("account_transactions", {
						accountId: account._id,
						amount: 1,
						balanceAfter: 101 + index,
						createdAt: index,
						date: "2026-09-02",
						type: "manual_adjustment",
						userId,
					})
				)
			);
		});
		const args = { accountId: account._id };
		expect(
			await owner.query(api.accounts.getLegacyCurrencyReview, args)
		).toMatchObject({ status: "preview" });
		await test.run(async (ctx) => {
			await ctx.db.insert("expenses", {
				accountId: account._id,
				amount: 5,
				createdAt: 1,
				date: "2026-09-03",
				userId,
			});
		});
		expect(
			await owner.query(api.accounts.getLegacyCurrencyReview, args)
		).toEqual({ rowLimit: 50, status: "row_limit" });
	});

	it("does not expose evidence from foreign accounts or cross-owner links", async () => {
		const { account, owner, test } = await setup(false);
		const outsider = test.withIdentity({ subject: "outsider-review" });
		const otherUserId = await outsider.mutation(api.users.create, {
			email: "outside-review@example.com",
		});
		const args = { accountId: account._id };
		await expect(
			outsider.query(api.accounts.getLegacyCurrencyReview, args)
		).rejects.toThrow("UNAUTHORIZED");
		await expect(
			test.query(api.accounts.getLegacyCurrencyReview, args)
		).rejects.toThrow("UNAUTHENTICATED");
		await test.run(async (ctx) => {
			await ctx.db.insert("expenses", {
				accountId: account._id,
				amount: 5,
				createdAt: 1,
				date: "2026-09-03",
				userId: otherUserId,
			});
		});
		expect(
			await owner.query(api.accounts.getLegacyCurrencyReview, args)
		).toEqual({ status: "invalid_links" });
	});

	it.each(["INR", "XYZ"])(
		"does not offer legacy review to replace a stored unit: %s",
		async (currency) => {
			const { account, owner, test } = await setup();
			await test.run(
				async (ctx) => await ctx.db.patch(account._id, { currency })
			);
			expect(
				await owner.query(api.accounts.getLegacyCurrencyReview, {
					accountId: account._id,
				})
			).toEqual({ status: "not_legacy" });
		}
	);
});

describe("display-only account currency confirmation", () => {
	it("saves owner evidence for the reviewed balance without changing recorded money", async () => {
		const { account, owner, test } = await setup(false);
		const args = { accountId: account._id };
		await owner.mutation(api.expenses.create, {
			...args,
			amount: 25,
			date: "2026-09-02",
		});
		await owner.mutation(api.users.updateCurrency, { currency: "EUR" });
		const before = await owner.query(
			api.accounts.getLegacyCurrencyReview,
			args
		);
		if (before.status !== "preview") {
			throw new Error("Expected a reviewable legacy balance");
		}
		const ledger = await owner.query(api.accounts.listTransactions, args);
		await owner.mutation(api.accounts.confirmLegacyCurrency, {
			...args,
			checkedOwnRecords: true,
			currency: "USD",
			reviewVersion: before.reviewVersion,
		});
		expect(
			await owner.query(api.accounts.getLegacyCurrencyReview, args)
		).toMatchObject({
			account: {
				current: { amount: 75, currency: null, moneyStatus: "unknown" },
			},
			confirmation: { currency: "USD", status: "current" },
			expenses: before.expenses,
			snapshot: before.snapshot,
		});
		expect(
			await owner.query(api.accounts.getRecordedBalance, args)
		).toMatchObject({
			amount: 75,
			currency: null,
			moneyStatus: "unknown",
		});
		expect(
			await owner.query(api.cli.v1.accounts.getRecordedBalance, args)
		).toMatchObject({
			amount: 75,
			currency: null,
			moneyStatus: "unknown",
		});
		expect(await owner.query(api.accounts.listTransactions, args)).toEqual(
			ledger
		);
		const [expense] = before.expenses;
		if (!expense) {
			throw new Error("Expected a linked expense in the review");
		}
		await test.run(
			async (ctx) => await ctx.db.patch(expense.id, { currencySnapshot: "EUR" })
		);
		const changed = await owner.query(
			api.accounts.getLegacyCurrencyReview,
			args
		);
		if (changed.status !== "preview") {
			throw new Error("Expected a review of changed records");
		}
		expect(changed.confirmation).toEqual({ status: "stale" });
		await expect(
			owner.mutation(api.accounts.confirmLegacyCurrency, {
				...args,
				checkedOwnRecords: true,
				currency: "USD",
				reviewVersion: changed.reviewVersion,
			})
		).rejects.toThrow("LEGACY_CURRENCY_CONFIRMATION_BLOCKED");
	});

	it("withdraws the display confirmation after a native balance change and requires a fresh review", async () => {
		const { account, owner } = await setup(false);
		const args = { accountId: account._id };
		const original = await owner.query(
			api.accounts.getLegacyCurrencyReview,
			args
		);
		if (original.status !== "preview") {
			throw new Error("Expected a reviewable legacy balance");
		}
		const confirm = {
			...args,
			checkedOwnRecords: true,
			currency: "USD",
			reviewVersion: original.reviewVersion,
		} as const;
		await owner.mutation(api.accounts.confirmLegacyCurrency, confirm);
		const saved = await owner.query(api.accounts.getLegacyCurrencyReview, args);
		if (saved.status !== "preview") {
			throw new Error("Expected a saved confirmation");
		}
		await owner.mutation(api.accounts.updateBalance, {
			...args,
			date: "2026-09-05",
			newBalance: 82,
		});
		const changed = await owner.query(
			api.accounts.getLegacyCurrencyReview,
			args
		);
		expect(changed).toMatchObject({
			account: {
				current: { amount: 82, currency: null, moneyStatus: "unknown" },
			},
			confirmation: { status: "stale" },
			status: "preview",
		});
		await expect(
			owner.mutation(api.accounts.confirmLegacyCurrency, {
				...confirm,
				reviewVersion: saved.reviewVersion,
			})
		).rejects.toThrow("LEGACY_CURRENCY_REVIEW_STALE");
		if (changed.status !== "preview") {
			throw new Error("Expected a fresh legacy review");
		}
		await owner.mutation(api.accounts.confirmLegacyCurrency, {
			...confirm,
			reviewVersion: changed.reviewVersion,
		});
		expect(
			await owner.query(api.accounts.getLegacyCurrencyReview, args)
		).toMatchObject({ confirmation: { currency: "USD", status: "current" } });
	});

	it("does not overwrite a newer confirmation from another view of the same records", async () => {
		const { account, owner, test } = await setup(false);
		const args = { accountId: account._id };
		const [opening] = await owner.query(api.accounts.listTransactions, args);
		if (!opening) {
			throw new Error("Expected an opening entry");
		}
		await test.run(
			async (ctx) =>
				await ctx.db.patch(opening._id, { currencySnapshot: undefined })
		);
		const original = await owner.query(
			api.accounts.getLegacyCurrencyReview,
			args
		);
		if (original.status !== "preview") {
			throw new Error("Expected a reviewable legacy balance");
		}
		const confirm = {
			...args,
			checkedOwnRecords: true,
			reviewVersion: original.reviewVersion,
		} as const;
		await owner.mutation(api.accounts.confirmLegacyCurrency, {
			...confirm,
			currency: "USD",
		});
		await expect(
			owner.mutation(api.accounts.confirmLegacyCurrency, {
				...confirm,
				currency: "INR",
			})
		).rejects.toThrow("LEGACY_CURRENCY_REVIEW_STALE");
		expect(
			await owner.query(api.accounts.getLegacyCurrencyReview, args)
		).toMatchObject({
			confirmation: { currency: "USD", status: "current" },
			snapshot: original.snapshot,
		});
	});

	it("rejects another owner, conflict, unsafe money, and incomplete evidence without saving a label", async () => {
		const { account, owner, test } = await setup(false);
		const args = { accountId: account._id };
		const outsider = test.withIdentity({
			subject: "outside-confirmation-owner",
		});
		await outsider.mutation(api.users.create, {
			email: "outside-confirmation@example.com",
		});
		const review = await owner.query(
			api.accounts.getLegacyCurrencyReview,
			args
		);
		if (review.status !== "preview") {
			throw new Error("Expected a reviewable legacy balance");
		}
		const confirm = {
			...args,
			checkedOwnRecords: true,
			currency: "USD",
			reviewVersion: review.reviewVersion,
		} as const;
		await expect(
			outsider.mutation(api.accounts.confirmLegacyCurrency, confirm)
		).rejects.toThrow("UNAUTHORIZED");
		await expect(
			test.mutation(api.accounts.confirmLegacyCurrency, confirm)
		).rejects.toThrow("UNAUTHENTICATED");
		await expect(
			owner.mutation(api.accounts.confirmLegacyCurrency, {
				...confirm,
				currency: "INR",
			})
		).rejects.toThrow("LEGACY_CURRENCY_CONFIRMATION_BLOCKED");
		const [opening] = await owner.query(api.accounts.listTransactions, args);
		if (!opening) {
			throw new Error("Expected an opening entry");
		}
		await test.run(
			async (ctx) =>
				await ctx.db.patch(account._id, {
					currentBalance: Number.MAX_SAFE_INTEGER + 1,
				})
		);
		const unsafe = await owner.query(
			api.accounts.getLegacyCurrencyReview,
			args
		);
		if (unsafe.status !== "preview") {
			throw new Error("Expected to see invalid stored money");
		}
		await expect(
			owner.mutation(api.accounts.confirmLegacyCurrency, {
				...confirm,
				reviewVersion: unsafe.reviewVersion,
			})
		).rejects.toThrow("LEGACY_CURRENCY_CONFIRMATION_BLOCKED");
		await test.run(async (ctx) => {
			await ctx.db.patch(account._id, { currentBalance: 100 });
			await ctx.db.delete(opening._id);
		});
		const incomplete = await owner.query(
			api.accounts.getLegacyCurrencyReview,
			args
		);
		if (incomplete.status !== "preview") {
			throw new Error("Expected to see incomplete evidence");
		}
		await expect(
			owner.mutation(api.accounts.confirmLegacyCurrency, {
				...confirm,
				reviewVersion: incomplete.reviewVersion,
			})
		).rejects.toThrow("LEGACY_CURRENCY_CONFIRMATION_BLOCKED");
		expect(
			await owner.query(api.accounts.getLegacyCurrencyReview, args)
		).toMatchObject({ confirmation: null });
	});
});

describe("legacy writers and MCP recorded account currency", () => {
	it("keeps Web-created accounts preference-based without inventing MCP account identity", async () => {
		const { account, test } = await setup(false);
		expect(
			(await test.run(async (ctx) => await ctx.db.get(account._id)))?.currency
		).toBeUndefined();
	});

	it("preserves explicit MCP account identity without changing Web account projection", async () => {
		const { account, owner, test } = await setup();
		expect(account).not.toHaveProperty("currency");
		expect(
			await test.run(async (ctx) => await ctx.db.get(account._id))
		).toMatchObject({
			currency: "USD",
			currentBalance: 100,
		});
		expect(
			await owner.query(api.accounts.listTransactions, {
				accountId: account._id,
			})
		).toEqual([
			expect.objectContaining({ balanceAfter: 100, currencySnapshot: "USD" }),
		]);
		await owner.mutation(api.accounts.updateBalance, {
			accountId: account._id,
			date: "2026-09-02",
			expectedRecordedCurrency: "USD",
			newBalance: 90,
		});
		expect(
			await test.run(async (ctx) => await ctx.db.get(account._id))
		).toMatchObject({ currency: "USD" });
		expect(
			await owner.query(api.accounts.listTransactions, {
				accountId: account._id,
			})
		).toContainEqual(
			expect.objectContaining({
				amount: -10,
				currencySnapshot: "USD",
				type: "manual_adjustment",
			})
		);
	});

	it("requires a matching recorded unit in Web and preserves it across preference changes", async () => {
		const { account, owner } = await setup();
		await owner.mutation(api.users.updateCurrency, { currency: "EUR" });
		const input = {
			accountId: account._id,
			date: "2026-09-02",
			newBalance: 75,
		};
		const opening = await owner.query(api.accounts.listTransactions, {
			accountId: account._id,
		});
		expect(
			await owner.query(api.accounts.getBalanceAdjustmentContext, {
				accountId: account._id,
			})
		).toEqual({ amount: 100, currency: "USD", status: "recorded" });
		await expect(
			owner.mutation(api.accounts.updateBalance, input)
		).rejects.toThrow("BALANCE_ADJUSTMENT_CURRENCY_CHANGED");
		await expect(
			owner.mutation(api.accounts.updateBalance, {
				...input,
				expectedRecordedCurrency: "EUR",
			})
		).rejects.toThrow("BALANCE_ADJUSTMENT_CURRENCY_CHANGED");
		expect(
			await owner.query(api.accounts.get, { accountId: account._id })
		).toEqual(account);
		expect(
			await owner.query(api.accounts.listTransactions, {
				accountId: account._id,
			})
		).toEqual(opening);
		await owner.mutation(api.accounts.updateBalance, {
			...input,
			expectedRecordedCurrency: "USD",
		});
		await owner.mutation(api.accounts.updateBalance, {
			...input,
			expectedRecordedCurrency: "USD",
		});
		expect(
			await owner.query(api.accounts.getRecordedBalance, {
				accountId: account._id,
			})
		).toMatchObject({ amount: 75, currency: "USD", moneyStatus: "known" });
		expect(
			await owner.query(api.accounts.get, { accountId: account._id })
		).toMatchObject({ lastModifiedSource: "web", revision: 2 });
		const ledger = await owner.query(api.accounts.listTransactions, {
			accountId: account._id,
		});
		expect(ledger.filter((row) => row.type === "opening_balance")).toEqual(
			opening
		);
		expect(
			ledger.filter((row) => row.type === "manual_adjustment")
		).toMatchObject([
			{ amount: -25, balanceAfter: 75, currencySnapshot: "USD", source: "web" },
		]);
	});

	it.each([
		{ guard: { expectedPreferredCurrency: "USD" }, name: "a guarded" },
		{ guard: {}, name: "an unguarded" },
	])(
		"refuses a CLI adjustment in another currency, then saves $name one that matches",
		async ({ guard }) => {
			const { account, owner } = await setup();
			const args = { accountId: account._id };
			const preview = {
				...args,
				date: "2026-09-02",
				expectedRevision: 1,
				newBalance: 75,
			};
			const commit = { ...preview, idempotencyKey: "guarded-cli-adjustment" };
			const opening = await owner.query(api.accounts.listTransactions, args);
			await owner.mutation(api.users.updateCurrency, { currency: "EUR" });
			await expect(
				owner.mutation(api.cli.v1.accounts.previewBalanceAdjustment, preview)
			).rejects.toThrow("recorded currency differs");
			await expect(
				owner.mutation(api.cli.v1.accounts.adjustBalance, {
					...commit,
					expectedPreferredCurrency: "EUR",
				})
			).rejects.toThrow("recorded currency differs");
			await expect(
				owner.mutation(api.cli.v1.accounts.adjustBalance, commit)
			).rejects.toThrow("recorded currency differs");
			await owner.mutation(api.users.updateCurrency, { currency: "USD" });
			await expect(
				owner.mutation(api.cli.v1.accounts.adjustBalance, {
					...commit,
					expectedPreferredCurrency: "EUR",
				})
			).rejects.toThrow("PREFERRED_CURRENCY_CONFLICT");
			expect(await owner.query(api.accounts.get, args)).toEqual(account);
			expect(await owner.query(api.accounts.listTransactions, args)).toEqual(
				opening
			);
			expect(
				await owner.mutation(
					api.cli.v1.accounts.previewBalanceAdjustment,
					preview
				)
			).toMatchObject({
				adjustment: -25,
				currency: "USD",
				preferredCurrency: "USD",
				resultingBalance: 75,
			});
			const reviewed = { ...commit, ...guard };
			const result = await owner.mutation(
				api.cli.v1.accounts.adjustBalance,
				reviewed
			);
			expect(result).toMatchObject({
				account: { currency: "USD", revision: 2 },
				adjustment: -25,
				currency: "USD",
				resultingBalance: 75,
			});
			await owner.mutation(api.users.updateCurrency, { currency: "EUR" });
			expect(
				await owner.mutation(api.cli.v1.accounts.adjustBalance, reviewed)
			).toEqual(result);
			expect(
				await owner.query(api.cli.v1.accounts.getRecordedBalance, args)
			).toMatchObject({ amount: 75, currency: "USD", moneyStatus: "known" });
			const ledger = await owner.query(api.accounts.listTransactions, args);
			expect(
				ledger.filter((row) => row.type === "manual_adjustment")
			).toMatchObject([
				{
					amount: -25,
					balanceAfter: 75,
					currencySnapshot: "USD",
					source: "cli",
				},
			]);
		}
	);

	it.each([
		{ currency: "JPY", error: "MONEY_PRECISION_INVALID", newBalance: 75.25 },
		{
			currency: "USD",
			error: "MONEY_AMOUNT_UNSAFE",
			newBalance: Number.MAX_SAFE_INTEGER,
		},
		{
			currency: "USD",
			error: "MONEY_AMOUNT_UNSAFE",
			newBalance: -90_071_992_547_400,
		},
	] as const)(
		"rejects invalid $currency target or delta atomically: $newBalance",
		async ({ currency, newBalance, error }) => {
			const { account, owner, test } = await setup();
			await test.run(
				async ({ db }) => await db.patch(account._id, { currency })
			);
			const args = { accountId: account._id };
			const opening = await owner.query(api.accounts.listTransactions, args);
			await expect(
				owner.mutation(api.accounts.updateBalance, {
					...args,
					expectedRecordedCurrency: currency,
					newBalance,
				})
			).rejects.toThrow(error);
			expect(
				await owner.query(api.accounts.getRecordedBalance, args)
			).toMatchObject({ amount: 100, currency });
			expect(await owner.query(api.accounts.listTransactions, args)).toEqual(
				opening
			);
		}
	);

	it.each([undefined, "XXX", "USD"] as const)(
		"blocks a stale reviewed unit or untrusted stored money: %s",
		async (currency) => {
			const { account, owner, test } = await setup();
			await test.run(
				async ({ db }) =>
					await db.patch(account._id, { currency, currentBalance: 100.001 })
			);
			const args = { accountId: account._id };
			const before = await owner.query(api.accounts.get, args);
			expect(
				await owner.query(api.accounts.getBalanceAdjustmentContext, args)
			).toEqual({ status: currency === undefined ? "legacy" : "blocked" });
			await expect(
				owner.mutation(api.accounts.updateBalance, {
					...args,
					expectedRecordedCurrency: "USD",
					newBalance: 75,
				})
			).rejects.toThrow(
				currency === undefined
					? "BALANCE_ADJUSTMENT_CURRENCY_CHANGED"
					: "BALANCE_ADJUSTMENT_CURRENCY_UNAVAILABLE"
			);
			expect(await owner.query(api.accounts.get, args)).toEqual(before);
		}
	);

	it("invalidates only the mismatched transfer side and preserves old ledger snapshots", async () => {
		const { account, owner, test, type } = await setup();
		await owner.mutation(api.users.updateCurrency, { currency: "EUR" });
		const destination = await owner.mutation(api.accounts.create, {
			accountTypeId: type._id,
			date: "2026-09-01",
			name: "Recorded EUR account",
			startingBalance: 20,
		});
		await test.run(
			async (ctx) => await ctx.db.patch(destination._id, { currency: "EUR" })
		);
		await owner.mutation(api.accounts.transfer, {
			amount: 10,
			date: "2026-09-02",
			fromAccountId: account._id,
			toAccountId: destination._id,
		});
		const [from, to] = await test.run(
			async (ctx) =>
				await Promise.all([
					ctx.db.get(account._id),
					ctx.db.get(destination._id),
				])
		);
		expect(from?.currency).toBeUndefined();
		expect(from?.currentBalance).toBe(90);
		expect(to).toMatchObject({ currency: "EUR", currentBalance: 30 });
		const ledger = await owner.query(api.accounts.listTransactions, {});
		expect(
			ledger.find((row) => row.type === "transfer_out")?.currencySnapshot
		).toBeUndefined();
		expect(
			ledger.find((row) => row.type === "transfer_in")?.currencySnapshot
		).toBe("EUR");
		expect(
			ledger.find(
				(row) => row.type === "opening_balance" && row.accountId === account._id
			)?.currencySnapshot
		).toBe("USD");
	});

	it("retains legacy expense refund behavior but does not infer its currency", async () => {
		const { account, owner, test, userId } = await setup();
		const expenseId = await test.run(
			async (ctx) =>
				await ctx.db.insert("expenses", {
					accountId: account._id,
					amount: 10,
					createdAt: 1,
					date: "2026-09-01",
					userId,
				})
		);
		await owner.mutation(api.expenses.remove, { id: expenseId });
		const stored = await test.run(async (ctx) => await ctx.db.get(account._id));
		expect(stored?.currentBalance).toBe(110);
		expect(stored?.currency).toBeUndefined();
		const ledger = await owner.query(api.accounts.listTransactions, {
			accountId: account._id,
		});
		expect(
			ledger.find((row) => row.expenseId === expenseId)?.currencySnapshot
		).toBeUndefined();
		expect(
			ledger.find((row) => row.type === "opening_balance")?.currencySnapshot
		).toBe("USD");
	});

	it("does not relabel an expense correction after preferences change", async () => {
		const { account, owner, test } = await setup();
		const expense = await owner.mutation(api.expenses.create, {
			accountId: account._id,
			amount: 10,
			date: "2026-09-01",
		});
		expect(expense.currencySnapshot).toBe("USD");
		await owner.mutation(api.users.updateCurrency, { currency: "EUR" });
		const metadata = await owner.mutation(api.expenses.update, {
			id: expense._id,
			spentOn: "New note",
		});
		expect(metadata.currencySnapshot).toBe("USD");
		const correction = await owner.mutation(api.expenses.update, {
			amount: 12,
			id: expense._id,
		});
		expect(correction.amount).toBe(12);
		expect(correction.currencySnapshot).toBeUndefined();
		const stored = await test.run(async (ctx) => await ctx.db.get(account._id));
		expect(stored?.currentBalance).toBe(88);
		expect(stored?.currency).toBeUndefined();
	});

	it.each([undefined, "ZZZ", "USD"])(
		"does not invent units or reject legacy precision for preference %s",
		async (currency) => {
			const { owner, test, type, userId } = await setup();
			await test.run(async (ctx) => await ctx.db.patch(userId, { currency }));
			const account = await owner.mutation(api.accounts.create, {
				accountTypeId: type._id,
				date: "2026-09-01",
				name: "Legacy precision",
				startingBalance: 1.234,
			});
			const stored = await test.run(
				async (ctx) => await ctx.db.get(account._id)
			);
			expect(stored?.currentBalance).toBe(1.234);
			expect(stored?.currency).toBeUndefined();
			const ledger = await owner.query(api.accounts.listTransactions, {
				accountId: account._id,
			});
			expect(ledger[0]?.currencySnapshot).toBeUndefined();
			const expense = await owner.mutation(api.expenses.create, {
				accountId: null,
				amount: 0.123,
				date: "2026-09-01",
			});
			expect(expense.currencySnapshot).toBeUndefined();
		}
	);
});
