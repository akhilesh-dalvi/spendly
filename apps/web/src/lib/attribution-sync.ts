import { api } from "@spendly/backend/convex/_generated/api";
import { ConvexHttpClient } from "convex/browser";
import type { Attribution } from "./browser-attribution";

type AttributionRequest = Pick<
	Attribution,
	"first" | "latest" | "observationId"
> & {
	expectedSubject: string;
	consentGeneration: number;
};

/** Direct, abortable HTTP only: never enqueue attribution in the reactive client. */
export async function sendAttribution({
	url,
	credential,
	args,
	signal,
	permitted,
	transport = fetch,
}: {
	url: string;
	credential: string;
	args: AttributionRequest;
	signal: AbortSignal;
	permitted: (generation: number) => boolean;
	transport?: typeof fetch;
}): Promise<void> {
	const client = new ConvexHttpClient(url, {
		fetch: (request, options) => {
			if (signal.aborted || !permitted(args.consentGeneration)) {
				throw new Error("Analytics permission changed");
			}
			return transport(request, {
				...options,
				cache: "no-store",
				credentials: "omit",
				referrerPolicy: "no-referrer",
				signal,
			});
		},
	});
	client.setAuth(credential);
	await client.mutation(api.analytics.recordAttribution, args, {
		skipQueue: true,
	});
}

/** No offline queue, no retries; bind permission to the grant before token lookup. */
export async function syncAttribution({
	subject,
	consentGeneration,
	attribution,
	permitted,
	token,
	send,
}: {
	subject: string;
	consentGeneration: number;
	attribution: Attribution;
	permitted: (generation: number) => boolean;
	token: () => Promise<string | null>;
	send: (token: string, args: AttributionRequest) => Promise<unknown>;
}): Promise<boolean> {
	try {
		if (
			!Number.isSafeInteger(consentGeneration) ||
			consentGeneration < 0 ||
			attribution.consentGeneration !== consentGeneration ||
			!permitted(consentGeneration)
		) {
			return false;
		}
		const credential = await token();
		if (!(credential && permitted(consentGeneration))) {
			return false;
		}
		await send(credential, {
			consentGeneration,
			expectedSubject: subject,
			first: attribution.first,
			latest: attribution.latest,
			observationId: attribution.observationId,
		});
		return permitted(consentGeneration);
	} catch {
		return false;
	}
}
