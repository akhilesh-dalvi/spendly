import {
	type ConnectionPermissions,
	defaultPermissions,
	legacyPermissions,
	permissionLabel,
} from "@spendly/backend/convex/mcp/permissionContracts";
import { ConvexError } from "convex/values";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConnectionRows } from "../app/mcp/connections/connections-client";
import {
	initialPermissions,
	PermissionFields,
} from "../app/mcp/permission-fields";
import {
	type AuthorizationDisplay,
	HIGH_IMPACT_SCOPE,
	parseConnections,
	permissionApprovalArgs,
	READ_SCOPE,
	WRITE_SCOPE,
} from "./mcp-linking";
import { permissionSaveError, samePermissions } from "./mcp-permissions";

beforeEach(() => vi.stubGlobal("React", { createElement }));
afterEach(() => vi.unstubAllGlobals());
const scopes = [READ_SCOPE, WRITE_SCOPE, HIGH_IMPACT_SCOPE];
it.each([
	{ label: "Read only", settings: defaultPermissions("read") },
	{ label: "Full access", settings: defaultPermissions("full") },
	{
		label: "Custom access",
		settings: { ...defaultPermissions("full"), createRecords: false },
	},
	{
		label: "Custom access",
		settings: { ...defaultPermissions("full"), editRecords: false },
	},
	{
		label: "Custom access",
		settings: { ...defaultPermissions("full"), deleteRecords: "blocked" },
	},
	{
		label: "Custom access",
		settings: { ...defaultPermissions("full"), balances: "review" },
	},
] satisfies Array<{
	settings: ConnectionPermissions;
	label: string;
}>)("labels $label without overstating permissions", ({ settings, label }) => {
	expect(permissionLabel(settings)).toBe(label);
});
it("uses saved permissions, not broad OAuth scopes, in connection badges", () => {
	const html = renderToStaticMarkup(
		createElement(ConnectionRows, {
			connections: [
				{
					clientName: "ChatGPT",
					createdAt: 1,
					expiresAt: Date.now() + 60_000,
					id: "connection",
					permissions: {
						...defaultPermissions("full"),
						deleteRecords: "blocked",
					},
					permissionsRevision: 2,
					scopes,
				},
			],
			disabled: false,
			onRevoke: vi.fn(),
		})
	);
	expect(html).toContain("Custom access");
	expect(html).not.toContain("Full access");
});
it.each(["read", "full"] as const)(
	"shares live permission controls for %s",
	(access) => {
		const html = renderToStaticMarkup(
			createElement(PermissionFields, {
				onChange: vi.fn(),
				permissions: defaultPermissions(access),
				scopes,
			})
		);
		if (access === "read") {
			expect(html).toContain(
				"This app can view records but can’t change them."
			);
			expect(html).not.toContain('role="switch"');
		} else {
			expect(html).toContain("Create records");
			expect(html).toContain("Edit records");
			expect(html.match(/role="switch"/gu)).toHaveLength(2);
			expect(html).toContain("Delete records");
		}
	}
);
it("defaults a new complete consent to in-chat access without upgrading existing grants", () => {
	expect(initialPermissions(scopes)).toEqual(defaultPermissions("full"));
	expect(initialPermissions([READ_SCOPE])).toEqual(defaultPermissions("read"));
	expect(initialPermissions([READ_SCOPE, WRITE_SCOPE]).deleteRecords).toBe(
		"blocked"
	);
	expect(legacyPermissions(scopes).deleteRecords).toBe("review");
});
const display: AuthorizationDisplay = {
	clientName: "Client",
	expiresAt: Date.now() + 60_000,
	redirectUri: "https://client.test/callback",
	request: "r".repeat(43),
	requestedScopes: [READ_SCOPE, WRITE_SCOPE, HIGH_IMPACT_SCOPE],
	resource: "https://mcp.test/mcp",
};
it("sends the precise consent controls and the minimum required scopes", () => {
	const permissions = {
		...defaultPermissions("full"),
		balances: "review" as const,
		createRecords: false,
	};
	expect(permissionApprovalArgs(display, permissions)).toEqual({
		allowHighImpact: true,
		allowWrite: true,
		permissions,
		request: display.request,
	});
	expect(permissionApprovalArgs(display, defaultPermissions("read"))).toEqual({
		allowHighImpact: false,
		allowWrite: false,
		permissions: defaultPermissions("read"),
		request: display.request,
	});
	expect(
		permissionApprovalArgs(
			{ ...display, requestedScopes: [READ_SCOPE] },
			permissions
		)
	).toBeNull();
});
it("validates saved settings against granted scopes and rejects invalid revision data", () => {
	const row = {
		clientName: "Client",
		createdAt: 1,
		expiresAt: Date.now() + 60_000,
		id: "connection",
		scopes: [READ_SCOPE],
	};
	expect(
		parseConnections([{ ...row, permissions: defaultPermissions("full") }])
	).toBeNull();
	expect(parseConnections([{ ...row, permissionsRevision: 0 }])).toBeNull();
	expect(parseConnections([row])).not.toBeNull();
});
it("detects changes by values, not object key order", () => {
	const original = defaultPermissions("full");
	expect(
		samePermissions(original, {
			archiveAccounts: "allow",
			balances: "allow",
			createRecords: true,
			deleteRecords: "allow",
			editRecords: true,
		})
	).toBe(true);
	expect(samePermissions(original, { ...original, editRecords: false })).toBe(
		false
	);
});
it("shows actionable errors without leaking exceptions or asserting success", () => {
	expect(
		permissionSaveError(new ConvexError({ code: "REVISION_CONFLICT" }))
	).toContain("changed elsewhere");
	expect(permissionSaveError(new Error("private token"))).not.toContain(
		"private token"
	);
	expect(permissionSaveError(new Error("failure"))).toContain(
		"couldn’t confirm"
	);
});
