import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { accountTypeBalanceNatureValidator } from "./accountTypeValidators";
import { actionSourceValidator } from "./domain/actionSource";
import {
	attributionValidator,
	backendEventValidator,
	outcomeFlagsValidator,
} from "./domain/analyticsEvents";
import { supportedCurrencyValidator } from "./domain/currencies";
import { accountWriteTables } from "./mcp/accountWriteSchema";
import { categoryWriteTables } from "./mcp/categoryWriteSchema";
import { cycleCopyTables } from "./mcp/cycleCopySchema";
import { cycleWriteTables } from "./mcp/cycleWriteSchema";
import { expenseEditTables } from "./mcp/expenseEditSchema";
import { expenseWriteTables } from "./mcp/expenseWriteSchema";
import { foundationTables } from "./mcp/foundationSchema";
import { highImpactTables } from "./mcp/highImpactSchema";
import { oauthTables } from "./mcp/oauthSchema";
import { preferenceTables } from "./mcp/preferenceSchema";
import { tagWriteTables } from "./mcp/tagWriteSchema";

export default defineSchema({
	...accountWriteTables,
	...categoryWriteTables,
	...cycleCopyTables,
	...cycleWriteTables,
	...expenseEditTables,
	...expenseWriteTables,
	...foundationTables,
	...highImpactTables,
	...oauthTables,
	...preferenceTables,
	...tagWriteTables,
	account_deletion_guards: defineTable({
		createdAt: v.number(),
		subjectHash: v.string(),
	}).index("by_subjectHash", ["subjectHash"]),

	account_transactions: defineTable({
		accountId: v.id("accounts"),
		amount: v.number(),
		balanceAfter: v.number(),
		createdAt: v.number(),
		// Missing legacy ledger units remain unknown to MCP.
		currencySnapshot: v.optional(v.string()),
		date: v.string(),
		expenseId: v.optional(v.id("expenses")),
		note: v.optional(v.string()),
		source: v.optional(actionSourceValidator),
		transferId: v.optional(v.id("account_transfers")),
		type: v.union(
			v.literal("opening_balance"),
			v.literal("expense"),
			v.literal("manual_adjustment"),
			v.literal("transfer_in"),
			v.literal("transfer_out")
		),
		userId: v.id("users"),
	})
		.index("by_accountId_date", ["accountId", "date"])
		.index("by_accountId_date_createdAt", ["accountId", "date", "createdAt"])
		.index("by_userId_date", ["userId", "date"])
		.index("by_expenseId", ["expenseId"])
		.index("by_transferId", ["transferId"]),

	account_transfers: defineTable({
		amount: v.number(),
		createdAt: v.number(),
		date: v.string(),
		fromAccountId: v.id("accounts"),
		note: v.optional(v.string()),
		source: v.optional(actionSourceValidator),
		toAccountId: v.id("accounts"),
		userId: v.id("users"),
	})
		.index("by_userId_date", ["userId", "date"])
		.index("by_fromAccountId", ["fromAccountId"])
		.index("by_toAccountId", ["toAccountId"]),

	account_types: defineTable({
		balanceNature: accountTypeBalanceNatureValidator,
		color: v.optional(v.string()),
		createdAt: v.number(),
		createdSource: v.optional(actionSourceValidator),
		icon: v.optional(v.string()),
		isArchived: v.optional(v.boolean()),
		lastModifiedSource: v.optional(actionSourceValidator),
		name: v.string(),
		normalizedName: v.string(),
		order: v.number(),
		revision: v.optional(v.number()),
		updatedAt: v.optional(v.number()),
		userId: v.id("users"),
	})
		.index("by_userId", ["userId"])
		.index("by_userId_order", ["userId", "order"])
		.index("by_userId_normalizedName", ["userId", "normalizedName"]),

	accounts: defineTable({
		accountTypeId: v.id("account_types"),
		createdAt: v.number(),
		createdSource: v.optional(actionSourceValidator),
		// MCP records an explicit unit; Web/CLI display still uses user preferences.
		currency: v.optional(v.string()),
		currentBalance: v.number(),
		isArchived: v.optional(v.boolean()),
		lastModifiedSource: v.optional(actionSourceValidator),
		name: v.string(),
		revision: v.optional(v.number()),
		startingBalance: v.number(),
		updatedAt: v.optional(v.number()),
		userId: v.id("users"),
	})
		.index("by_userId", ["userId"])
		.index("by_userId_archived", ["userId", "isArchived"])
		.index("by_userId_createdAt", ["userId", "createdAt"])
		.index("by_accountTypeId", ["accountTypeId"]),

	analytics_attribution: defineTable({
		userId: v.id("users"),
		...attributionValidator.fields,
		expiresAt: v.number(),
		firstAcceptedAt: v.number(),
		latestAcceptedAt: v.number(),
		latestObservationId: v.string(),
	})
		.index("by_userId", ["userId"])
		.index("by_expiresAt", ["expiresAt"]),

	analytics_attribution_observations: defineTable({
		consentGeneration: v.number(),
		expiresAt: v.number(),
		observationId: v.string(),
		userId: v.id("users"),
	})
		.index("by_userId_generation_observationId", [
			"userId",
			"consentGeneration",
			"observationId",
		])
		.index("by_expiresAt", ["expiresAt"]),

	analytics_consent: defineTable({
		decision: v.union(
			v.literal("granted"),
			v.literal("denied"),
			v.literal("withdrawn")
		),
		generation: v.optional(v.number()),
		noticeVersion: v.string(),
		updatedAt: v.number(),
		userId: v.id("users"),
	}).index("by_userId", ["userId"]),

	analytics_consent_history: defineTable({
		createdAt: v.number(),
		decision: v.union(
			v.literal("granted"),
			v.literal("denied"),
			v.literal("withdrawn")
		),
		expiresAt: v.number(),
		noticeVersion: v.string(),
		purpose: v.literal("product_analytics"),
		userId: v.id("users"),
	})
		.index("by_userId", ["userId"])
		.index("by_expiresAt", ["expiresAt"]),

	analytics_deletions: defineTable({
		attempts: v.number(),
		blockedReason: v.optional(
			v.union(
				v.literal("configuration"),
				v.literal("vendor"),
				v.literal("verification")
			)
		),
		cleanupTable: v.number(),
		completedAt: v.optional(v.number()),
		// Retained only until vendor erasure is confirmed, never a capture identity.
		distinctId: v.optional(v.string()),
		leaseUntil: v.optional(v.number()),
		localComplete: v.boolean(),
		mode: v.union(v.literal("analytics"), v.literal("account")),
		// The person never agreed, so PostHog was never sent this identity.
		neverShared: v.optional(v.boolean()),
		nextAttemptAt: v.number(),
		personIds: v.array(v.string()),
		phase: v.union(
			v.literal("lookup"),
			v.literal("delete"),
			v.literal("verify")
		),
		requestedAt: v.number(),
		status: v.union(
			v.literal("pending"),
			v.literal("blocked"),
			v.literal("complete")
		),
		subjectHash: v.string(),
		userId: v.optional(v.id("users")),
		vendorQueuedAt: v.optional(v.number()),
		verificationMethod: v.optional(
			v.union(
				v.literal("vendor"),
				v.literal("operator"),
				v.literal("never_shared")
			)
		),
	})
		.index("by_subjectHash", ["subjectHash"])
		.index("by_status_nextAttemptAt", ["status", "nextAttemptAt"]),

	analytics_outbox: defineTable({
		attempts: v.number(),
		attribution: v.optional(attributionValidator),
		consentGeneration: v.number(),
		deduplicationKey: v.string(),
		event: backendEventValidator,
		eventId: v.string(),
		existingUser: v.boolean(),
		expiresAt: v.number(),
		flags: outcomeFlagsValidator,
		leaseUntil: v.optional(v.number()),
		nextAttemptAt: v.number(),
		occurredAt: v.number(),
		source: actionSourceValidator,
		status: v.union(
			v.literal("pending"),
			v.literal("sending"),
			v.literal("sent"),
			v.literal("discarded")
		),
		userId: v.id("users"),
	})
		.index("by_userId_deduplicationKey", ["userId", "deduplicationKey"])
		.index("by_userId_consentGeneration", ["userId", "consentGeneration"])
		.index("by_status_nextAttemptAt", ["status", "nextAttemptAt"])
		.index("by_status_leaseUntil", ["status", "leaseUntil"])
		.index("by_expiresAt", ["expiresAt"]),

	categories: defineTable({
		categoryTypeId: v.optional(v.id("category_types")),
		createdAt: v.number(),
		createdSource: v.optional(actionSourceValidator),
		cycleId: v.id("expense_cycles"),
		icon: v.optional(v.string()),
		isHidden: v.optional(v.boolean()),
		lastModifiedSource: v.optional(actionSourceValidator),
		name: v.string(),
		order: v.number(),
		planCurrencySnapshot: v.optional(v.string()),
		plannedAmount: v.optional(v.number()),
		revision: v.optional(v.number()),
		updatedAt: v.optional(v.number()),
		userId: v.id("users"), // Denormalized for querying.
	})
		.index("by_categoryTypeId", ["categoryTypeId"])
		.index("by_cycleId", ["cycleId"])
		.index("by_cycleId_order", ["cycleId", "order"])
		.index("by_userId", ["userId"]),

	category_types: defineTable({
		color: v.optional(v.string()),
		createdAt: v.number(),
		createdSource: v.optional(actionSourceValidator),
		lastModifiedSource: v.optional(actionSourceValidator),
		name: v.string(),
		order: v.optional(v.number()),
		revision: v.optional(v.number()),
		updatedAt: v.optional(v.number()),
		userId: v.id("users"),
	})
		.index("by_userId", ["userId"])
		.index("by_userId_order", ["userId", "order"]),

	cli_account_type_deletion_confirmations: defineTable({
		accountTypeId: v.id("account_types"),
		expiresAt: v.number(),
		snapshot: v.string(),
		usedAt: v.optional(v.number()),
		userId: v.id("users"),
	})
		.index("by_userId", ["userId"])
		.index("by_expiresAt", ["expiresAt"]),

	cli_category_deletion_confirmations: defineTable({
		categoryId: v.id("categories"),
		expiresAt: v.number(),
		snapshot: v.string(),
		usedAt: v.optional(v.number()),
		userId: v.id("users"),
	})
		.index("by_userId", ["userId"])
		.index("by_expiresAt", ["expiresAt"]),

	cli_category_type_deletion_confirmations: defineTable({
		categoryTypeId: v.id("category_types"),
		expiresAt: v.number(),
		snapshot: v.string(),
		usedAt: v.optional(v.number()),
		userId: v.id("users"),
	})
		.index("by_userId", ["userId"])
		.index("by_expiresAt", ["expiresAt"]),

	cli_cycle_deletion_confirmations: defineTable({
		categorySnapshot: v.string(),
		createdAt: v.number(),
		cycleId: v.id("expense_cycles"),
		expiresAt: v.number(),
		revision: v.number(),
		usedAt: v.optional(v.number()),
		userId: v.id("users"),
	})
		.index("by_userId_cycleId", ["userId", "cycleId"])
		.index("by_expiresAt", ["expiresAt"]),

	cli_deletion_confirmations: defineTable({
		createdAt: v.number(),
		expenseId: v.id("expenses"),
		expiresAt: v.number(),
		preparedCurrency: v.optional(v.string()),
		revision: v.number(),
		usedAt: v.optional(v.number()),
		userId: v.id("users"),
	})
		.index("by_userId_expenseId", ["userId", "expenseId"])
		.index("by_expiresAt", ["expiresAt"]),

	cli_idempotency: defineTable({
		createdAt: v.number(),
		expiresAt: v.number(),
		key: v.string(),
		operation: v.string(),
		requestFingerprint: v.string(),
		result: v.any(),
		userId: v.id("users"),
	})
		.index("by_userId_key", ["userId", "key"])
		.index("by_expiresAt", ["expiresAt"]),

	cli_tag_deletion_confirmations: defineTable({
		expiresAt: v.number(),
		snapshot: v.string(),
		tagId: v.id("tags"),
		usedAt: v.optional(v.number()),
		userId: v.id("users"),
	})
		.index("by_userId", ["userId"])
		.index("by_expiresAt", ["expiresAt"]),

	expense_cycles: defineTable({
		createdAt: v.number(),
		createdSource: v.optional(actionSourceValidator),
		endDate: v.string(), // YYYY-MM-DD
		lastModifiedSource: v.optional(actionSourceValidator),
		name: v.string(),
		revision: v.optional(v.number()),
		startDate: v.string(), // YYYY-MM-DD
		userId: v.id("users"),
	})
		.index("by_userId", ["userId"])
		.index("by_userId_dates", ["userId", "startDate", "endDate"]),

	expenses: defineTable({
		accountId: v.optional(v.id("accounts")),
		amount: v.number(),
		categoryId: v.optional(v.id("categories")),
		createdAt: v.number(),
		createdSource: v.optional(actionSourceValidator),
		currencySnapshot: v.optional(v.string()),
		cycleId: v.optional(v.id("expense_cycles")),
		date: v.string(), // YYYY-MM-DD
		lastModifiedSource: v.optional(actionSourceValidator),
		normalizedSpentOn: v.optional(v.string()),
		revision: v.optional(v.number()),
		spentOn: v.optional(v.string()),
		tagIds: v.optional(v.array(v.id("tags"))),
		userId: v.id("users"),
	})
		.index("by_cycleId", ["cycleId"])
		.index("by_categoryId", ["categoryId"])
		.index("by_accountId", ["accountId"])
		.index("by_userId_date", ["userId", "date"])
		.index("by_userId_normalizedSpentOn_date", [
			"userId",
			"normalizedSpentOn",
			"date",
		])
		.index("by_userId_date_createdAt", ["userId", "date", "createdAt"])
		.index("by_userId_amount", ["userId", "amount", "date"])
		.index("by_userId_currencySnapshot_amount", [
			"userId",
			"currencySnapshot",
			"amount",
			"date",
		]),
	// Retained for existing data and account erasure; no new confirmations are written.
	mcp_cycle_money_confirmations: defineTable({
		confirmedAt: v.number(),
		currency: supportedCurrencyValidator,
		cycleId: v.id("expense_cycles"),
		reviewedHash: v.string(),
		snapshotHash: v.string(),
		userId: v.id("users"),
	}).index("by_userId_cycleId", ["userId", "cycleId"]),

	tags: defineTable({
		createdAt: v.number(),
		createdSource: v.optional(actionSourceValidator),
		lastModifiedSource: v.optional(actionSourceValidator),
		name: v.string(),
		revision: v.optional(v.number()),
		updatedAt: v.optional(v.number()),
		userId: v.id("users"),
	})
		.index("by_userId", ["userId"])
		.index("by_userId_name", ["userId", "name"])
		.index("by_userId_createdAt", ["userId", "createdAt"]),
	users: defineTable({
		accountsOnboardingStatus: v.optional(
			v.union(
				v.literal("pending"),
				v.literal("skipped"),
				v.literal("completed")
			)
		),
		analyticsDeletionAt: v.optional(v.number()),
		analyticsIdentity: v.optional(v.string()),
		clerkId: v.string(),
		createdAt: v.number(),
		currency: v.optional(v.string()),
		dashboardViewMode: v.optional(v.string()),
		defaultAccountId: v.optional(v.id("accounts")),
		deletedAt: v.optional(v.number()),
		email: v.string(),
		expenseRecordingVersion: v.optional(v.literal(1)),
		firstExpenseCreatedAt: v.optional(v.number()),
		mcpPreferencesRevision: v.optional(v.number()),
		name: v.optional(v.string()),
		onboardingCompletedAt: v.optional(v.number()),
		onboardingCycleId: v.optional(v.id("expense_cycles")),
		onboardingPath: v.optional(v.union(v.literal("free"), v.literal("plan"))),
		onboardingStep: v.optional(
			v.union(
				v.literal("start"),
				v.literal("cycle"),
				v.literal("categories"),
				v.literal("account"),
				v.literal("complete")
			)
		),
		timezone: v.optional(v.string()),
	}).index("by_clerkId", ["clerkId"]),
});
