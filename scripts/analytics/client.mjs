// biome-ignore-all lint/performance/noAwaitInLoops: Each validated pagination response determines the next safe request.
const HOST = "https://eu.posthog.com";
const INGEST = "https://eu.i.posthog.com";
const NUMERIC = /^[1-9]\d*$/;
const OFFSET = /^\d+$/;
const TOKEN = /^[A-Za-z0-9_-]{16,256}$/;
export function configuration(env, ingestion = false) {
	const project = env.POSTHOG_PROJECT_ID?.trim();
	const token = env.POSTHOG_PERSONAL_API_KEY?.trim();
	if (!(NUMERIC.test(project ?? "") && Number.isSafeInteger(Number(project)))) {
		throw new Error("POSTHOG_PROJECT_ID must be a positive safe numeric ID");
	}
	if (!TOKEN.test(token ?? "")) {
		throw new Error(
			"POSTHOG_PERSONAL_API_KEY must be a safe environment-only token"
		);
	}
	const projectToken = ingestion
		? env.POSTHOG_PROJECT_TOKEN?.trim()
		: undefined;
	if (ingestion && !TOKEN.test(projectToken ?? "")) {
		throw new Error("POSTHOG_PROJECT_TOKEN is required for staging ingestion");
	}
	return { project, projectToken, token };
}
export function stagingGuard(env) {
	if (
		env.POSTHOG_OPERATIONS_ENV !== "staging" ||
		env.POSTHOG_STAGING_ACK !== "isolated-synthetic-only" ||
		env.NODE_ENV === "production" ||
		env.VERCEL_ENV === "production"
	) {
		throw new Error(
			"External verification requires acknowledged isolated staging, never production"
		);
	}
	if (
		env.POSTHOG_PROJECT_ID?.trim() !== env.POSTHOG_STAGING_PROJECT_ID?.trim()
	) {
		throw new Error("Project must match explicit staging project ID");
	}
}
export function createClient(config, fetcher = fetch, timeoutMs = 10_000) {
	const base = `/api/projects/${config.project}/`;
	function urlFor(path) {
		const url = new URL(path, HOST);
		if (
			url.origin !== HOST ||
			url.username ||
			url.password ||
			url.hash ||
			!url.pathname.startsWith(base)
		) {
			throw new Error("Refusing non-project EU API URL");
		}
		return url;
	}
	async function requestUrl(url, method, body, token) {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		try {
			const response = await fetcher(url.toString(), {
				credentials: "omit",
				headers: {
					"Content-Type": "application/json",
					...(token ? { Authorization: `Bearer ${token}` } : {}),
				},
				method,
				redirect: "error",
				referrerPolicy: "no-referrer",
				signal: controller.signal,
				...(body ? { body: JSON.stringify(body) } : {}),
			});
			if (!response.ok) {
				throw new Error("API status failure");
			}
			if (response.status === 204) {
				return null;
			}
			return await response.json();
		} catch {
			// Never expose response bodies, URLs, request payloads, tokens or native fetch errors.
			// biome-ignore lint/style/useErrorCause: Native fetch errors can contain private URLs or credentials.
			throw new Error(
				"PostHog request failed (HTTP, timeout, redirect or invalid JSON); inspect vendor console securely"
			);
		} finally {
			clearTimeout(timer);
		}
	}
	const request = async (path, method, body) =>
		await requestUrl(urlFor(path), method ?? "GET", body, config.token);
	function validatePagination(url) {
		for (const key of url.searchParams.keys()) {
			if (key !== "limit" && key !== "offset") {
				throw new Error("Unexpected pagination parameter");
			}
		}
		const limit = url.searchParams.getAll("limit");
		const offset = url.searchParams.getAll("offset");
		if (
			limit.length !== 1 ||
			offset.length !== 1 ||
			!NUMERIC.test(limit[0]) ||
			!OFFSET.test(offset[0]) ||
			Number(limit[0]) > 100 ||
			!Number.isSafeInteger(Number(offset[0])) ||
			Number(offset[0]) > 1900
		) {
			throw new Error("Invalid pagination bounds");
		}
	}
	function validatePage(result) {
		if (
			!Array.isArray(result?.results) ||
			result.results.length > 100 ||
			(result.next !== null &&
				result.next !== undefined &&
				typeof result.next !== "string")
		) {
			throw new Error("Invalid list response");
		}
	}
	async function list(resource) {
		const path = `${base}${resource}/`;
		let next = `${path}?limit=100&offset=0`;
		const rows = [];
		const visited = new Set();
		for (let page = 0; next && page < 20; page += 1) {
			const url = urlFor(next);
			if (url.pathname !== path || visited.has(url.toString())) {
				throw new Error("Unsafe or repeating pagination");
			}
			validatePagination(url);
			visited.add(url.toString());
			const result = await request(url.toString());
			validatePage(result);
			rows.push(...result.results);
			({ next } = result);
		}
		if (next) {
			throw new Error("Pagination bound exceeded; no mutations attempted");
		}
		return rows;
	}
	return {
		base,
		async capture(batch) {
			if (!config.projectToken) {
				throw new Error("Staging ingestion token missing");
			}
			await requestUrl(
				new URL("/batch/", INGEST),
				"POST",
				{ api_key: config.projectToken, batch },
				undefined
			);
		},
		list,
		request,
	};
}
