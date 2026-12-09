# Plan 011: Explore a running app and propose reviewed Specifications from findings (C7)

> **Executor instructions**: Deliver the outcome within scope. Adapt routine details to
> current code, preserve the protected contracts, and run the acceptance checks. Fix
> task-caused failures and recheck. Escalate only the STOP conditions. Build the steps in
> order; Steps 1–3 (runner contracts, web explorer, CLI command) are the core that every
> later step depends on. Do not edit `.factory/plans/README.md`; the coordinator owns it.
>
> **Drift check**: `git diff --stat 8956dac -- packages/runner/src/results packages/runner/src/execution/contracts packages/web/src/adapter/automation packages/cli/src packages/studio/src/features/runs packages/studio/src/features/documents packages/studio/src/server apps/docs/content/docs ROADMAP.md`
> and `git status --short`. Commit `8956dac` is `9f4d54c` plus the coordinator's baseline
> snapshot (plans 006–009 and 003 P3 built). Treat all of it as baseline. A **parallel P6
> build (suite health metrics)** may touch Studio overview, navigation, and run-history
> code. Keep edits to `run-detail.tsx`, `runs.tsx`, `run.contracts.ts`, `run.schemas.ts`,
> `test-run-index.ts`, and `studio-latest-results.ts` small and additive.

## Status

- **Priority**: P1 (plan 004 C7; replaces plan 003 milestone P7)
- **Effort**: L (about 6–8 agent-days)
- **Risk**: MED. A new top-level command that calls the model in a loop against a live
  application, one additive optional field on three persisted records, one optional
  `WebAutomation` method, and a new Studio action that starts a Test run from an unsaved
  proposal. No existing flag, exit code, or stored format changes meaning.
- **Depends on**: 006 (sessions, secret handles), 003 P0 UX5 (review-before-write
  proposals). Both are in the baseline.
- **Category**: direction → executable slice of plan 004 C7
- **Planned at**: commit `8956dac`, 2026-12-06 (clean tree)

## Owner decisions (recommended defaults first)

The build uses the recommended defaults for D2, D3, and D5. D1, D4, and D6 are **not
built**; adding them later is additive.

- **D1. `--changed-since <ref>` (not built).** A git diff names files, not screens. Pickle
  Spec has no map from source files to routes or flows, so "limit exploration to areas
  related to changed files" is not feasible from the diff alone, and C5 (which owns a shared
  changed-files resolver) is not built. **Recommended:** after C5 lands, accept the flag and
  pass the changed paths (names only, capped at 50, no file content) to the explorer as a
  _focus hint_, documented as a hint, never as a limit. The paths are then model input and
  must be listed on `/security`. _Alternative:_ a project-supplied map from globs to start
  paths in config (a config schema change).
- **D2. Non-local targets (built).** `pickle explore` refuses a base URL whose host is not
  loopback (`localhost`, `*.localhost`, `127.0.0.0/8`, `::1`) and exits 2, unless the
  caller passes `--allow-remote`. `pickle run` has **no** existing confirmation for remote
  base URLs (verified: no host check in `packages/cli/src/run` or `packages/web/src`), so
  this is a new, explore-only guard. With `--allow-remote` the action guard also blocks
  form submissions (D3). _Alternative:_ an interactive confirmation prompt; it breaks
  non-interactive use and agents.
- **D3. Action guard (built).** Before the explorer runs an action it checks the observed
  action (description, method, selector, and the instruction text). On every target it
  blocks irreversible intents: delete, remove, destroy, pay, purchase, buy, checkout,
  place order, transfer, unsubscribe, deactivate, close account, sign out, log out. On a
  remote target it also blocks submissions: the `press` method with Enter, and clicks
  whose text says submit, save, send, confirm, post, publish, create, or update. A blocked
  action is recorded as a blocked step and reported back to the model; it never runs. An
  action that leaves the base URL origin is undone by navigating back to the base URL. This
  is a best-effort text guard, documented as such. _Alternative:_ a configurable allow and
  deny list in config (config schema change).
- **D4. Start exploration from Studio or MCP (not built).** Each exploration spends model
  calls, so it starts only from the CLI. MCP gets a read-only `get_exploration_findings`
  tool. **Recommended:** a later Studio "Explore" action behind the same confirmation and
  budget display.
- **D5. Exit code (built).** A completed exploration exits **0** even with findings:
  findings are unconfirmed suspicions until a proposed Scenario fails. 1 means the
  exploration could not run (infrastructure error, setup failed), 2 a usage or
  configuration error (including D2), 130 an interrupt. _Alternative:_ a
  `--fail-on-findings` flag for CI (additive, later).
- **D6. Bug bash (not built).** e2e runs parallel explores and confirms each finding. Here
  a single exploration runs, and confirmation is one action per finding in Studio.
  Recommended follow-up: `pickle explore --parallel n` plus a "Confirm all" action.

## Why this matters

Pickle Spec turns written Specifications into executed checks, but it cannot look at a
running application and say what is wrong. e2e's `explore` does. C7 adds `pickle explore`:
the agent drives the app with no Specification, records severity-rated findings with steps
to reproduce and screenshots as a normal persisted Test run, and each finding can become a
**proposed** Specification through the existing review-before-write flow. A finding is
_confirmed_ only when its proposed Scenario fails on the current app, and nothing is written
to the project until a person accepts the proposal.

## Acceptance evidence (all required; no real model, no network)

1. **CLI integration** (`packages/cli/tests/integration/explore/explore.test.ts`): a
   `Bun.serve` fixture shop has a planted bug (adding the notebook twice shows "1 item").
   A temp project's `pickle.extensions.ts` provides a scripted `webAutomationFactory`
   whose `exploreTurn` and actions talk to the fixture over HTTP. `pickle explore "cart"`
   (subprocess) exits 0, prints the finding and the model call count, and persists a run
   whose manifest has `exploration.role === 'explore'` and whose exploration attempt
   carries the finding with severity, steps to reproduce, and a screenshot step that has
   an artifact on disk. The project's `features/` directory is unchanged.
2. Same test: proposing a Specification for the finding through
   `SpecificationWorkspace.propose` (the code behind `POST /api/documents/propose`) with
   the built-in author and a fake model returns a draft and **writes nothing**. A
   confirmation run of the unsaved proposal fails on the fixture, and the finding's status
   becomes `confirmed`. Accepting through `SpecificationWorkspace.write({ create: true })`
   (the code behind `PUT /api/documents`) writes the Feature file.
3. Same test: a non-loopback base URL is refused with exit 2 unless `--allow-remote`.
4. **Web unit tests** for the loop: findings validated with zod (an invalid turn is a
   recorded failed step, not a crash), deduplication, max steps, timeout, cancellation,
   inference count, guard blocking (local and remote rules), and origin return.
5. **Runner unit tests**: the new optional fields round-trip through the event, attempt,
   and manifest schemas and the public projections; records without them still parse; the
   run index exposes `exploration` on summaries.
6. **Studio tests**: the Findings view renders severity, steps, screenshot link, and status;
   the propose route returns a preview and writes nothing; `POST /api/runs` forwards a
   `confirmFinding` request; the run detail shows the Findings section only for an
   exploration run.
7. **Redaction**: findings and exploration events never contain a resolved secret value,
   a captured session cookie or localStorage value, or a configured model key (unit test
   with canaries).

## Current state (verified at `8956dac`)

### Stagehand 4.0.1 (`node_modules/.bun/@browserbasehq+stagehand@4.0.1/.../dist/index.d.mts:4917`)

`class Stagehand` exposes `act(instruction | Action)`, `observe(instruction?)`,
`extract(instruction, schema, options)`, `metrics()`, `experimentalBatch`, and `close()`.
**There is no `agent()` API** in 4.0.1. The exploration loop is therefore Pickle Spec's
own, built from `extract` (structured output with a zod schema), `observe`, and `act`.
`extract` options include `timeout` and `ignoreLocators`
(`StagehandClientExtractOptions`).

### Web adapter

- `WebAutomation` (`packages/web/src/adapter/automation/web-automation.ts`) already has
  `navigate`, `observe`, `act`, `verify`, `screenshot`, `summarizeTarget?` (location),
  `importSessionState?`, `close`. Implementations: `StagehandAutomation`
  (`stagehand-automation.ts`) and any extension `webAutomationFactory`
  (`packages/cli/src/extensions/extensions.ts:13`). `verify` and `compileAssertion` already
  use `stagehand.extract` with a zod schema; that is the pattern for a structured
  exploration turn.
- `stagehandFactory` (`stagehand-factory.ts`) launches the browser; `createWebAdapter`
  defaults to it when no extension factory is given.
- Inference counting: adaptive operations call `onInference()` once per `observe`/`verify`
  (`web-adaptive-operations.ts:observeOnce`).
- The built-in author (`packages/web/src/authoring/web-authoring-model.ts`) proves one
  `extract` call per proposal.

### Runs and storage

- `RunEventPayload` (`packages/runner/src/execution/contracts/run-event-types.ts`) is a
  closed union. `run-started.run` already grew optional fields (`shard`, `mergedFrom`).
  The schemas (`results/schema/run-event-schema.ts`, `test-result-schema.ts`) use
  non-strict `z.object`, so older readers **strip** unknown keys instead of rejecting.
- Events are projected through `recordableRunEventPayloadData` before they are appended
  (`results/store/persisted-test-run.ts:appendPersistedEvent`), and that projection copies
  fields explicitly (`results/public/public-run-events.ts:publicRunStartedEvent`,
  `public-result-data.ts:projectAttempt`). New fields must be added there or they are
  dropped before persistence.
- `TestRunManifest` metadata comes from `CreateTestRunOptions` (`test-run-store.ts:create`,
  `open` re-reads it from `run-started`). The SQLite run index
  (`results/store/test-run-index.ts`, `indexSchemaVersion = 5`) is a rebuildable cache.
- Evidence persistence `on-failure` drops screenshots of passed attempts
  (`test-run-evidence.ts:shouldPersistEvidence`); a run created with
  `evidencePersistence: 'always'` keeps them.
- Archives (`exports/archive.ts`) carry the manifest, events, and only artifacts referenced
  by results or events. A sidecar file in the run directory would not travel.
- Sessions are run-scoped (`execution/sessions/session-registry.ts`); a setup Scenario
  runs through `runScenarios` with a shared registry, and a dependent restores with
  `registry.acquire(...).open()` then `automation.importSessionState(parseWebSessionState(...))`
  (`packages/web/src/adapter/session/web-session.ts:310`). Setup lookup:
  `setupSelectionsFor(names, allSpecifications)` (`packages/spec/src/sessions/required-setups.ts`).
- Secret handles: `resolveRunSecretHandles` → `createSecretEventRedactor`
  (`packages/cli/src/run/project-run/secret-handles.ts`). MCP adds an output-side guard
  (`packages/cli/src/mcp/mcp-redaction.ts:projectSecretValues`).

### Proposals (review before write)

- `SpecificationWorkspace.propose` (`packages/studio/src/features/documents/documents.ts:305`)
  calls the authoring gateway, forces `@pickle:state:draft` on new files, and returns
  `{ source, diff }` without writing. `PUT /api/documents` with `create: true` writes after
  review (`new-specification-dialog.tsx:write`). The built-in author validates with
  `pickle check` rules (`packages/cli/src/authoring/built-in-author.ts:validateProposal`).
- Runs read Specifications from disk only (`project-run/inputs.ts:loadProjectSpecifications`);
  draft Features run only when `selection.states` includes `draft`
  (`project-run/selection.ts:requireSelections`).

### Studio

- Run detail: `packages/studio/src/features/runs/run-detail.tsx` (header, metadata,
  `RunResults`). Snapshots are parsed with `testRunManifestSchema`
  (`run.schemas.ts`), so a new manifest field must be in the schema to reach the UI.
- Latest results per Scenario: `packages/cli/src/studio/studio-latest-results.ts`.
- `POST /api/runs` (`run.routes.ts:startRun`) validates `studioRunRequestSchema` and calls
  the CLI's `studioRunGateway` (`packages/cli/src/studio/studio-command.ts`).

## Design

### Run marker (runner, additive)

```ts
export interface TestRunExploration {
  role: "explore" | "confirm";
  /** Confirmation runs: the exploration run and finding they confirm. */
  runId?: string;
  findingId?: string;
}
```

Optional on `run-started.run.exploration`, `TestRunManifest.exploration`,
`CreateTestRunOptions.exploration`, and `TestRunSummary.exploration` (new index column
`exploration TEXT`, index schema version 5 → 6 so existing indexes rebuild). **Health
metrics exclude a run when `exploration` is set** (manifest or summary). Older readers
strip the field and see an ordinary run.

### Exploration record (runner, additive)

One Test result per exploration: specification `{ name: 'Exploration', uri: 'pickle:explore' }`,
scenario `{ id: 'explore-<hash of goal>', name: 'Explore: <goal>' }`. Each explorer step is
a `TestStepResult` (keyword `When`, type `action`, text = the action, screenshot artifact).
The findings live on the attempt as an optional `exploration` record, so they travel in the
manifest, events, JSON export, and archives with no new file or event type:

```ts
interface ExplorationRecord {
  version: 1;
  goal?: string;
  baseUrl: string; // origin + path, no credentials, query, or fragment
  stopReason: "agent-done" | "max-steps" | "timeout" | "cancelled" | "error";
  maxSteps: number;
  timeoutMs: number;
  session?: string;
  findings: ExplorationFinding[];
}
interface ExplorationFinding {
  id: string; // 'f1', 'f2', … stable within the run
  title: string;
  severity: "critical" | "high" | "medium" | "low";
  expected: string;
  actual: string;
  url?: string;
  stepsToReproduce: string[]; // "Open /", then each action that ran before the finding
  stepIndex: number; // the step whose screenshot shows it
}
```

Validated with zod (`explorationRecordSchema`), redacted before it is recorded.

### Explorer loop (web)

- New optional `WebAutomation.exploreTurn?(request, signal): Promise<unknown>`. Stagehand
  implements it with one `extract` call and a flat zod schema (page summary, up to five
  findings, `done`, `nextAction`). The loop validates the result with
  `explorationTurnSchema`; anything else is a failed step.
- `exploreWebApplication({ automation, baseUrl, goal, maxSteps, timeoutMs, signal, guard,
screenshotDirectory, onStep })`: navigate, then per step: `exploreTurn` (1 inference) →
  record new findings (deduplicated by normalized title) → stop on `done` → `observe`
  the next action (1 inference) → guard → `act` → screenshot → origin check. Bounded by
  `maxSteps` (default 20), `timeoutMs` (default 300 000), and the abort signal; at most
  2 × max steps model calls. The model sees: the goal, the base URL origin and path, the
  page (through Stagehand), and the list of previous actions and blocked actions. Never a
  secret value, session state, or file content.

### CLI

`pickle explore [goal] --profile <id> [--session <name>] [--max-steps n] [--timeout ms]
[--allow-remote] [--headed] [--config] [--extensions]`. `--profile` may be omitted when the
project has exactly one web profile. Flow: load config with stored secrets → resolve the
web profile → D2 guard → create the run (`exploration: { role: 'explore' }`,
`evidencePersistence: 'always'`) → when `--session`, run that session's setup Scenario as a
normal result in the same run (shared registry) and restore its state into the explorer →
run the loop, appending `scenario-started`, `step-started`/`step-finished`,
`inference-count-updated`, and `scenario-finished` → print findings, the model call count,
and the Studio hint. Writes nothing to the project.

### Proposals and confirmation

- Studio `POST /api/explorations/:runId/findings/:findingId/propose` → builds a request
  text from the finding (`findingProposalRequest` in the runner, so Studio and tests share
  it) → `documents.propose` with the configured author. Same review-before-write flow as
  "Describe it": the response is a preview; nothing is written.
- `POST /api/runs` accepts `confirmFinding: { runId, findingId, uri, source }`. The CLI
  gateway starts a **normal Test run** with the unsaved proposal added in memory
  (`ProjectRunOptions.inlineSpecifications`), selected alone (plus its session setup), all
  states allowed, and `exploration: { role: 'confirm', runId, findingId }`.
- `GET /api/explorations/:runId` returns the record plus, per finding, the latest finished
  confirmation run: `confirmed` when every result of the proposal's Specification failed
  and every setup passed, `not-reproduced` when they passed, otherwise `inconclusive`.
  Derived on read; the finalized exploration run is never modified.
- Accept = the existing `PUT /api/documents` with `create: true`.

### Studio Findings view

In the run detail of an exploration run: a "Findings" section above the results with each
finding's severity badge, title, expected and actual, steps to reproduce, a link to the
step screenshot, its confirmation status, and **Propose Specification**. The proposal
dialog shows the diff and path, **Run to confirm** (starts the confirmation run and links
to it), and **Accept proposal** (writes). Runs list rows show an "Exploration" or
"Confirmation" badge. Confirmation run details link back to the finding.

### MCP

`get_exploration_findings { runId }` returns the record and statuses through the existing
MCP redactor. `list_runs` includes `exploration` on summaries.

## Commands you will need

| Purpose         | Command                                       | Expected |
| --------------- | --------------------------------------------- | -------- |
| Lint            | `bun run lint`                                | exit 0   |
| Typecheck       | `bun run typecheck`                           | exit 0   |
| Tests           | `bun run test`                                | exit 0   |
| Web             | `bun run --cwd packages/web test`             | pass     |
| CLI integration | `bun run --cwd packages/cli test:integration` | pass     |
| Studio          | `bun run --cwd packages/studio test`          | pass     |
| Docs            | `bun run --cwd apps/docs verify:content`      | exit 0   |

## Implementation rules relevant to this plan

- Bun only; no new dependencies. No module mocking (the anti-slop lint forbids it): fakes
  are injected (`webAutomationFactory`, `createModel`, Studio gateways).
- No real model and no network in tests; the fixture app is `Bun.serve` on loopback.
  Do not change the E2E suite's `chrome` channel.
- Every model-facing string passes names, never values; findings and events are redacted
  before they are persisted.
- Do not read `.env` files.

## Scope

In: `packages/runner` (marker, record, schemas, projections, index), `packages/web`
(explorer loop, guard, Stagehand `exploreTurn`, exports), `packages/cli` (command,
exploration run, confirmation runs, Studio gateways, MCP tool, latest-results exclusion),
`packages/studio` (routes, schemas, Findings view, proposal dialog, run badges), docs
(guide, CLI reference, `/security`, `ROADMAP.md`, short skill mention).

Out: D1, D4, D6; mobile exploration (web only; a mobile profile is refused with a clear
message); changes to `pickle run` flags or exit codes.

## Steps

1. Runner: `TestRunExploration`, `ExplorationRecord` types and zod schemas; add to
   run-started, manifest, attempt, summary, index (v6), public projections, store
   create/open/materialize; `findingProposalRequest`; unit tests.
2. Web: `exploration-turn.ts` (schema, prompt), `exploration-guard.ts`,
   `web-exploration.ts` (loop), `StagehandAutomation.exploreTurn`, exports; unit tests.
3. CLI: `explore/` (target and guard, redaction, exploration run, command), command
   definition and `CliActions.explore`; unit tests.
4. CLI: `inlineSpecifications` and `exploration` in `ProjectRunOptions`;
   `startFindingConfirmationRun`; Studio exploration gateway (record + statuses);
   `studioRunGateway` handles `confirmFinding`; latest results skip exploration runs; MCP
   tool.
5. Studio: contracts, schemas, routes, Findings view and proposal dialog, run detail and
   runs badges; unit and API tests.
6. CLI integration test with the planted-bug fixture (evidence 1–3).
7. Docs and roadmap.

## STOP conditions

- Any path where a secret value, session cookie, or localStorage value reaches the model,
  a persisted event, the findings record, an export, or MCP.
- A needed change to an existing flag, exit code, stored format meaning, or public API
  beyond additive optional fields.
- A new dependency.

## Follow-up (2026-12-06): D1 and D4 built

The owner approved D1 and D4; both are built with the recommended designs. D6 is
still not built.

- **D1 `--changed-since <ref>`.** `packages/cli/src/explore/changed-paths.ts` is
  one small resolver (for C5 to absorb). It validates the ref (rejects a leading
  `-`, whitespace, control characters, over 256 characters), then runs git through
  `Bun.spawn` with an argument array, no shell: `rev-parse --is-inside-work-tree`,
  `rev-parse --verify --quiet <ref>^{commit}`, `diff --name-only -z <ref>...HEAD`
  (committed since the merge base), `diff --name-only -z HEAD` (staged and
  unstaged), and `ls-files --others --exclude-standard --full-name -z` (untracked,
  not ignored). Paths are repository-root relative, sorted, deduplicated, and
  capped at 50 (`explorationFocusPathLimit` in `@pickle-spec/web`); content is
  never read. A bad ref, a project outside git, or a git failure exits 2 before
  the run is created. The paths reach the model as `focusPaths` on every turn
  request, rendered as a hint ("explore elsewhere too"). The exploration record
  gains optional `changedSince: { ref, pathCount }`; the paths are not stored.
  `/security` lists the paths as model input.
- **D4 Studio and MCP start.** `packages/cli/src/explore/exploration-start.ts`
  is the shared start: it runs `runExplorationRun` (the CLI path) with
  `allowRemote: false` and no override, bounds steps (1–100) and timeout
  (1 s–1 h), and claims a per-project exploration lock
  (`exploration-lock.ts`, a pid-owned file in local project storage) so one
  exploration runs at a time across processes. Studio: `POST /api/explorations`
  requires `confirm: true`, refuses while any Studio run is active (Studio
  serializes runs in the UI), streams through the run event hub, and cancels
  through `POST /api/runs/:id/cancel` (shared `activeRuns`). The Runs page has an
  **Explore…** dialog that states the maximum model calls (2 × steps) and keeps
  Start disabled until a confirmation checkbox is ticked; the run detail then
  shows progress and the Findings section. MCP: `start_exploration`
  (`mcp-exploration-tools.ts`, registered with one line) requires
  `confirm: true`, returns the run id, is tracked like `start_run` so `get_run`
  and `cancel_run` work, and its output passes the MCP redaction guard. Findings
  come from `get_exploration_findings`. Studio and MCP accept `changedSince`.
