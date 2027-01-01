# Contributing

You can help without access to our secrets: `pnpm install`, `pnpm lint` and most
package tests work offline. Running the app and the live end-to-end tests needs
the accounts below.

## Setup

You need Node.js 24, the pnpm version pinned in `package.json`, Convex and Clerk
accounts, and the Infisical CLI with access to this project (`infisical login`).

```bash
pnpm install
pnpm dev:setup                                 # choose or create a Convex deployment
cp apps/web/.env.example apps/web/.env.local   # then fill in the values
pnpm dev                                       # http://localhost:3001
```

- In Clerk, turn on the Convex integration or add a `convex` JWT template.
- `dev:setup` waits until `CLERK_JWT_ISSUER_DOMAIN` is set on the new deployment
  in the Convex dashboard.
- Backend settings in `.env.example` belong on the Convex deployment. Putting them
  only in a local file does nothing.
- Each `.env.example` explains its own settings. Keep them current, and never
  commit filled-in copies.
- Keep `pnpm dev` running while you change the schema or functions, so Convex can
  regenerate `_generated/`. Never edit those files by hand.

Product analytics and the AI connection (MCP) are off unless configured. Read the
[analytics runbook](docs/analytics-operations.md) before changing anything about
consent or capture.

## Verification

Before a PR, run `pnpm check:pr`, or `pnpm check:cli` for CLI-only changes. Also run:

| If you changed | Run |
| --- | --- |
| Build config, fonts, MDX or Sentry | `pnpm build` |
| The AI connection | `pnpm mcp:check` |
| End-to-end tests or their CI | [E2E guide](packages/e2e/README.md) |
| Keychain, browser sign-in or other macOS behaviour | `gh workflow run cli-macos.yml --ref <branch>`, because PRs only run on Linux |

- `check-types` needs public Convex and Clerk settings. Placeholder values work.
- Git hooks are installed per worktree by `pnpm install`. Skipping them doesn't
  skip the checks.
- Before removing code that only `pnpm knip:production` reports, check that tests
  and scripts don't use it.
- Add missing tests instead of lowering coverage. Explain any coverage or
  threshold change in the PR.
- Live end-to-end runs deploy your checkout to the shared test backend. Never
  point them at production.
- Keep the Webpack worker settings in `next.config.ts`; builds run out of memory
  without them.

## Workflow

GitHub Issues hold what we want and why. The GitHub Project holds status. PRs hold
what was done. Don't keep a second list in the repo.

1. Pick an issue. Small, obvious fixes don't need one.
2. Branch from `master`. For long work, use a worktree with its own install and
   environment files.
3. Build one outcome, verify it, and open one PR. Say why, what you decided, what
   you ran and what you left out. Use `Closes #42` only if it's fully solved.
4. Merge once the checks pass.

Report security problems privately: [SECURITY.md](SECURITY.md).
For what belongs in `.md` files, see [docs/README.md](docs/README.md).

## Maintainer reference

### Errors (Sentry)

Only the web app reports to Sentry. Use `reportError` for caught errors, and never
pass it form values. After changing Sentry, releases or source maps, trigger a test
error in production: the stack should be readable and contain no personal or
financial data.

### Dependencies

- New versions must be seven days old. For an urgent security fix, add the exact
  version to `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`, and remove it
  after seven days.
- After changing CLI dependencies by hand, run
  `pnpm --dir apps/cli shrinkwrap:generate` and then
  `pnpm --dir apps/cli release:check`. Don't use `npm install --omit=dev`; it still
  records development packages.
- npm is pinned in `renovate.json` because a newer version created a second
  lockfile and broke updates. Test CLI dependency updates before changing it.
- To publish the CLI, follow the
  [release runbook](docs/spendly-cli-release-runbook.md).
