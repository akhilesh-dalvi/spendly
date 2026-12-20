# Expenses

The variables below represent values from the request or CLI output. See
[command basics](cli-contract.md) for JSON, revisions, and saving a preview.

## Find expenses

```bash
spendly --agent --json --non-interactive expenses list --limit 25
spendly --agent --json --non-interactive expenses get "$EXPENSE_ID"
```

For a partial clue such as a description fragment, check installed help for
`--search`, then use it with any structured filters the user requested:

```bash
spendly expenses list --help
spendly --agent --json --non-interactive expenses list --search "$SEARCH_TEXT"
```

Follow [pagination](cli-contract.md#ids-dates-and-pages) across empty pages
before reporting no match. Use the returned ID with `expenses get`; ask the
user to disambiguate if multiple records fit.

## Investigate recorded action origin

Resolve the expense ID first. Check `spendly expenses get --help` for
`--with-source`; if the installed CLI lacks it, say it cannot report the origin.

```bash
spendly --agent --json --non-interactive expenses get "$EXPENSE_ID" --with-source
```

Read `data.actionSource`. Report `web` as Web, `cli` as Spendly CLI, and
`cli_agent` as agent-marked Spendly CLI. If `basis` is `creation_fallback`, say
that only the creation origin is known, not the edit origin. If the value is
`null`, say no origin was recorded. Report the recorded channel, not who acted
or which fields changed. `accountSource` and `categorySource` explain
assignment choices, not action origin.

## Total filtered spending

Check installed help before using `totals`; older releases may not have it.
For “how much did I spend?”, use the full filtered total rather than summing a
page from `expenses list`. `totals` only accepts structured filters. Do not drop
`--search` and present the broader total as a subtotal of the search matches.

```bash
spendly expenses totals --help
spendly --agent --json --non-interactive expenses totals \
  --from "$FROM" --to "$TO" --tag-id "$TAG_ID"
```

Use stable IDs and omit filters the user did not request. Repeat `--tag-id` to
require every selected tag. Report `data.amount` with `data.currency` and
`data.matchedCount`. A zero count with null currency means no matches. If the
scan limit is reached, ask whether the user wants a narrower date range; report
no total for the original range. If the command reports different currencies,
explain the conflict rather than combining amounts.

## Add an expense

```bash
spendly --agent --json --non-interactive expenses add \
  --amount "$AMOUNT" \
  --date "$DATE" \
  --spent-on "$DESCRIPTION" \
  --category-id "$CATEGORY_ID" \
  --account-id "$ACCOUNT_ID" \
  --dry-run
```

Amount is required. Category and account IDs come from existing-data lookups.
Resolve a supplied date's cycle before listing categories:

```bash
spendly --agent --json --non-interactive cycles current --date "$DATE"
spendly --agent --json --non-interactive categories list --cycle-id "$CYCLE_ID"
```

Optional flags can be omitted: date defaults to today, category uses matching
description history or stays uncategorized, and account uses the active default
or stays unassigned. Tags stay empty unless supplied. `--no-account` explicitly
leaves an expense unassigned. The preview reports `categorySource` and
`accountSource` so the resolved defaults are visible.

To commit an approved preview, keep the original inputs and add
`--idempotency-key "$KEY"` and `--if-preferred-currency` from the preview's
`data.preferredCurrency`. Remove `--dry-run`.

## Edit an expense

Get the expense to obtain its current revision, then preview the changed fields:

```bash
spendly --agent --json --non-interactive expenses edit --help
spendly --agent --json --non-interactive expenses edit "$EXPENSE_ID" \
  --amount "$NEW_AMOUNT" \
  --if-revision "$REVISION" \
  --dry-run
```

Omitted fields stay unchanged. `--clear-category`, `--clear-account`,
`--clear-spent-on`, and `--clear-tags` remove existing values. Clearing an
account reverses its old balance effect. Moving an expense between accounts
reverses the old account effect before applying the new one.
Keep the revision and preferred-currency guards when saving.

## Delete an expense

Deletion is permanent. Its preview returns a confirmation token, revision,
and preferred currency:

```bash
spendly --agent --json --non-interactive expenses delete "$EXPENSE_ID" --dry-run
```

Use those values to apply the deletion:

```bash
spendly --agent --json --non-interactive expenses delete "$EXPENSE_ID" \
  --confirmation-token "$CONFIRMATION_TOKEN" \
  --if-revision "$REVISION" \
  --if-preferred-currency "$PREFERRED_CURRENCY" \
  --idempotency-key "$KEY"
```

The token is single-use, bound to the expense and revision, and valid for five
minutes. Deleting an account-backed expense restores its amount to the account.
