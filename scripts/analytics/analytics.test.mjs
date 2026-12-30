// biome-ignore-all lint/performance/noAwaitInLoops: Mock vendor scenarios and pagination must complete in order.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { run } from "./cli.mjs";
import { configuration, createClient, stagingGuard } from "./client.mjs";
import { dashboards, OWNER, validateManifests } from "./manifests.mjs";
import { applyManifests } from "./setup.mjs";
import { checkDeleted, cleanup, fixtures, verifyIngestion } from "./verify.mjs";

const patterns = {
	activation: /properties\.is_activation = true/,
	bound: /bound exceeded/,
	denominator: /coalesce\(r.retained, 0\) \/ s.cohort_size/,
	duplicate: /Duplicate owned key/,
	failed: /PostHog request failed/,
	legacy: /existing_user = true/,
	monday: /toStartOfWeek\(toTimeZone\([^)]*, 'UTC'\), 1\)/,
	nonLegacy: /properties\.existing_user = false/,
	private: /amount|balance|email|name|url|note|merchant|\$set/i,
	sources: /'web', 'cli', 'cli_agent', 'mcp'/,
};
const subject = "6f5e7777-0000-4000-8000-000000000001";
const env = {
	POSTHOG_OPERATIONS_ENV: "staging",
	POSTHOG_PERSONAL_API_KEY: " phx_safe_mock_token_123456 ",
	POSTHOG_PROJECT_ID: "42",
	POSTHOG_PROJECT_TOKEN: "phc_safe_mock_token_123456",
	POSTHOG_STAGING_ACK: "isolated-synthetic-only",
	POSTHOG_STAGING_PROJECT_ID: "42",
	POSTHOG_SYNTHETIC_SUBJECT: subject,
};
const json = (value, status = 200) =>
	new Response(JSON.stringify(value), { status });
test("five manifests encode backend breakdowns, ordered activation, UTC retention and legacy separation", () => {
	assert.deepEqual(validateManifests(), { dashboards: 5, insights: 17 });
	for (const dashboard of [dashboards[0], dashboards[3]]) {
		for (const item of dashboard.insights) {
			const { source } = item.query;
			if (source.kind === "HogQLQuery") {
				continue;
			}
			assert.deepEqual(
				source.series.map((entry) => entry.event),
				["landing_viewed", "expense_created"]
			);
			assert.equal(source.funnelsFilter.funnelOrderType, "ordered");
			assert.equal(source.version, 2);
			assert.equal(source.funnelsFilter.funnelWindowInterval, 7);
			assert.ok(
				source.series[1].properties.some(
					(entry) => entry.key === "is_activation" && entry.value === true
				)
			);
			if (source.breakdownFilter) {
				assert.equal(source.funnelsFilter.breakdownAttributionValue, 1);
			}
		}
	}
	const retention = dashboards[2].insights[0].query.source.query;
	assert.equal(retention.match(new RegExp(patterns.sources, "g")).length, 2);
	assert.match(retention, patterns.activation);
	assert.match(retention, patterns.nonLegacy);
	assert.match(retention, patterns.monday);
	assert.match(retention, patterns.denominator);
	assert.ok(retention.includes("addWeeks(s.cohort_week, s.number)"));
	assert.match(dashboards[2].insights[2].query.source.query, patterns.legacy);
	assert.match(dashboards[2].insights[1].query.source.query, patterns.sources);
});
test("offline validation rejects definition drift and unsafe property breakdowns", () => {
	const wrongSteps = structuredClone(dashboards);
	wrongSteps[0].insights[0].query.source.series.splice(1, 0, {
		event: "onboarding_completed",
	});
	assert.throws(() => validateManifests(wrongSteps));
	const wrongTouch = structuredClone(dashboards);
	wrongTouch[0].insights[1].query.source.funnelsFilter.breakdownAttributionValue = 0;
	assert.throws(() => validateManifests(wrongTouch));
	const unsafe = structuredClone(dashboards);
	unsafe[2].insights[0].query.source.query += " properties.amount";
	assert.throws(() => validateManifests(unsafe));
});
test("every default command is offline even with credentials present; flags never accept secrets", async () => {
	for (const command of ["manifest", "setup", "readiness", "verify"]) {
		let calls = 0;
		const result = await run([command], env, () => {
			calls += 1;
			throw new Error("network forbidden");
		});
		assert.equal(calls, 0);
		assert.ok(result.manualGates.length > 0);
		assert.ok(result.manualGates[0].includes("monthly cleanup"));
		assert.ok(result.manualGates[0].includes("backup"));
		assert.ok(
			!JSON.stringify(result).includes(env.POSTHOG_PERSONAL_API_KEY.trim())
		);
	}
	for (const args of [
		["setup", "--token=secret"],
		["setup", "--apply", "--dry-run"],
		["verify", "--apply"],
		["manifest", "--apply"],
	]) {
		await assert.rejects(run(args, env));
	}
});
test("configuration trims credentials and rejects injection; staging fails closed", () => {
	assert.equal(configuration(env).token, env.POSTHOG_PERSONAL_API_KEY.trim());
	for (const project of ["../42", "0", "42/", "1e3", "9007199254740992"]) {
		assert.throws(() => configuration({ ...env, POSTHOG_PROJECT_ID: project }));
	}
	for (const token of ["", "unsafe\r\ntoken", "abc def", "x".repeat(257)]) {
		assert.throws(() =>
			configuration({ ...env, POSTHOG_PERSONAL_API_KEY: token })
		);
	}
	stagingGuard(env);
	for (const override of [
		{ POSTHOG_OPERATIONS_ENV: "production" },
		{ NODE_ENV: "production" },
		{ VERCEL_ENV: "production" },
		{ POSTHOG_STAGING_ACK: "" },
		{ POSTHOG_STAGING_PROJECT_ID: "43" },
	]) {
		assert.throws(() => stagingGuard({ ...env, ...override }));
	}
});
test("bounded pagination rejects remote/cross-project/repeated URLs before forwarding credentials", async () => {
	for (const next of [
		"https://evil.example/api/projects/42/insights/",
		"https://eu.posthog.com/api/projects/43/insights/",
		"/api/projects/42/insights/?limit=100&offset=0",
		"/api/projects/42/insights/?secret=bad",
	]) {
		let calls = 0;
		const client = createClient(configuration(env), () => {
			calls += 1;
			return json({ next, results: [] });
		});
		await assert.rejects(client.list("insights"));
		assert.equal(calls, 1);
	}
	let pages = 0;
	const bounded = createClient(configuration(env), () => {
		pages += 1;
		return json({
			next: `/api/projects/42/insights/?offset=${pages}&limit=100`,
			results: [],
		});
	});
	await assert.rejects(bounded.list("insights"), patterns.bound);
	assert.equal(pages, 20);
});
test("timeouts, redirects and API error bodies are sanitized", async () => {
	const secret = "secret-financial-response";
	const failed = createClient(
		configuration(env),
		() => new Response(secret, { status: 403 })
	);
	await assert.rejects(
		failed.request("/api/projects/42/insights/"),
		(error) => !error.message.includes(secret)
	);
	const stalled = createClient(
		configuration(env),
		(_url, options) =>
			new Promise((_resolve, reject) =>
				options.signal.addEventListener("abort", () =>
					reject(new Error(secret))
				)
			),
		5
	);
	await assert.rejects(
		stalled.request("/api/projects/42/insights/"),
		patterns.failed
	);
});
test("apply creates, then is idempotent, updates only owned resources and preserves external memberships/tags", async () => {
	const store = {
		dashboards: [{ id: 99, name: dashboards[0].name, tags: [] }],
		insights: [],
	};
	const writes = [];
	let id = 100;
	const client = createClient(configuration(env), (url, options) => {
		assert.ok(url.startsWith("https://eu.posthog.com/api/projects/42/"));
		assert.equal(options.redirect, "error");
		assert.equal(
			options.headers.Authorization,
			`Bearer ${env.POSTHOG_PERSONAL_API_KEY.trim()}`
		);
		const parts = new URL(url).pathname.split("/");
		const [, , , , resource] = parts;
		if (options.method === "GET") {
			return json({ next: null, results: store[resource] });
		}
		const body = JSON.parse(options.body);
		writes.push({ body, resource });
		if (options.method === "POST") {
			const row = { ...body, id };
			id += 1;
			store[resource].push(row);
			return json(row, 201);
		}
		const row = store[resource].find((entry) => entry.id === Number(parts[5]));
		Object.assign(row, body);
		return json(row);
	});
	assert.equal((await applyManifests(client)).created, 22);
	assert.equal((await applyManifests(client)).unchanged, 22);
	assert.equal(writes.length, 22);
	store.insights[0].dashboards.push(99);
	store.insights[0].tags.push("operator:keep");
	store.insights[0].name = "drift";
	assert.equal((await applyManifests(client)).updated, 1);
	assert.ok(store.insights[0].dashboards.includes(99));
	assert.ok(store.insights[0].tags.includes("operator:keep"));
	assert.deepEqual(store.dashboards[0].tags, []);
	store.insights.push({ ...store.insights[0], id });
	id += 1;
	await assert.rejects(applyManifests(client), patterns.duplicate);
	assert.equal(writes.length, 23);
	assert.ok(store.insights[0].tags.includes(OWNER));
});
test("staging fixtures skip onboarding, have no financial/URL/person fields and reuse exact retry UUID", () => {
	const fixture = fixtures(subject, new Date("2026-06-11T12:00:00Z"));
	assert.equal(fixture.cohortWeek, "2026-05-18");
	assert.equal(fixture.batch[1], fixture.batch.at(-1));
	assert.equal(
		fixture.unique.filter((entry) => entry.properties.is_activation).length,
		1
	);
	assert.ok(!JSON.stringify(fixture).match(patterns.private));
});
test("mocked EU ingestion observes dedup, privacy and activation retention; cleanup is explicit", async () => {
	let fixture;
	let queryCount = 0;
	let deletes = 0;
	const client = createClient(configuration(env, true), (url, options) => {
		const body = JSON.parse(options.body);
		if (url === "https://eu.i.posthog.com/batch/") {
			assert.equal(options.headers.Authorization, undefined);
			assert.equal(body.api_key, env.POSTHOG_PROJECT_TOKEN);
			fixture = body.batch.slice(0, -1);
			assert.ok(fixture.every((entry) => entry.properties.$ip === "0.0.0.0"));
			return json({ status: 1 });
		}
		if (url.endsWith("bulk_delete/")) {
			deletes += 1;
			assert.deepEqual(body.distinct_ids, [subject]);
			assert.equal(body.delete_events, true);
			return json({}, 202);
		}
		queryCount += 1;
		const sql = body.query.query;
		if (sql.includes("SELECT count()")) {
			return json({ results: [[0]] });
		}
		if (sql.includes("SELECT event, uuid")) {
			return json({
				results: fixture.map((entry) => {
					// EU ingestion consumes the suppression IP rather than storing it.
					const { $ip: suppressionIp, ...properties } = entry.properties;
					assert.equal(suppressionIp, "0.0.0.0");
					return [entry.event, entry.uuid, properties];
				}),
			});
		}
		if (sql.includes("WITH cohorts")) {
			assert.ok(!sql.includes("FROM (SELECT * FROM events"));
			assert.ok(sql.includes(`WHERE distinct_id = '${subject}' AND event =`));
			assert.ok(
				sql.includes(`WHERE e.distinct_id = '${subject}' AND e.event =`)
			);
			return json({
				results: [
					["2026-05-18", "web", 1, 1, 1, 1],
					["2026-05-18", "web", 2, 1, 1, 1],
				],
			});
		}
		return json({
			results: [
				["2026-05-18", "web", true, 1],
				["2026-05-25", "cli", false, 1],
				["2026-06-01", "cli_agent", false, 1],
			],
		});
	});
	const result = await verifyIngestion(client, subject, {
		now: new Date("2026-06-11T12:00:00Z"),
	});
	assert.equal(result.activationRetention, "observed");
	assert.equal(queryCount, 4);
	assert.equal(deletes, 0);
	assert.equal((await cleanup(client, subject)).deletionCompleted, false);
	assert.equal(deletes, 1);
	assert.equal(
		(await checkDeleted(client, subject)).eventDeletionObserved,
		true
	);
});
test("CLI failures do not print provided credentials, unknown args or assertion bodies", () => {
	const result = spawnSync(
		process.execPath,
		["scripts/analytics/cli.mjs", "verify", "--secret=private-value"],
		{
			encoding: "utf8",
			env: { ...process.env, POSTHOG_PERSONAL_API_KEY: "private-value" },
		}
	);
	assert.equal(result.status, 1);
	assert.ok(!`${result.stdout}${result.stderr}`.includes("private-value"));
});
