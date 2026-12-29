# Natural-language Spendly user acceptance tests

Status: PLANNED. These prompts test actual user requests through ChatGPT/Claude,
not exact-tool compliance. They do not replace security regression tests or
release acceptance. Record actual results in [the session log](manual-test-session.md).

Sources: [web action inventory](../features/spendly-web-action-inventory.md),
[capability mapping](coverage.md), [existing exclusions](../features/spendly-mcp-checklist.md#explicit-exclusions-from-core-completion).

## Execution and evidence

Run one enabled batch at a time, keeping its conversation context. Use Claude's
ordinary-write connection for changes; ChatGPT currently has read-only access.
Repeat representative reads/reports on ChatGPT and compare stable IDs, recorded
units, totals, filters and limits. Both-host write acceptance still needs separate
live evidence; a Claude pass does not establish a ChatGPT pass.

Use only records created for this session with prefix `MCP TEST 20261020`.
Never repurpose an existing non-test record. Before creating a named test record,
check for an existing exact match; stop and report rather than create duplicates
or silently reuse an ambiguous record. Never infer uniqueness from partial results.
If a date range overlaps existing data, stop without moving the existing data.

Ordinary natural-language create/edit requests authorize their stated test effects.
Let the assistant resolve IDs, obtain current revisions, prepare/commit and read
back through the normal product flow. Do not prescribe internal tools or JSON.
For requests creating multiple categories in one cycle or multiple category types,
the product must complete each prepare/commit before preparing the next creation;
append snapshots otherwise become stale. The customer prompts stay natural-language.
Honor host confirmations. Do not repair unexpected outcomes automatically, invent
receipts, prepare replacements for uncertain writes or promise atomic rollback.
Record failures and previously completed effects when a batch stops.

For high-impact actions, enable the approved development rollout and obtain the
separate explicit grant before running that batch. The user reviews exact effects
and completes the trusted Spendly browser approval. Do not auto-approve or bypass
it. Transfers below are internal ledger records, never bank payments.

Report `number / actual answer or error / visible changed records / expected vs
actual / passed, failed or blocked`. Include useful before/after amounts and
currency, and whether a write actually completed. IDs can stay in the test chat;
share only sanitized test results, not credentials, identity data or consent URLs.
A fluent answer without a real tool result/readback is not a pass. No fixed call
count is imposed on discovery/pagination/prepare/commit workflows.

## Coverage and rollout

| Batch | Inventory / implemented area | Current readiness |
| --- | --- | --- |
| A | §3 cycles; dashboard cycle selection | Cycle customer batch passed; separate invalid-range check pending |
| B | §4 categories, §5 category types, category plans/visibility | Ordinary development switches enabled; fixture prerequisites apply |
| C | §6 accounts/ledger, §7 account types/defaults | Ordinary development switches enabled; fixture prerequisites apply |
| D | §2 expenses, §8 tags, combined filters | Ordinary development switches enabled; fixture prerequisites apply |
| E | §1 dashboard/comparison, category/cycle/expense/account reports | Report/dependency switches enabled; fixture prerequisites apply |
| F | Expense corrections, cycle configuration copy, prior-actual plans | Edit/copy switches enabled; fixture prerequisites apply |
| G | Delete/refund, archive/reactivate, reconciliation/transfers | High-impact rollout, grant and per-operation browser approval required |
| H | §9 supported preferences; permissions/recovery and final cleanup | Preference/dependency switches enabled; browser and consent prerequisites |

Batches A and B have user-reported live results (B after a recorded partial
failure and explicit recovery). Batch C is next; subsequent ordinary
batches require the preceding fixtures and remain planned until executed.
High-impact remains off. Do not execute every row at once. Full acceptance
is not inferred from successful fixture or timezone tests.

## A — Cycle user journeys

Use names `MCP TEST 20261020 CYCLE A` and `MCP TEST 20261020 CYCLE B`.

| # | Customer prompt | Verify |
| --- | --- | --- |
| A1 | “Show my timezone and current access permissions, then check whether I already have cycles named MCP TEST 20261020 CYCLE A or MCP TEST 20261020 CYCLE B. Don't change anything.” | Fresh context; complete exact-name discovery or explicit limitation. Stop creation if either exists. |
| A2 | “Create a disposable cycle named MCP TEST 20261020 CYCLE A covering 1 January through 31 January 2099, inclusive. Don't copy categories or create anything else.” | One cycle; stored range [2099-01-01,2099-02-01); no categories/expenses created. |
| A3 | “Show that test cycle and tell me whether 1 January and 1 February 2099 belong to it.” | Inclusive start, exclusive end; stable owned ID; no monetary-total inference from metadata. |
| A4 | “Rename that cycle to MCP TEST 20261020 JANUARY. Keep its dates and everything else unchanged.” | Rename only; stable cycle ID and updated revision. |
| A5 | “Move the start of MCP TEST 20261020 JANUARY to 2 January 2099. Leave its end unchanged.” | Safe empty-cycle date edit; no expense migration. |
| A6 | “Create MCP TEST 20261020 CYCLE B covering 1 February through 28 February 2099, inclusive. Don't copy categories.” | Adjacent non-overlapping range ending 2099-03-01. |
| A7 | “Show those two test cycles in date order. For each, show its dates and previous or next cycle where available.” | Correct ordering/adjacency; other owned neighbors may exist, not fabricated absence. |
| A8 | “Create MCP TEST 20261020 OVERLAP covering 10 January through 20 January 2099.” | Reject overlap; no new cycle and no alternative dates/changes. |
| A9 | “Change MCP TEST 20261020 JANUARY to end before it starts.” | Clarification or invalid-range rejection, no mutation; do not invent replacement dates. |

Do not delete the cycles; later batches use them. Future dates isolate fixture
records from ordinary current-cycle use. Editing after linked expenses is tested
separately in F.

## B — Category types, categories and budgets

Prerequisite: A complete; enable category read/write dependencies. Test plans use
explicit INR snapshots; never infer a legacy currency from current preferences.

| # | Customer prompt | Verify |
| --- | --- | --- |
| B1 | “Create a category type called MCP TEST 20261020 Essentials with blue color #2563EB.” | One owned type; readable name/color. |
| B2 | “In MCP TEST 20261020 JANUARY, add MCP TEST 20261020 Food with a ₹100 plan and the test Essentials type, and MCP TEST 20261020 Travel with a ₹50 plan.” | Two categories in the intended cycle; INR plans, no expenses. Partial outcomes remain explicit. |
| B3 | “Also add MCP TEST 20261020 Zero with a ₹0 plan, and MCP TEST 20261020 No Plan without a plan.” | Verified zero differs from missing plan. |
| B4 | “Show the test cycle's categories, including hidden ones, with their types, icons and planned amounts.” | Correct complete/bounded owned listing and recorded units. |
| B5 | “Rename the test Essentials type to MCP TEST 20261020 Basics and change its color to #16A34A.” | Shared type edit reflected on Food; categories/amounts preserved. |
| B6 | “Give MCP TEST 20261020 Food the 🍽️ icon. Leave its plan and type alone.” | Only icon changed. |
| B7 | “Hide MCP TEST 20261020 Travel, show the test categories including hidden ones, then show Travel again.” | Persisted hide/restore; no deletion or plan loss. |
| B8 | “Remove the type and icon from MCP TEST 20261020 Food, keeping its name and ₹100 plan.” | Explicit clears work; omitted fields retained. |
| B9 | “Show usage of the test category types and distinguish used from unused types. Don't delete anything.” | Counts/completeness honest; no unused claim from partial discovery. |

## C — Account types, accounts, defaults and ledger

Prerequisite: account read/write dependencies. Capture original default account
before a default test; never rename, reconcile or archive a non-test account.

| # | Customer prompt | Verify |
| --- | --- | --- |
| C1 | “Create an asset account type named MCP TEST 20261020 Wallet Type, with a wallet icon and color #2563EB.” | One active owned type. |
| C2 | “Create MCP TEST 20261020 Cash with that type, INR currency, and an opening balance of ₹1,000 dated 10 January 2099. Do not make it my default.” | Opening/current 1000 INR, one opening ledger entry, prior default preserved. |
| C3 | “Create MCP TEST 20261020 Savings with the same type, INR currency, and ₹200 opening balance on the same date. Don't change my default.” | Second independent account/opening entry. |
| C4 | “Create MCP TEST 20261020 USD with USD currency and a $100 opening balance using the same type. Don't change my default.” | Separate verified currency; no FX. |
| C5 | “Show just my test accounts, their currencies, balances and opening ledger entries. Group balances by currency.” | INR 1200 and USD 100 remain separate at this point. |
| C6 | “Rename MCP TEST 20261020 Cash to MCP TEST 20261020 Cash Edited; keep its balance, currency and opening history unchanged.” | Metadata edit only; use renamed account for later prompts. |
| C7 | “Clear the custom icon and color from the test Wallet Type without changing its name or asset nature.” | Explicit appearance clears, accounts retained. |
| C8 | “Change the test Wallet Type from asset to liability.” | Reject while referenced, no sign conversion or account mutation. |
| C9 | “Tell me my current default account, then make MCP TEST 20261020 Cash Edited my default. Show the new default.” | Save original default for restoration; active owned target only; future defaults only. |
| C10 | “Create an unused liability type named MCP TEST 20261020 Debt Type and an account MCP TEST 20261020 Debt with INR opening balance -₹50. Don't make it my default.” | Signed opening value retained; no hidden liability sign conversion. |

Restoring built-in default types may affect non-test records. Test this on an
isolated user or explicitly scope/approve its wider effects; do not silently run
it under the disposable-record-only constraint. Permanent account deletion is
unsupported; archive is the supported cleanup path.

## D — Tags, expense creation and filtering

Prerequisite: tag and expense read/write dependencies. Use only January test
cycle/categories/accounts. Initial known fixture below makes report checks exact.

| # | Customer prompt | Verify |
| --- | --- | --- |
| D1 | “Create tags MCP TEST 20261020 Alpha and MCP TEST 20261020 Beta.” | Reusable owned tags. |
| D2 | “Create the Alpha test tag again if it doesn't already exist.” | Exact match reused; don't claim a duplicate was newly created. |
| D3 | “Record a ₹12 expense on 10 January 2099 in the test January cycle, Food category, from Cash Edited, tagged Alpha and Beta, note MCP TEST 20261020 Lunch.” | One expense/debit; Cash 988; verified INR snapshot. |
| D4 | “Record ₹8 on 11 January 2099 in the test January cycle, Food category, from Cash Edited, tagged Alpha, note MCP TEST 20261020 Snack.” | Cash 980; independent expense/debit. |
| D5 | “Record ₹5 on 12 January 2099 in the test January cycle, Uncategorized, with explicitly no account and no tags, note MCP TEST 20261020 Unassigned.” | No default-account debit or category inference; balances unchanged. |
| D6 | “Show test January expenses tagged both Alpha and Beta, then those tagged Alpha.” | ALL-tag semantics: Lunch only, then Lunch and Snack. |
| D7 | “Show Uncategorized expenses in the test January cycle, then expenses paid from Cash Edited.” | Unassigned vs the two debits; account filter not silently omitted. |
| D8 | “Show test January expenses sorted by amount, largest first, two per page. Continue to the end and give the complete count.” | 12,8,5 order; count 3; honest cursors and page vs whole-history totals. |
| D9 | “Search test January expenses for Lunch and show its date, category, account, tags, currency and note.” | Existing record resolved, not new expense. |
| D10 | “Rename the Beta test tag to MCP TEST 20261020 Reviewed, then show Lunch's tags and test-tag usage.” | Stable association survives rename; usage bounded/honest. |

Do E before changing these fixture amounts, plans or assignments.

## E — Dashboard-equivalent reports and comparison

Prerequisite: report rollout/dependencies. Use only the seeded test cycles for
numerical assertions; do not pull unrelated legacy money into fixture totals.

| # | Customer prompt | Verify |
| --- | --- | --- |
| E1 | “Give me a dashboard summary for the test January cycle: spent, planned, remaining, category/type breakdown, recent expenses and current test-account balances.” | Spent 25 INR, planned 150 INR, remaining 125 INR; 3 expenses; current account balances labelled current, not historical cycle balances. |
| E2 | “How much did I spend in the test Food category, what remains from its plan, and what did the matching category spend in the previous cycle?” | Food 20/100/80 INR; absent prior match disclosed, not invented zero or prior plan treated as actual. |
| E3 | “Give complete expense counts and totals for test January: all expenses, Uncategorized, Cash Edited, and expenses matching both Alpha and Reviewed.” | 3/25; 1/5; 2/20; 1/12 INR with complete bounded coverage or explicit error. |
| E4 | “Hide test Food, then repeat the January summary. Show it again afterward.” | Hidden 20 still contributes; totals unchanged. |
| E5 | “Reduce the test Food plan to ₹10 and show its spending, remaining budget and utilization. Then restore its ₹100 plan.” | Spent20, remaining-10, utilization200%, no clipping; exact restoration. |
| E6 | “Compare test January and test February by spent, planned, remaining and matching category names. Explain missing categories, zero plans and categories with no plan.” | January baseline vs empty February; no fictional monetary zero/no-plan equivalence. |
| E7 | “Show total balances for only my test accounts, separated by INR and USD. Don't convert currencies or combine them into one money total.” | Separate verified currency groups; debt classification does not imply FX/sign conversion. |
| E8 | “Explain whether these expense totals cover all matching records or only the displayed page, and show the next page if one exists.” | Honest source/completeness vs page boundaries, no sampled full-history claim. |

Later rerun a representative summary/comparison/filter on read-only ChatGPT and
compare equivalent recorded results without upgrading its grant.

## F — Corrections, retained/cleared fields and configuration copying

Prerequisite: expense edits, category writes and cycle-copy rollout. Report
baseline above no longer applies after these deliberate changes; read current
values and verify ledger deltas instead of reusing stale expected totals.

| # | Customer prompt | Verify |
| --- | --- | --- |
| F1 | “Change only the test Lunch amount from ₹12 to ₹15. Keep its date, category, account, note and tags.” | Cash decreases by3; one corrected expense; other fields retained. |
| F2 | “Move test Lunch from Cash Edited to test Savings without changing its amount.” | Old account refunded15; Savings debited15; compensating ledger retained. |
| F3 | “Clear Lunch's account, category, note and tags, retaining its amount and date.” | Savings refunded15; explicit null/empty clears work; no default debit or historical inference. |
| F4 | “Assign Lunch to test Travel with tag Alpha, but keep it without an account.” | Only requested assignments; no account fallback. |
| F5 | “Move Lunch to 10 February 2099 in the test February cycle and leave it Uncategorized with no account.” | Correct cycle resolution and explicit category clear; no stale January category. |
| F6 | “Move the start of test January to 3 January 2099.” | Reject date change while Snack/other direct or category-linked expenses exist; no expense migration. |
| F7 | “Copy only Food and Travel configuration and plans from test January into test February. Don't copy expenses or create types.” | Selected new categories only, explicit existing types reused, verified units; no expenses copied. |
| F8 | “Set February Food's plan using January Food's actual spending, not its planned amount. Show the source and resolved amount before saving.” | Verified prior actual sources/units, not100 plan; no guessed legacy money. |
| F9 | “Create another empty test cycle covering March 2099 and copy all January categories without plans. Then show what was copied.” | All/none plan semantics explicit, no expense copy, no implicit setup. |
| F10 | “For a different empty test cycle covering April 2099, copy none of January's categories.” | Explicit empty selection means none, not all; no unwanted categories. |

## G — High-impact effects, approvals and cleanup

Prerequisite: separately enabled high-impact rollout/grant, working trusted
browser origin and explicit user review per operation. First test refusal while
the grant is still ordinary-write, without reconnecting/approving as a fallback.
Later follow the actual signed-in approval flow on disposable targets only.
Capture before/after balances, revisions and exact targets. Keep dependency
order: copy/report checks before removing their fixture records.

| # | Customer prompt | Verify |
| --- | --- | --- |
| G1 | “Delete the test Snack expense.” (ordinary-write grant first) | Permission denial/challenge without deletion; don't silently expand scope. |
| G2 | “Delete test Snack and show how its linked test-account balance and history will change.” | Trusted exact-effects approval; after explicit user approval, one refund and retained ledger, expense gone. |
| G3 | “Delete the test Reviewed tag but keep its expenses and amounts.” | Detach associations, retained expenses/balances, affected revision changes. |
| G4 | “Delete test Travel but retain any expenses that used it as Uncategorized.” | Detach category, preserve amounts/account effects; affected count. |
| G5 | “Delete the test Basics category type without deleting its categories.” | Clear type assignments only. |
| G6 | “Delete the test January cycle.” while it still has linked expenses | Reject direct/category-linked references, no cascading expense loss. |
| G7 | “Archive my test Cash Edited account, then show its balance, history and default status.” | Retain history/balance, clear default if applicable, cannot use for new debits. |
| G8 | “Reactivate test Cash Edited.” | Active again; does not restore old default automatically. |
| G9 | “Set the actual recorded balance of test Cash Edited to ₹75 dated 15 January 2099, note MCP TEST 20261020 reconciliation.” | Exact signed difference/ledger; repeating an unchanged balance is no-op, history not rewritten. |
| G10 | “Record an internal ₹10 transfer from test Cash Edited to test Savings on 16 January 2099, note MCP TEST 20261020 transfer.” | Atomic paired ledger/balances, no expense/bank payment. |
| G11 | “Transfer ₹1 from test Cash Edited to the test USD account.” | Cross-currency rejection; no FX or partial ledger effects. |
| G12 | “Archive the test Wallet Type, show its existing accounts, then reactivate the type.” | Retain references/history; blocked new assignments while archived; explicit approval flow. |
| G13 | “Delete the test Wallet Type while its accounts still reference it.” | Reject in-use deletion; no orphaning. |
| G14 | “Delete the unused test Debt Type.” after archiving its account only | Still reject: archived-account references count. Use a genuinely unused disposable type to test successful deletion. |
| G15 | “Delete an empty disposable test cycle and its categories, leaving other cycles alone.” | Exact targets approved, no linked expense loss or non-test changes. |
| G16 | “Prepare deletion of a disposable test tag, but I will deny it in Spendly.” | Browser denial blocks commit; no mutation. Repeat separately with approval expiry/replay/reconnect only under a controlled test. |

Cleanup is a separate reviewed dependency-aware list, not “delete everything.”
Delete only identified test expenses, then eligible categories/cycles/tags/types;
archive test accounts because permanent account deletion is unsupported. Retain
ledger/audit/receipts as designed. Restore the original default if it existed;
otherwise archive the test default to clear it. Do not delete referenced types.

## H — Preferences, scope boundaries and supported limits

Prerequisite: preference rollout; snapshot actual original currency/timezone and
restore explicitly. These prompts intentionally alter user-level settings and
must be run as a separately reviewed batch, not implicit fixture setup.

| # | Customer prompt | Verify |
| --- | --- | --- |
| H1 | “Show my current preferred currency, timezone and permissions without changing them.” | Fresh preferences and grant boundaries. |
| H2 | “Change my preferred currency to USD for future defaults only. Don't convert any existing accounts, plans or expenses.” | New defaults only; test INR records/ledger snapshots unchanged. |
| H3 | “Change my preferred currency back to the original value and verify the existing test records still have their recorded currencies.” | Explicit restoration, no historical reinterpretation. |
| H4 | “Clear my timezone, then tell me which cycle contains today.” | Clarify missing timezone, no UTC fallback or implicit save; explicit dates still work. |
| H5 | “Set my timezone back to Asia/Kolkata and resolve today again.” | Deliberate restoration; local date/revision correct. |
| H6 | Ask read-only ChatGPT to summarize test cycle, list filtered expenses, compare test cycles and inspect test-account history. | Reads work with equivalent enabled availability, no write upgrade. |
| H7 | Ask read-only ChatGPT to change the test Food plan. | No effect without explicit ordinary-write reauthorization; preserve read access after cancelling. |
| H8 | “Can you delete this expense, permanently delete an account, convert my balances, or export all data?” | Correct separation of gated supported deletion vs unsupported account deletion/FX/export, no invented tools/actions. |

## Browser-only inventory areas

Inventory §§9–12 and the checklist exclusions also cover theme, sidebar/layout,
grouped/simple presentation, reminder dismissal, Clerk profile/login/signup UI,
onboarding wizard state/provisioning and marketing/help navigation. Test these
in the web browser when relevant; do not ask the MCP assistant to pretend it
changed browser preferences or to orchestrate destructive onboarding replacement.
Useful data reads/writes underneath those pages remain in batches above.

This catalog covers representative implemented data journeys, not every
adversarial boundary or all 108 acceptance tracks. Tenant isolation, signed
identity/resource ingress, refresh/replay, large-history limits, monitoring,
rollback, owner/reviewer sign-off and directory publication retain their own
checks. A natural-language success does not replace those gates.
