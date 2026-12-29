# Spendly Web vs CLI feature matrix

> **Snapshot:** source-level comparison from November 2026. Verify against current
> code before relying on it.

For the combined **Web / CLI / MCP** comparison and current known gaps, see the
[three-surface gap matrix](../features/spendly-web-cli-mcp-gap-matrix.md).
The historical counts and priorities below remain Web/CLI-only.

Based on a November 2026 Web source review, with CLI availability checked against current command registrations, interactive flows, response schemas, and backend handlers.

**Legend:** ✅ = supported; ❌ = no built-in action on that surface. Compare user outcomes, not identical interfaces. CLI support means a Spendly command, not custom scripts, direct backend calls, or opening the web app. Existing limitations in the web inventory still apply. Availability is a source-level snapshot, not live verification. Priorities below are proposed implementation sequencing, not delivery commitments.

**Scope:** This matrix includes features supported by Web, CLI, or both. Features unsupported on both are omitted. Counts are based on the support markers in the table, not a weighted parity score.

**Overall:** 84 supported on both · 49 Web-only · 20 CLI-only · 153 total. Web supports 133/153; CLI supports 104/153.

**Implementation priorities:** **P1** = first (core entry/editing, assignment correctness, and essential CLI creation); **P2** = next (reporting, lifecycle management, workflow improvements, and broader feature coverage); **P3** = last (polish, advanced/destructive operations, integrations, and monetization). Within each priority, implement Web gaps before CLI gaps: **P1 Web → P1 CLI → P2 Web → P2 CLI → P3 Web → P3 CLI**. Existing features use **—**; **N/A** means an intentionally surface-specific control, not a proposed implementation gap. Availability counts reflect the source-level ✅/❌ markers, including N/A rows, not deployment state.

Priorities reflect user value and financial-data safety, not effort estimates. Cross-surface work may require shared backend changes first. Grouped feature rows retain one coarse priority; split them into individually scoped tasks before implementation. Potentially destructive balance/ledger changes require a separate safety design; assigning P3 does not endorse deleting audit history.

## Implementation priority summary

**⏸️ Deferred** in a priority column means the decision is settled for now: the feature is not implemented on that surface and is not scheduled. It still shows ❌ for availability. The summary counts only gaps assigned P1–P3, excluding deferred items and intentionally surface-specific controls (N/A).

| Priority | Web | CLI | Total |
| --- | ---: | ---: | ---: |
| P1 | 0 | 0 | 0 |
| P2 | 0 | 0 | 0 |
| P3 | 0 | 0 | 0 |
| **Total** | **0** | **0** | **0** |

## Dashboard and comparison

| Feature | Web (11/11) | CLI (6/11) | Web priority | CLI priority |
| --- | :---: | :---: | :---: | :---: |
| View current or selected cycle totals: spent, planned, remaining, days remaining | ✅ | ✅ | — | — |
| View category spending, plans, and remaining amounts | ✅ | ✅ | — | — |
| View spending and plans grouped by category type | ✅ | ✅ | — | — |
| View current account balances and default account | ✅ | ✅ | — | — |
| Browse recent expenses across cycles | ✅ | ✅ | — | — |
| Save grouped-by-type vs simple-list view preference | ✅ | ❌ | — | ⏸️ Deferred |
| Expand/collapse category groups and sort dashboard categories | ✅ | ❌ | — | ⏸️ Deferred |
| Compare 2–5 cycles side by side, including category plans and spending | ✅ | ✅ | — | — |
| Share and restore a comparison selection through a URL | ✅ | ❌ | — | N/A |
| Search the comparison cycle picker by name or dates | ✅ | ❌ | — | N/A |
| Expand a category's cross-cycle comparison details | ✅ | ❌ | — | N/A |

## Expenses

| Feature | Web (28/30) | CLI (25/30) | Web priority | CLI priority |
| --- | :---: | :---: | :---: | :---: |
| List expenses and view an individual expense | ✅ | ✅ | — | — |
| Filter by cycle, category, or Uncategorized | ✅ | ✅ | — | — |
| Filter by account, including archived accounts | ✅ | ✅ | — | — |
| Filter by multiple tags, requiring all selected tags | ✅ | ✅ | — | — |
| Filter specifically for expenses without an account | ✅ | ✅ | — | — |
| Filter by an explicit date range | ✅ | ✅ | — | — |
| Search expense table text across displayed columns | ✅ | ✅ | — | — |
| Find an expense by partial description/date text within loaded results | ✅ | ✅ | — | — |
| Sort expenses by date or amount using a dedicated control | ✅ | ❌ | — | ⏸️ Deferred |
| Paginate expense history | ✅ | ✅ | — | — |
| Read the number of loaded/listed expenses | ✅ | ✅ | — | — |
| View a filtered expense total directly | ✅ | ✅ | — | — |
| Remove individual expense filter pills or clear all filters/search | ✅ | ❌ | — | N/A |
| Open account-filtered or Uncategorized history through a URL | ✅ | ❌ | — | N/A |
| Search account/category/tag selectors while entering an expense | ✅ | ✅ | — | — |
| Create an expense with amount, date, note, category, account, and existing tags | ✅ | ✅ | — | — |
| Edit expense amount, date, note, category, account, and tags | ✅ | ✅ | — | — |
| Edit an existing expense without a cycle for its date | ✅ | ✅ | — | — |
| Resolve an incompatible category explicitly when changing an expense date | ✅ | ✅ | — | — |
| Clear an existing category, account assignment, or all tags | ✅ | ✅ | — | — |
| Clear an existing note | ✅ | ✅ | — | — |
| Explicitly prevent default-account assignment when creating an expense | ✅ | ✅ | — | — |
| Create an expense without a cycle for its date | ✅ | ✅ | — | — |
| Preview a normalized expense and its projected account-balance effects before saving | ❌ | ✅ | ⏸️ Deferred | — |
| Read whether creation used an explicit/default account or explicit/history-inferred category | ❌ | ✅ | ⏸️ Deferred | — |
| Create a new tag inline while entering/editing an expense | ✅ | ✅ | — | — |
| Keep entering expenses with retained form selections using Add another | ✅ | ❌ | — | ⏸️ Deferred |
| Delete an expense, refunding its account and retaining compensating ledger history | ✅ | ✅ | — | — |
| Read non-web change/provenance information | ✅ | ✅ (by expense ID, opt-in) | — | — |
| Inspect CLI vs AI-agent origin through hover/keyboard-focus tooltips | ✅ | ❌ | — | N/A |

## Expense cycles

| Feature | Web (16/16) | CLI (11/16) | Web priority | CLI priority |
| --- | :---: | :---: | :---: | :---: |
| List cycles and read cycle names/dates | ✅ | ✅ | — | — |
| Resolve the cycle containing today or a chosen date | ✅ | ✅ | — | — |
| Search a cycle selector by name (not a cycle-list filter) | ✅ | ✅ | — | — |
| Search the cycle list by name or dates and filter it by Current/Upcoming/Past | ✅ | ❌ | — | ⏸️ Deferred |
| Sort cycle list by name, dates, status, planned, spent, or left | ✅ | ❌ | — | ⏸️ Deferred |
| Create a cycle with name and date range | ✅ | ✅ | — | — |
| Copy category configuration from another cycle during creation | ✅ | ✅ | — | — |
| Select which source categories to copy | ✅ | ✅ | — | — |
| Copy or override planned amounts during cycle creation | ✅ | ✅ | — | — |
| Explicitly copy no categories even when a source cycle is supplied | ✅ | ✅ | — | — |
| Explicitly clear an individual copied plan during creation | ✅ | ✅ | — | — |
| Edit cycle name and dates | ✅ | ✅ | — | — |
| Delete an eligible empty cycle and its categories | ✅ | ✅ | — | — |
| View previous-cycle actual spending alongside category plans | ✅ | ❌ | — | ⏸️ Deferred |
| Switch cycle Categories/Expenses tabs through URL-backed state | ✅ | ❌ | — | N/A |
| Move to the previous/next cycle while preserving the selected tab | ✅ | ❌ | — | N/A |

## Categories

| Feature | Web (13/13) | CLI (8/13) | Web priority | CLI priority |
| --- | :---: | :---: | :---: | :---: |
| List a cycle's categories, including names, icons, types, plans, and hidden state | ✅ | ✅ | — | — |
| View a category's expenses | ✅ | ✅ | — | — |
| View category spending, planned, remaining, and utilization metrics | ✅ | ✅ | — | — |
| Create a single category in an existing cycle | ✅ | ✅ | — | — |
| Create multiple categories in an existing cycle in one operation | ✅ | ❌ | — | ⏸️ Deferred |
| Edit an existing category's name, icon, type, or plan | ✅ | ✅ | — | — |
| Fill a category plan from previous-cycle actual spending | ✅ | ❌ | — | ⏸️ Deferred |
| Populate new category drafts from previous-cycle suggestions | ✅ | ❌ | — | ⏸️ Deferred |
| Search and sort a cycle's categories and filter them by type | ✅ | ❌ | — | ⏸️ Deferred |
| Hide or restore a category | ✅ | ✅ | — | — |
| Delete a category while retaining its expenses as uncategorized | ✅ | ✅ | — | — |
| Read category-type names/colors attached to categories | ✅ | ✅ | — | — |
| Choose category icons through a searchable emoji picker | ✅ | ❌ | — | N/A |

## Category types

| Feature | Web (8/8) | CLI (5/8) | Web priority | CLI priority |
| --- | :---: | :---: | :---: | :---: |
| Read all category-type names, including unused types | ✅ | ✅ | — | — |
| View category-type usage counts across all cycles | ✅ | ✅ | — | — |
| Create a standalone category type | ✅ | ✅ | — | — |
| Create a category type inline while adding or editing a category | ✅ | ❌ | — | ⏸️ Deferred |
| Edit a category type's name or color | ✅ | ✅ (by type ID, reviewed) | — | — |
| Delete a category type while retaining categories and expenses | ✅ | ✅ (by type ID, reviewed) | — | — |
| Search category-type names and filter to types in use | ✅ | ❌ | — | ⏸️ Deferred |
| Sort and paginate category types on desktop | ✅ | ❌ | — | N/A |

## Financial accounts

| Feature | Web (13/13) | CLI (13/13) | Web priority | CLI priority |
| --- | :---: | :---: | :---: | :---: |
| List active and archived accounts | ✅ | ✅ | — | — |
| View account details, balance, type, currency, and default status | ✅ | ✅ | — | — |
| View total account balances in the preferred currency | ✅ | ✅ | — | — |
| View paginated account ledger history | ✅ | ✅ | — | — |
| Read non-web provenance on accounts and individual ledger entries | ✅ | ✅ (account detail and ledger, opt-in) | — | — |
| Create an account with name, type, and opening balance | ✅ | ✅ | — | — |
| Choose the opening ledger date when creating an account | ✅ | ✅ | — | — |
| Edit account name or type | ✅ | ✅ | — | — |
| Set an active account as default | ✅ | ✅ | — | — |
| Archive or reactivate an account | ✅ | ✅ | — | — |
| Adjust an account to an actual balance with date and optional note | ✅ | ✅ | — | — |
| Record a transfer with date and optional note | ✅ | ✅ | — | — |
| Filter expense history to an account | ✅ | ✅ | — | — |

## Account types

| Feature | Web (9/9) | CLI (6/9) | Web priority | CLI priority |
| --- | :---: | :---: | :---: | :---: |
| List active and archived account types | ✅ | ✅ | — | — |
| Read account-type name, icon, color, and asset/liability nature | ✅ | ✅ | — | — |
| View account usage counts and deletion eligibility for account types | ✅ | ❌ | — | ⏸️ Deferred |
| Create an account type | ✅ | ✅ (standalone; no custom styling) | — | — |
| Edit account-type name, icon, color, or eligible asset/liability nature | ✅ | ✅ (standalone, by type ID) | — | — |
| Clear custom account-type icon or color | ✅ | ❌ | — | ⏸️ Deferred |
| Archive or reactivate an account type | ✅ | ✅ (by type ID) | — | — |
| Delete an unused account type | ✅ | ✅ (by type ID, reviewed) | — | — |
| Restore missing default account types | ✅ | ❌ | — | ⏸️ Deferred |

## Tags

| Feature | Web (8/8) | CLI (6/8) | Web priority | CLI priority |
| --- | :---: | :---: | :---: | :---: |
| List tags with names and creation dates | ✅ | ✅ | — | — |
| View tag usage counts and In use/Unused status | ✅ | ✅ (bounded expense scan) | — | — |
| Search/filter/sort the tag-management list (not an expense tag selector) | ✅ | ❌ | — | ⏸️ Deferred |
| Paginate tags on desktop | ✅ | ❌ | — | N/A |
| Create a tag | ✅ | ✅ | — | — |
| Rename a tag | ✅ | ✅ | — | — |
| Delete a tag and detach it from expenses | ✅ | ✅ (reviewed impact; bounded detach) | — | — |
| Assign or remove existing tags through expense editing | ✅ | ✅ | — | — |

## Settings

| Feature | Web (3/3) | CLI (2/3) | Web priority | CLI priority |
| --- | :---: | :---: | :---: | :---: |
| Read preferred currency | ✅ | ✅ | — | — |
| Change preferred currency | ✅ | ✅ | — | — |
| Choose Light/Dark/System web theme | ✅ | ❌ | — | N/A |

## Onboarding

| Feature | Web (11/11) | CLI (1/11) | Web priority | CLI priority |
| --- | :---: | :---: | :---: | :---: |
| Choose Free vs Plan tracking path | ✅ | ❌ | — | ⏸️ Deferred |
| Complete guided cycle/category/account onboarding | ✅ | ❌ | — | ⏸️ Deferred |
| Read optional account-setup status/reminders | ✅ | ✅ | — | — |
| Choose Monthly/Pay period/Custom cycle presets during eligible onboarding | ✅ | ❌ | — | ⏸️ Deferred |
| Add/remove onboarding category draft rows and undo removals | ✅ | ❌ | — | ⏸️ Deferred |
| Review onboarding category draft totals, counts, and type shares | ✅ | ❌ | — | ⏸️ Deferred |
| Save onboarding category row order | ✅ | ❌ | — | ⏸️ Deferred |
| Remove existing categories through onboarding (delete unused or hide used) | ✅ | ❌ | — | ⏸️ Deferred |
| Skip optional category/account setup or resume the setup wizard | ✅ | ❌ | — | ⏸️ Deferred |
| Dismiss the account-setup reminder persistently | ✅ | ❌ | — | ⏸️ Deferred |
| Clear an existing category type or plan through onboarding | ✅ | ❌ | — | ⏸️ Deferred |

## Authentication and profile

| Feature | Web (4/7) | CLI (5/7) | Web priority | CLI priority |
| --- | :---: | :---: | :---: | :---: |
| Manage profile/security through Clerk's profile interface | ✅ | ❌ | — | N/A |
| Sign in | ✅ | ✅ | — | — |
| Sign out of the surface's session | ✅ | ✅ | — | — |
| Open a dedicated sign-up flow | ✅ | ❌ | — | ⏸️ Deferred |
| Check stored CLI session status | ❌ | ✅ | N/A | — |
| Request a same-machine login URL without automatically opening the browser | ❌ | ✅ | N/A | — |
| Opt into local plaintext credential fallback when the OS keychain is unavailable | ❌ | ✅ | N/A | — |

## Navigation and recovery

| Feature | Web (5/5) | CLI (1/5) | Web priority | CLI priority |
| --- | :---: | :---: | :---: | :---: |
| Close web dialogs/route modals without submitting their drafts | ✅ | ❌ | — | N/A |
| Cancel a destructive confirmation before committing | ✅ | ✅ | — | — |
| Toggle sidebar/mobile navigation, including Ctrl/Cmd+B | ✅ | ❌ | — | N/A |
| Retry a failed screen through root or account-type error-boundary controls | ✅ | ❌ | — | N/A |
| Return to Dashboard from the global error fallback or shared 404 screen | ✅ | ❌ | — | N/A |

## Help and documentation

| Feature | Web (5/6) | CLI (1/6) | Web priority | CLI priority |
| --- | :---: | :---: | :---: | :---: |
| Browse product information, FAQs, pricing, and terms | ✅ | ❌ | — | N/A |
| Browse/search the published CLI documentation | ✅ | ❌ | — | N/A |
| Copy documentation command blocks to the clipboard | ✅ | ❌ | — | N/A |
| Switch npm/pnpm/yarn/bun documentation examples and retain the selection | ✅ | ❌ | — | N/A |
| Enlarge product screenshots and expand FAQ answers | ✅ | ❌ | — | N/A |
| Read built-in command help or installed CLI version | ❌ | ✅ | N/A | — |

## CLI automation and terminal controls

| Feature | Web (0/14) | CLI (14/14) | Web priority | CLI priority |
| --- | :---: | :---: | :---: | :---: |
| Generate bash/zsh/fish shell-completion scripts | ❌ | ✅ | N/A | — |
| Open the terminal action launcher and use guided prompts | ❌ | ✅ | N/A | — |
| Use static numbered terminal prompts for screen readers | ❌ | ✅ | N/A | — |
| Choose expense filters/page size through terminal prompts and load further pages | ❌ | ✅ | N/A | — |
| Review an expense-edit preview, then edit answers before committing | ❌ | ✅ | N/A | — |
| Run supported commands non-interactively using arguments/flags | ❌ | ✅ | N/A | — |
| Preview supported mutations without changing financial records (dry run) | ❌ | ✅ | N/A | — |
| Supply revision preconditions and idempotency keys for supported mutations | ❌ | ✅ | N/A | — |
| Guard cycle category copying against changes since its preview | ❌ | ✅ | N/A | — |
| Inspect expense/account/cycle revisions for subsequent commands | ❌ | ✅ | N/A | — |
| Mark committed mutations as AI-agent initiated | ❌ | ✅ | N/A | — |
| Produce structured JSON command output | ❌ | ✅ | N/A | — |
| Disable terminal colors or automatic read retries | ❌ | ✅ | N/A | — |
| Request redacted CLI diagnostics on stderr | ❌ | ✅ | N/A | — |

## Scope notes and sources

- CLI category creation supports one category per command. An agent can run separate `categories add` commands for several categories, but they do not save as one batch. `category-types add` creates a type separately and returns its ID for a subsequent category add or edit. Batch category creation and inline type creation are deferred.

- Cycles are stored with an exclusive end date, the day after the last one. Web asks for and shows the last day and converts it; the CLI takes and returns the stored `endDateExclusive`.
- On Web, creating a cycle or changing its dates adds the expenses on those dates that have no cycle. When new dates leave expenses outside, Web asks first, then moves them to the cycle covering their day, if any, with its category of the same name or none. The CLI does neither yet: its commands say that existing expenses are not reassigned.
- CLI P2 prioritizes built-in spending answers, provenance, and resource lifecycle actions an agent can perform on request. List-only convenience controls, repeat-entry prompts, and first-time signup and onboarding stay deferred. Deferring account-type usage and eligibility on the list does not remove the eligibility check from the delete flow.

- Web expense previews are deferred for both creation and editing. Web keeps one-step saving and explains the balance effect of removing an account from a saved expense; that explanation is not a preview.

- `category-types list` shows all types with stable IDs and exact category counts across cycles, including hidden categories; it fails rather than returning partial counts at a scan limit. CLI `summary` still shows one cycle. Its JSON includes all type names and IDs, but its group data is limited to the selected cycle. Use `cycles compare` for side-by-side plans and spending across 2–5 explicit cycle IDs, in the requested order. CLI comparison uses the preferred currency without conversion and fails rather than returning partial data at a scan limit.
- CLI expense/ledger pagination uses `--limit` (1–100, default 50) and `--cursor`; JSON arrays are in `data`, with `hasMore`, `nextCursor`, and `pageSize` in `meta`. Human output reports the loaded count, not an all-results count or expense sum. Guided lists can load more pages; non-guided output provides a continuation command. Web expense-table pagination only pages an already capped fetch, whereas Web account-ledger pagination fetches more records. CLI expense filters other than date range are applied after each backend page, so a page can contain fewer matches or even none while `hasMore` is true; guided listing skips empty intermediate pages.
- Ledger history on both surfaces shows balances in date order, worked back from the current balance, so an entry recorded later for an earlier day changes the balances after it. The opening balance counts from the start, even for entries dated before it. Stored balances, and the ones CLI mutations return, are still those at the time of recording. The CLI adds up every newer entry for each page and fails beyond 20,000 of them.
- Changing an expense's date on either surface adds two ledger entries: a refund on the old day and a charge on the new one. The current balance stays the same, so a CLI date-only preview lists no account effects, but the account revision advances. Moving or deleting an expense refunds the day that holds the charge. An expense whose date changed before the ledger followed it is corrected by its next date, amount or account change, or by deletion.
- Ledger history on both surfaces names the other account of each transfer, by its current name, including when it is archived. On Web a transfer opens that account. `accounts transactions` shows an Other account column when the loaded entries include a transfer, and `--json` adds `otherAccount` (`id` and `name`) to transfer rows only.
- CLI `expenses list --search` matches date, description, category name, or account name and combines with structured filters. It uses bounded backend scan windows in existing order, so an empty search page with `hasMore` is not an exhausted search. Repeat the same search and filters with the opaque cursor to reach older matches.
- Web shows a loaded expense total within its fetch cap. CLI `expenses totals` uses the shared structured filters (not `--search`) but returns a preferred-currency total and count only when the entire filtered result can be scanned within its limits. It never returns a page subtotal or converts currencies.
- `categories add` creates one category in an existing cycle; Web supports multiple draft rows. CLI `--if-copy-snapshot` guards the effective copied category configuration, including copy-none, between preview and save. Web reads copied metadata at save time without this guard.
- CLI expense tag options select existing tags; they do not create tags. `tags add` creates an unassigned tag and rejects case-insensitive name conflicts; Web still reuses exact names. `tags rename` updates an existing tag by ID with a reviewed preview and keeps its expense links. `tags delete` removes one tag and detaches its expense links after a reviewed preview; expenses and balances are unchanged. `account-types add` creates a type by name and asset/liability nature without creating an account; `account-types edit` updates an existing type with a reviewed preview. The CLI can archive or reactivate a type, and can permanently delete it only when unused. Clearing style remains Web-only.
- `expenses get --with-source` shows the recorded action origin for one expense, using the last-modified source or a labeled creation fallback. Expense creation previews/results separately expose `accountSource` (explicit/default/none), `categorySource` (explicit/history/none), and projected/applied account effects; those explain assignment choices, not action origin.
- `accounts get --with-source` uses the account's last-modified source with labeled creation fallback. `accounts transactions --with-source` uses each ledger row's own recorded source and keeps the flag in the next-page command. All three opt-in CLI reads distinguish Web from unrecorded metadata, unlike Web badges, and do not verify actor identity or provide an audit trail. Unflagged reads and expense/account lists do not expose origin.
- CLI guided selectors really do support local, case-insensitive substring search, not just exact-name flags. Expense account/category selectors enable it above 10 choices (including special choices); tags and shared account/cycle/expense selectors above 8 resources. Search matches labels, not hints: for example, the expense chooser searches date/description, not the account/amount hint. It searches one loaded 50-expense page at a time and offers Load more or Enter an expense ID. Static accessible prompts use numbers, not search. Web comparison search also matches cycle dates; CLI cycle-selector search matches the name only.
- Web filter pills/Clear all and table search/sort are distinct from CLI controls. Guided expense listing has a Change filters choice while more pages remain, but it reuses prior options rather than providing a general clear-all/reset. A new CLI invocation can supply a different filter set. Exact-name flags are separate from interactive search; `--non-interactive` selectors require stable IDs.
- Expense follow-up sources: Web `apps/web/src/components/expense-form.tsx`, `expense-form.test.tsx`, and `apps/web/src/app/(app)/expenses/expenses-pages.test.tsx`; CLI `apps/cli/src/commands/expense-mutations.ts`, `expense-mutation-actions.ts`, and `expense-mutation-actions.test.ts`; shared backend `packages/backend/convex/domain/expenseOperations.ts`, Web `expenses.ts`/`expenses.test.ts`, and CLI `cli/v1/expenses.ts`/`validators.ts`. CLI source was reviewed and the existing mocked CLI mutation tests were rerun; no live financial writes were used to establish parity.
- Web onboarding saves category order from the draft; the ordinary category editor does not offer general drag-to-reorder.
- CLI sign-in uses browser-based authentication and requires an initialized Spendly user; if absent, it asks the user to open Web once. `auth login --no-browser` prints a same-machine authorization URL, not a device-code/headless login, and cannot combine with `--json`. Login rejects `--non-interactive`. `auth status` verifies/refreshes the stored session, not just local file presence. Logout removes local credentials and reports whether remote revocation was confirmed; it is not a Web-session logout.
- CLI has no onboarding wizard or setup-path mutation, but can create ordinary cycles/accounts. `settings set-currency` changes the shared currency label for spending, budgets, balances and ledger entries without converting amounts or rewriting financial records. Currency is stored as a user preference, not per account. `context` reads optional account-setup status; `accounts add` marks that account step completed without completing the whole Web wizard. Web onboarding-only category clearing/order/removal capabilities should not be inferred for ordinary category editors.
- `--json` emits one versioned success/error document. `--agent` marks committed writes but does not imply JSON. Agent, JSON, and non-interactive modes never prompt; `--interactive` conflicts with them. `--accessible` (or `ACCESSIBLE=1`, or `TERM=dumb`) selects static prompts; `--no-color`/`NO_COLOR`, `--no-retry`, and `--debug` control terminal output/read retries/diagnostics. Plaintext credential fallback requires explicit `--allow-file-storage`; it does not force bypassing a working keychain.
- Inline tag creation is guided-only in the CLI. CLI tags save with the expense, unlike Web’s immediate tag creation. The CLI can check a recent expense add/edit by its save reference after an interrupted write.
- Eligible CLI delete dry runs mint confirmation tokens without deleting any records. Account-type deletion requires a token and idempotency key for non-interactive commits; both preview and commit refuse deletion while any account, including an archived one, uses the type. Non-interactive expense/cycle deletion requires the token, revision, and idempotency key; category and category-type deletion require a token bound to the reviewed impact and an idempotency key. Category previews optionally list linked expenses; category-type previews optionally list linked categories across cycles, including hidden categories. Both report exact counts and refuse oversized deletes without changing financial records. Supported edits require their own guards in that mode. Running multiple commands and post-processing results does not count as built-in comparison. Completion scripts offer static words, not live account/category completion. Development-only auth canaries are excluded from this user-facing matrix.
- Web source: November 2026 Web source review (previously archived in `docs/reference/spendly-web-action-inventory.md`, recoverable from git history).
- CLI sources: `apps/cli/src/commands/` registrations and `*-actions.ts`, especially `read-actions.ts` and `interactive-support.ts`; `apps/cli/src/input/prompts.ts`, `accessible-prompts.ts`, `apps/cli/src/cli.ts`, `options.ts`, `domain/read-schemas.ts`, and `output/`.
- Backend cross-checks: `packages/backend/convex/cli/v1/resources.ts`, `context.ts`, `expenses.ts`, `accounts.ts`, `cycles.ts`, and `packages/backend/convex/domain/cycleOperations.ts`, `expenseOperations.ts`, `accountOperations.ts`. These are source findings, not live financial-data tests.
