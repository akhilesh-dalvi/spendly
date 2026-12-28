import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import { runCli } from "../cli.js";
import {
	getOperationJsonSchemas,
	operationDefinitions,
} from "../core/operations.js";
import type { BackendMutation, BackendQuery, CliRuntime } from "../runtime.js";

const state = {
	allowed: false,
	decision: "unknown",
	generation: null,
	noticeVersion: null,
	requiredNoticeVersion: "2026-09",
	stale: false,
	subject: "clerk-private-subject",
	updatedAt: null,
};

const setup = (
	status: Record<string, unknown> = state,
	failure?: { mutation?: unknown; query?: unknown }
) => {
	let stdout = "";
	let stderr = "";
	const calls: Array<{
		args: Readonly<Record<string, unknown>>;
		name: string;
	}> = [];
	const query: BackendQuery = async <Result>(
		name: string,
		args: Readonly<Record<string, unknown>>
	) => {
		calls.push({ args, name });
		if (failure?.query) {
			throw failure.query;
		}
		return await Promise.resolve(status as Result);
	};
	const mutation: BackendMutation = async <Result>(
		name: string,
		args: Readonly<Record<string, unknown>>
	) => {
		calls.push({ args, name });
		if (failure?.mutation) {
			throw failure.mutation;
		}
		return await Promise.resolve(null as Result);
	};
	const runtime: CliRuntime = {
		backendMutation: mutation,
		backendQuery: query,
		developmentTools: false,
		environment: {},
		getConfig: () => ({
			authReady: true,
			clientId: "client-id",
			convexUrl: "https://example.convex.cloud",
			environment: "development",
			issuer: "https://issuer.example",
			webUrl: "http://localhost:3001",
		}),
		sleep: async () => undefined,
		stderr: {
			write: (value) => {
				stderr += value;
			},
		},
		stdout: {
			write: (value) => {
				stdout += value;
			},
		},
	};
	return { calls, runtime, stderr: () => stderr, stdout: () => stdout };
};

const PRIVATE_FIELD_PATTERN =
	/subject|generation|noticeVersion|updatedAt|token/iu;

describe("analytics privacy commands", () => {
	it.each([
		{ allowed: false, decision: "unknown", stale: false },
		{ allowed: true, decision: "granted", stale: false },
		{ allowed: false, decision: "granted", stale: true },
		{ allowed: false, decision: "denied", stale: false },
		{ allowed: false, decision: "withdrawn", stale: false },
	])(
		"reports only the preference for $decision (stale=$stale)",
		async (preference) => {
			const test = setup({ ...state, ...preference });
			expect(
				await runCli(["analytics", "status", "--json"], test.runtime)
			).toBe(0);
			expect(JSON.parse(test.stdout())).toEqual({
				data: preference,
				meta: {},
				schemaVersion: 1,
			});
			expect(test.stderr()).toBe("");
			expect(test.calls).toEqual([{ args: {}, name: "consent:get" }]);
			expect(test.stdout()).not.toMatch(PRIVATE_FIELD_PATTERN);
		}
	);

	it("renders human status with disclosed web opt-in guidance", async () => {
		const test = setup();
		expect(await runCli(["analytics", "status"], test.runtime)).toBe(0);
		expect(test.stdout()).toContain("unknown");
		expect(test.stdout()).toContain("signed-in Spendly Web Settings");
		expect(test.stdout()).toContain("never opts you in");
		expect(test.stdout()).not.toMatch(PRIVATE_FIELD_PATTERN);
	});

	it.each([false, true])(
		"binds withdrawal to the fetched identity (stale=%s)",
		async (stale) => {
			const test = setup({
				...state,
				allowed: !stale,
				decision: "granted",
				stale,
			});
			expect(
				await runCli(
					["analytics", "withdraw", "--agent", "--json", "--non-interactive"],
					test.runtime
				)
			).toBe(0);
			expect(test.calls).toEqual([
				{ args: {}, name: "consent:get" },
				{ args: { expectedSubject: state.subject }, name: "consent:withdraw" },
			]);
			expect(JSON.parse(test.stdout())).toEqual({
				data: { allowed: false, decision: "withdrawn", stale: false },
				meta: {},
				schemaVersion: 1,
			});
			expect(test.stderr()).toBe("");
			expect(test.stdout()).not.toMatch(PRIVATE_FIELD_PATTERN);
			expect(test.stdout()).not.toContain(state.subject);
		}
	);

	it("renders human withdrawal without identity or financial output", async () => {
		const test = setup();
		expect(await runCli(["analytics", "withdraw"], test.runtime)).toBe(0);
		expect(test.stdout()).toContain("Analytics preference withdrawn.");
		expect(test.stdout()).toContain("signed-in Spendly Web Settings");
		expect(test.stdout()).not.toMatch(PRIVATE_FIELD_PATTERN);
		expect(test.stderr()).toBe("");
	});

	it.each(["status", "withdraw"])(
		"rejects missing/anonymous users for %s",
		async (command) => {
			const test = setup({ ...state, subject: null });
			expect(await runCli(["analytics", command, "--json"], test.runtime)).toBe(
				3
			);
			expect(JSON.parse(test.stdout()).error.code).toBe(
				"AUTHENTICATION_REQUIRED"
			);
			expect(test.calls).toHaveLength(1);
			expect(test.stderr()).toBe("");
		}
	);

	it.each(["ANALYTICS_SUBJECT_CHANGED", "UNAUTHENTICATED", "User not found"])(
		"fails safely if withdrawal identity changes: %s",
		async (error) => {
			const test = setup(state, { mutation: new ConvexError(error) });
			expect(
				await runCli(["analytics", "withdraw", "--json"], test.runtime)
			).toBe(3);
			expect(JSON.parse(test.stdout()).error.code).toBe(
				"AUTHENTICATION_REQUIRED"
			);
			expect(test.calls).toHaveLength(2);
			expect(test.stdout()).not.toMatch(PRIVATE_FIELD_PATTERN);
		}
	);

	it("does not mutate after a failed status request", async () => {
		const test = setup(state, {
			query: new TypeError("fetch failed secret-private-value"),
		});
		expect(
			await runCli(
				["analytics", "withdraw", "--json", "--no-retry"],
				test.runtime
			)
		).toBe(7);
		expect(test.calls).toEqual([{ args: {}, name: "consent:get" }]);
		expect(JSON.parse(test.stdout()).error.code).toBe("NETWORK_ERROR");
		expect(test.stdout()).not.toContain("secret-private-value");
		expect(test.stderr()).toBe("");
	});

	it("does not retry uncertain withdrawal or expose raw failures", async () => {
		const test = setup(state, {
			mutation: new TypeError("fetch failed secret-private-value"),
		});
		expect(
			await runCli(["analytics", "withdraw", "--json"], test.runtime)
		).toBe(7);
		expect(test.calls).toHaveLength(2);
		expect(JSON.parse(test.stdout()).error.details).toEqual({
			outcome: "unknown",
		});
		expect(test.stdout()).not.toContain("secret-private-value");
		expect(test.stdout()).toContain("repeat analytics withdraw");
		expect(test.stderr()).toBe("");
	});

	it("writes human failures only to stderr", async () => {
		const test = setup(state, {
			mutation: new Error("private backend details"),
		});
		expect(await runCli(["analytics", "withdraw"], test.runtime)).toBe(1);
		expect(test.stdout()).toBe("");
		expect(test.stderr()).toContain("INTERNAL_ERROR");
		expect(test.stderr()).not.toContain("private backend details");
	});

	it("exposes status/withdraw catalog schemas, help, and completion but no grant", async () => {
		expect(operationDefinitions["analytics.status"].mode).toBe("query");
		expect(operationDefinitions["analytics.withdraw"].functionName).toBe(
			"consent:withdraw"
		);
		expect(
			getOperationJsonSchemas("analytics.withdraw").input.required
		).toEqual(["expectedSubject"]);
		const test = setup();
		expect(await runCli(["analytics", "--help"], test.runtime)).toBe(0);
		expect(test.stdout()).toContain("status");
		expect(test.stdout()).toContain("withdraw");
		expect(test.stdout()).toContain("signed-in Spendly Web Settings");
		expect(
			await runCli(["analytics", "grant", "--json"], setup().runtime)
		).toBe(2);
		const statusHelp = setup();
		expect(
			await runCli(
				["analytics", "status", "--help", "--json"],
				statusHelp.runtime
			)
		).toBe(0);
		expect(JSON.parse(statusHelp.stdout()).data.help).toContain(
			"spendly analytics status --json"
		);
		expect(statusHelp.calls).toHaveLength(0);
		expect(statusHelp.stderr()).toBe("");
		const completion = setup();
		expect(await runCli(["completion", "bash"], completion.runtime)).toBe(0);
		expect(completion.stdout()).toContain("analytics withdraw");
	});
});
