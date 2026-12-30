# Analytics operations

These Node-only tools prepare PostHog dashboards and a controlled EU staging
verification. They **do not enable analytics**, change application environment
settings, deploy Convex, or certify production readiness. All default commands
are offline. Later isolated-staging execution is recorded below; it does not
constitute production verification or authorization.

## Commands and credentials

Run from the repository root:

```sh
pnpm analytics:manifest       # full declarative queries; no credentials/network
pnpm analytics:setup          # offline setup summary
pnpm analytics:readiness      # explicit unresolved manual gates; always not ready
pnpm analytics:verify         # generated synthetic fixture preview; no network
pnpm analytics:test           # node --test; mocked fetch only
```

Only `pnpm analytics:setup --apply` writes dashboards/insights. Review
`analytics:manifest` first. Supply credentials through a trusted server/local
secret manager environment; never command arguments, browser/public environment
variables, committed files, shell history, CI debug output or shared logs.
The tool does not load `.env` files. Do not run it in a browser or bundle it.

| Environment variable | Purpose |
| --- | --- |
| `POSTHOG_PROJECT_ID` | Positive numeric EU project ID (safe integer) |
| `POSTHOG_PERSONAL_API_KEY` | Server-only personal API key, whitespace trimmed; safe token characters only |
| `POSTHOG_PROJECT_TOKEN` | Public ingestion token, required only for staging ingestion; must reference that same project |
| `POSTHOG_OPERATIONS_ENV` | Must be `staging` for external verification |
| `POSTHOG_STAGING_PROJECT_ID` | Must exactly match project ID for external verification |
| `POSTHOG_STAGING_ACK` | Must be `isolated-synthetic-only` for external verification |
| `POSTHOG_SYNTHETIC_SUBJECT` | Fresh UUIDv4 reserved only for this staging test and its later cleanup |

Use project-restricted personal key scopes `dashboard:read`, `dashboard:write`,
`insight:read`, `insight:write` for setup. Verification needs `query:read` and
cleanup needs `person:write`; vendor person/deletion-status inspection needs
`person:read`. Prefer separate least-privilege keys for each operation. Revoke
operator keys when no longer needed. The ingestion token is not an admin key.

The admin host is fixed to `https://eu.posthog.com`; ingestion is fixed to
`https://eu.i.posthog.com/batch/`. No arbitrary host option exists. Requests have
10-second abort deadlines and reject redirects. API responses/errors/credentials
are not printed. On failure, inspect permissions/project selection and the
vendor console privately; do not add raw HTTP logging to troubleshoot.

## Setup ownership and reruns

`scripts/analytics/manifests.mjs` is authoritative. Five dashboards contain 17
insights. Apply uses documented dashboard/insight POST/PATCH endpoints, never
project retention/billing settings. Discovery completes before writes and is
bounded to 20 pages of 100 rows per resource. Unsafe pagination, duplicate owned
keys, malformed responses and HTTP failures stop execution. Large projects that
exceed this bound require operator review rather than silently truncated discovery.

Ownership requires **both** `spendly:analytics:v1` and `spendly:key:<manifest-key>`
tags. Names alone never establish ownership. Reruns create missing resources,
update drifted owned fields, and leave matching resources unchanged. Other tags
and dashboard memberships are preserved. Untagged dashboards with matching names
are not adopted. No pruning, sharing, public links or automatic deletion occurs.
Run one apply at a time: vendor tags are not a transactional uniqueness constraint.
If a mutation times out, rerun discovery rather than blindly replaying a POST.
Partial success is possible; the next run reconciles it. Resolve duplicate owned
keys manually before retrying. Do not remove ownership tags unless intentionally
handing maintenance to an operator.

## Measurement contracts

- Acquisition and latest-touch dashboards use exactly two ordered steps:
  `landing_viewed` → backend `expense_created` with `is_activation=true` and
  `existing_user=false`, within seven days. Optional onboarding never blocks
  activation. Three separate source/medium/campaign breakdowns read properties
  **at backend step index 1**, not browser-local attribution. Missing values are
  unattributed, not evidence of a social platform. Latest touch is labeled
  separately from first-touch acquisition.
- Browser `first_utm_*` / `latest_utm_*` describe local consented browser scope.
  Backend outcomes copy authoritative signed-user attribution. Funnel identity
  linking still depends on the deployed consented anonymous handoff; the tooling
  does not fabricate identities or replay earlier activity.
- Recording retention is an explicit HogQL table, not a vendor default
  retention preset: cohort denominator is genuine backend activation, segmented
  by activation source `web` / `cli` / `cli_agent` / `mcp`. Returns are later
  `expense_created` events across those sources. It shows week 1–11,
  zero-return cells, counts and fractions, only for completed follow-up weeks.
  Cohorts cover the last 12 Monday-start UTC weeks. Week boundaries are Monday
  00:00 UTC to next Monday exclusive. Week 0 is deliberately not called retention.
- Weekly active recorder/source counts and event UUID counts make CLI, agent and MCP
  recording adoption visible. A person using multiple sources can appear in
  multiple segments; never sum those people counts as a global unique total.
  `existing_user=true` is separately labeled observed recording, never activation.
- `landing_viewed` covers the home, features, pricing, about, FAQ and docs pages,
  once per tab visit. `entry_page` is a fixed page name, never an address. The
  first-page table takes each person's earliest one and counts a first expense
  within seven days.
- `time_to_first_expense` is a range the backend works out from account creation,
  sent only with a first expense. Exact durations are never sent.
- `cycle_created` carries only `is_repeat`: whether the person already had another
  cycle. The second-cycle table compares it with first-expense weeks.
- Optional onboarding counts by backend `path` (`free`/`plan`), `step`
  (`cycle`/`categories`/`account`), and completion/account status are independent
  milestones. They are not a forced linear conversion funnel; skipped account
  setup is valid. Compare these counts to investigate drop-off, not as proof all
  users took each step in order.
- Web visits/comparison adoption are secondary weekly engagement. Visits use
  the adapter's identity-scoped tab-local 30-minute inactive definition; do not
  substitute SDK sessions or mistake web engagement for total CLI usage.

All reports describe the observed opted-in population. There is no historical
backfill or financial metric. SQL tables use PostHog person IDs internally for
consented linked-user counting but do not expose identities in table columns.
Mock tests validate contracts and request shapes, not the live EU query compiler.
Before rollout, run each insight in staging and confirm rendering and schema
compatibility with that project's current PostHog version. Treat rejection as a
blocking compatibility failure, never silently alter measurement definitions.

## Opt-in staging verification and explicit cleanup

Use an **isolated EU staging project with no real subjects**. Verify its ID and
matching ingestion token in the vendor UI before injecting environment settings.
The guards require the acknowledgements above and reject `NODE_ENV=production`
and `VERCEL_ENV=production`; these local guards cannot independently prove which
project a human selected. Do not relabel a production project as staging.

Generate a fresh subject locally (for example `node -e
"process.stdout.write(require('node:crypto').randomUUID())"`) and retain it in
`POSTHOG_SYNTHETIC_SUBJECT` through cleanup. This UUID is not an application user,
Clerk identity, email or imported person. Never reuse a real UUID identity.
The offline preview uses a different generated UUID; external ingestion uses
only the explicitly supplied environment subject. Credentials are never flags.

After operator review, the following commands are **external actions**:

```sh
pnpm analytics:setup --apply
pnpm analytics:verify --apply --ingest
# Review staging dashboards, then explicitly request deletion, even if verify failed:
pnpm analytics:verify --apply --cleanup
# Later, once the vendor's asynchronous deletion has completed:
pnpm analytics:verify --apply --check-cleanup
```

Ingestion first rejects a subject with existing queryable events. Fixtures have
only approved attribution enums, outcome booleans, safe source/schema properties,
geolocation suppression, event UUIDs and the synthetic subject. No amounts,
balances, names, notes, raw URLs/referrers, arbitrary text or person `$set` data.
They intentionally skip onboarding: one landing, one web activation, CLI and
agent repeats in the next two weeks, and web visit/comparison entries. Dates are
three UTC Mondays back, so complete weekly retention is observable immediately.
The exact activation UUID/timestamp/payload is resent once to test deduplication.

The test polls at most six times with five-second gaps. It checks actual queried
UUID counts, event/property allowlists, source/activation flags, Monday UTC
buckets, and the manifest's activation retention SQL restricted to that subject:
one cohort member and one retained recorder in weeks 1 and 2. HTTP acceptance
alone is not verification. Unexpected SDK/vendor-added properties fail closed.
Failure can mean ingestion lag, rate limits, compiler incompatibility, privacy
unexpectedness or dedup failure; it is **not** rollout approval. Do not rerun
`--ingest` on the same subject. Inspect privately and clean up even after partial
failure, including an ambiguous capture timeout. Historical EU batches were
observed arriving after this bounded poll during isolated QA. Retain an owner-only
journal of the exact sent UUIDs before ingestion, observe that existing batch
privately, and keep cleanup ownership; never inject the same subject again to
turn a timeout into a passing result. The tested validator accounts for vendor
consumption of the suppression IP without broadening the property allowlist.

Deletion explicitly calls documented `persons/bulk_delete` with the sole
synthetic distinct ID, `delete_events=true`, `delete_recordings=true`,
`keep_person=false`. A successful request is only a queued deletion, not completed
removal. Check the vendor person/event deletion status and absence of identities,
then run `--check-cleanup` to observe zero events. That check alone does not prove
person deletion, vendor backups/retention, or account-deletion integration. Keep
the subject until completion is confirmed. Never use this synthetic-only command
as a customer account deletion tool. The staging fixture test does not exercise
Spendly's consent/outbox/browser code or wait twelve months to prove expiration.

### Deployed privacy QA (operator workflow)

Keep production flags off. In an isolated staging deployment, use synthetic auth
fixtures and the app's actual consent controls; do not inject real financial or
person data. Check request silence before consent and after denial/withdrawal,
including queued outcomes and re-grant generations. Inspect network payloads and
storage locally (never publish unredacted HARs). Exercise reload/navigation,
keyboard/mobile controls, sign-in/logout, account switching, two tabs/devices,
disconnection/reconnection, stale notices, blocked SDK/Convex, and retry outages.

Verify browser-local versus backend-global first/latest ordering using only
approved GitHub bio and X launch tuples. A direct visit must preserve latest
and invalid tuples must not leak. Check SDK-added URL/referrer/location/person
fields, identity linking, duplicate effects, financial-operation independence,
CLI/agent source segmentation and legacy-user isolation. Run Sentry privacy
regressions too. The implemented account-deletion workflow below still requires
deployed Clerk/Convex/vendor verification. It cannot be replaced by this runbook's
synthetic cleanup.

## Application privacy erasure

Analytics-only deletion is available in signed-in Settings even when capture is
disabled. It immediately withdraws the preference and blocks grants/capture while
pending, clears this browser's analytics state, and batch-erases attribution,
observations, outbox and consent history. Expenses, financial accounts, activation
markers and the Clerk account remain intact. A minimal current withdrawn
preference retains its increasing generation: deleting that counter would allow
old queued work to match a later grant. Completion does not opt the user in.
A later explicit grant uses a fresh opaque analytics identity on both browser and
backend; erased PostHog distinct IDs are never reused.

For full account deletion, use Clerk's account-management deletion control.
Configure a Clerk webhook subscribed to `user.deleted` at
`https://<deployment>.convex.site/clerk-webhook`, with
`CLERK_WEBHOOK_SIGNING_SECRET` set privately **on Convex**. Raw-body signatures,
five-minute replay tolerance and a 64 KiB body bound are verified before processing.
Other verified event types are ignored. A processing failure lets Clerk retry.
Do not delete only the Convex user row: that bypasses linked-record erasure.
Verify the Clerk deletion control is enabled for the selected application.

The webhook immediately denies account access and analytics, then removes all
user-owned financial/CLI/consent/measurement records in ten-document, single-table
transactions, removing the user last. Other users are untouched. A one-way subject
hash remains solely as a replay/bootstrap guard; it is not a measurement identity.
A minimal hashed erasure receipt remains for status/audit. Pending requests retain
only the distinct ID and vendor UUID needed for retry/verification, not payloads;
these are removed on completion. This operational exception must be included in
privacy/legal review rather than described as deleting every possible identifier.

Set `POSTHOG_PROJECT_ID` and a project-restricted `POSTHOG_PERSONAL_API_KEY` with
`person:read`/`person:write` privately **on Convex**. The project must match web and
backend ingestion tokens. EU admin erasure runs independently of `POSTHOG_ENABLED`:
disabling collection must not disable privacy rights. Initial implementation did
not configure external services; subsequent isolated-staging wiring is recorded
below and must not be reused as production configuration.

After local cleanup and a two-minute in-flight-request grace period, a leased job
looks up the owned distinct ID, persists its single person UUID, and requests
`DELETE persons/<uuid>/?delete_events=true&delete_recordings=true`. The vendor
removes that person's linked identities; event erasure is asynchronous. An accepted
HTTP response is **not completion**: Spendly polls the matching, sufficiently
recent `deletion_status` receipt and confirms both the person and its canonical
owned distinct-ID mapping are absent. A remapped profile continues erasure rather
than being mistaken for completion. Missing keys,
API failures, ambiguous/malformed lookups and unverifiable absence remain visibly
blocked or pending. A minute sweeper recovers work; vendor checks retry every
15 minutes with ten-second aborts. Erasure requests never silently expire.
Vendor completion can take non-peak processing periods; no immediate erasure
promise is made. Already-dispatched capture cannot be recalled, and vendor
backups/contractual exceptions still require external verification.

An account that never agreed to analytics has nothing in PostHog under its
identity, so its request finishes after local cleanup without contacting PostHog
(`verificationMethod: "never_shared"`). This applies only when it made no choice,
or its single choice was not a yes. Every other request follows the steps above.

An empty person lookup is not proof that historical events or identity links are
absent. For a blocked empty-profile request, a trusted operator must independently
verify no linked vendor data (including previously removed profiles/aliases) and
record sanitized evidence outside logs. Only then may they invoke the **internal**
`analyticsDeletion:confirmNoLinkedData` with its request ID, the observed
`expectedRequestedAt`, and `verification="vendor-confirmed-no-linked-data"`.
This is never available to public clients. Changed requests, active leases,
uncompleted local cleanup and known profiles reject acknowledgement. The receipt
records operator rather than automatic verification. Never use this to dismiss an
outage, wrong project, missing key, or an unverified deletion.

In staging, test analytics-only deletion, later fresh-identity opt-in, account
removal, duplicate/invalid webhooks, queued capture, vendor timeout, missing keys,
lease recovery, full cross-user cleanup and eventual vendor confirmation. Confirm
neither stale credentials nor delayed `users.create` can recreate a deleted account.
Keep production off until this deployed exercise and vendor privacy review pass.

## Current isolated-staging evidence

Resource wiring, deployed consent/account isolation, real PKCE CLI and agent
commits, payload privacy, owned identity handoff, outage/withdrawal, kill-switch,
and actual Clerk deletion checks are recorded in the
[staging checkpoint](features/posthog-analytics.md#isolated-staging-verification-checkpoint).
Capture was returned to off after controlled QA. Local account cleanup and vendor
request acceptance passed, but vendor completion and post-erasure fresh-identity
regrant remain pending. Keep the retained disposable account until those checks
finish; do not replace verified receipts with an operator assertion of completion.
Private journals stay outside Git and are not production rollout evidence.

## Manual vendor gates — not configured by this tooling

`analytics:readiness` intentionally reports `productionReady=false`. The reviewed
[project retention API](https://posthog.com/docs/api/events-retention) supports
`GET`/`POST /api/projects/:project_id/events_retention/` with `retention_months`.
A follow-up check established this supported control; the earlier assumption
that no setter existed was incorrect. The isolated staging project now explicitly
stores 12 months, with no older events affected and no organization/plan change.
However, its response still reports `retention_months=null` and
`retained_from=null`, so effective enforcement is **not verified**.

[Retention documentation](https://posthog.com/docs/data/events-retention) describes
monthly cleanup, not an instantaneous physical-deletion deadline. A configured
window alone does not prove a strict **12 calendar month** maximum, including
cleanup lag and backups. Obtain vendor enforcement/deletion evidence and any
approved contractual exceptions before production. Do not send guessed
`retention_days` / `data_retention` fields or modify organization-wide policy.
Consent-history calendar retention is a separate app contract.

An operator must also confirm the selected plan, event volume limits/billing
budget, ingestion-cost alerts and recipients, alert delivery, retention policy,
EU data residency, deletion completion, privacy notice, and production rollout
approval. No budget/alert API capability was established here; insight threshold
alerts are not interchangeable with ingestion billing alerts. Record sanitized
verification evidence and dates outside these manifests; do not assert a gate
passed just because dashboard apply succeeded. Creating a second PostHog project
was rejected by the current plan during staging setup. Independent production
project capacity and any plan change need separate approval; do not repurpose
the now-populated staging project as production.

For the kill switch, disable **both** backend `POSTHOG_ENABLED` and browser
`NEXT_PUBLIC_POSTHOG_ENABLED` through the existing deployment workflow. Backend
checks occur at delivery stages. Browser flags are build-time: deploy/reload is
required for existing pages unless they observe consent withdrawal. This is not
an instantaneous remote browser kill switch. Exercise it in staging and document
observed request silence before any production enablement.

## Vendor escalation draft — not sent

**Outdated as of 2026-12-28:** the receipts have since completed. Do not send this
draft as written. See the
[recheck](features/posthog-analytics.md#recheck--2026-12-28).

Use the vendor's private support channel only after authorization. Do not open a
public GitHub issue, attach credentials/auth state, or publish account identities,
person UUIDs, event payloads, query results, or private journals. If support needs
exact receipt IDs, transfer the minimum necessary subset privately after approval.
This draft reports observations, not a claimed SLA breach.

**Subject:** EU staging event erasure remains pending; clarify retention enforcement

> We are validating optional analytics in isolated EU project [project ID], Spendly
> Analytics Staging, using disposable synthetic data only. Collection is now off.
> At our last full check, 2026-11-08 13:08 UTC, eight owned event-deletion receipts
> remained incomplete and 34 owned events remained queryable. The corresponding
> person profiles and queried distinct-ID mappings were absent. Both application
> erasure jobs had completed local cleanup but were still awaiting vendor
> verification. We have not marked these requests complete or re-created their
> identities.
>
> Please investigate the outstanding receipts and confirm the deletion queue's
> status, any expected processing window, whether historical events remain
> covered after the person and mapping disappear, and the supported evidence of
> event-deletion completion. Please advise before any resubmission: we do not want
> duplicate requests or loss of the existing receipt trail.
>
> Separately, the project's retention API accepted a 12-month override. A read
> returned `project_retention_months=12`, but `retention_months=null` and
> `retained_from=null`. What effective policy is currently enforced for this
> project, how can we verify it, and what are the maximum cleanup delay and
> backup/restore exceptions? We need evidence before claiming a 12-calendar-month
> maximum. Please identify the applicable EU residency and subprocessors evidence
> as well. We are not requesting a plan, billing, or organization-wide change.

Before sending, recheck the timestamps and observations with explicit permission
for any resumed monitoring; the snapshot above is not a current-status claim.
Retain the private ticket reference, response, evidence date and unresolved items.
Do not resume capture, use operator completion, or infer erasure from profile
absence while waiting. The existing automated monitoring task is paused.

## Production release checklist — execution not authorized

There are two distinct release decisions:

- **Disabled release:** reconcile the reviewed work with current master, run the
  required checks, obtain code/release approval, and deploy only with both capture
  flags explicitly false. Vendor blockers need not prevent an otherwise approved
  disabled deployment. No commit, merge, push or production deployment is implied
  by completing local verification.
- **Activation:** requires the vendor/privacy gates and an additional explicit
  production enablement approval. A disabled release is not that approval.

For the activation decision, retain dated, sanitized evidence for each item:

- [ ] Verify every owned staging erasure receipt, event/profile/mapping absence,
  canonical backend vendor completion, fresh-identity regrant without linking or
  backfill, and the cleanup of any new QA identities. Keep staging capture off
  outside any separately approved QA window.
- [ ] Obtain vendor evidence for effective retention, cleanup lag, backup
  exceptions, EU residency and deletion behavior; obtain privacy-notice/legal
  approval without converting intended limits into unverified guarantees.
- [ ] Approve independent EU production-project capacity, budget, event limits,
  billing-alert recipients and a demonstrated alert delivery. Any required plan
  change needs separate authorization. Do not repurpose staging.
- [ ] Record the approved production project and deployment targets privately.
  Stage matching web/backend ingestion tokens with both enable flags false.
  Configure the production Convex project ID and least-privilege erasure key
  privately; never reuse staging credentials or expose the personal key publicly.
- [ ] Review the existing production Clerk integration before any change. Obtain
  authorization for the production `user.deleted` webhook and its private Convex
  signing secret, verify signatures and retry handling, and confirm erasure
  workers operate independently of capture. Do not mutate shared auth resources
  as part of a staging check.
- [ ] Review all five dashboard/17 insight manifests for the approved production
  project before separately authorized apply. Check query compatibility without
  ingesting staging fixtures or real customer data as a shortcut.
- [ ] Obtain reviewed commit/CI evidence and production deployment authorization.
  Verify the disabled deployed build and privacy controls before requesting a
  separate controlled enablement window. Do not run destructive staging QA
  against production.
- [ ] Name the release owner and monitoring/rollback owner. Confirm withdrawal,
  outbox/delivery health, privacy-failure escalation and both kill-switch steps,
  including the browser rebuild/reload limitation described above. Verify that
  rollback does not stop erasure workers.

No checklist entry authorizes a write. Unresolved vendor or business gates keep
production activation blocked even if local tests pass.

## Reviewed official sources

- [EU admin authentication and scopes](https://posthog.com/docs/api/overview)
- [Dashboards reference](https://posthog.com/docs/api/dashboards) and current
  [official dashboard serializer/viewset](https://github.com/PostHog/posthog/blob/master/products/dashboards/backend/api/dashboard.py)
  (the reference's rendered content did not fully expose dashboard write fields;
  source confirms name/description/tags and dashboard scopes)
- [Insights create/update, query/tags/dashboard membership](https://posthog.com/docs/api/insights)
- [Query API](https://posthog.com/docs/api/query) and
  [HogQL API examples](https://posthog.com/docs/api/queries)
- [Official query node/funnel schema](https://github.com/PostHog/posthog/blob/master/frontend/src/queries/schema/schema-general.ts)
  and [funnel event query attribution implementation](https://github.com/PostHog/posthog/blob/master/products/product_analytics/backend/hogql_queries/funnels/funnel_event_query.py)
  (step columns use zero-based series indexes; attribution at `step_1` reads the backend event)
- [SQL expressions](https://posthog.com/docs/sql/expressions),
  [weekly SQL breakdowns](https://posthog.com/tutorials/hogql-breakdowns),
  [retention definitions](https://posthog.com/docs/product-analytics/retention)
- [HTTP batch/UUID ingestion](https://posthog.com/docs/api/capture)
- [Persons bulk deletion and asynchronous status](https://posthog.com/docs/api/persons)
- [Current pricing/plan retention](https://posthog.com/pricing)

Recheck these sources when upgrading vendor/query contracts. Source review and
mocked tests are not live vendor verification.
