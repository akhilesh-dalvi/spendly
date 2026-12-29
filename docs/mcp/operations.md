# MCP operations: local release-readiness runbook

**P10.05 preparation only. No production deployment has been performed or
approved. STOP until operational owners, configuration and the rollback procedure
are named and approved.** Local tests do not close the live security chain.
See [connecting](connecting.md), [acceptance](acceptance.md), and the
[full capability mapping](coverage.md) (local references only; actual acceptance remains pending).

## Ownership and authority — all unassigned

| Responsibility | Owner | Approval/evidence |
| --- | --- | --- |
| Production configuration, release and least-privilege deployment access | UNASSIGNED | PENDING |
| Security/Clerk issuer and signed `azp`/Convex ingress verification | UNASSIGNED | PENDING |
| High-impact policy authorization and browser-approval sign-off | UNASSIGNED | PENDING |
| Currency migration and monetary-presentation acceptance | UNASSIGNED | PENDING |
| Rollback/revocation operator and independent reviewer | UNASSIGNED | PENDING |
| Privacy/retention review and monitoring ownership | UNASSIGNED | PENDING |
| Incident support, contact and escalation | UNASSIGNED | PENDING |
| ChatGPT / Claude live-host verification and final release acceptance | UNASSIGNED | PENDING |

Support contact, incident response target, availability target, maintenance
window and alert destinations are **UNASSIGNED placeholders, NOT ACTIVE SLAs**.
No agent may infer authority from this document, fill in a person without consent,
or execute deployment/provider/secret changes. There is no automated deployment
step here. Directory publication is a separate Phase 11 authorization.

## Configuration contract

Authoritative code:
[`config.ts`](../../packages/backend/convex/mcp/config.ts),
[`http.ts`](../../packages/backend/convex/http.ts),
[`MCP HTTP facade`](../../packages/backend/convex/mcp/http.ts),
[`OAuth HTTP`](../../packages/backend/convex/mcp/oauthHttp.ts),
[`OAuth authority`](../../packages/backend/convex/mcp/oauth.ts),
[`private access checks`](../../packages/backend/convex/mcp/access.ts),
[`foundation`](../../packages/backend/convex/mcp/foundation.ts), and
[`auth.config.ts`](../../packages/backend/convex/auth.config.ts).
Start from the checked-in
[backend](../../packages/backend/.env.example) and
[web](../../apps/web/.env.example) examples; do not inspect populated environment
files, CLI credential state or secret stores during readiness work.

| Setting | Approved value required later | Boundary |
| --- | --- | --- |
| `SPENDLY_MCP_RESOURCE_URL` | UNASSIGNED; canonical `https://<http-action-host>/mcp` | Convex **function** environment, not merely the local CLI env file. Exact `/mcp`, no query/fragment/credentials; public HTTPS domain, no local/IP endpoint. Not the RPC `.cloud` URL. |
| `SPENDLY_WEB_URL` | UNASSIGNED; `https://<web-host>` origin only | Convex function environment; login/consent/approval origin. No path/query/fragment. Optional trailing `/` normalizes to origin. |
| `CLERK_JWT_ISSUER_DOMAIN` | UNASSIGNED approved existing Clerk issuer | Without valid MCP URLs, native Web keeps its existing Clerk OIDC verifier. With valid MCP URLs, the Web verifier uses the same Clerk issuer/JWKS, RS256 and `convex` audience with signed `azp` preserved; `azp` must exactly match the normalized web origin. |
| `CONVEX_DEPLOYMENT`, `CONVEX_URL` | UNASSIGNED target | Workspace tooling selection; not the MCP resource and not evidence of function configuration. |
| `NEXT_PUBLIC_CONVEX_URL`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | UNASSIGNED corresponding web project values | Web build/runtime public settings; not secrets. Preserve other existing web environment requirements. |
| `CLERK_SECRET_KEY` | Managed secret, never recorded here | Web-only secret where required by existing Clerk integration; never public or passed to MCP hosts. |
| `CLERK_CLI_OAUTH_CLIENT_ID` | Not required for MCP | Optional separate CLI provider; do not change providers or reuse CLI credentials for MCP. |

Missing/invalid resource or web origin fails closed (`MCP_NOT_CONFIGURED`/OAuth
unavailable). Configuring URLs is **not** verification of ingress, signed claims,
OAuth resource binding or host compatibility. Public `mcp/publishedConfig:get`
exposes only the configured endpoint or null, not health/acceptance. MCP adds no
Clerk auth provider: hosts use Spendly-owned resource-bound **opaque OAuth**
credentials. Do not forward these into ordinary Convex RPC.

### Default-off rollout dependency chain

Every flag below is disabled unless its value is **exactly `true`** and all named
dependencies are enabled. Missing values and other spellings remain off. This is
a contract reference, **not an instruction to turn them on**. Private handlers
also revalidate rollout/ownership/scopes; a stale host catalog cannot grant access.

| `SPENDLY_MCP_…_ENABLED` suffix | Required enabled dependencies |
| --- | --- |
| `CYCLE_READS` | Valid base configuration; P0.18 live gate before rollout |
| `CYCLE_WRITES` | `CYCLE_READS` |
| `EXPENSE_READS` | `CYCLE_READS` |
| `EXPENSE_WRITES` | `EXPENSE_READS` |
| `CATEGORY_READS` | `EXPENSE_READS` |
| `CATEGORY_WRITES` | `CATEGORY_READS` |
| `ACCOUNT_READS` | `CATEGORY_READS` |
| `ACCOUNT_WRITES` | `ACCOUNT_READS` |
| `TAG_READS` | `ACCOUNT_READS` |
| `TAG_WRITES` | `TAG_READS` |
| `EXPENSE_EDITS` | `TAG_WRITES` and `EXPENSE_WRITES` |
| `CYCLE_COPY` | `CYCLE_WRITES` and `CATEGORY_WRITES` |
| `HIGH_IMPACT` | `EXPENSE_EDITS`, `CYCLE_COPY`, `ACCOUNT_WRITES` |
| `REPORTS` | `TAG_READS` |
| `PREFERENCES_WRITES` | `TAG_READS` |

Base configuration still exposes the four foundation context/timezone/recovery
tools; turning feature flags off is **not total MCP revocation**. Foundation
write calls require ordinary write scope. All flags yield a 57-tool local catalog,
not a grant of all tools to every user. Ordinary writes require read + write;
high-impact requires read + write + its separate grouped scope **and** the saved
per-app action policy. `review` requires a single-use trusted browser approval;
`allow` permits in-chat commit after the same exact snapshot revalidation;
`blocked` permits neither preparation nor commit. Ordinary create/edit actions
also check their independent saved toggles. Existing grants without saved
settings retain browser review; no migration may default them to in-chat access.
Permission saves cannot expand original OAuth scopes, and changes invalidate
pending sensitive-operation policy stamps. New schema fields are optional for
legacy compatibility; old receipt notice formats remain readable, while old
pending proposals must be prepared again after wording changes. Deploy schema,
policy enforcement and the real permission UI together, not just the web forms.
The research checkout now includes current master, but this is not proof of
compatibility with the separate Dev pilot deployment. Audit its existing legacy
functions/tables and preserve them before any authorized deployment; do not use
this local merge as automatic schema-migration or rollout approval.
Actual-host and deployment acceptance remain pending.

## Release-blocking live security and product gates

All are **PENDING**; use the evidence forms in [acceptance](acceptance.md).

1. **Actual Clerk → Convex identity:** on explicitly approved non-production
   accounts, prove issuer verification and the **signed** browser `azp` matching
   the configured web origin. Injected `withIdentity` claims are not proof.
   Existing-user lookup must succeed without automatic provisioning; wrong
   issuer/origin, absent user and foreign IDs must fail closed.
2. **Actual Convex HTTP ingress:** prove the original opaque bearer can reach
   deployed `/mcp` as intended, retain its resource/scopes, and be rejected by
   ordinary RPC/public mutation authentication. `convex-test` calls JS directly
   and cannot establish whether deployed ingress rejects opaque `Authorization`
   before the action runs. If it does, STOP and design/review the boundary;
   never broaden providers, bypass ingress or invent a token envelope in ops.
3. **Both actual hosts:** resource discovery, PKCE, linking, read-only denial,
   denied/successful consent upgrade, reconnect, refresh expiry, revocation and
   metadata refresh with equivalent enabled capabilities. Run representative
   follow-ups and shared phase-exit checks on ChatGPT **and** Claude.
4. **Money:** explicit legacy currency migration acceptance and monetary
   presentation evidence remain open. Today's currency preference cannot
   relabel old expenses/plans/accounts/ledger entries. No implicit FX or mixed
   sums; no silently sampled full-history reports.
5. **Consequential authorization:** named approver accepts grouped high-impact
   policy, each saved allow/review/blocked action policy, browser binding when
   review is required, permission-change invalidation, denial/expiry/replay
   behavior and in-flight/recovery semantics. Ordinary write scope alone never
   suffices.
6. **Operational readiness and completion:** named owners approve this runbook,
   least-privilege access, privacy-safe monitoring, rollback rehearsal, all 108
   acceptance rows and final release reference. No included baseline gap may
   silently become an exclusion; final acceptance must explicitly authorize it.

## Safe local verification (no deployment or credentials)

Run in this checkout; these commands use synthetic identities and the local
Convex test runtime. They do not inspect CLI state, provision cloud resources,
read populated env files, generate APIs or change provider configuration.

```bash
# Complete local plan: coverage, tests, types, lint, unused code and browser bundle.
pnpm mcp:check
# Focused diagnostics if a step fails:
pnpm --dir packages/backend test:once convex/mcp/release-workflows.test.ts
pnpm --dir packages/backend test:once convex/mcp/config.test.ts convex/mcp/http.test.ts convex/mcp/oauth.test.ts convex/mcp/foundation.test.ts
pnpm --dir packages/backend check-types
pnpm exec biome check packages/backend/convex/mcp/release-workflows.test.ts
```

Use the checked-in dependency lockfile and existing installation. Record actual
counts/output and failures; don't claim these local protocol/host-shaped
fixtures are deployed or real-host acceptance. Do not run `convex dev`, setup,
codegen, deploy, provider commands, secret commands or automatic rollout scripts
as part of this local procedure.

## Approved-later deployment sequence — NOT AUTHORIZED TO EXECUTE

1. Name owners/reviewer and obtain explicit authorization for the target,
   non-production test users, credential handling, permitted operations and
   rollback/revocation mechanism. Record a proposed immutable release reference
   and review included capabilities; leave all feature flags off.
2. Through approved secret-management channels, give the named operator only
   the minimum target-specific deployment/configuration/revocation permissions.
   Separate non-production/production and build/runtime credentials. Do not put
   secrets in command arguments, shell history, Markdown, tickets, public env
   variables, CLI-state dumps or host prompts. Do not expand provider grants.
3. The approved operator reviews schema compatibility/receipt preservation and
   explicitly deploys the reviewed backend/web artifact using the organization's
   approved process. No deployment command is supplied or automated here.
   Base URLs and existing Clerk verifier must target the same approved setup;
   validate discovery/canonical origins without exposing credentials.
4. Close P0.18 in approved non-production with context and permission dry runs
   first; no financial mutations without separate authorization. Resolve any
   ingress mismatch in code/review, not an operational bypass. Rehearse rollback
   and revocation while base configuration remains available to the owner UI.
5. After earlier gates, monetary acceptance and named approvals, selectively
   enable only the approved slice/dependencies, starting read-only. Verify both
   hosts, bounded errors/rate limits and deployed privacy controls. Writes,
   reports and high-impact each retain their own prerequisites/approvals.
6. Record actual artifact reference, approved config version (no values that are
   secrets), owners/date, protocol/client versions, sanitized proof references,
   rollback result and remaining failures. Only an authorized final acceptance
   can mark release/core complete; no automatic deployment or publication follows.

## Limits, privacy-safe monitoring and incidents

Implemented local safeguards (not uptime/latency guarantees):

- MCP 10-second request deadline, 32 KiB request, 32 KiB structured-result cap,
  128 KiB normal response and 512 KiB authenticated catalog cap; commit batches
  accept at most 10 IDs and reject JSON-RPC arrays. Lists/reports have explicit
  bounded per-contract resource limits; see [coverage](coverage.md).
- OAuth 10-second deadline and 8 KiB public/body limits; PKCE S256, exact
  registered HTTPS redirects/resource and fixed grant dependencies. Anonymous
  discovery/authorization does not provision accounts or reserve consent.
- Current authority quotas include 30 registrations/minute globally, 20
  authorizations/user/minute plus 120 authenticated authorizations/minute,
  20 active connections/user, token-attempt budgets and 120 authenticated MCP
  requests/connection/minute. Token quotas include 120 attempts/client/minute,
  60 successful exchanges/client/minute and 300 globally/minute; invalid/unknown
  attempts have separate 600/minute budgets. These are abuse bounds, not a
  distributed denial-of-service guarantee or support quota promise.
- 429 returns bounded `Retry-After` (1–60 seconds), not a request to reauthenticate.
  401 means invalid/expired/revoked credentials; 403 may mean insufficient scope
  or wrong origin. Return safe codes; never expose raw exceptions or credentials.
  503/504/lost responses require same-ID status recovery, not fresh writes.
- Durable bounded operation/audit records, credential checks at private data
  boundaries, indexed expiry cleanup and namespace-specific receipts exist.
  These records are **not a deployed aggregate monitoring/alerting system**.

**Pending operational requirement:** approve and validate aggregate, bounded
counters/alerts for coarse outcomes (auth failures, throttles, deadline/result
limits, unknown writes, cleanup backlog) with finite allowed labels, no user or
operation IDs, URLs, arbitrary strings or payloads. No such MCP dashboard,
alert destination, paging integration or active SLA is established here. Web
Sentry filters are a separate surface and are not evidence of MCP monitoring.
Never enable auth debug logs, raw headers/bodies, consent links, token hashes,
PII/financial payload monitoring, per-user metrics or arbitrary breadcrumbs.

For an incident, the named operator should pause further writes, preserve only
safe code/version/time and sanitized proof references, execute the approved
rollback below, and resolve uncertain operations by original IDs in the owner's
authenticated context. Do not collect CLI credentials, replay arbitrary financial
writes, or erase audit/receipt data to make monitoring look healthy.

## Rollback and revocation — approval/rehearsal PENDING

1. Named incident operator disables **all affected write/high-impact flags and
   their dependents**, or all 15 feature flags for a full feature shutdown. Flag
   disable prevents feature dispatch/private operations but leaves foundation
   tools available; it is not enough to stop every existing connection.
2. While valid base configuration still permits signed-in owner access, revoke
   affected connections in Spendly `/mcp` (or via a separately approved,
   least-privilege administrative revocation mechanism). Operator-wide revocation
   tooling/authority is **not established by this runbook**. If owner-driven
   revocation is insufficient, STOP and obtain an approved incident procedure;
   never invent a bulk database mutation. Hosts should also disconnect/remove
   the app. Verify a subsequent old-credential call is denied.
3. For full shutdown, the approved operator may remove/disable the base MCP
   resource/web configuration to fail closed, **after arranging revocation**.
   Removing it first also blocks the normal signed-in revocation boundary.
   Preserve a controlled route to finish required revocations before later
   re-enablement. Stopping a process or hiding host UI alone is not revocation;
   valid credentials could work again after restart/config restoration.
4. Warn users/operators: an already-dispatched transaction may commit despite
   disable/revoke/HTTP timeout. No claim of instantaneous cancellation or undone
   financial effects. Keep original IDs and check each receipt/saved record
   after safe access is restored. Independent earlier batch successes remain.
5. If reverting code is authorized, use a reviewed schema-compatible artifact;
   retain receipt/audit tables, credential revocation state and ledger history.
   Feature disable can make status tools temporarily unavailable; do not enable
   mutations solely to recover them without approval. Receipt **retention is
   unaffected by flag rollback/revocation**: normal 30-day expiry still applies.
   Expired IDs stop returning receipts or permitting replay even if physical cleanup is delayed.
   Cleanup removes MCP records, not saved financial effects or ledger history;
   it is not financial rollback. Do not delete receipts or undo money blindly.
6. Re-enable only after root cause, security/privacy checks, owner approvals,
   rollback evidence and both-host regression checks are recorded. Newly
   consented grants may be needed; no silent expansion/revival of revoked access.
