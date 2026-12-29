import { makeFunctionReference } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vitest";
import schema from "../schema";
import { modules } from "../test.setup";
import { accountWriteRefs } from "./accountWrites";
import type { McpScope } from "./config";
import { cycleWriteRefs } from "./cycleWrites";
import { foundationRefs } from "./foundation";
import { highImpactRefs } from "./highImpact";
import { oauthRefs, sha256 } from "./oauth";
import {
	commandPermission,
	defaultPermissions,
	legacyPermissions,
	permissionLabel,
} from "./permissionContracts";
import { requireCommandPermission } from "./permissions";

const update = makeFunctionReference<"mutation">(
	"mcp/connections:updatePermissions"
);
const list = makeFunctionReference<"query">("mcp/connections:list");
const RESOURCE = "https://mcp.test/mcp";
const WEB = "https://spendly.test";
const ISSUER = "https://clerk.test";
const SCOPES = [
	"spendly:read",
	"spendly:write",
	"spendly:high-impact",
] as const;
afterEach(() => vi.unstubAllEnvs());
async function fixture(scopes: McpScope[] = [...SCOPES]) {
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", RESOURCE);
	vi.stubEnv("SPENDLY_WEB_URL", WEB);
	vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", ISSUER);
	vi.stubEnv("SPENDLY_MCP_CYCLE_READS_ENABLED", "true");
	vi.stubEnv("SPENDLY_MCP_CYCLE_WRITES_ENABLED", "true");
	for (const phase of [
		"EXPENSE_READS",
		"EXPENSE_WRITES",
		"CATEGORY_READS",
		"CATEGORY_WRITES",
		"ACCOUNT_READS",
		"ACCOUNT_WRITES",
		"TAG_READS",
		"TAG_WRITES",
		"EXPENSE_EDITS",
		"CYCLE_COPY",
		"HIGH_IMPACT",
	]) {
		vi.stubEnv(`SPENDLY_MCP_${phase}_ENABLED`, "true");
	}
	const t = convexTest(schema, modules);
	const tokenHash = await sha256("p".repeat(43));
	const ids = await t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			clerkId: "owner",
			createdAt: 1,
			email: "fixture@example.test",
		});
		const otherId = await ctx.db.insert("users", {
			clerkId: "other",
			createdAt: 1,
			email: "other@example.test",
		});
		const clientId = await ctx.db.insert("mcp_oauth_clients", {
			clientHash: "hash",
			createdAt: 1,
			name: "ChatGPT",
			redirectUris: ["https://chatgpt.com/callback"],
		});
		const connectionId = await ctx.db.insert("mcp_connections", {
			clientId,
			createdAt: Date.now(),
			expiresAt: Date.now() + 600_000,
			rateCount: 0,
			rateWindowStart: Date.now(),
			resource: RESOURCE,
			scopes,
			userId,
		});
		await ctx.db.insert("mcp_oauth_tokens", {
			connectionId,
			expiresAt: Date.now() + 600_000,
			kind: "access",
			scopes,
			tokenHash,
		});
		return { connectionId, otherId, userId };
	});
	return {
		t,
		...ids,
		credential: { resource: RESOURCE, tokenHash },
		web: t.withIdentity({ azp: WEB, issuer: ISSUER, subject: "owner" }),
	};
}

it("keeps legacy high-impact access review-only instead of auto-upgrading it", () => {
	expect(legacyPermissions(SCOPES).deleteRecords).toBe("review");
	expect(permissionLabel(legacyPermissions(SCOPES))).toBe("Custom access");
	expect(commandPermission("unregistered_new_operation")).toBeNull();
});
it("enforces create and edit separately", () => {
	const connection = {
		permissions: { ...defaultPermissions("full"), editRecords: false },
		scopes: [...SCOPES],
	};
	expect(requireCommandPermission(connection, "create")).toBe("allow");
	expect(() => requireCommandPermission(connection, "rename")).toThrow(
		"WRITE_PERMISSION_REQUIRED"
	);
});
it("persists an owner-approved revision and rejects a stale save", async () => {
	const f = await fixture();
	const permissions = { ...defaultPermissions("full"), editRecords: false };
	await f.web.mutation(update, {
		connectionId: f.connectionId,
		expectedRevision: 1,
		permissions,
	});
	const connections = await f.web.query(list, {});
	expect(connections[0]).toMatchObject({ permissions, permissionsRevision: 2 });
	await expect(
		f.web.mutation(update, {
			connectionId: f.connectionId,
			expectedRevision: 1,
			permissions: defaultPermissions("read"),
		})
	).rejects.toThrow("REVISION_CONFLICT");
});
it("never expands the original OAuth grant or accepts another browser owner", async () => {
	const f = await fixture(["spendly:read"]);
	await expect(
		f.web.mutation(update, {
			connectionId: f.connectionId,
			expectedRevision: 1,
			permissions: defaultPermissions("full"),
		})
	).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
	await expect(
		f.t
			.withIdentity({ azp: WEB, issuer: ISSUER, subject: "other" })
			.mutation(update, {
				connectionId: f.connectionId,
				expectedRevision: 1,
				permissions: defaultPermissions("read"),
			})
	).rejects.toThrow("RESOURCE_NOT_FOUND");
});
it("rechecks saved permissions on a prepared cycle commit, without changing records", async () => {
	const f = await fixture();
	const operationId = "c".repeat(43);
	await f.t.mutation(cycleWriteRefs.prepare, {
		...f.credential,
		command: {
			endDate: "2099-02-01",
			name: "Test",
			operation: "create",
			startDate: "2099-01-01",
		},
		operationId,
	});
	await f.web.mutation(update, {
		connectionId: f.connectionId,
		expectedRevision: 1,
		permissions: defaultPermissions("read"),
	});
	await expect(
		f.t.mutation(cycleWriteRefs.commit, { ...f.credential, operationId })
	).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
	expect(
		await f.t.run(async (ctx) => await ctx.db.query("expense_cycles").collect())
	).toEqual([]);
});

it("keeps terminal receipt replay available after action permissions are restricted", async () => {
	const f = await fixture();
	const operationId = "t".repeat(43);
	await f.t.mutation(foundationRefs.prepareTimezone, {
		...f.credential,
		expectedRevision: 1,
		operationId,
		timezone: "UTC",
	});
	const result = await f.t.mutation(foundationRefs.commit, {
		...f.credential,
		operationId,
	});
	expect(result.state).toBe("committed");
	await f.web.mutation(update, {
		connectionId: f.connectionId,
		expectedRevision: 1,
		permissions: defaultPermissions("read"),
	});
	expect(
		await f.t.mutation(foundationRefs.commit, { ...f.credential, operationId })
	).toEqual(result);
	await expect(
		f.t.mutation(foundationRefs.prepareTimezone, {
			...f.credential,
			expectedRevision: 2,
			operationId: "x".repeat(43),
			timezone: "Asia/Tokyo",
		})
	).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
});
it("checks edit permission again before committing pending preference changes", async () => {
	const f = await fixture();
	const operationId = "t".repeat(43);
	await f.t.mutation(foundationRefs.prepareTimezone, {
		...f.credential,
		expectedRevision: 1,
		operationId,
		timezone: "UTC",
	});
	await f.web.mutation(update, {
		connectionId: f.connectionId,
		expectedRevision: 1,
		permissions: { ...defaultPermissions("full"), editRecords: false },
	});
	await expect(
		f.t.mutation(foundationRefs.commit, { ...f.credential, operationId })
	).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
	const user = await f.t.run(async (ctx) => await ctx.db.get(f.userId));
	expect(user?.timezone).toBeUndefined();
});
it("reports current action permissions while respecting narrowed token scopes", async () => {
	const f = await fixture();
	await f.web.mutation(update, {
		connectionId: f.connectionId,
		expectedRevision: 1,
		permissions: { ...defaultPermissions("full"), editRecords: false },
	});
	expect(
		(await f.t.query(foundationRefs.context, f.credential)).permissions
	).toMatchObject({
		createAndEdit: false,
		createRecords: true,
		deleteRecords: "allow",
		editRecords: false,
	});
	await f.t.run(async (ctx) => {
		const token = await ctx.db.query("mcp_oauth_tokens").first();
		if (!token) {
			throw new Error("Missing fixture token");
		}
		await ctx.db.patch(token._id, { scopes: ["spendly:read"] });
	});
	expect(
		(await f.t.query(foundationRefs.context, f.credential)).permissions
	).toMatchObject({
		...defaultPermissions("read"),
		highImpact: false,
		read: true,
	});
});
it("updates only the selected connection, even for the same app and owner", async () => {
	const f = await fixture();
	const otherId = await f.t.run(async (ctx) => {
		const current = await ctx.db.get(f.connectionId);
		if (!current) {
			throw new Error("Missing fixture connection");
		}
		return await ctx.db.insert("mcp_connections", {
			clientId: current.clientId,
			createdAt: Date.now(),
			expiresAt: Date.now() + 600_000,
			rateCount: 0,
			rateWindowStart: Date.now(),
			resource: RESOURCE,
			scopes: [...SCOPES],
			userId: f.userId,
		});
	});
	await f.web.mutation(update, {
		connectionId: f.connectionId,
		expectedRevision: 1,
		permissions: defaultPermissions("read"),
	});
	const rows = await f.web.query(list, {});
	expect(rows.find((row: { id: string }) => row.id === otherId)).toMatchObject({
		permissions: legacyPermissions(SCOPES),
		permissionsRevision: 1,
	});
	expect(
		rows.find((row: { id: string }) => row.id === f.connectionId)
	).toMatchObject({
		permissions: defaultPermissions("read"),
		permissionsRevision: 2,
	});
});

it("does not let account creation bypass the separate edit permission to change a default", async () => {
	const f = await fixture();
	const typeId = await f.t.run(
		async (ctx) =>
			await ctx.db.insert("account_types", {
				balanceNature: "asset",
				createdAt: Date.now(),
				name: "Cash",
				normalizedName: "cash",
				order: 0,
				userId: f.userId,
			})
	);
	const operationId = "a".repeat(43);
	const input = {
		accountTypeId: typeId,
		currency: "USD",
		date: "2020-01-01",
		makeDefault: true,
		name: "Savings",
		operation: "create_account" as const,
		startingBalance: 0,
	};
	await f.t.mutation(accountWriteRefs.prepare, {
		...f.credential,
		input,
		operationId,
	});
	await f.web.mutation(update, {
		connectionId: f.connectionId,
		expectedRevision: 1,
		permissions: { ...defaultPermissions("full"), editRecords: false },
	});
	await expect(
		f.t.query(accountWriteRefs.preflight, { ...f.credential, input })
	).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
	await expect(
		f.t.mutation(accountWriteRefs.commit, { ...f.credential, operationId })
	).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
	expect(
		await f.t.run(async (ctx) => await ctx.db.query("accounts").collect())
	).toEqual([]);
});

async function tagFixture() {
	const f = await fixture();
	const tagId = await f.t.run(
		async (ctx) =>
			await ctx.db.insert("tags", {
				createdAt: Date.now(),
				name: "Test tag",
				userId: f.userId,
			})
	);
	return {
		...f,
		input: { expectedRevision: 1, operation: "delete_tag" as const, tagId },
		operationId: "h".repeat(43),
		tagId,
	};
}
it("allows in-chat commit only under saved owner policy and replays without duplicate effects", async () => {
	const f = await tagFixture();
	await f.web.mutation(update, {
		connectionId: f.connectionId,
		expectedRevision: 1,
		permissions: defaultPermissions("full"),
	});
	const prepared = await f.t.mutation(highImpactRefs.prepare, {
		...f.credential,
		input: f.input,
		operationId: f.operationId,
	});
	expect(prepared.approvalMode).toBe("allow");
	const committed = await f.t.mutation(highImpactRefs.commit, {
		...f.credential,
		operationId: f.operationId,
	});
	expect(committed.state).toBe("committed");
	expect(await f.t.run(async (ctx) => await ctx.db.get(f.tagId))).toBeNull();
	expect(
		await f.t.mutation(highImpactRefs.commit, {
			...f.credential,
			operationId: f.operationId,
		})
	).toEqual(committed);
});
it("keeps legacy sensitive actions pending without browser approval", async () => {
	const f = await tagFixture();
	const prepared = await f.t.mutation(highImpactRefs.prepare, {
		...f.credential,
		input: f.input,
		operationId: f.operationId,
	});
	expect(prepared.approvalMode).toBe("review");
	const result = await f.t.mutation(highImpactRefs.commit, {
		...f.credential,
		operationId: f.operationId,
	});
	expect(result).toMatchObject({
		errorCode: "APPROVAL_REQUIRED",
		state: "prepared",
	});
	expect(
		await f.t.run(async (ctx) => await ctx.db.get(f.tagId))
	).not.toBeNull();
});
it.each(["review", "blocked"] as const)(
	"does not commit a pending in-chat action after policy changes to %s",
	async (policy) => {
		const f = await tagFixture();
		await f.web.mutation(update, {
			connectionId: f.connectionId,
			expectedRevision: 1,
			permissions: defaultPermissions("full"),
		});
		await f.t.mutation(highImpactRefs.prepare, {
			...f.credential,
			input: f.input,
			operationId: f.operationId,
		});
		await f.web.mutation(update, {
			connectionId: f.connectionId,
			expectedRevision: 2,
			permissions: { ...defaultPermissions("full"), deleteRecords: policy },
		});
		if (policy === "blocked") {
			await expect(
				f.t.mutation(highImpactRefs.commit, {
					...f.credential,
					operationId: f.operationId,
				})
			).rejects.toThrow("HIGH_IMPACT_PERMISSION_REQUIRED");
		} else {
			expect(
				await f.t.mutation(highImpactRefs.commit, {
					...f.credential,
					operationId: f.operationId,
				})
			).toMatchObject({ errorCode: "REVISION_CONFLICT", state: "failed" });
		}
		expect(
			await f.t.run(async (ctx) => await ctx.db.get(f.tagId))
		).not.toBeNull();
	}
);
it("rejects blocked sensitive actions before preparation allocates an operation", async () => {
	const f = await tagFixture();
	await f.web.mutation(update, {
		connectionId: f.connectionId,
		expectedRevision: 1,
		permissions: { ...defaultPermissions("full"), deleteRecords: "blocked" },
	});
	await expect(
		f.t.query(highImpactRefs.preflight, { ...f.credential, input: f.input })
	).rejects.toThrow("HIGH_IMPACT_PERMISSION_REQUIRED");
	await expect(
		f.t.mutation(highImpactRefs.prepare, {
			...f.credential,
			input: f.input,
			operationId: f.operationId,
		})
	).rejects.toThrow("HIGH_IMPACT_PERMISSION_REQUIRED");
	expect(
		await f.t.run(
			async (ctx) => await ctx.db.query("mcp_high_impact_operations").collect()
		)
	).toEqual([]);
});
it("revalidates records even when saved permissions allow in-chat commit", async () => {
	const f = await tagFixture();
	await f.web.mutation(update, {
		connectionId: f.connectionId,
		expectedRevision: 1,
		permissions: defaultPermissions("full"),
	});
	await f.t.mutation(highImpactRefs.prepare, {
		...f.credential,
		input: f.input,
		operationId: f.operationId,
	});
	await f.t.run(
		async (ctx) =>
			await ctx.db.patch(f.tagId, { name: "Changed elsewhere", revision: 2 })
	);
	expect(
		await f.t.mutation(highImpactRefs.commit, {
			...f.credential,
			operationId: f.operationId,
		})
	).toMatchObject({ errorCode: "REVISION_CONFLICT", state: "failed" });
	expect(
		await f.t.run(async (ctx) => await ctx.db.get(f.tagId))
	).not.toBeNull();
});
it.each(["revoked", "expired"] as const)(
	"rejects permission saves for %s connections",
	async (state) => {
		const f = await fixture();
		await f.t.run(
			async (ctx) =>
				await ctx.db.patch(
					f.connectionId,
					state === "revoked"
						? { revokedAt: Date.now() }
						: { expiresAt: Date.now() - 1 }
				)
		);
		await expect(
			f.web.mutation(update, {
				connectionId: f.connectionId,
				expectedRevision: 1,
				permissions: defaultPermissions("full"),
			})
		).rejects.toThrow("AUTHENTICATION_REQUIRED");
	}
);

async function consentRequest(
	f: Awaited<ReturnType<typeof fixture>>,
	scopes: McpScope[] = [...SCOPES]
) {
	const requestHash = await sha256("request");
	await f.t.run(async (ctx) => {
		const connection = await ctx.db.get(f.connectionId);
		if (!connection) {
			throw new Error("Missing fixture");
		}
		await ctx.db.insert("mcp_oauth_requests", {
			challenge: "c".repeat(43),
			clientId: connection.clientId,
			expiresAt: Date.now() + 60_000,
			redirectUri: "https://chatgpt.com/callback",
			requestHash,
			resource: RESOURCE,
			scopes,
			state: "state",
			userId: f.userId,
		});
	});
	return requestHash;
}
it("saves exact custom settings during consent rather than broadening them to a preset", async () => {
	const f = await fixture();
	const requestHash = await consentRequest(f);
	const permissions = {
		...defaultPermissions("full"),
		archiveAccounts: "blocked" as const,
		balances: "review" as const,
		createRecords: false,
	};
	await f.web.mutation(oauthRefs.preflightConsent, {
		allowHighImpact: true,
		allowWrite: true,
		permissions,
		requestHash,
	});
	await f.web.mutation(oauthRefs.completeAuthorization, {
		allowHighImpact: true,
		allowWrite: true,
		codeHash: await sha256("code"),
		deny: false,
		permissions,
		requestHash,
	});
	const rows = await f.t.run(
		async (ctx) => await ctx.db.query("mcp_connections").collect()
	);
	expect(rows.find((row) => row._id !== f.connectionId)).toMatchObject({
		permissions,
		permissionsRevision: 1,
		scopes: [...SCOPES],
	});
});
it("rejects consent controls that exceed the client request", async () => {
	const f = await fixture();
	const requestHash = await consentRequest(f, ["spendly:read"]);
	await expect(
		f.web.mutation(oauthRefs.preflightConsent, {
			allowHighImpact: false,
			allowWrite: true,
			permissions: defaultPermissions("full"),
			requestHash,
		})
	).rejects.toThrow("WRITE_PERMISSION_REQUIRED");
});
it("a read-only initial consent grants only read, even if the client requested more", async () => {
	const f = await fixture();
	const requestHash = await consentRequest(f);
	await f.web.mutation(oauthRefs.completeAuthorization, {
		allowHighImpact: false,
		allowWrite: false,
		codeHash: await sha256("code"),
		deny: false,
		permissions: defaultPermissions("read"),
		requestHash,
	});
	const rows = await f.t.run(
		async (ctx) => await ctx.db.query("mcp_connections").collect()
	);
	expect(rows.find((row) => row._id !== f.connectionId)).toMatchObject({
		permissions: defaultPermissions("read"),
		scopes: ["spendly:read"],
	});
});
