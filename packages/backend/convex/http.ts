// biome-ignore-all lint/performance/noAwaitInLoops: Stream chunks must be read in order to enforce the webhook body bound.
import { httpRouter } from "convex/server";
import { Webhook } from "standardwebhooks";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { registerMcpRoutes } from "./mcp/http";
import { registerOAuthRoutes } from "./mcp/oauthHttp";

const MAX_WEBHOOK_BYTES = 65_536;
const CLERK_SUBJECT = /^user_[A-Za-z0-9_]{1,190}$/;

function deletedSubject(event: unknown): string | null {
	if (
		typeof event !== "object" ||
		event === null ||
		!("type" in event) ||
		event.type !== "user.deleted"
	) {
		return null;
	}
	if (
		!("data" in event) ||
		typeof event.data !== "object" ||
		event.data === null ||
		!("id" in event.data) ||
		typeof event.data.id !== "string" ||
		!CLERK_SUBJECT.test(event.data.id)
	) {
		throw new Error("Invalid deletion event");
	}
	return event.data.id;
}

async function boundedBody(request: Request): Promise<string> {
	if (!request.body) {
		throw new Error("Missing body");
	}
	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let length = 0;
	try {
		while (true) {
			const chunk = await reader.read();
			if (chunk.done) {
				break;
			}
			length += chunk.value.byteLength;
			if (length > MAX_WEBHOOK_BYTES) {
				await reader.cancel();
				throw new Error("Body too large");
			}
			chunks.push(chunk.value);
		}
	} finally {
		reader.releaseLock();
	}
	const bytes = new Uint8Array(length);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export const clerkWebhook = httpAction(async (ctx, request) => {
	const secret = process.env.CLERK_WEBHOOK_SIGNING_SECRET;
	if (!secret) {
		return new Response("Webhook unavailable", { status: 503 });
	}
	let subject: string | null;
	try {
		const payload = await boundedBody(request);
		const event: unknown = new Webhook(secret).verify(payload, {
			"webhook-id": request.headers.get("svix-id") ?? "",
			"webhook-signature": request.headers.get("svix-signature") ?? "",
			"webhook-timestamp": request.headers.get("svix-timestamp") ?? "",
		});
		subject = deletedSubject(event);
	} catch {
		return new Response("Invalid webhook", { status: 400 });
	}
	if (subject) {
		// Propagate a processing failure so Clerk retries; never log payloads/headers.
		await ctx.runMutation(internal.analyticsDeletion.accountDeleted, {
			subject,
		});
	}
	return new Response(null, { status: 204 });
});

const http = httpRouter();
http.route({ handler: clerkWebhook, method: "POST", path: "/clerk-webhook" });
registerOAuthRoutes(http);
registerMcpRoutes(http);
export default http;
