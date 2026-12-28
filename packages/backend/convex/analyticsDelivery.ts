// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import {
	backendAnalyticsEnabled,
	buildBackendProperties,
} from "./domain/analyticsEvents";

const REQUEST_TIMEOUT_MS = 10_000;

export const deliver = internalAction({
	args: { id: v.id("analytics_outbox") },
	handler: async (ctx, args): Promise<null> => {
		const job = await ctx.runMutation(internal.analytics.claim, args);
		if (!job) {
			return null;
		}
		let result: "sent" | "retry" | "discarded" = "discarded";
		if (
			backendAnalyticsEnabled() &&
			(await ctx.runQuery(internal.analytics.mayDispatch, {
				attempt: job.attempt,
				id: job.id,
			}))
		) {
			const controller = new AbortController();
			const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
			try {
				const response = await fetch("https://eu.i.posthog.com/i/v0/e/", {
					body: JSON.stringify({
						api_key: process.env.POSTHOG_PROJECT_TOKEN?.trim(),
						distinct_id: job.distinctId,
						event: job.event,
						properties: buildBackendProperties({
							attribution: job.attribution,
							event: job.event,
							existingUser: job.existingUser,
							flags: job.flags,
							source: job.source,
						}),
						timestamp: new Date(job.occurredAt).toISOString(),
						uuid: job.eventId,
					}),
					cache: "no-store",
					credentials: "omit",
					headers: { "Content-Type": "application/json" },
					method: "POST",
					redirect: "error",
					signal: controller.signal,
				});
				if (response.ok) {
					// HTTP acceptance is the documented boundary, not a response JSON shape.
					result = "sent";
				} else if (
					response.status === 408 ||
					response.status === 429 ||
					response.status >= 500
				) {
					result = "retry";
				}
			} catch {
				// Ambiguous failures retry with the same UUID. Never log response bodies.
				result = "retry";
			} finally {
				clearTimeout(timeout);
			}
		}
		await ctx.runMutation(internal.analytics.finish, {
			attempt: job.attempt,
			id: job.id,
			result,
		});
		return null;
	},
	returns: v.null(),
});
