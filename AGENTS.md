# Repository guidance

Read the matching [CONTRIBUTING.md](CONTRIBUTING.md) section for setup,
verification, or workflow. Create or modify GitHub issues only when explicitly
asked.

Use root `package.json` scripts for development and verification; `pnpm check:pr`
is the pre-PR gate (`pnpm check:cli` for CLI-only changes). Ultracite/Biome owns
formatting and lint.

- Prefer type narrowing and `unknown` over assertions and `any`.
- Web (`apps/web`): follow `apps/web/AGENTS.md` for Next.js-version-specific rules;
  use React 19 ref props, Next.js Image, App Router metadata, and Server Components
  for server-side data fetching.
- Keep components at module scope and use semantic, keyboard-accessible HTML.
- Avoid barrel re-exports and spread accumulators in loops.
- Validate input and keep credentials and financial data out of diagnostics.
- Keep assertions inside tests; test behavior and edge cases with async/await;
  no `.only` or `.skip`.
