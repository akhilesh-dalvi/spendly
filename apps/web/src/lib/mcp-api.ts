import type { ConnectionPermissions } from "@spendly/backend/convex/mcp/permissionContracts";
import { makeFunctionReference } from "convex/server";
import type { HighImpactApprovalView } from "./high-impact-approval";
import type {
	ApprovalArgs,
	AuthorizationDisplay,
	McpConnection,
} from "./mcp-linking";

// Inspection accepts public initial JSON (or an existing opaque draft). The
// returned display.request is the server nonce required for either decision.
export const getAuthorizationRequest = makeFunctionReference<
	"action",
	{ request: string },
	AuthorizationDisplay
>("mcp/oauth:getAuthorizationRequest");
export const approveAuthorization = makeFunctionReference<
	"action",
	Pick<ApprovalArgs, keyof ApprovalArgs>,
	{ redirectUrl: string }
>("mcp/oauth:approveAuthorization");
export const denyAuthorization = makeFunctionReference<
	"action",
	{ request: string },
	{ redirectUrl: string }
>("mcp/oauth:denyAuthorization");
export const listConnections = makeFunctionReference<
	"query",
	Record<string, never>,
	McpConnection[]
>("mcp/connections:list");
export const updateConnectionPermissions = makeFunctionReference<
	"mutation",
	{
		connectionId: string;
		expectedRevision: number;
		permissions: ConnectionPermissions;
	},
	{ permissionsRevision: number }
>("mcp/connections:updatePermissions");
export const revokeConnection = makeFunctionReference<
	"mutation",
	{ connectionId: string },
	null
>("mcp/connections:revoke");

export const getHighImpactApproval = makeFunctionReference<
	"mutation",
	{ operationId: string },
	HighImpactApprovalView
>("mcp/highImpactApproval:get");
export const approveHighImpact = makeFunctionReference<
	"mutation",
	{ operationId: string; snapshotHash: string },
	{ accepted: boolean; currencyChanged?: boolean }
>("mcp/highImpactApproval:approve");
export const denyHighImpact = makeFunctionReference<
	"mutation",
	{ operationId: string; snapshotHash: string },
	{ accepted: boolean }
>("mcp/highImpactApproval:deny");
