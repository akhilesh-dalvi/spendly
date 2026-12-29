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

crons.interval(
	"prune expired analytics consent history",
	{ hours: 1 },
	internal.consent.pruneHistory,
	{}
);

crons.interval(
	"deliver and prune analytics jobs",
	{ minutes: 1 },
	internal.analytics.maintenance,
	{}
);

crons.interval(
	"recover analytics and account erasure requests",
	{ minutes: 1 },
	internal.analyticsDeletion.sweep,
	{}
);

export default crons;
