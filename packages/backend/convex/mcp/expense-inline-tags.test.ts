import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
// biome-ignore lint/performance/noNamespaceImport: Inject a fault after the real expense and ledger writes.
import * as expenseOperations from "../domain/expenseOperations";
import { MAX_OWNED_TAGS } from "../domain/tagOperations";
import schema from "../schema";
import { modules } from "../test.setup";
import { type McpScope, READ_SCOPE, WRITE_SCOPE } from "./config";
import { expenseEditReceiptSchema } from "./expenseEditContracts";
// biome-ignore lint/performance/noNamespaceImport: Observe and fault the actual transactional edit.
import * as editEffects from "./expenseEditEffectHelpers";
import { expenseEditRefs } from "./expenseEdits";
import {
	type ExpenseCreateInput,
	expenseWriteReceiptSchema,
} from "./expenseWriteContracts";
import { expenseWriteRefs } from "./expenseWrites";
import { sha256 } from "./oauth";
import { legacyPermissions } from "./permissionContracts";
import { tagFingerprint } from "./tagWriteHelpers";

const resource = "https://some.convex.site/mcp";
const operationId = (index = 0) => index.toString().padStart(43, "a");
const tagFlag = "SPENDLY_MCP_TAG_WRITES_ENABLED";
const date = "2026-03-05";
type Mode = "create" | "edit";
type Fields = Partial<
	Pick<ExpenseCreateInput, "amount" | "newTagNames" | "tagIds">
>;

async function fixture(mode: Mode) {
	for (const flag of [
		"CYCLE_READS",
		"EXPENSE_READS",
		"EXPENSE_WRITES",
		"CATEGORY_READS",
		"ACCOUNT_READS",
		"TAG_READS",
		"TAG_WRITES",
		"EXPENSE_EDITS",
	]) {
		vi.stubEnv(`SPENDLY_MCP_${flag}_ENABLED`, "true");
	}
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", resource);
	vi.stubEnv("SPENDLY_WEB_URL", "https://spendly.test");
	const token = "a".repeat(43);
	const credential = { resource, tokenHash: await sha256(token) };
	const t = convexTest(schema, modules);
	const scopes: McpScope[] = [READ_SCOPE, WRITE_SCOPE];
	const ids = await t.run(async ({ db }) => {
		const now = Date.now();
		const userId = await db.insert("users", {
			clerkId: "inline-owner",
			createdAt: now,
			currency: "USD",
			email: "owner@example.test",
		});
		const otherId = await db.insert("users", {
			clerkId: "inline-other",
			createdAt: now,
			email: "other@example.test",
		});
		const clientId = await db.insert("mcp_oauth_clients", {
			clientHash: "fixture",
			createdAt: now,
			name: "Fixture",
			redirectUris: ["https://client.test/callback"],
		});
		const connectionId = await db.insert("mcp_connections", {
			clientId,
			createdAt: now,
			expiresAt: now + 600_000,
			rateCount: 0,
			rateWindowStart: now,
			resource,
			scopes,
			userId,
		});
		await db.insert("mcp_oauth_tokens", {
			connectionId,
			expiresAt: now + 600_000,
			kind: "access",
			scopes,
			tokenHash: credential.tokenHash,
		});
		const accountTypeId = await db.insert("account_types", {
			balanceNature: "asset",
			createdAt: now,
			name: "Cash",
			normalizedName: "cash",
			order: 0,
			userId,
		});
		const accountId = await db.insert("accounts", {
			accountTypeId,
			createdAt: now,
			currentBalance: 90,
			name: "Cash",
			startingBalance: 100,
			userId,
		});
		const attachedId = await db.insert("tags", {
			createdAt: now,
			name: "Work",
			userId,
		});
		const matchId = await db.insert("tags", {
			createdAt: now,
			name: " Travel ",
			userId,
		});
		const otherTagId = await db.insert("tags", {
			createdAt: now,
			name: "Project",
			userId: otherId,
		});
		const expenseId = await db.insert("expenses", {
			accountId,
			amount: 10,
			createdAt: now,
			currencySnapshot: "USD",
			date,
			tagIds: [attachedId],
			userId,
		});
		await db.insert("account_transactions", {
			accountId,
			amount: -10,
			balanceAfter: 90,
			createdAt: now,
			currencySnapshot: "USD",
			date,
			expenseId,
			source: "web",
			type: "expense",
			userId,
		});
		return {
			accountId,
			attachedId,
			connectionId,
			expenseId,
			matchId,
			otherTagId,
			userId,
		};
	});
	const createInput = { accountId: ids.accountId, amount: 25, date };
	const editInput = { expectedRevision: 1, expenseId: ids.expenseId };
	const preflight = async (fields: Fields) =>
		mode === "create"
			? await t.query(expenseWriteRefs.preflight, {
					...credential,
					input: { ...createInput, ...fields },
				})
			: await t.query(expenseEditRefs.preflight, {
					...credential,
					input: { ...editInput, ...fields },
				});
	const prepare = async (fields: Fields, index = 0) => {
		const args = { ...credential, operationId: operationId(index) };
		return mode === "create"
			? await t.mutation(expenseWriteRefs.prepare, {
					...args,
					input: { ...createInput, ...fields },
				})
			: await t.mutation(expenseEditRefs.prepare, {
					...args,
					input: { ...editInput, ...fields },
				});
	};
	const commit = async (index = 0) => {
		const args = { ...credential, operationId: operationId(index) };
		return mode === "create"
			? await t.mutation(expenseWriteRefs.commit, args)
			: await t.mutation(expenseEditRefs.commit, args);
	};
	const status = async (index = 0) => {
		const args = { ...credential, operationId: operationId(index) };
		return mode === "create"
			? await t.query(expenseWriteRefs.receipt, args)
			: await t.query(expenseEditRefs.receipt, args);
	};
	const entities = async () =>
		await t.run(async ({ db }) => ({
			account: await db.get(ids.accountId),
			expenses: await db.query("expenses").collect(),
			ledger: await db.query("account_transactions").collect(),
			tags: await db.query("tags").collect(),
		}));
	const audit = async () =>
		await t.run(({ db }) => db.query("mcp_audit").collect());
	const addTag = async (name: string) =>
		await t.run(({ db }) =>
			db.insert("tags", {
				createdAt: Date.now(),
				name,
				userId: ids.userId,
			})
		);
	const allowCreate = async (value: boolean) =>
		await t.run(({ db }) =>
			db.patch(ids.connectionId, {
				permissions: { ...legacyPermissions(scopes), createRecords: value },
			})
		);
	const sdk = async () => {
		const client = new Client(
			{ name: "inline-tag-test", version: "1.0.0" },
			{
				supportedProtocolVersions: ["2025-11-25"],
				versionNegotiation: { mode: "legacy" },
			}
		);
		await client.connect(
			new StreamableHTTPClientTransport(new URL(resource), {
				fetch: async (input, init) => {
					const url = new URL(input);
					return await t.fetch(url.pathname + url.search, init);
				},
				requestInit: { headers: { Authorization: `Bearer ${token}` } },
			})
		);
		return client;
	};
	return {
		...ids,
		addTag,
		allowCreate,
		audit,
		commit,
		createInput,
		editInput,
		entities,
		preflight,
		prepare,
		sdk,
		status,
		t,
	};
}

afterEach(() => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
});

describe.each(["create", "edit"] as const)(
	"MCP expense %s with inline tags",
	(mode) => {
		it("prepares without entity effects, commits atomically once and recovers the same saved IDs", async () => {
			const f = await fixture(mode);
			const unrelated = await f.addTag("Miscellaneous");
			const before = await f.entities();
			const fields = {
				amount: 25,
				newTagNames: ["  trAVel  ", " Project ", "work", "Another"],
				tagIds: [f.attachedId],
			};
			const prepared = await f.prepare(fields);
			expect(prepared.state).toBe("prepared");
			const tagRefs =
				"after" in prepared.proposal
					? prepared.proposal.after.tags
					: prepared.proposal.tags;
			expect(tagRefs.map((tag) => tag.id)).toEqual([f.attachedId, f.matchId]);
			expect(prepared.proposal.newTagNames).toEqual(["Project", "Another"]);
			expect(await f.entities()).toEqual(before);
			await f.addTag("Independent");
			await f.t.run(({ db }) =>
				db.patch(unrelated, { name: "Still unrelated" })
			);
			await f.commit(); // Drop the reply and recover only via status.
			const saved = await f.status();
			const newIds = saved.result?.createdTagIds;
			expect(saved.state).toBe("committed");
			expect(newIds).toHaveLength(2);
			const after = await f.entities();
			expect(
				newIds?.map((id) => after.tags.find((tag) => tag._id === id))
			).toEqual(
				["Project", "Another"].map((name) =>
					expect.objectContaining({
						createdAt: saved.committedAt,
						createdSource: "mcp",
						lastModifiedSource: "mcp",
						name,
						revision: 1,
						updatedAt: saved.committedAt,
						userId: f.userId,
					})
				)
			);
			expect(after.tags).toHaveLength(before.tags.length + 3);
			expect(after.expenses).toHaveLength(mode === "create" ? 2 : 1);
			expect(
				after.expenses.find(
					(expense) => expense._id === saved.result?.expenseId
				)
			).toMatchObject({
				amount: 25,
				tagIds: [f.attachedId, f.matchId, ...(newIds ?? [])],
			});
			expect(after.account?.currentBalance).toBe(mode === "create" ? 65 : 75);
			expect(after.ledger).toHaveLength(2);
			expect(after.ledger[0]).toEqual(before.ledger[0]);
			expect(JSON.stringify(saved.result)).not.toContain("Project");
			if (mode === "create") {
				vi.stubEnv(tagFlag, "false");
			} else {
				await f.allowCreate(false);
			}
			expect(await f.commit()).toEqual(saved);
			expect(await f.status()).toEqual(saved);
			expect(await f.entities()).toEqual(after);
			const audit = await f.audit();
			expect(audit.map((entry) => entry.outcome)).toEqual([
				"prepared",
				"committed",
			]);
			expect(JSON.stringify(audit)).not.toContain("Project");
		});

		it("rolls back tags, expense, balance, ledger and audit after a late failure, then retries", async () => {
			const f = await fixture(mode);
			const prepared = await f.prepare({
				amount: 25,
				newTagNames: ["Project"],
			});
			const entities = await f.entities();
			const audit = await f.audit();
			const apply = editEffects.applyExpenseEdit;
			const late =
				mode === "create"
					? vi
							.spyOn(expenseOperations, "recordExpenseCreation")
							.mockRejectedValueOnce(new Error("Synthetic late MCP failure"))
					: vi
							.spyOn(editEffects, "applyExpenseEdit")
							.mockImplementationOnce(async (...args) => {
								await apply(...args);
								throw new Error("Synthetic late MCP failure");
							});
			await expect(f.commit()).rejects.toThrow("Synthetic late MCP failure");
			late.mockRestore();
			expect(await f.entities()).toEqual(entities);
			expect(await f.audit()).toEqual(audit);
			expect(await f.status()).toEqual(prepared);
			const committed = await f.commit();
			expect(committed.state).toBe("committed");
			expect(committed.result?.createdTagIds).toHaveLength(1);
			expect(await f.commit()).toEqual(committed);
		});

		it.each([
			"taken",
			"ambiguous",
			"renamed",
			"deleted",
			"listed tag renamed",
			"listed tag deleted",
		] as const)(
			"rejects stale preparation when a name is %s",
			async (change) => {
				const f = await fixture(mode);
				await f.prepare({
					newTagNames: ["Project", "travel"],
					tagIds: [f.attachedId],
				});
				switch (change) {
					case "taken":
						await f.addTag("pROJECT");
						break;
					case "ambiguous":
						await f.addTag("TRAVEL");
						break;
					case "renamed":
						await f.t.run(({ db }) =>
							db.patch(f.matchId, { name: "Elsewhere" })
						);
						break;
					case "deleted":
						await f.t.run(({ db }) => db.delete(f.matchId));
						break;
					case "listed tag renamed":
						await f.t.run(({ db }) =>
							db.patch(f.attachedId, { name: "Changed" })
						);
						break;
					case "listed tag deleted":
						await f.t.run(({ db }) => db.delete(f.attachedId));
						break;
					default:
						throw new Error("Unknown test case");
				}
				const before = await f.entities();
				const failed = await f.commit();
				expect(failed).toMatchObject({
					errorCode: "REVISION_CONFLICT",
					result: null,
					state: "failed",
				});
				expect(await f.status()).toEqual(failed);
				expect(await f.entities()).toEqual(before);
			}
		);

		it("leaves preparations untouched when tag writes are turned off", async () => {
			const f = await fixture(mode);
			const fields = { newTagNames: ["Project"] };
			vi.stubEnv(tagFlag, "false");
			await expect(f.preflight(fields)).rejects.toThrow("FEATURE_NOT_ENABLED");
			await expect(f.prepare(fields)).rejects.toThrow("FEATURE_NOT_ENABLED");
			expect(await f.audit()).toEqual([]);
			vi.stubEnv(tagFlag, "true");
			const prepared = await f.prepare(fields);
			const before = await f.entities();
			vi.stubEnv(tagFlag, "false");
			await expect(f.commit()).rejects.toThrow("FEATURE_NOT_ENABLED");
			expect(await f.entities()).toEqual(before);
			vi.stubEnv(tagFlag, "true");
			expect(await f.status()).toEqual(prepared);
			const committed = await f.commit();
			expect(committed.result?.createdTagIds).toHaveLength(1);
			expect(await f.commit()).toEqual(committed);
			expect((await f.audit()).map((entry) => entry.outcome)).toEqual([
				"prepared",
				"committed",
			]);
		});

		it("rejects ambiguous or invalid input, foreign IDs and more than 20 resulting tags", async () => {
			const f = await fixture(mode);
			await f.addTag("travel");
			const before = await f.entities();
			await expect(f.prepare({ newTagNames: ["TRAVEL"] })).rejects.toThrow(
				"INVALID_INPUT"
			);
			await expect(
				f.preflight({ newTagNames: ["One", " one "] })
			).rejects.toThrow("INVALID_INPUT");
			await expect(f.prepare({ newTagNames: ["\u0007One"] })).rejects.toThrow(
				"INVALID_INPUT"
			);
			await expect(
				f.prepare({ newTagNames: ["a".repeat(101)] })
			).rejects.toThrow("INVALID_INPUT");
			await expect(f.prepare({ newTagNames: [" "] })).rejects.toThrow(
				"INVALID_INPUT"
			);
			await expect(
				f.prepare({ newTagNames: ["Project"], tagIds: [f.otherTagId] })
			).rejects.toThrow("RESOURCE_NOT_FOUND");
			const names = Array.from({ length: 21 }, (_, i) => `Draft ${i}`);
			await expect(
				f.prepare({ newTagNames: names, tagIds: [] })
			).rejects.toThrow("INVALID_INPUT");
			await expect(f.prepare({ tagIds: names })).rejects.toThrow(
				"INVALID_INPUT"
			);
			await expect(
				f.prepare({ newTagNames: names.slice(0, 20), tagIds: [f.attachedId] })
			).rejects.toThrow("RESOURCE_LIMIT_EXCEEDED");
			expect(await f.entities()).toEqual(before);
			expect(await f.audit()).toEqual([]);
		});

		it("budgets the worst-case newly created IDs before admitting a prepared write", async () => {
			const f = await fixture(mode);
			const names = Array.from(
				{ length: 20 },
				(_, index) => `${index}${"🌿".repeat(97)}`
			);
			const before = await f.entities();
			const fields = { amount: 25, newTagNames: names, tagIds: [] };
			await expect(f.preflight(fields)).rejects.toThrow(
				"RESOURCE_LIMIT_EXCEEDED"
			);
			await expect(f.prepare(fields)).rejects.toThrow(
				"RESOURCE_LIMIT_EXCEEDED"
			);
			expect(await f.entities()).toEqual(before);
			expect(await f.audit()).toEqual([]);
			expect(
				(await f.prepare({ ...fields, newTagNames: names.slice(0, 12) })).state
			).toBe("prepared");
		});

		it("rejects an over-limit owner range instead of guessing a tag match", async () => {
			const f = await fixture(mode);
			await f.t.run(async ({ db }) => {
				await Promise.all(
					Array.from({ length: MAX_OWNED_TAGS - 1 }, (_, i) =>
						db.insert("tags", {
							createdAt: Date.now(),
							name: `Owned ${i}`,
							userId: f.userId,
						})
					)
				);
			});
			await expect(f.prepare({ newTagNames: ["Work"] })).rejects.toThrow(
				"RESOURCE_LIMIT_EXCEEDED"
			);
			expect(await f.audit()).toEqual([]);
		});

		it("keeps the old proposal and result shapes when an empty list is supplied", async () => {
			const f = await fixture(mode);
			const old = await f.prepare({});
			const empty = await f.prepare({ newTagNames: [] }, 1);
			expect(empty.proposal).toEqual(old.proposal);
			expect(empty.proposal).not.toHaveProperty("newTagNames");
			const committed = await f.commit(1);
			expect(committed.state).toBe("committed");
			expect(committed.result).not.toHaveProperty("createdTagIds");
			expect(await f.commit(1)).toEqual(committed);
		});

		it("commits and replays the same stored preparation as 3b00fd66", async () => {
			vi.useFakeTimers({ toFake: ["Date"] });
			vi.setSystemTime(new Date("2026-03-05T12:00:00Z"));
			try {
				const f = await fixture(mode);
				await f.prepare({ amount: 25, tagIds: [f.attachedId, f.matchId] });
				const record = await f.t.run(async ({ db }) =>
					mode === "create"
						? await db.query("mcp_expense_operations").unique()
						: await db.query("mcp_expense_edit_operations").unique()
				);
				if (!record) {
					throw new Error("Missing stored compatibility fixture");
				}
				// Captured with this fixture on 3b00fd66. Hash the full create fingerprint
				// for brevity; edit also protects the prepared input and proposal stamp.
				expect(await tagFingerprint(record.fingerprint)).toBe(
					mode === "create"
						? "b555d731b646888fd27df51d9278175a56dae0997222be8d43a882efbfe4dd9c"
						: "675f856c0c386c454adb3b13d470d681bc1bced6cc66d8c5d5591385827e4b36"
				);
				if ("preparedFingerprint" in record) {
					expect(record.preparedFingerprint).toBe(
						"dd8b5322d9b290f50fd3de31b454bc027b0680cedcbbaae0558ef9c9888934bb"
					);
				}
				expect(record.input).not.toHaveProperty("newTagNames");
				expect(record.proposal).not.toHaveProperty("newTagNames");
				const committed = await f.commit();
				expect(committed.state).toBe("committed");
				expect(committed.result).not.toHaveProperty("createdTagIds");
				expect(await f.status()).toEqual(committed);
				expect(await f.commit()).toEqual(committed);
			} finally {
				vi.useRealTimers();
			}
		});

		it("supports inline tags through the MCP SDK transport", async () => {
			const f = await fixture(mode);
			const client = await f.sdk();
			try {
				const preparedTool = await client.callTool({
					arguments: {
						...(mode === "create" ? f.createInput : f.editInput),
						newTagNames: [" Travel ", "Project"],
					},
					name: `spendly_prepare_expense_${mode}`,
				});
				const receipt =
					mode === "create"
						? expenseWriteReceiptSchema
						: expenseEditReceiptSchema;
				const prepared = receipt.parse(preparedTool.structuredContent);
				expect(prepared.proposal.newTagNames).toEqual(["Project"]);
				const commit = await client.callTool({
					arguments: { operations: [{ operationId: prepared.operationId }] },
					name:
						mode === "create"
							? "spendly_commit_expense_operations"
							: "spendly_commit_expense_edits",
				});
				expect(commit.structuredContent).toMatchObject({
					results: [{ state: "committed" }],
				});
				const status = await client.callTool({
					arguments: { operationId: prepared.operationId },
					name:
						mode === "create"
							? "spendly_expense_operation_status"
							: "spendly_expense_edit_status",
				});
				expect(
					receipt.parse(status.structuredContent).result?.createdTagIds
				).toHaveLength(1);
			} finally {
				await client.close();
			}
		});
	}
);

it.each([
	{ existing: true, name: "Work" },
	{ existing: false, name: "Project" },
])(
	"requires create permission on edit with '$name' before prepare and commit",
	async ({ existing, name }) => {
		const f = await fixture("edit");
		const fields = { newTagNames: [name] };
		await f.allowCreate(false);
		await expect(f.preflight(fields)).rejects.toThrow(
			"WRITE_PERMISSION_REQUIRED"
		);
		await expect(f.prepare(fields)).rejects.toThrow(
			"WRITE_PERMISSION_REQUIRED"
		);
		expect(await f.audit()).toEqual([]);
		await f.allowCreate(true);
		const prepared = await f.prepare(fields);
		const before = await f.entities();
		await f.allowCreate(false);
		await expect(f.commit()).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
		expect(await f.status()).toEqual(prepared);
		expect(await f.entities()).toEqual(before);
		await f.allowCreate(true);
		const completed = await f.commit();
		await f.allowCreate(false);
		if (existing) {
			expect(completed.result).toMatchObject({ changed: false, revision: 1 });
			expect(completed.result).not.toHaveProperty("createdTagIds");
		} else {
			expect(completed.result).toMatchObject({ changed: true, revision: 2 });
			expect(completed.result?.createdTagIds).toHaveLength(1);
		}
		expect(await f.commit()).toEqual(completed);
	}
);

it.each([
	{ keep: "attached", label: "add", tagIds: undefined },
	{ keep: "matching", label: "replace", tagIds: "matching" },
	{ keep: undefined, label: "clear", tagIds: "empty" },
] as const)(
	"can $label existing selections on an edit with new names",
	async ({ tagIds, keep }) => {
		const f = await fixture("edit");
		const selections = { empty: [], matching: [f.matchId] };
		const selectedIds = tagIds === undefined ? undefined : selections[tagIds];
		const prepared = expenseEditReceiptSchema.parse(
			await f.prepare({
				newTagNames: ["Project"],
				...(selectedIds ? { tagIds: selectedIds } : {}),
			})
		);
		expect(prepared.proposal.changedFields).toEqual(["tagIds"]);
		expect(prepared.proposal.financial).toBe(false);
		const committed = await f.commit();
		const { ledger, expenses } = await f.entities();
		const resulting = { attached: f.attachedId, matching: f.matchId };
		const keptId = keep === undefined ? undefined : resulting[keep];
		expect(expenses[0]?.tagIds).toEqual([
			...(keptId ? [keptId] : []),
			...(committed.result?.createdTagIds ?? []),
		]);
		expect(ledger).toHaveLength(1);
	}
);
