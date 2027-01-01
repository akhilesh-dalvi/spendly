import { ConvexError } from "convex/values";
import type { Doc, Id, TableNames } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
	DEFAULT_ACCOUNT_TYPES,
	MAX_ACCOUNT_TYPES_PER_USER,
	normalizeAccountTypeName,
} from "../accountTypeHelpers";
import { sumLedgerAmounts, verifyMoney } from "../domain/money";
import { getRevision } from "../domain/revisions";
import { accountTypeReferenceSchema } from "./accountReadContracts";
import {
	ACCOUNT_WRITE_NOTICE,
	type AccountEntitySnapshot,
	type AccountTypeSnapshot,
	type AccountWriteCommand,
	type AccountWriteErrorCode,
	type AccountWriteProposal,
	accountWriteCommandSchema,
	accountWriteErrorCodeSchema,
	accountWriteProposalSchema,
} from "./accountWriteContracts";
import { currencyForWrite, withoutSavedUnits } from "./currencyWrite";
import { resolveDate } from "./dates";

// Existing account list/dashboard bounds are 1,000; types share the ordinary 100-row cap.
export const MAX_ACCOUNTS = 1000;
export type AccountWriteContext = QueryCtx | MutationCtx;
export class AccountWriteFailure extends Error {
	readonly code: AccountWriteErrorCode;
	constructor(code: AccountWriteErrorCode) {
		super(code);
		this.code = code;
	}
}
export const rejectAccountWrite = (code: AccountWriteErrorCode): never => {
	throw new AccountWriteFailure(code);
};
export const knownAccountWriteFailure = (
	error: unknown
): AccountWriteFailure | null => {
	if (error instanceof AccountWriteFailure) {
		return error;
	}
	if (!(error instanceof ConvexError)) {
		return null;
	}
	const data: unknown = error.data;
	const parsed = accountWriteErrorCodeSchema.safeParse(
		data && typeof data === "object" && "code" in data ? data.code : data
	);
	return parsed.success ? new AccountWriteFailure(parsed.data) : null;
};
export const parseAccountCommand = (raw: unknown): AccountWriteCommand => {
	const parsed = accountWriteCommandSchema.safeParse(raw);
	return parsed.success ? parsed.data : rejectAccountWrite("INVALID_INPUT");
};
const canonicalValue = (value: unknown): unknown => {
	if (Array.isArray(value)) {
		return value.map(canonicalValue);
	}
	if (value && typeof value === "object") {
		return Object.fromEntries(
			Object.entries(value)
				.sort(([left], [right]) => left.localeCompare(right))
				.map(([key, entry]) => [key, canonicalValue(entry)])
		);
	}
	return typeof value === "number" && !Number.isFinite(value)
		? String(value)
		: value;
};
/** Complete raw snapshots detect ordinary web edits that do not increment MCP revisions. */
export const accountFingerprint = async (value: unknown): Promise<string> => {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(JSON.stringify(canonicalValue(value)))
	);
	return Array.from(new Uint8Array(digest), (byte) =>
		byte.toString(16).padStart(2, "0")
	).join("");
};
export const ownedAccountDependency = async <T extends TableNames>(
	ctx: AccountWriteContext,
	table: T,
	value: string,
	userId: Id<"users">
): Promise<Doc<T>> => {
	const id = ctx.db.normalizeId(table, value);
	const doc = id ? await ctx.db.get(id) : null;
	if (!(doc && "userId" in doc) || doc.userId !== userId) {
		return rejectAccountWrite("RESOURCE_NOT_FOUND");
	}
	return doc;
};
const revisionOf = (value: number | undefined): number => {
	const revision = getRevision(value);
	return Number.isSafeInteger(revision) && revision > 0
		? revision
		: rejectAccountWrite("DATA_INTEGRITY_ERROR");
};
const incrementRevision = (revision: number): number =>
	revision < Number.MAX_SAFE_INTEGER
		? revision + 1
		: rejectAccountWrite("RESOURCE_LIMIT_EXCEEDED");
const assertRevision = (revision: number, expected: number) => {
	if (revision !== expected) {
		rejectAccountWrite("REVISION_CONFLICT");
	}
};
const typeSnapshot = (type: Doc<"account_types">): AccountTypeSnapshot => ({
	balanceNature: type.balanceNature,
	color: type.color ?? null,
	icon: type.icon ?? null,
	id: type._id,
	isArchived: type.isArchived ?? false,
	kind: "type",
	name: type.name,
	normalizedName: type.normalizedName,
	order: type.order,
	revision: revisionOf(type.revision),
});
const accountSnapshot = (
	account: Doc<"accounts">,
	currency: string
): Extract<AccountEntitySnapshot, { kind: "account" }> => ({
	accountTypeId: account.accountTypeId,
	currency,
	currentBalance: sumLedgerAmounts([account.currentBalance]),
	id: account._id,
	isArchived: account.isArchived ?? false,
	kind: "account",
	name: account.name,
	revision: revisionOf(account.revision),
	startingBalance: sumLedgerAmounts([account.startingBalance]),
});
const readableType = (type: Doc<"account_types">) => {
	const reference = accountTypeReferenceSchema.safeParse({
		balanceNature: type.balanceNature,
		color: type.color ?? null,
		icon: type.icon ?? null,
		id: type._id,
		isArchived: type.isArchived ?? false,
		name: type.name,
	});
	if (!reference.success) {
		rejectAccountWrite("DATA_INTEGRITY_ERROR");
	}
};
const activeType = (type: Doc<"account_types">) => {
	readableType(type);
	if (type.isArchived) {
		rejectAccountWrite("ACCOUNT_ARCHIVED");
	}
};
// Keep ordinary spelling/persisted normalizedName rules. Collision comparison also folds
// repeated whitespace so legacy spacing cannot bypass per-user name uniqueness.
const whitespace = /\s+/gu;
export const accountTypeCollisionName = (value: string) => {
	if (!value.trim()) {
		return rejectAccountWrite("DATA_INTEGRITY_ERROR");
	}
	return normalizeAccountTypeName(value).normalizedName.replace(
		whitespace,
		" "
	);
};
const boundedTypes = async (ctx: AccountWriteContext, userId: Id<"users">) => {
	const types = await ctx.db
		.query("account_types")
		.withIndex("by_userId_order", (q) => q.eq("userId", userId))
		.take(MAX_ACCOUNT_TYPES_PER_USER + 1);
	if (types.length > MAX_ACCOUNT_TYPES_PER_USER) {
		return rejectAccountWrite("RESOURCE_LIMIT_EXCEEDED");
	}
	return types;
};
const nextOrder = (types: Doc<"account_types">[]) => {
	// biome-ignore lint/style/useAtIndex: The backend targets ES2021 without Array.at.
	const last = types[types.length - 1]?.order ?? -1;
	const order = last + 1;
	return Number.isSafeInteger(order) && order >= 0
		? order
		: rejectAccountWrite("DATA_INTEGRITY_ERROR");
};
const assertUniqueName = (
	types: Doc<"account_types">[],
	name: string,
	except?: string
) => {
	if (
		types.some(
			(type) =>
				type._id !== except &&
				accountTypeCollisionName(type.name) === accountTypeCollisionName(name)
		)
	) {
		rejectAccountWrite("INVALID_INPUT");
	}
};
const resolvePreviousDefault = async (
	ctx: AccountWriteContext,
	user: Doc<"users">,
	deps: unknown[]
): Promise<string | null> => {
	if (!user.defaultAccountId) {
		return null;
	}
	// The old ID is disclosed only after ownership/integrity validation, never on failure.
	const account = await ctx.db.get(user.defaultAccountId);
	if (!account || account.userId !== user._id) {
		return rejectAccountWrite("DATA_INTEGRITY_ERROR");
	}
	const type = await ctx.db.get(account.accountTypeId);
	if (!type || type.userId !== user._id) {
		return rejectAccountWrite("DATA_INTEGRITY_ERROR");
	}
	deps.push(withoutSavedUnits(account), type);
	return account._id;
};
const emptyProposal = (
	operation: AccountWriteCommand["operation"]
): AccountWriteProposal => ({
	after: null,
	before: null,
	changed: true,
	currencySource: "none",
	dateSource: "none",
	defaultWillChange: false,
	notice: ACCOUNT_WRITE_NOTICE,
	openingEntry: null,
	operation,
	previousDefaultAccountId: null,
	retainedTypeIds: [],
	typesToCreate: [],
});
type TypeCommand = Extract<
	AccountWriteCommand,
	{ operation: "create_type" | "update_type" | "restore_default_types" }
>;
const resolveRestore = (
	types: Doc<"account_types">[],
	proposal: AccountWriteProposal
) => {
	let order: number | null = null;
	for (const definition of DEFAULT_ACCOUNT_TYPES) {
		const matches = types.filter(
			(type) =>
				accountTypeCollisionName(type.name) ===
				accountTypeCollisionName(definition.name)
		);
		if (matches.length > 1) {
			return rejectAccountWrite("DATA_INTEGRITY_ERROR");
		}
		const [existing] = matches;
		if (existing) {
			proposal.retainedTypeIds.push(existing._id);
			continue;
		}
		order ??= nextOrder(types);
		proposal.typesToCreate.push({
			balanceNature: definition.balanceNature,
			color: null,
			icon: definition.icon,
			id: null,
			isArchived: false,
			kind: "type",
			name: definition.name,
			normalizedName: normalizeAccountTypeName(definition.name).normalizedName,
			order,
			revision: 1,
		});
		order += 1;
	}
	if (
		types.length + proposal.typesToCreate.length > MAX_ACCOUNT_TYPES_PER_USER ||
		(order !== null && !Number.isSafeInteger(order))
	) {
		rejectAccountWrite("RESOURCE_LIMIT_EXCEEDED");
	}
	proposal.changed = proposal.typesToCreate.length > 0;
};
const applyTypeIntent = (
	input: Exclude<TypeCommand, { operation: "restore_default_types" }>,
	type: Doc<"account_types"> | null,
	types: Doc<"account_types">[]
): AccountTypeSnapshot => ({
	balanceNature: input.balanceNature ?? type?.balanceNature ?? "asset",
	color: input.color === undefined ? (type?.color ?? null) : input.color,
	icon: input.icon === undefined ? (type?.icon ?? null) : input.icon,
	id: type?._id ?? null,
	isArchived: type?.isArchived ?? false,
	kind: "type",
	name: input.name ?? type?.name ?? "",
	normalizedName:
		type && (input.name === undefined || input.name === type.name)
			? type.normalizedName
			: normalizeAccountTypeName(input.name ?? "").normalizedName,
	order: type ? type.order : nextOrder(types),
	revision: type ? revisionOf(type.revision) : 1,
});
const resolveTypes = async (
	ctx: AccountWriteContext,
	user: Doc<"users">,
	input: TypeCommand,
	proposal: AccountWriteProposal,
	deps: unknown[]
) => {
	const types = await boundedTypes(ctx, user._id);
	deps.push(types);
	if (input.operation === "restore_default_types") {
		resolveRestore(types, proposal);
		return;
	}
	const type =
		input.operation === "update_type"
			? await ownedAccountDependency(
					ctx,
					"account_types",
					input.accountTypeId,
					user._id
				)
			: null;
	deps.push(type);
	const before = type ? typeSnapshot(type) : null;
	if (before && input.operation === "update_type") {
		assertRevision(before.revision, input.expectedRevision);
	}
	if (!type && types.length === MAX_ACCOUNT_TYPES_PER_USER) {
		return rejectAccountWrite("RESOURCE_LIMIT_EXCEEDED");
	}
	const name = input.name ?? type?.name ?? "";
	if (!type || name !== type.name) {
		assertUniqueName(types, name, type?._id);
	}
	const after = applyTypeIntent(input, type, types);
	if (type && after.balanceNature !== type.balanceNature) {
		// Any reference blocks changing nature, including archived accounts (not a sampled count).
		const reference = await ctx.db
			.query("accounts")
			.withIndex("by_accountTypeId", (q) => q.eq("accountTypeId", type._id))
			.first();
		deps.push(reference);
		if (reference) {
			return rejectAccountWrite("INVALID_INPUT");
		}
	}
	proposal.before = before;
	proposal.after = after;
	proposal.changed =
		!before || JSON.stringify(before) !== JSON.stringify(after);
	if (before && proposal.changed) {
		after.revision = incrementRevision(before.revision);
	}
};
type AccountCommand = Exclude<AccountWriteCommand, TypeCommand>;
const resolveCreate = async (
	ctx: AccountWriteContext,
	user: Doc<"users">,
	input: Extract<AccountCommand, { operation: "create_account" }>,
	proposal: AccountWriteProposal,
	deps: unknown[],
	now: number
) => {
	const type = await ownedAccountDependency(
		ctx,
		"account_types",
		input.accountTypeId,
		user._id
	);
	activeType(type);
	const accounts = await ctx.db
		.query("accounts")
		.withIndex("by_userId_createdAt", (q) => q.eq("userId", user._id))
		.take(MAX_ACCOUNTS + 1);
	if (accounts.length >= MAX_ACCOUNTS) {
		return rejectAccountWrite("RESOURCE_LIMIT_EXCEEDED");
	}
	// Capacity is rechecked at commit, not frozen as an entity dependency: distinct
	// prepared account intentions may both succeed while there is room.
	deps.push(type);
	const currency = currencyForWrite(user, input.currency);
	const { amount } = verifyMoney({ amount: input.startingBalance, currency });
	const date = resolveDate(input.date, user.timezone, now);
	proposal.after = {
		accountTypeId: type._id,
		currency,
		currentBalance: amount,
		id: null,
		isArchived: false,
		kind: "account",
		name: input.name,
		revision: 1,
		startingBalance: amount,
	};
	proposal.openingEntry = {
		amount,
		balanceAfter: amount,
		currency,
		date,
		type: "opening_balance",
	};
	proposal.currencySource =
		input.currency === undefined ? "user_default" : "explicit";
	proposal.dateSource =
		input.date === undefined ? "saved_timezone" : "explicit";
	proposal.defaultWillChange = input.makeDefault;
};
const resolveAccount = async (
	ctx: AccountWriteContext,
	user: Doc<"users">,
	input: Exclude<AccountCommand, { operation: "create_account" }>,
	proposal: AccountWriteProposal,
	deps: unknown[]
) => {
	const account = await ownedAccountDependency(
		ctx,
		"accounts",
		input.accountId,
		user._id
	);
	const oldType = await ownedAccountDependency(
		ctx,
		"account_types",
		account.accountTypeId,
		user._id
	);
	readableType(oldType);
	const before = accountSnapshot(account, currencyForWrite(user));
	assertRevision(before.revision, input.expectedRevision);
	const after = { ...before };
	deps.push(withoutSavedUnits(account), oldType);
	if (input.operation === "set_default_account") {
		if (account.isArchived) {
			return rejectAccountWrite("ACCOUNT_ARCHIVED");
		}
		activeType(oldType);
		proposal.defaultWillChange = user.defaultAccountId !== account._id;
		proposal.changed = proposal.defaultWillChange;
	} else {
		after.name = input.name ?? before.name;
		if (
			input.accountTypeId !== undefined &&
			input.accountTypeId !== account.accountTypeId
		) {
			const type = await ownedAccountDependency(
				ctx,
				"account_types",
				input.accountTypeId,
				user._id
			);
			activeType(type);
			deps.push(type);
			after.accountTypeId = type._id;
		}
		proposal.changed = JSON.stringify(before) !== JSON.stringify(after);
	}
	if (proposal.changed) {
		after.revision = incrementRevision(before.revision);
	}
	proposal.before = before;
	proposal.after = after;
	proposal.currencySource = "unchanged";
};
export const resolveAccountWrite = async (
	ctx: AccountWriteContext,
	user: Doc<"users">,
	input: AccountWriteCommand,
	now: number
) => {
	const deps: unknown[] = [];
	const proposal = emptyProposal(input.operation);
	proposal.previousDefaultAccountId = await resolvePreviousDefault(
		ctx,
		user,
		deps
	);
	if (
		input.operation === "create_type" ||
		input.operation === "update_type" ||
		input.operation === "restore_default_types"
	) {
		await resolveTypes(ctx, user, input, proposal, deps);
	} else if (input.operation === "create_account") {
		await resolveCreate(ctx, user, input, proposal, deps, now);
	} else {
		await resolveAccount(ctx, user, input, proposal, deps);
	}
	const parsed = accountWriteProposalSchema.safeParse(proposal);
	if (!parsed.success) {
		return rejectAccountWrite("DATA_INTEGRITY_ERROR");
	}
	return { fingerprint: await accountFingerprint(deps), proposal: parsed.data };
};
