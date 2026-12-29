// biome-ignore-all lint/performance/noAwaitInLoops: Dashboard IDs must exist before their insights; writes are intentionally serialized.
import { isDeepStrictEqual } from "node:util";
import { dashboards, OWNER, validateManifests } from "./manifests.mjs";

const keyTag = (key) => `spendly:key:${key}`;
function owned(rows, key) {
	const matches = rows.filter(
		(row) =>
			!row.deleted &&
			Array.isArray(row.tags) &&
			row.tags.includes(OWNER) &&
			row.tags.includes(keyTag(key))
	);
	if (matches.length > 1) {
		throw new Error("Duplicate owned key; resolve manually before applying");
	}
	const [match] = matches;
	if (match && !(Number.isSafeInteger(match.id) && match.id > 0)) {
		throw new Error("Invalid owned resource ID");
	}
	return match;
}
function bodyFor(item, existing) {
	return {
		description: item.description,
		name: item.name,
		tags: [...new Set([...(existing?.tags ?? []), OWNER, keyTag(item.key)])],
	};
}
function equalFields(existing, body) {
	return Object.entries(body).every(([key, value]) =>
		isDeepStrictEqual(existing[key], value)
	);
}
export async function applyManifests(client) {
	validateManifests();
	// Finish bounded discovery and collision checks before any write.
	const dashboardRows = await client.list("dashboards");
	const insightRows = await client.list("insights");
	for (const dashboard of dashboards) {
		owned(dashboardRows, dashboard.key);
		for (const item of dashboard.insights) {
			owned(insightRows, item.key);
		}
	}
	const counts = { created: 0, unchanged: 0, updated: 0 };
	async function upsert(resource, existing, body) {
		if (existing && equalFields(existing, body)) {
			counts.unchanged += 1;
			return existing;
		}
		const result = await client.request(
			`${client.base}${resource}/${existing ? `${existing.id}/` : ""}`,
			existing ? "PATCH" : "POST",
			body
		);
		if (!(Number.isSafeInteger(result?.id) && result.id > 0)) {
			throw new Error(
				"Invalid mutation response; rerun discovery before retrying"
			);
		}
		counts[existing ? "updated" : "created"] += 1;
		return result;
	}
	for (const dashboard of dashboards) {
		const existing = owned(dashboardRows, dashboard.key);
		const saved = await upsert(
			"dashboards",
			existing,
			bodyFor(dashboard, existing)
		);
		for (const item of dashboard.insights) {
			const previous = owned(insightRows, item.key);
			const memberships = (previous?.dashboards ?? []).map((entry) =>
				typeof entry === "number" ? entry : entry.id
			);
			if (!memberships.every((id) => Number.isSafeInteger(id) && id > 0)) {
				throw new Error("Invalid insight dashboard memberships");
			}
			await upsert("insights", previous, {
				...bodyFor(item, previous),
				dashboards: [...new Set([...memberships, saved.id])],
				query: item.query,
			});
		}
	}
	return counts;
}
