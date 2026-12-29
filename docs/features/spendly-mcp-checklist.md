# Spendly MCP integration — phased checklist

Implement the useful data operations from the [web features and actions inventory](spendly-web-action-inventory.md), one working slice at a time, through a shared remote server for ChatGPT and Claude.

**Planning baseline:** web inventory reviewed 2026-10-09, checkout `a1d2e73`.
**Design reference:** [Spendly MCP decisions](spendly-mcp.md).

This is a temporary implementation/acceptance checklist, not evidence that anything is shipped. The user subsequently authorized Phase 0 implementation/tests and local Phase 1 cycle-read implementation. The user then authorized Phase 2 code/local-test implementation. The user then authorized Phase 3 through Phase 11 code changes/local tests and remaining local MCP code preparation. That does not authorize deployment, provider changes, directory submission/publication or GitHub actions, nor does code authorization establish policy, operational sign-off or live-host acceptance. Issues and PRs remain the project-status source of truth. Delete/consolidate this scratch document when the feature ships, preserving completion evidence in PRs and tests.

## How to use it

- **R** = read/view/query data. **W** = create/change saved data, including deletion.
- Work in phase order. A later phase may reuse earlier capabilities rather than expose duplicate tools.
- Each item has a stable ID, such as `P3.02`, for linking tests/PR evidence.
- Each capability has two independent tracks. **Code/local tests** means its required implementation, automated tests, documentation and local permission/safety behavior are complete. Tick it from linked code/test evidence—even if the tool remains rollout-disabled. **Verification/acceptance** means its applicable deployed/provider checks and actual ChatGPT/Claude behavior are recorded. Local fixtures cannot tick that track. No placeholders or silent no-ops.
- A phase is **code-complete** when all applicable code/local-test boxes are checked; it is **accepted** only when verification/acceptance boxes and shared phase-exit checks pass on **both ChatGPT and Claude**. Verification may uncover defects that reopen a code box.
- Approval, deployment and directory publication are explicit operational requirements, not code completion or synthetic verification. Pure operational/sign-off items have no code checkbox; their acceptance box stays pending until the actual authorized action/evidence exists.
- Code progress does not grant rollout approval or authorize another phase. Security and high-impact entry gates remain in force.
- The full checklist deliberately expands beyond the first release. Later deletion, account administration, reconciliation, and transfer work stays disabled until its own safety gate is satisfied.
- Known web defects are not requirements to reproduce. Support the intended action with explicit, correct semantics.

## Phases at a glance

| Phase | Outcome | Code/local tests | Verification/acceptance |
| --- | --- | --- | --- |
| 0 | Secure remote connection, authentication, permissions, and reusable tool contracts | Complete | Pending |
| 1 | Find/read expense cycles | Complete | Pending |
| 2 | Create/rename/safely change dates of cycles | Complete | Pending |
| 3 | List/read/create expenses using existing setup | Not complete | Pending |
| 4 | Manage categories and category types | Not complete | Pending |
| 5 | Manage financial accounts and account types; read ledger history | Not complete | Pending |
| 6 | Manage tags and expense tag associations | Not complete | Pending |
| 7 | Edit expenses and copy cycle category configuration | Not complete | Pending |
| 8 | Separately gated destructive and high-impact operations | Not complete | Pending |
| 9 | Spending reports, dashboard-equivalent answers, comparison, and preferences | Partial: preferences read reused | Pending |
| 10 | Production readiness, coverage audit, and core-completion sign-off | Not complete | Pending |
| 11 | Public directory distribution, independently of manual availability | Not complete | Pending |

## Shared phase-exit checks

Record these in each phase's verification/acceptance evidence before enabling it or calling it accepted. Local implementation of another phase requires explicit authorization and cannot bypass a security entry gate:

- Behavior works end-to-end on both hosts, including representative follow-up requests.
- Read-only users cannot perform writes; user A cannot access user B's data, even through supplied IDs.
- Inputs, outputs, errors, and safety annotations match actual behavior; results provide stable IDs and enough context to continue a workflow.
- Lists use bounded results and explicit pagination/completeness. Search, filters, and sort behave consistently with totals.
- Writes have durable idempotency/recovery and appropriate revision checks; retries, stale values, and partial success cannot silently corrupt data.
- Relevant automated tests pass, and manual host checks are recorded in the phase's PR/verification evidence.
- Help/tool descriptions and connection metadata are refreshed. Existing published contracts remain compatible.

## Phase 0 — Secure foundation

**Goal:** Both hosts can connect as a Spendly user without gaining unintended backend access.

**Code/local tests: complete (18/18). Verification/acceptance: pending (0/18).** This is not deployment, actual Clerk verification, or ChatGPT/Claude acceptance. Shared phase-exit checks and **P0.18 verification** still block rollout. Cycle reads remain disabled by default; no monetary or financial-write tools are exposed. See [implementation/evidence and the live-gate procedure](spendly-mcp.md#phase-0-implementation-and-verification).

Local evidence covers permission/ownership isolation, consent rendering, timezone/date boundaries, typed SDK flows, server-issued write IDs, revisions/replay/status recovery, partial outcomes, cancellation/throttling, privacy/audit/retention and money snapshots. The former mixed-status items **P0.01/P0.02/P0.03/P0.07/P0.08/P0.18** now show implemented code separately from unverified non-production provider/runtime/host behavior. P0.18's code box covers the bounded synthetic harness and live-gate procedure—not closure of the live gate. Injected identities, an in-memory router, a bundle or setup directions cannot check acceptance.

- **P0.01:** Establish a stable HTTPS Streamable HTTP endpoint and SDK/protocol compatibility verified with both actual clients; do not assume newest-only support.
  - [x] **Code/local tests** — HTTP handler, configuration and SDK/protocol fixtures; deployed HTTPS and real clients remain unverified.
  - [ ] **Verification/acceptance**
- **P0.02:** Implement OAuth discovery, account linking, PKCE, and appropriate client identification/registration. Verify token issuer, audience/resource, expiry, and grants on every request.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P0.03:** Verify Clerk token behavior and implement a scope-preserving authenticated boundary to Convex, preferably a dedicated HTTP-action facade calling allowlisted internal functions. Do not forward MCP credentials into ordinary RPC or assume CLI ID-token compatibility. Prove original MCP credentials cannot authenticate to broader public mutations; audit direct identity readers as well as shared helpers.
  - [x] **Code/local tests** — allowlisted facade and existing-user/scope guards; actual Clerk and ordinary-RPC rejection remain unverified.
  - [ ] **Verification/acceptance**
- **P0.04:** Resolve the user from validated credentials, never caller-supplied user identity; enforce ownership of all referenced resources.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P0.05:** Offer read-only by default and explicit broad create/edit opt-in. Disclose “create and edit Spendly records”; no per-feature consent for ordinary writes already within that grant.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P0.06:** Keep high-impact operations separately gated. New tools must not silently expand read-only grants or bypass the later high-impact policy.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P0.07:** Explain missing write permission and offer reauthorization where supported; otherwise reconnect guidance. Failed upgrade preserves existing read access.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P0.08:** Implement expiry/refresh, disconnect/revocation, and reconnect behavior; revoked access is rejected within a documented bound, not merely hidden from a host UI.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P0.09:** Show one clear linking notice about financial data sharing and permissions; provide connection/privacy help without repeated per-call warnings.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P0.10:** Establish per-user timezone preference and relative-date handling. Ask when absent; allow explicit dates. No server-timezone guessing or preference mutation hidden inside read tools.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P0.11:** Define typed tool schemas, concise structured results, stable identifiers, permission errors, and accurate read/write/destructive annotations; do not accept arbitrary backend function execution.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P0.12:** Establish server-enforced durable write identity, replay/conflict behavior, revisions, and receipt/status recovery. Do not rely on the model remembering to invent/reuse a key.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P0.13:** Handle multiple requested writes individually with clear partial-success results; never create a fresh operation identity to retry an uncertain write.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P0.14:** Use clear instructions for explicit ordinary-write requests versus unapproved suggestions; honor host confirmations without claiming independently proven human intent.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P0.15:** Set timeout/rate/result-size limits, privacy-safe logs, and MCP provenance/audit recording. Do not log tokens or unnecessary financial payloads.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P0.16 — R:** Return authenticated user context, currency/timezone/defaults, minimal setup status, and available resource IDs. Missing Spendly setup gives actionable web setup guidance, not silent account provisioning.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P0.17:** Establish a stable money/currency contract before expense totals or monetary copying: persist verified currency identity for new expenses/plans and define safe treatment of legacy unknown currencies. Do not infer historical currency from today's preferences, sum unlike currencies, or convert implicitly. Group verified amounts by currency; reject a requested monetary total/copy when currency cannot be established safely.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P0.18:** Close the bounded authentication gate: record actual provider verification/resource binding for each enabled token format, scope preservation, authenticated existing-user lookup through the chosen facade, ordinary-RPC rejection, and connection/upgrade/refresh/revocation behavior on both hosts. Use non-production users and read-only context plus permission dry runs; no financial mutations, deployment, or provider changes without explicit approval. Preserve sanitized local/live evidence and unresolved failures. Synthetic verifier tests alone cannot complete this item.
  - [x] **Code/local tests** — bounded local authentication harness and sanitized live-gate procedure only.
  - [ ] **Verification/acceptance**

## Phase 1 — Expense cycle reads

**Web reference:** [Expense cycles](spendly-web-action-inventory.md#3-expense-cycles).

**Status:** The user's later request authorizes local implementation despite the outstanding Phase 0 live gate, not release or bypassing that gate. Cycle-read registration and every internal query remain disabled unless the operator explicitly sets `SPENDLY_MCP_CYCLE_READS_ENABLED=true` after P0.18 passes. **Code/local tests: complete (5/5). Verification/acceptance: pending (0/5).** All five capabilities have implemented contracts and local tests (60 cycle database/contract tests plus 4 SDK HTTP tests); local evidence does not establish actual host acceptance. See [Phase 1 implementation](spendly-mcp.md#phase-1-cycle-read-implementation).

- **P1.01 — R:** List cycles with stable IDs, names, dates, current/upcoming/history status, bounded pagination, and reliable date ordering.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P1.02 — R:** Get cycle details by ID and resolve the cycle containing an explicit date or the user's local today.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P1.03 — R:** Find by exact case-insensitive name and fuzzy/partial discovery; return candidate names/dates/IDs instead of silently choosing an ambiguous match.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P1.04 — R:** Support status filtering and previous/next lookup. Use start-inclusive/end-exclusive dates consistently, including adjacent cycles.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P1.05:** Require conversational confirmation of a fuzzy-selected cycle before a later write; exact unambiguous references can proceed normally. No embedding/search infrastructure required initially.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**

## Phase 2 — Basic cycle writes

**Goal:** A useful cycle-focused first slice, without deletion or expense migration.

**Code/local tests: complete (5/5). Verification/acceptance: pending (0/5).** Evidence: 86 cycle-write database/contract tests and 4 SDK HTTP tests pass; the full suite passes 686 tests, plus typechecks, focused lint, Knip and browser bundling. Independent read-only review found no additional scope/safety defects. Transactional bounds are explicit in the design document; they fail closed, never sample. No rollout is authorized. Both `SPENDLY_MCP_CYCLE_READS_ENABLED` and `SPENDLY_MCP_CYCLE_WRITES_ENABLED` must be exact `true`; write registration and every internal preflight/prepare/commit/receipt boundary enforce the default-off switch. Operators must close P0.18 verification and Phase 1 acceptance first. See [Phase 2 implementation](spendly-mcp.md#phase-2-cycle-write-implementation).

- **P2.01 — W:** Create a cycle with explicit name/start/end; validate real dates, nonblank name, and no overlap. Explain exclusive end dates in tool/help examples.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P2.02 — W:** Rename a cycle without changing dates or losing related data.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P2.03 — W:** Change dates only when no expenses reference the cycle **or any of its categories**. Enforce this transactionally with revision checks, not through a model precheck.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P2.04:** Explain overlap, invalid ranges, stale revisions, and blocked edits without fallback writes. Do not implicitly copy categories or move expenses.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P2.05:** Verify creation/rename/date-edit flows with retries and both host permission levels before moving to expenses.
  - [x] **Code/local tests** — automated creation/rename/date-edit and retry/permission scenarios.
  - [ ] **Verification/acceptance**

## Phase 3 — Expense reads and creation

**Web reference:** [Expenses](spendly-web-action-inventory.md#2-expenses). Use existing web-configured categories/accounts/tags; full management of those entities is not a prerequisite.

**Status:** All ten code/local-test tracks are complete; no financial rollout or host acceptance is established. The expense slice has 220 tests (61 reads, 151 writes/contracts, 8 SDK); all 906 local regression tests pass. Independent review findings were fixed with regressions, including pre-effect terminal budgeting, compact batch outcomes and legacy receipt recovery. Expense reads require cycle reads plus `SPENDLY_MCP_EXPENSE_READS_ENABLED=true`; expense creation additionally requires `SPENDLY_MCP_EXPENSE_WRITES_ENABLED=true`. All default off and are rechecked at internal boundaries. Earlier live/phase acceptance and money migration/presentation gates remain open. Page totals are explicitly partial, and unknown historical currency never becomes today's preference. Account debits require a persisted verified account currency. See [Phase 3 implementation](spendly-mcp.md#phase-3-expense-read-and-creation-implementation).

- **P3.01 — R:** List/get/recent expenses with amount/date/note, cycle/category/account/tag IDs and names, currency context, and provenance.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P3.02 — R:** Filter by cycle, category, Uncategorized, account, unassigned account, and tags with documented all-selected-tags semantics.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P3.03 — R:** Support bounded search/sort/page results and complete filtered count/totals, or explicitly label partial results. Apply P0.17: group verified monetary totals by currency and reject unsafe unknown-currency totals; a partial-results label alone does not make money sums safe. Never present a 500-row sample as full history.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P3.04 — R:** Read only the supporting account/category/type/tag choices needed to resolve an expense request, with ownership and active/archived constraints.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P3.05 — W:** Create an expense with amount, date, optional account/category/note, and tag IDs; validate ownership, money precision, and category/date relationship.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P3.06:** Use established defaults when omitted and disclose resolved values. Ask if no valid default exists or choices conflict; never guess an amount, currency, or ambiguous account.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P3.07:** Distinguish omitted account/category from an explicit unassigned/uncategorized request. Do not silently debit a default account or infer a category after the user explicitly rejected it.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P3.08:** Define cycle-less creation behavior explicitly: honor an unambiguous supported request or explain the setup requirement; never silently create a cycle or change the date.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P3.09:** Record the expense and any linked account debit/ledger effect atomically; validate warnings/defaults again at commit and return actual recorded values.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P3.10:** Verify lost-response retries, repeated host deliveries versus intentionally repeated expenses, insufficient/negative-balance warnings, currency mismatch, invalid categories, and archived accounts. Distinct user intentions must not be deduplicated merely because values match.
  - [x] **Code/local tests** — automated failure, retry, deduplication and monetary-safety scenarios.
  - [ ] **Verification/acceptance**

## Phase 4 — Categories and category types

**Web references:** [Categories](spendly-web-action-inventory.md#4-categories), [Category types](spendly-web-action-inventory.md#5-category-types).

**Status:** All nine code/local-test tracks are complete, with 161 Phase 4 tests and 1,067 total passing local tests. Rollout and actual-host acceptance remain separate. Category reads require expense reads and `SPENDLY_MCP_CATEGORY_READS_ENABLED=true`; category/type/plan writes additionally require `SPENDLY_MCP_CATEGORY_WRITES_ENABLED=true`. Both are default off and rechecked at internal boundaries. Earlier live/host and currency migration/presentation gates remain open. Prior plans are never treated as actual spending, and hidden categories still count toward spending/plans. See [Phase 4 implementation](spendly-mcp.md#phase-4-category-and-type-implementation).

- **P4.01 — R:** List/get categories within a cycle, including hidden state, type/icon/plan, and usage/expense context; distinguish same-named categories in different cycles.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P4.02 — R:** Return prior-cycle unused category suggestions and clearly distinguish prior planned amounts from prior actual spending.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P4.03 — W:** Create a category with name/icon/optional owned type/nonnegative plan; validate consistently, not via weaker ordinary web handlers.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P4.04 — W:** Edit name/icon/type/plan; explicitly clear type or plan, retain omitted values, and support zero plan without silent no-ops.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P4.05 — W:** Hide/restore a category, explaining that spending/plans remain included in totals.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P4.06 — W:** Populate/save a category plan from previous actual spending only when requested; return source cycle, verified currency, and actual value used. Apply P0.17: source and destination currency must match; reject unknown/mixed currency rather than creating an unsafe plan.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P4.07 — R:** List/get category types with name/color and usage across cycles.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P4.08 — W:** Create/edit category-type name/color with documented duplicate-name rules and valid color values; preserve unrelated order metadata.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P4.09:** Support explicit “create type, then category” workflows without hiding partial writes or claiming cancellation rolls back an independently saved type.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**

## Phase 5 — Financial accounts and account types

**Web references:** [Financial accounts](spendly-web-action-inventory.md#6-financial-accounts), [Account types](spendly-web-action-inventory.md#7-account-types).

**Status:** All ten code/local-test tracks are complete, with 177 Phase 5 tests, a receipt-maintenance regression and 1,245 total passing tests. Independent follow-up verified the referenced-type fix; this does not establish rollout or actual-host acceptance. Account reads require category reads and `SPENDLY_MCP_ACCOUNT_READS_ENABLED=true`; account/type writes additionally require `SPENDLY_MCP_ACCOUNT_WRITES_ENABLED=true`. Both default off and are checked at private boundaries. Account/ledger units come only from persisted identity/snapshots, never current preference fallback. Current/opening balances are not historical ledger balances. Earlier live/host and currency migration/presentation gates remain pending. See [Phase 5 implementation](spendly-mcp.md#phase-5-account-and-ledger-implementation).

- **P5.01 — R:** List/get active/archived accounts with resolved type/nature, currency, opening/current balance, default/archive flags, and provenance.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P5.02 — R:** Read complete or explicitly bounded balance summaries grouped by currency; distinguish current from historical balances and avoid FX assumptions.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P5.03 — R:** Read paginated ledger entries with dates/type/note, signed amount, balance-after, provenance, and linked record IDs where available.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P5.04 — W:** Create account with name/type/opening balance, validating type/currency/precision. Explain opening ledger effect and whether it becomes default.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P5.05 — W:** Edit name/type, retaining an existing archived type where supported and rejecting newly assigned archived types. Do not rewrite opening balance.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P5.06 — W:** Set an active default account and return its effect on future expenses. No guessed replacement default.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P5.07 — R:** List/get account types and usage/deletion eligibility, including archived-account usage.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P5.08 — W:** Create/edit account-type name/icon/color/asset-liability nature; support clearing style. Nature changes are blocked while referenced.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P5.09 — W:** Restore missing default account types without overwriting edited types or silently reactivating archived matches.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P5.10:** Validate account/type capacity, opening-date semantics, archived metadata edits, and zero/negative balances; no sign-conversion assumptions.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**

## Phase 6 — Tags

**Web reference:** [Tags](spendly-web-action-inventory.md#8-tags).

**Status:** All five code/local-test tracks are complete, with 118 Phase 6 tests, a receipt-maintenance regression and 1,364 total passing tests. Independent bounded review found no actionable issues; this does not establish rollout or actual-host acceptance. Tag reads require account reads plus `SPENDLY_MCP_TAG_READS_ENABLED=true`; tag writes additionally require `SPENDLY_MCP_TAG_WRITES_ENABLED=true`. Both default off and are enforced at private boundaries. Usage is user-wide and explicitly bounded; tag-only expense changes do not touch money or other expense fields. Earlier live/host acceptance remains pending. See [Phase 6 implementation](spendly-mcp.md#phase-6-tag-implementation).

- **P6.01 — R:** List/get tags with usage/counts and bounded name search; usage is user-wide, not shared between users.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P6.02 — W:** Create/reuse a tag with explicit duplicate-name semantics; do not report creating a new record when returning an existing one.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P6.03 — W:** Rename a tag while retaining existing expense associations; disambiguate duplicate names with IDs.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P6.04 — W:** Assign/remove/clear tags on an expense without overwriting unrelated fields, using expense revisions and idempotency.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P6.05:** Support creating a tag and then an expense, making separate persistence and partial failures visible. Do not claim atomic multi-tool transactions.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**

## Phase 7 — Expense editing and cycle copying

**Web references:** [Expenses](spendly-web-action-inventory.md#2-expenses), [Expense cycles](spendly-web-action-inventory.md#3-expense-cycles).

**Status:** All eight code/local-test tracks are complete, with 115 Phase 7 tests, a dual-namespace maintenance regression and 1,480 total passing local tests. Independent follow-up verified the legacy-note fix; this does not establish rollout or actual-host acceptance. Expense edits require tag writes, expense creation and `SPENDLY_MCP_EXPENSE_EDITS_ENABLED=true`; copying requires cycle/category writes and `SPENDLY_MCP_CYCLE_COPY_ENABLED=true`. Both default off. Earlier live/host and monetary migration/presentation gates remain open. Unknown original ledger units cannot justify refunds; copy-none is not copy-all, and copied plans require verified compatible currency. See [Phase 7 implementation](spendly-mcp.md#phase-7-expense-edit-and-cycle-copy-implementation).

- **P7.01 — W:** Edit expense amount/date/account/category/note/tags; distinguish unchanged, cleared, and replaced fields.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P7.02 — W:** Clear note/category/account/tag associations correctly; no omission-based silent retention. Explicit account detach refunds its prior balance effect.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P7.03:** Re-resolve cycle/category when date changes. Reject incompatible assignment or ask for a valid category; do not silently move money or discard category intent.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P7.04:** Update account balances/ledger effects atomically for amount/account changes; support retaining an existing archived account but not assigning a new archived account.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P7.05 — W:** Create a cycle by copying chosen category configuration: source, selected categories, optional prior plans, and explicit overrides.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P7.06:** Distinguish copy-all/copy-none/subset; preserve type/icon/visibility/order and valid plans. Apply P0.17 when copying monetary plans: preserve verified currency and require destination compatibility; reject unsafe unknown/mismatched currency. Never copy expenses or create duplicate category types implicitly.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P7.07:** Bind copied data/defaults to a reviewed snapshot or revalidate changes before commit; category edits must not evade freshness checks.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P7.08:** Verify expense revision conflicts, backdated corrections, account refunds/debits, and source changes between preview and commit.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**

## Phase 8 — High-impact and lifecycle operations

**Entry gate for rollout:** Earlier slices must have passed their exit checks. They have not yet passed live/host acceptance; local Phase 8 implementation does not close that gate. Broad create/edit access alone must not enable the high-impact actions below.

**Local status:** All fifteen implementation tracks are code/local-test complete. Full validation passes 1,592 tests; the indexed account-type integrity fix was independently verified. This is not approval of the grouped policy or rollout; all acceptance tracks remain pending.

**Local design:** A separately requested/consented grouped `spendly:high-impact` grant plus signed-in Spendly browser approval of each exact operation. Approval binds user, original connection, targets/effects, expiry and raw snapshots, and is consumed atomically once. Model confirmation cannot approve. `SPENDLY_MCP_HIGH_IMPACT_ENABLED` remains default-off. Policy approval and real Clerk/host behavior remain acceptance work. See [Phase 8 implementation](spendly-mcp.md#phase-8-high-impact-implementation).

- **P8.01:** Approve and implement a grouped high-impact authorization policy, separate from ordinary write consent. Explain destructive/financial effects during authorization, not one OAuth prompt per entity.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P8.02:** Implement an appropriate trustworthy approval mechanism for consequential actions, bound to user, targets, exact effects, expiry, and revisions/snapshots. A model-supplied `confirmed: true` is not independently verified approval.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P8.03:** Provide preview/impact information, fresh commit validation, single-use approval where required, and replay-safe recovery. Approval failure/expiry must not downgrade into an ordinary write.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P8.04 — W:** Delete an expense, showing refund effects; retain compensating ledger history, including archived-account refunds.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P8.05 — W:** Delete an empty cycle only when neither it nor any category has referenced expenses; disclose cascading category deletion.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P8.06 — W:** Delete a category with affected-expense count; uncategorize expenses without deleting them or altering balances.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P8.07 — W:** Delete a category type with affected-category count; clear type assignments without deleting categories/expenses.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P8.08 — W:** Delete a tag with affected-expense count; detach it without changing money values.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P8.09 — W:** Delete an unused account type; recheck usage at commit, including archived accounts.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P8.10 — W:** Archive/reactivate an account with explicit effects on new assignments/defaults; preserve history/balance and do not restore old default implicitly.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P8.11 — W:** Archive/reactivate account types, explaining continued existing use and preventing new assignments where appropriate.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P8.12 — W:** Reconcile actual account balance with date/note, exact difference preview, no-op handling, revisions, and ledger entry.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P8.13 — W:** Record an internal same-currency transfer with explicit source/destination/amount/date/note, both revisions, paired ledger entries, and atomic balance updates. This is not bank payment execution.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P8.14:** Handle negative-balance warnings and backdating honestly; do not promise historical snapshot recalculation, FX conversion, or transfer reversal.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P8.15:** Test stale/changed targets, expired/replayed approvals, lost responses, cross-user references, blocked deletion, and revoked high-impact access on both hosts.
  - [x] **Code/local tests** — automated approval, stale-target, replay and authorization scenarios.
  - [ ] **Verification/acceptance**

## Phase 9 — Reports and preferences

**Web references:** [Dashboard/comparison](spendly-web-action-inventory.md#1-dashboard-and-comparison), [Settings](spendly-web-action-inventory.md#9-settings).

**Status:** All nine code/local-test tracks are complete, with 146 Phase 9 tests, a receipt-maintenance regression and 1,739 total passing local tests. Independent follow-up verified the relative-date cursor and ten-minute preference-preparation fixes, with no further actionable findings in its bounded scope. This is not rollout or actual-host acceptance. Reports require tag reads and `SPENDLY_MCP_REPORTS_ENABLED=true`; ordinary preference writes independently require tag reads and `SPENDLY_MCP_PREFERENCES_WRITES_ENABLED=true`. Both default off. Reports require verified recorded units and explicit complete bounded coverage; preference changes never convert/relabel historical money. Earlier live/host and monetary migration/presentation gates remain open. See [Phase 9 implementation](spendly-mcp.md#phase-9-reports-and-preferences-implementation).

- **P9.01 — R:** Return cycle spent/planned/remaining/over amounts, date/status/progress, category/type breakdowns, and recent activity as text/structured data.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P9.02 — R:** Return category plans/actuals/prior-cycle spending and filtered expense counts/totals with complete coverage or explicit limitations.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P9.03 — R:** Support useful name/spent/planned/remaining sorting and budget/status filters; do not reproduce the web's placeholder amount sorts.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P9.04 — R:** Compare 2–5 cycles with aggregate/per-cycle/category-name metrics and missing/no-plan states; disclose duplicate-name merging and include uncategorized contributions consistently.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P9.05:** Verify the P0.17 money contract across every report: separate totals by verified currency or explicitly reject unsafe totals/copies, including legacy unknown data. No implicit FX conversion, historical reinterpretation, or retroactive assumption that earlier monetary writes were safe.
  - [x] **Code/local tests** — implement and automate every report's money-contract checks.
  - [ ] **Verification/acceptance**
- **P9.06:** Do not truncate underlying data silently or cap displayed percentages in ways that conceal overspending. Empty, hidden-category, zero-plan, large-history, and mixed-currency cases are tested.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P9.07 — R:** Read currency/timezone/default preferences and explain defaults used in queries/writes.
  - [x] **Code/local tests** — reused from P0.16 context/preferences contracts, descriptions and local tests; independent from live/host acceptance.
  - [ ] **Verification/acceptance**
- **P9.08 — W:** Update supported currency/timezone preferences with explicit intent and permissions. Explain that currency changes do not convert existing money or rewrite ledger history.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P9.09:** Return user-openable links for relevant records where useful; links supplement structured IDs and do not bypass authentication.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**

## Phase 10 — Release and core completion

**Status:** Seven code/local-test tracks are prepared, not release/core acceptance. The executable audit maps all 108 stable capability IDs, 57 registered tools and 274 inventory records (96 explicitly labelled R/W), with existing exclusions only and no identified included gaps in this bounded source audit. Cross-cutting suites and public help cover local readiness; `pnpm mcp:check` runs the combined checks without deployment. All 108 acceptance tracks remain pending. Production owners/monitoring, signed identity and deployed ingress, actual ChatGPT/Claude, monetary migration/presentation, policy approval, release reference and final sign-off remain open. Independent review attempts were interrupted by provider limits; no clean independent-review sign-off is claimed. See [coverage](../mcp/coverage.md), [operations](../mcp/operations.md), [acceptance](../mcp/acceptance.md) and [Phase 10 implementation](spendly-mcp.md#phase-10-local-release-readiness-implementation).

- **P10.01:** Verify all feature-phase exit checks; map each selected capability to its tool/contract, automated test, and actual ChatGPT/Claude verification evidence.
  - [x] **Code/local tests** — prepare the complete capability-to-contract/test/evidence mapping.
  - [ ] **Verification/acceptance**
- **P10.02:** Audit every R/W item in the baseline web inventory: map it to a completed capability with verification evidence or an explicitly approved exclusion. Identified gaps may be tracked during implementation, but any unresolved included gap blocks this item and core acceptance. Group repeated page affordances into shared operations; changing the accepted baseline requires explicit approval.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P10.03:** Run adversarial authorization, read-only/high-impact enforcement, injection/untrusted-description, token-revocation, and tenant-isolation tests.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P10.04:** Run failure tests for timezones/date boundaries, money precision, stale revisions, defaults changing mid-operation, retries, partial success, search/pagination, and large histories.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P10.05:** Deploy the production endpoint with secrets management, bounded errors, privacy-safe monitoring, rate limits, rollback, and operational ownership.
  - [x] **Code/local tests** — production configuration, rollback/runbooks and operational safeguards prepared; not deployment.
  - [ ] **Verification/acceptance**
- **P10.06:** Publish manual-connection instructions for both hosts, permission/reconnect/disconnect guidance, privacy notice, supported capabilities, limitations, and recovery from uncertain writes.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**
- **P10.07:** Verify fresh-user connection and existing-user flows on both hosts, metadata refresh, representative real workflows, and equivalent capability availability. Missing app setup gives web guidance.
  - [x] **Code/local tests** — automated connection/workflow fixtures prepared; not actual-host verification.
  - [ ] **Verification/acceptance**
- **P10.08:** Record a final release reference and completion evidence; no advertised included capability is a stub, broken clear operation, or UI-only promise.
  - **Code/local tests:** Not applicable as a standalone code deliverable; this is an authorized operational/sign-off requirement. Any resulting defects reopen the relevant implementation item.
  - [ ] **Verification/acceptance**
- **P10.09:** Obtain explicit core-completion acceptance against this baseline; remove/consolidate scratch notes into shipped documentation/tests and retain external publication work in its issue/PR.
  - **Code/local tests:** Not applicable as a standalone code deliverable; this is an authorized operational/sign-off requirement. Any resulting defects reopen the relevant implementation item.
  - [ ] **Verification/acceptance**

## Phase 11 — Public directory distribution

**Status:** Three code/local-test tracks are prepared: internal listing draft/copy, existing brand-asset reference, five positive/three negative review cases, private reviewer-access procedure, privacy/support and release-note drafts, pending publication ledger, fail-closed artifact validation, title/annotation checks and manual-versus-directory guidance. Exact informational `/mcp` and `/terms` routes are public in source, while consent/connection/approval routes remain protected. This is not an uploadable vendor package, verified production endpoint, provisioned review account, approved legal/support page or actual submission/publication. All 108 acceptance tracks remain pending, along with earlier live/money/policy/operational gates. See [directory preparation and blockers](../mcp/directory/README.md).

Manual connections launch without waiting for reviews. Public listings remain a desired delivery goal, **not a prerequisite for core technical completion**.

- **P11.01:** Prepare ChatGPT listing assets, verified production endpoint/auth, privacy/support information, and review/test access satisfying current requirements.
  - [x] **Code/local tests** — prepare listing assets and supporting endpoint/auth/privacy/test-access material.
  - [ ] **Verification/acceptance**
- **P11.02:** With explicit publication authorization, submit and resolve review feedback; verify the published listing and account-linking/tool flows.
  - **Code/local tests:** Not applicable as a standalone code deliverable; this is an authorized operational/sign-off requirement. Any resulting defects reopen the relevant implementation item.
  - [ ] **Verification/acceptance**
- **P11.03:** Prepare Claude directory listing requirements, documentation, auth/test access, and support/privacy information.
  - [x] **Code/local tests** — prepare directory documentation, auth/test access and support/privacy material.
  - [ ] **Verification/acceptance**
- **P11.04:** With explicit publication authorization, submit and resolve feedback; verify published discovery, account linking, and tool flows.
  - **Code/local tests:** Not applicable as a standalone code deliverable; this is an authorized operational/sign-off requirement. Any resulting defects reopen the relevant implementation item.
  - [ ] **Verification/acceptance**
- **P11.05:** Update connection documentation to distinguish manual installation and public discovery; record actual approval/publication evidence for both platforms.
  - [x] **Code/local tests**
  - [ ] **Verification/acceptance**

## Explicit exclusions from core completion

These web features do not require equivalent financial MCP tools:

| Excluded area | Reason |
| --- | --- |
| Menus, tabs, drawers, calendar/emoji/color pickers, hover states, responsive layout, theme/sidebar preferences | Browser interaction; preserve their useful data/query semantics instead |
| Dashboard grouped/simple display preference and setup-reminder dismissal | Web presentation/reminder state, not essential financial operations |
| Clerk signup/login/profile editing/sign-out screens | Identity-provider UI; account linking/revocation is covered separately |
| Full onboarding wizard, path/progress transitions, automatic new-user provisioning, category-draft replacement | Initial setup stays in web; ordinary resource management is included without destructive wizard orchestration |
| Marketing/pricing/donation screens, screenshot previews, FAQs/terms/docs browsing/search | Content/navigation, not financial-data actions |
| Bulk transaction/atomic-batch promises, permanent account deletion, receipt upload, recurring/split expenses, imports/exports, bank sync/payments, FX conversion | Not established as web capabilities in this baseline |
| Arbitrary-period/daily-series reports, forecasting, trend deltas/averages, interactive embedded charts/forms | Beyond the selected current-web baseline; structured existing report equivalents are included |
| Automatic migration of expenses after editing cycle dates | Outside the original Web action inventory; newer Web reassignment is separate, and the MCP date-change guard remains in force |

No operation is “covered” merely because a backend/CLI function exists. Conversely, a browser-only exclusion must not hide a missing underlying data action. Future scope changes require explicit acceptance rather than quietly unchecking requirements or relabeling gaps as exclusions.

## What “completed” means

**Core Spendly MCP integration is complete** when both tracks of every applicable item in phases **0–10** are checked (and pure operational/sign-off items are accepted), all shared exit checks have evidence, selected baseline actions work on both hosts, no unresolved included capability gaps remain, and final acceptance is recorded. Documenting a missing included action does not make it complete; removing it from the baseline requires explicit approval. An early cycle/expense release is useful but is not completion of this full baseline.

**Public directory rollout is complete** when Phase **11** preparation is complete and its acceptance track records actual authorized published listings. A submitted application is not a published listing. The entire checklist is complete only when both outcomes are achieved.

Completion does not mean every UI click has a tool, that excluded features exist, or that future product additions are already supported.

## Future feature rule

For every new Spendly feature after the baseline ships, its normal issue/PR must:

1. Decide whether its useful data actions belong in MCP; record why if excluded.
2. Add/update tools and structured contracts alongside the feature when applicable, without breaking published contracts.
3. Preserve per-user ownership and read-only boundaries; existing broad write grants may cover ordinary create/edit additions, but high-impact powers require separate gating/disclosure.
4. Add automated tests and actual host verification for the new capability, including write/retry safety; update shipped help and refresh metadata.
5. Update the web inventory or authoritative capability coverage when behavior changes.

Treat subsequent additions as ordinary feature work, not an indefinite reopening of the initial integration milestone. Any newly discovered gap in the accepted baseline is a bug, not automatically a future enhancement.
