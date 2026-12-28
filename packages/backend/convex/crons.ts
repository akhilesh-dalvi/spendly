import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval(
	"clean expired CLI capabilities",
	{ hours: 1 },
	internal.cli.v1.maintenance.cleanupExpired,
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
