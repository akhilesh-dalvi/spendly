// biome-ignore-all lint/performance/noAwaitInLoops: Failure scenarios use isolated, sequentially asserted mock request counts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { run } from "./cli.mjs";
import { configuration, createClient } from "./client.mjs";
import { cleanup, verifyIngestion } from "./verify.mjs";

const env = {
	POSTHOG_PERSONAL_API_KEY: "phx_safe_mock_token_123456",
	POSTHOG_PROJECT_ID: "42",
	POSTHOG_PROJECT_TOKEN: "phc_safe_mock_token_123456",
};
const subject = "6f5e7777-0000-4000-8000-000000000001";
const json = (value) => Response.json(value);
function corrupt(rows, mode) {
	if (mode === "missing") {
		rows.pop();
	}
	if (mode === "duplicate") {
		rows.push(rows[1]);
	}
	if (mode === "private") {
		rows[0][2].$current_url = "unexpected-value";
	}
	if (mode === "ip") {
		rows[0][2].$ip = "203.0.113.9";
	}
	if (mode === "source") {
		rows[0][2].source = "unexpected-source";
	}
}
test("external verification refuses nonstaging before network", async () => {
	let calls = 0;
	await assert.rejects(
		run(["verify", "--apply", "--ingest"], env, () => {
			calls += 1;
		})
	);
	assert.equal(calls, 0);
});
test("existing subject prevents ingestion and invalid cleanup UUID prevents deletion", async () => {
	let calls = 0;
	const client = createClient(configuration(env, true), () => {
		calls += 1;
		return json({ results: [[1]] });
	});
	await assert.rejects(verifyIngestion(client, subject));
	assert.equal(calls, 1);
	await assert.rejects(cleanup(client, "real-user-or-sql-injection"));
	assert.equal(calls, 1);
});
test("missing events, dedup duplicates and unexpected private properties fail without automatic cleanup", async () => {
	for (const mode of ["missing", "duplicate", "private", "source", "ip"]) {
		let captures = 0;
		let deleted = false;
		let fixture;
		const client = createClient(configuration(env, true), (url, options) => {
			const body = JSON.parse(options.body);
			if (url.endsWith("/batch/")) {
				captures += 1;
				fixture = body.batch.slice(0, -1);
				return json({ status: 1 });
			}
			if (url.endsWith("bulk_delete/")) {
				deleted = true;
				return json({});
			}
			if (body.query.query.includes("SELECT count()")) {
				return json({ results: [[0]] });
			}
			const rows = fixture.map((entry) => [
				entry.event,
				entry.uuid,
				entry.properties,
			]);
			corrupt(rows, mode);
			return json({ results: rows });
		});
		await assert.rejects(verifyIngestion(client, subject, { attempts: 1 }));
		assert.equal(captures, 1);
		assert.equal(deleted, false);
	}
});
test("invalid list schema, oversized limits and offsets fail closed", async () => {
	for (const response of [
		{ results: "bad" },
		{ next: "/api/projects/42/insights/?limit=1000&offset=100", results: [] },
		{ next: "/api/projects/42/insights/?limit=100&offset=2000", results: [] },
	]) {
		let calls = 0;
		const client = createClient(configuration(env), () => {
			calls += 1;
			return json(response);
		});
		await assert.rejects(client.list("insights"));
		assert.equal(calls, 1);
	}
});
