# Accounts and Transfers

The variables below represent values from the request or CLI output. See
[command basics](cli-contract.md) for JSON, revisions, and saving a preview.

## Find accounts and history

```bash
spendly --agent --json --non-interactive accounts list --include-archived
spendly --agent --json --non-interactive accounts get "$ACCOUNT_ID"
spendly --agent --json --non-interactive accounts transactions "$ACCOUNT_ID" --limit 25
spendly --agent --json --non-interactive account-types list
```

`accounts get` returns balance, currency, type, default status, archived status,
and revision. Existing accounts and types may already fit the request.

In `accounts transactions`, a transfer row's `otherAccount` gives the `id` and
current `name` of the account on the other side. If a transfer row has no
`otherAccount`, the installed version or backend did not report it; do not guess.

For reconciliation, check `accounts get --help` or `accounts transactions --help`
for `--with-source`. If the installed command does not list the flag, say that
version cannot report the source rather than guessing.

```bash
spendly --json --non-interactive accounts get "$ACCOUNT_ID" --with-source
spendly --json --non-interactive accounts transactions "$ACCOUNT_ID" --limit 25 --with-source
```

The account's `data.actionSource` describes its last recorded modification
(`last_modified`), or only its creation (`creation_fallback`). Each ledger
row's `actionSource` describes that entry (`recorded`), independently of the
account. Origins are `web`, `cli`, or `cli_agent` (agent-marked, not verified
actor identity). A `null` source was not recorded; do not infer Web or agent.
This is not an audit trail. Repeat `--with-source` when passing
`meta.nextCursor` to `--cursor`. The default output and `accounts list` do not
include origin.

## Add or edit an account

```bash
spendly --agent --json --non-interactive accounts add \
  --name "$ACCOUNT_NAME" \
  --account-type-id "$ACCOUNT_TYPE_ID" \
  --starting-balance "$STARTING_BALANCE" \
  --date "$DATE" \
  --dry-run
```

Saving creates an opening ledger entry. For account creation, balance
adjustment, and transfer, remove `--dry-run`, keep the original inputs, and add
`--idempotency-key "$KEY"` and `--if-preferred-currency` from the approved
preview's `data.preferredCurrency`. For creation, also pass
`data.accountType.balanceNature` as
`--if-balance-nature`.

`accounts edit "$ACCOUNT_ID"` changes the name with `--name` or type with
`--account-type-id`. It accepts `--if-revision "$REVISION"`, `--dry-run`, and
`--idempotency-key "$KEY"`. Balance changes use `adjust-balance` instead.

## Default and archive status

`accounts set-default`, `accounts archive`, and `accounts reactivate` each take
an account ID, `--if-revision`, and `--idempotency-key`; `--dry-run` previews them.

Archiving preserves history and clears the default if applicable. Reactivation
allows new activity again; `set-default` selects an active account as default.
Permanent account deletion and direct ledger editing are unavailable in the CLI.

## Archive or reactivate an account type

Check the installed `account-types archive --help` or
`account-types reactivate --help` for the intended command. If it is
unavailable, direct the user to Spendly Web → Data → Account Types.

1. Find the type's ID with `account-types list --include-archived`.
2. Run the intended command with the type ID and `--dry-run`:

   ```bash
   spendly --agent --json --non-interactive account-types archive "$ACCOUNT_TYPE_ID" --dry-run
   ```

   Use `reactivate` instead to make an archived type assignable again. Explain
   that this changes assignment eligibility, not the existing accounts,
   default account, balances, or ledger.
3. After approval, rerun the same verb and ID without `--dry-run`. Pass
   `data.lifecycleSnapshot` to `--if-lifecycle-snapshot` and use
   `--idempotency-key "$KEY"`. On conflict, get a fresh preview and approval.
   If the outcome is unknown, check `account-types list --include-archived`;
   replay within 30 days only with the same verb, ID, snapshot, key, and
   `--agent`. The replay returns the original result, not today's state.

## Delete an unused account type

Check installed `account-types delete --help`; if unavailable, direct the user
to Spendly Web → Data → Account Types.

1. Find the type ID with `account-types list --include-archived`. Preview:

   ```bash
   spendly --agent --json --non-interactive account-types delete "$ACCOUNT_TYPE_ID" --dry-run
   ```

2. If `data.canDelete` is false, stop. An active or archived account uses
   the type, and no token is issued. Offer to archive an active type as a
   separate action; wait for approval before doing so.
3. If eligible, tell the user only the type will be permanently deleted, not
   any account or ledger entry. After approval, rerun the same command without
   `--dry-run`, passing `data.confirmationToken` as `--confirmation-token` and a
   fresh `--idempotency-key`. The token expires after five minutes.
4. If commit returns `ACCOUNT_TYPE_IN_USE`, stop: an account now uses the type.
   For a stale or expired token, get a fresh preview and renewed approval.
   If the commit outcome is unknown, check `account-types list --include-archived`.
   Replay within 30 days only with the original ID, token, key, and `--agent`.

## Set a balance

```bash
spendly --agent --json --non-interactive accounts adjust-balance "$ACCOUNT_ID" \
  --balance "$DESIRED_BALANCE" \
  --date "$DATE" \
  --if-revision "$REVISION" \
  --dry-run
```

`--balance` is the desired final balance. The CLI calculates the adjustment;
for example, setting 100 to 125 records +25. A zero adjustment is a no-op.
Negative balances are supported and appear in preview warnings. Keep the
revision and preferred-currency guards when saving.

## Transfer funds

Get both accounts for their IDs and current revisions. Transfers work between
two different active accounts in the user's preferred currency:

```bash
spendly --agent --json --non-interactive accounts transfer \
  --from-account-id "$SOURCE_ACCOUNT_ID" \
  --to-account-id "$DESTINATION_ACCOUNT_ID" \
  --amount "$AMOUNT" \
  --date "$DATE" \
  --if-from-revision "$SOURCE_REVISION" \
  --if-to-revision "$DESTINATION_REVISION" \
  --dry-run
```

The preview shows both resulting balances. Keep both revisions and the
preferred-currency guard when saving. Transfers affect account balances without
changing expense-cycle spending. Completed transfers have no edit or delete
command. Surface a `NEGATIVE_SOURCE_BALANCE` preview warning and do not decide
for the user whether to proceed. A separate reverse transfer is a new write and
requires the user's explicit authorization.
