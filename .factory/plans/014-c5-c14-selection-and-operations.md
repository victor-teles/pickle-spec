# Plan 014: Change-aware selection, flake controls, and `pickle upgrade` (C5, C14 remainder)

> **Executor instructions**: Deliver the outcome within scope. Adapt routine details to
> current code, preserve the protected contracts, and run the acceptance checks. Escalate
> only the STOP conditions. Do not edit `.factory/plans/README.md` or `ROADMAP.md`; the
> coordinator owns both.
>
> **Drift check**: `git diff --stat ce232bc -- packages/runner/src/execution packages/runner/src/results packages/cli/src apps/docs/content/docs`
> and `git status --short`.

## Status

- **Priority**: P1 (C5) and P2 (C14 remainder) of plan 004
- **Effort**: M (about 2 agent-days)
- **Risk**: LOW–MED. Four new `run` flags, one new command, one optional field on the
  persisted Scenario attempt (`repetition`), and one widened case of the existing
  `flaky` flag (only on results that carry `repetition`). No existing flag, exit code,
  config key, or stored format changes meaning.
- **Depends on**: nothing beyond the baseline `ce232bc`.
- **Planned at**: commit `ce232bc`, 2026-12-08 (clean tree)

## Owner decisions

Applied from the shared brief: exit code 3 stays deferred (no exit code changes), no new
dependencies, additive changes only. Defaults chosen in this plan (recommended first):

- **D1. Nothing to run exits 0.** `--changed-since` with no changed Specification and
  `--last-failed` when the latest run has no failures print one line and exit 0 without
  creating a Test run. This is what CI wants on a pull request that touches no
  Specification. `--last-failed` with **no previous run** is a caller error (exit 2).
- **D2. `--repeat-each` stops at the first non-passing repetition.** Each repetition is a
  full run of the Scenario (with its own retries). Repetitions are recorded as attempts of
  one Test result, tagged `repetition: k`. Stopping at the first non-passing repetition
  keeps the existing rule that the final attempt decides the result's state, so every
  reader of results (reports, JUnit, Studio, MCP, rerun) stays correct. The result is
  `flaky` when an earlier repetition passed and a later one did not.
  _Alternative:_ run all n and aggregate the worst state; it would break the
  "final attempt decides" rule in about 25 readers.
- **D3. `--max-failures` uses the existing `skipped` state** with the reason in the
  attempt message (`Not run: the Test run reached its failure limit (n).`), the same way
  dependents of a failed setup are skipped. Failures are `failed` and
  `infrastructure-error` results. Running Scenarios finish; only scheduling stops.
  `--rerun --failures` keeps its meaning and does not select these skipped results.
- **D4. `--changed-since` treats `pickle.config.jsonc` (or `--config`) and
  `pickle.extensions.ts` (or `--extensions`) as project configuration.** A change to
  either selects every Specification. No application-code mapping.
- **D5. `pickle upgrade` prints by default; `--run` runs the command.** It makes no
  network request: it upgrades to the `latest` dist-tag. Detection: the nearest
  `package.json` that declares `@pickle-spec/cli` (project install, package manager from
  the nearest lockfile), else a known global install path of the running CLI (bun, pnpm,
  yarn, npm), else unknown. Unknown prints guidance (exit 0) and refuses `--run` (exit 2).
  `pickle doctor --check-updates` stays the opt-in update notice, unchanged.

## Current state (verified at `ce232bc`)

- `run` flags: `packages/cli/src/run-command-definition.ts`; inputs:
  `packages/cli/src/command-inputs.ts` (`RunCommandInput`); per-cycle execution:
  `packages/cli/src/run/run-command.ts` (`runCycle`); selection:
  `packages/cli/src/run/project-run/selection.ts` (`prepareRunSelection`, which already
  filters by `ProjectRunOptions.specificationUris`, used by watch mode).
- `--changed-since` resolver: `packages/cli/src/explore/changed-paths.ts`
  (`resolveChangedPaths`, `ChangedSinceError`, `validateChangedSinceRef`); it returns
  repository-relative paths capped by `explorationFocusPathLimit`.
- Specification glob matching for a project-relative path:
  `matchesSpecificationPatterns` in `packages/cli/src/run/watch/watch-files.ts`.
- Scheduling: `runScenarios` in `packages/runner/src/execution/run-scenarios.ts`; the CLI
  calls it once, or once per profile for reruns (`project-run/execution.ts`).
- Synthetic skipped results: `syntheticDependentRun` in
  `packages/runner/src/execution/sessions/session-scheduling.ts`; attempt renumbering and
  event-scope shifting for appended attempts: `refreshAnnotation`, `shiftEventScope`,
  `mergedResult` in the same file.
- `isFlakyResult` (`execution/contracts/test-result-types.ts`) is the single owner of the
  flaky rule; materialization (`results/store/test-run-materialization.ts`) and suite health
  use it. Result state is the final attempt's state everywhere.
- Attempt schema: `results/schema/test-result-schema.ts`; public projection copies fields
  explicitly: `results/public/public-result-data.ts:projectAttempt`.
- Latest-run lookup exists inline in `results/historical-durations.ts`.
- Exit codes: `packages/cli/src/run/test-run-exit-status.ts` (0/1/130); uncaught command
  errors exit 2 (`packages/cli/src/cli.ts`).
- Update notice: `pickle doctor --check-updates` (`doctor/version-check.ts`), with
  `detectPackageManager` and `upgradeCommand` (dev dependency only).

## Scope

In: the four `run` flags, their conflicts, `pickle upgrade`, tests, CLI reference and
`guides/running-tests.mdx`. Out: `--since-last-run`, model-based selection,
timing-balanced sharding changes, Studio/MCP controls for these flags, exit code 3.

## Steps

1. **Shared changed-paths owner.** Move `explore/changed-paths.ts` to
   `packages/cli/src/changed-paths.ts` (no web import; the explore caller passes its cap).
   Add `projectChangedPaths(root, ref)`: all changed paths relative to the project root
   (via `git rev-parse --show-prefix`). Explore's behavior is unchanged.
2. **Runner: failure limit.** `createFailureLimit(max)` (`execution/failure-limit.ts`),
   `RunScenariosInput.failureLimit`. Before a scheduled Scenario starts, a reached limit
   records a synthetic `skipped` result (shared synthetic builder in session-scheduling).
   One limit object is shared by the per-profile rerun calls.
3. **Runner: repetitions.** `RunScenariosInput.repeatEach`; setup Scenarios run once.
   Attempts get `repetition`; events are shifted like a session refresh. Extend
   `isFlakyResult`; add the field to the attempt schema and projection.
4. **Runner: `latestFinishedTestRun(store)`**, reused by `latestHistoricalDurations`.
5. **CLI flags.** `--changed-since <ref>`, `--last-failed`, `--max-failures <n>`,
   `--repeat-each <n>` with commander conflicts: `--last-failed` × `--rerun`,
   `--failures`, `--changed-since`, `--watch`; `--changed-since` × `--rerun`, `--watch`.
   Resolution lives in `run/change-aware-selection.ts`, called from `runCycle`; reasons
   print to stderr (stdout stays clean for `--reporter ndjson`).
6. **`pickle upgrade [--run]`** in `packages/cli/src/upgrade/` (detection + command).
7. **Docs.** CLI reference (flags, conflicts, `upgrade`), `guides/running-tests.mdx`.

## Test plan

- Runner unit (`tests/unit/execution/scheduling/`): failure limit skips the rest with the
  reason and is shared across calls; repeat-each records n attempts with `repetition`,
  stops at the first failing repetition, marks pass→fail as flaky, does not repeat setups;
  materialization of repeated events gives the same result; schema round-trip.
- CLI unit: changed-path selection decisions (config changed, spec changed, none), upgrade
  detection (project dev/prod dependency, lockfiles, global paths, unknown).
- CLI integration (`tests/integration/run/change-aware-selection.test.ts`): a temp git
  repo with a custom adapter controlled by an environment variable:
  `--changed-since` (spec changed, config changed, nothing changed, bad ref exit 2),
  `--last-failed` (no previous run exit 2, reruns failures, no failures exit 0),
  `--max-failures 1` (exit 1, rest skipped with reason), `--repeat-each 3` (3 attempts,
  flaky on differing outcomes), each conflict exits 2.
- CLI integration (`tests/integration/workspace/upgrade.test.ts`): print mode changes
  nothing; `--run` with a stub `npm` on `PATH` receives the expected arguments; unknown
  installation refuses `--run`.

## Done criteria

- [ ] `bun run lint`, `bun run typecheck`, `bun run test`,
      `bun run --cwd packages/cli test:integration` exit 0.
- [ ] `bun run --cwd apps/docs verify:content` exits 0.
- [ ] Explore's `--changed-since` tests pass unchanged.

## STOP conditions

- Any of these flags would need a new exit code or change an existing flag's meaning.
- `pickle upgrade` would need a network request or a new dependency to detect the install.
