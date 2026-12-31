import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import { mutation, type QueryCtx, query } from "../../_generated/server";
import { accountTypeBalanceNatureValidator } from "../../accountTypeValidators";
import {
	commitAccountArchive,
	commitAccountCreate,
	commitAccountUpdate,
	commitBalanceAdjustment,
	commitDefaultAccount,
	commitTransfer,
	prepareAccountArchive,
	prepareAccountCreate,
	prepareAccountUpdate,
	prepareBalanceAdjustment,
	prepareDefaultAccount,
	prepareTransfer,
	readRecordedAccountBalance,
	recordedBalanceValidator,
} from "../../domain/accountOperations";
import {
	type ActionSource,
	actionSourceValidator,
	resolveCliActionSource,
} from "../../domain/actionSource";
import { executeIdempotentMutation } from "../../domain/idempotency";
import { balanceBefore, withBalancesByDate } from "../../domain/ledgerBalances";
import { INITIAL_REVISION } from "../../domain/revisions";
import { getOtherAccounts } from "../../domain/transferAccounts";
import { getCurrentUser, validateAccountOwnership } from "../../helpers";
import { forEachSequential } from "../../lib/async";
import { withCliErrors } from "./errors";
import {
	assertExpectedPreferredCurrency,
	getEffectivePreferredCurrency,
} from "./financialCurrency";
import { presentAccount, presentTransaction } from "./presenters";
import {
	accountCreateProposalValidator,
	accountCreateResultValidator,
	accountSummaryValidator,
	accountTransactionValidator,
	balanceAdjustmentPreviewValidator,
	balanceAdjustmentResultValidator,
	transferPreviewValidator,
	transferResultValidator,
} from "./validators";

const DEFAULT_PAGE_SIZE = 50;
const MAXIMUM_PAGE_SIZE = 100;
const MAXIMUM_ACCOUNTS = 1000;
const MAXIMUM_BATCH_ACCOUNTS = 100;
const MAXIMUM_NEWER_TRANSACTIONS = 20_000;

const normalizeLimit = (limit: number | undefined): number => {
	const resolved = limit ?? DEFAULT_PAGE_SIZE;
	if (
		!(
			Number.isInteger(resolved) &&
			resolved > 0 &&
			resolved <= MAXIMUM_PAGE_SIZE
		)
	) {
		throw new ConvexError("INVALID_LIMIT");
	}
	return resolved;
};

export const list = query({
	args: { includeArchived: v.optional(v.boolean()) },
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const accounts = await ctx.db
				.query("accounts")
				.withIndex("by_userId", (queryBuilder) =>
					queryBuilder.eq("userId", user._id)
				)
				.take(MAXIMUM_ACCOUNTS + 1);
			if (accounts.length > MAXIMUM_ACCOUNTS) {
				throw new ConvexError("RESOURCE_LIMIT_EXCEEDED");
			}
			const visible = accounts
				.filter((account) => args.includeArchived || !account.isArchived)
				.sort((left, right) => {
					const archivedOrder =
						Number(left.isArchived ?? false) -
						Number(right.isArchived ?? false);
					return archivedOrder || left.name.localeCompare(right.name);
				});
			return await Promise.all(
				visible.map((account) => presentAccount(ctx, account, user))
			);
		}),
	returns: v.array(accountSummaryValidator),
});

const presentAccountActionSource = (account: {
	createdSource?: ActionSource;
	lastModifiedSource?: ActionSource;
}) => {
	if (account.lastModifiedSource !== undefined) {
		return {
			basis: "last_modified",
			origin: account.lastModifiedSource,
		} as const;
	}
	if (account.createdSource !== undefined) {
		return {
			basis: "creation_fallback",
			origin: account.createdSource,
		} as const;
	}
	return null;
};

export const get = query({
	args: {
		accountId: v.id("accounts"),
		withSource: v.optional(v.boolean()),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const account = await validateAccountOwnership(
				ctx,
				args.accountId,
				user._id
			);
			return {
				...(await presentAccount(ctx, account, user)),
				...(args.withSource
					? { actionSource: presentAccountActionSource(account) }
					: {}),
			};
		}),
	returns: v.object({
		...accountSummaryValidator.fields,
		actionSource: v.optional(
			v.union(
				v.null(),
				v.object({
					basis: v.union(
						v.literal("last_modified"),
						v.literal("creation_fallback")
					),
					origin: actionSourceValidator,
				})
			)
		),
	}),
});

export const getRecordedBalance = query({
	args: { accountId: v.id("accounts") },
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			return await readRecordedAccountBalance(ctx, user._id, args.accountId);
		}),
	returns: recordedBalanceValidator,
});

const queryNewestTransactions = (ctx: QueryCtx, accountId: Id<"accounts">) =>
	ctx.db
		.query("account_transactions")
		.withIndex("by_accountId_date_createdAt", (queryBuilder) =>
			queryBuilder.eq("accountId", accountId)
		)
		.order("desc");

/** The balance after an entry, once every newer one is taken off. */
const getBalanceByDate = async (
	ctx: QueryCtx,
	account: Doc<"accounts">,
	transactionId: Id<"account_transactions">
): Promise<number> => {
	let balance = account.currentBalance;
	let newer = 0;
	for await (const transaction of queryNewestTransactions(ctx, account._id)) {
		if (transaction._id === transactionId) {
			break;
		}
		newer += 1;
		if (newer > MAXIMUM_NEWER_TRANSACTIONS) {
			throw new ConvexError("RESOURCE_LIMIT_EXCEEDED");
		}
		balance = balanceBefore(balance, transaction);
	}
	return balance;
};

export const listTransactions = query({
	args: {
		accountId: v.id("accounts"),
		cursor: v.optional(v.string()),
		limit: v.optional(v.number()),
		withSource: v.optional(v.boolean()),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const account = await validateAccountOwnership(
				ctx,
				args.accountId,
				user._id
			);
			const page = await queryNewestTransactions(ctx, account._id).paginate({
				cursor: args.cursor ?? null,
				numItems: normalizeLimit(args.limit),
			});
			const [first] = page.page;
			const transactions = first
				? withBalancesByDate(
						page.page,
						await getBalanceByDate(ctx, account, first._id)
					)
				: [];
			const otherAccounts = await getOtherAccounts(ctx, transactions);
			return {
				hasMore: !page.isDone,
				items: transactions.map((transaction) => {
					const other = otherAccounts.get(transaction._id);
					return {
						...presentTransaction(transaction),
						...(other
							? { otherAccount: { id: other._id, name: other.name } }
							: {}),
						...(args.withSource
							? {
									actionSource:
										transaction.source === undefined
											? null
											: {
													basis: "recorded" as const,
													origin: transaction.source,
												},
								}
							: {}),
					};
				}),
				nextCursor: page.isDone ? null : page.continueCursor,
			};
		}),
	returns: v.object({
		hasMore: v.boolean(),
		items: v.array(
			v.object({
				...accountTransactionValidator.fields,
				actionSource: v.optional(
					v.union(
						v.null(),
						v.object({
							basis: v.literal("recorded"),
							origin: actionSourceValidator,
						})
					)
				),
				/** The account on the other side of a transfer. */
				otherAccount: v.optional(
					v.object({ id: v.id("accounts"), name: v.string() })
				),
			})
		),
		nextCursor: v.union(v.string(), v.null()),
	}),
});

export const previewCreate = mutation({
	args: {
		accountTypeId: v.id("account_types"),
		date: v.string(),
		name: v.string(),
		startingBalance: v.number(),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const prepared = await prepareAccountCreate(ctx, { ...args, user });
			const type = prepared.accountType;
			return {
				accountType: {
					balanceNature: type.balanceNature,
					color: type.color ?? null,
					icon: type.icon ?? null,
					id: type._id,
					name: type.name,
				},
				currency: getEffectivePreferredCurrency(user.currency),
				currentBalance: prepared.startingBalance,
				date: prepared.date,
				name: prepared.name,
				preferredCurrency: getEffectivePreferredCurrency(user.currency),
				revision: INITIAL_REVISION,
				startingBalance: prepared.startingBalance,
			};
		}),
	returns: accountCreateProposalValidator,
});

export const create = mutation({
	args: {
		accountTypeId: v.id("account_types"),
		agent: v.optional(v.boolean()),
		date: v.string(),
		expectedBalanceNature: v.optional(accountTypeBalanceNatureValidator),
		expectedPreferredCurrency: v.optional(v.string()),
		idempotencyKey: v.string(),
		name: v.string(),
		startingBalance: v.number(),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const {
				agent,
				expectedBalanceNature,
				expectedPreferredCurrency,
				idempotencyKey,
				...input
			} = args;
			const source = resolveCliActionSource(agent);
			return await executeIdempotentMutation(ctx, {
				execute: async () => {
					assertExpectedPreferredCurrency(
						user.currency,
						expectedPreferredCurrency
					);
					const prepared = await prepareAccountCreate(ctx, { ...input, user });
					if (
						expectedBalanceNature !== undefined &&
						expectedBalanceNature !== prepared.accountType.balanceNature
					) {
						throw new ConvexError("ACCOUNT_TYPE_BALANCE_NATURE_CONFLICT");
					}
					const { account, openingTransaction } = await commitAccountCreate(
						ctx,
						{
							prepared,
							source,
							user,
						}
					);
					const currentUser = (await ctx.db.get(user._id)) ?? user;
					return {
						...(await presentAccount(ctx, account, currentUser)),
						openingTransaction: presentTransaction(openingTransaction),
					};
				},
				key: idempotencyKey,
				operation: "accounts.create",
				request: {
					...input,
					expectedBalanceNature,
					expectedPreferredCurrency,
					source,
				},
				userId: user._id,
			});
		}),
	returns: accountCreateResultValidator,
});

export const previewUpdate = mutation({
	args: {
		accountId: v.id("accounts"),
		accountTypeId: v.optional(v.id("account_types")),
		expectedRevision: v.optional(v.number()),
		name: v.optional(v.string()),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const { accountId, ...input } = args;
			const prepared = await prepareAccountUpdate(ctx, {
				accountId,
				input,
				userId: user._id,
			});
			return {
				after: await presentAccount(ctx, prepared.after, user),
				before: await presentAccount(ctx, prepared.before, user),
			};
		}),
	returns: v.object({
		after: accountSummaryValidator,
		before: accountSummaryValidator,
	}),
});

export const update = mutation({
	args: {
		accountId: v.id("accounts"),
		accountTypeId: v.optional(v.id("account_types")),
		agent: v.optional(v.boolean()),
		expectedRevision: v.number(),
		idempotencyKey: v.string(),
		name: v.optional(v.string()),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const { accountId, agent, idempotencyKey, ...input } = args;
			const source = resolveCliActionSource(agent);
			return await executeIdempotentMutation(ctx, {
				execute: async () => {
					const account = await commitAccountUpdate(ctx, {
						accountId,
						input,
						source,
						userId: user._id,
					});
					return await presentAccount(ctx, account, user);
				},
				key: idempotencyKey,
				operation: "accounts.update",
				request: { accountId, ...input, source },
				userId: user._id,
			});
		}),
	returns: accountSummaryValidator,
});

const previewArchiveHandler = async (
	ctx: Parameters<typeof prepareAccountArchive>[0],
	args: {
		accountId: Parameters<typeof prepareAccountArchive>[1]["accountId"];
		expectedRevision?: number;
		isArchived: boolean;
	}
) => {
	const user = await getCurrentUser(ctx);
	const prepared = await prepareAccountArchive(ctx, { ...args, user });
	const afterUser =
		args.isArchived && user.defaultAccountId === args.accountId
			? { ...user, defaultAccountId: undefined }
			: user;
	return {
		after: await presentAccount(ctx, prepared.after, afterUser),
		before: await presentAccount(ctx, prepared.before, user),
	};
};

export const previewArchive = mutation({
	args: {
		accountId: v.id("accounts"),
		expectedRevision: v.optional(v.number()),
	},
	handler: async (ctx, args) =>
		await withCliErrors(
			async () =>
				await previewArchiveHandler(ctx, { ...args, isArchived: true })
		),
	returns: v.object({
		after: accountSummaryValidator,
		before: accountSummaryValidator,
	}),
});

export const previewReactivate = mutation({
	args: {
		accountId: v.id("accounts"),
		expectedRevision: v.optional(v.number()),
	},
	handler: async (ctx, args) =>
		await withCliErrors(
			async () =>
				await previewArchiveHandler(ctx, { ...args, isArchived: false })
		),
	returns: v.object({
		after: accountSummaryValidator,
		before: accountSummaryValidator,
	}),
});

const lifecycleBatchAccountValidator = v.object({
	accountId: v.id("accounts"),
	expectedRevision: v.number(),
});

const validateLifecycleBatch = <Account extends { accountId: unknown }>(
	accounts: readonly Account[]
): void => {
	if (accounts.length === 0 || accounts.length > MAXIMUM_BATCH_ACCOUNTS) {
		throw new ConvexError("INVALID_INPUT");
	}
	const uniqueIds = new Set(
		accounts.map((account) => String(account.accountId))
	);
	if (uniqueIds.size !== accounts.length) {
		throw new ConvexError("INVALID_INPUT");
	}
};

const previewArchiveBatchHandler = async (
	ctx: Parameters<typeof prepareAccountArchive>[0],
	args: {
		accounts: Array<{
			accountId: Parameters<typeof prepareAccountArchive>[1]["accountId"];
			expectedRevision: number;
		}>;
		isArchived: boolean;
	}
) => {
	validateLifecycleBatch(args.accounts);
	const user = await getCurrentUser(ctx);
	const prepared = await Promise.all(
		args.accounts.map(
			async (account) =>
				await prepareAccountArchive(ctx, {
					...account,
					isArchived: args.isArchived,
					user,
				})
		)
	);
	const archivesDefault =
		args.isArchived &&
		args.accounts.some(
			(account) => account.accountId === user.defaultAccountId
		);
	const afterUser = archivesDefault
		? { ...user, defaultAccountId: undefined }
		: user;
	return await Promise.all(
		prepared.map(async (preview) => ({
			after: await presentAccount(ctx, preview.after, afterUser),
			before: await presentAccount(ctx, preview.before, user),
		}))
	);
};

const accountUpdatePreviewArrayValidator = v.array(
	v.object({
		after: accountSummaryValidator,
		before: accountSummaryValidator,
	})
);

export const previewArchiveBatch = mutation({
	args: { accounts: v.array(lifecycleBatchAccountValidator) },
	handler: async (ctx, args) =>
		await withCliErrors(
			async () =>
				await previewArchiveBatchHandler(ctx, {
					...args,
					isArchived: true,
				})
		),
	returns: accountUpdatePreviewArrayValidator,
});

export const previewReactivateBatch = mutation({
	args: { accounts: v.array(lifecycleBatchAccountValidator) },
	handler: async (ctx, args) =>
		await withCliErrors(
			async () =>
				await previewArchiveBatchHandler(ctx, {
					...args,
					isArchived: false,
				})
		),
	returns: accountUpdatePreviewArrayValidator,
});

const commitArchive = async (
	ctx: Parameters<typeof commitAccountArchive>[0],
	args: {
		accountId: Parameters<typeof commitAccountArchive>[1]["accountId"];
		agent?: boolean;
		expectedRevision: number;
		idempotencyKey: string;
		isArchived: boolean;
	}
) => {
	const user = await getCurrentUser(ctx);
	const source = resolveCliActionSource(args.agent);
	return await executeIdempotentMutation(ctx, {
		execute: async () => {
			const account = await commitAccountArchive(ctx, {
				accountId: args.accountId,
				expectedRevision: args.expectedRevision,
				isArchived: args.isArchived,
				source,
				user,
			});
			const currentUser = (await ctx.db.get(user._id)) ?? user;
			return await presentAccount(ctx, account, currentUser);
		},
		key: args.idempotencyKey,
		operation: args.isArchived ? "accounts.archive" : "accounts.reactivate",
		request: {
			accountId: args.accountId,
			expectedRevision: args.expectedRevision,
			source,
		},
		userId: user._id,
	});
};

const lifecycleCommitArgs = {
	accountId: v.id("accounts"),
	agent: v.optional(v.boolean()),
	expectedRevision: v.number(),
	idempotencyKey: v.string(),
} as const;

export const archive = mutation({
	args: lifecycleCommitArgs,
	handler: async (ctx, args) =>
		await withCliErrors(
			async () => await commitArchive(ctx, { ...args, isArchived: true })
		),
	returns: accountSummaryValidator,
});

export const reactivate = mutation({
	args: lifecycleCommitArgs,
	handler: async (ctx, args) =>
		await withCliErrors(
			async () => await commitArchive(ctx, { ...args, isArchived: false })
		),
	returns: accountSummaryValidator,
});

const commitArchiveBatch = async (
	ctx: Parameters<typeof commitAccountArchive>[0],
	args: {
		accounts: Array<{
			accountId: Parameters<typeof commitAccountArchive>[1]["accountId"];
			expectedRevision: number;
		}>;
		agent?: boolean;
		idempotencyKey: string;
		isArchived: boolean;
	}
) => {
	validateLifecycleBatch(args.accounts);
	const user = await getCurrentUser(ctx);
	const source = resolveCliActionSource(args.agent);
	return await executeIdempotentMutation(ctx, {
		execute: async () => {
			await Promise.all(
				args.accounts.map(
					async (account) =>
						await prepareAccountArchive(ctx, {
							...account,
							isArchived: args.isArchived,
							user,
						})
				)
			);
			const updatedAccounts: Awaited<
				ReturnType<typeof commitAccountArchive>
			>[] = [];
			await forEachSequential(args.accounts, async (account) => {
				updatedAccounts.push(
					await commitAccountArchive(ctx, {
						...account,
						isArchived: args.isArchived,
						source,
						user,
					})
				);
			});
			const currentUser = (await ctx.db.get(user._id)) ?? user;
			return await Promise.all(
				updatedAccounts.map(
					async (account) => await presentAccount(ctx, account, currentUser)
				)
			);
		},
		key: args.idempotencyKey,
		operation: args.isArchived
			? "accounts.archiveBatch"
			: "accounts.reactivateBatch",
		request: { accounts: args.accounts, source },
		userId: user._id,
	});
};

const lifecycleBatchCommitArgs = {
	accounts: v.array(lifecycleBatchAccountValidator),
	agent: v.optional(v.boolean()),
	idempotencyKey: v.string(),
} as const;

export const archiveBatch = mutation({
	args: lifecycleBatchCommitArgs,
	handler: async (ctx, args) =>
		await withCliErrors(
			async () => await commitArchiveBatch(ctx, { ...args, isArchived: true })
		),
	returns: v.array(accountSummaryValidator),
});

export const reactivateBatch = mutation({
	args: lifecycleBatchCommitArgs,
	handler: async (ctx, args) =>
		await withCliErrors(
			async () => await commitArchiveBatch(ctx, { ...args, isArchived: false })
		),
	returns: v.array(accountSummaryValidator),
});

export const previewSetDefault = mutation({
	args: {
		accountId: v.id("accounts"),
		expectedRevision: v.optional(v.number()),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const account = await prepareDefaultAccount(ctx, { ...args, user });
			return await presentAccount(ctx, account, {
				...user,
				defaultAccountId: account._id,
			});
		}),
	returns: accountSummaryValidator,
});

export const setDefault = mutation({
	args: lifecycleCommitArgs,
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const source = resolveCliActionSource(args.agent);
			return await executeIdempotentMutation(ctx, {
				execute: async () => {
					const account = await commitDefaultAccount(ctx, {
						accountId: args.accountId,
						expectedRevision: args.expectedRevision,
						source,
						user,
					});
					return await presentAccount(ctx, account, {
						...user,
						defaultAccountId: account._id,
					});
				},
				key: args.idempotencyKey,
				operation: "accounts.setDefault",
				request: {
					accountId: args.accountId,
					expectedRevision: args.expectedRevision,
					source,
				},
				userId: user._id,
			});
		}),
	returns: accountSummaryValidator,
});

const adjustmentArgs = {
	accountId: v.id("accounts"),
	date: v.string(),
	expectedRevision: v.optional(v.number()),
	newBalance: v.number(),
	note: v.optional(v.string()),
} as const;

export const previewBalanceAdjustment = mutation({
	args: adjustmentArgs,
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const prepared = await prepareBalanceAdjustment(ctx, {
				...args,
				currencyReview: { surface: "cli" },
				user,
			});
			return {
				account: await presentAccount(ctx, prepared.account, user),
				adjustment: prepared.adjustment,
				currency: prepared.currency,
				date: prepared.date,
				preferredCurrency: getEffectivePreferredCurrency(user.currency),
				resultingBalance: prepared.resultingBalance,
				warnings: prepared.warnings,
			};
		}),
	returns: balanceAdjustmentPreviewValidator,
});

export const adjustBalance = mutation({
	args: {
		...adjustmentArgs,
		agent: v.optional(v.boolean()),
		expectedPreferredCurrency: v.optional(v.string()),
		expectedRevision: v.number(),
		idempotencyKey: v.string(),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const { agent, expectedPreferredCurrency, idempotencyKey, ...input } =
				args;
			const source = resolveCliActionSource(agent);
			return await executeIdempotentMutation(ctx, {
				execute: async () => {
					assertExpectedPreferredCurrency(
						user.currency,
						expectedPreferredCurrency
					);
					const prepared = await prepareBalanceAdjustment(ctx, {
						...input,
						currencyReview: { surface: "cli" },
						user,
					});
					const { account, transaction } = await commitBalanceAdjustment(
						ctx,
						prepared,
						source
					);
					return {
						account: await presentAccount(ctx, account, user),
						adjustment: prepared.adjustment,
						currency: prepared.currency,
						date: prepared.date,
						resultingBalance: prepared.resultingBalance,
						transaction: transaction ? presentTransaction(transaction) : null,
						warnings: prepared.warnings,
					};
				},
				key: idempotencyKey,
				operation: "accounts.adjustBalance",
				request: { ...input, expectedPreferredCurrency, source },
				userId: user._id,
			});
		}),
	returns: balanceAdjustmentResultValidator,
});

const transferArgs = {
	amount: v.number(),
	date: v.string(),
	expectedFromRevision: v.optional(v.number()),
	expectedToRevision: v.optional(v.number()),
	fromAccountId: v.id("accounts"),
	note: v.optional(v.string()),
	toAccountId: v.id("accounts"),
} as const;

export const previewTransfer = mutation({
	args: transferArgs,
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const prepared = await prepareTransfer(ctx, { ...args, user });
			return {
				amount: prepared.amount,
				currency: prepared.currency,
				date: prepared.date,
				fromAccount: await presentAccount(ctx, prepared.fromAccount, user),
				fromBalanceAfter: prepared.fromAccount.currentBalance - prepared.amount,
				note: prepared.note ?? null,
				preferredCurrency: getEffectivePreferredCurrency(user.currency),
				toAccount: await presentAccount(ctx, prepared.toAccount, user),
				toBalanceAfter: prepared.toAccount.currentBalance + prepared.amount,
				warnings: prepared.warnings,
			};
		}),
	returns: transferPreviewValidator,
});

export const transfer = mutation({
	args: {
		...transferArgs,
		agent: v.optional(v.boolean()),
		expectedFromRevision: v.number(),
		expectedPreferredCurrency: v.optional(v.string()),
		expectedToRevision: v.number(),
		idempotencyKey: v.string(),
	},
	handler: async (ctx, args) =>
		await withCliErrors(async () => {
			const user = await getCurrentUser(ctx);
			const { agent, expectedPreferredCurrency, idempotencyKey, ...input } =
				args;
			const source = resolveCliActionSource(agent);
			return await executeIdempotentMutation(ctx, {
				execute: async () => {
					assertExpectedPreferredCurrency(
						user.currency,
						expectedPreferredCurrency
					);
					const prepared = await prepareTransfer(ctx, { ...input, user });
					const result = await commitTransfer(ctx, prepared, source);
					return {
						amount: result.transfer.amount,
						currency: prepared.currency,
						date: result.transfer.date,
						fromAccount: await presentAccount(ctx, result.fromAccount, user),
						fromTransaction: presentTransaction(result.fromTransaction),
						id: result.transfer._id,
						note: result.transfer.note ?? null,
						toAccount: await presentAccount(ctx, result.toAccount, user),
						toTransaction: presentTransaction(result.toTransaction),
						warnings: prepared.warnings,
					};
				},
				key: idempotencyKey,
				operation: "accounts.transfer",
				request: { ...input, expectedPreferredCurrency, source },
				userId: user._id,
			});
		}),
	returns: transferResultValidator,
});
