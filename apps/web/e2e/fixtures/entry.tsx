// biome-ignore-all lint/performance/noJsxPropsBind: Isolated test-only routing fixtures do not need memoized handlers.
import { createRoot } from "react-dom/client";
import "vanilla-cookieconsent/dist/cookieconsent.css";
import {
	AnalyticsConsentProvider,
	useAnalyticsConsent,
} from "../../src/components/analytics-consent-provider";
import { PrivacyPreferencesButton } from "../../src/components/privacy-preferences-button";
import { navigate } from "./navigation";

function Controls() {
	const consent = useAnalyticsConsent();
	return (
		<main>
			<h1>Actual Spendly consent provider, CookieConsent and PostHog SDK</h1>
			<output>
				Browser measurement: {consent.browserAllowed ? "allowed" : "off"}
			</output>
			<button onClick={() => navigate("/")} type="button">
				Landing
			</button>
			<button onClick={() => navigate("/compare")} type="button">
				Compare
			</button>
			<button
				onClick={() =>
					navigate("/?utm_source=github&utm_medium=profile&utm_campaign=bio")
				}
				type="button"
			>
				Campaign
			</button>
			<button
				onClick={() => consent.capture("expense_form_opened")}
				type="button"
			>
				Open expense form
			</button>
			<PrivacyPreferencesButton />
		</main>
	);
}
const container = document.getElementById("root");
if (!container) {
	throw new Error("Fixture root missing");
}
createRoot(container).render(
	<AnalyticsConsentProvider>
		<Controls />
	</AnalyticsConsentProvider>
);
