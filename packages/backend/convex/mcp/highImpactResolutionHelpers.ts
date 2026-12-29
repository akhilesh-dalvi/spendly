import type { Doc, Id } from "../_generated/dataModel";
import {
	assertCompatibleCurrency,
	sumDerivedAmounts,
	verifyCurrency,
	verifyMoney,
} from "../domain/money";
import { forEachSequential } from "../lib/async";
import { cycleDateSchema } from "./cycleContracts";
import { resolveDate } from "./dates";
import { resolveExpenseEditBalances } from "./expenseEditFinancialHelpers";
import {
	HIGH_IMPACT_NOTICE,
	type HighImpactCommand,
	type HighImpactProposal,
	highImpactProposalSchema,
} from "./highImpactContracts";
import {
	assertHighImpactRevision,
	boundedHighImpact,
	type HighImpactContext,
	highImpactReference,
	highImpactRevision,
	nextHighImpactRevision,
	ownedHighImpact,
	rejectHighImpact,
} from "./highImpactValidationHelpers";
import { tagFingerprint } from "./tagWriteHelpers";

export interface HighImpactResolution {
	account: Doc<"accounts"> | null;
	accountType: Doc<"account_types"> | null;
	categories: Doc<"categories">[];
	category: Doc<"categories"> | null;
	categoryType: Doc<"category_types"> | null;
	cycle: Doc<"expense_cycles"> | null;
	expense: Doc<"expenses"> | null;
	expenses: Doc<"expenses">[];
	fingerprint: string;
	proposal: HighImpactProposal;
	tag: Doc<"tags"> | null;
	toAccount: Doc<"accounts"> | null;
}
type Resolution = HighImpactResolution;
const addTarget = (
	resolved: Resolution,
	kind: HighImpactProposal["targets"][number]["kind"],
	doc: { _id: string; name: string; revision?: number }
) => {
	if (!resolved.proposal.targets.some((target) => target.id === doc._id)) {
		resolved.proposal.targets.push({ kind, ...highImpactReference(doc) });
	}
};
const validateCycle = (cycle: Doc<"expense_cycles">) => {
	if (
		!(
			cycleDateSchema.safeParse(cycle.startDate).success &&
			cycleDateSchema.safeParse(cycle.endDate).success
		) ||
		cycle.startDate >= cycle.endDate
	) {
		rejectHighImpact("DATA_INTEGRITY_ERROR");
	}
};
const categoryLinks = async (
	ctx: HighImpactContext,
	userId: Id<"users">,
	category: Doc<"categories">,
	deps: unknown[]
) => {
	if (category.userId !== userId) {
		rejectHighImpact("DATA_INTEGRITY_ERROR");
	}
	highImpactReference(category);
	const cycle = await ownedHighImpact(
		ctx,
		"expense_cycles",
		category.cycleId,
		userId,
		deps
	);
	validateCycle(cycle);
	if (category.categoryTypeId) {
		await ownedHighImpact(
			ctx,
			"category_types",
			category.categoryTypeId,
			userId,
			deps
		);
	}
};
const accountLinks = async (
	ctx: HighImpactContext,
	userId: Id<"users">,
	account: Doc<"accounts">,
	deps: unknown[],
	active = false
) => {
	const type = await ownedHighImpact(
		ctx,
		"account_types",
		account.accountTypeId,
		userId,
		deps
	);
	if (active && (account.isArchived || type.isArchived)) {
		rejectHighImpact("ACCOUNT_ARCHIVED");
	}
	return type;
};
/** Validate every stored reference without changing spelling or guessing currency. */
const expenseLinks = async (
	ctx: HighImpactContext,
	userId: Id<"users">,
	expense: Doc<"expenses">,
	deps: unknown[]
) => {
	if (expense.userId !== userId) {
		rejectHighImpact("DATA_INTEGRITY_ERROR");
	}
	highImpactRevision(expense.revision);
	if (
		!cycleDateSchema.safeParse(expense.date).success ||
		(expense.spentOn?.length ?? 0) > 2000
	) {
		rejectHighImpact("DATA_INTEGRITY_ERROR");
	}
	if (expense.cycleId) {
		validateCycle(
			await ownedHighImpact(
				ctx,
				"expense_cycles",
				expense.cycleId,
				userId,
				deps
			)
		);
	}
	if (expense.categoryId) {
		const category = await ownedHighImpact(
			ctx,
			"categories",
			expense.categoryId,
			userId,
			deps
		);
		await categoryLinks(ctx, userId, category, deps);
		if (expense.cycleId && expense.cycleId !== category.cycleId) {
			rejectHighImpact("CATEGORY_CYCLE_MISMATCH");
		}
	}
	if (expense.accountId) {
		await accountLinks(
			ctx,
			userId,
			await ownedHighImpact(ctx, "accounts", expense.accountId, userId, deps),
			deps
		);
	}
	const tagIds = expense.tagIds ?? [];
	if (tagIds.length > 20 || new Set(tagIds).size !== tagIds.length) {
		rejectHighImpact("DATA_INTEGRITY_ERROR");
	}
	await forEachSequential(tagIds, (tagId) =>
		ownedHighImpact(ctx, "tags", tagId, userId, deps)
	);
};
const setBalance = (
	resolved: Resolution,
	account: Doc<"accounts">,
	after: number
) => {
	const currency = verifyCurrency(account.currency);
	const before = verifyMoney({
		amount: account.currentBalance,
		currency,
	}).amount;
	verifyMoney({ amount: after, currency });
	const delta = sumDerivedAmounts([after, -before], currency);
	const expectedRevision = highImpactRevision(account.revision);
	resolved.proposal.balances.push({
		accountId: account._id,
		after,
		before,
		currency,
		delta,
		expectedRevision,
		resultingRevision:
			delta === 0 ? expectedRevision : nextHighImpactRevision(expectedRevision),
	});
};
const resolveDefault = async (
	ctx: HighImpactContext,
	user: Doc<"users">,
	resolved: Resolution,
	deps: unknown[]
) => {
	if (!user.defaultAccountId) {
		return;
	}
	const account = await ownedHighImpact(
		ctx,
		"accounts",
		user.defaultAccountId,
		user._id,
		deps
	);
	await accountLinks(ctx, user._id, account, deps);
	const before = highImpactReference(account);
	const inputTarget = resolved.account ?? resolved.accountType;
	const clear =
		resolved.proposal.archive?.after === true &&
		(account._id === inputTarget?._id ||
			account.accountTypeId === inputTarget?._id);
	if (clear) {
		nextHighImpactRevision(user.mcpPreferencesRevision);
	}
	resolved.proposal.defaultAccount = {
		after: clear ? null : before,
		before,
		cleared: clear,
	};
};
const resolveDeleteExpense = async (
	ctx: HighImpactContext,
	user: Doc<"users">,
	input: Extract<HighImpactCommand, { operation: "delete_expense" }>,
	resolved: Resolution,
	deps: unknown[]
) => {
	const expense = await ownedHighImpact(
		ctx,
		"expenses",
		input.expenseId,
		user._id,
		deps
	);
	resolved.expense = expense;
	assertHighImpactRevision(expense.revision, input.expectedRevision);
	nextHighImpactRevision(expense.revision);
	await expenseLinks(ctx, user._id, expense, deps);
	addTarget(resolved, "expense", {
		_id: expense._id,
		name: `Expense on ${expense.date}`,
		revision: expense.revision,
	});
	const beforeAccount = expense.accountId
		? await ownedHighImpact(ctx, "accounts", expense.accountId, user._id, deps)
		: null;
	if (beforeAccount) {
		resolved.account = beforeAccount;
		addTarget(resolved, "account", beforeAccount);
		addTarget(
			resolved,
			"account_type",
			await accountLinks(ctx, user._id, beforeAccount, deps)
		);
	}
	const beforeDeps = deps.length;
	resolved.proposal.balances = await resolveExpenseEditBalances(
		ctx,
		expense,
		null,
		beforeAccount,
		null,
		deps
	);
	// The pure proof helper records its complete ledger range as the first new dependency.
	const evidence = deps[beforeDeps];
	resolved.proposal.counts.ledgerEvidenceRows = Array.isArray(evidence)
		? evidence.length
		: 0;
	resolved.proposal.expense = {
		amount: expense.amount,
		currency: expense.currencySnapshot ?? null,
		date: expense.date,
		expenseId: expense._id,
		note: expense.spentOn ?? null,
	};
	resolved.proposal.date = expense.date;
	resolved.proposal.counts.affectedExpenses = 1;
	resolved.proposal.effects = [
		"Delete this expense only. Retain existing entries and append the listed dated corrections to cancel the verified debit, including on an archived account.",
	];
};
const resolveDeleteCycle = async (
	ctx: HighImpactContext,
	user: Doc<"users">,
	input: Extract<HighImpactCommand, { operation: "delete_cycle" }>,
	resolved: Resolution,
	deps: unknown[]
) => {
	const cycle = await ownedHighImpact(
		ctx,
		"expense_cycles",
		input.cycleId,
		user._id,
		deps
	);
	resolved.cycle = cycle;
	validateCycle(cycle);
	assertHighImpactRevision(cycle.revision, input.expectedRevision);
	nextHighImpactRevision(cycle.revision);
	addTarget(resolved, "cycle", cycle);
	if (
		await ctx.db
			.query("expenses")
			.withIndex("by_cycleId", (q) => q.eq("cycleId", cycle._id))
			.first()
	) {
		rejectHighImpact("RESOURCE_IN_USE");
	}
	const categories = boundedHighImpact(
		await ctx.db
			.query("categories")
			.withIndex("by_cycleId", (q) => q.eq("cycleId", cycle._id))
			.take(1001),
		deps
	);
	await forEachSequential(categories, async (category) => {
		await categoryLinks(ctx, user._id, category, deps);
		nextHighImpactRevision(category.revision);
		// Includes hidden, category-only and inconsistent direct-cycle links. No sampling.
		if (
			await ctx.db
				.query("expenses")
				.withIndex("by_categoryId", (q) => q.eq("categoryId", category._id))
				.first()
		) {
			rejectHighImpact("RESOURCE_IN_USE");
		}
		addTarget(resolved, "category", category);
	});
	resolved.categories = categories;
	resolved.proposal.counts.deletedCategories = categories.length;
	resolved.proposal.effects = [
		"Delete this empty cycle and all listed categories. No expense deletion or migration.",
	];
};
const resolveDeleteCategory = async (
	ctx: HighImpactContext,
	user: Doc<"users">,
	input: Extract<HighImpactCommand, { operation: "delete_category" }>,
	resolved: Resolution,
	deps: unknown[]
) => {
	const category = await ownedHighImpact(
		ctx,
		"categories",
		input.categoryId,
		user._id,
		deps
	);
	resolved.category = category;
	assertHighImpactRevision(category.revision, input.expectedRevision);
	nextHighImpactRevision(category.revision);
	await categoryLinks(ctx, user._id, category, deps);
	addTarget(resolved, "category", category);
	const expenses = boundedHighImpact(
		await ctx.db
			.query("expenses")
			.withIndex("by_categoryId", (q) => q.eq("categoryId", category._id))
			.take(1001),
		deps
	);
	await forEachSequential(expenses, async (expense) => {
		await expenseLinks(ctx, user._id, expense, deps);
		nextHighImpactRevision(expense.revision);
	});
	resolved.expenses = expenses;
	resolved.proposal.counts.affectedExpenses = expenses.length;
	resolved.proposal.effects = [
		"Delete the category; clear only category assignments on the counted expenses. Keep cycle, money, notes, dates, tags and ledger unchanged.",
	];
};
const resolveDeleteCategoryType = async (
	ctx: HighImpactContext,
	user: Doc<"users">,
	input: Extract<HighImpactCommand, { operation: "delete_category_type" }>,
	resolved: Resolution,
	deps: unknown[]
) => {
	const type = await ownedHighImpact(
		ctx,
		"category_types",
		input.categoryTypeId,
		user._id,
		deps
	);
	resolved.categoryType = type;
	assertHighImpactRevision(type.revision, input.expectedRevision);
	nextHighImpactRevision(type.revision);
	addTarget(resolved, "category_type", type);
	const categories = boundedHighImpact(
		await ctx.db
			.query("categories")
			.withIndex("by_categoryTypeId", (q) => q.eq("categoryTypeId", type._id))
			.take(1001),
		deps
	);
	await forEachSequential(categories, async (category) => {
		await categoryLinks(ctx, user._id, category, deps);
		nextHighImpactRevision(category.revision);
	});
	resolved.categories = categories;
	resolved.proposal.counts.affectedCategories = categories.length;
	resolved.proposal.effects = [
		"Delete the category type; clear only type assignments on the counted categories. Keep all categories, expenses and financial history.",
	];
};
const resolveDeleteTag = async (
	ctx: HighImpactContext,
	user: Doc<"users">,
	input: Extract<HighImpactCommand, { operation: "delete_tag" }>,
	resolved: Resolution,
	deps: unknown[]
) => {
	const tag = await ownedHighImpact(ctx, "tags", input.tagId, user._id, deps);
	resolved.tag = tag;
	assertHighImpactRevision(tag.revision, input.expectedRevision);
	nextHighImpactRevision(tag.revision);
	addTarget(resolved, "tag", tag);
	// The approved effect is explicitly tenant-scoped. Array tag membership has
	// no global reverse index: never read/count another tenant's expenses or
	// repair their corrupt foreign-tag pointers as part of this user's request.
	// Every relationship encountered in the owned range is still validated.
	const expenses = boundedHighImpact(
		await ctx.db
			.query("expenses")
			.withIndex("by_userId_date", (q) => q.eq("userId", user._id))
			.take(1001),
		deps
	);
	await forEachSequential(expenses, async (expense) => {
		await expenseLinks(ctx, user._id, expense, deps);
		if (expense.tagIds?.includes(tag._id)) {
			nextHighImpactRevision(expense.revision);
			resolved.expenses.push(expense);
		}
	});
	resolved.proposal.counts.affectedExpenses = resolved.expenses.length;
	resolved.proposal.effects = [
		"Delete the tag; detach only this tag from the counted owned expenses. Keep every other expense field and all financial history.",
	];
};
const resolveAccountTypeOperation = async (
	ctx: HighImpactContext,
	user: Doc<"users">,
	input: Extract<
		HighImpactCommand,
		{ operation: "delete_account_type" | "set_account_type_archived" }
	>,
	resolved: Resolution,
	deps: unknown[]
) => {
	const type = await ownedHighImpact(
		ctx,
		"account_types",
		input.accountTypeId,
		user._id,
		deps
	);
	resolved.accountType = type;
	assertHighImpactRevision(type.revision, input.expectedRevision);
	nextHighImpactRevision(type.revision);
	addTarget(resolved, "account_type", type);
	if (input.operation === "delete_account_type") {
		const used = await ctx.db
			.query("accounts")
			.withIndex("by_accountTypeId", (q) => q.eq("accountTypeId", type._id))
			.first();
		if (used) {
			rejectHighImpact(
				used.userId === user._id ? "RESOURCE_IN_USE" : "DATA_INTEGRITY_ERROR"
			);
		}
		resolved.proposal.effects = [
			"Delete this unused account type. Archived accounts also block deletion.",
		];
		return;
	}
	const accounts = boundedHighImpact(
		await ctx.db
			.query("accounts")
			.withIndex("by_accountTypeId", (q) => q.eq("accountTypeId", type._id))
			.take(1001),
		deps
	);
	for (const account of accounts) {
		if (account.userId !== user._id || account.accountTypeId !== type._id) {
			return rejectHighImpact("DATA_INTEGRITY_ERROR");
		}
	}
	resolved.proposal.archive = {
		after: input.isArchived,
		before: type.isArchived ?? false,
	};
	resolved.proposal.changed = (type.isArchived ?? false) !== input.isArchived;
	resolved.proposal.effects = [
		`Change only account-type archive status. Keep all ${accounts.length} existing owned account assignments and balances (including archived accounts); archived types cannot receive new assignments. Reactivation never restores an old default.`,
	];
	await resolveDefault(ctx, user, resolved, deps);
	resolved.proposal.changed ||= resolved.proposal.defaultAccount.cleared;
};
const resolveAccountOperation = async (
	ctx: HighImpactContext,
	user: Doc<"users">,
	input: Extract<
		HighImpactCommand,
		{
			operation:
				| "delete_account_type"
				| "set_account_type_archived"
				| "set_account_archived"
				| "reconcile_account"
				| "transfer";
		}
	>,
	resolved: Resolution,
	deps: unknown[],
	now: number
) => {
	if (
		input.operation === "delete_account_type" ||
		input.operation === "set_account_type_archived"
	) {
		await resolveAccountTypeOperation(ctx, user, input, resolved, deps);
		return;
	}
	const account = await ownedHighImpact(
		ctx,
		"accounts",
		input.operation === "transfer" ? input.fromAccountId : input.accountId,
		user._id,
		deps
	);
	resolved.account = account;
	assertHighImpactRevision(
		account.revision,
		input.operation === "transfer"
			? input.expectedFromRevision
			: input.expectedRevision
	);
	addTarget(resolved, "account", account);
	const type = await accountLinks(
		ctx,
		user._id,
		account,
		deps,
		input.operation !== "set_account_archived"
	);
	addTarget(resolved, "account_type", type);
	if (input.operation === "set_account_archived") {
		nextHighImpactRevision(account.revision);
		if (!input.isArchived && type.isArchived) {
			rejectHighImpact("ACCOUNT_ARCHIVED");
		}
		resolved.proposal.archive = {
			after: input.isArchived,
			before: account.isArchived ?? false,
		};
		resolved.proposal.changed =
			(account.isArchived ?? false) !== input.isArchived;
		resolved.proposal.effects = [
			"Change only account archive status and explicitly clear an invalidated default. Preserve balance, unit and history; do not archive its type or restore an old default.",
		];
		await resolveDefault(ctx, user, resolved, deps);
		resolved.proposal.changed ||= resolved.proposal.defaultAccount.cleared;
		return;
	}
	const currency = verifyCurrency(account.currency);
	const before = verifyMoney({
		amount: account.currentBalance,
		currency,
	}).amount;
	resolved.proposal.date = resolveDate(input.date, user.timezone, now);
	resolved.proposal.note = input.note ?? null;
	if (input.operation === "reconcile_account") {
		setBalance(
			resolved,
			account,
			verifyMoney({ amount: input.actualBalance, currency }).amount
		);
		resolved.proposal.changed = before !== input.actualBalance;
		resolved.proposal.effects = [
			"Set this account to the exact signed actual balance. Append one manual adjustment only if the balance changes; a no-op changes no ledger, revision or provenance.",
			"This only records bookkeeping. A backdated entry adjusts the current balance; it does not reconstruct the balance on that date.",
		];
		return;
	}
	if (input.fromAccountId === input.toAccountId) {
		rejectHighImpact("INVALID_INPUT");
	}
	const toAccount = await ownedHighImpact(
		ctx,
		"accounts",
		input.toAccountId,
		user._id,
		deps
	);
	resolved.toAccount = toAccount;
	assertHighImpactRevision(toAccount.revision, input.expectedToRevision);
	addTarget(resolved, "account", toAccount);
	addTarget(
		resolved,
		"account_type",
		await accountLinks(ctx, user._id, toAccount, deps, true)
	);
	assertCompatibleCurrency(currency, toAccount.currency);
	verifyMoney({ amount: input.amount, currency });
	const toBefore = verifyMoney({
		amount: toAccount.currentBalance,
		currency,
	}).amount;
	setBalance(
		resolved,
		account,
		sumDerivedAmounts([before, -input.amount], currency)
	);
	setBalance(
		resolved,
		toAccount,
		sumDerivedAmounts([toBefore, input.amount], currency)
	);
	resolved.proposal.effects = [
		"Record an internal same-currency transfer with one transfer record, paired signed ledger entries and both current balance updates. This does not send a bank payment or promise reversal.",
	];
};

export const resolveHighImpact = async (
	ctx: HighImpactContext,
	user: Doc<"users">,
	input: HighImpactCommand,
	now: number,
	{ legacyTransferCopy = false }: { legacyTransferCopy?: boolean } = {}
): Promise<Resolution> => {
	const deps: unknown[] = [user];
	const resolved: Resolution = {
		account: null,
		accountType: null,
		categories: [],
		category: null,
		categoryType: null,
		cycle: null,
		expense: null,
		expenses: [],
		fingerprint: "",
		proposal: {
			archive: null,
			balances: [],
			changed: true,
			counts: {
				affectedCategories: 0,
				affectedExpenses: 0,
				deletedCategories: 0,
				ledgerEvidenceRows: 0,
			},
			date: null,
			defaultAccount: { after: null, before: null, cleared: false },
			effects: [],
			expense: null,
			note: null,
			notice: HIGH_IMPACT_NOTICE,
			operation: input.operation,
			targets: [],
			warnings: [],
		},
		tag: null,
		toAccount: null,
	};
	switch (input.operation) {
		case "delete_expense":
			await resolveDeleteExpense(ctx, user, input, resolved, deps);
			break;
		case "delete_cycle":
			await resolveDeleteCycle(ctx, user, input, resolved, deps);
			break;
		case "delete_category":
			await resolveDeleteCategory(ctx, user, input, resolved, deps);
			break;
		case "delete_category_type":
			await resolveDeleteCategoryType(ctx, user, input, resolved, deps);
			break;
		case "delete_tag":
			await resolveDeleteTag(ctx, user, input, resolved, deps);
			break;
		default:
			await resolveAccountOperation(ctx, user, input, resolved, deps, now);
	}
	if (resolved.proposal.defaultAccount.cleared) {
		resolved.proposal.effects.push(
			"Clear the current default account explicitly; no replacement is selected."
		);
	}
	const updatedTransferCopy =
		input.operation === "transfer" && !legacyTransferCopy;
	if (updatedTransferCopy) {
		resolved.proposal.effects.push(
			"A backdated transfer adjusts current balances; it does not reconstruct balances on that date."
		);
	}
	if (resolved.proposal.balances.some((balance) => balance.after < 0)) {
		resolved.proposal.warnings.push({
			code: "NEGATIVE_BALANCE",
			message:
				input.operation === "reconcile_account" || updatedTransferCopy
					? "The resulting balance is negative. Review the exact change and follow the app’s saved approval setting."
					: "The listed signed resulting balance is negative. Review and explicitly approve this exact effect in the browser.",
		});
	}
	const parsed = highImpactProposalSchema.safeParse(resolved.proposal);
	if (!parsed.success) {
		return rejectHighImpact("DATA_INTEGRITY_ERROR");
	}
	resolved.proposal = parsed.data;
	resolved.fingerprint = await tagFingerprint({
		deps,
		input,
		proposal: resolved.proposal,
	});
	return resolved;
};
