# Feature: Privacy-first product analytics

**Status:** in progress

This is an implementation proposal, not shipped behavior. Delete this file when
the feature ships; preserve enduring decisions in the appropriate documentation.

## Goal

Understand which distribution channels bring people to Spendly, whether they
record their first expense, and whether they keep recording expenses. Use
PostHog product analytics, funnels, and retention without collecting financial
payloads or tracking people who have not opted in.

## Agreed scope and definitions

- **Activation:** a user's first successful expense creation. Onboarding
  completion is a separate milestone, not activation.
- **Primary retention:** weekly expense-recording retention, including successful
  web, CLI, and agent operations, segmented by `web`, `cli`, `cli_agent`, and `mcp`.
- **Secondary engagement:** weekly web visits. Do not interpret this as total
  engagement across CLI and agents.
- **First-touch acquisition:** the first valid tagged acquisition touch observed
  with consent. Preserve it rather than overwrite it on later visits.
- **Latest tagged touch:** the most recent valid tagged touch observed with
  consent. Direct or untagged visits do not overwrite it.
- **Unattributed:** no known valid attribution; never guess a social platform.
- **Consent:** explicit opt-in. Unknown, denied, withdrawn, or stale consent must
  block collection. Apply the policy globally, not just in selected countries.

In scope: product analytics, onboarding and activation funnels, weekly retention,
UTM attribution, consent UI, and backend consent enforcement.

Out of scope: replay, autocapture, advertising pixels, experiments, feature flags,
warehouse/table exports, AI observability, and replacing Sentry. UTM attribution
alone does not require X or Meta pixels or a marketing-consent category.

## Distribution links and attribution

Use only allowlisted `utm_source`, `utm_medium`, and `utm_campaign` values. Reject
unknown values instead of forwarding arbitrary strings. Exclude `utm_term` and
`utm_content`; never send full URLs, query strings, or full referrers.

| Placement | Source | Medium | Campaign |
| --- | --- | --- | --- |
| GitHub bio | `github` | `profile` | `bio` |
| Instagram bio | `instagram` | `profile` | `bio` |
| X bio | `x` | `profile` | `bio` |
| YouTube channel page | `youtube` | `profile` | `bio` |
| Instagram launch story | `instagram` | `social` | `launch` |
| X launch post | `x` | `social` | `launch` |
| YouTube launch video description | `youtube` | `social` | `launch` |
| Later Instagram story | `instagram` | `social` | `post` |
| Later X post | `x` | `social` | `post` |
| Later YouTube video description | `youtube` | `social` | `post` |

Example:

```text
https://spendly.akhileshdalvi.com/?utm_source=github&utm_medium=profile&utm_campaign=bio
```

These are the approved campaign tuples. Values are case-sensitive; all
three parameters must occur exactly once and match one complete tuple. Reject
missing, duplicate, empty, differently cased, oversized, or unknown combinations.
Ignore unrelated parameters without forwarding them. Add intentional campaign
values for later posts rather than arbitrary post text.
Links can be shared or copied: attribution describes the link used, not proof of
which app a visitor was using. Stripped UTMs remain unattributed.

Before consent, do not persist attribution in cookies, browser storage, Convex,
or PostHog. At consent time, process only allowlisted parameters still available
on the current page. Do not reconstruct earlier browsing or replay pre-consent
events. Accept attribution loss when someone navigates before opting in.

Preserve consented anonymous attribution through sign-in only when measurement
consent and the user analytics preference permit identity linking. Do not merge analytics
identities across account changes. Resolve multi-device first/latest ordering
using documented timestamps and deterministic rules during implementation.

## Consent model

Keep browser measurement consent distinct from the signed-in user's analytics
preference. In UI copy, call the latter a **user analytics preference**, avoiding
confusion with Spendly's financial accounts.

- Browser capture requires local measurement consent and, when signed in, a
  current granted user analytics preference.
- Backend capture requires a current granted user analytics preference. Clearly
  disclose that it covers successful web, CLI, and agent operations.
- A browser grant must not silently opt a signed-in user into cross-surface
  analytics without that disclosure and explicit choice.
- The Help improve Spendly switch in Settings is one explicit choice for both: turning
  it on grants the user preference and then this browser's measurement, turning it
  off withdraws both. Settings says so when this browser's choice differs.
- The last setup screen asks the same question once, with equal yes and no buttons.
  Either answer covers the account and this browser. It is skipped when the account
  or this browser already answered the current notice, and ignoring it shares nothing.
- Derive preference ownership from authenticated Clerk/Convex identity. Clients
  cannot grant consent or send events on behalf of another user.
- Unknown state, policy-version mismatch, and failed synchronization fail closed
  for analytics, never for expense tracking.
- Withdrawal stops future backend collection and active browser collection;
  clear analytics identifiers/attribution as appropriate. Other connected
  browsers must observe the updated preference.
- Recheck consent before queued event delivery so withdrawn users' queued events
  do not leave Spendly. Verify this with the chosen PostHog delivery mechanism.
- Withdrawal and deletion are different operations. Define how already-collected
  data is deleted, including attribution, identity links, and account deletion.
- Consent storage needed to remember a choice is distinct from analytics storage.
  Minimize audit data and define its retention separately.

The implementation must provide accessible accept, reject, and preferences
controls, plus a persistent way to change the choice. No pre-consent queues,
retroactive activation events, or cookieless capture after denial.

## Selected consent architecture

Use **CookieConsent + a Spendly-owned Convex consent module + one consent-gated
PostHog adapter**. Provider selection is settled; implementation remains pending.
No hosted consent service, separate database, or third-party consent ledger is
required. CookieConsent is free and MIT-licensed; Convex usage costs and
responsibility for consent correctness remain with Spendly.

### CookieConsent: browser choice and preferences

Use `vanilla-cookieconsent` for accessible accept, reject, and preferences UI,
opt-in categories, and remembering the browser's explicit measurement choice.
Provide a persistent preferences entry point. Necessary authentication and
application storage must remain separate from optional analytics; withdrawal
must not delete Clerk cookies or sign the user out.

CookieConsent is the browser consent source of truth, not PostHog's opt-in state.
A local grant does not silently grant cross-surface analytics for a signed-in
user. Synchronize the separately disclosed user preference with Convex.

### Convex consent module: user preference and enforcement

Implement a narrow, authenticated module for recording decisions, checking
current permission, and withdrawing consent. Keep current state and a minimal
change history with purpose, decision, notice version, and server timestamp.
Derive the subject from authenticated identity; never trust a caller-supplied
user ID. Do not collect IP addresses or user-agent strings merely for auditing.

Backend capture and queued delivery must check the current user analytics
preference. Expose the preference reactively so connected browsers observe
withdrawal. Define history retention and deletion explicitly; keeping a record
of consent does not itself establish legal compliance.

### One consent-gated PostHog adapter

Centralize browser SDK initialization, identity changes, capture, and withdrawal
in one adapter. Load and initialize PostHog only after the required consent is
resolved and granted. Disable autocapture, replay, automatic unsanitized page
capture, and cookieless tracking after rejection. Guard explicit event capture
and identification using current effective consent.

Subscribe to browser choice changes and authenticated user preference updates.
On withdrawal, stop capture and clear analytics identifiers and attribution
without removing necessary application storage. Do not treat switching to
memory persistence as stopping capture. Account switching and SDK reset must
not accidentally restore collection; re-evaluate consent before resuming.

Keep backend event delivery behind the same policy and property-allowlisted
capture boundary, with its own server-side consent check. Do not let individual
components or mutations bypass the adapter/module boundary. Pin SDK APIs and
test the entire grant, denial, withdrawal, and re-grant lifecycle.

## Stack integration boundaries

- Web: Next.js 16 / React 19; extend the existing provider tree and browser
  instrumentation without replacing Sentry. Defer PostHog initialization until
  consent is resolved and granted.
- Backend: the official `@posthog/convex` component requires Convex >=1.39;
  the current web/backend lockfile resolves 1.34.1. Upgrade and verify the shared
  dependency before adopting the component. CLI's separate 1.45.0 pin does not
  upgrade the backend.
- Clerk: use one stable pseudonymous analytics identity for consented browser
  and backend events. Reset on logout/account switch; no emails or names.
- CLI: do not add a telemetry SDK initially. Record consented successful backend
  operations using the existing action-source vocabulary.
- Environment: validate optional production settings in `packages/env`; update
  workspace examples and Turbo inputs. Keep private credentials server-only.
- Analytics availability must never determine whether financial operations work.
  Event scheduling/enqueue failures must not roll back an expense operation.

## Proposed event contract and dashboards

Use a typed, property-allowlisted capture boundary. Backend events represent
committed outcomes; browser events represent interactions. Never count browser
and backend success events as two expense creations. Define delivery IDs and
retry deduplication before using event counts as metrics.

| Event | Origin | Purpose |
| --- | --- | --- |
| `landing_viewed` | Browser, consented | Tagged acquisition entry |
| `onboarding_started` | Browser, consented | Entry and chosen onboarding path |
| `onboarding_step_completed` | Backend | Drop-offs by known step enum |
| `onboarding_completed` | Backend | Setup milestone |
| `expense_form_opened` | Browser, consented | Web form engagement |
| `expense_created` | Backend | Activation and recording retention |
| `comparison_viewed` | Browser, consented | Feature adoption |
| `app_visited` | Browser, consented | Secondary weekly web engagement |

Candidate properties: event schema version, action source, known onboarding
path/step enums, booleans such as `has_account`/`has_tags`, and validated
attribution. Do not send amounts, balances, notes, merchant names, or user-entered
account/category/tag/cycle names. Review SDK-added properties, IP handling,
URLs/referrers, and persistence as well as application payloads.

Dashboards:

1. Consented tagged landing -> onboarding -> first successful expense, broken
   down by first-touch source/medium/campaign.
2. Onboarding drop-off by step and free/planning path.
3. Weekly expense-recording retention and active recorders, segmented by source.
4. Latest tagged touch alongside activation; report separately from acquisition.
5. Weekly web visits and comparison adoption.

For existing users, a first *observed* expense is not necessarily their first
expense. Do not label them newly activated or backfill pre-consent events.
All dashboards describe the observed opted-in population, not all Spendly users.

## Approved measurement and privacy contracts

- Use PostHog EU. Configure event retention to 12 months and verify the setting
  is enforceable on the selected plan before enabling production collection.
- Consent history expires after 12 calendar months, using server timestamps and
  UTC month-end clamping. Retain the current preference separately so pruning
  history cannot turn a denied or withdrawn choice into an unknown grant.
- Browser consent expires after six calendar months and must be requested again.
  A user grant remains subject to the current notice version; it does not bypass
  browser expiry. Changed notices invalidate older grants.
- Withdrawal stops future collection. Account deletion must also delete linked
  PostHog data, identities, attribution, and local user consent records. Implement
  a retryable deletion workflow before enabling production collection; an
  external deletion failure must not silently leave untracked residual data.
- Retention cohorts start with genuine expense-recording activation. Weeks run
  Monday 00:00 through the following Monday 00:00 UTC, using an exclusive end.
  Existing users belong to a separately labeled observed-recording cohort, not
  a new-activation cohort.
- Acquisition-to-activation conversion uses a seven-day ordered funnel. Show
  optional onboarding steps separately; skipped planning/account setup must not
  be counted as required steps that block activation.
- Activation is a durable first-successful-creation milestone, never a count of
  current expenses. Concurrent creations produce one milestone. Deleting and
  recreating expenses cannot reactivate a user. No pre-consent backfill.
- Deduplicate backend events by operation, including CLI retries. Count web app
  visits once per consented session; define session expiration consistently with
  PostHog before wiring browser events. Explicit interactions remain separate
  events, with safeguards against effect-driven duplicate captures.
- Link anonymous attribution at sign-in only when both browser consent and the
  user analytics preference permit it. First touch remains fixed; latest touch
  follows the newest valid tagged observation. Use server-accepted observation
  timestamps and a deterministic tie-breaker across devices, not arbitrary
  caller timestamps. Never transfer attribution across signed-in users.
- Use short, honest consent copy: say what is shared ("which features you use"),
  why, and that it never includes amounts, balances, notes, or names. Never claim
  it is anonymous or that Spendly cannot see amounts. Keep the yes and no buttons
  equal in size and color, and never guilt people into sharing. Distinguish the
  user preference from a browser-only choice in the UI.
- Keep `/privacy` in plain language and true to the code: what Spendly keeps and
  why, each service that handles it, analytics, AI agents, and both ways to
  delete data.
  Update the page and its "Last updated" date with any change to those facts.

## Remaining integration details

These are implementation prerequisites, not an open consent-provider choice:

- Verify PostHog retention settings, deletion APIs, required server-only
  credentials, and session expiration behavior against the installed SDK/plan.
- Define and test anonymous-to-user synchronization, timestamp tie-breaking,
  disconnected-device revocation, and queued-event consent rechecks.
- Choose a backend delivery mechanism that preserves expense success despite
  enqueue failures; verify deduplication and delivery completeness expectations.

## Implementation checklist

This is the execution checklist for this in-flight spec, not a second backlog.
Resolve the open decisions above before implementing the behavior they affect.
Record the final implementation and verification in its pull request.

### 1. Resolve measurement and privacy contracts

- [x] Approve PostHog EU, 12-month event/history retention, six-month browser
  expiry, withdrawal behavior, and linked deletion on account deletion. Vendor
  settings and the implemented deletion workflow still need live verification.
- [x] Define activation-based retention, Monday-start UTC weeks, and a seven-day
  ordered conversion funnel. Label existing-user observations separately and
  distinguish first-touch from latest-touch breakdowns.
- [x] Define activation for existing users, concurrent first creations, expense
  deletion/recreation, and consent granted after prior expense activity. Use a
  durable first-creation milestone rather than current expense count; never
  reconstruct pre-consent activity as newly observed activation.
- [x] Specify event names, per-event property allowlists, deduplication IDs,
  schema version, and browser visit/interaction counting rules. Prevent duplicate
  captures from React effects, route changes, and backend retries.
- [x] Approve notice text, UTM tuples, preference expiry/re-prompt behavior, and
  consent requirements for anonymous attribution linking. Do not attach
  attribution collected by one signed-in user to another user sharing a browser.
  Device conflict ordering still requires implementation verification.

### 2. Prepare dependencies and configuration

- [x] Add pinned/reviewed CookieConsent and PostHog browser dependencies to the
  web workspace, respecting pnpm's release-age policy.
- [x] Choose direct HTTP ingestion behind a Spendly-owned transactional outbox
  rather than installing the official component. No shared Convex upgrade is
  needed for this mechanism; revisit the version prerequisite if adopting the
  component later.
- [x] Implement backend delivery with consent-generation rechecks, stable retry
  UUIDs, leases, bounded retries/expiry, and advisory scheduling isolated from
  financial failures. Local regression verification is recorded below; vendor
  ingestion/deduplication still requires a controlled deployment check.
- [x] Add validated optional PostHog project token and explicit enable flag;
  update workspace env examples and Turbo configuration. EU hosts are fixed in
  the adapter. No private credentials in browser settings. Off by default in
  every environment, including production.
- [ ] Configure usage limits/alerts and an analytics kill switch. Verify any CSP
  changes against the actual hosts used; a proxy is optional, not a consent
  bypass or a reason to defeat user blocking.

### 3. Build consent storage and UI

- [x] Implement authenticated Convex read, record, and withdraw operations with
  current state, minimal decision history, policy version, and server timestamps.
  Repeated identical saves do not create duplicate history. Bounded scheduled
  pruning expires audit records while preserving the current preference.
- [x] Mount CookieConsent once; provide equally weighted accept/reject controls
  and persistent preferences access. Keep necessary and measurement categories
  separate. Do not introduce marketing scripts.
- [x] Implement clearly disclosed signed-in analytics settings covering web,
  CLI, and agents; do not infer this preference from a browser-only grant.
- [x] Synchronize local choice across tabs and user preference across connected
  devices. On unresolved/sync-error state, pause analytics, not application use.
- [x] Implement authenticated `spendly analytics status` and `withdraw`, including
  human/JSON output, safe failures, tests and docs. No CLI grant or SDK.

### 4. Implement attribution and the PostHog boundary

- [x] Build a strict UTM tuple parser: define duplicate/missing parameter handling,
  casing, length limits, and allowed combinations. Unknown or malformed values
  must not become arbitrary event properties.
- [x] Store first/latest attribution only after consent. Preserve latest tagged
  touch on direct visits; test expired/cleared attribution and stripped UTMs.
- [x] Implement one lazy browser adapter with consent-gated initialization,
  identification, capture, logout/account-switch isolation, and withdrawal.
- [x] Disable default autocapture, replay, surveys, automatic page capture, and
  cookieless capture. Sanitize or suppress SDK-added URL/referrer/person/location
  properties, including default UTM capture; audit emitted payloads.
- [x] Instrument the proposed browser interactions and committed backend outcomes
  through the allowlisted boundaries, using `web`, `cli`, and `cli_agent`.
- [x] Gate backend enqueue and delivery on current valid consent. Discard denied,
  withdrawn, stale, or deleted-user jobs and deduplicate delivery retries. Never
  put financial payloads in jobs, logs, or failure reports.
- [x] Document the withdrawal boundary: requests already sent cannot be recalled,
  disconnected browsers cannot observe remote changes instantly, and delivery
  races need a defined ordering. Bound stale grants/recheck on reconnect and
  define deletion separately; do not promise instantaneous global revocation.
- [x] Verify scheduling/analytics failure cannot roll back or block an expense,
  transfer, or onboarding operation. Reactive queries must not emit usage events.

### 5. Verify behavior before rollout

- [x] Unit-test consent transitions, ownership, policy-version staleness, UTM
  parsing, property filtering, first-creation detection, and deduplication.
- [x] Integration-test committed versus failed/rolled-back operations, queued
  events followed by withdrawal/deletion, retries, concurrency, and outages.
- [ ] Browser-test pending, accept, reject, withdraw, re-grant, reload, navigation,
  sign-in, logout, account switching, and multiple tabs/devices. Assert network
  silence before consent and after local withdrawal, not only hidden banners.
- [ ] Verify keyboard/mobile accessibility; withdrawal preserves Clerk sessions
  and necessary storage. Test blocked SDK requests and failed Convex consent sync.
- [ ] Inspect real outbound payloads, storage, and SDK behavior for sensitive
  values. Verify existing Sentry privacy tests still pass.
- [x] Run affected workspace tests, typechecks, lint, dependency/Knip checks, and
  a production build; record the commands actually run in the pull request.

### 6. Launch and operationalize

- [ ] Create the five dashboards with approved cohort/funnel definitions; verify
  one consented journey and source breakdown using controlled test data.
- [ ] Publish the privacy notice, analytics settings guidance, and tagged bio/post
  links. Verify GitHub, Instagram, and X destination links preserve their tags.
- [ ] Enable production capture only after privacy tests pass. Monitor delivery
  failures and costs with sanitized diagnostics; exercise the kill switch.
- [x] Implement analytics-only and signature-verified Clerk account erasure, plus
  operational support/retention guidance in `docs/analytics-operations.md`.
- [ ] Verify deployed erasure and vendor retention before production. Remove this
  temporary spec when shipped; keep enduring guidance and tests authoritative.

## Acceptance criteria for the eventual implementation

- No PostHog requests, events, or identifiers before consent or after denial.
- No persistent pre-consent UTM capture or retrospective event backfill.
- Tagged visits preserve first touch and update latest touch; direct visits do
  not overwrite them; invalid tags and stripped links remain unattributed.
- Sign-in, logout, account switching, multiple tabs/devices, consent withdrawal,
  CLI operations, stale policy, queued delivery, and sync failures are tested.
- Activation counts a genuinely first committed expense once; existing-user
  observations and retries do not falsely inflate activation.
- Financial/private payloads cannot escape through custom or SDK-added fields.
- Analytics failures do not break core tracking; local/preview capture is off
  by default; Sentry privacy boundaries remain unchanged.
- Consent UI and notices describe cross-surface collection and can be revisited.

## Current implementation boundary

The first implementation slice adds the Convex consent module, current/history
schema, bounded audit-history pruning, and shared policy/UTM parsing helpers.
Unknown and stale grants fail closed; decisions are scoped to authenticated users.

Tests cover consent ownership, notice staleness, denial/withdrawal/re-grant,
idempotent saves, minimal server-timestamped audit records, history expiry, strict
campaign tuples, and calendar-month expiry calculations.

The second slice adds the CookieConsent banner and persistent preferences entry
point, a signed-in Settings card, and the lazy PostHog adapter. Browser and user
choices remain separate. Consent query errors are contained by an imperative
subscription, not thrown through the application tree. Disconnected signed-in
clients pause analytics; responses for another identity cannot enable capture.

CookieConsent uses dedicated necessary consent storage with calendar-month expiry
and revision checks. Withdrawal refreshes stale cross-tab library state before
saving rejection, including the library's own buttons when another tab changes
consent with the modal open. Choice application uses the pinned library's
`data-role` button hooks and is covered by a real-DOM regression test. Newer
choices supersede pending older ones; a synchronous local-denial override keeps
this tab off even when storage writes fail. Failed server withdrawal is reported honestly: other
devices and CLI consent may remain granted until the user retries.

The adapter uses separate anonymous/user persistence namespaces, a payload
allowlist, no automatic capture, and fresh SDK/transport instances across identity
changes or re-grants. An AbortSignal is forwarded through the pinned SDK's
`fetch_options` and aborted before cleanup; beacon and batching are disabled.
SDK typing is narrower than its runtime fetch forwarding, so installed-SDK
regression tests verify this behavior. Requests already received cannot be
recalled. Public project tokens are retained in event properties because the
SDK requires them for ingestion; authentication secrets are never included.

Verified locally: 35 web tests (including real CookieConsent/PostHog integration
under jsdom with intercepted fetch), all 56 backend tests, affected typechecks,
scoped Biome checks, Knip, and `git diff --check`. Tests exercise query failure/
recovery, identity isolation, stale cross-tab withdrawal, blocked storage writes,
SDK initialization races, and fetch signal propagation. This is not a full
Next.js/Clerk/Convex end-to-end browser test or a production build.

The third slice adds consented browser attribution/linking, explicit browser
interactions, committed backend outcomes, and backend delivery. Its contracts
and verification are recorded below. The fourth slice adds account/vendor erasure,
CLI preference commands, privacy guidance, browser QA and dashboard/setup tooling.
Deployment, external setup and live end-to-end privacy verification remain gates.

`NEXT_PUBLIC_POSTHOG_ENABLED` defaults off; `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN`
is optional and must belong to a PostHog EU project. Preference management and
erasure remain available when capture is disabled. Deploy the schema/functions and
complete the remaining privacy/retention/deletion checks before setting the
flag to true in production. No deployment or external configuration was changed.

Standard Convex codegen requires a configured deployment, which this worktree
lacks. API declarations were generated using the installed Convex API template;
run deployment-aware codegen when configuring the backend. No deployed schema
changes or external PostHog project settings were made.

## Third-slice delivery and attribution contract

The backend uses PostHog's documented EU HTTP ingestion endpoint, not the
`@posthog/convex` component. Set `POSTHOG_ENABLED=true` and
`POSTHOG_PROJECT_TOKEN` **on the Convex deployment** to enable backend enqueue and
delivery. Backend and browser switches are independent; disable both to stop all
surfaces. Missing tokens and flags other than exact `true` fail closed. No new
backend dependency or Convex upgrade is required by this transport.

Only committed outcomes schedule work: `expense_created`, `expense_updated`,
`expense_deleted`, `account_created`, `transfer_created`,
`onboarding_step_completed`, and `onboarding_completed`. The shared expense and
account operation paths serve web, CLI, and CLI agents; CLI idempotent retries do
not repeat commits. All events carry `schema_version=1`, source, and an
`existing_user` boolean. Expense creation adds only `has_account`, `has_category`,
`has_tags`, and `is_activation`. Onboarding allows fixed path/step/account-status
enums. Valid first/latest campaign tuples are expanded into
`first_utm_*`/`latest_utm_*` properties; all other inputs are excluded at dispatch.
Ingestion adds only the pseudonymous Clerk subject, stable UUID, server outcome
timestamp, public project token, and explicit geolocation suppression. Resource
IDs, financial values, notes, names, URLs, and arbitrary error/response bodies
are not sent.

Newly created users have an operational expense-history version and a durable
first-creation timestamp. The timestamp is committed even when analytics is
unconsented or disabled, solely to avoid later falsely reporting activation.
Deleting/recreating an expense cannot reactivate a user; concurrent first
creations serialize on that user document. Users predating this marker are
conservatively `existing_user=true` and never reconstructed as new activations.
Activation cohorts filter `expense_created` by `is_activation=true`; no extra
success event doubles the expense count. A first creation whose advisory enqueue
fails may lose its activation observation; it is never backfilled later.

The scheduler receives only an opaque deduplication key and allowlisted outcome
flags, rebuilt by the shared boundary before scheduling as well as before HTTP. Initial scheduling is best effort and caught: analytics outages must not
fail financial operations. Once an outbox row exists, a minute sweeper recovers
pending jobs and abandoned 60-second leases. Jobs expire after 24 hours; both
terminal rows and retry deduplication records are pruned. Up to five attempts
reuse one persisted ingestion UUID and the original outcome timestamp. Fetch
has a ten-second abort deadline; ambiguous failures, 408/429, and server errors
retry, while other HTTP errors discard. A successful response requires the
vendor's successful HTTP status, without assuming a JSON acknowledgement shape.
HTTP acceptance is not proof that an event is already queryable, and this is not
an exactly-once delivery guarantee.
Validate vendor-side UUID deduplication and ingestion in a real EU project.

Permission is checked before scheduling, again at enqueue/claim, and once more
immediately before HTTP dispatch. Consent generations prevent old jobs becoming
valid after a withdraw/re-grant, even when server timestamps are identical.
Grants also require the subject and consent-generation snapshot observed at the
actual settings click, so an offline/delayed opt-in cannot overwrite a newer
withdrawal or apply to a switched account. Withdrawal remains possible without
accepting a notice or matching an old generation; the web UI binds its subject.
Withdrawal clears stored attribution synchronously and schedules bounded cleanup
of old-generation jobs and observation IDs. Old generations fail closed even if
cleanup scheduling fails. A request dispatched after the final check cannot be
recalled if withdrawal races it; neither server HTTP nor browser delivery offers
instantaneous global revocation. Deleted-user jobs cannot claim or dispatch.
The guard checks the Convex account-deletion/analytics-erasure markers as well as
user existence; it is not a live Clerk lookup. The signed Clerk deletion webhook
immediately marks the account inaccessible, then batch-erases consent/history,
financial/CLI/measurement records and queues verified vendor identity/event erasure.

Authenticated attribution import requires the current grant and an expected
subject matching authentication and the exact consent generation under which
it was observed. Late prior-generation requests cannot restore withdrawn
attribution after a re-grant. Only approved complete tuples and UUID observation
IDs are accepted. First touch is fixed until its twelve-calendar-
month expiry or withdrawal. Latest touch uses server-accepted observation time,
with lexical observation-ID ordering as the equal-millisecond tie-breaker.
Repeated observations do not rewrite latest touch. This orders server acceptance,
not delayed/offline devices' original wall-clock navigation times. The backend
copies currently stored, unexpired attribution when it creates an outbox row;
missing attribution stays absent rather than being retroactively guessed.

### Browser lifecycle and counting

Attribution is persisted only under the required permissions, with a fixed
six-calendar-month first-touch deadline. Signed observations carry their original
consent generation; reopening after a remote withdraw/re-grant cannot relabel old
tags with a new grant. Storage reads rebuild approved tuples and validate their
creation/deadline pair. Each real tagged page/query entry gets a new observation
UUID, even for an unchanged campaign; repeated effects share that entry's UUID.
Direct/invalid visits preserve unexpired latest tagged touch.

Ownership and identity handoff use a shared Web Lock, not a check-then-write
fallback. The SDK's consented anonymous UUID has a separately scoped, expiring
handoff record and is bootstrapped only into the first eligible account. Its
record is consumed before identify; another account/tab cannot reuse it. Untagged
consented visits use the same handoff and deadline, so direct visitors count in the
activation funnel; they carry no campaign and import no attribution. Auth
redirects/reloads can preserve an unclaimed anonymous identity. A pending first
account is deliberately reserved without persisting a new signed tracking ID:
reloading during that pending reservation discards attribution rather than risk
assigning it to someone else. Unknown preferences may retain earlier consented
anonymous attribution, but no signed tracking/import occurs before a grant.
Explicit denial, withdrawal, generation mismatch, or ownership change clears it.
Unsupported/blocked Web Locks fail closed for browser measurement; application
use and backend preference enforcement remain independent.

`landing_viewed` and `app_visited` count once per identity-scoped, tab-local
30-minute inactive visit, persisted in session storage only under permission.
Pointer/keyboard activity extends that visit; it does not fabricate comparison
or onboarding entries. `comparison_viewed` and `onboarding_started` represent
actual route entries, and `expense_form_opened` represents creation-form entries,
not edits. Duplicate effects are suppressed, while genuine repeated openings are
separate interactions. Entries consumed without permission/SDK readiness are
not replayed on grant. Product visit counting uses this tab-local definition;
do not assume it is identical to every SDK-generated session grouping.

Browser first/latest properties describe that browser's consented attribution
scope. Backend outcome properties use the authoritative signed-user attribution
across devices, ordered by server acceptance as described above. Dashboard
cohorts must use backend activation/source properties for global first-touch
breakdowns rather than treating a newly used browser's local first touch as a
user's global first touch.

Attribution import uses abortable direct Convex HTTP, current subject/generation
checks before and after token lookup, and `skipQueue: true`; it never enters the
reactive client's offline mutation queue. Permission loss aborts SDK and import
transports without waiting for another tab's lock. Signed browser bundles also
pause if the backend requires a notice version different from the one they show.

Enable flags remain off by default. Backend flags are checked at each delivery
stage; browser flags are build-time configuration and take effect when the new
bundle loads. Existing pages require reload or observed consent withdrawal to
stop; these flags alone are not an instantaneous remote browser kill switch.

### Third-slice local verification

- 90 web tests, 143 backend tests, and 224 CLI tests pass.
- Web, backend, environment, and CLI production/development TypeScript checks
  pass; scoped Biome, repository Knip, and `git diff --check` pass.
- Next.js production compilation/prerendering succeeds with command-local
  placeholder Convex/Clerk settings and analytics/Sentry transmission disabled.
  This is not a connected Clerk/Convex/PostHog deployment test.
- Tests include real CookieConsent/PostHog payloads and identity bridging,
  generation/notice mismatches, tagged reloads/query navigation, ownership locks,
  auth loading, expired metadata, blocked storage, transport cancellation,
  committed/rolled-back outcomes, CLI replay, durable activation, HTTP response
  variants, stalled-fetch abort, final-attempt leases, and multi-batch cleanup.

No deployment, production enablement, vendor settings, or GitHub issue changes
were made. Proper deployment-aware codegen, full network/device end-to-end QA,
vendor retention/deduplication validation, external dashboard setup, deployed
erasure verification and operational rollout checks remain outstanding. Later
fourth-slice implementation and verification supersede the local counts above.

## Fourth-slice implementation and local verification

Remaining application code is implemented; production rollout is still gated.
Analytics stays disabled by default. No deployment, vendor mutations, production
capture, GitHub issue changes or commits were performed.

- Analytics-only deletion preserves finances, blocks collection/grants while
  pending, erases linked local measurement/history, and requires vendor confirmation.
  Full account erasure starts from a signature-verified Clerk deletion webhook;
  it immediately blocks the observed deleted account, batch-purges every user-owned
  financial/CLI/measurement table and prevents stale-token bootstrap recreation.
- EU vendor erasure persists its UUID receipt before deletion, checks asynchronous
  event completion, profile absence and the owned canonical distinct-ID mapping.
  Remapped profiles continue erasure rather than falsely completing. Failures and
  unverified absence remain pending/blocked, with bounded retries and operator review.
  Minimal operational hashes/receipts and increasing consent generations are retained
  as disclosed in the privacy guidance; no financial data enters the erasure transport.
- Later explicit opt-in uses a fresh signed analytics identity outside the anonymous
  UUID handoff namespace. Browser and backend identity agree, and old consent work
  cannot revive. Account deletion does not rely solely on eventual user-row absence.
- Authenticated CLI inspection/withdrawal, public privacy guidance and settings
  deletion controls work independently of capture enablement. There is no CLI grant
  command or analytics SDK.
- Offline manifests and opt-in EU setup/staging tools cover five dashboards and
  14 insights. Real-library local browser QA and separately gated deployed staging
  journeys are repeatable; staging journeys were not executed.

Local verification: 102 web tests, 221 backend tests, 242 CLI tests and 14 mocked
operations tests pass. Four isolated real-browser tests pass; production compilation
and prerendering pass with command-local placeholder auth/deployment configuration
and analytics/Sentry transmission disabled. Web/backend/environment/CLI typechecks,
scoped Biome, Knip, frozen-lockfile installation and `git diff --check` pass.

Deployment-aware codegen, live Clerk/Convex/PostHog erasure and identity verification,
external dashboard creation, retention guarantees, billing alerts and privacy/rollout
approval remain operational prerequisites. See `docs/analytics-operations.md`.

## Master synchronization verification

The existing worktree was synchronized to `origin/master` at `d69d680` using an
include-untracked stash, fast-forward pull and stash restoration. Conflicts were
resolved without a feature commit or push; the original recovery stash is retained.

Master's dependency/security updates, coverage gates and browser smoke remain.
Analytics browser QA now uses `playwright.analytics.config.ts` and
`test:analytics:browser` / `test:analytics:browser:staging`, separately from smoke.
Account erasure also covers the new CLI cycle-deletion confirmation table;
ordinary E2E fixture reset refuses analytics-bearing users instead of bypassing
the privacy erasure workflow. Tests accommodate the newer Convex test library's
pinned transaction clock without downgrading it or relaxing measurement contracts.

Fresh verification after reconciliation: 622 web, 362 backend and 521 CLI tests;
all workspace coverage gates; 122 offline E2E-tooling and 14 mocked analytics
operations tests; 20 production browser-smoke and four isolated analytics browser
tests. Workspace typechecks, scoped Biome, Knip and `git diff --check` pass.
Production compilation/prerendering passes with placeholder public settings and
analytics/Sentry transmission disabled. At this pre-deployment checkpoint,
deployment-aware codegen, live staging and vendor mutations were still gated;
the subsequent isolated-staging evidence is recorded below. Production remains off.

## Isolated staging verification checkpoint

Production and shared E2E projects remain untouched. No feature commit or push;
the recovery stash is retained. Staging capture was enabled only for controlled
synthetic QA and has been returned to off on the latest protected Preview and
isolated backend. Privacy erasure work remains independent of capture enablement.

### Provisioned resources

- Clerk development-only **Spendly Analytics Staging**
  (identifiers recorded privately): `convex` JWT template, dedicated public
  PKCE CLI client, self-deletion, and a `user.deleted`-only webhook to the isolated
  backend. The generated signing secret is configured server-side. A genuine
  signed no-op was accepted and a forged signature rejected.
- Convex `spendly-analytics-staging`, reference `dev/analytics-staging`, in Ireland. Current schema/functions are
  deployed and deployment-aware codegen completed. The user-installed,
  project-restricted personal erasure key was confirmed by name without reading
  its value; actual workers subsequently performed person lookup and queued
  deletion for both tested erasure modes.
- Separate Vercel **spendly-analytics-staging**, access protection retained.
  The latest Preview is capture-off.
  Its staging-only, production-labelled bootstrap remains browser-capture off;
  the main `spendly-web` project was not modified.
- PostHog EU project **Spendly Analytics Staging**, UTC and IP
  anonymization configured, replay/autocapture and unrelated collection disabled.
  The plan rejected creation of another project, so the verified empty Default
  project was reused. No billing or plan change was made. The official MCP is
  pinned to this staging project; its local OAuth credential is not the backend
  erasure credential.

### Observed live evidence

- Five dashboards and 14 insights applied; repeated setup reports all 19 resources
  unchanged. All 14 queries execute successfully against live EU data. Compiler
  and normalization fixes are covered by operations regressions.
- Already-sent historical fixtures were observed from a private UUID journal after
  the first bounded poll timed out: ingestion, exact event/property allowlists,
  retry UUID deduplication, Monday-UTC recording boundaries, and activation-based
  follow-up retention passed. No fixture was replayed to obtain a passing result.
- Actual deployed browser traffic, not mocked ingestion: unknown/rejected consent
  stays silent; browser-local and signed-in grants remain distinct; another
  account does not inherit a grant. A genuinely owned, same-document anonymous
  journey linked to the signed-in person and imported the approved first-touch
  tuple before its first expense. Ambiguous pre-grant reload state remained
  unattributed instead of being imported into an account.
- Real staging PKCE CLI authentication, web/CLI/agent financial commits, and an
  idempotent CLI retry passed. Live backend events show the three expected sources
  and only the first committed expense as activation. Payloads contain no
  financial fields, raw URLs, names or notes. Person properties contain only a
  vendor creation UUID verified against an owned captured event, not person traits.
- Controlled loss of the real Convex WebSocket stops capture despite a cached
  grant; reconnect restores the live preference. Real CLI withdrawal reaches the
  open browser, stops measurement, and leaves web and agent expense tracking
  functional. The isolated backend kill-switch drill committed an expense without
  creating its analytics outbox record and restored the flag before further QA.
- Analytics-only deletion was accepted while expenses and Clerk authentication
  remained intact. Both UI and server reject new grants while erasure is pending.
  Real deletion of the second disposable Clerk user reached the signed webhook:
  its local user/financial records were purged, the other account's records were
  preserved, and a still-valid JWT could not recreate the deleted account.
- The latest deployed capture-off build was checked with the normal-user browser
  QA profile: an explicit browser grant still produced no PostHog requests or
  SDK/attribution storage. Both capture flags are off; privacy jobs remain
  independently scheduled.

### Still pending — not production approval

Vendor deletion requests are queued, **not completed**. Both application jobs have
persisted vendor UUIDs, completed local cleanup, and reached vendor verification;
the historical fixture receipts were still pending with events remaining even
though their profiles were absent. Cleanup was also explicitly requested for four
additional owned anonymous test profiles and journaled separately; all eight
observed vendor receipts were still pending. Do not infer completion from HTTP acceptance or an empty
person lookup. Require matching verified receipts plus event/profile/mapping
absence. Retain the first disposable account and its dummy expenses for the
pending analytics-only completion and fresh-identity regrant checks; the second
account is deleted. The isolated CLI test credentials were revoked and cleared;
production and OS-keychain credential stores were not touched.

A subsequent autonomous recheck still found all eight receipts pending, 34 owned
events remaining, and no surviving profiles or queried identity mappings. The
local privacy jobs remain pending vendor verification; no completion override was
used. The temporary `/tmp` helpers had expired, so new read-only recheck helpers
were placed in the owner-only evidence directory for continuation.

The supported per-project retention API was also established on follow-up. Its
staging override now stores 12 months without affecting any older events or
changing the organization/plan. Effective `retention_months` and `retained_from`
remain null in the response, so enforcement is unverified. Monthly cleanup and
backup exceptions still require vendor evidence; a saved setting is not proof of
a strict physical-deletion maximum.

Production additionally needs independent project capacity, enforceable
12-calendar-month event retention and documented backup/deletion exceptions,
EU residency confirmation, billing limits/alert recipients and delivery, privacy
notice approval, and separate rollout authorization. No plan upgrade, production
collection, or production readiness is implied by this checkpoint.

Private evidence and credentials remain outside Git at
`~/.local/state/spendly/analytics-staging/`, with directory/file permissions
0700/0600. Read selected metadata only; never print credential, portal, auth-state
or populated environment files. `/tmp/spendly-analytics-staging-*` scripts are
operational scratch, not committed setup tooling. Keep capture off while waiting
for verified vendor erasure; re-enablement requires another controlled staging
QA window, not production approval.

### Recheck — 2026-12-28

This supersedes the pending vendor status above. All eight receipts are completed,
with vendor verification dated 2026-11-13. Both application erasure jobs completed
through vendor verification, without an operator override. No profiles or queried
identity mappings remain, and every event from the deployed app journeys is gone.

Seven synthetic operations fixtures remain queryable out of the 34 earlier events.
They came from the direct ingestion tool, not the application, and were created
about 30 seconds before their deletion requests. PostHog deletes only events stored
before a request, so late ingestion is the likely cause, but arrival times were
unavailable and this is unproven. Those fixtures still need cleanup, and
fresh-identity regrant is still untested.

### Regrant and funnel check — 2026-12-28

Run against the PR code on isolated staging with real PostHog traffic. Capture was
on only during the journeys and is off again.

- After completed erasure, an explicit new grant advanced the consent generation and
  used a fresh analytics identity. No erased distinct ID or person was reused, no
  earlier expense was replayed, and existing expenses were unchanged.
- An untagged visitor who consented, signed up, granted account consent in Settings,
  and recorded a first expense appeared as one person from landing to activation.
- Nothing was sent before browser consent, or while signed in without account consent.
  Stored properties matched the allowlist, with no email, note, or amount.
- A full page reload between sign-in and the account grant drops the link by design,
  so the funnel undercounts those visitors.

The project runs on PostHog's free plan with one project, reserved for production once
staging is retired. Its fixed one-year retention applies; there is no separate staging
project afterwards.

## Local release review follow-up — 2026-11-08

Fetched origin and inspected its sole new commit, `9a6b904` (mobile CLI docs test
navigation). Its exact `packages/e2e/web/resources.spec.ts` patch is incorporated
in the working tree; that file has no diff against origin/master. Branch HEAD
remains `d69d680`, one commit behind origin/master: no merge, commit or push was
performed, and the recovery stash and other local work were preserved.

Fresh local checks passed:

- Coverage gates: 622 web, 362 backend and 521 CLI tests.
- Uncached workspace TypeScript checks and CLI development TypeScript checks.
- 14 analytics operations tests, four hook tests, and Knip with configuration
  hints treated as errors.
- Scoped Biome check of changed/new source/configuration files and
  `git diff --check`.
- Disabled-transmission Next.js production build, 20 production browser-smoke
  tests and four isolated analytics browser tests.
- Packed CLI verification outside the repository, including installation,
  executable/help/version, JSON and exit-code checks.
- CLI documentation validation: eight pages, 31 command paths, 132 examples,
  two JSON examples, links and leakage boundaries.

The first 122-test offline E2E-tooling run had one failure: the POSIX terminal
bridge reported `terminate` errno 1 for a naturally exiting child. Five focused
repeats, five subsequent complete 122-test runs, and 100 direct real-bridge/Node
TTY lifecycle repetitions passed. No terminal code, assertions or timeouts were
changed. The cause remains unconfirmed; passing retries are not a demonstrated
fix. The build also retained nonfatal generated documentation-CSS warnings.

Review covered consent/account isolation, deletion status and grant controls,
local cleanup/leases, matching vendor receipt verification, and financial-operation
independence. No additional application change was justified by this pass. This
is local review evidence, not independent approval, hosted CI, fresh deployed
privacy verification, or an unconditional merge-ready claim. The work remains an
uncommitted disabled-release candidate; activation remains blocked by the vendor
and approval gates above. Monitoring was not resumed and staging capture was not
enabled. The [operations runbook](../analytics-operations.md#vendor-escalation-draft--not-sent)
now contains an unsent sanitized vendor escalation and a separate production
release checklist; neither authorizes external actions.

## Sources

- [PostHog Next.js](https://posthog.com/docs/libraries/next-js)
- [PostHog Convex component and version requirement](https://posthog.com/docs/libraries/convex)
- [PostHog HTTP ingestion](https://posthog.com/docs/api/capture)
- [Convex scheduling guarantees and cancellation](https://docs.convex.dev/scheduling/scheduled-functions)
- [PostHog privacy guidance](https://posthog.com/docs/privacy)
- [PostHog pricing](https://posthog.com/pricing)
- [CookieConsent source and license](https://github.com/orestbida/cookieconsent)
