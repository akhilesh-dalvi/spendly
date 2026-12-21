---
name: spendly
description: Use the local Spendly CLI to track and categorize expenses, manage categories, category types, cycles, and accounts, reconcile balances, record transfers, or change preferred currency.
---

# Spendly CLI

Use `spendly` to work with the user's Spendly data from their local computer.

## Get started

Public documentation: [Spendly CLI](https://spendly.akhileshdalvi.com/docs/cli).
Install or update to the latest release with `npm install --global spendly@latest`
on Node.js 22 or newer. macOS is the currently verified platform. Production
authentication and Codex read-only skill use are verified; broader workflows
remain subject to ongoing validation. If npm cannot find the package, report the installation
failure; do not substitute an unrelated package.

```bash
spendly --version
spendly --agent --json --non-interactive auth status
spendly --agent --json --non-interactive context
```

If sign-in is required, ask the user to run `spendly auth login` on this
computer and finish in the browser before you rerun status and context.
Context gives the currency, local date, timezone, cycle, and default account
for interpreting the request.

## Find commands and flags

Start with `spendly --help`, then open help for the relevant group or operation.
Installed help reflects the available CLI version and works without login.
Before using or proposing an operation, include its specific `--help` lookup.
For recovery, name the JSON `error.code` before selecting the next step; for
example, `REVISION_CONFLICT` requires a fresh read rather than a blind retry.

| Task                                   | Help command                                                    |
| -------------------------------------- | --------------------------------------------------------------- |
| Sign in, session status, sign out      | `spendly --agent --json --non-interactive auth --help`          |
| Currency, date, cycle, default account | `spendly --agent --json --non-interactive context --help`       |
| Spending summary                       | `spendly --agent --json --non-interactive summary --help`       |
| Total filtered expenses                | `spendly expenses totals --help`                                |
| List, add, edit, delete expenses       | `spendly --agent --json --non-interactive expenses --help`      |
| Accounts, balances, history, transfers | `spendly --agent --json --non-interactive accounts --help`      |
| List, add, edit, delete cycles         | `spendly --agent --json --non-interactive cycles --help`        |
| Find/hide/restore/delete categories    | `spendly --agent --json --non-interactive categories --help`    |
| Find category types and usage          | `spendly category-types list --help`                            |
| Rename or recolor a category type      | `spendly category-types edit --help`                            |
| Delete a category type                 | `spendly category-types delete --help`                          |
| Find tags or inspect expense usage     | `spendly tags list --help`                                      |
| Delete a tag and detach it             | `spendly tags delete --help`                                    |
| Find account types                     | `spendly --agent --json --non-interactive account-types --help` |

Examples of help for a specific action:

```bash
spendly --agent --json --non-interactive expenses list --help
spendly --agent --json --non-interactive expenses add --help
spendly --agent --json --non-interactive expenses edit --help
spendly --agent --json --non-interactive expenses delete --help
spendly --agent --json --non-interactive accounts add --help
spendly --agent --json --non-interactive accounts adjust-balance --help
spendly --agent --json --non-interactive accounts transfer --help
```

## Find existing data

Look up existing categories, category types, tags, and accounts before assigning them or
considering new ones. Reuse a suitable existing match by its returned ID.
For example, an existing "Food" category may already cover a request for
"Meals". Suggest the alternative when the intended match is unclear.

```bash
spendly --agent --json --non-interactive cycles current --date "$DATE"
spendly --agent --json --non-interactive categories list --cycle-id "$CYCLE_ID"
spendly --agent --json --non-interactive category-types list
spendly --agent --json --non-interactive tags list
spendly --agent --json --non-interactive accounts list --include-archived
spendly --agent --json --non-interactive account-types list
```

Categories belong to a cycle; resolve and use the expense date's cycle. Including archived
accounts helps spot an existing account before creating another. If the user asks
for a new category, check installed `categories add --help`; otherwise use an
existing category ID. Find an existing type by its `data[].id` before creating
one. `usageCount` counts category records across all cycles, including hidden
categories, not expenses. `summary` only reports the selected cycle; if the
list is unavailable or hits a scan limit, use Web’s Category Types page instead
of inferring a global count from `summary`.

For tag IDs, use plain JSON. When the user asks how many expenses use a tag,
check `tags list --help` and add `--with-usage` to the JSON command if supported.
`data[].usageCount` counts expenses referencing the tag across all dates. On
`RESOURCE_LIMIT_EXCEEDED`, report usage as unknown, not zero. Even a verified
zero is a point-in-time observation, not deletion approval.

If the user needs a new type, check `category-types add --help`: type creation
is a separate save that persists even if the category save is canceled. Cycle
writes require a version that advertises them in `cycles --help`.

## Run an action

`--agent --json --non-interactive` declares agent use, gives structured output,
and disables prompts. List and get commands provide stable IDs. Preview with
`--dry-run`; commit only after approval, using the same inputs, a fresh
idempotency key, and the guards shown in installed help. Account-type and
category-type edits, category edits and hide/restore, and tag renames use
`data.editSnapshot` with `--if-edit-snapshot`, not a revision. See
[Accounts](https://spendly.akhileshdalvi.com/docs/cli/accounts),
[Categories](https://spendly.akhileshdalvi.com/docs/cli/categories), or
[Tags](https://spendly.akhileshdalvi.com/docs/cli/tags) for the relevant save.
For `CATEGORY_TYPE_EDIT_CONFLICT`, get a fresh preview and renewed approval
before saving.

For category visibility, check `categories hide --help` or
`categories restore --help`. Use `categories list --cycle-id` to identify the
exact category ID and `isHidden` state. Preview the command and get approval
before saving. Hiding keeps the category, expense links, and plans intact;
explicit expense assignment by category ID still works in the matching cycle.

For permanent removal, check `categories delete --help`. Use the category ID in
a dry run; add `--include-expenses` if the user wants to review the exact linked
expenses. Explain that deletion removes the plan and uncategorizes the expenses
without deleting them. Get explicit approval of that impact, then commit with
`data.confirmationToken` as `--confirmation-token` and a fresh
`--idempotency-key`. If the impact changes or the token expires, preview again
and get renewed approval. Use hide instead when the user wants to keep the plan
and categorization.

To delete a category type, find its ID with `category-types list`. Run
`category-types delete TYPE_ID --dry-run --include-categories` in agent mode.
Show the user the exact affected categories, including hidden ones across
cycles, and get explicit approval. Only the type is removed; categories, plans,
and expense assignments stay intact. Pass `data.confirmationToken` as
`--confirmation-token` with a fresh `--idempotency-key`. If the token is stale
or expired, get a fresh preview and renewed approval.

To delete a tag, find its ID with `tags list`, then run
`tags delete TAG_ID --dry-run` in agent mode. Show the tag and
`data.affectedExpenseCount`: only that tag and its links are removed, not the
expenses or their other tags. Get explicit approval, then commit with
`data.confirmationToken` as `--confirmation-token` and a fresh `--idempotency-key`.
If the confirmation is stale or expired, get a fresh preview and renewed approval.

For cycle-copy snapshot guards and replay, follow [Cycles](references/cycle-workflows.md).
For a currency change, check `settings set-currency --help` and follow
[Preferred currency](https://spendly.akhileshdalvi.com/docs/cli/settings).
For separately reviewed financial saves with `--if-preferred-currency`, use
`data.preferredCurrency` from the preview, not the transaction currency.
For account creation, also pass preview `data.currencyMode` as
`--if-account-currency-mode` and `data.accountType.balanceNature` as
`--if-balance-nature`. If a needed guard or preview value is missing, stop and
suggest an update or completing the operation in Spendly Web. On conflict,
get approval for a fresh preview.

Apply only writes the user requested. Stop on ambiguity, a stale revision, an
unexpected warning, or a result that remains uncertain. Never retry a write
automatically; use the recovery procedure below only for the same explicitly
authorized action. Never inspect or reveal credentials, OAuth URLs or tokens,
environment variables, request headers, or local credential files.

Use the reference that fits the task:

- [Command basics](references/cli-contract.md): JSON, IDs, dates, pagination,
  previews, revisions, and idempotency keys.
- [Expenses](references/expense-workflows.md): find an expense, investigate its
  recorded action origin, total filtered spending, add, edit, or delete.
- [Cycles](references/cycle-workflows.md): create/copy category plans, inspect,
  change dates, or delete a cycle and its categories.
- [Accounts](references/account-workflows.md): reconcile, inspect account and
  ledger origins, add, edit, archive, and transfer; archive, reactivate, or
  delete an account type.
- [Troubleshooting](references/troubleshooting.md): login, conflicts,
  confirmation tokens, expense save references, and uncertain writes.

Summarize what changed and the resulting balances. Returned IDs and revisions
are useful for follow-up commands.
