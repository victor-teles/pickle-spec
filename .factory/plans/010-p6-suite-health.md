# Plan 010: Show suite health in Studio from persisted Test runs (P6 / F6)

> **Executor instructions**: Deliver the outcome within scope. Adapt routine details to
> current code, preserve the protected contracts, and run the acceptance checks. Fix
> task-caused failures and recheck. Escalate only the STOP conditions. Build the steps in
> order: Steps 1–2 are runner-only and must be green on `packages/runner` before Step 3
> touches `packages/studio` or `packages/cli`. Do not edit `.factory/plans/README.md`
> (the coordinator owns it).
>
> **Drift check**: `git diff --stat 6eb91e6 -- packages/runner/src/results packages/runner/index.ts packages/studio/src/features/history packages/studio/src/features/runs packages/cli/src/studio apps/docs/content/docs/guides ROADMAP.md docs/capability-status.md`
> and `git status --short`. Commit `6eb91e6` is `9f4d54c` plus the coordinator's baseline
> snapshot (plans 006–009 and 003 P3 built, other in-progress work). Treat all of it as
> baseline. A **parallel C7 build** (`pickle explore`, findings) may add a run kind, a
> findings artifact, and a Studio Findings view. Keep edits to Studio navigation
> (`studio-route.ts`, `studio-topbar.tsx`, `use-studio-navigation.ts`) and to run contracts
> (`TestRunManifest`, `TestRunSummary`, the run index) at **zero**: this plan needs none.

## Status

- **Priority**: P2 (plan 003 milestone P6; ROADMAP "Later capabilities" F6)
- **Effort**: M (about 3–4 agent-days)
- **Risk**: LOW–MED. Read-only over persisted runs. The risk is a misleading number:
  a wrong denominator, a merged shard run counted twice, or missing data rendered as 0.
- **Depends on**: none hard. Uses `isFlakyResult` (006/007), `mergedFrom`/`shard` on
  manifests (007), and the Cache outcome vocabulary (008 adds `cacheWrite`, not used here).
- **Category**: direction → executable slice of plan 003 P6
- **Planned at**: commit `6eb91e6`, 2026-12-06 (clean tree)
- **Build**: Steps 1–6 built uncommitted on `6eb91e6` with the recommended defaults for
  D1–D4. D5 (CLI/MCP surface) and D6 (revision filter, time window) are **not built**.

## Follow-up (2026-12-06)

The owner approved D5 and the revision part of D6; both are built. The time-range
window is not built.

- **D5:** read-only MCP tool `suite_health` (`packages/cli/src/mcp/mcp-suite-health.ts`,
  registered in `mcp-tools.ts`). Input `runs` (10/20/50, default 20), `suite`,
  `profile`, `revision`; output is the `SuiteHealth` object checked against
  `suiteHealthSchema` and passed through the MCP secret redactor.
- **D6 (revision only):** optional `revision` on `SuiteHealthQuery`,
  `GET /api/history/health?revision=`, a Studio **Revision** menu, and the MCP tool.
  With the filter set, the window holds the newest N finished runs whose manifest
  `applicationRevision` equals the value; runs without a revision are excluded. A
  merged run uses its own `applicationRevision` (`pickle merge` requires its shards to
  share one). `window.revisions` and `window.runsWithoutRevision` describe the same
  window without the revision filter, so the menu lists every revision it could switch
  to; the menu is disabled ("None recorded") when no run records one. Runs also carry
  `applicationRevision`. Without the parameter every figure is unchanged; the window
  only gains the revision list.

## Why this matters

Plan 003 Step 7 sets the P6 bar: "pass/flake rate, duration, cache hit rate, inference
count with stated denominators and missing data shown as missing". ROADMAP F6 adds
"measured cost where available". Today Studio shows one run at a time; a QA owner cannot
answer "is this suite getting flakier, slower, or more expensive?" without exporting
runs. Every number Pickle Spec needs is already in the persisted run manifests; it only
needs a definition, an aggregation, and an honest presentation that never turns
"not recorded" into 0.

## Owner decisions (recommended defaults first)

Only decisions that change an observable contract are listed.

- **D1. Placement: a "Suite health" section on the Runs page (built).** It sits between
  Active Runs and the run history, with its own Window, Suite and Target controls and a
  collapsed "Details" disclosure for per-Scenario and per-run figures. No new route, no
  top-bar entry, no change to `studio-route.ts` (keeps clear of the parallel C7 Findings
  view). _Alternative:_ a dedicated `/health` route with a top-bar area. Better for deep
  links; costs shared-navigation edits. Revisit after C7 lands.
- **D2. Window: the last N finished Test runs, N ∈ {10, 20, 50}, default 20 (built).**
  Runs are ordered by `finishedAt` (newest first). Unfinished runs are not counted.
  _Alternative:_ a time range (last 7/30 days). Not built: local history is sparse and
  irregular, so a time window often holds zero or one run. See D6.
- **D3. Imported and merged runs (built).** An imported run keeps its original ID and
  manifest (`archive-import.ts` writes the archive's manifest unchanged), and nothing
  marks it as imported, so it counts like a local run. A run whose ID appears in another
  counted run's `mergedFrom` is **excluded** (the merged run already holds its results);
  the window reports how many shard runs were folded this way. A shard run with no
  merged run in history counts as its own run and the window says how many such partial
  shard runs it holds.
- **D4. Measured cost: shown as "Not recorded" (built).** No run, attempt, event, or
  evidence field records tokens, model usage, or money. `SharedEvidenceCost`
  (`run-evidence-types.ts:249`) holds only `inferenceCount`. Recording token usage would
  be a run schema change across adapters; out of scope.
- **D5. CLI / MCP surface (not built).** The loader (`loadSuiteHealth`) is a public
  runner export, so `pickle health --json` or a read-only MCP tool `suite_health` would be
  ~40 lines each. Both add a public CLI command or MCP tool contract, which the repo
  `CLAUDE.md` says to ask before adding. **Recommended:** add the MCP tool first (agents
  benefit most), reusing `loadSuiteHealth` and the same query parameters.
- **D6. Revision filter and time window (not built).** Manifests record
  `applicationRevision` (often a resolved commit) but no branch. A revision filter would
  list many hashes and answer a different question (health of one build). **Recommended:**
  defer until pilots ask; the API takes extra query parameters additively.

## Metric definitions (the contract this plan implements)

Vocabulary: a **Test result** is one Scenario (or Examples row) on one execution target
profile in one Test run. An **attempt** is one try of a Test result (`attempts[]`).
**Executed results** are results whose state is `passed`, `failed` or
`infrastructure-error`; `skipped` and `cancelled` results are counted and shown, but
excluded from rates.

| Metric                   | Numerator                                                                                                | Denominator (always shown)                                                           | Missing when                |
| ------------------------ | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | --------------------------- |
| Pass rate                | executed results with state `passed` (flaky passes included)                                             | executed results                                                                     | 0 executed results          |
| Runs passed (secondary)  | counted runs whose state is `passed`                                                                     | counted runs whose state is `passed`, `failed` or `infrastructure-error`             | no such run                 |
| Flake rate               | executed results where `isFlakyResult(attempts, state)`                                                  | executed results                                                                     | 0 executed results          |
| Run duration             | median and p95 of `finishedAt − startedAt` per counted run                                               | counted runs                                                                         | 0 counted runs              |
| Scenario duration        | median and p95 of `TestResult.durationMs` (first attempt start → final attempt finish, retries included) | executed results                                                                     | 0 executed results          |
| Cache hit rate           | attempts with Cache outcome `hit` (complete Replay)                                                      | **cache lookups** = attempts with outcome `hit`, `partial-hit`, `miss` or `fallback` | 0 lookups                   |
| Partial hits (secondary) | attempts with `partial-hit`                                                                              | cache lookups                                                                        | 0 lookups                   |
| Inferences               | sum of `attempt.inferenceCount` over all attempts that record it (retries spend inferences too)          | attempts that record a count; per-run mean over runs with ≥1 recorded attempt        | no attempt records a count  |
| Measured cost            | —                                                                                                        | —                                                                                    | always ("Not recorded", D4) |

Cache exclusions, each shown as a count with its reason: `refresh` (the run bypassed the
cache on purpose), `uncacheable` (the attempt could not use the cache; the top reason is
`application-revision-missing`, i.e. no `applicationRevision`, which keeps the run
Adaptive-only), and attempts with **no** Cache outcome (adapter without Replay, authored
plan Replay, or older runs). Replay hits record `inferenceCount: 0`; that is a real 0 and
is shown as 0, while an attempt without the field is "not recorded".

**Found during the build (limits "not recorded"):** the store persists every
`scenario-finished` attempt through `recordableScenarioAttempt`
(`packages/runner/src/results/public/public-result-data.ts:279-290`), which writes
`inferenceCount ?? 0` and, for attempts without `planUse`, `cacheOutcome ?? 'uncacheable'`
(no reason). So for runs written by the current runner, inference count and Cache outcome
are always present: an adapter that does not count inferences reads as 0, and an adapter
without Replay reads as `uncacheable` "without a recorded reason". "Not recorded" occurs
only for older runs, imported archives from older versions, and authored-plan attempts
(no Cache outcome). Studio labels uncacheable attempts without a reason as such. Making
"no count" distinguishable from 0 needs a run schema change; out of scope (STOP
condition 1), listed under Maintenance notes.

Percentiles use the nearest-rank method on the ascending values (`p95 = values[ceil(0.95·n) − 1]`);
the median averages the two middle values for even n and is rounded to whole ms.

Filters: **Suite** keeps runs whose manifest `suite` equals the value (runs started without
a suite are excluded). **Target** keeps only that profile's Test results and drops runs
without any; the run state is then re-aggregated over the kept results with
`aggregateTestResultState`. Run duration stays the whole Test run's wall clock (a run's
targets share it).

Per-Scenario figures (in Details): key = specification URI + Scenario ID + Examples row +
profile. **Slowest** = top 5 by median executed duration. **Flakiest** = top 5 with ≥1
flaky result, by flaky ÷ executed, then flaky count. **Most inferences** = top 5 by total
recorded inferences (> 0). Per-run figures: one row per counted run.

## Current state (verified at `6eb91e6`)

- `packages/runner/src/results/store/test-run-store-types.ts` — `TestRunManifest`
  (`suite?`, `applicationRevision?`, `shard?`, `mergedFrom?`, `state`, `results`) and
  `TestRunSummary` (index row: `executionTargetProfileIds`, `suite?`, `finishedAt?`,
  `inferenceCount?` = sum of **final** attempts only, `cacheOutcomes?` as a set). The
  summary has no `shard`/`mergedFrom` and no per-result data, so health must read
  manifests.
- `packages/runner/src/results/test-run-store.ts` — `store.list()` (already loads every
  manifest to validate the index) and `store.open(id).materialize({ finished: false })`.
- `packages/cli/src/studio/studio-latest-results.ts` — the existing bounded scan pattern:
  list, keep finished, sort newest first, open up to 50 runs, report `truncated`. Copy it.
- `packages/runner/src/results/historical-durations.ts` — pure function over results
  plus a store-backed loader in one file. Same shape here.
- `packages/runner/src/execution/contracts/test-result-types.ts:160` — `isFlakyResult`:
  passed after a non-passing attempt that is not a session refresh.
- `packages/runner/src/results/store/test-run-materialization.ts` —
  `aggregateTestResultState` (empty → `skipped`).
- `packages/runner/src/execution-cache/execution-cache.ts:198-221` — Cache outcomes
  `hit | partial-hit | miss | refresh | fallback | uncacheable` and uncacheable reasons.
  `replay-scenario-cache.ts:66-86`: no `applicationRevision` → `uncacheable` +
  `application-revision-missing`. `run-scenario.ts:198-201`: adapters without a cache
  run with no Cache outcome.
- `packages/runner/src/exports/archive/archive-merge.ts:340-385` — merged run:
  `startedAt` = earliest shard start, `finishedAt` = latest shard finish, `mergedFrom` =
  shard run IDs; imported into local history by `pickle merge`.
- Studio: `features/history/history.contracts.ts` (`StudioHistoryGateway`),
  `history.routes.ts` (`GET /api/history/latest-results`), `history.schemas.ts` (zod
  schemas the client parses with `studioApi(path, schema)`),
  `features/runs/components/runs-dashboard.tsx` (Runs page composition),
  `hooks/use-runs-dashboard.ts` (`filterOptions.suites/profiles`), `run-format.ts`
  (`durationLabel`), `components/ui/*` (Mira primitives; the custom oxlint rule
  `studio-ui-primitives` bans raw `<table>`, `<button>`, etc. in product code).
- CLI: `packages/cli/src/studio/studio-history.ts` — `createStudioHistoryGateway`.
- `DESIGN.md`: dark-only; captions 11px uppercase; measurements in JetBrains Mono 12px;
  "Green means a spelled successful result. Red means a spelled failed state. Color never
  stands alone"; tables 36–40px rows; no nested cards, no gradients.

## Commands you will need

| Purpose         | Command                                                  | Expected                |
| --------------- | -------------------------------------------------------- | ----------------------- |
| Install         | `bun install`                                            | exit 0                  |
| Typecheck       | `bun run typecheck`                                      | exit 0                  |
| Lint            | `bun run lint`                                           | exit 0                  |
| All tests       | `bun run test`                                           | exit 0                  |
| Runner tests    | `bun run --cwd packages/runner test`                     | all pass                |
| Studio tests    | `bun run --cwd packages/studio test`                     | all pass (builds first) |
| CLI unit        | `bun run --cwd packages/cli test:unit tests/unit/studio` | all pass                |
| CLI integration | `bun run --cwd packages/cli test:integration`            | all pass                |
| Docs            | `bun run --cwd apps/docs verify:content`                 | exit 0                  |

The Studio E2E suite uses Playwright channel `chrome`, which is not installed here. Do
not change the channel; cover the UI with component tests.

## Implementation rules relevant to this plan

- Bun only. No new dependency (no chart library): bars are CSS widths on a `div`.
- No new storage, no index or manifest change. Read manifests through the store.
- `undefined` means "not recorded"; never default a missing number to 0. Rates are sent
  as `{ count, total }` and the UI computes the percentage, so the denominator is always
  available to render.
- Studio product code uses `components/ui/*` primitives (`Table`, `Button`, `Badge`,
  `Collapsible`, `DropdownMenu`). Name tables uniquely (`aria-label`): E2E tests select
  "Test run history", "Test results", "Scenarios" by name. Do not reuse the empty-state
  sentences "No Test runs have been recorded yet." or "No Test runs match these filters."
- Use domain words: Test run, Test result, Scenario, execution target profile ("Target" in
  UI), Cache outcome, Replay, Adaptive, inference.

## Scope

**In scope**:

- `packages/runner/src/results/suite-health.ts` (create): types, `suiteHealthFrom`,
  `loadSuiteHealth`, window sizes.
- `packages/runner/src/results/suite-health-schema.ts` (create): window sizes and the
  zod `suiteHealthSchema`, browser-safe so Studio's client can import them.
- `packages/runner/index.ts`, `packages/runner/schemas.ts` (exports).
- `packages/runner/tests/unit/results/suite-health.test.ts` (create).
- `packages/studio/src/features/history/history.contracts.ts` (optional `health?`),
  `history.routes.ts` (`GET /api/history/health`).
- `packages/studio/src/features/health/*` (create): model, hook, section component.
- `packages/studio/src/features/runs/components/runs-dashboard.tsx` (mount the section),
  `run-filters.tsx` (export `FilterMenu` for reuse).
- `packages/studio/tests/unit/health/*` (create), `tests/unit/server/server-health.test.ts` (create).
- `packages/cli/src/studio/studio-history.ts` (wire `health`),
  `packages/cli/tests/unit/studio/studio-suite-health.test.ts` (create).
- Docs: `apps/docs/content/docs/guides/studio.mdx` (section), `ROADMAP.md` F6,
  `docs/capability-status.md` (row).

**Out of scope**: `TestRunSummary`, the SQLite run index, manifest/event schemas, Studio
routing and top bar, new CLI commands or MCP tools (D5), token/cost recording (D4),
`.factory/plans/README.md`, the Playwright channel.

## Steps

### Step 1: Pure metric computation in the runner

Create `packages/runner/src/results/suite-health.ts` with:

```ts
export const suiteHealthWindowSizes = [10, 20, 50] as const;
export const defaultSuiteHealthWindowSize = 20;
export interface SuiteHealthQuery {
  runs?: SuiteHealthWindowSize;
  suite?: string;
  profile?: string;
}
export interface SuiteHealthRatio {
  count: number;
  total: number;
}
export interface SuiteHealthDistribution {
  count: number;
  medianMs?: number;
  p95Ms?: number;
}
export interface SuiteHealth {
  schemaVersion: 1;
  window;
  results;
  runs;
  duration;
  cache;
  inference;
  cost;
  scenarios;
  perRun;
}
export function suiteHealthFrom(manifests, options): SuiteHealth;
```

`suiteHealthFrom` filters (finished, suite, profile), drops runs listed in another
manifest's `mergedFrom`, sorts by `finishedAt` desc (tie: id), takes N, then computes the
table above. Export from `packages/runner/index.ts`.

**Evidence**: runner unit tests (Test plan) pass.

### Step 2: Store-backed loader

`loadSuiteHealth(store, query)` in the same file: `store.list()`, keep finished summaries
matching suite/profile, sort newest first, open manifests one by one until N runs that are
not folded into a loaded merged run are held, then keep loading runs that tie the last
`finishedAt` (a merged run can tie its last shard). Set `window.truncated` when matching
runs remain unloaded.

### Step 3: Studio API

Add `health?(query: SuiteHealthQuery): Promise<SuiteHealth>` to `StudioHistoryGateway`
(optional: other gateways keep compiling). Route `GET /api/history/health?runs=&suite=&profile=`:
400 for a `runs` value outside `suiteHealthWindowSizes`; 503 "Suite health is unavailable"
without a gateway. Add `suiteHealthSchema: z.ZodType<SuiteHealth>` to the runner's `./schemas` entry
(`suite-health-schema.ts`) so client code and tests share one schema.
Wire `health: (query) => loadSuiteHealth(store, query)` in the CLI gateway.

### Step 4: Presentation model

`features/health/suite-health-model.ts`: pure functions that turn `SuiteHealth` into tiles
`{ label, value, detail, missing?: string }`. A missing value renders "—" plus the reason
(for example "No executed Test results in this window", "No attempt used the Execution
cache: 4 had no application revision"). Percentages: one decimal.

### Step 5: Suite health section

`features/health/suite-health-section.tsx`, mounted in `runs-dashboard.tsx` after
`ActiveRuns`. Controls: Window (10/20/50), Suite, Target (`filterOptions` from the
dashboard). States: loading (skeleton with "Loading suite health"), unavailable/error
(message, no numbers), no counted runs (empty text naming the filters), data (tile grid +
"Details" collapsible with Slowest / Flakiest / Most inferences tables and a per-run table
with a neutral CSS duration bar). Refetch when the Runs index changes. Scenario names link
to the Scenario route when the project contains that Specification.

### Step 6: Docs

Studio guide section "Suite health" with the definitions table; ROADMAP F6 status line;
capability-status row.

## Test plan

- `packages/runner/tests/unit/results/suite-health.test.ts` (model after
  `tests/unit/results/compare.test.ts` fixtures):
  pass/flake denominators exclude skipped and cancelled; flaky uses `isFlakyResult`
  (session refresh is not flaky); run pass ratio excludes cancelled runs; durations
  median/p95 (odd, even, single value); cache hit rate counts only lookups and reports
  refresh / uncacheable (by reason) / not-recorded; inference sums all attempts and keeps
  "not recorded" separate from 0; zero runs → every metric missing; merged run folds its
  shards; standalone shard counted and reported; suite and profile filters (profile
  re-aggregates run state); window size and truncation; per-Scenario rankings; loader over
  a real store with a merged run tying its last shard.
- `packages/studio/tests/unit/server/server-health.test.ts`: seed persisted runs with
  `openTestRunStore`, start Studio with a history gateway backed by `loadSuiteHealth`,
  `GET /api/history/health` → parses with `suiteHealthSchema`, denominators match; bad
  `runs` → 400; gateway without `health` → 503.
- `packages/cli/tests/unit/studio/studio-suite-health.test.ts`: the CLI gateway's
  `health()` over seeded runs with filters.
- `packages/studio/tests/unit/health/*`: model tiles (missing reasons, never "0%" for a
  zero denominator); section renders data, empty, loading, and unavailable states with
  `renderToStaticMarkup`; Details tables render when open.

## Done criteria

- [ ] Each P6 metric is shown with its denominator; a zero denominator renders "—" and a reason.
- [ ] Measured cost renders "Not recorded".
- [ ] A merged run and its shards count once.
- [ ] `bun run lint`, `bun run typecheck`, `bun run test` exit 0.
- [ ] Runner, Studio, CLI integration tests and docs `verify:content` pass.
- [ ] No change to `studio-route.ts`, `TestRunSummary`, the run index, or run schemas.

## STOP conditions

- Computing a metric honestly needs a run/manifest schema change (for example, tokens) →
  report instead of adding fields.
- A chart or table needs a new dependency.
- The parallel C7 build changes `runs-dashboard.tsx` or `StudioHistoryGateway`
  incompatibly → reconcile additively; stop if a contract conflicts.

## Maintenance notes

- `TestRunSummary.inferenceCount` sums **final** attempts; health sums **all** attempts
  because retries spend inferences. The Runs table and Suite health can therefore differ
  for runs with retries; the docs state both.
- If a run kind is added (C7 explore), decide whether exploration runs count toward suite
  health; the default should exclude them (they are not suite executions).
- If token usage is recorded later, fill `cost` with `{ state: 'recorded', ... }` and keep
  "Not recorded" for older runs.
- Loading reads up to N manifests per request (≤ 50); `store.list()` already reads all
  manifests. If history grows large, cache per-run aggregates keyed by manifest mtime.
- The store's recordable projection fills `inferenceCount: 0` and
  `cacheOutcome: 'uncacheable'` for attempts that did not report them, so current runs
  cannot express "not counted". If an adapter needs that distinction, stop defaulting in
  `recordableScenarioAttempt` (a run schema decision) and suite health will show "—"
  automatically: it already treats an absent field as not recorded.
- Suite health has no explicit refresh control; it reloads when the Runs index reloads
  (a run finishes, an import, a retention deletion) and when filters change.
