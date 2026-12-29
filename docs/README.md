# Docs

## Scratch specs (`docs/features/`)

Active, in-flight work only. Delete the file when the feature ships.

1. Copy [feature template](features/_template.md) to `docs/features/<name>.md`.
2. Keep it short: goal, scope, open questions, rough task list.
3. Ship -> delete. Code/tests are the source of truth.

Do not put here: permanent API/route docs (read code), public CLI docs
(`apps/web/content/docs/cli`), roadmaps (GitHub Issues), or duplicates of code/README.

## Reference snapshots (`docs/reference/`, historical)

Dated source audits kept deliberately. Verify against current code before relying.

- [Web vs CLI feature matrix](reference/spendly-web-cli-feature-matrix.md)

## Local MCP integration (unreleased)

- [Web / CLI / MCP matrix, priorities and deferred work](features/spendly-web-cli-mcp-gap-matrix.md)
- [Connections, permissions and recovery](mcp/connecting.md)
- [Operator safeguards and rollout gates](mcp/operations.md)
- [Coverage and pending acceptance](mcp/coverage.md)

These guides describe local implementation, not a deployed service or completed
ChatGPT/Claude verification. Use `pnpm mcp:check` for local readiness checks.

## Maintainer runbooks

- [CLI release runbook](spendly-cli-release-runbook.md)
