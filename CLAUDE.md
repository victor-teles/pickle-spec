Bun + Turborepo monorepo. Use Bun for every command (`bun install`,
`bun run`, `bunx`, `bun <file>`); never npm, yarn, pnpm, or node.

Before finishing, run `bun run lint`, `bun run typecheck`, and `bun run test`.
`bun run format` applies lint and format fixes. For a focused test run, use
the package's script (`bun run --cwd packages/cli test:unit <file>`) so its
Vitest flags and build prerequisites apply.

Ask before adding a dependency or service; changing a public API, CLI flag,
config schema, or storage or wire format beyond the request; deleting user
data or uncommitted work; or publishing.
