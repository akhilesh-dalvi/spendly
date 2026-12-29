// biome-ignore-all lint/performance/noAwaitInLoops: Staging contexts are configured in order before authenticated journeys.
import { expect, test } from "@playwright/test";

const PREFERENCE_STATUS = /Signed-in analytics is (allowed|off)\./;

// This suite is opt-in and mutates only explicitly supplied disposable staging users.
// All PostHog browser requests are intercepted even when staging capture is enabled.
test("signed-in settings, account isolation and CLI preference contract", async ({
	browser,
	request,
	baseURL,
}) => {
	const first = await browser.newContext({
		storageState: process.env.SPENDLY_QA_AUTH_STATE,
	});
	const second = await browser.newContext({
		storageState: process.env.SPENDLY_QA_SECOND_AUTH_STATE,
	});
	try {
		for (const context of [first, second]) {
			await context.route("**/*.posthog.com/**", async (route) => {
				await route.fulfill({
					body: "{}",
					contentType: "application/json",
					status: 200,
				});
			});
		}
		const other = await second.newPage();
		await other.goto(`${baseURL}/settings`);
		await expect(other.getByText(PREFERENCE_STATUS)).toBeVisible();
		const secondPreference = await other
			.getByText(PREFERENCE_STATUS)
			.textContent();
		const secondSubject: unknown = await other.evaluate(
			() => Reflect.get(window, "Clerk")?.user?.id
		);
		const page = await first.newPage();
		await page.goto(`${baseURL}/settings`);
		await expect(page.getByText(PREFERENCE_STATUS)).toBeVisible();
		const firstSubject: unknown = await page.evaluate(
			() => Reflect.get(window, "Clerk")?.user?.id
		);
		expect(typeof firstSubject).toBe("string");
		expect(typeof secondSubject).toBe("string");
		expect(firstSubject).not.toBe(secondSubject);
		await page
			.getByRole("button", { name: "Withdraw signed-in analytics" })
			.click();
		await expect(
			page.getByText("Signed-in analytics is off.", { exact: true })
		).toBeVisible();
		await page
			.getByRole("button", { exact: true, name: "Delete analytics data" })
			.click();
		await expect(page.getByRole("alertdialog")).toBeVisible();
		await page.getByRole("button", { exact: true, name: "Cancel" }).click();
		await expect(page.getByRole("alertdialog")).toHaveCount(0);
		await expect(other.getByText(PREFERENCE_STATUS)).toHaveText(
			secondPreference ?? ""
		);
		// Replace authentication in the same browser while retaining Spendly's local state.
		const secondState = await second.storageState();
		await first.clearCookies();
		await first.addCookies(secondState.cookies);
		await page.reload();
		await expect
			.poll(
				async () =>
					await page.evaluate(() => Reflect.get(window, "Clerk")?.user?.id)
			)
			.toBe(secondSubject);
		await expect(page.getByText(PREFERENCE_STATUS)).toHaveText(
			secondPreference ?? ""
		);
		const url = process.env.SPENDLY_QA_CONVEX_URL;
		const credential = process.env.SPENDLY_QA_CLI_TOKEN;
		if (!(url && credential)) {
			throw new Error("Explicit staging backend configuration missing");
		}
		const query = async () => {
			const response = await request.post(`${url}/api/query`, {
				data: { args: {}, format: "json", path: "consent:get" },
				headers: { Authorization: `Bearer ${credential}` },
			});
			expect(response.ok()).toBe(true);
			const result = await response.json();
			expect(result.status).toBe("success");
			return result.value;
		};
		const cliState = await query();
		expect(cliState.subject).toBe(firstSubject);
		expect(cliState.allowed).toBe(false);
		const response = await request.post(`${url}/api/mutation`, {
			data: {
				args: { expectedSubject: cliState.subject },
				format: "json",
				path: "consent:withdraw",
			},
			headers: { Authorization: `Bearer ${credential}` },
		});
		expect(response.ok()).toBe(true);
		expect((await response.json()).status).toBe("success");
		expect((await query()).allowed).toBe(false);
	} finally {
		await first.close();
		await second.close();
	}
});
