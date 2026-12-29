# MCP capability and baseline coverage — local evidence

**This is a code/reference audit, not core-completion acceptance.** All 108
verification tracks, actual ChatGPT/Claude evidence, signed Clerk/Convex ingress,
monetary migration/presentation, policy approval, deployment and operational
sign-off remain pending. Phase 11 local preparation is authorized, not submission
or publication. No release reference or
support SLA is invented here.

## Authoritative artifacts

- [Machine-readable capability/action manifest](capabilities.json): all **108
  stable capability IDs**, exact checklist provenance, implementation/contract/
  automated-test paths, actual registered tool names and separate pending evidence
  slots for both hosts. Operational IDs have no fabricated code deliverable;
  directory preparation now has local artifacts/tests; submission/publication stays pending.
- [Baseline web inventory](../features/spendly-web-action-inventory.md): reviewed
  source snapshot `a1d2e73`, not a signed-in browser observation.
- [Phased checklist](../features/spendly-mcp-checklist.md): implementation and
  acceptance remain distinct. Its existing eight exclusions are the only
  exclusion authority; this audit adds none.
- [Executable validator](../../scripts/check-mcp-coverage.mjs) and
  [negative/mutation tests](../../scripts/check-mcp-coverage.test.mjs).
- [Actual evidence protocol/register](acceptance.md), [manual connections](connecting.md)
  and [operations/rollback](operations.md).

Run `node scripts/check-mcp-coverage.mjs` for the provenance/reference audit or
`pnpm mcp:check` for the complete local check plan. Neither command calls remote
hosts, deploys, reads populated secret files, generates bindings, changes grants
or records acceptance. A successful exit cannot authorize rollout.

## Runtime module/reference regression guard

`node scripts/check-mcp-runtime-bundle.mjs` now builds **all** backend entry
modules in memory with the installed esbuild, separating browser/isolate and
`"use node"` entry points. Entry selection mirrors the current standalone
Convex bundler: helpers ship too; generated bindings, tests, schema and dotted
config files are excluded. Every emitted path (including dependency chunks)
must obey Convex's alphanumeric/underscore/period component grammar. Literal
MCP references in production web/backend source must resolve an emitted module
and export. This caught the hyphenated-module failure missed by the former
HTTP-only browser bundle and `convex-test`'s synthetic module map.

Production MCP filenames use camelCase; test filenames retain kebab-case.
The scoped Biome override reflects this runtime requirement. The regression
suite includes invalid public/private/helper names and stale manual references,
and is part of `pnpm mcp:check`. The capability scanner discovers registrations
in all non-test MCP TypeScript files, independent of filename casing.

This is a local bundle/path/export guard, **not** the deployed Convex analyzer,
backend parity, configured endpoint availability or real signed identity proof.
Any future component layout or Convex bundler selection change needs corresponding
checker maintenance. A backend deployment and fresh live evidence remain required.

## Audit result and interpretation

The P1 integration reconciled the manifest with the updated checked-in Web
action inventory. The table is the local provenance/coverage audit, not full
Web/CLI parity. The [gap matrix](../features/spendly-web-cli-mcp-gap-matrix.md)
tracks remaining behavior, money-evidence and release limitations. The newer Web
cycle date and expense reassignment flows are outside this inventory snapshot;
none of these counts certify their MCP parity.

| Measure | Local result |
| --- | --- |
| Stable capability IDs | 108, unique and retained in original order |
| Actual literal registered tools | 57, all referenced by capabilities |
| Inventory action/field/note records | 287 |
| Explicitly labelled R/W or R/W records | 97 |
| Mapped records | 184 |
| Existing-exclusion-only records | 89 |
| Context-only records | 14 |
| Identified unresolved included gaps | 0 in this bounded source audit |
| Existing exclusion authorities | 8 |
| Actual-host acceptances | 0 |
| Core accepted | **No** |

The action parser includes **all** bullets, nested bullets and field/action table
rows in sections 1–12, not merely R/W labels. Repeated affordances on different
pages are separate source records with stable page-local IDs and exact line/text
provenance. Sections 13–14 describe unavailable features and audit sources, not
additional executable page actions. New unlabelled actions, changed provenance,
missing references, invented exclusions, unmapped tools or fabricated host passes
fail validation. An included gap must be recorded as a gap and block P10.02; a
local code-complete score cannot hide it as an exclusion.

Mapped means the selected useful data action has local code/tests, **not** that
an identical widget, browser bug, default inference or unsafe immediate deletion
was reproduced. Each manifest record states its rationale. Mixed records can
map included data semantics while citing an existing exclusion for their UI or
wizard portion. Context is used only for non-action notes about absent behavior,
never a labelled financial action. The validator checks references/provenance;
it cannot mechanically prove semantic parity, real signed identity or human
approval. Review mapping changes deliberately rather than auto-assigning every
new row to an existing capability.

## Capability navigation

The manifest has a separate entry for every ID in each row below; these groups
are navigation only, not substitutes for the per-ID contract/test references.

| IDs | Code/contract boundary | Principal automated evidence |
| --- | --- | --- |
| P0.01–P0.18 | HTTP/OAuth/access/foundation/server, web consent and existing-user boundary, recorded-unit money | `http`, `oauth`, `foundation`, money, release security/workflow and ordinary-RPC compatibility tests |
| P1.01–P1.05 | `cycles.ts`, `cycleContracts.ts`, cycle tools | `cycles.test.ts`, `cycle-http.test.ts` |
| P2.01–P2.05 | `cycleWrites.ts`, `cycleWriteContracts.ts` | Cycle write/SDK tests and raw-web freshness regressions in release recovery |
| P3.01–P3.10 | Expense read/write contracts and private handlers | Expense read/write/SDK and cross-cutting recovery/security tests |
| P4.01–P4.09 | Category/type read/write contracts and private handlers | Category read/write/SDK tests |
| P5.01–P5.10 | Account/type/ledger contracts and private handlers | Account read/write/SDK tests |
| P6.01–P6.05 | Tag read/write contracts and private handlers | Tag read/write/SDK tests |
| P7.01–P7.08 | Expense-edit/cycle-copy contracts and private handlers | Expense edits, cycle copies and revision SDK tests |
| P8.01–P8.15 | High-impact contracts, trusted browser adapters, private effects | Approval/operation/SDK/web and release security tests; policy acceptance still pending |
| P9.01–P9.09 | Report/preference contracts, context and private handlers | Reports, preferences, SDK and retention tests |
| P10.01–P10.07 | This manifest/checker, local runner, cross-cutting suites and connection/operations guides | Coverage mutation tests, release configuration/security/recovery/workflow suites, help rendering and runner tests |
| P10.08–P10.09 | Operational release reference and explicit core sign-off | No standalone code deliverable; pending authorized execution |
| P11.01/.03/.05 | Directory draft, reviewer/privacy/support materials and manual/public guidance | Directory validator/mutation tests, tool-title/annotation SDK checks and public-info/help web tests; not vendor validation or publication |
| P11.02/.04 | Actual submission, review and publication | Operational only; no code substitute or publication evidence |

Backend filenames above are under `packages/backend/convex/mcp/`. Exact paths,
including shared domain, web and CLI exceptions, are in the manifest. Test file
references identify executable suites, not fabricated actual-host proof.

## Repeated-page audit

| Page / shared surface | Records | Mapped | Excluded | Context |
| --- | --- | --- | --- | --- |
| `/dashboard` | 22 | 17 | 4 | 1 |
| `/compare` | 14 | 10 | 2 | 2 |
| `/expenses` | 17 | 13 | 3 | 1 |
| `/expenses/new` | 19 | 16 | 3 | 0 |
| `/expenses/[id]` | 10 | 9 | 1 | 0 |
| `/cycles` | 8 | 6 | 1 | 1 |
| `/cycles/new` | 12 | 10 | 2 | 0 |
| `/cycles/[id]` | 15 | 12 | 2 | 1 |
| `/cycles/[id]/edit` | 6 | 3 | 2 | 1 |
| `/categories/new` | 11 | 9 | 1 | 1 |
| `/categories/[id]` | 13 | 11 | 1 | 1 |
| `/data/types` | 10 | 8 | 1 | 1 |
| `/accounts` | 4 | 3 | 1 | 0 |
| `/accounts/new` | 4 | 2 | 2 | 0 |
| `/accounts/[id]` | 8 | 8 | 0 | 0 |
| Balance-adjustment/transfer forms | 7 | 7 | 0 | 0 |
| `/data/account-types` | 14 | 12 | 1 | 1 |
| `/data/tags` | 11 | 9 | 1 | 1 |
| `/settings` | 8 | 3 | 4 | 1 |
| `/onboarding` | 1 | 0 | 1 | 0 |
| `/onboarding/start` | 4 | 1 | 3 | 0 |
| `/onboarding/cycle` | 5 | 3 | 2 | 0 |
| `/onboarding/categories` | 8 | 2 | 6 | 0 |
| `/onboarding/accounts` | 6 | 3 | 3 | 0 |
| Shared setup/access | 7 | 0 | 7 | 0 |
| Sign-in | 2 | 0 | 2 | 0 |
| Sign-up | 2 | 0 | 2 | 0 |
| Shared app controls | 6 | 1 | 5 | 0 |
| Marketing home | 4 | 0 | 4 | 0 |
| Features | 2 | 0 | 2 | 0 |
| Pricing | 2 | 0 | 2 | 0 |
| About | 1 | 0 | 1 | 0 |
| FAQs | 2 | 0 | 2 | 0 |
| Terms | 2 | 0 | 2 | 0 |
| CLI documentation | 4 | 0 | 4 | 0 |
| Shared marketing controls | 3 | 0 | 3 | 0 |

## Deliberate semantic boundaries and limits

- **Sorting/count derivation is not a fictional server feature.** Expense
  date/amount and report name/spent/planned/remaining sorts are actual typed
  selectors. Type/tag usage/creation sorting, in-use summary counts and all-cycle
  budget selection can be derived after complete bounded discovery/report calls.
  They are not advertised as single-call server-side global rankings. Partial
  usage lower bounds must never prove unused status or a complete ranking.
- **Safe equivalents, not bug parity:** explicit null clears, all/none/subset
  copies, end-exclusive dates, owned IDs, revision/raw snapshot checks and
  browser-approved deletion replace documented web bugs or immediate mutations.
  Currency groups and uncapped budget percentages replace mixed-unit/capped
  displays. Prior plans are not prior actual spending.
- **Defaults/side effects are reviewed:** no silent latest-expense account guess,
  incompatible category prefill, UTC fallback, default replacement or automatic
  onboarding completion. Account creation can explicitly request default status;
  cycle creation and copying are separate persisted intentions.
- **Widget warnings are not new money rules:** web-only amount/date threshold
  warning presentation is not reproduced. Resolved amount/date are reviewed;
  negative-balance warning review is server-enforced where specified. No web
  warning is described as independently verified human authorization.
- **Bounds stay honest:** expense pages scan at most 50 rows; report owned-source
  caps are 5,000 expenses, 1,000 categories and 10,000 cycles, plus join/query and
  32-KiB output budgets. Source overflow fails rather than sampling a total.
  Other lists/usage and destructive scans expose their own per-contract bounds.
- **No historical guesses:** recorded currency identities/snapshots only, exact
  minor units, no FX/liability-sign inference or unsafe legacy refunds. Preference
  changes do not relabel existing money; monetary migration/presentation remains
  a live rollout gate, not a completed consequence of this audit.
- **Excluded wizard work stays excluded:** ordinary category/account/type/cycle
  operations are mapped where useful, but destructive draft replacement,
  persistent wizard row reordering, profile/login UI and automatic provisioning
  are not smuggled into broad ordinary writes.

Local review discovered one production defect: a cycle rename could overwrite
an ordinary/raw web change without a revision increment. Preparation now binds
the raw target snapshot; commit persists a `REVISION_CONFLICT` before effects if
name, dates, provenance or other raw fields change. Missing snapshots on legacy
pending edits fail closed; terminal receipt replay remains available. Name/date/
provenance/date-write/missing-snapshot regressions preserve financial records.
Independent review attempts were interrupted by provider limits; no clean
independent-review sign-off is claimed.
