import type { Doc, Id } from "../_generated/dataModel";
import type { SupportedCurrency } from "../domain/currencies";
import { verifyMoney } from "../domain/money";
import { currencyForWrite } from "./currencyWrite";
import { cycleDateSchema } from "./cycleContracts";
import {
	EXPENSE_EDIT_NOTICE,
	type ExpenseEditInput,
	type ExpenseEditProposal,
	type ExpenseEditSnapshot,
	expenseEditProposalSchema,
	expenseEditSnapshotSchema,
} from "./expenseEditContracts";
import { resolveExpenseEditBalances } from "./expenseEditFinancialHelpers";
import {
	type ExpenseEditContext,
	editReference,
	editRevision,
	nextEditRevision,
	ownedEditReference,
	rejectExpenseEdit,
} from "./expenseEditValidationHelpers";
import { resolveInlineExpenseTags } from "./expenseInlineTagHelpers";
import { tagFingerprint } from "./tagWriteHelpers";

export const MAX_EXPENSE_EDIT_CYCLE_PREDECESSORS = 10_000;
const validateCycle = (cycle: Doc<"expense_cycles">) => {
	if (
		!(
			cycleDateSchema.safeParse(cycle.startDate).success &&
			cycleDateSchema.safeParse(cycle.endDate).success
		) ||
		cycle.startDate >= cycle.endDate
	) {
		rejectExpenseEdit("DATA_INTEGRITY_ERROR");
	}
};
const containingCycle = async (
	ctx: ExpenseEditContext,
	userId: Id<"users">,
	date: string,
	deps: unknown[]
) => {
	const candidates = await ctx.db
		.query("expense_cycles")
		.withIndex("by_userId_dates", (q) =>
			q.eq("userId", userId).lte("startDate", date)
		)
		.take(MAX_EXPENSE_EDIT_CYCLE_PREDECESSORS + 1);
	if (candidates.length > MAX_EXPENSE_EDIT_CYCLE_PREDECESSORS) {
		return rejectExpenseEdit("RESOURCE_LIMIT_EXCEEDED");
	}
	deps.push(candidates);
	for (const cycle of candidates) {
		validateCycle(cycle);
	}
	const matches = candidates.filter((cycle) => date < cycle.endDate);
	if (matches.length > 1) {
		return rejectExpenseEdit("CYCLE_AMBIGUOUS");
	}
	return matches[0]?._id ?? null;
};
interface StateInput {
	accountId: string | null;
	amount: number;
	categoryId: string | null;
	cycleId: string | null;
	date: string;
	note: string | null;
	tagIds: string[];
}
const accountSnapshot = (
	account: Doc<"accounts"> | null,
	accountType: Doc<"account_types"> | null,
	currency: SupportedCurrency
): ExpenseEditSnapshot["account"] => {
	if (!(account && accountType)) {
		return null;
	}
	return {
		...editReference(account),
		accountType: {
			...editReference(accountType),
			balanceNature: accountType.balanceNature,
			isArchived: accountType.isArchived ?? false,
		},
		currency,
		isArchived: account.isArchived ?? false,
	};
};
const snapshot = async (
	ctx: ExpenseEditContext,
	expense: Doc<"expenses">,
	state: StateInput,
	deps: unknown[],
	currency: SupportedCurrency,
	committing: boolean
) => {
	const { userId } = expense;
	const account = state.accountId
		? await ownedEditReference(ctx, "accounts", state.accountId, userId, deps)
		: null;
	const accountType = account
		? await ownedEditReference(
				ctx,
				"account_types",
				account.accountTypeId,
				userId,
				deps
			)
		: null;
	const cycle = state.cycleId
		? await ownedEditReference(
				ctx,
				"expense_cycles",
				state.cycleId,
				userId,
				deps
			)
		: null;
	if (cycle) {
		validateCycle(cycle);
	}
	const category = state.categoryId
		? await ownedEditReference(
				ctx,
				"categories",
				state.categoryId,
				userId,
				deps
			)
		: null;
	if (category) {
		const categoryCycle = await ownedEditReference(
			ctx,
			"expense_cycles",
			category.cycleId,
			userId,
			deps
		);
		validateCycle(categoryCycle);
		editReference(categoryCycle);
	}
	const categoryType = category?.categoryTypeId
		? await ownedEditReference(
				ctx,
				"category_types",
				category.categoryTypeId,
				userId,
				deps
			)
		: null;
	if (
		state.tagIds.length > 20 ||
		new Set(state.tagIds).size !== state.tagIds.length
	) {
		return rejectExpenseEdit("DATA_INTEGRITY_ERROR");
	}
	const tags: ExpenseEditSnapshot["tags"] = [];
	for (const tagId of state.tagIds) {
		tags.push(
			editReference(
				// biome-ignore lint/performance/noAwaitInLoops: Verify and record ordered tag dependencies before proceeding.
				await ownedEditReference(
					ctx,
					"tags",
					tagId,
					userId,
					deps,
					committing ? "REVISION_CONFLICT" : "RESOURCE_NOT_FOUND"
				)
			)
		);
	}
	const parsed = expenseEditSnapshotSchema.safeParse({
		account: accountSnapshot(account, accountType, currency),
		amount: state.amount,
		category: category
			? {
					...editReference(category),
					categoryType: categoryType ? editReference(categoryType) : null,
					cycleId: category.cycleId,
				}
			: null,
		currencySnapshot: currency,
		cycle: cycle
			? {
					...editReference(cycle),
					endDate: cycle.endDate,
					startDate: cycle.startDate,
				}
			: null,
		date: state.date,
		expenseId: expense._id,
		note: state.note,
		revision: editRevision(expense.revision),
		tags,
	});
	if (!parsed.success) {
		return rejectExpenseEdit("DATA_INTEGRITY_ERROR");
	}
	return { account, accountType, category, cycle, value: parsed.data };
};
const fieldsChanged = (
	before: ExpenseEditSnapshot,
	after: ExpenseEditSnapshot,
	hasNewTags: boolean
): ExpenseEditProposal["changedFields"] => {
	const fields: ExpenseEditProposal["changedFields"] = [];
	if (before.amount !== after.amount) {
		fields.push("amount");
	}
	if (before.date !== after.date) {
		fields.push("date");
	}
	if (before.note !== after.note) {
		fields.push("note");
	}
	if (before.account?.id !== after.account?.id) {
		fields.push("accountId");
	}
	if (before.category?.id !== after.category?.id) {
		fields.push("categoryId");
	}
	if (before.cycle?.id !== after.cycle?.id) {
		fields.push("cycleId");
	}
	if (
		hasNewTags ||
		before.tags.length !== after.tags.length ||
		before.tags.some((tag) => !after.tags.some((other) => other.id === tag.id))
	) {
		fields.push("tagIds");
	}
	return fields;
};
const resolveAfterState = async (
	ctx: ExpenseEditContext,
	expense: Doc<"expenses">,
	beforeState: StateInput,
	input: ExpenseEditInput,
	deps: unknown[]
): Promise<StateInput> => {
	const date = input.date ?? expense.date;
	let cycleId =
		input.cycleId === undefined ? beforeState.cycleId : input.cycleId;
	if (date !== expense.date && input.cycleId !== null) {
		// A date correction re-resolves the whole predecessor range, not just the old cycle.
		const resolved = await containingCycle(ctx, expense.userId, date, deps);
		if (input.cycleId !== undefined && input.cycleId !== resolved) {
			return rejectExpenseEdit("CATEGORY_CYCLE_MISMATCH");
		}
		cycleId = resolved;
	}
	return {
		accountId:
			input.accountId === undefined ? beforeState.accountId : input.accountId,
		amount: input.amount ?? expense.amount,
		categoryId:
			input.categoryId === undefined
				? beforeState.categoryId
				: input.categoryId,
		cycleId,
		date,
		note: input.note === undefined ? beforeState.note : input.note,
		tagIds: input.tagIds ?? beforeState.tagIds,
	};
};
type LoadedState = Awaited<ReturnType<typeof snapshot>>;
const validateAssignments = (
	before: LoadedState,
	after: LoadedState,
	date: string
) => {
	if (
		after.category &&
		(!after.cycle || after.category.cycleId !== after.cycle._id)
	) {
		return rejectExpenseEdit("CATEGORY_CYCLE_MISMATCH");
	}
	if (
		after.cycle &&
		(date < after.cycle.startDate || date >= after.cycle.endDate)
	) {
		return rejectExpenseEdit("CATEGORY_CYCLE_MISMATCH");
	}
	if (
		after.account &&
		after.account._id !== before.account?._id &&
		(after.account.isArchived || after.accountType?.isArchived)
	) {
		return rejectExpenseEdit("ACCOUNT_ARCHIVED");
	}
	if (
		after.category &&
		after.category._id !== before.category?._id &&
		after.category.isHidden
	) {
		return rejectExpenseEdit("RESOURCE_NOT_FOUND");
	}
};
/** No implicit defaults or category inference. */
export const resolveExpenseEdit = async (
	ctx: ExpenseEditContext,
	user: Doc<"users">,
	input: ExpenseEditInput,
	expectedNewNames?: readonly string[]
) => {
	const deps: unknown[] = [];
	const expense = await ownedEditReference(
		ctx,
		"expenses",
		input.expenseId,
		user._id,
		deps
	);
	const revision = editRevision(expense.revision);
	if (revision !== input.expectedRevision) {
		return rejectExpenseEdit("REVISION_CONFLICT");
	}
	const currency = currencyForWrite(user);
	if (input.amount !== undefined) {
		verifyMoney({ amount: input.amount, currency });
	}
	const beforeState: StateInput = {
		accountId: expense.accountId ?? null,
		amount: expense.amount,
		categoryId: expense.categoryId ?? null,
		cycleId: expense.cycleId ?? null,
		date: expense.date,
		note: expense.spentOn ?? null,
		tagIds: expense.tagIds ?? [],
	};
	const committing = expectedNewNames !== undefined;
	const before = await snapshot(
		ctx,
		expense,
		beforeState,
		deps,
		currency,
		committing
	);
	const afterState = await resolveAfterState(
		ctx,
		expense,
		beforeState,
		input,
		deps
	);
	const { newTagNames, tagIds } = await resolveInlineExpenseTags(
		ctx,
		user._id,
		afterState.tagIds,
		input.newTagNames,
		expectedNewNames
	);
	const after = await snapshot(
		ctx,
		expense,
		{ ...afterState, tagIds },
		deps,
		currency,
		committing
	);
	validateAssignments(before, after, afterState.date);
	const changedFields = fieldsChanged(
		before.value,
		after.value,
		newTagNames.length > 0
	);
	const changed = changedFields.length > 0;
	if (!changedFields.includes("tagIds")) {
		after.value.tags = before.value.tags;
	}
	after.value.revision = changed ? nextEditRevision(revision) : revision;
	const financial =
		changedFields.includes("amount") ||
		changedFields.includes("accountId") ||
		(changedFields.includes("date") &&
			(before.account !== null || after.account !== null));
	const balances = financial
		? await resolveExpenseEditBalances(
				ctx,
				expense,
				{ amount: afterState.amount, date: afterState.date },
				before.account,
				after.account,
				currency,
				deps
			)
		: [];
	const afterAccountEffect = balances.find(
		(effect) => effect.accountId === after.value.account?.id
	);
	if (after.value.account && afterAccountEffect) {
		after.value.account.revision = afterAccountEffect.resultingRevision;
	}
	const raw: ExpenseEditProposal = {
		after: after.value,
		balances,
		before: before.value,
		changed,
		changedFields,
		financial,
		...(newTagNames.length ? { newTagNames } : {}),
		notice: EXPENSE_EDIT_NOTICE,
		warnings: balances.some((balance) => balance.after < 0)
			? [
					{
						code: "NEGATIVE_BALANCE",
						message:
							"The reviewed correction leaves a recorded account balance negative. Review all account effects before acknowledging; no bank payment or liability sign conversion is performed.",
					},
				]
			: [],
	};
	const parsed = expenseEditProposalSchema.safeParse(raw);
	if (!parsed.success) {
		return rejectExpenseEdit("DATA_INTEGRITY_ERROR");
	}
	// Raw full documents catch old web/CLI writes which did not increment revisions.
	return {
		expense,
		fingerprint: await tagFingerprint(deps),
		proposal: parsed.data,
	};
};
