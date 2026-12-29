# Browser privacy QA

Analytics uses `playwright.analytics.config.ts`; the default `test:browser`
command and `playwright.config.ts` remain dedicated to production browser smoke.
The isolated harness and explicitly gated staging suite are never selected there.

Run from the repository root:

```sh
pnpm --dir apps/web exec playwright install chromium
pnpm --dir apps/web test:analytics:browser
```

Pull requests run this suite in the required browser smoke job.

The local suite compiles the **actual** `AnalyticsConsentProvider`, consent,
attribution/session helpers, PostHog adapter, pinned PostHog SDK, and pinned
CookieConsent UI through Vite. Only routing, environment, Clerk and Convex
adapters are fixture replacements. This is not full Next.js/auth integration.
No populated env file is loaded. The fixed ingest token is deliberately invalid;
all PostHog requests are fulfilled by Playwright, other external requests are
blocked. Never point this fixture at a real ingest project.

Full Chromium/new headless mode, a normal browser user agent, and a QA-only
AutomationControlled launch flag let the real SDK exercise its normal-user
capture path rather than silently dropping bot events. Application bot filters
are unchanged. Tests require observable events after opt-in, inspect their
allowlisted payloads, and verify aborts and silence after withdrawal. A failed
opt-in request assertion is not a successful privacy check.

The separate strict staging command requires explicitly supplied disposable
accounts and a nonproduction origin whose hostname contains `staging` or
`preview` (localhost is also accepted):

```sh
SPENDLY_QA_ORIGIN=https://staging.example.test \
SPENDLY_QA_ALLOW_MUTATIONS=yes \
SPENDLY_QA_AUTH_STATE=/path/to/first-staging-state.json \
SPENDLY_QA_SECOND_AUTH_STATE=/path/to/second-staging-state.json \
SPENDLY_QA_CONVEX_URL="$STAGING_CONVEX_URL" \
SPENDLY_QA_CLI_TOKEN="$FIRST_ACCOUNT_STAGING_CLI_TOKEN" \
pnpm --dir apps/web test:analytics:browser:staging
```

Auth states must belong to different users. The CLI token must belong to the
first user. This suite withdraws the first user's analytics, checks the second
user's preference remains unchanged, replaces authentication in the first
browser context, and verifies the shared web/CLI consent backend contract. It
opens and cancels the erasure confirmation, **not** actual vendor erasure. UI
regression tests cover successful request submission, failed status watching,
blocked/pending/completed states, and account-bound confirmation. Browser
PostHog traffic is intercepted in staging too; no staging server is started.
Missing staging inputs fail configuration rather than skipping tests.

Do not use production users, production auth states, or production backend
credentials. Supply QA values in the command environment, not NEXT_PUBLIC_
configuration. No screenshots, videos or traces are recorded; failure output is
written to the OS temporary directory. Never commit auth state or tokens.
Deployment, private vendor deletion credentials, verified 12-month retention,
and live end-to-end vendor erasure remain manual release gates.
