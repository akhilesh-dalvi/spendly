import { gunzipSync } from "node:zlib";
import {
	expect,
	type Locator,
	type Page,
	type Request,
	test,
} from "@playwright/test";

const PRIVATE_PAYLOAD =
	/PRIVATE_NOTE|PRIVATE_NAME|91827|https?:|amount|balance|notes|\$current_url/;

function payload(request: Request): string {
	const body = request.postDataBuffer();
	if (!body) {
		return "";
	}
	if (
		(body[0] === 0x1f && body[1] === 0x8b) ||
		request.url().includes("compression=gzip")
	) {
		return gunzipSync(body).toString("utf8");
	}
	const text = body.toString("utf8");
	if (text.startsWith("data=")) {
		return Buffer.from(
			new URLSearchParams(text).get("data") ?? "",
			"base64"
		).toString("utf8");
	}
	return text;
}

async function isolate(page: Page) {
	const requests: Request[] = [];
	await page.route("**/*", async (route) => {
		const request = route.request();
		const url = new URL(request.url());
		if (url.hostname.endsWith("posthog.com")) {
			requests.push(request);
			await route.fulfill({
				body: "{}",
				contentType: "application/json",
				status: 200,
			});
		} else if (url.hostname === "127.0.0.1") {
			await route.continue();
		} else {
			await route.abort();
		}
	});
	return requests;
}

// The prompt leaves the page usable, so CookieConsent exposes it as a region.
function consentPrompt(page: Page) {
	return page.getByRole("region", { name: "Help make Spendly better" });
}

/** CookieConsent focuses each surface after showing it; wait so it cannot steal focus. */
async function waitUntilFocused(surface: Locator) {
	await expect(surface).toBeVisible();
	await expect
		.poll(() =>
			surface.evaluate((element) => element.contains(document.activeElement))
		)
		.toBe(true);
}

async function keyboardChoice(page: Page, name: string) {
	// CookieConsent can retain the consent prompt behind preferences during transition.
	const surface = consentPrompt(page)
		.or(page.getByRole("dialog"))
		.filter({ visible: true })
		.last();
	await waitUntilFocused(surface);
	const button = surface.getByRole("button", { exact: true, name });
	await button.focus();
	await expect(button).toBeFocused();
	await page.keyboard.press("Enter");
}

async function optionalStorage(page: Page) {
	return await page.evaluate(() => ({
		cookies: document.cookie,
		local: Object.keys(localStorage).filter(
			(key) =>
				key.includes("posthog") ||
				key.startsWith("ph_") ||
				(key.includes("attribution") &&
					key !== "spendly_analytics_attribution_v1_claimed")
		),
		session: Object.keys(sessionStorage).filter((key) =>
			key.includes("analytics_session")
		),
	}));
}

test("real CookieConsent keyboard rejection and preferences leave network/storage silent", async ({
	page,
}) => {
	const requests = await isolate(page);
	await page.goto(
		"/?utm_source=github&utm_medium=profile&utm_campaign=bio&note=PRIVATE_NOTE"
	);
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	await expect(consentPrompt(page)).toBeVisible();
	await page.waitForTimeout(500);
	expect(requests).toHaveLength(0);
	expect(await optionalStorage(page)).toEqual({
		cookies: "",
		local: [],
		session: [],
	});
	await page.evaluate(() =>
		localStorage.setItem("necessary_preference", "keep")
	);
	await keyboardChoice(page, "No thanks");
	await page.getByRole("button", { name: "Open expense form" }).click();
	await page.reload();
	await page
		.getByRole("button", { exact: true, name: "Privacy preferences" })
		.click();
	await keyboardChoice(page, "No thanks");
	await page.waitForTimeout(500);
	expect(requests).toHaveLength(0);
	expect(await optionalStorage(page)).toEqual({
		cookies: "",
		local: [],
		session: [],
	});
	expect(
		await page.evaluate(() => localStorage.getItem("necessary_preference"))
	).toBe("keep");
});

test("opt-in payload allowlist, route/session dedup, fresh campaign, withdrawal", async ({
	page,
}) => {
	const requests = await isolate(page);
	await page.goto(
		"/?utm_source=github&utm_medium=profile&utm_campaign=bio&note=PRIVATE_NOTE&amount=91827&name=PRIVATE_NAME"
	);
	await keyboardChoice(page, "Share usage");
	await expect(page.getByRole("status")).toHaveText(
		"Browser measurement: allowed"
	);
	// Consent UI state precedes async SDK readiness; wait for the actual first event.
	await expect.poll(() => requests.length).toBeGreaterThan(0);
	expect(payload(requests[0])).toContain("landing_viewed");
	expect(payload(requests[0])).toContain('"entry_page":"home"');
	await page.getByRole("button", { name: "Open expense form" }).click();
	await expect
		.poll(() =>
			requests.some((request) =>
				payload(request).includes("expense_form_opened")
			)
		)
		.toBe(true);
	const events = () =>
		requests.flatMap((request) => {
			const text = payload(request);
			if (!text) {
				return [];
			}
			const parsed = JSON.parse(text);
			if (Array.isArray(parsed.batch)) {
				return parsed.batch;
			}
			return Array.isArray(parsed) ? parsed : [parsed];
		});
	await page.getByRole("button", { exact: true, name: "Compare" }).click();
	await expect
		.poll(
			() =>
				events().filter((event) => event.event === "comparison_viewed").length
		)
		.toBe(1);
	await page.getByRole("button", { exact: true, name: "Landing" }).click();
	await page.getByRole("button", { exact: true, name: "Compare" }).click();
	await expect
		.poll(
			() =>
				events().filter((event) => event.event === "comparison_viewed").length
		)
		.toBe(2);
	expect(
		events().filter((event) => event.event === "app_visited")
	).toHaveLength(1);
	await page.getByRole("button", { exact: true, name: "Campaign" }).click();
	await expect
		.poll(
			() => events().filter((event) => event.event === "landing_viewed").length
		)
		.toBe(1);
	await expect
		.poll(
			async () =>
				await page.evaluate(
					() =>
						typeof JSON.parse(
							localStorage.getItem("spendly_analytics_attribution_v1") ?? "null"
						)?.observationId
				)
		)
		.toBe("string");
	const firstObservation = await page.evaluate(
		() =>
			JSON.parse(
				localStorage.getItem("spendly_analytics_attribution_v1") ?? "null"
			)?.observationId
	);
	await page.getByRole("button", { exact: true, name: "Compare" }).click();
	await page.getByRole("button", { exact: true, name: "Campaign" }).click();
	await expect
		.poll(
			async () =>
				await page.evaluate(
					() =>
						JSON.parse(
							localStorage.getItem("spendly_analytics_attribution_v1") ?? "null"
						)?.observationId
				)
		)
		.not.toBe(firstObservation);
	expect(
		events().filter((event) => event.event === "landing_viewed")
	).toHaveLength(1);
	const allowed = new Set([
		"token",
		"distinct_id",
		"$ip",
		"$geoip_disable",
		"source",
		"schema_version",
		"$session_id",
		"entry_page",
		"first_utm_source",
		"first_utm_medium",
		"first_utm_campaign",
		"latest_utm_source",
		"latest_utm_medium",
		"latest_utm_campaign",
	]);
	for (const event of events()) {
		for (const key of Object.keys(event.properties)) {
			expect(allowed.has(key), key).toBe(true);
		}
		expect(JSON.stringify(event)).not.toMatch(PRIVATE_PAYLOAD);
	}
	await page
		.getByRole("button", { exact: true, name: "Privacy preferences" })
		.click();
	await keyboardChoice(page, "No thanks");
	await expect(page.getByRole("status")).toHaveText("Browser measurement: off");
	const count = requests.length;
	await page.getByRole("button", { name: "Open expense form" }).click();
	await page.getByRole("button", { exact: true, name: "Compare" }).click();
	await page.waitForTimeout(700);
	expect(requests).toHaveLength(count);
	expect(await optionalStorage(page)).toEqual({
		cookies: "",
		local: [],
		session: [],
	});
});

test("keyboard-only preference toggle grants and rejects measurement", async ({
	page,
}) => {
	const requests = await isolate(page);
	await page.goto("/");
	// The prompt only asks yes or no; the toggles are behind the page's own button.
	await waitUntilFocused(consentPrompt(page));
	await page
		.getByRole("button", { exact: true, name: "Privacy preferences" })
		.focus();
	await page.keyboard.press("Enter");
	await expect(
		page.getByRole("dialog", {
			exact: true,
			name: "Privacy preferences",
		})
	).toBeVisible();
	// CookieConsent restores focus after its modal transition.
	await page.waitForTimeout(400);
	const measurement = page.locator('#cc-main input[value="measurement"]');
	await measurement.focus();
	await expect(measurement).toBeFocused();
	await page.keyboard.press("Space");
	await expect(measurement).toBeChecked();
	await keyboardChoice(page, "Save");
	await expect.poll(() => requests.length).toBeGreaterThan(0);
	await page
		.getByRole("button", { exact: true, name: "Privacy preferences" })
		.focus();
	await page.keyboard.press("Enter");
	await expect(
		page.getByRole("dialog", {
			exact: true,
			name: "Privacy preferences",
		})
	).toBeVisible();
	await page.waitForTimeout(400);
	await measurement.focus();
	await expect(measurement).toBeChecked();
	await page.keyboard.press("Space");
	await expect(measurement).not.toBeChecked();
	await keyboardChoice(page, "Save");
	await expect(page.getByRole("status")).toHaveText("Browser measurement: off");
	const count = requests.length;
	await page.getByRole("button", { name: "Open expense form" }).click();
	await page.waitForTimeout(500);
	expect(requests).toHaveLength(count);
});

test("withdrawal aborts an already pending SDK fetch and prevents retries", async ({
	page,
}) => {
	await isolate(page);
	let dispatched = 0;
	let failed = 0;
	page.on("requestfailed", (request) => {
		if (request.url().includes("posthog.com")) {
			failed += 1;
		}
	});
	await page.route("**/*.posthog.com/**", async (route) => {
		dispatched += 1;
		await new Promise((resolve) => setTimeout(resolve, 1500));
		await route.fulfill({ body: "{}", status: 200 }).catch(() => {
			/* Fetch already aborted. */
		});
	});
	await page.goto("/");
	await keyboardChoice(page, "Share usage");
	await page.getByRole("button", { name: "Open expense form" }).click();
	await expect.poll(() => dispatched).toBeGreaterThan(0);
	await page
		.getByRole("button", { exact: true, name: "Privacy preferences" })
		.click();
	await keyboardChoice(page, "No thanks");
	await expect.poll(() => failed).toBeGreaterThan(0);
	const count = dispatched;
	await page.waitForTimeout(1800);
	expect(dispatched).toBe(count);
});
