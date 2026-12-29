# Spendly Web / CLI / MCP — gaps and feature matrix

## Scope

**Scope:** the original 153 Web/CLI feature rows at `9f57f5b`, checked against
the local MCP implementation. The [current Web/CLI baseline](../reference/spendly-web-cli-feature-matrix.md)
has since gained new behavior. The original row and P1 counts below do not
include that newer work.

Web/CLI cells retain that baseline's feature definitions and existing deferrals;
the MCP column is checked against the current contracts and handlers. This is a
source snapshot, **not** a fresh browser audit of every baseline row, a deployment
claim, or proof that no uncatalogued feature exists. No percentage-parity score
is claimed. The capability manifest checks the documented inventory snapshot,
not full parity with newer Web behavior or actual-host acceptance.

**Newer Web cycle behavior:** Web now shows an inclusive last day and converts
it to the exclusive stored end. Its cycle saves can add previously unassigned
expenses and move expenses out after user confirmation. CLI and MCP retain their
exclusive-end contracts and do not perform those reassignment flows. A native
Web move records Web as the latest source and advances the expense revision,
invalidating an already-prepared MCP edit. The newer Web cycle, category, and
expense-entry flows are outside the original audit. Clearing a category plan in
Web also removes its currency evidence and invalidates older MCP previews that
depend on the plan. The one-off cycle correction script was not run.

**MCP availability is local code only.** It remains subject to OAuth scopes,
per-app permissions, rollout flags, ownership, evidence and resource limits.
The full connector is not deployed or accepted on actual ChatGPT/Claude hosts.

## Legend

| Marker | Meaning |
| --- | --- |
| Web/CLI ✅ / ❌ | Supported / no native built-in action in the referenced baseline; not a live verification result. |
| Code | Implemented in local MCP code, not necessarily enabled or shipped. |
| Code† | Implemented, but money evidence, currency or legacy-data limitations are material; see G01. |
| Partial | Only part of the stated outcome or guarantee matches. |
| Equivalent | Same useful outcome through a different workflow; not identical API/UI or atomicity. |
| N/A | Surface-specific interaction; not automatically a product backlog item. |
| Outside scope | Explicitly excluded MCP workflow, rather than missing ordinary resource tools. |
| Check | Unverified evidence or gate; never treat as supported/accepted. |

Missing native controls are not the same as missing data: an assistant can
sometimes derive an answer from complete results or use multiple tools. Those
cases are marked **Partial/Equivalent**, not advertised as a one-call feature.
A lower-bound usage count is never proof that an item is unused.

## Code priorities and separate validation

- **P1:** code changes essential for safe, dependable use with existing data.
- **P2:** code changes for useful, frequent finance workflows after the foundations.
- **P3:** optional code improvements; not first-release requirements.
- **🧪 Validate:** existing behavior needs verification; no additional code change
  is currently identified. Excluded from P1/P2/P3 counts.
- **🚀 Rollout:** authorized deployment/configuration work, not a code-change priority.
- **Deferred:** not scheduled for this MCP-focused scope, including surface-only
  controls and low-value cosmetic parity.
- **—:** no additional feature-specific code or validation task identified.
  Shared compatibility dependencies and overall host acceptance still apply.

P1/P2/P3 are reserved for known code/config changes, including shared money or
metadata fixes affecting several feature rows. They do not mean rebuilding
existing tools. A test run, audit, approval or deployment alone never earns a code
priority. If validation discovers a defect, record its code fix separately.

**Across the 153 baseline rows:** **P1: 23 · P2: 15 · P3: 6 · 🧪 Validate: 9 ·
Deferred: 49 · —: 51.** These count affected feature rows, not unique tasks;
summary gap/release rows are not added again. Validation is still required after
code changes; the nine 🧪 rows are specifically validation-only work.

**Original P1 sequence: 23/23 locally complete — F001 (`0aa6ec2`), F002 (`b43a3da`), F003 (`af9bf56`), F004 (read-only scope), F005 (read-only browsing), F008 (read-only comparison), F023 (read-only filtered totals), F027 (known-currency creation verification), F028 (known-currency edit verification), F039 (known-currency deletion verification), F040 (recorded expense provenance verification), F050 (known-currency cycle-plan copy/override verification), F052 (individual copied-plan clearing verification), F058 (cycle category details verification), F060 (category budget metrics verification), F079 (read-only account detail verification), F082 (recorded account and ledger provenance), F083 (known-currency account creation verification), F084 (chosen opening date and CLI timezone fix), F088 (known-currency reconciliation, approval disclosure and CLI timezone fix), F089 (known-currency transfers, approval disclosure and CLI timezone fix), F109 (preferred-currency disclosure), F149 (revision preconditions, linked snapshots and replay).**
A **✅ Local complete** marker means the agreed feature slice is implemented,
reviewed and committed. It does not complete shared gaps such as G01 or claim
rollout, unrestricted legacy-data compatibility, or actual-host acceptance.

**P1 working convention:** all 23 items use one continuing branch/worktree,
sequentially. Any item-specific thread must reuse that existing P1 checkout,
not create another worktree. Explain the next user flow first, wait for approval
before implementation, and commit only the current item's changes when asked.
Update the local-completion markers without treating host validation as complete.
All original feature slices are recorded locally; shared compatibility, release gates and host acceptance are tracked separately below.

Historical Web/CLI deferrals remain documented. These are proposed planning
decisions, not permission to implement, deploy, publish or change live records.

### P1 — Essential code changes

- [ ] **G01: Resolve recorded money and existing-data interoperability first.**
  Agree on the cross-surface money contract before implementation; provide a
  reviewed compatibility path for existing accounts/history and compatible
  evidence on new writes. Never infer historical currency from today's preference
  or silently convert it.
- [ ] **G02: Make currency-change effects truthful everywhere.** F109 fixes the
  local MCP preference disclosure for native labels, future defaults and
  preserved recorded amounts. Actual-host acceptance is not yet verified;
  existing-money interoperability remains G01.
- [ ] **G06: Finish revision/provenance coverage.** Update remaining native writers;
  retain raw snapshot checks and refuse stale cross-surface overwrites.
- [ ] **G11: Add the missing Web/CLI timezone setting.** Expose the shared stored
  timezone through a general editor/command, reusing MCP's existing setting tools.
  Verification of existing relative dates/ranges belongs under 🧪 G08 below.
- [ ] **R05/R06: Verify integration gates against the review head.** The capability
  manifest was reconciled with the updated baseline inventory. Record release-gate
  and host evidence separately; a clean source audit is not rollout approval.

### P2 — Useful code improvements after connecting

- [ ] **G03: Broaden expense search.** Match meaningful date/description/category/
  account details with structured filters; keep counts/totals consistent and ask
  the user to disambiguate records instead of guessing.
- [ ] **G07: Supply complete account totals.** Cover the full requested account set,
  not one matched page, using the agreed money contract and honest unknown units.
- [ ] **G04: Save new tags with their expense atomically.** Reuse CLI's draft
  behavior for Web/MCP; failed or abandoned combined saves must not leave tags.
- [ ] **G09/G10: Support useful budget/usage queries reliably.** Add missing native
  budget-presence and In use/Unused selection where justified. Use complete bounded
  results or verified aggregates; lower-bound zero never proves deletion is safe.
  Global usage ordering must cover more than just the first loaded page.
- [ ] **G13: Align duplicate-tag outcomes.** Make reuse/conflict rules predictable
  across surfaces, distinguish ambiguous names and never turn rename into merge.
- [ ] **C01–C03: Finish useful CLI finance counterparts.** Expense sorting, cycle
  filters/sort, previous actuals/suggestions and plan-from-actual reuse existing
  data behavior. These are not requests for duplicate MCP tools.

### P3 — Optional code improvements

- [ ] **G05/C04: Bounded atomic category/plan setup.** Several reviewed drafts can
  save together; keep this separate from independent-operation batches and a
  general transaction API.
- [ ] **C07: Useful CLI account-type maintenance.** Usage/eligibility listing and
  default-type restoration; keep existing delete-preview checks. Custom styling
  during creation and style-clearing parity remain Deferred.
- [ ] **W01–W03: Better native Web explanations/previews.** Consider normalized
  expense/balance previews, assignment reasons and reviewed-copy snapshot guards.
  MCP already has corresponding preparation/guard behavior.

### Deferred — not useful MCP feature work

UI state/widgets, themes, tabs, sidebars, expand/collapse, filter pills, desktop
pagination controls, icon/color parity, retained-entry forms, inline type-entry
controls, terminal emulation/completion/colors, local keychain controls, wizard
orchestration, marketing/docs screenshots and clipboard interactions. Useful data
operations behind these controls are not automatically deferred; see their rows.

Broader new products such as bank sync/payments, FX, receipt uploads,
recurring/split expenses, forecasting and embedded widgets remain separate
decisions. Manual host connection does not require public directory publication.

### 🧪 Validation — separate from code priorities

- [ ] **G08:** Verify explicit/relative date boundaries, inclusive/exclusive range
  adapters, timezone clarification, precision and pagination semantics. Existing
  supported wire formats do not need to be identical.
- [ ] **G12:** Prove read-only denial, allow/review/blocked policies, refresh,
  revocation, stale approvals and same-ID recovery without duplicates. Respect
  host confirmations; do not add a Spendly browser round trip where not required.
- [ ] **R02–R04:** Test actual ChatGPT/Claude linking, identity/token ingress and
  wrong-user rejection; local host-shaped fixtures are not actual-host acceptance.
- [ ] **R07/R08:** Run build/coverage gates and live cross-surface money tests with
  approved synthetic data. A failed check becomes a separately scoped code fix,
  not a presumed implementation task.
- [ ] **R09/R10:** Obtain the relevant operational/security/privacy/policy review
  and audit all newer writers. Confirmed writer fixes remain under G06; this audit
  itself is validation. Directory publication remains Deferred.

### 🚀 Rollout — operational work, not a code priority

- [ ] **R01:** With explicit environment authorization, deploy/enable the full
  connector on a controlled non-production HTTPS setup for acceptance. The
  separate disabled pilot is not the full connector. Any production deployment
  or enablement needs separate authorization.

### 🧪 Completion examples

Test with approved synthetic data on **both ChatGPT and Claude**, then inspect
saved records in Web and CLI:

- [ ] Log/find/correct an expense; use a new tag and verify failed/cancelled saves.
- [ ] Compare cycle spending/plans and read complete account totals honestly.
- [ ] Move/delete an expense and verify exact compensating account/ledger effects.
- [ ] Test an authorized internal bookkeeping transfer/adjustment, not a bank payment.
- [ ] Interrupt a response, retry/status-check the original operation, and prove
  only one effect.
- [ ] Change a prepared record in another surface or restrict/disconnect the app;
  prove the stale or disallowed operation cannot commit.

## Confirmed cross-surface gaps and differences

P1/P2/P3 identify code changes only. 🧪 marks validation-only work; 🚀 marks
operational rollout. Existing implemented capabilities are not tasks to rebuild.

| ID | Work | Gap / difference | Web | CLI | MCP / work remaining |
| --- | --- | --- | --- | --- | --- |
| G01 | P1 | Recorded money / existing-data interoperability | Preferred currency labels existing values without conversion. | Same preferred-label model; native accounts do not store per-account currency. | Requires recorded account/expense/plan/ledger units. Existing accounts/history can be unknown or block money operations/reports. Reconcile the product contract and historical evidence without guessing units, converting implicitly, or weakening validation. |
| G02 | P1 | Currency-change disclosure | Native confirmation explains the new label without conversion. | Native preview explains the new label without conversion. | F109 locally verifies that MCP explains native label changes, future defaults and unchanged recorded units before commit and in status. Actual-host acceptance is open; no G01 money compatibility change. |
| G03 | P2 | Broad expense text search | Searches displayed fields within loaded/capped results. | Native search matches date, description, category and account names. | Native query matches notes only; other fields require selectors/additional discovery rather than equivalent text search. |
| G04 | P2 | Atomic new tags + expense save | Inline tag creation saves immediately, separately from the expense. | Guided new-tag drafts save with the expense. | Tag creation and expense creation/edit are separate operations; failed/abandoned expense can leave the tag. Web also lacks the CLI atomic guarantee. |
| G05 | P3 | Atomic multi-category creation | Several category drafts can save together. | One category per command. | One category per preparation; multi-operation commit permits partial success. Repeating calls does not supply the Web atomic guarantee. |
| G06 | P1 | Uniform entity revisions / provenance | Varies by entity/path and legacy metadata. | Some newer category/type/tag mutation paths do not update MCP-style entity revisions/provenance. | Raw snapshot checks remain, but uniform revision/source coverage is not established; legacy cycle revisions can be unknown. Audit every writer, not just MCP handlers. |
| G07 | P2 | One-call global account totals | Bounded account overview totals in the preferred label. | Built-in balance summary. | Balance tool totals cover the matched page only, grouped by recorded currency. Complete cross-page aggregation needs explicit orchestration and known units; no claim of a one-call global total. |
| G08 | 🧪 Validate | Range/amount/limit semantics | UI-specific/capped histories and legacy display arithmetic. | Expense --to is inclusive; page sizes up to 100. | End dates are exclusive; list pages generally cap at 50. Amount sorting requires a currency, and strict precision/evidence may reject legacy values. Document adapters and boundaries, not blind parameter reuse. |
| G09 | P2 | Native list/filter/sort equivalence | Dedicated controls vary by list. | Many list controls are deferred. | Some queries exist, but budget-presence filtering, usage-based global sorting and In use/Unused selection are not all native selectors. Derivation requires complete bounded data. |
| G10 | P2 | Usage completeness / deletion-eligibility answers | Per-list limits apply. | Per-command bounded counts/scans apply. | Tag usage scans at most 1,000 expenses; account-type usage may be a lower bound. Incomplete zero counts cannot prove Unused or authorize deletion. Exact eligibility is not guaranteed at every history size. |
| G11 | P1 | Timezone settings and relative dates | No general stored-timezone editor in Settings. | No timezone-setting command. | Explicit stored IANA timezone can be set/cleared; missing timezone requires clarification, not an automatic UTC/server fallback. This is an MCP-only setting and a cross-surface settings gap. |
| G12 | 🧪 Validate | Scope and sensitive-action behavior | Native Web actions are not controlled by MCP per-app settings. | Native CLI session/actions have their own guards. | Saved create/edit and allow/review/blocked policies apply to MCP only; host confirmations may add steps. A read-only OAuth grant needs fresh broader consent, not a model-driven privilege upgrade. |
| G13 | P2 | Duplicate tag-name handling | Creation reuses exact-name matches; case variants can behave differently. | Standalone creation rejects case-insensitive name conflicts. | Creation matches trimmed, case-insensitive names and explicitly offers reuse/error; ambiguous matches fail. Rename is not a merge. Do not assume identical duplicate behavior across surfaces. |

### Existing Web gaps visible in the comparison

| ID | Work | Web gap | CLI / MCP comparison | Prior decision / scope |
| --- | --- | --- | --- | --- |
| W01 | P3 | Normalized expense and projected-balance preview before save | CLI dry runs and MCP preparation provide previews. | Previously deferred Web preview; optional P3 follow-up. |
| W02 | P3 | Explain whether default/explicit/history-inferred assignments were used | CLI results and MCP proposals expose the assignment source. | Previously deferred Web explanation; optional P3 follow-up. |
| W03 | P3 | Guard copied category configuration against changes since a reviewed preview | CLI copy snapshot and MCP preparation fingerprint provide this guard. | Web reads current copy metadata at save time; no same reviewed-snapshot guarantee. |
| W04 | P1 | General stored-timezone preference editor | MCP can set/clear it; CLI also lacks a command. | Confirmed absence; prioritized above. |
| W05 | P2 | Atomic inline new-tag + expense save | Guided CLI has it; both Web and MCP use separate tag writes. | See G04; not merely an inline-picker gap. |

### Existing CLI gaps retained from the Web/CLI baseline

| ID | Work | Native CLI gap | Web / MCP comparison | Prior decision / scope |
| --- | --- | --- | --- | --- |
| C01 | P2 | Dedicated expense date/amount sorting | Web has controls; MCP has explicit sorting with currency constraints. | Previously deferred. |
| C02 | P2 | Cycle Current/Upcoming/History, budget-presence filters and dedicated newest/oldest sort | Web has controls; MCP has status/sort, with budget-presence derivation rather than a native filter. | Previously deferred. |
| C03 | P2 | Previous-cycle actuals alongside plans, plan-from-actual action and previous-category draft suggestions | Web has them; MCP exposes suggestions/actual-to-plan contracts with evidence checks. | Previously deferred. |
| C04 | P3 | Several categories in one save | Web supports a batch; MCP and CLI perform individual operations. | Previously deferred; see G05. |
| C05 | Deferred | Create a category type inside the category-entry flow | Web has an inline form; CLI and MCP can create the type separately and then reference its ID. | Native CLI flow deferred; useful data outcome is already possible. |
| C06 | P2 data; Deferred widgets | Category-type name search/In use filter and equivalent desktop sort/page controls | Web provides controls; MCP offers name query, pagination and usage data, not every global usage filter/sort. | CLI search/filter deferred; desktop UI is surface-specific. |
| C07 | P3 data; Deferred styling | Account-type usage/eligibility listing, custom styling during creation, explicit style clearing and default-type restoration | Web supports them; MCP exposes relevant contracts, with completeness limits on usage. CLI delete preview still checks usage, and CLI edit supports setting styles. | Deferred, not absent deletion safety. |
| C08 | P2 data; Deferred widgets | Tag-management search/filter/sort and dedicated list pagination | Web has controls; MCP has query/creation sort/pages, with G09/G10 limits. | Search/filter/sort deferred; desktop widgets are surface-specific. |
| C09 | Deferred | Add-another expense flow retaining form selections | Web has it; chat can repeat requests, but MCP has no retained-form control. | CLI flow deferred; do not confuse with inability to create another expense. |
| C10 | Deferred | Saved grouped/simple dashboard preference | Web stores a presentation choice; neither CLI nor MCP exposes that saved preference. | CLI deferred; presentation-only, not a spending-calculation gap. |
| C11 | Deferred | First-time signup and full onboarding path/progress/draft/reminder management | Web owns the setup experience; ordinary resource commands/tools are available separately. | CLI deferred; MCP explicitly outside scope. |

## Complete baseline matrix

Notes name the gap IDs above and source groups below. Fully shared rows are kept
so no baseline feature disappears from the comparison. “Code” does not override
G01/G06 where stored evidence or metadata is absent.

### Dashboard and comparison

| ID | Work | Feature | Web | CLI | MCP | Gap / equivalence note |
| --- | --- | --- | --- | --- | --- | --- |
| F001 | P1 · ✅ Local complete | View current or selected cycle totals: spent, planned, remaining, days remaining | ✅ | ✅ | Code† | Completed in `0aa6ec2`, Astra-reviewed; 3,360 tests passed. Existing bounded cycle report has signed-in owner currency review for up to 100 unlabelled expense/plan records (also response-size bounded). Separately labelled evidence applies only to the exact reviewed cycle snapshot; recorded currencies stay separate. Unknown money is withheld while dates/days remain available; over-limit selections receive no review link. Shared G01 and rollout/host acceptance remain open. Sources R. |
| F002 | P1 · ✅ local scope | View category spending, plans, and remaining amounts | ✅ | ✅ | Code† | Existing cycle category breakdown covers this outcome, including F001's snapshot-bound owner review. Tests in `b43a3da` verify native Web/CLI amounts, category-level review/update behavior, currency separation and unset/zero plans; standalone category reads/reports retain their original evidence requirements. No new financial logic. G01 and actual-host rollout/acceptance remain open. Sources K/R. |
| F003 | P1 · ✅ local scope | View spending and plans grouped by category type | ✅ | ✅ | Code† | Existing cycle type breakdown covers this outcome, including F001's snapshot-bound owner review. Tests in `af9bf56` verify native Web/CLI type totals, same-label types, hidden/untyped categories, currency separation, unset/zero/partial plans, and stale-page rejection. MCP lists untyped categories separately from uncategorized spending; Web/CLI combine them under "Uncategorized". No new financial logic. G01 and actual-host rollout/acceptance remain open. Sources R. |
| F004 | P1 · ✅ local scope | View current account balances and default account | ✅ | ✅ | Partial | Accepted read-only slice verifies existing individual current signed balances, recorded/unknown units and fresh-context default resolution. [F004 tests](../../packages/backend/convex/mcp/account-overview.test.ts) cover the fictional Cash/Savings flow, missing/archived/inaccessible defaults, filtered pages, native default/lifecycle changes and native balance/evidence changes; no new financial logic or account-currency resolution. All 3,397 tests pass with bounded workers; existing lint errors and the reproduced baseline domain-function coverage shortfall still block the full gate. Unknown legacy units remain explicit (G01); page summaries are not global totals (G07/F080). Local verification is not actual-host acceptance or rollout. Sources A/P. |
| F005 | P1 · ✅ local scope | Browse recent expenses across cycles | ✅ | ✅ | Code† | Accepted read-only slice validates existing expense listing across cycles, including cycleless records; no new tool or financial logic. Seven [F005 regression tests](../../packages/backend/convex/mcp/recent-expenses.test.ts) verify the fictional Coffee/Groceries flow over SDK/HTTP, date/creation-time ties, continuation without duplicates/skips, empty filtered pages, owned references/isolation, recorded/mixed/unknown units, page-only counts/totals and native Web/CLI reads. Continuations are not immutable snapshots; unknown currency stays explicit and suppresses page totals. Standalone recent-activity reports retain their stricter evidence/source bounds; cycle owner confirmation is not expense-record evidence. Shared G01 and actual-host acceptance/rollout remain open. Existing repository lint debt still blocks the full gate. Sources E/R. |
| F006 | Deferred | Save grouped-by-type vs simple-list view preference | ✅ | ❌ | N/A | Web display preference; MCP preference writes do not expose it. Presentation difference, not a financial tool gap. CLI previously deferred. |
| F007 | Deferred | Expand/collapse category groups and sort dashboard categories | ✅ | ❌ | Partial | Structured report sorting/grouping exists; no expand/collapse widget or saved dashboard view. Sources R. CLI previously deferred. |
| F008 | P1 · ✅ local scope | Compare 2–5 cycles side by side, including category plans and spending | ✅ | ✅ | Code† | Accepted read-only slice validates the existing 2–5-cycle comparison; no new tool or financial logic. Thirteen added cases in [report tests](../../packages/backend/convex/mcp/reports.test.ts) and [SDK/HTTP tests](../../packages/backend/convex/mcp/report-http.test.ts) verify the fictional Groceries pay-period flow, caller order, normalized-name merging with source IDs, hidden/untyped contributions, absent/unset/zero/partial plans, empty cycles, separate currency groups, complete bounded pagination and stale continuations after changes in either cycle. Unknown selected currency blocks comparison; single-cycle owner confirmation does not authorize it. Native Web/CLI preferred-label semantics remain unchanged. All 3,420 tests and coverage gates pass; 447 existing lint errors block check:pr, and the MCP coverage audit's 282 stale-manifest errors reproduce identically at baseline HEAD. Shared G01 and actual-host acceptance/rollout remain open. Sources R. |
| F009 | Deferred | Share and restore a comparison selection through a URL | ✅ | ❌ | N/A | Web comparison interaction. MCP accepts cycle IDs and returns structured comparison data; cycle discovery is separate. Sources C/R. |
| F010 | Deferred | Search the comparison cycle picker by name or dates | ✅ | ❌ | N/A | Web comparison interaction. MCP accepts cycle IDs and returns structured comparison data; cycle discovery is separate. Sources C/R. |
| F011 | Deferred | Expand a category's cross-cycle comparison details | ✅ | ❌ | N/A | Web comparison interaction. MCP accepts cycle IDs and returns structured comparison data; cycle discovery is separate. Sources C/R. |

### Expenses

| ID | Work | Feature | Web | CLI | MCP | Gap / equivalence note |
| --- | --- | --- | --- | --- | --- | --- |
| F012 | — | List expenses and view an individual expense | ✅ | ✅ | Code | Owned reads, structured filters and cursor pagination; counts explicitly distinguish page from full results. Sources E. |
| F013 | — | Filter by cycle, category, or Uncategorized | ✅ | ✅ | Code | Owned reads, structured filters and cursor pagination; counts explicitly distinguish page from full results. Sources E. |
| F014 | — | Filter by account, including archived accounts | ✅ | ✅ | Code | Owned reads, structured filters and cursor pagination; counts explicitly distinguish page from full results. Sources E. |
| F015 | — | Filter by multiple tags, requiring all selected tags | ✅ | ✅ | Code | Owned reads, structured filters and cursor pagination; counts explicitly distinguish page from full results. Sources E. |
| F016 | — | Filter specifically for expenses without an account | ✅ | ✅ | Code | Owned reads, structured filters and cursor pagination; counts explicitly distinguish page from full results. Sources E. |
| F017 | 🧪 Validate | Filter by an explicit date range | ✅ | ✅ | Code | Explicit range supported; MCP end date is exclusive, CLI --to is inclusive. G08. Sources E/U. |
| F018 | P2 | Search expense table text across displayed columns | ✅ | ✅ | Partial | Native query searches notes only; date/category/account-name text search is not equivalent. G03. Sources E/U. |
| F019 | P2 | Find an expense by partial description/date text within loaded results | ✅ | ✅ | Partial | Native query searches notes only; date/category/account-name text search is not equivalent. G03. Sources E/U. |
| F020 | P2 (CLI) | Sort expenses by date or amount using a dedicated control | ✅ | ❌ | Code† | Date and amount sorting; amount sorting requires an explicit currency. CLI control was previously deferred. Sources E. CLI previously deferred. |
| F021 | — | Paginate expense history | ✅ | ✅ | Code | Owned reads, structured filters and cursor pagination; counts explicitly distinguish page from full results. Sources E. |
| F022 | — | Read the number of loaded/listed expenses | ✅ | ✅ | Code | Owned reads, structured filters and cursor pagination; counts explicitly distinguish page from full results. Sources E. |
| F023 | P1 · ✅ local scope | View a filtered expense total directly | ✅ | ✅ | Partial | Accepted read-only slice verifies the existing complete bounded expense report, including totals-only reads; no new tool or financial logic. Fourteen added cases in [report tests](../../packages/backend/convex/mcp/reports.test.ts) and [SDK/HTTP tests](../../packages/backend/convex/mcp/report-http.test.ts), plus extended review-scope coverage, verify the fictional 500 + 300 + 200 = 1,000 INR flow, selector intersections, ALL-tags/note-only matching, date boundaries, cross-cycle/cycleless and legacy category-only records, null assignments, complete versus page counts, empty list pages, exact zero/no matches, separate currency groups, unknown/unsafe selected money, the 5,000-source bound and stale continuations. Cycle owner confirmation does not authorize filtered reports. Web's capped loaded totals and CLI's bounded preferred-label totals remain distinct; native behavior is unchanged. All 3,434 tests and coverage gates pass; typechecks, touched-file lint, hooks, secret-loader tests and Knip pass. Existing 447 repository lint errors still block check:pr. Shared G01 and actual-host acceptance/rollout remain open. Sources E/R. |
| F024 | Deferred | Remove individual expense filter pills or clear all filters/search | ✅ | ❌ | N/A | Web filter widgets/routes; equivalent selectors are tool arguments. Sources E. |
| F025 | Deferred | Open account-filtered or Uncategorized history through a URL | ✅ | ❌ | N/A | Web filter widgets/routes; equivalent selectors are tool arguments. Sources E. |
| F026 | — | Search account/category/tag selectors while entering an expense | ✅ | ✅ | Code | Dedicated bounded choice/discovery tools; host supplies the interaction, not a web picker. Sources E/K/A/T. |
| F027 | P1 · ✅ local scope | Create an expense with amount, date, note, category, account, and existing tags | ✅ | ✅ | Code† | Accepted test-only slice verifies existing known-currency creation, not a new tool or financial behavior. Fifteen added [creation regressions](../../packages/backend/convex/mcp/expense-create-flow.test.ts) verify all explicit fields for a fictional 350 INR lunch, the selected non-default account's exact 1,000 → 650 balance and single ledger debit, unchanged existing tags/default account/preference, dropped-response same-ID status/retry, create-disabled denial and terminal recovery, minimum/invalid amounts, category/date boundaries, foreign/stale tags and atomic rollback/recovery. Existing suites retain default/accountless creation, unknown/mismatched currency rejection and read-only/tenant guards. All 1,884 backend tests, backend types and new-file lint pass; existing 447 repository lint errors still block check:pr. Unknown legacy account units remain blocked; neither current preference nor cycle review authorizes debits. Native preferred-label semantics, shared G01, actual-host acceptance and rollout remain unchanged/open. Sources E/H. |
| F028 | P1 · ✅ local scope | Edit expense amount, date, note, category, account, and tags | ✅ | ✅ | Code† | Accepted test-only slice verifies existing known-currency editing, not new financial behavior. Seventeen added [edit regressions](../../packages/backend/convex/mcp/expense-edit-flow.test.ts) verify the fictional 350 → 300 INR lunch with date/note/category/existing-tag changes, exact same-account +50 or reassignment +350/−300 ledger effects, immutable prior history, dropped-response same-ID status/retry and unchanged-edit no-ops. Actual native Web/CLI edits invalidate stale preparations; compatible history permits fresh corrections, while native amount edits under another preference invalidate units and block later financial corrections without blocking metadata-only edits. Create-only/edit-only permissions, foreign destination references and unknown/mismatched/inexact destination money remain guarded. Existing suites retain clearing/omission, explicit date/category resolution, precision, read-only denial, tenant isolation and atomic rollback coverage. All 1,901 backend tests, backend types and new-file lint pass; existing 447 repository lint errors still block check:pr. Unknown account/expense/history units remain blocked for financial corrections; cycle-report review is not write authority. Native preferred-label semantics, shared G01, actual-host acceptance and rollout remain unchanged/open. Sources E/H. |
| F029 | — | Edit an existing expense without a cycle for its date | ✅ | ✅ | Code | Explicit cycle/category/account/tag/note changes and cycleless behavior are supported; clearing differs from omission. Sources E. |
| F030 | — | Resolve an incompatible category explicitly when changing an expense date | ✅ | ✅ | Code | Explicit cycle/category/account/tag/note changes and cycleless behavior are supported; clearing differs from omission. Sources E. |
| F031 | — | Clear an existing category, account assignment, or all tags | ✅ | ✅ | Code | Explicit cycle/category/account/tag/note changes and cycleless behavior are supported; clearing differs from omission. Sources E. |
| F032 | — | Clear an existing note | ✅ | ✅ | Code | Explicit cycle/category/account/tag/note changes and cycleless behavior are supported; clearing differs from omission. Sources E. |
| F033 | — | Explicitly prevent default-account assignment when creating an expense | ✅ | ✅ | Code | Explicit cycle/category/account/tag/note changes and cycleless behavior are supported; clearing differs from omission. Sources E. |
| F034 | — | Create an expense without a cycle for its date | ✅ | ✅ | Code | Explicit cycle/category/account/tag/note changes and cycleless behavior are supported; clearing differs from omission. Sources E. |
| F035 | P3 (Web) | Preview a normalized expense and its projected account-balance effects before saving | ❌ | ✅ | Code† | Preparation exposes normalized values and balance effects before financial commit; Web preview is still deferred. Sources E. Web previously deferred. |
| F036 | P3 (Web) | Read whether creation used an explicit/default account or explicit/history-inferred category | ❌ | ✅ | Code | Proposal discloses assignment/default/inference sources. Web does not expose equivalent details. Sources E. Web previously deferred. |
| F037 | P2 | Create a new tag inline while entering/editing an expense | ✅ | ✅ | Partial | Create-tag then expense is possible, but tags are separate writes, unlike CLI's atomic draft save. G04. Sources E/T/U. |
| F038 | Deferred | Keep entering expenses with retained form selections using Add another | ✅ | ❌ | N/A | Web repeat-entry UX; repeated chat requests are possible, but no retained-form mode is provided by MCP. CLI previously deferred. |
| F039 | P1 · ✅ local scope | Delete an expense, refunding its account and retaining compensating ledger history | ✅ | ✅ | Code† | Accepted test-only slice verifies existing known-currency deletion, not new financial behavior. Twenty added [deletion regressions](../../packages/backend/convex/mcp/expense-delete-flow.test.ts) verify the exact 350 INR lunch preview, saved allow/review/blocked deletion policy, one +350 refund (650 → 1,000), immutable original ledger history, archived account/type and default preservation, and same-ID status/retry without duplicate effects. Actual native Web/CLI edits invalidate approved previews; compatible history permits fresh deletion, while changed-preference amount edits leave unknown units blocked. Native detachment/deletion cannot cause a second refund. Unknown/mismatched/inexact money rejects without effects, and an injected post-deletion commit failure rolls back approval consumption and all writes before same-ID recovery. Existing suites retain separate high-impact grant/rollout, browser identity, ownership, permission revision, expiry and revocation guards. All 1,921 backend tests, backend types and new-file lint pass; existing 447 repository lint errors still block check:pr. No bank payment or historical-unit inference; cycle-report review is not deletion authority. Shared G01, native preferred-label semantics, actual-host acceptance and rollout remain unchanged/open. Sources E/H. |
| F040 | P1 · ✅ local scope | Read non-web change/provenance information | ✅ | ✅ (by expense ID, opt-in) | Partial | Accepted test-only slice verifies existing recorded expense provenance, not a new audit feed or writer migration. Twenty-six added [provenance regressions](../../packages/backend/convex/mcp/expense-provenance-flow.test.ts) exercise actual Web/CLI/agent-marked CLI/MCP creation, MCP edits followed by native edits, creation-source preservation, latest-source replacement, opt-in CLI reads, explicit creation fallback, missing metadata, unchanged-edit MCP no-ops, immutable receipt status/replay, attribution-field rejection, ownership/read-only/revocation/expiry guards, result privacy and unchanged financial state during reads. Source labels are entry-point/agent-flag metadata, not verified human or model identity. Expense reads expose creation time and revision, not a last-edit timestamp or complete history; a later Web edit can replace earlier non-Web attribution. Legacy sources stay unknown and units are never backfilled. All 1,947 backend tests, backend types and new-file lint pass; existing 447 repository lint errors still block check:pr. Shared G06 coverage/legacy limitations, G01, actual-host acceptance and rollout remain open. Sources E/U. |
| F041 | Deferred | Inspect CLI vs AI-agent origin through hover/keyboard-focus tooltips | ✅ | ❌ | N/A | Hover/focus tooltip is Web UI; underlying origin fields are exposed. Sources E. |

### Expense cycles

| ID | Work | Feature | Web | CLI | MCP | Gap / equivalence note |
| --- | --- | --- | --- | --- | --- | --- |
| F042 | — | List cycles and read cycle names/dates | ✅ | ✅ | Code | Cycle metadata, containing-date lookup and exact/partial/fuzzy name discovery exist. Relative dates require saved timezone. Sources C/P. |
| F043 | 🧪 Validate | Resolve the cycle containing today or a chosen date | ✅ | ✅ | Code | Cycle metadata, containing-date lookup and exact/partial/fuzzy name discovery exist. Relative dates require saved timezone. Sources C/P. |
| F044 | — | Search a cycle selector by name (not a cycle-list filter) | ✅ | ✅ | Code | Cycle metadata, containing-date lookup and exact/partial/fuzzy name discovery exist. Relative dates require saved timezone. Sources C/P. |
| F045 | P2 | Filter cycle list by Current/Upcoming/History or budget presence | ✅ | ❌ | Partial | Native Current/Upcoming/History filter exists; budget-presence selection needs reports/derivation. G09. Sources C/R. CLI previously deferred. |
| F046 | P2 (CLI) | Sort cycle list newest/oldest using a dedicated control | ✅ | ❌ | Code | Ascending/descending cycle listing exists; CLI has no equivalent dedicated sort flag. Sources C. CLI previously deferred. |
| F047 | — | Create a cycle with name and date range | ✅ | ✅ | Code | Cycle creation, guarded copy, selection, rename/dates and eligible deletion exist; prepare/commit contracts differ. Sources C/H. |
| F048 | — | Copy category configuration from another cycle during creation | ✅ | ✅ | Code | Cycle creation, guarded copy, selection, rename/dates and eligible deletion exist; prepare/commit contracts differ. Sources C/H. |
| F049 | — | Select which source categories to copy | ✅ | ✅ | Code | Cycle creation, guarded copy, selection, rename/dates and eligible deletion exist; prepare/commit contracts differ. Sources C/H. |
| F050 | P1 · ✅ local scope | Copy or override planned amounts during cycle creation | ✅ | ✅ | Code† | Accepted test-only slice verifies existing new-cycle plan copying/overrides, not new financial behavior. Twenty-two added [plan-copy regressions](../../packages/backend/convex/mcp/cycle-plan-copy-flow.test.ts) verify the fictional custom pay-period cycle with Groceries 5,000 → 5,500 INR and retained Travel 2,000 INR, exact selection/dates/metadata/type associations, unchanged source/expenses/accounts/ledger, omitted/default copy behavior, unset/zero plans and exact INR/JPY new overrides. Actual Web/CLI plan edits invalidate MCP preparations, including overridden source plans; incompatible new units remain blocked. Create-only authority, permission withdrawal, post-write atomic rollback and same-ID SDK/HTTP status/retry are verified. Cycle-report owner declarations cannot authorize copying unknown plans; copyPlans=false permits explicit new intent without relabeling history. Native copies under changed preferences preserve inherited numbers without compatible unit snapshots; MCP refuses to treat them as converted/verified money. All 1,969 backend tests, backend types and new-file lint pass; existing 447 repository lint errors still block check:pr. Individual plan clearing remains F052. Shared G01, native preferred-label semantics, actual-host acceptance and rollout remain unchanged/open. Sources C/U. |
| F051 | — | Explicitly copy no categories even when a source cycle is supplied | ✅ | ✅ | Code | Cycle creation, guarded copy, selection, rename/dates and eligible deletion exist; prepare/commit contracts differ. Sources C/H. |
| F052 | P1 · ✅ local scope | Explicitly clear an individual copied plan during creation | ✅ | ✅ | Code† | Accepted test-only slice verifies existing individual plan clearing, not new financial behavior. Fourteen added [clear-plan regressions](../../packages/backend/convex/mcp/cycle-plan-copy-flow.test.ts) verify a new cycle retaining Groceries 5,000 INR and the Travel category with an unset plan, unchanged source plans/expenses/accounts/ledger, preserved category metadata/type and absent target plan currency evidence. MCP null clears, omission follows copyPlans and zero remains a real plan; native Web/CLI clear uses an override entry without an amount. Mixed clear/inherit/exact override creation, recorded-zero clearing, post-write atomic rollback and same-ID SDK/HTTP status/retry are verified. Actual Web/CLI edits to a cleared source plan invalidate preparations even when the destination proposal is unchanged. With copyPlans=true, clear still validates requested source currency, precision and safe amounts; unknown/unsupported/mismatched units remain blocked. Planless copyPlans=false creation needs no invented currency and does not rewrite unknown source history. Existing suites retain selection/ownership/permission and omission/zero coverage. All 1,983 backend tests, backend types, scoped lint and diff checks pass; existing 447 repository lint errors still block check:pr. Cycle-report owner declarations remain report-only evidence. Shared G01, native preferred-label semantics, actual-host acceptance and rollout remain unchanged/open. Sources C/U. |
| F053 | — | Edit cycle name and dates | ✅ | ✅ | Code | Cycle creation, guarded copy, selection, rename/dates and eligible deletion exist; prepare/commit contracts differ. Sources C/H. |
| F054 | — | Delete an eligible empty cycle and its categories | ✅ | ✅ | Code | Cycle creation, guarded copy, selection, rename/dates and eligible deletion exist; prepare/commit contracts differ. Sources C/H. |
| F055 | P2 (CLI) | View previous-cycle actual spending alongside category plans | ✅ | ❌ | Code† | Previous-category suggestions include prior actuals/plans; CLI equivalent was previously deferred. Sources K/R. CLI previously deferred. |
| F056 | Deferred | Switch cycle Overview/Plan/Activity tabs through URL-backed state | ✅ | ❌ | N/A | Web tab/URL state, not a financial data operation. |
| F057 | Deferred | Move to the previous/next cycle while preserving the selected tab | ✅ | ❌ | Partial | Previous/next cycle lookup exists; preserving a Web tab belongs to the Web client. Sources C. |

### Categories

| ID | Work | Feature | Web | CLI | MCP | Gap / equivalence note |
| --- | --- | --- | --- | --- | --- | --- |
| F058 | P1 · ✅ local scope | List a cycle's categories, including names, icons, types, plans, and hidden state | ✅ | ✅ | Code† | Accepted test-only slice verifies the existing category listing, not a new tool or financial behavior. Nineteen added [category-list regressions](../../packages/backend/convex/mcp/category-list-flow.test.ts) verify the fictional named-cycle flow over SDK/HTTP: exact names, icons, owned types/colors, INR plans, unset versus zero and hidden state in saved order, matching native Web/CLI reads without record changes. Default hidden exclusion is disclosed; deleted categories never appear and their expenses become uncategorized, not a category. Cycle/owner isolation, same-label types by ID, untyped selection, bounded pages and page-only counts are verified. Actual Web/CLI category edits, visibility changes, type rename/recolor/deletion and category deletion appear on fresh reads; continuations are not frozen snapshots. Plans keep recorded units after preference changes; unknown/unsupported history stays unlabelled, and cycle-report review remains report-only evidence. Bounds fail closed instead of truncating: an ordinary 50-row page can exceed 32 KiB, and pages linked to roughly 2,000 expenses are refused; smaller pages recover, but a category with more than 500 expenses cannot be listed. All 2,002 backend tests, backend types and new-file lint pass; existing 447 repository lint errors still block check:pr. Spending/utilization metrics remain F060. Shared G01, actual-host acceptance and rollout remain unchanged/open. Sources K/R. |
| F059 | — | View a category's expenses | ✅ | ✅ | Code | Category-filtered expense listing and category report exist. Sources E/R. |
| F060 | P1 · ✅ local scope | View category spending, planned, remaining, and utilization metrics | ✅ | ✅ | Code† | Accepted test-only slice verifies the existing category report, not a new tool or financial behavior. Seventeen added [report regressions](../../packages/backend/convex/mcp/reports.test.ts) and [SDK/HTTP coverage](../../packages/backend/convex/mcp/report-http.test.ts) verify Groceries at 2,000 INR spent, 5,000 planned, 3,000 remaining and 40% used; matching native Web/CLI values where units agree; fresh expense and plan edits; same-name and hidden category IDs; unset versus zero plans; and uncapped overspending. Mixed units stay separate; unknown/unsupported money is withheld. Activity limits do not cap totals: category detail refuses over 500 linked expenses, while the report can still return exact totals within its owner-source and response bounds. The report refuses more than 5,000 owned expense sources; it never returns a partial total as complete. Owner-reviewed utilization applies only to the exact cycle-report snapshot and never extends to standalone reads or writes. All 2,019 backend tests, backend types and scoped lint pass; existing 447 repository lint errors block check:pr. Shared G01, actual-host acceptance and rollout remain open. Sources K/R. |
| F061 | — | Create a single category in an existing cycle | ✅ | ✅ | Code | Single category creation/edit/hide/delete and type references are supported. Sources K/H. |
| F062 | P3 | Create multiple categories in an existing cycle in one operation | ✅ | ❌ | Partial | Separate category operations/batches can partially succeed; no Web-equivalent atomic multi-category save. G05. Sources K/U. CLI previously deferred. |
| F063 | — | Edit an existing category's name, icon, type, or plan | ✅ | ✅ | Code | Single category creation/edit/hide/delete and type references are supported. Sources K/H. |
| F064 | P2 (CLI) | Fill a category plan from previous-cycle actual spending | ✅ | ❌ | Code† | Previous actual-to-plan and read-only suggestions exist; CLI actions were previously deferred. Sources K. CLI previously deferred. |
| F065 | P2 (CLI) | Populate new category drafts from previous-cycle suggestions | ✅ | ❌ | Code† | Previous actual-to-plan and read-only suggestions exist; CLI actions were previously deferred. Sources K. CLI previously deferred. |
| F066 | — | Hide or restore a category | ✅ | ✅ | Code | Single category creation/edit/hide/delete and type references are supported. Sources K/H. |
| F067 | — | Delete a category while retaining its expenses as uncategorized | ✅ | ✅ | Code | Single category creation/edit/hide/delete and type references are supported. Sources K/H. |
| F068 | — | Read category-type names/colors attached to categories | ✅ | ✅ | Code | Single category creation/edit/hide/delete and type references are supported. Sources K/H. |
| F069 | Deferred | Choose category icons through a searchable emoji picker | ✅ | ❌ | N/A | Emoji picker is Web UI; MCP accepts supported literal icon data. Sources K. |

### Category types

| ID | Work | Feature | Web | CLI | MCP | Gap / equivalence note |
| --- | --- | --- | --- | --- | --- | --- |
| F070 | — | Read all category-type names, including unused types | ✅ | ✅ | Code | Type reads, bounded user-wide usage and type create/edit/delete are implemented. Sources K/H. |
| F071 | — | View category-type usage counts across all cycles | ✅ | ✅ | Code | Type reads, bounded user-wide usage and type create/edit/delete are implemented. Sources K/H. |
| F072 | — | Create a standalone category type | ✅ | ✅ | Code | Type reads, bounded user-wide usage and type create/edit/delete are implemented. Sources K/H. |
| F073 | Deferred (inline flow) | Create a category type inline while adding or editing a category | ✅ | ❌ | Equivalent | Creating a type then category is possible with separate tools; no inline form. CLI also has separate commands. Sources K/U. CLI previously deferred. |
| F074 | — | Edit a category type's name or color | ✅ | ✅ (by type ID, reviewed) | Code | Type reads, bounded user-wide usage and type create/edit/delete are implemented. Sources K/H. |
| F075 | — | Delete a category type while retaining categories and expenses | ✅ | ✅ (by type ID, reviewed) | Code | Type reads, bounded user-wide usage and type create/edit/delete are implemented. Sources K/H. |
| F076 | P2 | Search category-type names and filter to types in use | ✅ | ❌ | Partial | Native name query exists; in-use selection must derive from complete usage rather than a native filter. G09. Sources K. CLI previously deferred. |
| F077 | Deferred | Sort and paginate category types on desktop | ✅ | ❌ | Partial | Cursor pagination and order sorting exist; Web's full desktop sort controls are not identical. G09. Sources K. |

### Financial accounts

| ID | Work | Feature | Web | CLI | MCP | Gap / equivalence note |
| --- | --- | --- | --- | --- | --- | --- |
| F078 | — | List active and archived accounts | ✅ | ✅ | Code | Active/archived account discovery exists. Sources A. |
| F079 | P1 · ✅ local scope | View account details, balance, type, currency, and default status | ✅ | ✅ | Partial | Accepted test-only slice verifies existing account detail by ID, not a new tool or currency migration. Eight [SDK/HTTP regressions](../../packages/backend/convex/mcp/account-detail-flow.test.ts) verify Cash at 1,000 INR, Wallet/asset metadata, current default, same-name choices, archived details, and fresh Web/CLI account and type edits. Signed current balances remain distinct from opening and filtered ledger values. Unknown or unsupported units stay unlabelled; a native preferred label or opening ledger snapshot does not establish account currency. Read-only access cannot write; foreign or missing accounts and broken type references fail safely. Reads leave financial data and metadata unchanged. All 2,027 backend tests, focused Web/CLI tests, backend types and scoped lint pass; 447 existing lint errors still block check:pr. Shared G01, actual-host acceptance and rollout remain open. Sources A. |
| F080 | P2 | View total account balances in the preferred currency | ✅ | ✅ | Partial | Tool returns matched-page currency-group totals, not a single preferred-label global total; G01, G07. Sources A. |
| F081 | — | View paginated account ledger history | ✅ | ✅ | Code† | Per-account paginated ledger with recorded units/history; unknown units remain explicit. Sources A. |
| F082 | P1 · ✅ local scope | Read non-web provenance on accounts and individual ledger entries | ✅ | ✅ (account detail and ledger, opt-in) | Partial | CLI `--with-source` now accepts recorded `mcp` origins instead of failing the account detail or ledger page. It displays Spendly MCP in the terminal and preserves `mcp` in JSON, alongside labeled creation fallback and unknown sources. [CLI regressions](../../apps/cli/src/commands/read-actions.test.ts) cover both reads and mixed ledger pages. An [SDK/HTTP regression](../../packages/backend/convex/mcp/account-detail-flow.test.ts) verifies that an MCP opening entry keeps its own origin through an agent-marked CLI balance adjustment and a Web rename, independent of the account's creation and latest recorded change sources. No writers or history changed. Source labels do not verify actor identity or provide a complete history. G06, legacy gaps, actual-host acceptance and rollout remain open. Sources A/U. |
| F083 | P1 · ✅ local scope | Create an account with name, type, and opening balance | ✅ | ✅ | Code† | Accepted test-only slice verifies existing creation, not a new tool or financial behavior. Nine [SDK/HTTP regressions](../../packages/backend/convex/mcp/account-create-flow.test.ts) verify Cash with the owned Wallet type, 1,000 INR current/opening balance, one opening entry, unchanged Savings default, recorded provenance on supported reads, and dropped-response same-ID recovery. Omitted currency requires a supported saved preference; signed values are not converted. Same-name native accounts remain separate and unknown units are not inferred. Stale native preference/type/default changes, separate create/edit permissions, and rollback with same-ID recovery are verified. All 2,037 backend tests, focused Web/CLI tests, backend types and scoped lint passed; 447 existing lint errors still block check:pr. Native preferred-label semantics, G01, actual-host acceptance and rollout remain unchanged/open. Opening-date selection is F084. Sources A/U. |
| F084 | P1 · ✅ local scope | Choose the opening ledger date when creating an account | ✅ | ✅ | Code† | Existing MCP creation records the reviewed entry date separately from the creation timestamp. Omission uses saved IANA local today at preparation, or requires clarification when no timezone is saved. Web retains its local date picker. CLI now honors explicit `--date` even when the machine timezone is unavailable; without either it asks for a date, never guessing. [CLI command regressions](../../apps/cli/src/commands/account-mutation-actions.test.ts) and [guided creation coverage](../../apps/cli/src/commands/interactive.test.ts) verify preview and save. `pnpm check:cli` (707 tests), 120 focused backend tests and scoped lint passed. No history reconstruction or change to native preferred-label behavior; G01, actual-host acceptance and rollout remain open. Sources A/U. |
| F085 | — | Edit account name or type | ✅ | ✅ | Code | Account metadata/default and archive/reactivate exist; saved sensitive policies apply where relevant. Sources A/H/P. |
| F086 | — | Set an active account as default | ✅ | ✅ | Code | Account metadata/default and archive/reactivate exist; saved sensitive policies apply where relevant. Sources A/H/P. |
| F087 | — | Archive or reactivate an account | ✅ | ✅ | Code | Account metadata/default and archive/reactivate exist; saved sensitive policies apply where relevant. Sources A/H/P. |
| F088 | P1 · ✅ local scope | Adjust an account to an actual balance with date and optional note | ✅ | ✅ | Code† | CLI honors explicit `--date` without a machine timezone. The Spendly approval view explains that backdating updates the current bookkeeping balance, not the historical balance; negative-balance warnings defer to the saved approval policy. [SDK/HTTP regressions](../../packages/backend/convex/mcp/high-impact-http.test.ts) verify Cash 650 → 1,000 INR with one +350 entry, exact date and note, preserved history/default, same-ID recovery, all three saved balance policies and stale native Web/CLI adjustments. Unknown currency remains blocked; neither the current preference nor a cycle-report review supplies account evidence. No bank payments or change to financial effects or permissions. `pnpm check:cli` (709 tests), 2,044 backend tests, 28 focused Web tests, backend types and scoped lint passed. Remaining repository lint still blocks `check:pr`. G01, actual-host acceptance and rollout remain open. Transfers remain F089. Sources H. |
| F089 | P1 · ✅ local scope | Record a transfer with date and optional note | ✅ | ✅ | Code† | CLI honors explicit `--date` without a machine timezone. MCP instructions and negative-balance warnings follow the saved balance-action policy, and the Spendly preview explains that backdating updates current balances without reconstructing history. [SDK/HTTP regressions](../../packages/backend/convex/mcp/high-impact-http.test.ts) verify a 300 INR transfer (Cash 1,000 → 700; Savings 200 → 500), paired signed ledger entries, exact date/note, preserved opening history/default, all three saved policies, stale native edits to either account, and old/new same-ID receipt recovery. Unknown or different recorded units remain blocked; no FX, bank payments, or new financial effects or permissions. `pnpm check:cli` (711 tests), 2,051 backend tests, 20 focused Web tests, backend types and scoped lint passed; existing repository lint blocks `check:pr`. G01, actual-host acceptance and rollout remain open. Sources H. |
| F090 | — | Filter expense history to an account | ✅ | ✅ | Code | Expense account selector is available. Sources E. |

### Account types

| ID | Work | Feature | Web | CLI | MCP | Gap / equivalence note |
| --- | --- | --- | --- | --- | --- | --- |
| F091 | — | List active and archived account types | ✅ | ✅ | Code | Account-type metadata/usage/eligibility, styling/clears, lifecycle and default restoration exist. CLI lacks some creation/clear/list/restore controls. Sources A/H. |
| F092 | — | Read account-type name, icon, color, and asset/liability nature | ✅ | ✅ | Code | Account-type metadata/usage/eligibility, styling/clears, lifecycle and default restoration exist. CLI lacks some creation/clear/list/restore controls. Sources A/H. |
| F093 | P3 (CLI) | View account usage counts and deletion eligibility for account types | ✅ | ❌ | Code | Account-type metadata/usage/eligibility, styling/clears, lifecycle and default restoration exist. CLI lacks some creation/clear/list/restore controls. Sources A/H. CLI previously deferred. |
| F094 | Deferred (styling) | Create an account type | ✅ | ✅ (standalone; no custom styling) | Code | Account-type metadata/usage/eligibility, styling/clears, lifecycle and default restoration exist. CLI lacks some creation/clear/list/restore controls. Sources A/H. |
| F095 | — | Edit account-type name, icon, color, or eligible asset/liability nature | ✅ | ✅ (standalone, by type ID) | Code | Account-type metadata/usage/eligibility, styling/clears, lifecycle and default restoration exist. CLI lacks some creation/clear/list/restore controls. Sources A/H. |
| F096 | Deferred | Clear custom account-type icon or color | ✅ | ❌ | Code | Account-type metadata/usage/eligibility, styling/clears, lifecycle and default restoration exist. CLI lacks some creation/clear/list/restore controls. Sources A/H. CLI previously deferred. |
| F097 | — | Archive or reactivate an account type | ✅ | ✅ (by type ID) | Code | Account-type metadata/usage/eligibility, styling/clears, lifecycle and default restoration exist. CLI lacks some creation/clear/list/restore controls. Sources A/H. |
| F098 | — | Delete an unused account type | ✅ | ✅ (by type ID, reviewed) | Code | Account-type metadata/usage/eligibility, styling/clears, lifecycle and default restoration exist. CLI lacks some creation/clear/list/restore controls. Sources A/H. |
| F099 | P3 (CLI) | Restore missing default account types | ✅ | ❌ | Code | Account-type metadata/usage/eligibility, styling/clears, lifecycle and default restoration exist. CLI lacks some creation/clear/list/restore controls. Sources A/H. CLI previously deferred. |

### Tags

| ID | Work | Feature | Web | CLI | MCP | Gap / equivalence note |
| --- | --- | --- | --- | --- | --- | --- |
| F100 | — | List tags with names and creation dates | ✅ | ✅ | Code | Tag names/creation metadata and paginated discovery exist. Sources T. |
| F101 | P2 | View tag usage counts and In use/Unused status | ✅ | ✅ (bounded expense scan) | Partial | Usage is exact only within its complete scan; otherwise a verified lower bound cannot prove Unused. G10. Sources T. |
| F102 | P2 | Search/filter/sort the tag-management list (not an expense tag selector) | ✅ | ❌ | Partial | Native name query/creation sort exists; usage sorting and In use/Unused filtering are derived only when usage is complete. G09, G10. Sources T. CLI previously deferred. |
| F103 | Deferred | Paginate tags on desktop | ✅ | ❌ | Code | Cursor pagination exists; CLI desktop pagination is not applicable, and CLI list lacks this dedicated page flow. Sources T. |
| F104 | P2 | Create a tag | ✅ | ✅ | Code | Tag creation exists; duplicate-name policies differ explicitly. G13. Sources T. |
| F105 | P2 | Rename a tag | ✅ | ✅ | Code | Tag create/rename/delete/detach and expense tag assignment exist; duplicate-name policies differ. Sources T/E/H. |
| F106 | — | Delete a tag and detach it from expenses | ✅ | ✅ (reviewed impact; bounded detach) | Code | Tag create/rename/delete/detach and expense tag assignment exist; duplicate-name policies differ. Sources T/E/H. |
| F107 | — | Assign or remove existing tags through expense editing | ✅ | ✅ | Code | Tag create/rename/delete/detach and expense tag assignment exist; duplicate-name policies differ. Sources T/E/H. |

### Settings

| ID | Work | Feature | Web | CLI | MCP | Gap / equivalence note |
| --- | --- | --- | --- | --- | --- | --- |
| F108 | — | Read preferred currency | ✅ | ✅ | Code | Context/preferences expose the saved currency. Sources P. |
| F109 | P1 · ✅ local scope | Change preferred currency | ✅ | ✅ | Code† | MCP preparation and saved-status notices explain that Web/CLI can show the same amounts with the new label without converting them. [SDK/HTTP coverage](../../packages/backend/convex/mcp/report-http.test.ts) verifies INR → USD readback, unchanged recorded INR and unknown units, a new unassigned expense using USD, stale-preparation refusal, and full/compact same-ID recovery. No migration or change to native financial behavior. All 2,054 backend tests, backend types, 21 focused Web/CLI tests and scoped lint passed; repository lint still blocks `check:pr`. G01, actual-host acceptance and rollout stay open. Sources P/U. |
| F110 | Deferred | Choose Light/Dark/System web theme | ✅ | ❌ | N/A | Web theme preference; host theme is not an MCP financial permission. |

### Onboarding

| ID | Work | Feature | Web | CLI | MCP | Gap / equivalence note |
| --- | --- | --- | --- | --- | --- | --- |
| F111 | Deferred | Choose Free vs Plan tracking path | ✅ | ❌ | Outside scope | No onboarding orchestration or reminder-state mutation. Ordinary resource tools do not implement wizard path/order/destructive replacement. S01. CLI previously deferred. |
| F112 | Deferred | Complete guided cycle/category/account onboarding | ✅ | ❌ | Outside scope | No onboarding orchestration or reminder-state mutation. Ordinary resource tools do not implement wizard path/order/destructive replacement. S01. CLI previously deferred. |
| F113 | — | Read optional account-setup status/reminders | ✅ | ✅ | Code | Context exposes setup/account status and a Web setup link; not wizard management. Sources P. |
| F114 | Deferred | Choose Monthly/Pay period/Custom cycle presets during eligible onboarding | ✅ | ❌ | Outside scope | No onboarding orchestration or reminder-state mutation. Ordinary resource tools do not implement wizard path/order/destructive replacement. S01. CLI previously deferred. |
| F115 | Deferred | Add/remove onboarding category draft rows and undo removals | ✅ | ❌ | Outside scope | No onboarding orchestration or reminder-state mutation. Ordinary resource tools do not implement wizard path/order/destructive replacement. S01. CLI previously deferred. |
| F116 | Deferred | Review onboarding category draft totals, counts, and type shares | ✅ | ❌ | Outside scope | No onboarding orchestration or reminder-state mutation. Ordinary resource tools do not implement wizard path/order/destructive replacement. S01. CLI previously deferred. |
| F117 | Deferred | Save onboarding category row order | ✅ | ❌ | Outside scope | No onboarding orchestration or reminder-state mutation. Ordinary resource tools do not implement wizard path/order/destructive replacement. S01. CLI previously deferred. |
| F118 | Deferred | Remove existing categories through onboarding (delete unused or hide used) | ✅ | ❌ | Outside scope | No onboarding orchestration or reminder-state mutation. Ordinary resource tools do not implement wizard path/order/destructive replacement. S01. CLI previously deferred. |
| F119 | Deferred | Skip optional category/account setup or resume the setup wizard | ✅ | ❌ | Outside scope | No onboarding orchestration or reminder-state mutation. Ordinary resource tools do not implement wizard path/order/destructive replacement. S01. CLI previously deferred. |
| F120 | Deferred | Dismiss the account-setup reminder persistently | ✅ | ❌ | Outside scope | No onboarding orchestration or reminder-state mutation. Ordinary resource tools do not implement wizard path/order/destructive replacement. S01. CLI previously deferred. |
| F121 | Deferred (wizard) | Clear an existing category type or plan through onboarding | ✅ | ❌ | Equivalent | No onboarding screen, but ordinary MCP edits can clear type/plan explicitly. CLI ordinary edits also have clear flags. Sources K/U. CLI previously deferred. |

### Authentication and profile

| ID | Work | Feature | Web | CLI | MCP | Gap / equivalence note |
| --- | --- | --- | --- | --- | --- | --- |
| F122 | Deferred | Manage profile/security through Clerk's profile interface | ✅ | ❌ | N/A | Clerk profile/security screen remains browser-managed. |
| F123 | 🧪 Validate | Sign in | ✅ | ✅ | Code | OAuth redirects through signed-in existing Spendly identity; not CLI credential reuse. Sources P. |
| F124 | 🧪 Validate | Sign out of the surface's session | ✅ | ✅ | Partial | Host disconnect/Web revocation exists; no model tool signs out the Web/CLI session or upgrades its own grant. S02. |
| F125 | Deferred | Open a dedicated sign-up flow | ✅ | ❌ | Outside scope | Existing-user setup is required; no MCP signup/provisioning tool. S01/S02. CLI previously deferred. |
| F126 | Deferred | Check stored CLI session status | ❌ | ✅ | N/A | Local CLI authentication/keychain behavior; MCP has a separate OAuth lifecycle. |
| F127 | Deferred | Request a same-machine login URL without automatically opening the browser | ❌ | ✅ | N/A | Local CLI authentication/keychain behavior; MCP has a separate OAuth lifecycle. |
| F128 | Deferred | Opt into local plaintext credential fallback when the OS keychain is unavailable | ❌ | ✅ | N/A | Local CLI authentication/keychain behavior; MCP has a separate OAuth lifecycle. |

### Navigation and recovery

| ID | Work | Feature | Web | CLI | MCP | Gap / equivalence note |
| --- | --- | --- | --- | --- | --- | --- |
| F129 | Deferred | Close web dialogs/route modals without submitting their drafts | ✅ | ❌ | N/A | Web draft/modal interaction; MCP preparations do not themselves commit the financial write. |
| F130 | 🧪 Validate | Cancel a destructive confirmation before committing | ✅ | ✅ | Equivalent | Do not commit an unwanted preparation; required browser review can be denied. Earlier separate successes are not undone. Sources H/P. |
| F131 | Deferred | Toggle sidebar/mobile navigation, including Ctrl/Cmd+B | ✅ | ❌ | N/A | Web navigation/error-boundary controls, not missing financial operations. |
| F132 | Deferred | Retry a failed screen through root or account-type error-boundary controls | ✅ | ❌ | N/A | Web navigation/error-boundary controls, not missing financial operations. |
| F133 | Deferred | Return to Dashboard from the global error fallback or shared 404 screen | ✅ | ❌ | N/A | Web navigation/error-boundary controls, not missing financial operations. |

### Help and documentation

| ID | Work | Feature | Web | CLI | MCP | Gap / equivalence note |
| --- | --- | --- | --- | --- | --- | --- |
| F134 | Deferred | Browse product information, FAQs, pricing, and terms | ✅ | ❌ | N/A | Product/docs browsing and clipboard/UI controls are not financial MCP tools. |
| F135 | Deferred | Browse/search the published CLI documentation | ✅ | ❌ | N/A | Product/docs browsing and clipboard/UI controls are not financial MCP tools. |
| F136 | Deferred | Copy documentation command blocks to the clipboard | ✅ | ❌ | N/A | Product/docs browsing and clipboard/UI controls are not financial MCP tools. |
| F137 | Deferred | Switch npm/pnpm/yarn/bun documentation examples and retain the selection | ✅ | ❌ | N/A | Product/docs browsing and clipboard/UI controls are not financial MCP tools. |
| F138 | Deferred | Enlarge product screenshots and expand FAQ answers | ✅ | ❌ | N/A | Product/docs browsing and clipboard/UI controls are not financial MCP tools. |
| F139 | Deferred | Read built-in command help or installed CLI version | ❌ | ✅ | N/A | CLI command help/version is terminal-specific; MCP exposes server/tool metadata instead. |

### CLI automation and terminal controls

| ID | Work | Feature | Web | CLI | MCP | Gap / equivalence note |
| --- | --- | --- | --- | --- | --- | --- |
| F140 | Deferred | Generate bash/zsh/fish shell-completion scripts | ❌ | ✅ | N/A | Terminal completion/prompts/accessibility UI; MCP exposes arguments and pages for its host, not terminal widgets. |
| F141 | Deferred | Open the terminal action launcher and use guided prompts | ❌ | ✅ | N/A | Terminal completion/prompts/accessibility UI; MCP exposes arguments and pages for its host, not terminal widgets. |
| F142 | Deferred | Use static numbered terminal prompts for screen readers | ❌ | ✅ | N/A | Terminal completion/prompts/accessibility UI; MCP exposes arguments and pages for its host, not terminal widgets. |
| F143 | Deferred | Choose expense filters/page size through terminal prompts and load further pages | ❌ | ✅ | N/A | Terminal completion/prompts/accessibility UI; MCP exposes arguments and pages for its host, not terminal widgets. |
| F144 | 🧪 Validate | Review an expense-edit preview, then edit answers before committing | ❌ | ✅ | Code† | Prepare, review, then reprepare changed intentions before committing. Do not replace an uncertain executed operation ID. Sources E. |
| F145 | — | Run supported commands non-interactively using arguments/flags | ❌ | ✅ | Equivalent | Structured noninteractive tool arguments, not CLI flags. Sources P/E. |
| F146 | 🧪 Validate | Preview supported mutations without changing financial records (dry run) | ❌ | ✅ | Equivalent | Preparation changes receipt/audit state but no financial records; it is not a zero-storage dry run. Sources E/C/K/A/H. |
| F147 | 🧪 Validate | Supply revision preconditions and idempotency keys for supported mutations | ❌ | ✅ | Equivalent | Revisions/snapshots plus server-issued operation IDs give guarded replay; not the CLI's caller-chosen idempotency key. Sources E/C/K/A/H. |
| F148 | P3 (Web) | Guard cycle category copying against changes since its preview | ❌ | ✅ | Code | Prepared copy fingerprint is revalidated on commit. Web does not expose the same reviewed-snapshot guard. Sources C/U. |
| F149 | P1 · ✅ local scope | Inspect expense/account/cycle revisions for subsequent commands | ❌ | ✅ | Partial | SDK/HTTP and native regressions verify stale expense and account preconditions, linked type edits caught by the account snapshot even at an unchanged revision, and rereading a cycle after a conflicting Web rename. A legacy cycle's MCP revision remains unknown (`null`) until a real write; CLI's `1` is a compatibility precondition, not historical evidence. An accepted CLI request replays only for the same key and payload; replaying an accepted MCP operation ID returns its original result without a second write. No production change or uniform writer guarantee; G06, actual-host acceptance and rollout remain open. Sources C/E/A/U. |
| F150 | 🧪 Validate | Mark committed mutations as AI-agent initiated | ❌ | ✅ | Equivalent | MCP writes are automatically marked mcp, rather than requiring --agent. Provenance is not human identity proof. Sources P/E. |
| F151 | — | Produce structured JSON command output | ❌ | ✅ | Code | Typed structured results and durable operation status are available. Sources P/E. |
| F152 | Deferred | Disable terminal colors or automatic read retries | ❌ | ✅ | N/A | Terminal color/retry/stderr switches belong to CLI; host transport and safe server errors are separate. |
| F153 | Deferred | Request redacted CLI diagnostics on stderr | ❌ | ✅ | N/A | Terminal color/retry/stderr switches belong to CLI; host transport and safe server errors are separate. |

## MCP-specific capabilities not present as rows in the old baseline

| Capability | Work | Web | CLI | MCP | Gap / boundary |
| --- | --- | --- | --- | --- | --- |
| Saved IANA timezone; explicit clear | P1 (Web/CLI) | No general Settings editor. | No dedicated setting command. | Local set/clear tools. | G11; do not infer timezone from the server or the host. |
| Explicit recorded account currency at creation | P1 | Native creation follows the preferred-label model. | Same native model. | Local account-create proposal can carry explicit currency. | G01; this is a semantic difference, not permission to backfill old account units. |
| Recorded-unit grouping and unknown-money failures | P1 | Current displays follow preference labels. | Current displays follow preference labels. | Local strict contracts. | G01/G02; cross-surface product/evidence alignment remains open. |
| Per-AI-app create/edit/sensitive policies | 🧪 Validate | Connect AI page manages MCP grants. | No equivalent MCP-grant management command. | Tools enforce policies, but cannot edit/escalate their own grants. | G12; deliberate owner-control boundary. |
| All-expense/specific-category report totals without a cycle | 🧪 Validate | Expense table/selected-page outcomes differ. | Filtered totals command supports structured filters. | Local expense/category reports with complete bounded scans. | Money grouping, filters and completeness must be compared, not only tool names. |
| Reuse original operation ID after an uncertain MCP write | 🧪 Validate | Native Web has a different save flow. | CLI save-status/idempotency uses its own namespace. | Prepare/commit/status uses server-issued MCP IDs. | Equivalent recovery principle, not interchangeable credentials or receipt IDs. |
| Browser review only for actions configured Ask in Spendly | 🧪 Validate | Native action UI and AI-grant controls are separate. | CLI reviewed guards are separate. | Local review/allow/blocked enforcement. | Host-required confirmation may still apply; actual-host behavior is Check. |

## Intentional surface-specific or excluded workflows

These are listed so “all gaps” does not turn a UI difference into an accidental
feature commitment.

| ID | Work | Difference | Web | CLI | MCP disposition |
| --- | --- | --- | --- | --- | --- |
| S01 | Deferred | Signup, provisioning, Free/Plan onboarding path, wizard presets/progress, draft row order/replacement, reminder dismissal | Native setup UI. | Mostly deferred; ordinary resource commands exist. | Existing user/setup required; no wizard orchestration. Ordinary clear/hide/delete operations are not a wizard replacement. |
| S02 | Deferred | Login/logout/profile/session ownership | Clerk browser sessions/profile UI. | Browser-based local OAuth, keychain/status/logout and explicit fallback. | Independent resource-bound OAuth; host/Web revocation controls. No tool may silently sign out other surfaces or expand its own scopes. |
| S03 | Deferred | Theme, tabs, group expansion, sidebar, pickers, filter pills and comparison URLs | Native Web controls. | Some terminal selection equivalents; no Web state. | Return/query useful data; host manages presentation. Not missing financial tools. |
| S04 | Deferred | Shell completion, launcher, numbered prompts, colors, local retry flags, stderr diagnostics | Not terminal features. | Native terminal controls. | Host/transport concern, not CLI emulation. |
| S05 | Deferred | Marketing/docs browsing, clipboard and package-manager tabs, screenshot enlargement | Native Web content/UI. | Built-in help/version. | Tool/server metadata and help links; no promise to reproduce these Web screens. |

## Not currently established on any surface

These are broader product limitations/out-of-scope areas, not evidence of an
MCP-only parity regression:

- Receipt uploads; recurring or split expenses; dedicated import/export
  workflows (redirecting CLI JSON to a file is not a full export product).
- Bank synchronization/payment execution or FX conversion.
- Permanent account deletion, editing/deleting ledger history or original opening
  balances, and transfer reversal.
- Atomic bulk expense editing/deletion. MCP can execute independent operations;
  that is not an atomic bulk transaction.
- Forecasting, daily time-series/trend/average reporting and arbitrary-period
  **planned-budget** comparisons. Date-filtered expense totals already exist and
  are not being marked absent.
- Automatically reassigning expenses as part of an MCP cycle-date change. Web's
  newer, reviewed reassignment flow is separate; CLI/MCP do not mirror it.
- Embedded interactive MCP charts/forms. Structured report data exists; a host's
  ability to draw it is different from a shipped Spendly widget.

Verify a future addition against current source rather than treating this
out-of-scope list as permanent exclusion authority.

## Release and evidence gaps

| ID | Work | Item | Status | Required evidence / action |
| --- | --- | --- | --- | --- |
| R01 | 🚀 Rollout | Full connector deployment/enablement | Check / not performed | Authorized target, compatibility review and controlled rollout; the separate disabled Dev pilot is not the full connector. |
| R02 | 🧪 Validate | Real ChatGPT acceptance | Check | Actual linking, permissions, reads/writes, refresh, disconnect, recovery and saved-policy behavior. |
| R03 | 🧪 Validate | Real Claude acceptance | Check | Same scenarios on the actual host, not SDK host-shaped fixtures. |
| R04 | 🧪 Validate | Signed Clerk identity and Convex opaque-token ingress | Check | Live issuer/audience/signed azp, resource binding, wrong-user denial and ordinary-RPC rejection. |
| R05 | P1 (mappings) | Checked-in capability inventory/manifest | Pass for the documented inventory | The bounded audit is not proof of parity with newer Web flows. |
| R06 | P1 (lint fixes) | Root lint under current rules | Local gate passes | Keep current CI lint rules and verify on the review head. |
| R07 | 🧪 Validate | Current production build and coverage thresholds | Local build and coverage gates verified | Verify CI on the exact review head. No live backend or actual-host acceptance is implied. |
| R08 | 🧪 Validate | Live cross-surface/E2E money behavior | Check | Prove Web/CLI writes invalidate or preserve recorded evidence correctly, including legacy history and changed preferences. |
| R09 | 🧪 Review; Deferred directories | Operational/security/privacy/policy sign-off and directories | Check | Named authorization/evidence; local code and draft listing materials are not rollout or publication approval. |
| R10 | 🧪 Validate | Exhaustive audit of all newer writers | Check | Audit and verify G06 coverage across native mutations; confirmed code fixes are tracked under G06, not counted as audit work. |

The last integration verification recorded 1,757 backend, 849 Web and 703 CLI
tests passing, plus workspace types, Knip and runtime validation. Those are local
results, not new tests run for this documentation-only update or proof of live
feature parity. See [the recheck record](mcp-parity-recheck.md).

## Source references

All implementation paths below are relative to the repository root; grouped
references avoid copying contracts into this document.

- **E — Expenses:** [MCP reads](../../packages/backend/convex/mcp/expenseReadContracts.ts),
  [creation](../../packages/backend/convex/mcp/expenseWriteContracts.ts),
  [editing](../../packages/backend/convex/mcp/expenseEditContracts.ts),
  [Web form](../../apps/web/src/components/expense-form.tsx),
  [CLI tag drafts](../../apps/cli/src/commands/expense-tag-draft.ts),
  [CLI backend](../../packages/backend/convex/cli/v1/expenses.ts).
- **R — Reports:** [MCP report contracts](../../packages/backend/convex/mcp/reportContracts.ts),
  [handlers](../../packages/backend/convex/mcp/reports.ts),
  [Web summaries](../../packages/backend/convex/aggregations.ts),
  [CLI comparison](../../packages/backend/convex/cli/v1/cycleComparison.ts).
- **C — Cycles:** [MCP discovery](../../packages/backend/convex/mcp/cycleContracts.ts),
  [copy contracts](../../packages/backend/convex/mcp/cycleCopyContracts.ts),
  [cycle writes](../../packages/backend/convex/mcp/cycleWriteContracts.ts),
  [shared native operations](../../packages/backend/convex/domain/cycleOperations.ts).
- **K — Categories/types:** [MCP reads](../../packages/backend/convex/mcp/categoryReadContracts.ts),
  [writes](../../packages/backend/convex/mcp/categoryWriteContracts.ts),
  [Web category form](../../apps/web/src/components/category-form.tsx),
  [native backend](../../packages/backend/convex/categories.ts).
- **A — Accounts/types:** [MCP reads](../../packages/backend/convex/mcp/accountReadContracts.ts),
  [writes](../../packages/backend/convex/mcp/accountWriteContracts.ts),
  [native operations](../../packages/backend/convex/domain/accountOperations.ts),
  [CLI currency contract](../../packages/backend/convex/cli/v1/financialCurrency.ts).
- **T — Tags:** [MCP reads](../../packages/backend/convex/mcp/tagReadContracts.ts),
  [writes](../../packages/backend/convex/mcp/tagWriteContracts.ts),
  [native tag operations](../../packages/backend/convex/domain/tagOperations.ts).
- **H — Sensitive actions:** [MCP command contracts](../../packages/backend/convex/mcp/highImpactContracts.ts),
  [prepare/commit enforcement](../../packages/backend/convex/mcp/highImpact.ts).
- **P — Preferences/auth/permissions:** [preference contract](../../packages/backend/convex/mcp/preferenceContracts.ts),
  [saved permissions](../../packages/backend/convex/mcp/permissionContracts.ts),
  [context](../../packages/backend/convex/mcp/foundation.ts),
  [OAuth](../../packages/backend/convex/mcp/oauth.ts),
  [connections](../../packages/backend/convex/mcp/connections.ts).
- **U — Native command/surface comparison:** [CLI command registration](../../apps/cli/src/commands/read.ts),
  [expense commands](../../apps/cli/src/commands/expense-mutations.ts),
  [native resource mutations](../../packages/backend/convex/cli/v1/resources.ts),
  [existing Web/CLI matrix](../reference/spendly-web-cli-feature-matrix.md).
- **Scope and gates:** [original exclusions](spendly-mcp-checklist.md#explicit-exclusions-from-core-completion),
  [current recheck](mcp-parity-recheck.md), [pending acceptance](../mcp/acceptance.md),
  [operations](../mcp/operations.md).

No source edits, GitHub issues, deployments, policy changes or gap implementations
are authorized merely by recording a row here.
