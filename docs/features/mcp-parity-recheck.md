# MCP parity recheck after updating master

## Scope and state

- Research branch fast-forwarded to fetched `origin/master` at `9f57f5b`.
- Original uncommitted MCP work preserved in a local stash and a separate source
  backup; stash-apply conflicts resolved without committing, pushing or deploying.
- Current Web/CLI behavior takes precedence over outdated changes in the stash.
  MCP SDK dependencies now match master's `2.4.0` pins. Generated API declarations
  were regenerated with the installed Convex template without remote access.
- This is a source/local-test comparison, not deployed or actual-host acceptance.

## Findings

See the [combined Web / CLI / MCP gap matrix](spendly-web-cli-mcp-gap-matrix.md)
for the full 153-row baseline comparison, expanded gap index, intentional
surface differences and pending evidence. This file retains the integration
recheck and its validation record.

The 57-tool local catalog covers the major financial resource families: expenses,
cycles/copies, categories/types, tags, accounts/types/ledger, sensitive operations,
reports/comparison, and currency/timezone preferences. This is **not full parity**.

Confirmed gaps or material differences against current Web/CLI include:

1. **Expense text search:** CLI searches dates, descriptions, category names and
   account names. MCP's `listExpensesSchema.query` searches `spentOn` only.
   Sources: `apps/cli/src/commands/read.ts` and
   `packages/backend/convex/mcp/expenseReadContracts.ts`.
2. **Atomic inline tags with an expense:** the guided CLI can save new tags with
   an expense. MCP accepts existing tag IDs and creates tags through a separate
   operation; cancelling/failing the expense can leave the separately created tag.
   Sources: CLI `expense-tag-draft.ts`, shared `domain/expenseOperations.ts`, MCP
   `expenseWriteContracts.ts` and `tagWriteContracts.ts`.
3. **Atomic multi-category creation:** Web supports multiple category drafts in
   one save. MCP category preparations are individual; a multi-operation commit
   can partially succeed. Ordinary multi-category outcomes are possible, but not
   the same atomic-save guarantee. Source: `categoryWriteContracts.ts` versus
   `apps/web/src/components/category-form.tsx` / `convex/categories.ts`.
4. **Currency/evidence compatibility:** current Web/CLI uses the preferred label
   without conversion; native account creation intentionally stores no per-account
   currency. MCP requires persisted account identities and verified expense/plan/
   ledger snapshots. Existing Web/CLI accounts and legacy history can therefore
   produce unknown-currency results or reject financial MCP operations. Current
   preference is not evidence of historical units. Source: `domain/accountOperations.ts`,
   CLI `financialCurrency.ts`, and MCP expense/account/report contracts.
5. **Cross-surface revision/provenance:** some newer CLI category/type/tag paths
   do not increment MCP-style entity revisions or record provenance. MCP still
   checks raw snapshots, but complete revision/provenance equivalence needs a
   deliberate audit rather than assuming all new writers use the old helpers.

Browser navigation/theme/profile/onboarding-wizard screens and terminal login,
keychain, completion and prompt controls are intentionally surface-specific.
The current Web/CLI reference matrix is context, not a replacement for source
inspection or proof of MCP coverage.

## Compatibility changes made during integration

- Kept current Web/CLI scalar reporting, currency labels, legacy precision and
  deletion behavior; strict MCP checks remain in MCP implementations.
- Retained optional recorded evidence and preserved historical snapshots. Legacy
  monetary writers invalidate an incompatible MCP account identity rather than
  relabeling it. New native accounts remain preference-based, as on master.
- Updated CLI category plan snapshots only for actual plan changes/clears;
  unchanged legacy plans are not backfilled or silently relabeled.
- Adapted test clocks to current Convex's monotonic transaction time and current
  Zod Unicode boundaries without weakening production guards.
- Fixed report continuation comparison to compare validated values rather than
  JSON key order, retaining credential/user/selector binding and MAC verification.

## Local verification

- Backend: **1,757 tests passed**; Web: **849 passed**; CLI: **703 passed**.
- Root workspace type checks passed. Knip passed with the same synthetic public
  configuration used in CI. The in-memory Convex runtime/reference audit passed.
- All 25 stash-apply conflicts resolved; index returned to unstaged state.
  Every one of the 253 original changed/untracked file paths remains present.
- Root lint is not clean under the upgraded rules (notably existing sequential
  MCP loops and test/style rules). The MCP coverage audit still fails on 282
  stale/missing mapping/provenance diagnostics. No gate was disabled or lowered.
- Production build, coverage thresholds, live E2E and actual host tests were not
  established by this recheck. No live deployment or financial writes occurred.

## Release status

Feature parity remains incomplete. The older coverage manifest has stale/missing
Web action mappings and must be deliberately reconciled; its historical zero-gap
count is not a current completeness claim. New master lint rules also expose
remaining MCP lint debt. Do not lower gates or mark host acceptance to hide these.
No full connector deployment, rollout enablement or ChatGPT/Claude live test was
performed. Further parity work needs its own implementation scope.
