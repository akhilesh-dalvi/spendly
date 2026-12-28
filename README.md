# Spendly

Personal expense tracking with custom cycles, categories, accounts, tags, and
comparison views. Next.js web app, Convex backend, local CLI.

## Product principles

- Track spending, not income.
- Use personal cycles rather than calendar months.
- Planning is optional; overspending is data, not an error.
- History is editable; comparisons are observational, not judgmental.

## Use Spendly

- [Web app](https://spendly.akhileshdalvi.com) (hosted).
- [Install the CLI](apps/cli/README.md#install-and-sign-in) · [CLI user docs](https://spendly.akhileshdalvi.com/docs/cli).
- Report a vulnerability privately: [SECURITY.md](SECURITY.md).

## Develop locally

Prereqs: Node.js 24 (CI; pnpm 11 needs >=22.13, CLI CI also tests 22), pnpm from
`package.json`, Convex + Clerk accounts, Infisical CLI access, and Clerk
configured for Convex. Full setup details: [CONTRIBUTING.md](CONTRIBUTING.md#setup).

1. `pnpm install` -> `pnpm dev:setup` (after it selects a deployment, set
   `CLERK_JWT_ISSUER_DOMAIN` in that Convex dashboard deployment) -> copy
   `apps/web/.env.example` to `apps/web/.env.local` and fill values -> `pnpm dev`.
2. Open [localhost:3001](http://localhost:3001).
3. Before a PR, run `pnpm check:pr` (or `pnpm check:cli` for CLI-only changes).

## Go deeper

- [CONTRIBUTING.md](CONTRIBUTING.md) — setup, checks, contribution workflow, branching.
- [E2E harness](packages/e2e/README.md) — live browser and CLI tests.
- [Repository docs](docs/README.md) — scratch specs, reference snapshots, runbooks.

## License

[GNU Affero General Public License v3.0 only](LICENSE).
