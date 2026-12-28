// biome-ignore-all lint/performance/noAwaitInLoops: Bounded ingestion polling waits for each response before retrying.
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { dashboards } from "./manifests.mjs";

const UUID =
	/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function requireCondition(condition, message) {
	if (!condition) {
		throw new Error(message);
	}
}
function requireEqual(actual, expected, message) {
	requireCondition(isDeepStrictEqual(actual, expected), message);
}
function validateSubject(subject) {
	requireCondition(UUID.test(subject), "Invalid synthetic UUIDv4 subject");
}
export function syntheticSubject(env) {
	const value = env.POSTHOG_SYNTHETIC_SUBJECT?.trim();
	validateSubject(value ?? "");
	return value;
}
export function fixtures(subject, now = new Date(), uuid = randomUUID) {
	validateSubject(subject);
	const monday = new Date(now);
	monday.setUTCHours(0, 0, 0, 0);
	monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7) - 21);
	const first = monday.getTime() + 60 * 60 * 1000;
	const campaign = {
		first_utm_campaign: "bio",
		first_utm_medium: "profile",
		first_utm_source: "github",
		latest_utm_campaign: "launch",
		latest_utm_medium: "social",
		latest_utm_source: "x",
	};
	const make = (event, time, source, properties = {}) => ({
		event,
		properties: {
			$geoip_disable: true,
			$ip: "0.0.0.0",
			distinct_id: subject,
			schema_version: 1,
			source,
			...properties,
		},
		timestamp: new Date(time).toISOString(),
		uuid: uuid(),
	});
	const batch = [
		make("landing_viewed", first - 3_600_000, "web", campaign),
		make("expense_created", first, "web", {
			...campaign,
			existing_user: false,
			has_account: false,
			has_category: false,
			has_tags: false,
			is_activation: true,
		}),
		make("expense_created", first + 7 * 86_400_000, "cli", {
			...campaign,
			existing_user: false,
			is_activation: false,
		}),
		make("expense_created", first + 14 * 86_400_000, "cli_agent", {
			...campaign,
			existing_user: false,
			is_activation: false,
		}),
		make("app_visited", first + 14 * 86_400_000, "web"),
		make("comparison_viewed", first + 14 * 86_400_000 + 1000, "web"),
	];
	return {
		batch: [...batch, batch[1]],
		cohortWeek: monday.toISOString().slice(0, 10),
		unique: batch,
	};
}
async function query(client, sql) {
	const result = await client.request(`${client.base}query/`, "POST", {
		name: "Spendly isolated staging verification",
		query: { kind: "HogQLQuery", query: sql },
		refresh: "force_blocking",
	});
	requireCondition(
		Array.isArray(result?.results) && !result.hasMore && !result.error,
		"Invalid/truncated verification query response"
	);
	return result.results;
}
const where = (subject) => `distinct_id = '${subject}'`;
export async function checkDeleted(client, subject) {
	validateSubject(subject);
	const rows = await query(
		client,
		`SELECT count() FROM events WHERE ${where(subject)}`
	);
	requireEqual(
		rows[0]?.[0],
		0,
		"Synthetic events still present; deletion may be asynchronous"
	);
	return {
		eventDeletionObserved: true,
		personDeletion: "confirm vendor deletion status separately",
	};
}
export async function cleanup(client, subject) {
	validateSubject(subject);
	await client.request(`${client.base}persons/bulk_delete/`, "POST", {
		delete_events: true,
		delete_recordings: true,
		distinct_ids: [subject],
		keep_person: false,
	});
	return { deletionCompleted: false, deletionRequested: true };
}
function inspect(rows, fixture) {
	requireEqual(
		rows.length,
		fixture.unique.length,
		"Ingestion/dedup event count mismatch"
	);
	const expected = new Map(fixture.unique.map((entry) => [entry.uuid, entry]));
	for (const [event, uuid, properties] of rows) {
		const entry = expected.get(uuid);
		requireCondition(
			entry && entry.event === event,
			"Unexpected synthetic event"
		);
		const parsed =
			typeof properties === "string" ? JSON.parse(properties) : properties;
		const allowed = new Set([...Object.keys(entry.properties), "token"]);
		requireCondition(
			parsed && typeof parsed === "object",
			"Missing properties"
		);
		requireCondition(
			Object.keys(parsed).every((key) => allowed.has(key)),
			"Unexpected vendor-added property; privacy review required"
		);
		for (const [key, value] of Object.entries(entry.properties)) {
			// Ingestion consumes the non-routable IP. If retained, it must still
			// match exactly; never allow an inferred or arbitrary IP through.
			if (key === "$ip" && !Object.hasOwn(parsed, key)) {
				continue;
			}
			requireEqual(parsed[key], value, "Synthetic property mismatch");
		}
		expected.delete(uuid);
	}
	requireEqual(expected.size, 0, "Missing synthetic events");
}
function checkWeeks(weeks, fixture) {
	requireEqual(weeks.length, 3, "Expected activation and two recording weeks");
	for (const [index, source] of ["web", "cli", "cli_agent"].entries()) {
		const date = new Date(`${fixture.cohortWeek}T00:00:00Z`);
		date.setUTCDate(date.getUTCDate() + index * 7);
		requireEqual(
			String(weeks[index][0]).slice(0, 10),
			date.toISOString().slice(0, 10),
			"Monday UTC boundary mismatch"
		);
		requireEqual(
			weeks[index].slice(1),
			[source, index === 0, 1],
			"Source/activation/dedup mismatch"
		);
	}
}
export async function verifyIngestion(
	client,
	subject,
	{
		now = new Date(),
		sleep = async () =>
			await new Promise((resolve) => setTimeout(resolve, 5000)),
		attempts = 6,
	} = {}
) {
	validateSubject(subject);
	requireCondition(
		Number.isInteger(attempts) && attempts >= 1 && attempts <= 6,
		"Invalid polling bound"
	);
	const existing = await query(
		client,
		`SELECT count() FROM events WHERE ${where(subject)}`
	);
	requireEqual(
		existing[0]?.[0],
		0,
		"Subject already has events; use a fresh UUID"
	);
	const fixture = fixtures(subject, now);
	await client.capture(fixture.batch);
	let rows;
	for (let attempt = 0; attempt < attempts; attempt += 1) {
		rows = await query(
			client,
			`SELECT event, uuid, properties FROM events WHERE ${where(subject)} LIMIT 20`
		);
		if (rows.length >= fixture.unique.length) {
			break;
		}
		if (attempt + 1 < attempts) {
			await sleep();
		}
	}
	inspect(rows, fixture);
	const weeks = await query(
		client,
		`SELECT toStartOfWeek(toTimeZone(timestamp, 'UTC'), 1) AS week, properties.source, properties.is_activation, count(DISTINCT uuid) FROM events WHERE ${where(subject)} AND event = 'expense_created' GROUP BY week, properties.source, properties.is_activation ORDER BY week`
	);
	checkWeeks(weeks, fixture);
	// Keep direct event tables: wrapping properties in SELECT * loses HogQL's
	// property typing and makes boolean predicates fail against ingested data.
	const retentionQuery = dashboards[2].insights[0].query.source.query
		.replace(
			"WHERE event = 'expense_created'",
			`WHERE ${where(subject)} AND event = 'expense_created'`
		)
		.replace(
			"WHERE e.event = 'expense_created'",
			`WHERE e.${where(subject)} AND e.event = 'expense_created'`
		);
	requireCondition(
		retentionQuery.includes(`WHERE ${where(subject)} AND event =`) &&
			retentionQuery.includes(`WHERE e.${where(subject)} AND e.event =`),
		"Synthetic retention subject scoping failed"
	);
	const retained = await query(client, retentionQuery);
	requireEqual(retained.length, 2, "Expected two completed follow-up weeks");
	for (const [index, row] of retained.entries()) {
		requireEqual(
			String(row[0]).slice(0, 10),
			fixture.cohortWeek,
			"Wrong activation cohort"
		);
		requireEqual(
			row.slice(1),
			["web", index + 1, 1, 1, 1],
			"Activation retention denominator/return mismatch"
		);
	}
	return {
		activationRetention: "observed",
		cleanupRequired: true,
		deployedConsentPrivacy: "manual QA required",
		fixtureProperties: "allowlisted",
		ingestion: "observed",
		mondayUtcRecordingWeeks: "observed",
		uuidDeduplication: "observed",
		vendorRetentionPolicy: "manual action required",
	};
}
