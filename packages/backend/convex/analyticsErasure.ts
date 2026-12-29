// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { type ActionCtx, internalAction } from "./_generated/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROJECT_ID = /^[1-9]\d{0,8}$/;
const HTTP_TIMEOUT_MS = 10_000;

interface VendorReply {
	data: unknown;
	status: number;
}
function object(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function rows(data: unknown): unknown[] | null {
	if (Array.isArray(data)) {
		return data;
	}
	return object(data) && Array.isArray(data.results) ? data.results : null;
}

async function vendorRequest(
	base: string,
	key: string,
	path: string,
	method = "GET"
): Promise<VendorReply> {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
	try {
		const response = await fetch(`${base}${path}`, {
			headers: { Authorization: `Bearer ${key}` },
			method,
			redirect: "error",
			signal: controller.signal,
		});
		const data: unknown =
			method === "GET" && response.ok ? await response.json() : null;
		return { data, status: response.status };
	} finally {
		clearTimeout(timeout);
	}
}

interface Receipt {
	_id: Id<"analytics_deletions">;
	distinctId?: string;
	leaseUntil: number;
	personIds: string[];
	phase: "lookup" | "delete" | "verify";
	requestedAt: number;
}

function eventErasureStatus(
	data: unknown,
	personId: string,
	requestedAt: number
): "verification" | "pending" | "complete" {
	const statuses = rows(data);
	if (!statuses || (object(data) && data.next)) {
		return "verification";
	}
	const matching = statuses.filter(
		(entry): entry is Record<string, unknown> =>
			object(entry) &&
			entry.person_uuid === personId &&
			typeof entry.created_at === "string" &&
			Date.parse(entry.created_at) >= requestedAt
	);
	matching.sort(
		(left, right) =>
			Date.parse(String(right.created_at)) - Date.parse(String(left.created_at))
	);
	const [receipt] = matching;
	if (
		receipt?.status !== "completed" ||
		typeof receipt.delete_verified_at !== "string" ||
		!(Date.parse(receipt.delete_verified_at) >= requestedAt)
	) {
		return "pending";
	}
	return "complete";
}

function vendorPersonUUID(person: unknown): string | null {
	if (!object(person)) {
		return null;
	}
	// API versions expose either a UUID `id`, or a numeric `id` plus `uuid`.
	let candidate = person.id;
	if (typeof candidate === "number") {
		if (!Number.isSafeInteger(candidate) || candidate <= 0) {
			return null;
		}
		candidate = person.uuid;
	}
	return typeof candidate === "string" && UUID.test(candidate)
		? candidate
		: null;
}

async function findVendorPerson(
	base: string,
	key: string,
	distinctId: string | undefined
): Promise<string | null> {
	if (!distinctId) {
		return null;
	}
	const lookup = await vendorRequest(
		base,
		key,
		`/persons/?distinct_id=${encodeURIComponent(distinctId)}`
	);
	if (lookup.status !== 200) {
		throw new Error("Vendor lookup unavailable");
	}
	const people = rows(lookup.data);
	// One distinct ID resolves to one person; never erase an ambiguous result or silently
	// declare absence of a profile proof that historical events have been removed.
	if (people?.length !== 1 || (object(lookup.data) && lookup.data.next)) {
		return null;
	}
	return vendorPersonUUID(people[0]);
}

async function deleteVendorPerson(
	base: string,
	key: string,
	personId: string
): Promise<"queued"> {
	const deletion = await vendorRequest(
		base,
		key,
		`/persons/${personId}/?delete_events=true&delete_recordings=true`,
		"DELETE"
	);
	// A persisted UUID + a missing profile can be a previous timed-out DELETE. The
	// verification phase still requires its asynchronous event-deletion receipt.
	if (deletion.status !== 202 && deletion.status !== 404) {
		throw new Error("Vendor deletion unavailable");
	}
	return "queued";
}

async function confirmCanonicalAbsence(
	ctx: ActionCtx,
	job: Receipt,
	base: string,
	key: string
): Promise<"complete" | "queued" | "verification"> {
	if (!job.distinctId) {
		return "verification";
	}
	const lookup = await vendorRequest(
		base,
		key,
		`/persons/?distinct_id=${encodeURIComponent(job.distinctId)}`
	);
	if (lookup.status !== 200) {
		throw new Error("Vendor canonical verification unavailable");
	}
	const people = rows(lookup.data);
	if (!people || (object(lookup.data) && lookup.data.next)) {
		return "verification";
	}
	if (people.length === 0) {
		return "complete";
	}
	if (people.length !== 1) {
		return "verification";
	}
	const personId = vendorPersonUUID(people[0]);
	if (!personId) {
		return "verification";
	}
	// A merge or delayed ingest can move the owned distinct ID to a new profile.
	// The previous receipt is verified; persist the new UUID before deleting it.
	await ctx.runMutation(internal.analyticsDeletion.foundPersons, {
		id: job._id,
		leaseUntil: job.leaseUntil,
		personIds: [personId],
	});
	return await deleteVendorPerson(base, key, personId);
}

async function erase(
	ctx: ActionCtx,
	job: Receipt,
	base: string,
	key: string
): Promise<"queued" | "pending" | "complete" | "verification"> {
	let { personIds, phase } = job;
	if (phase === "lookup") {
		const found = await findVendorPerson(base, key, job.distinctId);
		if (!found) {
			return "verification";
		}
		personIds = [found];
		await ctx.runMutation(internal.analyticsDeletion.foundPersons, {
			id: job._id,
			leaseUntil: job.leaseUntil,
			personIds,
		});
		phase = "delete";
	}
	if (personIds.length !== 1 || !UUID.test(personIds[0] ?? "")) {
		return "verification";
	}
	const [personId] = personIds;
	if (phase === "delete") {
		return await deleteVendorPerson(base, key, personId);
	}
	const verification = await vendorRequest(
		base,
		key,
		`/persons/deletion_status/?person_uuid=${personId}&status=all`
	);
	if (verification.status !== 200) {
		throw new Error("Vendor verification unavailable");
	}
	const eventStatus = eventErasureStatus(
		verification.data,
		personId,
		job.requestedAt
	);
	if (eventStatus !== "complete") {
		return eventStatus;
	}
	const profile = await vendorRequest(base, key, `/persons/${personId}/`);
	if (profile.status === 404) {
		return await confirmCanonicalAbsence(ctx, job, base, key);
	}
	if (profile.status !== 200) {
		throw new Error("Vendor profile verification unavailable");
	}
	return "pending";
}

/** Privacy transport is independent of capture enablement and uses an EU-only admin API. */
export const process = internalAction({
	args: { id: v.id("analytics_deletions") },
	handler: async (ctx, args) => {
		const job = await ctx.runMutation(internal.analyticsDeletion.claim, args);
		if (!job) {
			return null;
		}
		const key = globalThis.process.env.POSTHOG_PERSONAL_API_KEY?.trim();
		const project = globalThis.process.env.POSTHOG_PROJECT_ID?.trim() ?? "";
		let result:
			| "queued"
			| "pending"
			| "complete"
			| "configuration"
			| "vendor"
			| "verification" = "configuration";
		if (key && PROJECT_ID.test(project)) {
			try {
				result = await erase(
					ctx,
					job,
					`https://eu.posthog.com/api/projects/${project}`,
					key
				);
			} catch {
				result = "vendor";
			}
		}
		await ctx.runMutation(internal.analyticsDeletion.outcome, {
			id: job._id,
			leaseUntil: job.leaseUntil,
			result,
		});
		return null;
	},
	returns: v.null(),
});
