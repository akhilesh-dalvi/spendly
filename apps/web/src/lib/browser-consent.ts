import {
	ANALYTICS_NOTICE_VERSION,
	BROWSER_CONSENT_MONTHS,
	shiftUtcMonths,
} from "@spendly/backend/convex/domain/analyticsPolicy";
import {
	acceptCategory,
	hide,
	hidePreferences,
	reset,
	run,
	showPreferences,
} from "vanilla-cookieconsent";

export const BROWSER_CONSENT_KEY = "spendly_measurement_consent";
const DAY_MS = 86_400_000;
const listeners = new Set<() => void>();
let initialization: Promise<void> | undefined;
let locallyWithdrawn = false;
let choiceGeneration = 0;

export function measurementAllowed(
	raw: string | null,
	now = Date.now()
): boolean {
	if (!raw) {
		return false;
	}
	try {
		const value: unknown = JSON.parse(raw);
		return (
			typeof value === "object" &&
			value !== null &&
			"revision" in value &&
			value.revision === Number(ANALYTICS_NOTICE_VERSION) &&
			"expirationTime" in value &&
			typeof value.expirationTime === "number" &&
			value.expirationTime > now &&
			"categories" in value &&
			Array.isArray(value.categories) &&
			value.categories.includes("measurement")
		);
	} catch {
		return false;
	}
}

export function readBrowserMeasurement(): boolean {
	if (locallyWithdrawn) {
		return false;
	}
	try {
		return measurementAllowed(localStorage.getItem(BROWSER_CONSENT_KEY));
	} catch {
		return false;
	}
}

function notify() {
	for (const listener of listeners) {
		listener();
	}
}

export function subscribeBrowserMeasurement(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/** Never manages vendor scripts or clears unrelated application storage. */
export async function initializeBrowserConsent(autoShow = true): Promise<void> {
	if (initialization) {
		await initialization;
		return;
	}
	initialization = run({
		autoClearCookies: false,
		autoShow,
		categories: {
			measurement: { enabled: false },
			necessary: { enabled: true, readOnly: true },
		},
		cookie: {
			expiresAfterDays: () => {
				const now = Date.now();
				return (shiftUtcMonths(now, BROWSER_CONSENT_MONTHS) - now) / DAY_MS;
			},
			name: BROWSER_CONSENT_KEY,
			useLocalStorage: true,
		},
		guiOptions: {
			consentModal: {
				equalWeightButtons: true,
				layout: "box",
				position: "bottom right",
			},
			preferencesModal: { equalWeightButtons: true, layout: "box" },
		},
		hideFromBots: false,
		language: {
			default: "en",
			translations: {
				en: {
					consentModal: {
						acceptAllBtn: "Allow browser analytics",
						acceptNecessaryBtn: "Reject browser analytics",
						description:
							'Allow PostHog analytics to help improve Spendly. This browser choice is separate from signed-in analytics settings. We do not collect expense amounts, balances, notes, names, or raw URLs. Rejecting analytics does not affect expense tracking. <a href="/privacy">Privacy notice</a>.',
						showPreferencesBtn: "Preferences",
						title: "Optional product analytics",
					},
					preferencesModal: {
						acceptAllBtn: "Allow browser analytics",
						acceptNecessaryBtn: "Reject browser analytics",
						closeIconLabel: "Close preferences",
						savePreferencesBtn: "Save preferences",
						sections: [
							{
								description:
									'Authentication, application preferences, and remembering this privacy choice. Restricted error monitoring is separate from optional analytics. <a href="/privacy">Privacy notice</a>.',
								linkedCategory: "necessary",
								title: "Necessary storage",
							},
							{
								description:
									'Optional EU PostHog product analytics with a fixed six-month browser choice. No tracking after rejection. Signed-in activity additionally requires a separate preference in Settings, covering web, CLI, and agents. Withdrawal is not deletion; dispatched requests cannot be recalled. <a href="/privacy">Privacy notice</a>.',
								linkedCategory: "measurement",
								title: "Product measurement",
							},
						],
						title: "Browser privacy preferences",
					},
				},
			},
		},
		manageScriptTags: false,
		mode: "opt-in",
		onChange: ({ cookie }) => {
			locallyWithdrawn = !cookie.categories.includes("measurement");
			notify();
		},
		onConsent: notify,
		onFirstConsent: ({ cookie }) => {
			locallyWithdrawn = !cookie.categories.includes("measurement");
			notify();
		},
		revision: Number(ANALYTICS_NOTICE_VERSION),
	});
	try {
		await initialization;
		notify();
	} catch {
		initialization = undefined;
		notify();
	}
}

export async function showBrowserPreferences(): Promise<void> {
	// Re-read changes from another tab, and re-prompt after expiry/revision changes.
	await initializeBrowserConsent();
	reset(false);
	initialization = undefined;
	await initializeBrowserConsent();
	showPreferences();
}

async function applyBrowserChoice(allowed: boolean): Promise<void> {
	choiceGeneration += 1;
	const generation = choiceGeneration;
	// Stop synchronously even if storage writes or library initialization fail.
	if (!allowed) {
		locallyWithdrawn = true;
		notify();
	}
	try {
		// The choice is already made: never flash the prompt, even if it was not shown.
		await initializeBrowserConsent(false);
		if (generation !== choiceGeneration) {
			return;
		}
		// Another tab may have changed storage while the library retained old state.
		reset(false);
		initialization = undefined;
		await initializeBrowserConsent(false);
		if (generation !== choiceGeneration) {
			return;
		}
		acceptCategory(allowed ? ["necessary", "measurement"] : []);
		hide();
		hidePreferences();
	} catch {
		// The local denial remains authoritative even if persistence is blocked.
	} finally {
		notify();
	}
}

export async function rejectBrowserMeasurement(): Promise<void> {
	await applyBrowserChoice(false);
}

export function watchBrowserConsent(): () => void {
	const onChoice = (event: MouseEvent) => {
		if (!(event.target instanceof Element)) {
			return;
		}
		const button = event.target.closest<HTMLButtonElement>(
			"#cc-main button[data-role]"
		);
		const role = button?.getAttribute("data-role");
		if (role !== "all" && role !== "necessary" && role !== "save") {
			return;
		}
		// Refresh before applying *every* library-owned choice, including an
		// unchanged rejection while another tab changed storage with the modal open.
		const selected = document.querySelector<HTMLInputElement>(
			'#cc-main input[value="measurement"]'
		);
		const allowed =
			role === "all" || (role === "save" && selected?.checked === true);
		event.preventDefault();
		event.stopImmediatePropagation();
		applyBrowserChoice(allowed).catch(() => notify());
	};
	document.addEventListener("click", onChoice, true);
	const onStorage = (event: StorageEvent) => {
		if (event.key === BROWSER_CONSENT_KEY || event.key === null) {
			notify();
		}
	};
	window.addEventListener("storage", onStorage);
	window.addEventListener("focus", notify);
	const interval = window.setInterval(notify, 10_000);
	return () => {
		document.removeEventListener("click", onChoice, true);
		window.removeEventListener("storage", onStorage);
		window.removeEventListener("focus", notify);
		window.clearInterval(interval);
	};
}
