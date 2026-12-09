# Plan 007: Report Pickle Spec runs in CI (job summary, PR comment, markdown, shard merge, GitLab init)

> **Executor instructions**: Deliver the outcome within scope. Adapt routine details to
> current code, preserve the protected contracts, and run the acceptance checks. Fix
> task-caused failures and recheck. Escalate only the STOP conditions. Build the steps
> in order: Step 1 is a runner fix that the summaries depend on. Update
> `.factory/plans/README.md` (row "007") unless the coordinator owns that index.
>
> **Drift check**: `git diff --stat 9f4d54c -- packages/runner/src/exports packages/runner/src/results packages/runner/src/execution-cache/scenario packages/spec/src/selection packages/cli/src apps/docs/content/docs apps/docs/src/app/(home) ROADMAP.md`
> and `git status --short`. At planning time the tree held uncommitted release tooling
> (`.github/workflows/release-please.yml`, `release-please-config.json`, `CHANGELOG.md`,
> `CONTRIBUTING.md`, `docs/releasing.md`, …). None of it is in scope. A parallel **C3
> (sessions and secret handles)** build may touch `packages/spec`, runner scheduling,
> `packages/web` sessions, redaction, and the config schema. See "Overlap with C3".

## Status

- **Priority**: P1
- **Effort**: M–L (about 6–8 focused agent days; see "Estimate")
- **Risk**: MED. New public CLI surface (`report`, `merge`, `markdown` format,
  `init --ci gitlab`), the first opt-in outbound call to GitHub, and one runner fix
  in Replay result classification.
- **Depends on**: owner decisions D1–D3 below (recommended defaults can be taken as
  approved only if the owner says so). No other plan must land first.
- **Category**: direction → executable slice of plan 004 C6 (replaces plan 003 P2)
- **Planned at**: commit `9f4d54c`, 2026-12-06, with the uncommitted release tooling
  listed above (out of scope)

## Owner decisions (need answers before Step 3, 5, and 6)

Only decisions that change a public contract are listed. Each has a recommended default.

**D1. GitHub reporting surface.** Recommended: a separate command,
`pickle report github [run-id] [--comment] [--comment-key <key>] [--report-url <url>] [--config <path>]`,
run as its own workflow step after the results are uploaded. It appends the markdown
summary to `$GITHUB_STEP_SUMMARY` and, with `--comment`, creates or updates one PR
comment. `run-id` defaults to the most recent finished Test run in local history.
Why: `pickle run` stays free of GitHub network calls, the token is given only to the
report step (the run step executes the application server and custom adapter code,
which should not see `GITHUB_TOKEN`), and the same step reports a merged shard run.
Alternatives: (a) `pickle run --reporter github` (e2e's shape). `--reporter` is
single-valued today (`default | ndjson`), so this would either replace terminal output
or require a repeatable `--reporter`; it also puts the token in the test process.
(b) `--output github-summary=<path>`. Outputs are atomic file replacements
(`publishAtomicOutput`), but `$GITHUB_STEP_SUMMARY` must be appended to, and outputs
cannot make network calls. In all options the markdown file format is
`--output markdown=<path>` on `run`, `export`, and `merge`.

**D2. Merge command shape and semantics.** Recommended:
`pickle merge <archive...> [--output <format=path>]... [--force]`. It reads one or more
run archives, validates them, builds one merged Test run with a **new** run ID, imports
it into local history (as `pickle import` does), writes the requested outputs with the
same formats as `run` and `export`, and prints one JSON line
(`{"kind":"merged-run","id":…,"sourceArchives":[…],"results":…}`). Exit `0` on success,
`2` on invalid input, a rejected merge, or a failed output. **The merge exit code does
not reflect test results**; shard jobs already fail. Plan 004 wrote
`--output <dir>`; that would be the only command where `--output` is a directory, so the
recommendation keeps `--output format=path`. Part of D2: `@ignore` Scenarios are
assigned to shard 1 as skipped results (today they are in no shard, so merged shards
can never equal the unsharded totals when a Specification has `@ignore`; see Step 5).

**D3. Additive run archive fields.** Recommended: add two optional fields to the
`run-started` event's `run` object and project them onto `TestRunManifest`:
`shard?: { index: number; total: number }` (written by `pickle run --shard`) and
`mergedFrom?: string[]` (source run IDs, written by `pickle merge`). Old Pickle versions
parse `run` with a non-strict `z.object`, so they drop the fields; no schema version bump.
With D3, merge can reject a missing or repeated shard and keep provenance. Without D3,
merge still works, but it cannot detect a missing shard and provenance is only printed.

**D4. Generated GitHub workflow.** Recommended: `init --ci github` adds a
`pickle report github` step that writes the job summary (no extra permission) and
includes the PR comment as a commented-out option that needs `pull-requests: write`.
The default stays `permissions: contents: read`.

**D5. Exit code 3 for infrastructure-only failures.** Not in this plan. It is a breaking
change to the documented exit codes (`0/1/2/130`, `packages/cli/src/run/test-run-exit-status.ts`)
and belongs to plan 004 C14. Recommended: keep it out of C6; the summaries already
separate infrastructure errors from failures.

## Why this matters

Teams decide whether a test tool belongs in their pull request flow from what they see
on the pull request. Today Pickle Spec writes JUnit, HTML, and an archive, and the docs
say "A pull request summary from Pickle Spec is planned and not available"
(`apps/docs/content/docs/recipes/github-actions.mdx:74`); the comparison page says "no
PR comment" (`apps/docs/src/app/(home)/compare/page.tsx:128`). Sharded runs produce one
archive per shard with no way to see one result. GitLab users copy a hand-written
pipeline. This plan adds a job summary and an optional single PR comment, a markdown
output, a shard merge whose totals equal an unsharded run, and `init --ci gitlab`,
without telemetry and without storing a token.

## Current state (verified at `9f4d54c`)

### Exports and output parsing

- `packages/runner/src/exports/test-run-exports.ts` — `testRunExportFormats = ['json','ndjson','junit','html','archive','allure'] as const`;
  `publishTestRunExports(input)` loads a finalized run from the store
  (`loadFinalizedTestRun`) and writes each output through `publishAtomicOutput`
  (`atomic-output.ts`: stage, then hard-link or, with `force`, rename over the
  destination; an existing destination without `--force` fails).
  `writeExport` switches on `output.format`.
- `packages/runner/src/exports/outputs.ts` — `formatJson`, `formatNdjson`, `formatHtml`,
  `formatJunit`. JUnit properties come from `finalScenarioAttempt(result)`:
  `execution-mode`, `cache-outcome`, `inference-count`, `cache-uncacheable-reason`,
  `failure-kind`, `flaky` (`caseProperties`, lines ~188–210).
- `packages/cli/src/run/output-arguments.ts` — `parseTestRunOutput('format=path')`
  validates `format` against `testRunExportFormats`. Used by `run`
  (`run-command-definition.ts: runOutput`) and `export` (`command-program.ts: exportOutput`,
  which resolves the path).
- `packages/cli/src/run/run-outputs.ts` — `writeRunOutputs`, `reportTestRunExportOutcomes`
  (`OUTPUT succeeded junit=…` lines), `testRunExportFailed` (exit 2).
- `packages/cli/src/run/run-reporter.ts` — `RunReporterName = 'default' | 'ndjson'`;
  `--reporter` is a single value (`oneOf('--reporter', ['default','ndjson'])`).
- `packages/cli/src/run/run-report.ts` — terminal summary helpers
  (`testResultSummary`, `groupResults`, `diagnosticLines`). Reuse their wording
  ("infrastructure error(s)", state order failed → infrastructure → passed → skipped →
  cancelled) in the markdown summary.
- `packages/cli/src/studio/studio-history.ts:194` — Studio's report exporter switches on
  `request.format` with a `default:` branch that returns the **Allure zip**. Adding a
  format to `TestRunExportFormat` without an explicit case would silently route it to
  Allure. Studio's menu lists `studioRunReportDescriptors`
  (`packages/studio/src/features/history/history.contracts.ts`), a non-exhaustive array.

### Run archives, import, export, compare

- `packages/runner/src/exports/archive.ts` — `RunArchive { schemaVersion, kind: 'run-archive', manifest, events, artifacts: {path, mediaType?, content(base64)}[] }`;
  `writeRunArchive`, `readRunArchive(path)` (parse + `assertConsistentRunArchive` +
  `assertArchiveArtifactPayloads`).
- `archive/archive-validation.ts` — `assertConsistentRunArchive`: exactly one
  `run-started` event whose `run.{id,startedAt,sourceRunId,suite,applicationRevision}`
  equal the manifest's; `materializeTestResults(events)` must deep-equal
  `manifest.results` (after `recordableTestResult`); manifest `state` must equal
  `aggregateTestResultState(results)`.
- `archive/archive-import.ts` — `importRunArchive({root, archivePath, pickleHome?})`
  keeps the **archive's run ID**, rejects an existing ID, writes artifacts under
  `<run>/artifacts/`, preserves the original bytes in `archivesDirectory`, and rebuilds
  the index.
- `archive/archive-artifacts.ts` — artifact paths inside archives are relative and must
  stay under `artifacts/` (`importedArtifactPath`). `mapEventArtifacts` and
  `mapResultArtifacts(result, mapPath)` rewrite paths; reuse them to prefix shard paths.
- `packages/cli/src/run/run-archive-commands.ts` — `compareRuns`, `importRunArchiveCommand`
  (prints `{"kind":"imported-run","id":…}`), `exportRunCommand` (exit 2 on a failed output).
- `packages/runner/src/results/store/test-run-store-types.ts` — `TestRunManifest { schemaVersion, id, startedAt, finishedAt?, sourceRunId?, suite?, applicationRevision?, state, results }`.
- `packages/runner/src/results/test-run-store.ts` — `runStartedEvent(id, startedAt, options)`
  builds `run-started`; `CreateTestRunOptions { sourceRunId?, suite?, applicationRevision?, evidencePersistence? }`.
- `packages/runner/src/results/schema/run-event-schema.ts:71-79` — `run-started.run` is a
  non-strict `z.object({ id, startedAt, sourceRunId?, suite?, applicationRevision?, evidencePersistence? })`.
- `packages/runner/src/results/store/test-run-materialization.ts` — results are grouped by
  `scope.scenarioId + scope.examplesRowId + scope.executionTargetProfileId`; attempts
  are keyed by attempt number (a duplicate attempt throws); order is `scheduleIndex`,
  then Scenario id. `flaky` = more than one attempt and final attempt passed.
- Run storage: `resolveLocalProjectStorage(root, pickleHome = $PICKLE_HOME ?? ~/.pickle)`
  → `projects/<name>-<key>/runs/<id>/{events.ndjson,manifest.json,artifacts/}`.

### Sharding

- `packages/spec/src/selection/selection.ts:150-162` — with `shard`, `shardable` excludes
  `@ignore` Scenarios and the result is `selected.filter(key in shard)`. **`@ignore`
  Scenarios are in no shard.** Without `shard`, they are selected and recorded as
  `skipped` (`packages/runner/src/execution/scenario/run-scenario-attempt.ts:43`). The
  unit test "does not assign ignored Scenarios to a shard or count them as shard
  positions" (`packages/spec/tests/unit/selection/selection.test.ts:139`) pins this.
- `packages/spec/src/selection/sharding.ts` — `selectShard` balances by historical
  durations when any exist (`shardByDuration`, greedy least-loaded), else round-robin by
  index (`shardByCount`). Keys come from `resolveScenarioId`.
- `packages/cli/src/run/project-run/selection.ts:188-191` — durations come from
  `latestHistoricalDurations(store)` (latest finished run in **local** history). Running
  shards one after another in one `PICKLE_HOME` changes the split (documented in
  `recipes/github-actions.mdx` "How shards are split"). Tests must give each shard its
  own `PICKLE_HOME`, as CI runners do.
- Shard coordinates are **not recorded** anywhere in a run today.

### Runner bug that the summaries would surface: assertion failure reported as cache miss

`packages/runner/src/execution-cache/scenario/replay-scenario-cache.ts`,
`resolveOpenedReplay`:

```ts
const fullReplayHit =
  isComplete &&
  !replay.adaptiveEvaluated &&
  !replay.replayDiverged &&
  replay.result.state === "passed" &&
  replay.inferenceCount === 0;
if (fullReplayHit) return finishFullReplayHit(input, events, replay);
if (cachePolicy === "cache-only") {
  return finishDivergedReplayHit(input, events, cacheKey, replay);
}
```

`finishDivergedReplayHit` appends a `replay-diverged` event and sets
`{ cacheOutcome: 'hit', inferenceCount, failureKind: 'cache-miss' }`. Under
`--cache-only`, **every** non-passing Replay goes there, including a complete Replay
whose assertion step failed with no divergence (`replayDiverged === false`,
`state === 'failed'`). The result is a JUnit case with `cache-outcome=hit` **and**
`failure-kind=cache-miss`, plus a `replay-diverged` event, for what is an application
failure. A markdown summary or PR comment built on `failureKind` would tell the team "cache
miss, fill the cache" when the application regressed. This contradicts protected
contract 2 of plan 004 ("Hand-offs, misses, and fallbacks stay distinguishable"). The
existing test `replay-fallback.test.ts` "cache-only divergence fails without retries or
Adaptive fallback" covers only `replayDiverged: true` and must keep passing.
`mcp-runs.ts:85` and Studio also read `failureKind`, so the fix improves them too.

### CI generation

- `packages/cli/src/configuration/ci-workflow.ts` — `CiProvider = 'github'`,
  `githubWorkflowPath = '.github/workflows/pickle.yml'`, `githubWorkflow({modelKeyNames})`
  returns the YAML string, `initializeCiWorkflow(cwd, report)` writes it (never
  overwrites) and returns next steps (`cacheSteps`, model secret names via
  `modelApiKeyEnvNames`).
- `packages/cli/src/configuration/project-init.ts:21,402-413` — `ci?: CiProvider`; in an
  initialized project only the CI file is written.
- `packages/cli/src/command-program.ts` — `init --ci <provider>` with
  `oneOf('--ci', ['github'] as const)`; `InitCommandInput.ci?: 'github'`
  (`command-inputs.ts`).
- `packages/cli/tests/unit/configuration/ci-workflow.test.ts` — parses the YAML with
  `Bun.YAML.parse` and a zod schema. Use the same for GitLab: **no YAML dependency needed.**
- `apps/docs/content/docs/recipes/gitlab-ci.mdx` — a verified hand-written
  `.gitlab-ci.yml` (image `oven/bun:1.4.2`, installs `chromium`, copies
  `~/.pickle/execution-cache.sqlite*` to and from `.pickle-cache/`, `pickle` cache-only
  job, `pickle-adaptive` job when `$PICKLE_ADAPTIVE == "true"`, `artifacts:reports:junit`).
  The generator must produce this pipeline.

### Redaction, outbound calls, product promises

- `packages/cli/src/mcp/mcp-redaction.ts` — `projectSecretValues(config?, env)` collects
  provider credential variables, `BROWSERBASE_API_KEY`, variables named in `secrets`, and
  configured model/Browserbase keys (values ≥ 6 chars); `createSecretRedactor(() => values)`
  returns `{ text, truncatedText, json }`. Reuse it unchanged by import; add
  `GITHUB_TOKEN` to the value list at the call site. Runner evidence is already
  redacted for bound variables (`redactString` in `scenario-runtime.ts`); this is the
  output-side guard.
- `PRODUCT.md` — "local-first"; the first version "contains no cloud API, hosted storage,
  or hosted authentication".
- `apps/docs/src/app/(home)/security/page.tsx:156-162` — `outboundRequests` lists every
  outbound connection; the header comment says every statement was checked against
  source. The GitHub API call is new and must be added.
- Fetch injection precedent: `project-init.ts` (`fetchPage` option) and
  `server/server.ts` (`serverRuntime.fetch`). Lint forbids module mocking
  (`anti-slop/no-module-mocking`), `unknown` parameters, runtime `typeof`, and broad
  `object` parameters: decode GitHub JSON with zod at the boundary.

### MCP and Studio

A merged run is imported into local history, so `pickle studio`, `pickle export`, and
the MCP run tools (`packages/cli/src/mcp/mcp-runs.ts`, store-backed) see it with no
change. Studio only needs an explicit `markdown` case in `studio-history.ts` and,
optionally, a "Markdown summary" descriptor.

## Commands you will need

| Purpose                     | Command                                                                             | Expected    |
| --------------------------- | ----------------------------------------------------------------------------------- | ----------- |
| Install                     | `bun install --frozen-lockfile`                                                     | exit 0      |
| Runner tests                | `bun run --cwd packages/runner test`                                                | pass        |
| One runner test file        | `bun run --cwd packages/runner test tests/unit/exports/outputs/markdown.test.ts`    | pass        |
| Spec tests                  | `bun run --cwd packages/spec test`                                                  | pass        |
| CLI unit                    | `bun run --cwd packages/cli test:unit`                                              | pass        |
| One CLI unit file           | `bun run --cwd packages/cli test:unit tests/unit/configuration/ci-workflow.test.ts` | pass        |
| CLI integration             | `bun run --cwd packages/cli test:integration`                                       | pass        |
| Studio tests (if touched)   | `bun run --cwd packages/studio test`                                                | pass        |
| Docs content / build        | `bun run --cwd apps/docs verify:content` and `bun run docs:build`                   | exit 0      |
| Root gates (before handoff) | `bun run lint`, `bun run typecheck`, `bun run test`                                 | exit 0      |
| Format fixes                | `bun run format`                                                                    | files fixed |

(Scripts read from `package.json`, `packages/*/package.json`, `apps/docs/package.json`.
None ran during planning. The CLI integration config sets a temporary `PICKLE_HOME`
through `tests/support/test-environment.ts`.)

## Implementation rules relevant to this plan

- Bun only. **No new dependencies** (no Octokit, no YAML library, no markdown library).
  `fetch`, `Bun.YAML`, and zod are available.
- Domain terms from `CONTEXT.md`/`PRODUCT.md`: Specification, Scenario, Test run, Test
  result, Replay, Adaptive mode, Execution cache, Cache outcome, execution target profile.
- Lint: no module mocking (inject `fetch` and the environment), no `unknown` parameters
  or runtime `typeof` (decode with zod), no SCREAMING_SNAKE_CASE constants, no
  non-null assertions, `max-classes-per-file: 1`, `complexity` errors (keep functions small).
- Token handling: read `GITHUB_TOKEN` from the environment only. Never accept it as a
  flag, never write it to a file, never print it, and redact it from every error. Never
  read it in `pickle run`.
- Markdown safety: everything that came from a Specification, a result message, or a
  step text is untrusted. Render messages inside fenced code blocks whose fence is longer
  than the longest backtick run in the content; escape table cells (`|`, newlines,
  `<`, `>`); never emit raw HTML except the hidden marker comment. Content inside code
  is not turned into `@mentions` or `#refs`; outside code, escape `@` and `#` in
  untrusted text (for example `@` → `@​`) so a Scenario name cannot ping a user.
- Redaction: pass the final markdown string through `createSecretRedactor(...).text`
  before writing a file, appending a summary, or sending a comment.
- Exit codes: `pickle run` exit codes do not change in this plan.
- Tests that touch GitHub never reach the network: unit tests inject a fake `fetch`;
  the integration test points `GITHUB_API_URL` at a local `Bun.serve` stub.
- Docs follow the existing voice: short sentences, exact commands, a "Verification"
  paragraph that states what was and was not run (see `recipes/github-actions.mdx`).

## Scope

**In scope**

- Runner: `packages/runner/src/execution-cache/scenario/replay-scenario-cache.ts`
  (Step 1); `packages/runner/src/exports/{outputs.ts,test-run-exports.ts}` and a new
  `packages/runner/src/exports/markdown-summary.ts`; a new
  `packages/runner/src/exports/archive/archive-merge.ts`;
  `packages/runner/src/exports/archive/archive-validation.ts`;
  `packages/runner/src/results/{test-run-store.ts,store/test-run-store-types.ts,store/persisted-test-run.ts,schema/run-event-schema.ts,schema/test-result-schema.ts}` (D3 fields only);
  `packages/runner/index.ts` (exports); tests under `packages/runner/tests/unit/`.
- Spec: `packages/spec/src/selection/sharding.ts` and its unit test (D2 `@ignore` rule).
- CLI: `command-program.ts`, `command-inputs.ts`, `cli.ts`, `run/output-arguments.ts`
  (no change expected), `run/project-run/execution.ts` or `execute-run.ts` (pass `shard`
  to `store.create`, D3), new `run/run-merge-command.ts`, new
  `ci/github-report.ts` + `ci/github-api.ts` + `ci/github-environment.ts` (names are
  suggestions), `configuration/ci-workflow.ts`, `configuration/project-init.ts`,
  `studio/studio-history.ts`; tests under `packages/cli/tests/unit/` and a new
  `packages/cli/tests/integration/run/ci-reporting.test.ts`.
- Studio (optional, one descriptor): `packages/studio/src/features/history/history.contracts.ts`.
- Docs: `apps/docs/content/docs/reference/cli.mdx`, `guides/ci.mdx`, `guides/results.mdx`,
  `recipes/github-actions.mdx`, `recipes/gitlab-ci.mdx`,
  `apps/docs/src/app/(home)/security/page.tsx`, `apps/docs/src/app/(home)/compare/page.tsx`,
  `ROADMAP.md`, `.factory/plans/README.md`.

**Out of scope**

- Exit code 3 (D5 → plan 004 C14).
- CTRF output, a GitLab merge request note, GitHub check runs or annotations API,
  Octokit or any GitHub App.
- Changing how shards balance (history-based balancing stays; C5 owns timing-balanced
  sharding). Only the `@ignore` assignment changes.
- `pickle run` making any network call to GitHub.
- Config schema changes (`pickle.config.jsonc`): the reporter is flags and environment only.
- `packages/web`, `packages/mobile`, adapter sessions, secret handles (C3).
- Moving `mcp-redaction.ts` (C3 may edit redaction; import it, do not relocate it).

## Overlap with C3 (parallel build)

Files both plans may touch: `packages/spec/src/selection/sharding.ts` (only if C3 changes
selection for setup Scenarios), `packages/runner/src/results/schema/run-event-schema.ts`
and `test-run-store.ts` (if C3 adds session events or run metadata),
`packages/cli/src/mcp/mcp-redaction.ts` (read-only here), `packages/cli/src/command-program.ts`
and `command-inputs.ts` (new commands; additive), `apps/docs/.../security/page.tsx` and
`reference/cli.mdx`. Merge additive hunks; rebase rather than overwrite. If C3 makes setup
Scenarios run once **per shard**, the merged run will contain the same setup Scenario
result from several shards, which Step 5 rejects as a duplicate: see STOP conditions.

## Git workflow

- Work on the current branch or `t3/c6-ci-reporting`; one commit per step is a good size.
- Commit only if the task authorizes it. Do not push or open a PR unless instructed.

## Steps

### Step 1: Stop classifying a failed complete Replay as a cache miss under `--cache-only`

1. Add a failing test first, beside "cache-only divergence fails without retries or
   Adaptive fallback" in
   `packages/runner/tests/unit/execution-cache/lifecycle/replay-fallback.test.ts` (reuse
   `cacheRunInput`, `memoryStore`, `executionCache`, `completeOperations` from
   `./fixtures`). Seed the cache with a passing Adaptive run, then run with
   `cachePolicy: 'cache-only'` where Replay executes every step and the last step returns
   `{ state: 'failed', resolvedActions: [], message: 'Expected receipt' }` **without**
   `replayDiverged`. Expect the final attempt:
   `{ state: 'failed', executionMode: 'replay', cacheOutcome: 'hit', inferenceCount: 0 }`,
   `failureKind` **undefined**, no `replay-diverged` and no `adaptive-fallback-started`
   event, and one adapter session (no retries into Adaptive). Add the same case for
   `state: 'infrastructure-error'`.
2. Fix `resolveOpenedReplay` in `replay-scenario-cache.ts`: before the
   `cachePolicy === 'cache-only'` branch, handle a complete Replay with
   `!replay.adaptiveEvaluated && !replay.replayDiverged && replay.inferenceCount === 0`
   and a non-passing state by finishing it as a Replay hit without `failureKind` and
   without the `replay-diverged` event (a small `finishFailedReplayHit` that mirrors
   `finishFullReplayHit` but keeps the result's state). Keep `finishDivergedReplayHit`
   for real divergence, a partial prefix, and any inference.
3. Before changing behavior for the default (non-cache-only) policy, check what it does
   today for the same input (it falls through to `finalizeAdaptiveRun(... startedFrom: 'entry')`).
   Do not change the default path unless the new test shows the same mislabel; if it
   does, apply the same rule and add a test.
4. Check the retry rule: a functional failure under `--cache-only` must still not start
   Adaptive. Confirm `retry.functionalFailures` behaves as before for Replay (same session
   count as today for this case); record the observed behavior in the test.

**Evidence**: `bun run --cwd packages/runner test` passes, including the two new tests
and the unchanged divergence test. JUnit for the new case contains
`cache-outcome=hit` and no `failure-kind` property.

### Step 2: Markdown summary format (`--output markdown=<path>`)

1. New `packages/runner/src/exports/markdown-summary.ts`:
   `formatMarkdownSummary(manifest: TestRunManifest, options: MarkdownSummaryOptions): string`
   with `MarkdownSummaryOptions { reportUrl?: string; title?: string; maxFailures?: number /* default 20 */; maxLength?: number /* default 60_000 */; redact?: (text: string) => string; heading?: string }`.
   Content, in order:
   - Heading line: `Pickle Spec: <state>` with a text status word (no emoji required),
     the run ID, application revision when present, duration from
     `startedAt`/`finishedAt`, and merge provenance (`mergedFrom`, D3) when present.
   - A counts table: Test results total, passed, failed, infrastructure errors, skipped,
     cancelled, flaky. Use the same state order and labels as `testResultSummary` in
     `packages/cli/src/run/run-report.ts` (copy the wording; do not import CLI code into
     the runner).
   - Execution: Replay count (final attempt `executionMode === 'replay'`), Adaptive count,
     total inference count, and Cache outcome tally (`hit`, `partial-hit`, `miss`,
     `refresh`, `fallback`, `uncacheable`), plus "cache misses (`failureKind: 'cache-miss'`)"
     as a separate number. State denominators ("Replay 9 of 11 Test results").
   - Failures and infrastructure errors (up to `maxFailures`, then "and N more"): for each,
     Specification name and URI, Scenario name, profile ID (only when the run has several
     profiles), Cache outcome, inference count, failure kind in words ("cache miss" vs
     "application failure" vs "infrastructure error"), the failing step
     (`keyword text` of the first non-passed step of the final attempt), attempts count,
     and the first 20 lines / 2,000 characters of the message in a fenced block.
   - Footer: `reportUrl` as "HTML report and run archive" link when given, and the local
     follow-up: `pickle import <archive>` then `pickle run --rerun <id> --failures`.
   - Truncate to `maxLength` by dropping failure entries first, then shortening messages;
     always keep the counts table and footer.
     Apply the markdown safety rules above. Apply `options.redact` to the final string.
2. `test-run-exports.ts`: add `'markdown'` to `testRunExportFormats`, a `case 'markdown'`
   in `writeExport`, and an optional `redact?: (text: string) => string` on
   `PublishTestRunExportsInput` passed to the formatter. Export the function and options
   type from `packages/runner/index.ts` (and `outputs.ts` if that is the export hub).
3. CLI: `writeRunOutputs` (`run-outputs.ts`) and `exportRunCommand` pass a redactor built
   from `createSecretRedactor(() => projectSecretValues(config))`. `exportRunCommand`
   has no config today: load it best-effort with `loadConfig` and fall back to
   environment-only values if loading fails. Keep `parseTestRunOutput` unchanged (it
   picks up the new format).
4. `packages/cli/src/studio/studio-history.ts`: add `case 'markdown': return formatMarkdownSummary(manifest, …)`
   so the switch no longer falls through to Allure. Optionally add a
   `{ format: 'markdown', label: 'Markdown summary', contentType: 'text/markdown; charset=utf-8', filenameSuffix: '.md' }`
   descriptor in `history.contracts.ts`.

**Evidence**: new `packages/runner/tests/unit/exports/outputs/markdown.test.ts` (model on
`junit.test.ts` and `outputs/fixtures.ts`) covering: counts and denominators;
Replay/Adaptive and Cache outcome tallies; a cache-miss failure vs an application
failure vs an infrastructure error worded differently; failure cap and "and N more";
`maxLength` truncation keeps the table; a message containing triple backticks,
`|`, `<script>`, `@octocat`, and `#1` renders inert; `redact` removes a canary value;
multi-profile runs show profile IDs. `test-run-exports.test.ts` gains a `markdown`
output case. CLI unit test: `parseTestRunOutput('markdown=summary.md')` succeeds
(`tests/unit/run/output-arguments.test.ts`). `bun run --cwd packages/runner test`,
`bun run --cwd packages/cli test:unit` pass.

### Step 3 (needs D3): Record shard coordinates and merge provenance

1. `run-event-schema.ts`: add `shard: z.object({ index: positive int, total: positive int }).optional()`
   and `mergedFrom: z.array(z.string()).min(1).optional()` to `run-started.run`.
   Mirror them in the manifest schema (`test-result-schema.ts`, `testRunManifestSchema`)
   and in `TestRunManifest`, `CreateTestRunOptions`, the `run-started` payload type
   (`run-event-types.ts`), and `runStartedEvent` (`test-run-store.ts`).
2. Materialization: wherever the manifest copies `sourceRunId`/`suite`/`applicationRevision`
   from the run metadata (`persisted-test-run.ts`, `test-run-store.ts: open`), copy
   `shard` and `mergedFrom` too.
3. `assertConsistentRunArchive`: also require `shard` and `mergedFrom` to match between the
   `run-started` event and the manifest (deep equality).
4. CLI: pass `args.selection.shard ?? configured shard` from `startProjectRun`
   (`execute-run.ts`) into `store.create({ …, shard })`. The resolved shard is computed in
   `prepareRunSelection` (`project-run/selection.ts:188`); `store.create` runs before it,
   so compute the shard coordinate early (`args.selection?.shard ?? (suite ?? config.selection)?.shard`)
   or move the lookup. Do not change selection behavior.
5. JSON export and the index (`test-run-index.ts`) need no change unless typecheck says so.

**Evidence**: runner unit tests: a run created with `shard` round-trips through
`materialize`, `writeRunArchive`, `readRunArchive`, and `importRunArchive` with the field
intact; an archive whose manifest `shard` differs from its event is rejected; an archive
written without the fields still imports (`archive/versioned-archive.test.ts`). CLI
integration (Step 5 file): `pickle run --shard 2/3 --output json=…` writes
`"shard":{"index":2,"total":3}`.

### Step 4 (D2): Put `@ignore` Scenarios in shard 1

In `packages/spec/src/selection/sharding.ts` `selectShard`, keep `@ignore` Scenarios out
of balancing (they are not shard positions), but include every `selected` Scenario that
is not shardable when `shard.index === 1`. Update the unit test at
`selection.test.ts:139` to expect `['Ignored', 'First runnable']` for shard 1 and only
runnable Scenarios for shard 2, and add a test that the union over all shards of a
selection with `@ignore` equals the unsharded selection with no duplicates.

**Evidence**: `bun run --cwd packages/spec test` passes.

### Step 5 (D2): `pickle merge <archive...>`

1. Runner: new `packages/runner/src/exports/archive/archive-merge.ts`:
   ```ts
   export type RunArchiveMergeErrorCode =
     | "no-archives"
     | "duplicate-archive"
     | "application-revision-mismatch"
     | "suite-mismatch"
     | "source-run-mismatch"
     | "duplicate-result"
     | "shard-total-mismatch"
     | "duplicate-shard"
     | "missing-shard"
     | "unsharded-archive";
   export class RunArchiveMergeError extends Error {
     readonly code: RunArchiveMergeErrorCode;
   }
   export function mergeRunArchives(
     archives: readonly RunArchive[],
     options: { id: string; now?: () => Date },
   ): RunArchive;
   ```
   (`max-classes-per-file` allows one class; keep the error in its own file if the module
   needs another.) Rules:
   - Inputs are already validated by `readRunArchive`. Reject: zero archives; two archives
     with the same `manifest.id`; differing `applicationRevision`, `suite`, or
     `sourceRunId` (undefined equals undefined only).
   - With D3 fields: if any archive has `shard`, all must, with the same `total`,
     distinct `index`, and every index `1..total` present; otherwise name the missing or
     repeated indexes in the message. Sort archives by shard index. Without shard fields,
     keep input order.
   - Result identity is `(scope.scenarioId, scope.examplesRowId ?? '', scope.executionTargetProfileId)`,
     the same key `collectResultGroups` uses. If one identity has `scenario-finished`
     events in two archives, reject `duplicate-result` naming the Scenario, profile, and
     both archive run IDs. Retries stay inside their own archive; attempts are never merged
     across archives.
   - Prefix every artifact path of archive _k_ (1-based, after sorting) from
     `artifacts/<rest>` to `artifacts/shard-<k>/<rest>` with `mapEventArtifacts` /
     `mapResultArtifacts` and rename the payload entries identically.
   - Events: one synthesized `run-started` (sequence 1, `id: options.id`,
     `startedAt` = earliest shard `startedAt`, the shared revision/suite/sourceRunId,
     `evidencePersistence` only when all agree, `mergedFrom` = source IDs in order with D3),
     followed by every other event of each archive in order, `sequence` renumbered
     contiguously, `occurredAt` unchanged. Offset `scheduleIndex` on `scenario-finished`
     events by the number of results in earlier archives so result order is stable.
   - Manifest: `results = materializeTestResults(events).map(recordableTestResult)`,
     `state = aggregateTestResultState(results)`, `finishedAt` = latest shard
     `finishedAt`, `schemaVersion` = the highest archive schema version (2 or 3), the
     same for the archive envelope.
   - Finish by calling `assertConsistentRunArchive(merged)` and
     `assertArchiveArtifactPayloads(merged)` so a merge can never produce an archive that
     `pickle import` rejects.
     Export `mergeRunArchives`, `RunArchiveMergeError`, and the code type from `packages/runner/index.ts`.
2. CLI: `command-program.ts` adds
   `program.command('merge <archives...>').description('merge shard run archives into one Test run').option('--output <format=path>', 'test run output', exportOutput).option('--force', …).option('--all-artifacts', …)`;
   `CliActions.merge(input: MergeCommandInput)`; `MergeCommandInput { archivePaths: string[]; outputs: TestRunExportRequest[]; force: boolean; allArtifacts: boolean }`.
   New `packages/cli/src/run/run-merge-command.ts`: read each archive with
   `readRunArchive(resolve(path))`; `mergeRunArchives(archives, { id: crypto.randomUUID() })`;
   write the merged archive to a temporary file (`mkdtemp` in `os.tmpdir()`), call
   `importRunArchive({ root: process.cwd(), archivePath })`, remove the temp file, then
   `publishTestRunExports({ root, runId, outputs, force, htmlArtifacts, redact })`, report
   outcomes with `reportTestRunExportOutcomes(outcomes, console.error)`, print the JSON
   line on stdout, and return `2` if any output failed, else `0`. A
   `RunArchiveMergeError` or archive parse error is thrown and becomes
   `ERROR <message>` with exit 2 through `cli.ts`.
3. Update `packages/cli/tests/unit/command-program.test.ts` (`defaultActions` gains
   `merge`; parse test for `merge a.json b.json --output junit=out.xml`).

**Evidence**:

- Runner unit tests `packages/runner/tests/unit/exports/archive/merge.test.ts` (fixtures
  from `archive/fixtures.ts`): three disjoint archives merge into one whose totals,
  states, and flaky flags equal the union; each rejection code with its named message;
  artifact prefixes keep payloads one-to-one; the merged archive passes `readRunArchive`
  after a write and read; a retried (flaky) result in one shard stays flaky; mixed
  schema versions 2 and 3 produce version 3.
- CLI integration `packages/cli/tests/integration/run/ci-reporting.test.ts` (copy the
  deterministic `pickle.extensions.ts` fixture and `pickleCommand` symlink setup from
  `workspace/workspace.test.ts:88-170`): a project with 7 Scenarios across 3 Specifications,
  one `@ignore` Scenario, `PICKLE_TEST_OUTCOMES` making one Scenario fail. Run unsharded
  with `--output json=all.json` in `PICKLE_HOME=<tmp>/full`; run `--shard i/3 --output archive=shard-i.json`
  with a **separate** `PICKLE_HOME=<tmp>/shard-i` each; run
  `pickle merge shard-1.json shard-2.json shard-3.json --output json=merged.json --output markdown=merged.md`
  in `PICKLE_HOME=<tmp>/merge`. Assert: exit 0; merged results count and per-state counts
  equal `all.json`; the set of `(scenario.id, profile)` equals the unsharded set; merged
  `state` equals the unsharded state; `mergedFrom` lists the three shard run IDs (D3);
  `pickle export <merged-id> --output html=…` succeeds; merging `shard-1.json` twice
  exits 2 with `duplicate-archive`; merging only two shard archives exits 2 with
  `missing-shard` (D3).
- If the deterministic adapter's outcome list is consumed in session order across
  Scenarios (`states[attempt++]`), pick outcomes so the failing Scenario is the same in
  the unsharded and sharded runs, or key the failure on step text (for example a step
  `Then the purchase fails`) by extending the fixture in the new test file only.

### Step 6 (D1): `pickle report github`

1. Environment decoding, `packages/cli/src/ci/github-environment.ts`:
   `readGitHubContext(env, readFile): Promise<GitHubContext>` decodes with zod:
   `GITHUB_ACTIONS`, `GITHUB_STEP_SUMMARY`, `GITHUB_TOKEN`, `GITHUB_REPOSITORY`
   (`owner/repo`), `GITHUB_API_URL` (default `https://api.github.com`; this is how GitHub
   Enterprise Server works), `GITHUB_SERVER_URL`, `GITHUB_RUN_ID`, `GITHUB_RUN_ATTEMPT`,
   `GITHUB_WORKFLOW`, `GITHUB_JOB`, `GITHUB_EVENT_NAME`, `GITHUB_EVENT_PATH`. Read the event
   JSON from `GITHUB_EVENT_PATH` and decode only what is needed:
   `pull_request.number`, `pull_request.head.repo.full_name` (nullable when the fork was
   deleted), `repository.full_name`. A PR context exists only for `pull_request` and
   `pull_request_target` events with a number.
2. API client, `packages/cli/src/ci/github-api.ts`:
   `createGitHubCommentClient({ fetch, apiUrl, repository, token, userAgent })` with
   `findMarkedComment(issueNumber, marker)` and `upsertComment(issueNumber, marker, body)`.
   - Headers: `Authorization: Bearer <token>`, `Accept: application/vnd.github+json`,
     `X-GitHub-Api-Version: 2022-11-28`, `User-Agent: pickle-spec/<cli version>`.
     `AbortSignal.timeout(10_000)` per request.
   - List `GET {api}/repos/{owner}/{repo}/issues/{n}/comments?per_page=100`, follow the
     `Link` header `rel="next"` URL (only if it has the same origin as `apiUrl`), stop
     after 10 pages. Match a comment whose `body` **starts with** the marker.
   - Update `PATCH {api}/repos/{owner}/{repo}/issues/comments/{id}`; create
     `POST {api}/repos/{owner}/{repo}/issues/{n}/comments` with `{ body }`.
   - Return a discriminated outcome: `created | updated | skipped(reason) | failed(status, message)`.
     403 and 404 become `skipped` with reason `no-permission` (fork PRs, missing
     `pull-requests: write`), 401 becomes `failed` "token rejected", others `failed`.
     Messages pass through the redactor; never include request headers.
   - Verify the endpoint paths, the `Link` format, the 65,536-character comment limit,
     and the permission name against current GitHub REST docs during implementation.
3. Command, `packages/cli/src/ci/github-report.ts` + wiring:
   `pickle report <target> [run-id]` with `target` restricted to `github` (`oneOf`), options
   `--comment`, `--comment-key <key>`, `--report-url <url>` (`absoluteUrl` parser from
   `command-value-parsers.ts`), and project options (`--config`). `CliActions.report`,
   `ReportCommandInput`.
   - Run selection: the given ID, else the latest finished run from
     `openTestRunStore({ root }).list()` (sort by `finishedAt`); none → error, exit 2.
     Load it with `loadPersistedRun` (`execute-run.ts` re-export).
   - Redactor: `createSecretRedactor(() => [...projectSecretValues(config, env), env.GITHUB_TOKEN].filter(Boolean))`;
     config loaded best-effort with `loadConfig(configPath)` (no keychain read).
   - Markdown: `formatMarkdownSummary(manifest, { reportUrl, redact })`. Default
     `reportUrl` = `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`
     when those are set (artifacts are listed on that page).
   - Summary: when `GITHUB_STEP_SUMMARY` is set, **append** (`appendFile`) the markdown plus
     a trailing newline. When it is not set (local use), print the markdown to stdout.
   - Comment (only with `--comment`): skip with one `GITHUB comment skipped: <reason>`
     line on stderr when: not in GitHub Actions; no PR context (push, schedule,
     workflow_dispatch, merge_group); `GITHUB_TOKEN` missing or empty; head repository
     differs from the base repository (fork PR). Otherwise upsert with the marker
     `<!-- pickle-spec-report:<key> -->` as the first line. `key` =
     `--comment-key` ?? `${GITHUB_WORKFLOW}/${GITHUB_JOB}` plus `/shard-<i>-of-<n>` when
     the run records a shard (D3). One comment per key, updated on reruns.
     Print `GITHUB comment created|updated <html_url>` on success.
   - Exit code: `0` when the summary was written and the comment was created, updated,
     or skipped; `0` with a `::warning::Pickle Spec could not update the PR comment: …`
     line when the API fails (reporting never fails the job); `2` only for usage errors
     (unknown run, invalid flags) or when `GITHUB_STEP_SUMMARY` is set but cannot be written.
4. Dependency injection: `runReportCommand(input, deps = { fetch, env: process.env, readFile, appendFile, stdout, stderr })`
   so unit tests pass fakes. No module mocking.

**Evidence**:

- Unit `packages/cli/tests/unit/ci/github-environment.test.ts`: PR number from a
  `pull_request` event file; push event → no PR; fork detection (different
  `full_name`, null `head.repo`); default `GITHUB_API_URL`; GHES URL kept.
- Unit `packages/cli/tests/unit/ci/github-api.test.ts` with a fake `fetch` that records
  requests and serves `new Response(JSON.stringify(...), { headers: { link } })`:
  creates when no marked comment exists; updates the marked comment on page 2 (pagination
  via `Link`); ignores a comment that quotes the marker not at the start; 403 → skipped;
  401 → failed with the token redacted from the message; requests go to the GHES base URL
  when set; the `Authorization` header is present and the token appears in no outcome text.
- Unit `packages/cli/tests/unit/ci/github-report.test.ts`: appends (not replaces) to an
  existing summary file; prints to stdout without `GITHUB_STEP_SUMMARY`; skips comment
  quietly for each skip reason with exit 0; marker key includes shard coordinates; a
  canary secret in a failure message and the `GITHUB_TOKEN` value appear in neither the
  summary nor the comment body.
- Integration (in `ci-reporting.test.ts`): after a failing run, start a `Bun.serve` stub
  on a random port implementing the three endpoints; run
  `pickle report github --comment` with `GITHUB_ACTIONS=true`, `GITHUB_API_URL=<stub>`,
  `GITHUB_TOKEN=<canary>`, `GITHUB_EVENT_NAME=pull_request`, `GITHUB_EVENT_PATH=<event.json>`,
  `GITHUB_STEP_SUMMARY=<tmp file with existing content>`, `GITHUB_REPOSITORY=acme/app`.
  Assert exit 0, the summary file keeps its earlier content and gains the report, the stub
  received one POST; a second invocation sends one PATCH to the same comment; the
  `pickle run` exit code of the failing run is still 1.

### Step 7: `pickle init --ci gitlab` and the GitHub workflow update (D4)

1. `ci-workflow.ts`: `CiProvider = 'github' | 'gitlab'`, `gitlabPipelinePath = '.gitlab-ci.yml'`,
   `gitlabPipeline({ modelKeyNames })` returning the pipeline from
   `recipes/gitlab-ci.mdx` (same jobs, image, `before_script`, cache keys and policies,
   `artifacts.reports.junit`, `after_script`), plus a header comment like the GitHub one
   and `--output markdown=pickle-results/summary.md`. Model keys are **not** written into
   the file (GitLab passes masked CI/CD variables); the next steps name them.
   `initializeCiWorkflow(cwd, report, provider)` picks path and template; never overwrite.
   Provider-specific next steps: GitLab variables path (Settings → CI/CD → Variables),
   add `.pickle-cache/` to `.gitignore`, run a pipeline with `PICKLE_ADAPTIVE=true`, and
   the shared `cacheSteps` wording without "Actions →".
2. `command-program.ts`: `oneOf('--ci', ['github', 'gitlab'] as const)`, help text
   "also write a CI workflow: github or gitlab"; `InitCommandInput.ci?: CiProvider`.
3. GitHub workflow (D4): give the upload step `id: results`, then add
   ```yaml
   - name: Report Pickle Spec results
     if: always()
     run: bunx pickle report github --report-url "${{ steps.results.outputs.artifact-url }}"
   ```
   and a commented block showing `--comment` with `env: GITHUB_TOKEN: ${{ github.token }}`
   and the `pull-requests: write` permission it needs. Also add
   `--output markdown=pickle-results/summary.md` to the run step. Keep
   `permissions: contents: read`.
4. Tests in `ci-workflow.test.ts`: a GitLab variant that parses with `Bun.YAML.parse` into a
   zod schema (`stages`, `.pickle` template with `image`, `before_script`, `artifacts.reports.junit`;
   `pickle` and `pickle-adaptive` jobs with `extends`, `rules`, `cache.policy` `pull` /
   `pull-push`, `script` containing `--cache-only` only in `pickle`); never overwrites an
   existing `.gitlab-ci.yml`; contains no secret value; next steps name the model variable.
   Update the GitHub test's expected step list for the report step and assert the
   `if: always()`. `command-program.test.ts`: `init --ci gitlab` parses; `--ci bitbucket`
   is rejected.

**Evidence**: `bun run --cwd packages/cli test:unit` passes.

### Step 8: Docs, public claims, and roadmap

- `apps/docs/content/docs/reference/cli.mdx`: rows for `report github [run-id]` and
  `merge <archives...>`; `--ci github|gitlab`; a "Report in CI" section (flags, the
  environment variables read, skip reasons, exit codes); `markdown` in output formats.
- `guides/results.mdx`: `markdown` output; "Merge shard archives" with the rejection
  rules and that the merged run is imported with a new ID.
- `guides/ci.mdx`: the report step, job summary, opt-in PR comment (permission,
  token from `github.token`, fork PRs skipped, one comment per job key), and
  `init --ci gitlab`.
- `recipes/github-actions.mdx`: replace "A pull request summary … is planned and not
  available" with the real behavior; extend the shard workflow with a `merge` job
  (`needs: specifications`, `if: ${{ !cancelled() }}`, `actions/download-artifact@v4`
  with `pattern: pickle-results-*`, `pickle merge … --output html=… --output archive=…`,
  upload, then `pickle report github --comment`); keep the exit codes table unchanged and
  add a note that `pickle report` and `pickle merge` do not fail on test failures.
  Add `markdown` to the outputs and the new `failure-kind` behavior from Step 1.
- `recipes/gitlab-ci.mdx`: "Generate the pipeline with `pickle init --ci gitlab`", keep
  the explanation; state that GitLab merge request comments are not supported.
- `apps/docs/src/app/(home)/security/page.tsx`: add to `outboundRequests`:
  "GitHub's REST API, only when you run `pickle report github --comment` in GitHub
  Actions on a pull request, using the `GITHUB_TOKEN` from the job environment. The
  token is never stored." Update the dated header comment.
- `apps/docs/src/app/(home)/compare/page.tsx:128`: update the CI row only after the
  feature is merged (claims gate).
- `ROADMAP.md`: an entry under UX5 or the plan 004 section: C6 shipped, with gaps
  (hosted GitHub and GitLab runs not executed; GitLab MR comments not supported; exit
  code 3 deferred to C14).
- `.factory/plans/README.md`: add row 007 and mark plan 003 P2 as replaced by 007.

**Evidence**: `bun run --cwd apps/docs verify:content` and `bun run docs:build` exit 0.

### Step 9: Final verification

Run `bun run lint`, `bun run typecheck`, `bun run test`,
`bun run --cwd packages/cli test:integration`. Then, by hand in a temp project with the
deterministic fixture: `pickle run --output markdown=summary.md` and read the file;
`GITHUB_STEP_SUMMARY=/tmp/s.md pickle report github` and read the file; parse the
generated `.gitlab-ci.yml` and `.github/workflows/pickle.yml` with `Bun.YAML.parse`.
Record in the docs "Verification" paragraphs exactly what ran and what did not (hosted
GitHub Actions and GitLab were not run unless they were).

## Test plan (summary)

| Area                  | File                                                                                | Cases                                                                                                                          |
| --------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Replay classification | `packages/runner/tests/unit/execution-cache/lifecycle/replay-fallback.test.ts`      | cache-only assertion failure and infrastructure error → hit, no `failureKind`, no `replay-diverged`; divergence test unchanged |
| Markdown              | `packages/runner/tests/unit/exports/outputs/markdown.test.ts`                       | counts, tallies, failure wording, caps, truncation, injection, redaction, multi-profile                                        |
| Export wiring         | `packages/runner/tests/unit/exports/test-run-exports.test.ts`                       | `markdown` output written atomically                                                                                           |
| D3 fields             | `packages/runner/tests/unit/exports/archive/{round-trip,versioned-archive}.test.ts` | round-trip, mismatch rejection, old archives                                                                                   |
| Merge                 | `packages/runner/tests/unit/exports/archive/merge.test.ts`                          | union totals, every error code, artifact prefixes, schema version                                                              |
| Sharding              | `packages/spec/tests/unit/selection/selection.test.ts`                              | `@ignore` in shard 1; union equals unsharded                                                                                   |
| GitHub                | `packages/cli/tests/unit/ci/*.test.ts`                                              | environment, API (fake fetch), command behavior                                                                                |
| CLI parsing           | `packages/cli/tests/unit/command-program.test.ts`, `run/output-arguments.test.ts`   | `merge`, `report github`, `--ci gitlab`, `markdown=`                                                                           |
| CI files              | `packages/cli/tests/unit/configuration/ci-workflow.test.ts`                         | GitLab YAML parses; GitHub report step                                                                                         |
| End to end            | `packages/cli/tests/integration/run/ci-reporting.test.ts`                           | 3 shards merge to unsharded totals; report against a stub GitHub API; run exit code unchanged                                  |

## Done criteria

- [ ] Under `--cache-only`, a complete Replay whose assertion fails is reported with
      `cache-outcome=hit` and no `failure-kind`; real divergence still reports
      `failure-kind=cache-miss`.
- [ ] `pickle run|export|merge --output markdown=<path>` writes a redacted summary.
- [ ] `pickle report github` appends to `$GITHUB_STEP_SUMMARY`; with `--comment` it
      creates then updates exactly one comment per key against a stub API; it skips
      quietly (exit 0) on fork PRs, missing token, and non-PR events; the token value
      appears in no file, output, or comment.
- [ ] Merging three shard archives (one Scenario `@ignore`, one failing) gives the same
      result identities, per-state counts, and run state as the unsharded run; named
      errors for duplicates and mismatches.
- [ ] `pickle init --ci gitlab` writes `.gitlab-ci.yml` that `Bun.YAML.parse` accepts and
      never overwrites an existing file.
- [ ] `pickle run` exit codes are unchanged (`0/1/2/130`).
- [ ] No new dependency in any `package.json`; `bun.lock` unchanged.
- [ ] `bun run lint`, `bun run typecheck`, `bun run test`, and
      `bun run --cwd packages/cli test:integration` exit 0; docs build passes.
- [ ] Docs, `/security` outbound list, compare page row, `ROADMAP.md`, and
      `.factory/plans/README.md` updated.

## STOP conditions

- An owner decision (D1–D3) is unanswered when its step starts. Steps 1, 2, and 7
  (GitLab part) do not depend on them and can proceed.
- The Step 1 fix changes the outcome of any existing cache test other than the label
  (state, session count, Adaptive fallback, cache writes). That would mean Replay
  semantics differ from this plan's reading; report with the failing test.
- Any part needs a new dependency (Octokit, a YAML or markdown library).
- A secret value or the `GITHUB_TOKEN` value appears in a summary, comment, error, or
  file in any test, and the redactor cannot remove it without changing
  `mcp-redaction.ts` behavior that C3 owns.
- C3 has landed or is landing setup Scenarios that run in every shard: the merge
  `duplicate-result` rule would reject real CI merges. Pause Step 5 and agree a rule with
  the coordinator (for example, setup results keep a shard-qualified identity).
- C3 has changed `run-started` or `sharding.ts` in a conflicting way.
- The fake-API tests pass but the GitHub REST endpoints, `Link` pagination, or the
  required permission differ from current GitHub documentation in a way that changes the
  command's contract.
- Making merged totals equal unsharded totals requires changing shard balancing beyond
  the `@ignore` rule.

## Estimate

| Step                                 | Size    | Agent days    |
| ------------------------------------ | ------- | ------------- |
| 1 Replay classification fix          | S       | 0.5           |
| 2 Markdown format                    | M       | 1             |
| 3 D3 fields                          | S       | 0.5           |
| 4 `@ignore` in shard 1               | S       | 0.25          |
| 5 Merge (runner + CLI + integration) | M       | 1.5–2         |
| 6 `report github`                    | M       | 1.5–2         |
| 7 GitLab init + workflow update      | S       | 0.5           |
| 8–9 Docs and verification            | S–M     | 1             |
| **Total**                            | **M–L** | **about 6–8** |

## Files likely to change

Runner: `packages/runner/src/execution-cache/scenario/replay-scenario-cache.ts`,
`packages/runner/src/exports/{markdown-summary.ts (new),outputs.ts,test-run-exports.ts}`,
`packages/runner/src/exports/archive/{archive-merge.ts (new),archive-validation.ts}`,
`packages/runner/src/results/{test-run-store.ts,store/test-run-store-types.ts,store/persisted-test-run.ts,schema/run-event-schema.ts,schema/test-result-schema.ts}`,
`packages/runner/src/execution/contracts/run-event-types.ts`, `packages/runner/index.ts`,
tests under `packages/runner/tests/unit/{execution-cache/lifecycle,exports/outputs,exports/archive}/`.

Spec: `packages/spec/src/selection/sharding.ts`, `packages/spec/tests/unit/selection/selection.test.ts`.

CLI: `packages/cli/src/{cli.ts,command-program.ts,command-inputs.ts}`,
`packages/cli/src/run/{run-outputs.ts,run-archive-commands.ts,run-merge-command.ts (new),execute-run.ts}`,
`packages/cli/src/ci/{github-environment.ts,github-api.ts,github-report.ts} (new)`,
`packages/cli/src/configuration/{ci-workflow.ts,project-init.ts}`,
`packages/cli/src/studio/studio-history.ts`,
tests: `packages/cli/tests/unit/{command-program.test.ts,run/output-arguments.test.ts,configuration/ci-workflow.test.ts,ci/*.test.ts (new)}`,
`packages/cli/tests/integration/run/ci-reporting.test.ts (new)`.

Studio (optional): `packages/studio/src/features/history/history.contracts.ts`.

Docs and claims: `apps/docs/content/docs/reference/cli.mdx`,
`apps/docs/content/docs/guides/{ci.mdx,results.mdx}`,
`apps/docs/content/docs/recipes/{github-actions.mdx,gitlab-ci.mdx}`,
`apps/docs/src/app/(home)/security/page.tsx`, `apps/docs/src/app/(home)/compare/page.tsx`,
`ROADMAP.md`, `.factory/plans/README.md`.

Not touched: `packages/web`, `packages/mobile`, `packages/cli/src/configuration/config.ts`
(config schema), `packages/cli/src/mcp/mcp-redaction.ts` (imported only), runner
scheduling (`packages/runner/src/execution/run-scenarios.ts`), `bun.lock`.

## Maintenance notes

- Plan 004 C2 (hand-off reasons) will rework `replay-scenario-cache.ts`. Keep Step 1's
  test; C2 must preserve "assertion failure in a complete Replay is not a cache miss".
- If C5 adds timing-balanced sharding from committed timing data, merge needs no change;
  the `@ignore` rule in `selectShard` must survive.
- If C14 adds exit code 3, `pickle report` and `pickle merge` keep their own codes;
  only `pickle run` changes.
- A future `report gitlab` (merge request note) can reuse `formatMarkdownSummary` and
  the injected-fetch pattern; it is not planned here.
- Reviewers should scrutinize: markdown escaping and redaction, the comment marker
  match (start-of-body only), the fork and permission skips, that no code path sends the
  token outside the `Authorization` header, and that `pickle run` has no GitHub code path.
