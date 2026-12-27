import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";
import { cleanupExpiredRef } from "./mcp/maintenance";

const crons = cronJobs();

crons.interval(
	"clean expired CLI capabilities",
	{ hours: 1 },
	internal.cli.v1.maintenance.cleanupExpired,
	{}
);

crons.interval(
	"clean expired MCP capabilities and receipts",
	{ minutes: 1 },
	cleanupExpiredRef,
	{}
);

export default crons;
