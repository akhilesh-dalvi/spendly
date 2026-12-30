import { z } from "zod";
import {
	accountCreateProposalSchema,
	accountCreateResultSchema,
	accountUpdatePreviewArraySchema,
	accountUpdatePreviewSchema,
	balanceAdjustmentPreviewSchema,
	balanceAdjustmentResultSchema,
	transferPreviewSchema,
	transferResultSchema,
} from "../domain/account-mutation-schemas.js";
import {
	cycleCreateResultSchema,
	cycleDeletePreviewSchema,
	cycleDeleteResultSchema,
	cycleDetailSchema,
	cycleProposalSchema,
	cycleUpdatePreviewSchema,
} from "../domain/cycle-schemas.js";
import {
	expenseCreateResultSchema,
	expenseDeletePreviewSchema,
	expenseDeleteResultSchema,
	expenseMutationResultSchema,
	expenseProposalSchema,
	expenseSaveStatusSchema,
	expenseUpdatePreviewSchema,
	preferredCurrencyGuardSchema,
} from "../domain/mutation-schemas.js";
import {
	accountReadSchema,
	accountSchema,
	accountTypeSchema,
	categorySchema,
	categoryTypeUsageSchema,
	contextSchema,
	cycleComparisonSchema,
	cycleSchema,
	expensePageSchema,
	expenseTotalsSchema,
	expenseWithSourceSchema,
	summarySchema,
	tagSchema,
	tagUsageListSchema,
	transactionPageSchema,
} from "../domain/read-schemas.js";
import { CliError } from "../errors.js";

const idSchema = z.string().min(1);
const localDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);
const cursorSchema = z.string().min(1).optional();
const pageSizeSchema = z.number().int().min(1).max(100).optional();
const revisionSchema = z.number().int().positive();
const idempotencyKeySchema = z.string().min(8).max(200);
const noArgumentsSchema = z.object({}).strict();

const unsafeTerminalText = /[\p{Cc}\p{Zl}\p{Zp}]/u;
const accountTypeCreateSchema = z.object({
	balanceNature: accountTypeSchema.shape.balanceNature,
	name: z
		.string()
		.min(1)
		.refine((name) => !unsafeTerminalText.test(name)),
});

const accountTypeEditFields = {
	accountTypeId: idSchema,
	balanceNature: accountTypeCreateSchema.shape.balanceNature.optional(),
	color: z.string().optional(),
	icon: z.string().optional(),
	name: accountTypeCreateSchema.shape.name.optional(),
} as const;
const accountTypeDeleteViewSchema = accountTypeSchema.pick({
	id: true,
	isArchived: true,
	name: true,
});
const accountTypeEditViewSchema = accountTypeSchema.pick({
	balanceNature: true,
	color: true,
	icon: true,
	id: true,
	isArchived: true,
	name: true,
});

const categoryTypeColorSchema = z
	.string()
	.length(7)
	.regex(/^#[\da-f]{6}$/iu);
const categoryTypeCreateFields = {
	color: categoryTypeColorSchema.optional(),
	name: z.string().min(1),
};
const categoryTypePreviewSchema = z.object({
	color: categoryTypeColorSchema,
	name: z
		.string()
		.min(1)
		.max(100)
		.regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u),
});

const categoryTypeEditFields = {
	categoryTypeId: idSchema,
	color: categoryTypeColorSchema.optional(),
	name: z.string().min(1).optional(),
};
const categoryTypeEditViewSchema = z.object({
	color: z.string().nullable(),
	id: idSchema,
	name: z.string(),
});

const categoryCreateFields = {
	categoryTypeId: idSchema.optional(),
	cycleId: idSchema,
	icon: z.string().min(1).optional(),
	name: z.string().min(1),
	plannedAmount: z.number().finite().nonnegative().optional(),
};

const categoryCreatePreviewSchema = categorySchema
	.pick({
		categoryType: true,
		cycleId: true,
		icon: true,
		name: true,
		plannedAmount: true,
	})
	.extend({
		cycleName: z.string(),
		preferredCurrency: z.string().min(1).optional(),
	});

const categoryEditFields = {
	categoryId: idSchema,
	categoryTypeId: categoryCreateFields.categoryTypeId.nullable(),
	icon: categoryCreateFields.icon,
	name: categoryCreateFields.name.optional(),
	plannedAmount: categoryCreateFields.plannedAmount.nullable(),
};
const editSnapshotSchema = z.string().regex(/^[a-f0-9]{64}$/u);
const categoryVisibilityFields = {
	categoryId: idSchema,
	isHidden: z.boolean(),
};
const categoryVisibilityState = z.object({ isHidden: z.boolean() });
const categoryVisibilitySchema = z.object({
	after: categoryVisibilityState,
	before: categoryVisibilityState,
	changed: z.boolean(),
	cycleId: idSchema,
	cycleName: z.string(),
	id: idSchema,
	name: z.string(),
});
// The backend normalizes IDs so all invalid or inaccessible targets are not found.
// The same codes as the backend's `domain/currencies.ts`.
export const preferredCurrencySchema = z.enum([
	"AED",
	"ARS",
	"AUD",
	"BDT",
	"BRL",
	"CAD",
	"CHF",
	"CLP",
	"CNY",
	"COP",
	"CZK",
	"DKK",
	"EGP",
	"EUR",
	"GBP",
	"HKD",
	"HUF",
	"IDR",
	"ILS",
	"INR",
	"JPY",
	"KES",
	"KRW",
	"LKR",
	"MXN",
	"MYR",
	"NGN",
	"NOK",
	"NPR",
	"NZD",
	"PEN",
	"PHP",
	"PKR",
	"PLN",
	"QAR",
	"RON",
	"SAR",
	"SEK",
	"SGD",
	"THB",
	"TRY",
	"TWD",
	"UAH",
	"USD",
	"VND",
	"ZAR",
]);
const currencyResultSchema = z.object({
	changed: z.boolean(),
	currency: preferredCurrencySchema,
});
const tagRenameFields = { name: z.string(), tagId: z.string() };
const tagWriteSchema = z.object({ id: idSchema, name: z.string() });

const contextInputSchema = z
	.object({
		date: localDateSchema,
		dateSource: z.enum(["explicit", "local_default"]).optional(),
		timezone: z.string().min(1).optional(),
	})
	.strict();

const expenseListInputSchema = z
	.object({
		accountId: idSchema.optional(),
		categoryId: idSchema.optional(),
		cursor: cursorSchema,
		cycleId: idSchema.optional(),
		from: localDateSchema.optional(),
		limit: pageSizeSchema,
		tagIds: z.array(idSchema).max(100).optional(),
		to: localDateSchema.optional(),
		unassigned: z.boolean().optional(),
		uncategorized: z.boolean().optional(),
	})
	.strict();

const expenseCreateInputSchema = z
	.object({
		accountId: idSchema.nullable().optional(),
		amount: z.number().finite().positive(),
		categoryId: idSchema.nullable().optional(),
		date: localDateSchema,
		newTagNames: z.array(z.string()).max(20).optional(),
		spentOn: z.string().optional(),
		tagIds: z.array(idSchema).optional(),
	})
	.strict();

const expenseUpdateFields = {
	accountId: idSchema.nullable().optional(),
	amount: z.number().finite().positive().optional(),
	categoryId: idSchema.nullable().optional(),
	date: localDateSchema.optional(),
	expectedRevision: revisionSchema.optional(),
	newTagNames: z.array(z.string()).max(20).optional(),
	spentOn: z.string().nullable().optional(),
	tagIds: z.array(idSchema).optional(),
} as const;

const expenseUpdateInputSchema = z
	.object({ expenseId: idSchema, ...expenseUpdateFields })
	.strict();

const accountCreateInputSchema = z
	.object({
		accountTypeId: idSchema,
		date: localDateSchema,
		name: z.string().min(1),
		startingBalance: z.number().finite(),
	})
	.strict();

const accountUpdateFields = {
	accountTypeId: idSchema.optional(),
	expectedRevision: revisionSchema.optional(),
	name: z.string().min(1).optional(),
} as const;

const accountUpdateInputSchema = z
	.object({ accountId: idSchema, ...accountUpdateFields })
	.strict();

const accountLifecyclePreviewInputSchema = z
	.object({
		accountId: idSchema,
		expectedRevision: revisionSchema.optional(),
	})
	.strict();

const lifecycleBatchAccountsSchema = z
	.array(
		z
			.object({
				accountId: idSchema,
				expectedRevision: revisionSchema,
			})
			.strict()
	)
	.min(1)
	.max(100);

const balanceAdjustmentInputSchema = z
	.object({
		accountId: idSchema,
		date: localDateSchema,
		expectedRevision: revisionSchema.optional(),
		newBalance: z.number().finite(),
		note: z.string().optional(),
	})
	.strict();

const transferInputSchema = z
	.object({
		amount: z.number().finite().positive(),
		date: localDateSchema,
		expectedFromRevision: revisionSchema.optional(),
		expectedToRevision: revisionSchema.optional(),
		fromAccountId: idSchema,
		note: z.string().optional(),
		toAccountId: idSchema,
	})
	.strict();

const cycleUpdateInputFields = {
	cycleId: idSchema,
	endDateExclusive: localDateSchema.optional(),
	expectedRevision: revisionSchema.optional(),
	name: z.string().trim().min(1).optional(),
	startDate: localDateSchema.optional(),
} as const;

const cycleCreateInputFields = {
	categoryPlannedOverrides: z
		.array(
			z
				.object({
					id: idSchema,
					plannedAmount: z.number().finite().nonnegative().optional(),
				})
				.strict()
		)
		.max(1000)
		.optional(),
	copyCategoryIds: z.array(idSchema).max(1000).optional(),
	copyFromCycleId: idSchema.optional(),
	endDateExclusive: localDateSchema,
	includePlannedAmounts: z.boolean().optional(),
	name: z.string().trim().min(1),
	startDate: localDateSchema,
} as const;

const categoryDeleteAmountSchema = z.union([
	categorySchema.shape.plannedAmount,
	z.enum(["NaN", "Infinity", "-Infinity"]),
]);

const commitFields = {
	idempotencyKey: idempotencyKeySchema,
} as const;

const financialCommitFields = {
	...commitFields,
	expectedPreferredCurrency: preferredCurrencyGuardSchema.optional(),
} as const;

export const operationDefinitions = {
	"accounts.adjustBalance": {
		commit: true,
		functionName: "cli/v1/accounts:adjustBalance",
		inputSchema: z
			.object({
				...balanceAdjustmentInputSchema.shape,
				expectedRevision: revisionSchema,
				...financialCommitFields,
			})
			.strict(),
		mode: "mutation",
		outputSchema: balanceAdjustmentResultSchema,
	},
	"accounts.archive": {
		commit: true,
		functionName: "cli/v1/accounts:archive",
		inputSchema: z
			.object({
				accountId: idSchema,
				expectedRevision: revisionSchema,
				...commitFields,
			})
			.strict(),
		mode: "mutation",
		outputSchema: accountSchema,
	},
	"accounts.archiveBatch": {
		commit: true,
		functionName: "cli/v1/accounts:archiveBatch",
		inputSchema: z
			.object({ accounts: lifecycleBatchAccountsSchema, ...commitFields })
			.strict(),
		mode: "mutation",
		outputSchema: accountSchema.array(),
	},
	"accounts.create": {
		commit: true,
		functionName: "cli/v1/accounts:create",
		inputSchema: z
			.object({
				...accountCreateInputSchema.shape,
				...financialCommitFields,
				expectedBalanceNature: accountTypeSchema.shape.balanceNature.optional(),
			})
			.strict(),
		mode: "mutation",
		outputSchema: accountCreateResultSchema,
	},
	"accounts.get": {
		functionName: "cli/v1/accounts:get",
		inputSchema: z
			.object({ accountId: idSchema, withSource: z.boolean().optional() })
			.strict(),
		mode: "query",
		outputSchema: accountReadSchema,
	},
	"accounts.getRecordedBalance": {
		functionName: "cli/v1/accounts:getRecordedBalance",
		inputSchema: z.object({ accountId: idSchema }).strict(),
		mode: "query",
		outputSchema: z.discriminatedUnion("moneyStatus", [
			z.strictObject({
				amount: z.number().finite(),
				currency: preferredCurrencySchema,
				id: idSchema,
				moneyStatus: z.literal("known"),
				name: z.string(),
			}),
			z.strictObject({
				amount: z.number().finite(),
				currency: z.null(),
				id: idSchema,
				moneyStatus: z.enum(["unknown", "unsupported"]),
				name: z.string(),
			}),
			z.strictObject({
				amount: z.null(),
				currency: z.null(),
				id: idSchema,
				moneyStatus: z.literal("unavailable"),
				name: z.string(),
			}),
		]),
	},
	"accounts.list": {
		functionName: "cli/v1/accounts:list",
		inputSchema: z.object({ includeArchived: z.boolean().optional() }).strict(),
		mode: "query",
		outputSchema: accountSchema.array(),
	},
	"accounts.listTransactions": {
		functionName: "cli/v1/accounts:listTransactions",
		inputSchema: z
			.object({
				accountId: idSchema,
				cursor: cursorSchema,
				limit: pageSizeSchema,
				withSource: z.boolean().optional(),
			})
			.strict(),
		mode: "query",
		outputSchema: transactionPageSchema,
	},
	"accounts.previewArchive": {
		functionName: "cli/v1/accounts:previewArchive",
		inputSchema: accountLifecyclePreviewInputSchema,
		mode: "mutation",
		outputSchema: accountUpdatePreviewSchema,
	},
	"accounts.previewArchiveBatch": {
		functionName: "cli/v1/accounts:previewArchiveBatch",
		inputSchema: z.object({ accounts: lifecycleBatchAccountsSchema }).strict(),
		mode: "mutation",
		outputSchema: accountUpdatePreviewArraySchema,
	},
	"accounts.previewBalanceAdjustment": {
		functionName: "cli/v1/accounts:previewBalanceAdjustment",
		inputSchema: balanceAdjustmentInputSchema,
		mode: "mutation",
		outputSchema: balanceAdjustmentPreviewSchema,
	},
	"accounts.previewCreate": {
		functionName: "cli/v1/accounts:previewCreate",
		inputSchema: accountCreateInputSchema,
		mode: "mutation",
		outputSchema: accountCreateProposalSchema,
	},
	"accounts.previewReactivate": {
		functionName: "cli/v1/accounts:previewReactivate",
		inputSchema: accountLifecyclePreviewInputSchema,
		mode: "mutation",
		outputSchema: accountUpdatePreviewSchema,
	},
	"accounts.previewReactivateBatch": {
		functionName: "cli/v1/accounts:previewReactivateBatch",
		inputSchema: z.object({ accounts: lifecycleBatchAccountsSchema }).strict(),
		mode: "mutation",
		outputSchema: accountUpdatePreviewArraySchema,
	},
	"accounts.previewSetDefault": {
		functionName: "cli/v1/accounts:previewSetDefault",
		inputSchema: accountLifecyclePreviewInputSchema,
		mode: "mutation",
		outputSchema: accountSchema,
	},
	"accounts.previewTransfer": {
		functionName: "cli/v1/accounts:previewTransfer",
		inputSchema: transferInputSchema,
		mode: "mutation",
		outputSchema: transferPreviewSchema,
	},
	"accounts.previewUpdate": {
		functionName: "cli/v1/accounts:previewUpdate",
		inputSchema: accountUpdateInputSchema,
		mode: "mutation",
		outputSchema: accountUpdatePreviewSchema,
	},
	"accounts.reactivate": {
		commit: true,
		functionName: "cli/v1/accounts:reactivate",
		inputSchema: z
			.object({
				accountId: idSchema,
				expectedRevision: revisionSchema,
				...commitFields,
			})
			.strict(),
		mode: "mutation",
		outputSchema: accountSchema,
	},
	"accounts.reactivateBatch": {
		commit: true,
		functionName: "cli/v1/accounts:reactivateBatch",
		inputSchema: z
			.object({ accounts: lifecycleBatchAccountsSchema, ...commitFields })
			.strict(),
		mode: "mutation",
		outputSchema: accountSchema.array(),
	},
	"accounts.setDefault": {
		commit: true,
		functionName: "cli/v1/accounts:setDefault",
		inputSchema: z
			.object({
				accountId: idSchema,
				expectedRevision: revisionSchema,
				...commitFields,
			})
			.strict(),
		mode: "mutation",
		outputSchema: accountSchema,
	},
	"accounts.transfer": {
		commit: true,
		functionName: "cli/v1/accounts:transfer",
		inputSchema: z
			.object({
				...transferInputSchema.shape,
				expectedFromRevision: revisionSchema,
				expectedToRevision: revisionSchema,
				...financialCommitFields,
			})
			.strict(),
		mode: "mutation",
		outputSchema: transferResultSchema,
	},
	"accounts.update": {
		commit: true,
		functionName: "cli/v1/accounts:update",
		inputSchema: z
			.object({
				accountId: idSchema,
				...accountUpdateFields,
				expectedRevision: revisionSchema,
				...commitFields,
			})
			.strict(),
		mode: "mutation",
		outputSchema: accountSchema,
	},
	"accountTypes.create": {
		commit: true,
		functionName: "cli/v1/accountTypes:create",
		inputSchema: accountTypeCreateSchema.extend(commitFields).strict(),
		mode: "mutation",
		outputSchema: accountTypeCreateSchema.extend({ id: idSchema }),
	},
	"accountTypes.delete": {
		commit: true,
		functionName: "cli/v1/accountTypes:deleteType",
		inputSchema: z
			.object({
				...commitFields,
				accountTypeId: idSchema,
				confirmationToken: idSchema,
			})
			.strict(),
		mode: "mutation",
		outputSchema: z.object({
			accountType: accountTypeDeleteViewSchema,
			deleted: z.literal(true),
		}),
	},
	"accountTypes.edit": {
		commit: true,
		functionName: "cli/v1/accountTypes:edit",
		inputSchema: z
			.object({
				...accountTypeEditFields,
				...commitFields,
				expectedEditSnapshot: editSnapshotSchema,
			})
			.strict(),
		mode: "mutation",
		outputSchema: accountTypeSchema,
	},
	"accountTypes.list": {
		functionName: "cli/v1/accountTypes:list",
		inputSchema: z.object({ includeArchived: z.boolean().optional() }).strict(),
		mode: "query",
		outputSchema: accountTypeSchema.array(),
	},
	"accountTypes.previewCreate": {
		functionName: "cli/v1/accountTypes:previewCreate",
		inputSchema: accountTypeCreateSchema.strict(),
		mode: "query",
		outputSchema: accountTypeCreateSchema,
	},
	"accountTypes.previewDelete": {
		functionName: "cli/v1/accountTypes:previewDelete",
		inputSchema: z.object({ accountTypeId: idSchema }).strict(),
		mode: "mutation",
		outputSchema: z.discriminatedUnion("canDelete", [
			z.object({
				accountType: accountTypeDeleteViewSchema,
				blockedReason: z.literal("ACCOUNT_TYPE_IN_USE"),
				canDelete: z.literal(false),
			}),
			z.object({
				accountType: accountTypeDeleteViewSchema,
				canDelete: z.literal(true),
				confirmationToken: idSchema,
				expiresAt: z.iso.datetime(),
			}),
		]),
	},
	"accountTypes.previewEdit": {
		functionName: "cli/v1/accountTypes:previewEdit",
		inputSchema: z.object(accountTypeEditFields).strict(),
		mode: "query",
		outputSchema: z.object({
			after: accountTypeEditViewSchema,
			before: accountTypeEditViewSchema,
			editSnapshot: editSnapshotSchema,
		}),
	},
	"accountTypes.previewLifecycle": {
		functionName: "cli/v1/accountTypes:previewLifecycle",
		inputSchema: z
			.object({ accountTypeId: idSchema, isArchived: z.boolean() })
			.strict(),
		mode: "query",
		outputSchema: z.object({
			after: z.object({ isArchived: z.boolean() }),
			before: z.object({ isArchived: z.boolean() }),
			changed: z.boolean(),
			id: idSchema,
			lifecycleSnapshot: editSnapshotSchema,
			name: z.string(),
		}),
	},
	"accountTypes.setLifecycle": {
		commit: true,
		functionName: "cli/v1/accountTypes:setLifecycle",
		inputSchema: z
			.object({
				accountTypeId: idSchema,
				expectedLifecycleSnapshot: editSnapshotSchema,
				isArchived: z.boolean(),
				...commitFields,
			})
			.strict(),
		mode: "mutation",
		outputSchema: z.object({
			changed: z.boolean(),
			id: idSchema,
			isArchived: z.boolean(),
			name: z.string(),
		}),
	},
	"analytics.status": {
		functionName: "consent:get",
		inputSchema: noArgumentsSchema,
		mode: "query",
		outputSchema: z.object({
			allowed: z.boolean(),
			decision: z.enum(["unknown", "granted", "denied", "withdrawn"]),
			generation: z.number().nullable(),
			noticeVersion: z.string().nullable(),
			requiredNoticeVersion: z.string(),
			stale: z.boolean(),
			subject: z.string().min(1).nullable(),
			updatedAt: z.number().nullable(),
		}),
	},
	"analytics.withdraw": {
		functionName: "consent:withdraw",
		inputSchema: z.object({ expectedSubject: idSchema }).strict(),
		mode: "mutation",
		outputSchema: z.null(),
	},
	"categories.create": {
		commit: true,
		functionName: "cli/v1/resources:createCategory",
		inputSchema: z
			.object({
				...categoryCreateFields,
				...commitFields,
				expectedPreferredCurrency: preferredCurrencyGuardSchema.optional(),
			})
			.strict(),
		mode: "mutation",
		outputSchema: categorySchema,
	},
	"categories.delete": {
		commit: true,
		functionName: "cli/v1/resources:deleteCategory",
		inputSchema: z
			.object({
				...commitFields,
				categoryId: idSchema,
				confirmationToken: idSchema,
			})
			.strict(),
		mode: "mutation",
		outputSchema: z.object({
			categoryId: idSchema,
			cycleId: idSchema,
			deleted: z.literal(true),
			uncategorizedExpenseCount: z.number().int().nonnegative(),
		}),
	},
	"categories.edit": {
		commit: true,
		functionName: "cli/v1/resources:editCategory",
		inputSchema: z
			.object({
				...categoryEditFields,
				...commitFields,
				expectedEditSnapshot: editSnapshotSchema,
			})
			.strict(),
		mode: "mutation",
		outputSchema: categorySchema,
	},
	"categories.previewCreate": {
		functionName: "cli/v1/resources:previewCategoryCreate",
		inputSchema: z.object(categoryCreateFields).strict(),
		mode: "query",
		outputSchema: categoryCreatePreviewSchema,
	},
	"categories.previewDelete": {
		functionName: "cli/v1/resources:previewCategoryDelete",
		inputSchema: z
			.object({
				categoryId: idSchema,
				includeExpenses: z.boolean().optional(),
			})
			.strict(),
		mode: "mutation",
		outputSchema: z.object({
			affectedExpenseCount: z.number().int().nonnegative(),
			category: z.object({
				cycleId: idSchema,
				cycleName: z.string(),
				id: idSchema,
				isHidden: z.boolean(),
				name: z.string(),
				plannedAmount: categoryDeleteAmountSchema,
			}),
			confirmationToken: idSchema,
			expenses: z
				.array(
					z.object({
						amount: categoryDeleteAmountSchema,
						date: z.string(),
						description: z.string(),
						id: idSchema,
					})
				)
				.optional(),
			expiresAt: z.iso.datetime(),
			preferredCurrency: z.string().min(1),
		}),
	},
	"categories.previewEdit": {
		functionName: "cli/v1/resources:previewCategoryEdit",
		inputSchema: z.object(categoryEditFields).strict(),
		mode: "query",
		outputSchema: z.object({
			after: categorySchema,
			before: categorySchema.extend({
				plannedAmount: z.union([
					categorySchema.shape.plannedAmount,
					z.enum(["NaN", "Infinity", "-Infinity"]),
				]),
			}),
			cycleName: z.string(),
			editSnapshot: editSnapshotSchema,
			preferredCurrency: z.string().min(1).optional(),
		}),
	},
	"categories.previewVisibility": {
		functionName: "cli/v1/resources:previewCategoryVisibility",
		inputSchema: z.object(categoryVisibilityFields).strict(),
		mode: "query",
		outputSchema: categoryVisibilitySchema.extend({
			editSnapshot: editSnapshotSchema,
		}),
	},
	"categories.setVisibility": {
		commit: true,
		functionName: "cli/v1/resources:setCategoryVisibility",
		inputSchema: z
			.object({
				...categoryVisibilityFields,
				...commitFields,
				expectedEditSnapshot: editSnapshotSchema,
			})
			.strict(),
		mode: "mutation",
		outputSchema: categoryVisibilitySchema,
	},
	"categoryTypes.create": {
		commit: true,
		functionName: "cli/v1/resources:createCategoryType",
		inputSchema: z
			.object({ ...categoryTypeCreateFields, ...commitFields })
			.strict(),
		mode: "mutation",
		outputSchema: categoryTypePreviewSchema.extend({ id: idSchema }),
	},
	"categoryTypes.delete": {
		commit: true,
		functionName: "cli/v1/resources:deleteCategoryType",
		inputSchema: z
			.object({
				...commitFields,
				categoryTypeId: idSchema,
				confirmationToken: idSchema,
			})
			.strict(),
		mode: "mutation",
		outputSchema: z.object({
			categoryType: categoryTypeEditViewSchema,
			deleted: z.literal(true),
			unlinkedCategoryCount: z.number().int().nonnegative(),
		}),
	},
	"categoryTypes.edit": {
		commit: true,
		functionName: "cli/v1/resources:editCategoryType",
		inputSchema: z
			.object({
				...categoryTypeEditFields,
				...commitFields,
				expectedEditSnapshot: editSnapshotSchema,
			})
			.strict(),
		mode: "mutation",
		outputSchema: categoryTypeEditViewSchema,
	},
	"categoryTypes.previewCreate": {
		functionName: "cli/v1/resources:previewCategoryTypeCreate",
		inputSchema: z.object(categoryTypeCreateFields).strict(),
		mode: "query",
		outputSchema: categoryTypePreviewSchema,
	},
	"categoryTypes.previewDelete": {
		functionName: "cli/v1/resources:previewCategoryTypeDelete",
		inputSchema: z
			.object({
				categoryTypeId: idSchema,
				includeCategories: z.boolean().optional(),
			})
			.strict(),
		mode: "mutation",
		outputSchema: z.object({
			affectedCategoryCount: z.number().int().nonnegative(),
			categories: z
				.array(
					z.object({
						cycleId: idSchema,
						id: idSchema,
						isHidden: z.boolean(),
						name: z.string(),
					})
				)
				.optional(),
			categoryType: categoryTypeEditViewSchema,
			confirmationToken: idSchema,
			expiresAt: z.iso.datetime(),
		}),
	},
	"categoryTypes.previewEdit": {
		functionName: "cli/v1/resources:previewCategoryTypeEdit",
		inputSchema: z.object(categoryTypeEditFields).strict(),
		mode: "query",
		outputSchema: z.object({
			after: categoryTypeEditViewSchema,
			before: categoryTypeEditViewSchema,
			editSnapshot: editSnapshotSchema,
		}),
	},
	"context.get": {
		functionName: "cli/v1/context:get",
		inputSchema: contextInputSchema,
		mode: "query",
		outputSchema: contextSchema,
	},
	"cycles.compare": {
		functionName: "cli/v1/cycles:compare",
		inputSchema: z
			.object({
				cycleIds: z
					.array(idSchema)
					.min(2)
					.max(5)
					.refine((ids) => new Set(ids).size === ids.length),
			})
			.strict(),
		mode: "query",
		outputSchema: cycleComparisonSchema,
	},
	"cycles.create": {
		commit: true,
		functionName: "cli/v1/cycles:create",
		inputSchema: z
			.object({
				...cycleCreateInputFields,
				expectedCopySnapshot: z
					.string()
					.regex(/^[a-f0-9]{64}$/u)
					.optional(),
				...commitFields,
			})
			.strict(),
		mode: "mutation",
		outputSchema: cycleCreateResultSchema,
	},
	"cycles.get": {
		functionName: "cli/v1/cycles:get",
		inputSchema: z.object({ cycleId: idSchema }).strict(),
		mode: "query",
		outputSchema: cycleDetailSchema,
	},
	"cycles.previewCreate": {
		functionName: "cli/v1/cycles:previewCreate",
		inputSchema: z.object(cycleCreateInputFields).strict(),
		mode: "query",
		outputSchema: cycleProposalSchema,
	},
	"cycles.previewDelete": {
		functionName: "cli/v1/cycles:previewDelete",
		inputSchema: z.object({ cycleId: idSchema }).strict(),
		mode: "mutation",
		outputSchema: cycleDeletePreviewSchema,
	},
	"cycles.previewUpdate": {
		functionName: "cli/v1/cycles:previewUpdate",
		inputSchema: z.object(cycleUpdateInputFields).strict(),
		mode: "query",
		outputSchema: cycleUpdatePreviewSchema,
	},
	"cycles.remove": {
		commit: true,
		functionName: "cli/v1/cycles:remove",
		inputSchema: z
			.object({
				confirmationToken: idSchema,
				cycleId: idSchema,
				expectedRevision: revisionSchema,
				...commitFields,
			})
			.strict(),
		mode: "mutation",
		outputSchema: cycleDeleteResultSchema,
	},
	"cycles.update": {
		commit: true,
		functionName: "cli/v1/cycles:update",
		inputSchema: z
			.object({
				...cycleUpdateInputFields,
				expectedRevision: revisionSchema,
				...commitFields,
			})
			.strict(),
		mode: "mutation",
		outputSchema: cycleDetailSchema,
	},
	"expenses.create": {
		commit: true,
		functionName: "cli/v1/expenses:create",
		inputSchema: z
			.object({ ...expenseCreateInputSchema.shape, ...financialCommitFields })
			.strict(),
		mode: "mutation",
		outputSchema: expenseCreateResultSchema,
	},
	"expenses.get": {
		functionName: "cli/v1/expenses:get",
		inputSchema: z
			.object({ expenseId: idSchema, withSource: z.boolean().optional() })
			.strict(),
		mode: "query",
		outputSchema: expenseWithSourceSchema
			.partial({ actionSource: true })
			.extend({
				preferredCurrency: z.string().min(1).optional(),
			}),
	},
	"expenses.list": {
		functionName: "cli/v1/expenses:list",
		inputSchema: expenseListInputSchema,
		mode: "query",
		outputSchema: expensePageSchema,
	},
	"expenses.previewCreate": {
		functionName: "cli/v1/expenses:previewCreate",
		inputSchema: expenseCreateInputSchema,
		mode: "query",
		outputSchema: expenseProposalSchema,
	},
	"expenses.previewDelete": {
		functionName: "cli/v1/expenses:previewDelete",
		inputSchema: z.object({ expenseId: idSchema }).strict(),
		mode: "mutation",
		outputSchema: expenseDeletePreviewSchema,
	},
	"expenses.previewUpdate": {
		functionName: "cli/v1/expenses:previewUpdate",
		inputSchema: expenseUpdateInputSchema,
		mode: "query",
		outputSchema: expenseUpdatePreviewSchema,
	},
	"expenses.remove": {
		commit: true,
		functionName: "cli/v1/expenses:remove",
		inputSchema: z
			.object({
				confirmationToken: idSchema,
				expectedRevision: revisionSchema,
				expenseId: idSchema,
				...financialCommitFields,
			})
			.strict(),
		mode: "mutation",
		outputSchema: expenseDeleteResultSchema,
	},
	"expenses.saveStatus": {
		functionName: "cli/v1/expenses:saveStatus",
		inputSchema: z.object({ idempotencyKey: idempotencyKeySchema }).strict(),
		mode: "query",
		outputSchema: expenseSaveStatusSchema,
	},
	"expenses.search": {
		functionName: "cli/v1/expenses:search",
		inputSchema: expenseListInputSchema.extend({
			search: z.string().trim().min(1).max(200),
		}),
		mode: "query",
		outputSchema: expensePageSchema,
	},
	"expenses.totals": {
		functionName: "cli/v1/expenses:totals",
		inputSchema: expenseListInputSchema.omit({ cursor: true, limit: true }),
		mode: "query",
		outputSchema: expenseTotalsSchema,
	},
	"expenses.update": {
		commit: true,
		functionName: "cli/v1/expenses:update",
		inputSchema: z
			.object({
				expenseId: idSchema,
				...expenseUpdateFields,
				expectedRevision: revisionSchema,
				...financialCommitFields,
			})
			.strict(),
		mode: "mutation",
		outputSchema: expenseMutationResultSchema,
	},
	"resources.getCurrentCycle": {
		functionName: "cli/v1/resources:getCurrentCycle",
		inputSchema: z.object({ date: localDateSchema }).strict(),
		mode: "query",
		outputSchema: cycleSchema.nullable(),
	},
	"resources.getSummary": {
		functionName: "cli/v1/resources:getSummary",
		inputSchema: z
			.object({ cycleId: idSchema, today: localDateSchema })
			.strict(),
		mode: "query",
		outputSchema: summarySchema,
	},
	"resources.listCategories": {
		functionName: "cli/v1/resources:listCategories",
		inputSchema: z.object({ cycleId: idSchema }).strict(),
		mode: "query",
		outputSchema: categorySchema.array(),
	},
	"resources.listCategoryTypes": {
		functionName: "cli/v1/resources:listCategoryTypes",
		inputSchema: noArgumentsSchema,
		mode: "query",
		outputSchema: categoryTypeUsageSchema.array(),
	},
	"resources.listCycles": {
		functionName: "cli/v1/resources:listCycles",
		inputSchema: noArgumentsSchema,
		mode: "query",
		outputSchema: cycleSchema.array(),
	},
	"resources.listTags": {
		functionName: "cli/v1/resources:listTags",
		inputSchema: noArgumentsSchema,
		mode: "query",
		outputSchema: tagSchema.array(),
	},
	"resources.listTagsWithUsage": {
		functionName: "cli/v1/resources:listTagsWithUsage",
		inputSchema: z.object({}).strict(),
		mode: "query",
		outputSchema: tagUsageListSchema,
	},
	"settings.previewCurrency": {
		functionName: "cli/v1/settings:previewCurrency",
		inputSchema: z.object({ currency: preferredCurrencySchema }).strict(),
		mode: "query",
		outputSchema: currencyResultSchema.extend({
			beforeCurrency: preferredCurrencySchema.nullable(),
			beforeStatus: z.enum(["set", "unset", "unsupported"]),
			editSnapshot: editSnapshotSchema,
		}),
	},
	"settings.setCurrency": {
		commit: true,
		functionName: "cli/v1/settings:setCurrency",
		inputSchema: z
			.object({
				...commitFields,
				currency: preferredCurrencySchema,
				expectedEditSnapshot: editSnapshotSchema,
			})
			.strict(),
		mode: "mutation",
		outputSchema: currencyResultSchema,
	},
	"tags.create": {
		commit: true,
		functionName: "cli/v1/resources:createTag",
		inputSchema: z.object({ name: z.string(), ...commitFields }).strict(),
		mode: "mutation",
		outputSchema: tagWriteSchema,
	},
	"tags.delete": {
		commit: true,
		functionName: "cli/v1/resources:deleteTag",
		inputSchema: z
			.object({ ...commitFields, confirmationToken: idSchema, tagId: idSchema })
			.strict(),
		mode: "mutation",
		outputSchema: z.object({
			deleted: z.literal(true),
			detachedExpenseCount: z.number().int().nonnegative(),
			tagId: idSchema,
		}),
	},
	"tags.previewCreate": {
		functionName: "cli/v1/resources:previewTagCreate",
		inputSchema: z.object({ name: z.string() }).strict(),
		mode: "query",
		outputSchema: z.object({ name: z.string() }),
	},
	"tags.previewDelete": {
		functionName: "cli/v1/resources:previewTagDelete",
		inputSchema: z.object({ tagId: idSchema }).strict(),
		mode: "mutation",
		outputSchema: z.object({
			affectedExpenseCount: z.number().int().nonnegative(),
			confirmationToken: idSchema,
			expiresAt: z.iso.datetime(),
			tag: tagWriteSchema,
		}),
	},
	"tags.previewRename": {
		functionName: "cli/v1/resources:previewTagRename",
		inputSchema: z.object(tagRenameFields).strict(),
		mode: "query",
		outputSchema: tagWriteSchema.extend({
			beforeName: z.string(),
			editSnapshot: editSnapshotSchema,
		}),
	},
	"tags.rename": {
		commit: true,
		functionName: "cli/v1/resources:renameTag",
		inputSchema: z
			.object({
				...tagRenameFields,
				...commitFields,
				expectedEditSnapshot: editSnapshotSchema,
			})
			.strict(),
		mode: "mutation",
		outputSchema: tagWriteSchema,
	},
} as const;

export type OperationName = keyof typeof operationDefinitions;
export type OperationInput<Name extends OperationName> = z.input<
	(typeof operationDefinitions)[Name]["inputSchema"]
>;
export type OperationOutput<Name extends OperationName> = z.output<
	(typeof operationDefinitions)[Name]["outputSchema"]
>;

export const getOperationJsonSchemas = (name: OperationName) => {
	const definition = operationDefinitions[name];
	return {
		input: z.toJSONSchema(definition.inputSchema, {
			target: "draft-2020-12",
		}),
		output: z.toJSONSchema(definition.outputSchema, {
			target: "draft-2020-12",
		}),
	};
};

export interface OperationRequestContext {
	reportProgress?: (progress: number, total?: number) => void;
	signal?: AbortSignal;
}

export type BackendOperation = <Result>(
	functionName: string,
	args: Readonly<Record<string, unknown>>,
	context?: OperationRequestContext
) => Promise<Result>;

type InvocationOrigin = "cli" | "cli_agent" | "mcp" | "raycast";

interface CommitProvenanceAdapter {
	decorate: (
		args: Readonly<Record<string, unknown>>,
		origin: InvocationOrigin
	) => Readonly<Record<string, unknown>>;
	origin: InvocationOrigin;
}

export interface SpendlyOperationDependencies {
	commitProvenance?: CommitProvenanceAdapter;
	mutation: BackendOperation;
	query: BackendOperation;
}

interface RuntimeOperationDefinition {
	commit?: boolean;
	functionName: string;
	inputSchema: z.ZodType<Record<string, unknown>>;
	mode: "mutation" | "query";
	outputSchema: z.ZodType<unknown>;
}

const uncertainMutationAdvice = (name: OperationName, key?: string): string => {
	if (!key) {
		return "repeat the preview command";
	}
	if (name === "expenses.create" || name === "expenses.update") {
		return "check with spendly expenses save-status <key> before starting a new save";
	}
	if (name === "accounts.create") {
		return "check with spendly accounts list before retrying";
	}
	if (name === "accountTypes.edit") {
		return "check the account type before replaying the exact edit with the original snapshot and idempotency key";
	}
	if (name === "accountTypes.setLifecycle") {
		return "check the account type before replaying the exact transition with the original snapshot and idempotency key";
	}
	if (name === "categories.edit") {
		return "check the category before replaying the exact edit with the original snapshot and idempotency key";
	}
	if (name === "categories.setVisibility") {
		return "check the category list before replaying the exact visibility change with the original snapshot and idempotency key";
	}
	if (name === "settings.setCurrency") {
		return "check spendly auth status before replaying with the original snapshot and idempotency key";
	}
	if (name === "tags.delete") {
		return "check spendly tags list before replaying the exact deletion with the original confirmation token and idempotency key";
	}
	if (name === "tags.rename") {
		return "check spendly tags list before replaying the exact rename with the original snapshot and idempotency key";
	}
	return "repeat the same command with the same idempotency key";
};

const currencyCodePattern = /^[A-Z]{3}$/u;

const toUncertainMutationError = (
	error: CliError,
	name: OperationName,
	input: Readonly<Record<string, unknown>>
): CliError => {
	const idempotencyKey =
		typeof input.idempotencyKey === "string" ? input.idempotencyKey : undefined;
	const { expectedPreferredCurrency } = input;
	const safeCurrency =
		typeof expectedPreferredCurrency === "string" &&
		currencyCodePattern.test(expectedPreferredCurrency)
			? expectedPreferredCurrency
			: undefined;
	const balanceNature = accountTypeSchema.shape.balanceNature.safeParse(
		input.expectedBalanceNature
	).data;
	const replayFlags = [
		...(safeCurrency ? [`--if-preferred-currency ${safeCurrency}`] : []),
		...(balanceNature ? [`--if-balance-nature ${balanceNature}`] : []),
	];
	const guarded = expectedPreferredCurrency !== undefined;
	const advice =
		guarded &&
		name !== "accounts.create" &&
		name !== "expenses.create" &&
		name !== "expenses.update"
			? "check current Spendly state before any retry"
			: uncertainMutationAdvice(name, idempotencyKey);
	const replayAdvice =
		replayFlags.length > 0 || name === "accounts.create"
			? `. Replay only with the original inputs and key${replayFlags.length > 0 ? `, including ${replayFlags.join(" ")}` : ""}`
			: "";
	return new CliError(
		"NETWORK_ERROR",
		`The mutation outcome is uncertain; ${advice}${replayAdvice}`,
		{
			cause: error,
			details: {
				...(idempotencyKey ? { idempotencyKey } : {}),
				...(balanceNature ? { expectedBalanceNature: balanceNature } : {}),
				...(safeCurrency ? { expectedPreferredCurrency: safeCurrency } : {}),
				outcome: "unknown",
			},
			retryable: true,
		}
	);
};

const parseOperationInput = (
	definition: RuntimeOperationDefinition,
	input: unknown,
	name: OperationName
): Record<string, unknown> => {
	const parsed = definition.inputSchema.safeParse(input);
	if (parsed.success) {
		return parsed.data;
	}
	throw new CliError("INVALID_INPUT", `Invalid input for ${name}`, {
		details: {
			issues: parsed.error.issues.map((issue) => ({
				code: issue.code,
				message: issue.message,
				path: issue.path.map(String),
			})),
			operation: name,
		},
	});
};

const parseOperationOutput = <Name extends OperationName>(
	definition: RuntimeOperationDefinition,
	output: unknown,
	name: Name
): OperationOutput<Name> => {
	const parsed = definition.outputSchema.safeParse(output);
	if (parsed.success) {
		return parsed.data as OperationOutput<Name>;
	}
	throw new CliError("INTERNAL_ERROR", `Invalid backend result for ${name}`, {
		details: { operation: name },
	});
};

export interface SpendlyOperations {
	invoke: <Name extends OperationName>(
		name: Name,
		input: OperationInput<Name>,
		context?: OperationRequestContext
	) => Promise<OperationOutput<Name>>;
}

export const createSpendlyOperations = (
	dependencies: SpendlyOperationDependencies
): SpendlyOperations => ({
	invoke: async <Name extends OperationName>(
		name: Name,
		input: OperationInput<Name>,
		context?: OperationRequestContext
	): Promise<OperationOutput<Name>> => {
		context?.signal?.throwIfAborted();
		context?.reportProgress?.(0, 1);
		const definition = operationDefinitions[name] as RuntimeOperationDefinition;
		const parsedInput = parseOperationInput(definition, input, name);
		const backendArgs =
			definition.commit && dependencies.commitProvenance
				? dependencies.commitProvenance.decorate(
						parsedInput,
						dependencies.commitProvenance.origin
					)
				: parsedInput;
		const execute =
			definition.mode === "query" ? dependencies.query : dependencies.mutation;
		try {
			const rawResult = await execute<unknown>(
				definition.functionName,
				backendArgs,
				context
			);
			context?.signal?.throwIfAborted();
			const result = parseOperationOutput(definition, rawResult, name);
			context?.reportProgress?.(1, 1);
			return result;
		} catch (error) {
			if (
				definition.mode === "mutation" &&
				error instanceof CliError &&
				error.code === "NETWORK_ERROR"
			) {
				if (name === "analytics.withdraw") {
					throw new CliError(
						"NETWORK_ERROR",
						"Withdrawal outcome is uncertain; check analytics status or repeat analytics withdraw",
						{ cause: error, details: { outcome: "unknown" }, retryable: true }
					);
				}
				throw toUncertainMutationError(error, name, parsedInput);
			}
			throw error;
		}
	},
});
