# Web and CLI end-to-end tests

Real sign-in, browser and CLI tests against a dedicated dev deployment. **Never
use production.**

```bash
pnpm test:e2e:tooling                        # offline, no keys needed

pnpm --dir packages/e2e browsers:install     # once
pnpm test:e2e:validate                       # checks settings only
pnpm test:e2e:smoke                          # main journeys
pnpm test:e2e:full                           # everything, including smoke
```

Live runs **deploy this checkout** to the dev backend, start their own web server
on port 3001, and write made-up data. Run one at a time: two runs on the same
backend or port break each other. CI's lock doesn't cover local runs.

The root scripts load settings from Infisical `e2e`. To use
`packages/e2e/.env.local` instead, or to run one part with extra Playwright
arguments:

```bash
node --env-file=packages/e2e/.env.local packages/e2e/run.mjs web expenses.spec.ts --headed
```

Don't `source` that file, because deploy keys contain `|`. Don't use Node's
`--run`, which can drop its values. You need macOS or Linux with Python 3.9+.

## First-time setup

1. Create a separate Convex dev deployment and Clerk development instance. In
   Clerk, allow email and password without required MFA, add the `convex` JWT
   template, and register a public CLI OAuth client with loopback redirects.
2. On that Convex deployment, set `CLERK_JWT_ISSUER_DOMAIN`,
   `CLERK_CLI_OAUTH_CLIENT_ID` and `SPENDLY_E2E_ENABLED=true`. The last one allows
   test users to be removed. **Never set it in production.**
3. Fill in the values from `.env.example`, in Infisical or `.env.local`. Use a
   deployment-specific dev key, and Clerk test keys from the same instance.

## After a failed run

Cleanup records stay in `packages/e2e/.e2e/users/`. Don't delete them by hand. Run
`pnpm test:e2e:cleanup`, which handles ones older than two hours. If a CI run was
cancelled, look for leftover `spendly-e2e-…+clerk_test@example.com` users in the
test Clerk instance.

Traces, screenshots and videos are off because they contain sign-in tokens. If you
turn them on locally, never attach them to a PR.

## CI

- Every PR runs the offline tests. Pushes to `master` also run the full live suite.
- Same-repository PRs can run live smoke when the repository variable
  `E2E_PR_ENABLED` is `true`, but only if the rules below also allow their branch.
  Forks never run live tests.
- Live settings come from Infisical through GitHub OIDC. Keep both the OIDC rule
  and the `e2e` environment limited to `master`. The Infisical role can read the
  whole project, so never put production secrets in it.
- In branch protection, require **E2E policy gate**, not the live job, which is
  skipped when it doesn't apply.
