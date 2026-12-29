import { makeFunctionReference } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import schema from "../schema";
import { modules } from "../test.setup";
import {
	HIGH_IMPACT_NOTICE,
	type HighImpactApprovalView,
} from "./highImpactContracts";

const helpers = vi.hoisted(() => ({ decision: vi.fn(), view: vi.fn() }));
vi.mock("./highImpact", () => ({
	highImpactApprovalDecision: helpers.decision,
	highImpactApprovalView: helpers.view,
}));
const get = makeFunctionReference<
	"mutation",
	{ operationId: string },
	HighImpactApprovalView
>("mcp/highImpactApproval:get");
const approve = makeFunctionReference<
	"mutation",
	{ operationId: string; snapshotHash: string },
	{ accepted: boolean }
>("mcp/highImpactApproval:approve");
const deny = makeFunctionReference<
	"mutation",
	{ operationId: string; snapshotHash: string },
	{ accepted: boolean }
>("mcp/highImpactApproval:deny");
const operationId = "o".repeat(43);
const snapshotHash = "a".repeat(64);
const issuer = "https://clerk.test";
const azp = "https://web.test";
const view: HighImpactApprovalView = {
	approvalExpiresAt: null,
	connectionName: "Original client",
	operationId,
	preparedExpiresAt: 2_000_000_000_000,
	proposal: {
		archive: null,
		balances: [],
		changed: true,
		counts: {
			affectedCategories: 0,
			affectedExpenses: 2,
			deletedCategories: 0,
			ledgerEvidenceRows: 0,
		},
		date: null,
		defaultAccount: { after: null, before: null, cleared: false },
		effects: ["Delete tag; detach from two expenses."],
		expense: null,
		note: null,
		notice: HIGH_IMPACT_NOTICE,
		operation: "delete_tag",
		targets: [{ id: "tag-id", kind: "tag", name: "Tag", revision: 1 }],
		warnings: [],
	},
	snapshotHash,
	state: "prepared",
};

beforeEach(() => {
	vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", issuer);
	vi.stubEnv("SPENDLY_WEB_URL", azp);
	vi.stubEnv("SPENDLY_MCP_RESOURCE_URL", "https://backend.test/mcp");
	helpers.view.mockReset().mockResolvedValue(view);
	helpers.decision.mockReset().mockResolvedValue({
		approvalExpiresAt: Date.now() + 60_000,
		errorCode: null,
		state: "prepared",
	});
});
afterEach(() => vi.unstubAllEnvs());

async function fixture() {
	const t = convexTest(schema, modules);
	const userId = await t.run(
		async (ctx) =>
			await ctx.db.insert("users", {
				clerkId: "owner",
				createdAt: Date.now(),
				email: "owner@example.test",
			})
	);
	return { t, userId, web: t.withIdentity({ azp, issuer, subject: "owner" }) };
}

it("requires the verified issuer, signed web azp and existing user before calling either helper", async () => {
	const { t } = await fixture();
	const callers = [
		t,
		t.withIdentity({ issuer, subject: "owner" }),
		t.withIdentity({ azp: "cli-client", issuer, subject: "owner" }),
		t.withIdentity({ azp, issuer: "https://evil.test", subject: "owner" }),
		t.withIdentity({ azp, issuer, subject: "no-existing-user" }),
	];
	for (const caller of callers) {
		// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
		await expect(caller.mutation(get, { operationId })).rejects.toThrow();
		for (const ref of [approve, deny]) {
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await expect(
				caller.mutation(ref, { operationId, snapshotHash })
			).rejects.toThrow();
		}
	}
	expect(helpers.view).not.toHaveBeenCalled();
	expect(helpers.decision).not.toHaveBeenCalled();
});

it("derives the owner only from browser identity, binds both decisions to the viewed hash, and never commits effects", async () => {
	const { web, userId } = await fixture();
	expect(await web.mutation(get, { operationId })).toEqual(view);
	expect(helpers.view).toHaveBeenCalledWith(
		expect.anything(),
		userId,
		operationId
	);
	expect(helpers.decision).not.toHaveBeenCalled();
	expect(await web.mutation(approve, { operationId, snapshotHash })).toEqual({
		accepted: true,
	});
	expect(helpers.decision).toHaveBeenLastCalledWith(
		expect.anything(),
		userId,
		operationId,
		snapshotHash,
		"approve"
	);
	helpers.decision.mockResolvedValue({
		approvalExpiresAt: null,
		errorCode: "APPROVAL_DENIED",
		state: "failed",
	});
	expect(await web.mutation(deny, { operationId, snapshotHash })).toEqual({
		accepted: true,
	});
	expect(helpers.decision).toHaveBeenLastCalledWith(
		expect.anything(),
		userId,
		operationId,
		snapshotHash,
		"deny"
	);
});

it("does not mistake persisted failure receipts for successful approval or denial", async () => {
	const { web } = await fixture();
	for (const errorCode of [
		"APPROVAL_EXPIRED",
		"REVISION_CONFLICT",
		"HIGH_IMPACT_PERMISSION_REQUIRED",
		"APPROVAL_DENIED",
	]) {
		helpers.decision.mockResolvedValue({
			approvalExpiresAt: null,
			errorCode,
			state: "failed",
		});
		// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
		expect(await web.mutation(approve, { operationId, snapshotHash })).toEqual({
			accepted: false,
		});
		if (errorCode !== "APPROVAL_DENIED") {
			expect(await web.mutation(deny, { operationId, snapshotHash })).toEqual({
				accepted: false,
			});
		}
	}
	helpers.decision.mockResolvedValue({
		approvalExpiresAt: Date.now() + 60_000,
		state: "committed",
	});
	expect(await web.mutation(approve, { operationId, snapshotHash })).toEqual({
		accepted: false,
	});
});

it("rejects malformed operation IDs, hashes, caller identity and opaque bearer fields", async () => {
	const { web } = await fixture();
	await expect(web.mutation(get, { operationId: "short" })).rejects.toThrow();
	await expect(
		web.mutation(approve, { operationId, snapshotHash: "short" })
	).rejects.toThrow();
	for (const extra of [
		{ userId: "caller-user" },
		{ tokenHash: "b".repeat(64) },
		{ confirmed: true },
		{ accessToken: "opaque-mcp-bearer" },
	]) {
		// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
		await expect(
			web.mutation(approve, { operationId, snapshotHash, ...extra })
		).rejects.toThrow();
	}
	expect(helpers.view).not.toHaveBeenCalled();
	expect(helpers.decision).not.toHaveBeenCalled();
});

it("enforces the strict shared view schema before returning financial information", async () => {
	const { web } = await fixture();
	helpers.view.mockResolvedValue({ ...view, bearer: "never-return-this" });
	await expect(web.mutation(get, { operationId })).rejects.toThrow();
});
