# Contributing to Pickle Spec

Thank you for helping. This guide covers setup, the checks a change must pass,
and the rules for issues and pull requests. The documentation pages it links to
have the details.

## Before you start

- For a bug, a feature request, or setup help, open an
  [issue](https://github.com/victor-teles/pickle-spec/issues/new/choose) first.
  Discuss large changes in an issue before you write the code.
- For a security problem, do not open a public issue with details. Follow
  [SECURITY.md](SECURITY.md).
- Follow the [Code of Conduct](CODE_OF_CONDUCT.md) in issues, pull requests,
  and reviews.
- Read [ROADMAP.md](ROADMAP.md) and the
  [capability and release evidence inventory](docs/capability-status.md) to see
  what is planned and what is verified.

## Set up the repository

The repository is a Bun workspace monorepo with Turborepo. Use Bun for
repository development, even if your own application uses another package
manager. CI and the publish workflow use Bun 1.4.2, pinned by the root
`packageManager` field.

```bash
bun install --frozen-lockfile
```

[Package ownership](apps/docs/content/docs/contributing/packages.mdx) lists the
packages and what each one owns. `apps/example` has sample Specifications, and
`apps/docs` is the documentation site.

## Run the checks

Run the root checks before you open a pull request. CI runs the same commands.

```bash
bun run lint
bun run typecheck
bun run test
```

- `bun run lint` runs Oxlint and an Oxfmt format check. `bun run format`
  applies their fixes. Do not add ESLint or Prettier configuration.
- `bun run test` runs script tests and the package unit suites. It needs no
  model key or live execution target.

For a focused run, use the package test script. It keeps the package's Vitest
flags and build prerequisites:

```bash
bun run --cwd packages/web test
bunx turbo run test --filter=@pickle-spec/web
```

When your change touches CLI workflows, Studio, or an adapter, also run the
integration and end-to-end suites:

```bash
bun run test:integration
bun run test:e2e
```

[Development and releases](apps/docs/content/docs/contributing/development.mdx)
lists every repository check. [Release validation](docs/releasing.md) explains
the release gates and the provisioned smoke tests.

## Code rules

[CLAUDE.md](CLAUDE.md) has the repository rules. In short:

- Use Bun APIs and commands, not Node.js equivalents.
- Name variables in camelCase. Do not declare `SCREAMING_SNAKE_CASE`
  constants.
- When you cast to a shape that library types do not expose, declare a named
  `type` near the top of the file.
- Use the domain terms Specification, Scenario, Replay, Adaptive fallback, and
  Studio as defined in [PRODUCT.md](PRODUCT.md).

### Studio changes

Studio code lives in `packages/studio/src/features/<feature>`; file routes
only compose feature components, same-origin RPC uses typed server functions,
and raw HTTP such as downloads uses server routes. The CLI owns the Studio
process lifecycle. UI controls come from shadcn Mira primitives in
`src/components/ui`; add a missing one with `bunx shadcn@latest add <name>`
from `packages/studio`. `bun run lint` and the repository convention tests
enforce the primitive, layout, and route rules.
[DESIGN.md](DESIGN.md) defines the visual and motion rules. As
[PRODUCT.md](PRODUCT.md) requires, Studio must meet WCAG 2.2 AA, support
complete keyboard navigation, honor reduced motion, and preserve focus during
live updates.

### Documentation changes

Edit the MDX pages in `apps/docs/content/docs`. Each folder's `meta.json`
controls navigation. To check content and build the site:

```bash
bun run --cwd apps/docs verify:content
bun run docs:build
```

Do not describe a planned feature as available. Capability claims must match
[docs/capability-status.md](docs/capability-status.md).

## Keep secrets out

Do not put secrets in issues, pull requests, commits, test fixtures, or
screenshots. This includes model API keys, Browserbase keys, CDP URLs with
credentials, cookies, session tokens, and passwords.

- Use placeholder values in fixtures and examples, and test accounts in
  Specifications.
- Redact URLs, logs, run exports, and archives before you attach them. Pickle
  Spec exports are not scanned for key values.
- Keep keys in `.env`, which Git ignores here. Commit only names, as in
  `.env.example`.

## Open a pull request

1. Create a branch from `main`.
2. Keep the change focused on one problem. Link the issue it closes.
3. Run the root checks, and the integration or end-to-end suites when they
   apply.
4. Update the documentation when behavior changes. Do not edit
   [CHANGELOG.md](CHANGELOG.md); release-please writes it.
5. Title the pull request as a
   [Conventional Commit](https://www.conventionalcommits.org/en/v1.0.0/):
   `feat: ...` for a new capability, `fix: ...` for a bug fix, `perf: ...`,
   or `docs:`, `refactor:`, `test:`, `build:`, `ci:`, `chore:` for changes
   users do not see. Add `!` after the type (`feat!: ...`) for a breaking
   change. Pull requests are squash-merged, and the title becomes the
   CHANGELOG entry.
6. If users must do something, or should know something, when they upgrade,
   add upgrade notes to the description. See
   [Write upgrade notes](#write-upgrade-notes).
7. Fill in the pull request template.

## Write upgrade notes

Each release has an **Upgrading** section in its CHANGELOG entry and GitHub
release. It lists what users must do, or should know, when they upgrade.
release-please builds it from `upgrade:` lines in pull request descriptions.

Add upgrade notes when your pull request does one of these things:

- removes or renames a configuration field, CLI command, flag, MCP tool, or
  public export;
- changes a default, an exit code, an output format, or which Scenarios a
  selection, suite, or shard includes;
- changes stored data, such as the run index, run archives, or the Execution
  cache, even when Pickle Spec migrates or rebuilds it automatically;
- raises a requirement, such as the Bun version.

To add them, put a commit override block in the pull request description:

```text
BEGIN_COMMIT_OVERRIDE
feat(runner): record exploration runs in the run index

upgrade: The run index schema changes from 5 to 6. Pickle Spec rebuilds the index from the stored runs the next time it lists them. No action is needed.
END_COMMIT_OVERRIDE
```

After the squash merge, release-please reads this block instead of the commit
message.

- Make the first line the pull request title. The block replaces the whole
  message, so without the title the change has no Added, Changed, or Fixed
  entry.
- Put each note on one line that starts with `upgrade:`, and put an empty line
  before it. Use one line for each step.
- Say what changed and what the user does. When no action is needed, say so.
- Do not start a word with `@`, even in backticks. release-please turns `@name`
  into a link to a GitHub user. Write "Scenarios tagged `ignore`", not
  `@ignore`.
- For a breaking change, add `!` after the type in the title and on the first
  line, such as `feat(cli)!: remove --legacy`. Also add a line
  `BREAKING CHANGE: <what breaks>`. release-please lists it under
  **⚠ BREAKING CHANGES** and proposes a major version.
- The markers work anywhere in the description, also inside an HTML comment.
  Do not leave an example block in a description.

If a merged pull request needs a note, edit its description and add the block.
release-please uses it the next time it runs, until the release is created.

By contributing, you agree that your contribution is licensed under the
[MIT License](LICENSE).
