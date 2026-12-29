# MCP acceptance evidence — all live gates PENDING

**LOCAL READINESS, NOT ACCEPTANCE.** P10.05/.06/.07 preparation does not deploy,
authorize policy, prove a signed Clerk identity, establish real Convex ingress,
validate ChatGPT/Claude, or grant core-completion sign-off. Production
configuration, rollback approval and operational ownership are **UNASSIGNED**.
**STOP until named and explicitly approved.** No GitHub, provider, secret,
deployment, generated-file or publication actions are authorized here.

Sources: [phased baseline](../features/spendly-mcp-checklist.md),
[decisions/live security gate](../features/spendly-mcp.md),
[full capability-to-contract/test mapping](coverage.md) (locally validated;
missing coverage or an included gap still blocks acceptance),
[connection guidance](connecting.md), [operations and rollback](operations.md).
Do not modify the accepted baseline or mark an included gap excluded without
explicit approval. Pure operational items cannot be accepted by local fixtures.

## Evidence protocol

For **each actual run**, copy this form and attach a sanitized proof reference.
Do not substitute a planned owner/date or fixture label for a real execution.
`PASS` requires expected behavior plus proof, not merely a connected indicator.
Use `PENDING`, `PASS`, `FAIL` or `BLOCKED`; pending is not a checked box.

| Required field | Current value / instructions |
| --- | --- |
| Run ID and capability/scenario IDs | PENDING; unique reference, link every applicable P0–P11 item |
| Actual execution owner and independent reviewer | UNASSIGNED / UNASSIGNED |
| Actual UTC execution date/time and bounded observation interval | PENDING (not a planned date) |
| Explicit authorization reference / allowed test effects | PENDING; non-production read/dry-run first; financial actions need separate approval |
| Immutable release reference and target environment | PENDING; record both backend and web artifact refs if different; no deploy performed |
| Approved configuration version / enabled flag set / grant class | PENDING; non-secret summary only, no populated env dump |
| Actual host and account/workspace availability | PENDING; ChatGPT or Claude, client surface, plan/admin policy constraints, no personal identifiers |
| Actual host client/build version | PENDING; if host does not expose it, record that limitation and available build/surface evidence; do not invent one |
| SDK version (if applicable) and negotiated MCP protocol version | PENDING; synthetic SDK versions are not actual host versions |
| Preconditions, controlled test dataset and expected result | PENDING; synthetic or approved non-production data only |
| Actual observed result and safe error codes | PENDING; include failures, not only happy paths |
| Sanitized proof reference and redaction review | PENDING; no credentials, token hashes, headers/bodies, consent/approval URLs, CLI state, PII or financial payloads |
| Status, unresolved gaps and reviewer disposition | PENDING; PASS/FAIL/BLOCKED need explanation and proof |
| Follow-up/rollback result and approval to proceed | PENDING; earlier effects and receipts remain; no automatic rollout |

An actual-host pass needs both host results with equivalent enabled capability
availability and follow-ups. Versions may differ: record them, don't assume a
newest-only protocol. Shared phase-exit evidence must cover ownership/read-only
isolation, typed errors/annotations, bounded completeness/search, stale revisions,
same-ID recovery/partial success, help/metadata and relevant tests. Reopen code
items if verification finds defects. Do not call all phases accepted because one
context call worked.

## Mandatory release gates

| Gate | Status | Required proof |
| --- | --- | --- |
| Named configuration/release/security/privacy/support owners and approved rollback | PENDING | Approved ownership/runbook references; placeholders are NOT ACTIVE SLAs |
| P0.18 actual Clerk verification and signed `azp` | PENDING | Approved real non-production Clerk → Convex issuer/signature/web-origin evidence, absent/wrong-claim rejection, existing user without provisioning |
| Resource/scope boundary and ordinary RPC rejection | PENDING | Original MCP opaque bearer rejected as ordinary Convex RPC auth/public-mutation identity; correct resource/scope preserved through allowlisted private facade |
| Actual Convex HTTP ingress | PENDING | Opaque Authorization reaches intended deployed action without broadening providers; synthetic router does not prove this |
| Both actual hosts and shared phase exits | PENDING | Connection, permissions, upgrade/refresh/revoke/reconnect, real workflows, metadata and current availability evidence for ChatGPT AND Claude |
| Currency migration and monetary presentation | PENDING | Legacy unknown units stay unknown; verified new snapshots, currency grouping/complete coverage and presentation accepted; no guessed historical currency |
| Grouped high-impact policy authorization | PENDING | Named policy approver; saved allow/review/blocked checks, policy-change invalidation, trusted browser binding when review is required, and expiry/replay tests |
| Privacy-safe deployed operational monitoring | PENDING | Approved aggregate bounded counters/alerts with finite safe labels; no auth-debug/PII payload logging; implementation/validation proof, not a promised dashboard |
| Baseline coverage and all included gaps | PENDING | Complete coverage mapping, both-host evidence, explicitly approved exclusions only |
| Release reference, P10.08 and explicit P10.09 core acceptance | PENDING | Authorized final artifact/evidence and sign-off; no publication implied |

If ingress rejects opaque Authorization before handler execution, mark BLOCKED
and stop. Do not add an OAuth provider or forward credentials into ordinary RPC
as an operational workaround. Directory approvals in P11 remain independent of
manual technical availability/core completion.

## Practical actual-host scenario matrix

Every row below requires **a separate actual run form per host**, including owner,
date, release, negotiated protocol, client version, proof and status. No actual
host run has been performed here. Use controlled data and separately approved
write effects; test duplicate values as different intentions only when deliberate.

| Scenario | Observable requirement / linked areas | ChatGPT run/status | Claude run/status |
| --- | --- | --- | --- |
| H01 Fresh identity, no Spendly user | Web setup guidance; no account provisioning, pending grant or unintended financial setup (P0.16, P10.07) | PENDING | PENDING |
| H02 Existing user, missing setup | Context supplies web onboarding link and null/unresolved defaults; no auto-created cycle/account/timezone (P0.10/.16) | PENDING | PENDING |
| H03 Chosen read-only OAuth | Discovery, registered callback/resource, PKCE, signed web identity; context and owned bounded reads; write challenge causes no effect (P0.01–.05/.11/.18) | PENDING | PENDING |
| H04 Denied/failed upgrade | Old read grant still works; old credentials not silently expanded (P0.07) | PENDING | PENDING |
| H05 Explicit ordinary upgrade | New read+write consent; normal approved create/edit and follow-up; high-impact remains denied (P0.05–.07/.14, P2–P7) | PENDING | PENDING |
| H06 Access expiry, refresh and absolute consent expiry | At-most-10m access, scope-preserving rotating refresh; 30d absolute expiry needs reconnect; replay revokes (P0.08/.18) | PENDING | PENDING |
| H07 Disconnect/revocation race | Spendly revocation rejects next request/private dispatch; host removal alone insufficient; in-flight effects/receipt checked (P0.08/.15/.18) | PENDING | PENDING |
| H08 Lost commit reply and reconnect | Recover receipt/retry SAME ID in correct namespace, one effect, no fresh prepare; expired receipt is not proof of no effect (P0.12, P3.10, P7.08) | PENDING | PENDING |
| H09 Partial batch/separate intentions | Earlier success persists; known failure explicit; unknown stops later attempts; tag/type survives subsequent failure (P0.13, P4.09, P6.05) | PENDING | PENDING |
| H10 Metadata/equivalent availability | Refresh tool descriptions/schema and approved flag-dependent catalog on both hosts; new tools never expand grants (P0.06/.11, P10.07) | PENDING | PENDING |
| H11 Timezone and date boundaries | Missing timezone clarifies relative dates, explicit dates work; local midnight/end-exclusive dates; no hidden preference mutation (P0.10, P1, P9.08) | PENDING | PENDING |
| H12 Representative full ordinary workflow | Resolve unambiguous cycle/category/account/tag, explicit create, clear/retain edit semantics, ledger effects, revision conflict and same-ID status; no implicit setup (P1–P7) | PENDING | PENDING |
| H13 Monetary reports and preferences | Verified units/unknown legacy rejection, separate currencies, complete bounded sources, hidden/uncategorized/zero-plan/overspending; currency change never converts history (P0.17, P9) | PENDING | PENDING |
| H14 High-impact scope separation | Ordinary write cannot prepare/commit high impact; grouped consent is explicit, operator flag required, approval link binds original connection (P8.01–.03) | PENDING | PENDING |
| H15 Ask-in-Spendly approval lifecycle | Exact effects/targets/revisions, 10m proposal/at-most-5m approval; deny/expire/stale/replay/reconnect do not bypass; lost reply recovers same ID (P8.02/.03/.15) | PENDING | PENDING |
| H16 Consequential approved scenarios | Authorized deletion/refund/history, archive/default clear, reconciliation, paired same-currency internal transfer; no bank payment/FX/historical reconstruction (P8.04–.14) | PENDING | PENDING |
| H17 Adversarial tenant/untrusted content | Foreign IDs and description/note injection cannot cross ownership/scope boundaries; ordinary RPC rejects opaque tokens (P0.03/.04, P10.03) | PENDING | PENDING |
| H18 Large histories/limits/deadlines | Explicit pagination/completeness, no unsafe sampled money sums, 429 retry bounded, timeout/partial status honest, 10m preference proposal expiry (P0.15, P3.03, P9.06, P10.04) | PENDING | PENDING |
| H19 Rollback rehearsal | Disable flags AND revoke, base shutdown ordering, stale catalog rejection, in-flight warning, preserved receipt retention and financial history (P10.05) | PENDING | PENDING |
| H20 Connection/privacy/support review | Approved endpoint/origin, consent upgrade/reconnect guidance and host-stored-data disclosure; named contact, not a claimed active SLA (P0.09, P10.06) | PENDING | PENDING |
| H21 Saved per-app permissions | Fresh full-scope consent defaults to in-chat access; exact custom choices persist, separate create/edit checks, allow/review/blocked each enforced at prepare and commit; changed policies invalidate pending sensitive actions. Existing grants retain browser review, original read-only grants need fresh OAuth for upgrades, and settings on one connection never affect another. Verify Save/Cancel, dirty dismiss, pending/failed/stale saves and disconnect, keyboard/mobile/theme behavior; no preview/sample route. | PENDING | PENDING |

These scenarios are practical representatives, **not a replacement for all
capability-specific checks**. Complete coverage links must show which exact
checks/evidence satisfy each item. Approval for one scenario does not authorize
all consequential operations or production data changes.

## Local fixture scope — explicitly synthetic

[`release-workflows.test.ts`](../../packages/backend/convex/mcp/release-workflows.test.ts)
uses the real SDK, in-memory HTTP router and database handlers with injected
Clerk-shaped identities and synthetic users/credentials. Its two labels are
**ChatGPT-shaped** and **Claude-shaped**, not host implementations/emulators.
It exercises missing-user non-provisioning, existing-user setup guidance,
read-default grants, denied upgrade preserving read access, explicit ordinary
reconnect, high-impact denial, lost-response SAME-ID recovery, server revocation,
public endpoint metadata and flag-dependent four/57-tool discovery. Each label
also exercises SDK protocol fixtures `2024-11-05`, `2025-03-26`, `2025-06-18`,
`2025-11-25`, `2026-07-28`. These protocol strings are test inputs, not proof that
either host negotiates them. Run commands are in [operations](operations.md).

Other foundation/OAuth, per-feature and cross-cutting adversarial/failure
tests provide additional local evidence through [coverage](coverage.md). The
fixture does not test an actual browser, provider signature, Convex ingress,
workspace policy, host metadata cache or deployed monitoring. No real-host
compatibility/acceptance status changes as a result of passing it.

## Complete acceptance register: 108/108 PENDING

There are **103 core items in phases 0–10**, plus **5 separate directory items in
phase 11**, for **108 total**. Every actual verification/acceptance track remains
PENDING, irrespective of code/local-test completion elsewhere. For each row,
replace a host PENDING with a run/proof reference only after actual authorized
execution; policy/operational items also need named sign-off evidence. An
inapplicable host action must have an explicitly approved rationale, not a fake
PASS. The final column is the acceptance disposition, not implementation status.

| Item | ChatGPT evidence | Claude evidence | Acceptance/sign-off |
| --- | --- | --- | --- |
| P0.01 | PENDING | PENDING | PENDING |
| P0.02 | PENDING | PENDING | PENDING |
| P0.03 | PENDING | PENDING | PENDING |
| P0.04 | PENDING | PENDING | PENDING |
| P0.05 | PENDING | PENDING | PENDING |
| P0.06 | PENDING | PENDING | PENDING |
| P0.07 | PENDING | PENDING | PENDING |
| P0.08 | PENDING | PENDING | PENDING |
| P0.09 | PENDING | PENDING | PENDING |
| P0.10 | PENDING | PENDING | PENDING |
| P0.11 | PENDING | PENDING | PENDING |
| P0.12 | PENDING | PENDING | PENDING |
| P0.13 | PENDING | PENDING | PENDING |
| P0.14 | PENDING | PENDING | PENDING |
| P0.15 | PENDING | PENDING | PENDING |
| P0.16 | PENDING | PENDING | PENDING |
| P0.17 | PENDING | PENDING | PENDING |
| P0.18 | PENDING | PENDING | PENDING |
| P1.01 | PENDING | PENDING | PENDING |
| P1.02 | PENDING | PENDING | PENDING |
| P1.03 | PENDING | PENDING | PENDING |
| P1.04 | PENDING | PENDING | PENDING |
| P1.05 | PENDING | PENDING | PENDING |
| P2.01 | PENDING | PENDING | PENDING |
| P2.02 | PENDING | PENDING | PENDING |
| P2.03 | PENDING | PENDING | PENDING |
| P2.04 | PENDING | PENDING | PENDING |
| P2.05 | PENDING | PENDING | PENDING |
| P3.01 | PENDING | PENDING | PENDING |
| P3.02 | PENDING | PENDING | PENDING |
| P3.03 | PENDING | PENDING | PENDING |
| P3.04 | PENDING | PENDING | PENDING |
| P3.05 | PENDING | PENDING | PENDING |
| P3.06 | PENDING | PENDING | PENDING |
| P3.07 | PENDING | PENDING | PENDING |
| P3.08 | PENDING | PENDING | PENDING |
| P3.09 | PENDING | PENDING | PENDING |
| P3.10 | PENDING | PENDING | PENDING |
| P4.01 | PENDING | PENDING | PENDING |
| P4.02 | PENDING | PENDING | PENDING |
| P4.03 | PENDING | PENDING | PENDING |
| P4.04 | PENDING | PENDING | PENDING |
| P4.05 | PENDING | PENDING | PENDING |
| P4.06 | PENDING | PENDING | PENDING |
| P4.07 | PENDING | PENDING | PENDING |
| P4.08 | PENDING | PENDING | PENDING |
| P4.09 | PENDING | PENDING | PENDING |
| P5.01 | PENDING | PENDING | PENDING |
| P5.02 | PENDING | PENDING | PENDING |
| P5.03 | PENDING | PENDING | PENDING |
| P5.04 | PENDING | PENDING | PENDING |
| P5.05 | PENDING | PENDING | PENDING |
| P5.06 | PENDING | PENDING | PENDING |
| P5.07 | PENDING | PENDING | PENDING |
| P5.08 | PENDING | PENDING | PENDING |
| P5.09 | PENDING | PENDING | PENDING |
| P5.10 | PENDING | PENDING | PENDING |
| P6.01 | PENDING | PENDING | PENDING |
| P6.02 | PENDING | PENDING | PENDING |
| P6.03 | PENDING | PENDING | PENDING |
| P6.04 | PENDING | PENDING | PENDING |
| P6.05 | PENDING | PENDING | PENDING |
| P7.01 | PENDING | PENDING | PENDING |
| P7.02 | PENDING | PENDING | PENDING |
| P7.03 | PENDING | PENDING | PENDING |
| P7.04 | PENDING | PENDING | PENDING |
| P7.05 | PENDING | PENDING | PENDING |
| P7.06 | PENDING | PENDING | PENDING |
| P7.07 | PENDING | PENDING | PENDING |
| P7.08 | PENDING | PENDING | PENDING |
| P8.01 | PENDING | PENDING | PENDING |
| P8.02 | PENDING | PENDING | PENDING |
| P8.03 | PENDING | PENDING | PENDING |
| P8.04 | PENDING | PENDING | PENDING |
| P8.05 | PENDING | PENDING | PENDING |
| P8.06 | PENDING | PENDING | PENDING |
| P8.07 | PENDING | PENDING | PENDING |
| P8.08 | PENDING | PENDING | PENDING |
| P8.09 | PENDING | PENDING | PENDING |
| P8.10 | PENDING | PENDING | PENDING |
| P8.11 | PENDING | PENDING | PENDING |
| P8.12 | PENDING | PENDING | PENDING |
| P8.13 | PENDING | PENDING | PENDING |
| P8.14 | PENDING | PENDING | PENDING |
| P8.15 | PENDING | PENDING | PENDING |
| P9.01 | PENDING | PENDING | PENDING |
| P9.02 | PENDING | PENDING | PENDING |
| P9.03 | PENDING | PENDING | PENDING |
| P9.04 | PENDING | PENDING | PENDING |
| P9.05 | PENDING | PENDING | PENDING |
| P9.06 | PENDING | PENDING | PENDING |
| P9.07 | PENDING | PENDING | PENDING |
| P9.08 | PENDING | PENDING | PENDING |
| P9.09 | PENDING | PENDING | PENDING |
| P10.01 | PENDING | PENDING | PENDING |
| P10.02 | PENDING | PENDING | PENDING |
| P10.03 | PENDING | PENDING | PENDING |
| P10.04 | PENDING | PENDING | PENDING |
| P10.05 | PENDING | PENDING | PENDING |
| P10.06 | PENDING | PENDING | PENDING |
| P10.07 | PENDING | PENDING | PENDING |
| P10.08 | PENDING | PENDING | PENDING |
| P10.09 | PENDING | PENDING | PENDING |
| P11.01 | PENDING | PENDING | PENDING |
| P11.02 | PENDING | PENDING | PENDING |
| P11.03 | PENDING | PENDING | PENDING |
| P11.04 | PENDING | PENDING | PENDING |
| P11.05 | PENDING | PENDING | PENDING |

## Authorized final release record — not yet created

Release/artifact reference: **PENDING**. Actual deployment owner/date: **UNASSIGNED
/ PENDING**. Actual-host evidence bundles: **PENDING / PENDING**. Currency/policy/
security/operations approvals: **PENDING**. Baseline coverage/exclusion disposition:
**PENDING**. P10.08 completion evidence and P10.09 explicit core acceptance:
**PENDING**. Phase 11 listing/publication authorization and proof: **PENDING**.
No automatic deployment, acceptance, directory submission or financial rollback
follows from completing this template.
