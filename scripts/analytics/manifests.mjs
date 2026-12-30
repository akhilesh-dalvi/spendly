export const OWNER = "spendly:analytics:v1";
const MANIFEST_KEY = /^[a-z][a-z-]+$/;
const property = (key, value) => ({
	key,
	operator: "exact",
	type: "event",
	value,
});
const event = (name, properties = []) => ({
	event: name,
	kind: "EventsNode",
	name,
	properties,
});
/** Every way an expense can be recorded, in the order the charts list them. */
const recordingSources = "'web', 'cli', 'cli_agent', 'mcp'";
const activation = [
	property("is_activation", true),
	property("existing_user", false),
];
const range = { date_from: "-90d", date_to: null };
const insight = (key, name, source, description) => ({
	description,
	key,
	name,
	query: {
		kind: source.kind === "HogQLQuery" ? "DataTableNode" : "InsightVizNode",
		source,
	},
});
const sql = (query) => ({ kind: "HogQLQuery", query });
const funnel = (prefix, dimension) => ({
	dateRange: range,
	filterTestAccounts: false,
	funnelsFilter: {
		funnelOrderType: "ordered",
		funnelVizType: "steps",
		funnelWindowInterval: 7,
		funnelWindowIntervalUnit: "day",
		...(dimension
			? { breakdownAttributionType: "step", breakdownAttributionValue: 1 }
			: {}),
	},
	kind: "FunnelsQuery",
	series: [event("landing_viewed"), event("expense_created", activation)],
	// Match the query schema version persisted by PostHog to avoid perpetual drift.
	version: 2,
	...(dimension
		? {
				breakdownFilter: {
					breakdown: `${prefix}_utm_${dimension}`,
					breakdown_type: "event",
				},
			}
		: {}),
});
const touch = (prefix) =>
	["source", "medium", "campaign"].map((dimension) =>
		insight(
			`${prefix}-${dimension}`,
			`${prefix} touch: ${dimension} — 7-day activation`,
			funnel(prefix, dimension),
			"Breakdown read at backend expense_created step, not browser-local landing properties. Missing attribution is unattributed. Observed opted-in population only."
		)
	);
// HogQL accepts only two toStartOfWeek arguments; keep UTC explicit on the input.
const week = (value) => `toStartOfWeek(toTimeZone(${value}, 'UTC'), 1)`;
const cutoff = `${week("now()")} - INTERVAL 12 WEEK`;
// A table rather than vendor RetentionQuery defaults: explicit UTC Mondays,
// activation denominator, zero-return cells and only completed follow-up weeks.
const retention = `WITH cohorts AS (
 SELECT person_id, min(timestamp) AS activated_at,
 argMin(properties.source, timestamp) AS activation_source
 FROM events WHERE event = 'expense_created' AND properties.is_activation = true
 AND properties.existing_user = false AND timestamp >= ${cutoff}
 GROUP BY person_id
), sizes AS (
 SELECT ${week("activated_at")} AS cohort_week, activation_source, count() AS cohort_size
 FROM cohorts WHERE activation_source IN (${recordingSources}) GROUP BY cohort_week, activation_source
), returns AS (
 SELECT ${week("c.activated_at")} AS cohort_week, c.activation_source,
 dateDiff('week', ${week("c.activated_at")}, ${week("e.timestamp")}) AS week_number,
 count(DISTINCT c.person_id) AS retained
 FROM events e JOIN cohorts c ON e.person_id = c.person_id
 WHERE e.event = 'expense_created' AND e.timestamp > c.activated_at
 AND e.timestamp < ${week("now()")} AND e.properties.source IN (${recordingSources})
 GROUP BY cohort_week, c.activation_source, week_number
)
SELECT s.cohort_week, s.activation_source, s.number AS week_number, s.cohort_size,
 coalesce(r.retained, 0) AS retained, coalesce(r.retained, 0) / s.cohort_size AS retention
FROM (SELECT *, arrayJoin([1,2,3,4,5,6,7,8,9,10,11]) AS number FROM sizes) s
LEFT JOIN returns r ON s.cohort_week = r.cohort_week AND s.activation_source = r.activation_source AND s.number = r.week_number
WHERE addWeeks(s.cohort_week, s.number) < ${week("now()")}
ORDER BY s.cohort_week, s.activation_source, week_number`;
// One row per page: who saw it first, and how many recorded a first expense in 7 days.
const entryPages = `WITH visits AS (
 SELECT person_id, min(timestamp) AS visited_at,
 argMin(properties.entry_page, timestamp) AS entry_page
 FROM events WHERE event = 'landing_viewed' AND timestamp >= ${cutoff}
 GROUP BY person_id
), firsts AS (
 SELECT person_id, min(timestamp) AS activated_at FROM events
 WHERE event = 'expense_created' AND properties.is_activation = true
 AND properties.existing_user = false GROUP BY person_id
)
SELECT v.entry_page AS entry_page, count() AS people,
 countIf(f.activated_at > v.visited_at AND f.activated_at <= v.visited_at + INTERVAL 7 DAY) AS activated
FROM visits v LEFT JOIN firsts f ON v.person_id = f.person_id
WHERE v.entry_page IS NOT NULL
GROUP BY entry_page ORDER BY people DESC, entry_page`;
const timeToFirstExpense = `SELECT properties.time_to_first_expense AS time_to_first_expense,
 count(DISTINCT person_id) AS people
 FROM events WHERE event = 'expense_created' AND properties.is_activation = true
 AND properties.existing_user = false AND properties.time_to_first_expense IS NOT NULL
 AND timestamp >= ${cutoff} GROUP BY time_to_first_expense
 ORDER BY indexOf(['under_10_minutes', 'under_1_hour', 'under_1_day', 'under_1_week', 'over_1_week'], time_to_first_expense)`;
const secondCycle = `WITH cohorts AS (
 SELECT person_id, min(timestamp) AS activated_at FROM events
 WHERE event = 'expense_created' AND properties.is_activation = true
 AND properties.existing_user = false AND timestamp >= ${cutoff} GROUP BY person_id
), repeats AS (
 SELECT DISTINCT person_id FROM events
 WHERE event = 'cycle_created' AND properties.is_repeat = true
)
SELECT ${week("c.activated_at")} AS cohort_week, count() AS people,
 countIf(c.person_id IN (SELECT person_id FROM repeats)) AS started_another_cycle
FROM cohorts c GROUP BY cohort_week ORDER BY cohort_week`;
const weekly = (name, extra = "") =>
	sql(`SELECT ${week("timestamp")} AS week, properties.source AS source,
 count(DISTINCT person_id) AS people, count(DISTINCT uuid) AS events
 FROM events WHERE event = '${name}' AND timestamp >= ${cutoff} AND timestamp < ${week("now()")}
 ${extra} GROUP BY week, source ORDER BY week, source`);
export const dashboards = [
	{
		description:
			"Seven-day ordered landing → genuine activation. Onboarding is optional, never a required funnel step. Backend-authoritative first touch.",
		insights: [
			insight(
				"activation-total",
				"7-day landing → activation",
				funnel(),
				"Anonymous linking must have consent; no pre-consent backfill."
			),
			...touch("first"),
			insight(
				"entry-pages",
				"First page seen → first expense within 7 days",
				sql(entryPages),
				"People by the first public page they saw after agreeing. Fixed page names, never addresses. Recent visitors may still activate."
			),
			insight(
				"time-to-first-expense",
				"Time from sign-up to first expense",
				sql(timeToFirstExpense),
				"Rough ranges measured by the backend from account creation. Only people who had agreed by their first expense."
			),
		],
		key: "acquisition",
		name: "Spendly · Acquisition to activation",
	},
	{
		description:
			"Optional milestones; independent of activation. Free and plan paths, not mandatory setup.",
		insights: [
			insight(
				"onboarding-steps",
				"Optional steps by path (people, not ordered conversion)",
				sql(
					`SELECT properties.path AS path, properties.step AS step, count(DISTINCT person_id) AS people FROM events WHERE event = 'onboarding_step_completed' AND timestamp >= ${cutoff} GROUP BY path, step ORDER BY path, step`
				),
				"cycle/categories/account counts are separate milestones; users may skip account/planning."
			),
			insight(
				"onboarding-completed",
				"Completion by path/account status",
				sql(
					`SELECT properties.path AS path, properties.account_status AS account_status, count(DISTINCT person_id) AS people FROM events WHERE event = 'onboarding_completed' AND timestamp >= ${cutoff} GROUP BY path, account_status`
				),
				"Not activation."
			),
		],
		key: "onboarding",
		name: "Spendly · Optional onboarding",
	},
	{
		description:
			"Monday UTC complete weeks. Genuine activation cohorts; legacy observed users separately labeled.",
		insights: [
			insight(
				"activation-retention",
				"Activation-based weekly expense-recording retention",
				sql(retention),
				"Denominator = expense_created is_activation=true existing_user=false. Week 1+ repeats across web/cli/cli_agent/mcp; segmented by activation source. Incomplete weeks excluded."
			),
			insight(
				"recorders",
				"Weekly active recorders by source",
				weekly(
					"expense_created",
					`AND properties.source IN (${recordingSources})`
				),
				"CLI, agent and MCP adoption is backend successful recording, not browser visits. A person may appear in multiple source segments."
			),
			insight(
				"legacy-recorders",
				"Legacy existing_user: observed weekly recorders (NOT activation)",
				weekly("expense_created", "AND properties.existing_user = true"),
				"No reconstructed activation or pre-consent backfill."
			),
			insight(
				"second-cycle",
				"Started another cycle, by first-expense week",
				sql(secondCycle),
				"Created a cycle while already having one, from any source. Recent weeks look low because cycles take time to end."
			),
		],
		key: "recording",
		name: "Spendly · Recording retention and source",
	},
	{
		description:
			"Latest tagged attribution at backend activation; not first-touch acquisition.",
		insights: touch("latest"),
		key: "latest-touch",
		name: "Spendly · Latest tagged touch",
	},
	{
		description:
			"Web-only, tab-local 30-minute inactive visits; not overall engagement.",
		insights: [
			insight(
				"web-visits",
				"Weekly web visitors",
				weekly("app_visited", "AND properties.source = 'web'"),
				"Secondary engagement only."
			),
			insight(
				"comparison-adoption",
				"Weekly comparison adopters",
				weekly("comparison_viewed", "AND properties.source = 'web'"),
				"Actual route entries; event counts are not unique people."
			),
		],
		key: "web-engagement",
		name: "Spendly · Secondary web engagement",
	},
];
const SAFE_PROPERTIES = new Set([
	"source",
	"is_activation",
	"existing_user",
	"path",
	"step",
	"account_status",
	"entry_page",
	"is_repeat",
	"time_to_first_expense",
	...["first", "latest"].flatMap((prefix) =>
		["source", "medium", "campaign"].map(
			(dimension) => `${prefix}_utm_${dimension}`
		)
	),
]);
const SQL_PROPERTY = /properties\.([a-z_]+)/g;
function validateInsight(item) {
	const { source } = item.query;
	if (source.kind === "HogQLQuery") {
		if (
			item.query.kind !== "DataTableNode" ||
			!(source.query.startsWith("SELECT ") || source.query.startsWith("WITH "))
		) {
			throw new Error("Invalid SQL insight");
		}
		for (const match of source.query.matchAll(SQL_PROPERTY)) {
			if (!SAFE_PROPERTIES.has(match[1])) {
				throw new Error("Unsafe SQL property");
			}
		}
		return;
	}
	if (
		source.kind !== "FunnelsQuery" ||
		item.query.kind !== "InsightVizNode" ||
		source.series.length !== 2 ||
		source.series[0].event !== "landing_viewed" ||
		source.series[1].event !== "expense_created"
	) {
		throw new Error("Invalid activation funnel steps");
	}
	const filter = source.funnelsFilter;
	if (
		filter.funnelOrderType !== "ordered" ||
		filter.funnelWindowInterval !== 7 ||
		filter.funnelWindowIntervalUnit !== "day" ||
		!source.series[1].properties.some(
			(entry) => entry.key === "is_activation" && entry.value === true
		)
	) {
		throw new Error("Invalid activation funnel contract");
	}
	if (
		source.breakdownFilter &&
		(!SAFE_PROPERTIES.has(source.breakdownFilter.breakdown) ||
			filter.breakdownAttributionType !== "step" ||
			filter.breakdownAttributionValue !== 1)
	) {
		throw new Error("Breakdown must use backend activation properties");
	}
}
export function validateManifests(manifests = dashboards) {
	const keys = new Set();
	if (manifests.length !== 5) {
		throw new Error("Expected five dashboards");
	}
	for (const dashboard of manifests) {
		for (const item of dashboard.insights) {
			validateInsight(item);
		}
		for (const item of [dashboard, ...dashboard.insights]) {
			if (keys.has(item.key) || !MANIFEST_KEY.test(item.key)) {
				throw new Error("Invalid or duplicate manifest key");
			}
			keys.add(item.key);
		}
	}
	return {
		dashboards: manifests.length,
		insights: keys.size - manifests.length,
	};
}
export const manualGates = [
	"12-calendar-month vendor event retention: verify the effective project policy, monthly cleanup timing, and backup/deletion exceptions before production",
	"Plan, ingestion billing limits and cost alerts: operator configuration and evidence required",
	"Deployed browser/backend consent, withdrawal, account deletion and payload privacy QA required",
	"EU staging ingestion, retry UUID deduplication and deletion completion not yet externally verified",
	"Production collection remains disabled; manifest/application is not rollout approval",
];
