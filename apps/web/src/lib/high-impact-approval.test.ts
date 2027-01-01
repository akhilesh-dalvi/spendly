import { HIGH_IMPACT_NOTICE } from "@spendly/backend/convex/mcp/highImpactContracts";
import { getFunctionName } from "convex/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApprovalClient } from "../app/mcp/approve/[operationId]/approval-client";
import { ApprovalForm } from "../app/mcp/approve/[operationId]/approval-form";
import ApprovalPage from "../app/mcp/approve/[operationId]/page";
import {
	canDecideHighImpact,
	type HighImpactApprovalView,
	highImpactApprovalError,
	parseApprovalOperationId,
	parseHighImpactApproval,
} from "./high-impact-approval";
import {
	approveHighImpact,
	denyHighImpact,
	getHighImpactApproval,
} from "./mcp-api";

const state = vi.hoisted(() => ({
	approve: vi.fn(),
	authenticated: true,
	capture: false,
	deny: vi.fn(),
	effects: [] as Array<() => (() => void) | undefined>,
	form: null as Parameters<typeof ApprovalForm>[0] | null,
	index: 0,
	ownerId: "owner",
	profileCurrency: "USD",
	query: vi.fn(),
	slots: [] as unknown[],
}));
vi.mock("@/lib/utils", async () => await import("./utils"));
vi.mock(
	"@/components/ui/button",
	async () => await import("../components/ui/button")
);
vi.mock(
	"@/components/ui/label",
	async () => await import("../components/ui/label")
);
vi.mock("@clerk/nextjs", () => ({
	useUser: () => ({
		user: {
			id: state.ownerId,
			primaryEmailAddress: { emailAddress: "owner@example.test" },
		},
	}),
}));
vi.mock("convex/react", () => ({
	useConvex: () => ({ mutation: state.query }),
	useConvexAuth: () => ({
		isAuthenticated: state.authenticated,
		isLoading: false,
	}),
	useMutation: (ref: Parameters<typeof getFunctionName>[0]) =>
		getFunctionName(ref).endsWith(":approve") ? state.approve : state.deny,
	useQuery: () => ({ currency: state.profileCurrency }),
}));
vi.mock("react", async (importOriginal) => {
	const actual = await importOriginal<typeof import("react")>();
	return {
		...actual,
		useEffect: (effect: () => (() => void) | undefined) => {
			state.effects.push(effect);
		},
		useState: (initial: unknown) => {
			const fallback = actual.useState(initial);
			if (!state.capture) {
				return fallback;
			}
			const { index } = state;
			state.index += 1;
			if (!(index in state.slots)) {
				state.slots[index] = initial;
			}
			return [
				state.slots[index],
				(value: unknown) => {
					state.slots[index] = value;
				},
			];
		},
	};
});
vi.mock(
	"../app/mcp/approve/[operationId]/approval-form",
	async (importOriginal) => {
		const actual =
			await importOriginal<
				typeof import("../app/mcp/approve/[operationId]/approval-form")
			>();
		return {
			ApprovalForm: (props: Parameters<typeof actual.ApprovalForm>[0]) => {
				state.form = props;
				return createElement(actual.ApprovalForm, props);
			},
		};
	}
);
const operationId = "o".repeat(43);
const snapshotHash = "a".repeat(64);
function fixture(): HighImpactApprovalView {
	return {
		approvalExpiresAt: null,
		connectionName: "Original <client>",
		operationId,
		preparedExpiresAt: Date.now() + 60_000,
		proposal: {
			archive: null,
			balances: [
				{
					accountId: "source-account",
					after: -10,
					before: 10,
					currency: "USD",
					delta: -20,
					expectedRevision: 1,
					resultingRevision: 2,
				},
				{
					accountId: "destination-account",
					after: 25,
					before: 5,
					currency: "USD",
					delta: 20,
					expectedRevision: 3,
					resultingRevision: 4,
				},
			],
			changed: true,
			counts: {
				affectedCategories: 0,
				affectedExpenses: 0,
				deletedCategories: 0,
				ledgerEvidenceRows: 0,
			},
			date: "2020-01-01",
			defaultAccount: { after: null, before: null, cleared: false },
			effects: [
				"Transfer exactly 20 USD from source-account to destination-account.",
			],
			expense: null,
			note: "<img src=x onerror=alert(1)>",
			notice: HIGH_IMPACT_NOTICE,
			operation: "transfer",
			targets: [
				{
					id: "source-account",
					kind: "account",
					name: "<script>untrusted-name</script>",
					revision: 1,
				},
				{
					id: "destination-account",
					kind: "account",
					name: "Savings",
					revision: 3,
				},
			],
			warnings: [
				{
					code: "NEGATIVE_BALANCE",
					message: "The source account will become negative.",
				},
			],
		},
		snapshotHash,
		state: "prepared",
	};
}

beforeEach(() => {
	state.authenticated = true;
	state.ownerId = "owner";
	state.capture = false;
	state.index = 0;
	state.slots = [];
	state.effects = [];
	state.form = null;
	state.query.mockReset().mockResolvedValue(fixture());
	state.approve.mockReset().mockResolvedValue({ accepted: true });
	state.deny.mockReset().mockResolvedValue({ accepted: true });
});
afterEach(() => vi.restoreAllMocks());

it("uses only manual uncached browser RPC references, not MCP credentials or generated edits", () => {
	expect(
		[getHighImpactApproval, approveHighImpact, denyHighImpact].map(
			getFunctionName
		)
	).toEqual([
		"mcp/highImpactApproval:get",
		"mcp/highImpactApproval:approve",
		"mcp/highImpactApproval:deny",
	]);
});

it("accepts exactly one opaque operation ID, never financial payloads, identity or return URLs", async () => {
	expect(parseApprovalOperationId(operationId)).toBe(operationId);
	for (const value of [
		undefined,
		"",
		[operationId],
		"x".repeat(44),
		`${operationId}?return=https://evil.test`,
		"short",
	]) {
		expect(parseApprovalOperationId(value)).toBeNull();
	}
	for (const query of [
		{ return: "https://evil.test" },
		{ userId: "owner" },
		{ amount: "10" },
		{ snapshotHash },
	]) {
		const html = renderToStaticMarkup(
			// biome-ignore lint/performance/noAwaitInLoops: Check each case against the shared fixture without interleaving its calls.
			await ApprovalPage({
				params: Promise.resolve({ operationId }),
				searchParams: Promise.resolve(query),
			})
		);
		expect(html).toContain(highImpactApprovalError());
		expect(html).not.toContain("evil.test");
	}
	expect(state.query).not.toHaveBeenCalled();
});

it("requires the strict shared view contract, matching operation ID, valid timestamps and an undecided fresh operation", () => {
	const view = fixture();
	expect(parseHighImpactApproval(view, operationId)).toEqual(view);
	for (const invalid of [
		{ ...view, privateToken: "opaque" },
		{ ...view, snapshotHash: "invalid" },
		{ ...view, preparedExpiresAt: 1e30 },
		{ ...view, proposal: { ...view.proposal, arbitrary: true } },
	]) {
		expect(parseHighImpactApproval(invalid, operationId)).toBeNull();
	}
	expect(parseHighImpactApproval(view, "p".repeat(43))).toBeNull();
	expect(canDecideHighImpact(view)).toBe(true);
	for (const invalid of [
		{ ...view, preparedExpiresAt: Date.now() },
		{ ...view, approvalExpiresAt: Date.now() + 1000 },
		...(["expired", "failed", "committed"] as const).map((terminal) => ({
			...view,
			state: terminal,
		})),
	]) {
		expect(canDecideHighImpact(invalid)).toBe(false);
	}
});

it("renders exact effects, original client, balances and warnings without unnecessary account details", () => {
	const html = renderToStaticMarkup(
		createElement(ApprovalForm, {
			onDecision: vi.fn(),
			pending: false,
			view: fixture(),
		})
	);
	for (const text of [
		"Original &lt;client&gt;",
		"20 USD",
		"What will change",
		"Balance changes",
		"Before",
		"Change",
		"After",
		"-$10.00",
		"2020-01-01",
		"Negative balance",
		"No money moves between banks",
		"Cancel",
		"Approve transfer",
	]) {
		expect(html).toContain(text);
	}
	expect(html).toContain("&lt;script&gt;untrusted-name&lt;/script&gt;");
	expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
	expect(html).not.toContain("<script>");
	expect(html).not.toContain("<img");
	expect(html).not.toContain(snapshotHash);
	expect(html).not.toContain("owner@example.test");
	expect(html).not.toContain("unverified app name");
	expect(html).not.toContain("Approval required");
	expect(html).not.toContain("Record details");
	expect(html).not.toContain("Verified ledger evidence rows");
	expect(html).not.toContain('data-variant="destructive"');
	expect(html).not.toContain('role="alert"');
	expect(
		html.match(
			/aria-label="Negative balance: The source account will become negative\."/gu
		)
	).toHaveLength(1);
	expect(html).not.toContain('type="checkbox"');
	expect(html).toContain('type="submit"');
	expect(html.indexOf("What will change")).toBeLessThan(
		html.indexOf("Balance changes")
	);
	expect(html.indexOf("Negative balance")).toBeLessThan(
		html.indexOf("Approve transfer")
	);
});

it("formats the preferred currency and avoids repeating a single account heading", () => {
	const view = fixture();
	view.proposal.balances = [
		{
			accountId: "source-account",
			after: 2450,
			before: 2000,
			currency: "INR",
			delta: 450,
			expectedRevision: 1,
			resultingRevision: 2,
		},
	];
	view.proposal.targets = [
		{ id: "source-account", kind: "account", name: "Cash", revision: 1 },
	];
	view.proposal.warnings = [];
	const html = renderToStaticMarkup(
		createElement(ApprovalForm, { onDecision: vi.fn(), pending: false, view })
	);
	expect(html).toContain("₹2,000.00");
	expect(html).toContain("+₹450.00");
	expect(html).toContain("₹2,450.00");
	expect(html.match(/>Cash</gu)).toHaveLength(1);
});

it("shows the exact dated ledger entries on the deletion approval", () => {
	const view = fixture();
	view.proposal.operation = "delete_expense";
	view.proposal.warnings = [];
	view.proposal.balances = [
		{
			accountId: "source-account",
			after: 130,
			before: 100,
			currency: "USD",
			delta: 30,
			expectedRevision: 1,
			ledgerEntries: [
				{ amount: 40, date: "2026-01-03" },
				{ amount: -10, date: "2026-01-04" },
			],
			resultingRevision: 2,
		},
	];
	const html = renderToStaticMarkup(
		createElement(ApprovalForm, { onDecision: vi.fn(), pending: false, view })
	);
	expect(html).toContain('aria-label="Ledger entries to add"');
	expect(html.toLowerCase()).toContain('datetime="2026-01-03"');
	expect(html.toLowerCase()).toContain('datetime="2026-01-04"');
	expect(html).toContain("+$40.00");
	expect(html).toContain("-$10.00");
});

it("shows the expense amount, category, account and date when reviewing a JPY refund", () => {
	const view = fixture();
	view.proposal.operation = "delete_expense";
	view.proposal.expense = {
		amount: 12.5,
		currency: "JPY",
		date: "2026-01-04",
		expenseId: "lunch",
		note: "Lunch",
	};
	view.proposal.targets = [
		{ id: "food", kind: "category", name: "Food", revision: 1 },
		{ id: "source-account", kind: "account", name: "Cash", revision: 1 },
	];
	const html = renderToStaticMarkup(
		createElement(ApprovalForm, { onDecision: vi.fn(), pending: false, view })
	);
	expect(html).toContain("¥12.5");
	expect(html).toContain(">Food<");
	expect(html).toContain(">Cash<");
	expect(html.toLowerCase()).toContain('datetime="2026-01-04"');
	expect(html).toContain("Approve deletion");
});

it("keeps all affected record names visible without the technical details section", () => {
	const view = fixture();
	view.proposal.targets = Array.from({ length: 6 }, (_, index) => ({
		id: `record-${index}`,
		kind: "category" as const,
		name: `Category ${index + 1}`,
		revision: 1,
	}));
	const html = renderToStaticMarkup(
		createElement(ApprovalForm, {
			onDecision: vi.fn(),
			pending: false,
			view,
		})
	);
	for (const target of view.proposal.targets) {
		expect(html).toContain(target.name);
		expect(html).not.toContain(target.id);
	}
	expect(html).not.toContain("Record details");
});

it.each([
	{
		confirm: "Approve deletion",
		operation: "delete_expense",
		title: "Delete expense",
	},
	{
		confirm: "Approve adjustment",
		operation: "reconcile_account",
		title: "Adjust an account balance",
	},
	{
		archive: { after: true, before: false },
		confirm: "Approve archiving",
		operation: "set_account_archived",
		title: "Archive account",
	},
	{
		archive: { after: false, before: true },
		confirm: "Approve reactivation",
		operation: "set_account_type_archived",
		title: "Reactivate account type",
	},
] satisfies Array<{
	operation: HighImpactApprovalView["proposal"]["operation"];
	archive?: HighImpactApprovalView["proposal"]["archive"];
	title: string;
	confirm: string;
}>)(
	"names the specific approval for $title",
	({ operation, archive, title, confirm }) => {
		const view = fixture();
		const html = renderToStaticMarkup(
			createElement(ApprovalForm, {
				onDecision: vi.fn(),
				pending: false,
				view: {
					...view,
					proposal: { ...view.proposal, archive: archive ?? null, operation },
				},
			})
		);
		expect(html).toContain(`${title}</h1>`);
		expect(html).toContain(`${confirm}</button>`);
	}
);

function renderClient() {
	state.index = 0;
	return renderToStaticMarkup(createElement(ApprovalClient, { operationId }));
}
async function loadClient(view = fixture()) {
	state.capture = true;
	state.query.mockResolvedValue(view);
	renderClient();
	for (const effect of state.effects.splice(0)) {
		effect();
	}
	await vi.waitUntil(() => state.slots[0] !== null);
	return renderClient();
}

it("never reads private effects or submits decisions before authenticated web login", () => {
	state.authenticated = false;
	const html = renderClient();
	for (const effect of state.effects) {
		effect();
	}
	expect(html).toContain("An AI connection token cannot approve");
	expect(state.query).not.toHaveBeenCalled();
	expect(state.approve).not.toHaveBeenCalled();
});

it.each(["approve", "deny"] as const)(
	"sends only the inspected operation and snapshot on explicit %s, preventing duplicate clicks and commits",
	async (decision) => {
		await loadClient();
		expect(state.query).toHaveBeenCalledExactlyOnceWith(getHighImpactApproval, {
			operationId,
		});
		expect(state.approve).not.toHaveBeenCalled();
		expect(state.deny).not.toHaveBeenCalled();
		const { form } = state;
		if (!form) {
			throw new Error("Missing approval form");
		}
		await Promise.all([form.onDecision(decision), form.onDecision(decision)]);
		const selected = decision === "approve" ? state.approve : state.deny;
		expect(selected).toHaveBeenCalledExactlyOnceWith({
			operationId,
			snapshotHash,
		});
		expect(renderClient()).toContain("No operation was applied here");
	}
);

it.each(["expired", "failed", "committed"] as const)(
	"never offers approval for %s operations",
	async (terminal) => {
		const html = await loadClient({ ...fixture(), state: terminal });
		expect(html).toContain(highImpactApprovalError());
		expect(state.form).toBeNull();
		expect(state.approve).not.toHaveBeenCalled();
	}
);

it("does not approve an expired displayed preview or retry with a new hash after failure", async () => {
	const view = fixture();
	await loadClient(view);
	const { form } = state;
	if (!form) {
		throw new Error("Missing approval form");
	}
	vi.spyOn(Date, "now").mockReturnValue(view.preparedExpiresAt);
	await form.onDecision("approve");
	expect(state.approve).not.toHaveBeenCalled();
	expect(renderClient()).toContain(highImpactApprovalError());
});

it.each([false, true])(
	"fails closed on a persisted failure receipt or thrown decision error (throws=%s)",
	async (throws) => {
		await loadClient();
		if (throws) {
			state.approve.mockRejectedValue(
				new Error("private-account balance token")
			);
		} else {
			state.approve.mockResolvedValue({ accepted: false });
		}
		const { form } = state;
		if (!form) {
			throw new Error("Missing approval form");
		}
		await form.onDecision("approve");
		await form.onDecision("approve");
		const html = renderClient();
		expect(html).toContain(highImpactApprovalError());
		expect(html).not.toContain("private-account");
		expect(html).not.toContain("Approval recorded");
		expect(state.approve).toHaveBeenCalledOnce();
		expect(state.query).toHaveBeenCalledOnce();
	}
);

it("removes approval when the live Spendly currency changes", async () => {
	await loadClient({ ...fixture(), preparedCurrency: "USD" });
	expect(state.form).not.toBeNull();
	state.profileCurrency = "JPY";
	state.form = null;
	const html = renderClient();
	expect(html).toContain("Your currency changed");
	expect(html).toContain(
		"Nothing was saved. Ask ChatGPT or Claude to prepare the request again."
	);
	expect(state.form).toBeNull();
	expect(state.approve).not.toHaveBeenCalled();
	state.profileCurrency = "USD";
});

it("shows plain currency-change wording if the change races with approval", async () => {
	await loadClient({ ...fixture(), preparedCurrency: "USD" });
	const { form } = state;
	if (!form) {
		throw new Error("Missing approval form");
	}
	state.approve.mockResolvedValue({ accepted: false, currencyChanged: true });
	await form.onDecision("approve");
	state.form = null;
	expect(renderClient()).toContain("Your currency changed");
	expect(state.form).toBeNull();
});

it("does not display the previous owner's private effects after a browser account change", async () => {
	await loadClient();
	state.ownerId = "other-owner";
	state.form = null;
	const html = renderClient();
	expect(html).not.toContain("source-account");
	expect(html).not.toContain("untrusted-name");
	expect(state.form).toBeNull();
});
