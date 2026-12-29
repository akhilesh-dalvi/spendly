# Web and CLI end-to-end tests

Authenticated browser and process tests against a dedicated dev deployment —
never production.

## Start here

**Pick a path first (do not mix):**

- **No credentials (safe, offline):** `pnpm test:e2e:tooling`.
- **Live (dedicated test env only):** complete
  [Dedicated environment setup](#dedicated-environment-setup) first. Live
  `smoke`/`full` deploy this checkout to that dev backend and write synthetic
  state.

Offline (no credentials):

```bash
pnpm test:e2e:tooling
```

Live, direct launcher (`.env.local`; validate = config only, no subprocess/connection/deploy/server):

```bash
pnpm --dir packages/e2e browsers:install
node --env-file=packages/e2e/.env.local packages/e2e/run.mjs validate
```

Then run one (full includes smoke):

```bash
node --env-file=packages/e2e/.env.local packages/e2e/run.mjs smoke
```

```bash
node --env-file=packages/e2e/.env.local packages/e2e/run.mjs full
```

Live, Infisical (`e2e` env):

```bash
pnpm --dir packages/e2e browsers:install
pnpm test:e2e:validate
```

Then run one (full includes smoke):

```bash
pnpm test:e2e:smoke
```

```bash
pnpm test:e2e:full
```

Recovery only (not routine): after a failed run, see
[Fixture lifecycle and evidence](#fixture-lifecycle-and-evidence), then
`node --env-file=packages/e2e/.env.local packages/e2e/run.mjs cleanup` or
`pnpm test:e2e:cleanup` (removes journals older than two hours).

The private `packages/e2e` workspace owns authenticated browser and process E2E
tooling, separate from the secret-free production browser smoke in CLI release CI:

- **Web:** Playwright Test with Clerk testing helpers.
- **CLI:** Vitest launches the built development CLI using Node `child_process`.
- **Cross-surface:** Playwright drives Web while a subprocess helper executes CLI
  commands; no runner is nested inside another runner.

Ordinary application/unit test commands do not collect live E2E specs. Run the
secret-free runner checks with `pnpm test:e2e:tooling`. Package installation,
help/version, JSON and exit-code smoke checks remain in the existing
`pnpm --dir apps/cli pack:verify` gate. Live tests must **never** target the packed
production CLI or a production database.

## Dedicated environment setup

1. Create a dedicated **Convex dev deployment** and **Clerk development instance**.
   Enable email/password authentication without mandatory MFA for synthetic users,
   and register a public CLI OAuth client
   with the loopback redirect behavior required by Spendly's existing PKCE flow.
2. Configure `CLERK_JWT_ISSUER_DOMAIN` and `CLERK_CLI_OAUTH_CLIENT_ID` in that
   dedicated test deployment; configure Clerk's `convex` JWT template for Web.
   The guarded live launcher deploys this checkout's backend before running
   journeys, so old remotely deployed functions cannot silently stand in for
   the code under test. Do not run an ordinary unqualified `convex deploy`.
3. In that test deployment only, set the backend environment variable
   `SPENDLY_E2E_ENABLED=true`. The internal `e2eFixtures:removeUser` mutation needs
   this flag and matching deployment URL before it can remove an exact synthetic
   fixture user's records. There is no public reset endpoint or user-auth bypass.
   Fixture reset refuses analytics consent/measurement records or erasure markers;
   analytics fixtures must complete the privacy erasure workflow instead.
   **Leave this flag unset in every production deployment.**
4. If using the direct launcher, copy `packages/e2e/.env.example` to
   `packages/e2e/.env.local` and populate the E2E-specific values. If using root
   `pnpm test:e2e:*`, configure the same values in Infisical `e2e` instead. The
   Convex key must be a development deploy key matching the URL
   (`dev:<deployment>|...`); production/project keys are rejected. The Clerk
   keys must be test keys and the publishable key must match the issuer. Never
   use normal development or production credentials.
5. Leave localhost port 3001 unused. Each live runner starts its own Web server
   with the test settings and refuses to reuse an existing server.

E2E tooling requires a POSIX host (Linux/macOS), Python 3.9+ for the real
controlling-terminal bridge, and Node 24 (the CI version) or Node 22.18+ with
native TypeScript stripping. CI installs Python 3.12 explicitly. The bridge
executes argument arrays without a shell and reaps owned terminal processes;
no additional npm/native PTY dependency is needed. Windows PTY/ACL and real OS
keychain coverage are not implemented; the live CLI uses isolated development
file credentials, never a developer keychain. The launchers do not automatically
read `.env.local`. Load the E2E file explicitly, without sourcing shell syntax
containing deploy-key pipes. Use the command list in [Start here](#start-here).

Smoke selects representative auth/onboarding, expense lifecycle, account/transfer,
ownership, totals and cross-surface journeys. Web tests use Playwright's `@smoke`
tag; CLI test titles end with `@smoke`. The executable specs define membership.
Smoke runs on Chromium. Full runs every Web and CLI journey in the suite,
including smoke. Both tiers use genuine authentication and persisted financial
state.

Both tiers validate configuration first, run offline tooling tests and typechecks,
deploy the current backend, build the development CLI once, then run Web and CLI
as sibling runners. A Web failure still runs CLI and the final result fails if
either fails. Configuration, offline-check, deployment or build failures stop
live execution. Suite commands use fixed selections, and summaries identify
the selected tier.

Individual `web` and `cli` launcher actions also validate, deploy the checkout
and build the development CLI before their selected surface. They accept runner
arguments for focused local diagnosis. Use `pnpm --dir packages/e2e check-types`
for offline test-tooling typechecks. The launcher explicitly forwards file-loaded
settings to pnpm; avoid Node's `--run`, which can drop those variables.

Backend-only commands (after the same complete safety validation). Run one:

Dry-run (no deploy):

```bash
node --env-file=packages/e2e/.env.local packages/e2e/run.mjs backend --check
```

Actually update the dedicated development deployment to this checkout:

```bash
node --env-file=packages/e2e/.env.local packages/e2e/run.mjs backend
```

The launcher uses the installed Convex CLI's `deploy --env-file` with an exact
`dev:<deployment>|...` key and typechecking enabled. That deployment-specific key
selects its development deployment despite `deploy` normally defaulting to
production. A short-lived owner-only file supplies the validated key; argv and
logs never contain it. Normal backend `.env` files, ambient Convex selection/auth
overrides and saved global credentials are not used. Raw deployment output is
withheld; only the failed step/exit code is reported. The file is removed on
normal success/failure. An abrupt kill can leave local temporary state; use only
a trusted machine and disposable CI runners. Recheck CLI selection semantics
when updating Convex. This flow intentionally changes the dedicated backend, not
production, and does not configure remote Clerk/Convex settings for you.

Web tests run headless by default, so no browser window opens. Add `--headed`
to the Web launcher command to watch the browser. Extra Playwright arguments,
including a spec filename, are forwarded by the launcher. Wait for the current
run to finish before starting another; each run owns port 3001. Failed tests
print their detailed errors in the final summary.

Chromium runs the full Web suite by default. To add Firefox, WebKit and narrow
Chromium, install those browsers with
`pnpm --dir packages/e2e exec playwright install` and set
`E2E_EXTENDED_BROWSERS=true` in the E2E environment file. Those optional projects
run tests tagged `@compatibility`.
These projects apply to full/focused Web runs; smoke always uses Chromium only.
Both surfaces run serially. Do not run suites concurrently on the same local port
or against the same dedicated backend, including from separate local checkouts.

## Fixture lifecycle and evidence

Tests allocate fresh synthetic Clerk users, sign in through the Web UI and wait
for the app's own profile synchronization, then obtain genuine CLI OAuth sessions
and seed financial fixtures through authenticated public Convex operations.
Clerk setup disables dotenv discovery, pins the official management API and
obtains a fresh testing token rather than accepting ambient instance state. Reads
verify persisted records and balances independently of the initiating command.
The CLI uses a development-only explicit credential file under an owner-only
temporary directory. Production ignores this injection and keeps its normal
keychain policy; `--allow-file-storage` still permits fallback rather than forcing
file storage. Browser login exercises the real authorization/callback/exchange,
not an injected token. Credential journeys force refresh by aging local expiry
metadata while retaining genuine signed tokens, then check renewed persistence,
identity, permissions, expiration and logout isolation. Terminal journeys exercise
real arrow/selection input, dry-run, confirmed creation, declined confirmation
and Ctrl+C, with independent financial-state checks.

Teardown closes the fixture page before deleting its Clerk user and matching
backend records, then removes temporary credentials. Stopping the page first and
cleaning backend records last prevents in-flight Web profile sync from recreating
an already-cleaned profile. Local journals under ignored
`packages/e2e/.e2e/users/` record creation intent before Clerk allocation and retain
IDs/emails, matching test targets and owned temporary directories when cleanup
fails. Recovery resolves ambiguous allocation by exact synthetic email and removes
journals only after remote and local cleanup succeed. Recover journaled
users older than two hours with:

```bash
node --env-file=packages/e2e/.env.local packages/e2e/run.mjs cleanup
```

Do not delete a failed-cleanup journal until recovery succeeds. An abruptly killed
or discarded CI runner can lose its local journals; inspect the dedicated test
instance for orphaned `spendly-e2e-...+clerk_test@example.com` users after canceled
runs. There is no automatic broad remote-user sweep.

OAuth URLs, credential files, saved browser auth and full environment files must
never be logged or uploaded. Automatic Playwright traces/screenshots/videos are
disabled because even synthetic-session requests contain bearer credentials.
For local diagnosis, deliberately enable capture only with restricted storage,
review and redaction; never attach an unreviewed trace to a public PR.

## CI execution

The **E2E regression** workflow runs secret-free tooling tests and typechecks on
all PRs (including forks), pushes to `master`, and manual dispatches. Existing
application/backend/unit/package gates remain automatic in CLI release CI.
Trusted pushes to `master` additionally run the full guarded live regression.
Same-repository PRs run live **smoke** only after setting the **repository**
variable `E2E_PR_ENABLED=true`. Manual dispatch offers a `suite` choice of smoke
or full, defaulting to full. Fork PRs never enter the live job, even with that
opt-in. There is no `pull_request_target` trigger.

Live CI fetches `E2E_*` settings from Infisical project `spendly`, environment
`e2e`, using GitHub OIDC. Set `INFISICAL_IDENTITY_ID` in GitHub's protected `e2e`
environment; no duplicated credentials or client secret are needed in GitHub.
See `packages/e2e/.env.example` for required settings.

The `e2e` environment has no required reviewers, so every push to `master` starts
the live job without approval. Keep its branch rule: both OIDC trust and
environment branch rules allow only `master`, and PR opt-in does not override
them. Never broaden access to untrusted code or log credentials. Infisical's
free-plan read-only role is project-wide: use a separate project for production
secrets.

All live jobs share one repository-wide concurrency group, independent of branch,
with cancellation disabled during execution. The lock covers deployment, both
surfaces and teardown. GitHub can supersede older pending jobs; cancellation is
not a pass. Local commands are not protected by this CI lock: coordinate them or
use a different dedicated deployment.

Require **Quality and contract gates** for the parallel static, coverage, workflow
validation and public browser-smoke checks, plus the CLI platform checks. For E2E,
use **E2E policy gate**, not the conditional live job alone. It requires successful
offline checks and, for events that require live execution under the trust policy,
an actual successful result for the
requested tier (PR smoke, master full, manual choice). Skipped, canceled or
failed required runs fail the gate. Forks and PRs without live opt-in receive
secret-free verification, identified in the summary. Live verification of a fork
change requires a separately reviewed trusted run.
Configure branch protection only after operational verification of this policy.

Live summaries list executed steps and classify configuration/deployment/build
prerequisites separately from surface failures. No authentication artifacts or
raw deployment logs are uploaded. A passing offline suite, a configuration
validation or a backend dry-run is **not** evidence that live journeys passed.
The harness is regression protection, not proof that every environment, browser,
credential store or user configuration universally works.
