# Spendly CLI releases

## Release invariants

- Release only reviewed `master` commits with successful CLI release readiness and
  CLI macOS readiness runs.
- Keep the package version, shrinkwrap, `v<VERSION>` tag, GitHub Release and
  `spendly-<VERSION>.tgz` consistent. Continue using `0.x` versions until a
  separate stability decision approves `1.0.0`.
- Build once, record the source commit and SHA-256, and publish those exact bytes.
  Never move release tags, overwrite published versions or rebuild for promotion.
- Keep published `cli/v1` clients compatible. Deploy additive backend changes
  before Web/docs and publish the CLI last. Use a new facade version for breaking
  contracts rather than removing a supported endpoint.
- Never record tokens, authorization URLs, credentials or financial data in
  release evidence. Use synthetic records only for explicitly approved smoke tests.

## Prepare and freeze

1. Update `apps/cli/package.json` and regenerate the production-only shrinkwrap
   with `pnpm --dir apps/cli shrinkwrap:generate`. Follow
   [contributor verification](../CONTRIBUTING.md#verification), including
   `pnpm --dir apps/cli release:check` and package verification.
2. Verify affected authentication, ownership, ledger, interactive and JSON-output
   behavior. Keep public docs, npm README, installed help and the Spendly skill
   consistent with the published contract. Do not infer native Linux credential
   support from hosted CI; verify it before advertising that support.
3. Deploy compatible backend/Web changes only with explicit approval. Complete
   required migrations using reviewed maintenance functions and their returned
   cursors; record aggregate results, not row contents. Verify production OAuth
   configuration and the expired-capability cleanup cron when affected.
4. Merge the reviewed source and wait for its successful `master` runs of
   [CLI release readiness](../.github/workflows/cli-ci.yml) and
   [CLI macOS readiness](../.github/workflows/cli-macos.yml). If GitHub has no Mac
   available, the macOS job is retried up to three times; after that, re-run the
   failed job on the same run. A manually dispatched run does not count.
   Dispatch [CLI release candidate](../.github/workflows/cli-release-candidate.yml)
   from `master`, supplying the exact package version.
5. Retain the tarball, `SHA256SUMS` and `SOURCE_COMMIT` together. Verify the
   automatically created `v<VERSION>` tag identifies that source. Create a GitHub
   Release with release notes using the existing tag (`--verify-tag`) and attach
   all three files from the verified candidate as release assets. Do not rebuild
   or substitute files from another source.
6. If `master`, package metadata, source, tag or hash changes or disagrees, stop
   and prepare a new candidate/version. Do not repair a frozen artifact in place.

## GitHub release notes

Use this template for every Spendly CLI GitHub Release. Keep the first screen
focused on what users can do and whether the package is ready to install.
Operational evidence belongs in workflow summaries and the candidate artifacts,
not in the release notes.

```markdown
# Spendly CLI v<VERSION>

### New

- New user-facing capability.

### Improved

- User-facing improvement or refinement.

### Fixed

- User-visible bug fix.

### Security

- Security change or dependency remediation.

### Breaking changes

- Explain the old behavior, the new behavior and every required action.

### Migration

- Provide copyable commands or configuration changes.

### Install

```bash
npm install --global spendly
```

For the staged release: `npm install --global spendly@next`.

Docs: https://spendly.akhileshdalvi.com/docs/cli
```

Rules:

- Lead with feature and fix summaries; do not lead with workflow, candidate or
  publication incidents.
- Use complete sentences and bold feature names only when they aid scanning.
- Omit sections that do not apply to the release.
- Use only applicable headings: `New`, `Improved`, `Fixed`, `Security`,
  `Breaking changes`, `Migration`, `Install`.
- Prefer `Migration` over `Breaking changes` when users need commands or
  configuration changes.
- Include only changes that affect users, operators or contributors. Omit test
  counts unless they answer a user-visible reliability concern.
- Record source commit, tag, tarball, SHA-256 and workflow evidence in
  `SHA256SUMS`, `SOURCE_COMMIT` and the workflow summaries.
- Attach `spendly-<VERSION>.tgz`, `SHA256SUMS` and `SOURCE_COMMIT` from the exact
  verified candidate to every GitHub Release, including prereleases.
- On updates, preserve factual historical status. Edit prose and formatting only;
  never move tags or rebuild published packages.

## Remove stored account currency

Do not deploy the strict account schema until the cleanup has completed in the
same Convex deployment. Rehearse with synthetic data before any live rollout.

1. Deploy a bridge build of the reviewed change with only
   `currency: v.optional(v.string())` restored in the `accounts` table schema.
   Keep schema validation on. The new backend reads the user's preference and
   no longer accepts or writes an account currency.
2. On that deployment, run the internal mutation
   `cli/v1/maintenance:removeAccountCurrencies` with `{}`. Pass each returned
   `continueCursor` as `cursor` to the next call until `isDone` is true. Record
   aggregate `updated` counts only. The migration removes just the field; it
   does not update balances, amounts, ledger entries or the preference.
3. Repeat the scan from `{}` and verify every page reports `updated: 0`. If it
   does not, stop rollout and check for stale code still writing account currency.
4. Deploy the reviewed strict schema without the legacy field, then roll out
   Web and CLI. Do not roll back to a backend that writes account currency.
   Clients using removed per-account currency options must be updated.

## Publish and promote

The protected GitHub environment is `cli-release`. Restrict it to approved
release refs and use reviewer approval where available. npm trusted publishing
must identify `akhilesh-dalvi/spendly`, workflow `cli-publish.yml`, environment
`cli-release`, with stage-publish permission only. Keep npm publishing access
set to require 2FA and disallow tokens; routine releases need no `NPM_TOKEN`.

1. Dispatch [CLI publish](../.github/workflows/cli-publish.yml) from `master`:

   | Input | Value |
   | --- | --- |
   | `candidate_run` | Successful candidate workflow run ID |
   | `source_commit` | Full reviewed SHA from `SOURCE_COMMIT` |
   | `version` | Exact package version |
   | `tarball` | Recorded `spendly-<VERSION>.tgz` filename |
   | `sha256` | Lowercase hash from `SHA256SUMS` |
   | `bootstrap` | `false`; first-publication bootstrap is historical only |

2. Approve only after reviewing the source and artifact identity. The workflow
   downloads and verifies the candidate without rebuilding, then uses npm OIDC
   to stage the unchanged tarball with the `next` tag.
3. Inspect the staged package and scan results on npm, then approve or reject
   with maintainer 2FA. Verify provenance, signatures, package contents and clean
   installation of the exact version.
4. Perform approved affected smoke tests with a dedicated synthetic account.
   Preview destructive/balance-affecting operations, use fresh idempotency keys,
   and reconcile balances and ledger effects in Web. Delete synthetic expenses
   through confirmation; archive synthetic accounts after reconciliation.
5. After explicit acceptance, promote the exact version using an interactive
   maintainer session with 2FA: `npm dist-tag add spendly@<VERSION> latest`.
   Verify `npm dist-tag ls spendly` and a clean default global installation.
   Promotion does not rebuild or republish the package.

## Recovery

Stop rollout on authentication, ownership, data-integrity, provenance or
credential-leakage findings. Restore `next` to a known-good version and review
`latest` if the faulty version was promoted. Deprecate a harmful version with
upgrade guidance; do not unpublish or overwrite it.

Roll Web back first if needed. Backend rollback must remain compatible with
published clients and additive schema; never delete migrated data as a rollback.
For publishing incidents, disable the trusted publisher, revoke affected tokens,
rotate credentials and retain workflow logs/artifact hashes. For OAuth incidents,
revoke affected grants and coordinate the public-client configuration across
Clerk, Convex and a new CLI version.

Correct unsafe docs/skill instructions immediately and repeat affected checks
before restoring release channels.
