# Plan 008: Step-level hand-off with named reasons, cache write outcomes, and reviewed repairs (C2)

> **Executor instructions**: Deliver the outcome within scope. Adapt routine details to
> current code, preserve the protected contracts, and run the acceptance checks. Fix
> task-caused failures and recheck. Escalate only the STOP conditions. Build the steps in
> order; Steps 1–4 are runner-only and must be green on `packages/runner` before Step 5
> touches `packages/web`. Do not edit `.factory/plans/README.md` (the coordinator owns it).
>
> **Drift check**: `git diff --stat 55641c1 -- packages/runner/src/execution packages/runner/src/execution-cache packages/runner/src/results packages/runner/src/exports/outputs.ts packages/web/src/execution-cache packages/mobile/src packages/cli/src/mcp packages/studio/src/features/runs/result packages/studio/src/features/glossary apps/docs/content/docs/guides`
> and `git status --short`. Commit `55641c1` is `9f4d54c` plus the coordinator's baseline
> snapshot (plans 006 C3 and 007 C6 built, other in-progress work). Treat all of it as
> baseline. A **parallel C9 (visual comparison) build** may touch Studio's result
> inspector, runner artifacts, and the web adapter's step execution; keep edits in
> `result-inspector.tsx`, `result-evidence-panels.tsx`, `web-cache-session.ts`, and
> `web-cache-instructions.ts` additive and small.

## Status

- **Priority**: P0 (plan 004 C2; replaces plan 003 milestone P4 "Guarded repair")
- **Effort**: M–L (about 6–8 agent-days)
- **Risk**: MED–HIGH. Changes when a cached web step hands off to the model, and when a
  healed Execution cache entry is written. Protected contract 2 (never report Replay
  after inference) and contract 3 (healing must not weaken assertions or pass an
  application regression) are directly in play.
- **Depends on**: none hard. Builds on 006 (secret handles; hand-off text must keep names
  only) and 007 Step 1 (`resolveOpenedReplay`: a clean `--cache-only` Replay whose
  assertion fails is a cache hit with no `cache-miss`; keep that test).
- **Category**: direction → executable slice of plan 004 C2
- **Planned at**: commit `55641c1`, 2026-12-06 (clean tree)
- **Build**: Steps 1–9 built uncommitted on `55641c1` with D1 and D2 defaults; D3 and D4
  stay owner decisions. A handed-off step reports only its Adaptive actions; the failed
  cached action is replaced, and the stop is recorded in `replayStop`.

## Owner decisions (recommended defaults first)

Only decisions that change an observable contract are listed. The build uses the
recommended defaults for D1 and D2. D3 and D4 are **not built**.

- **D1. Repairs need review before they become the cached path (cache write behavior).**
  **Recommended (built):** when a run that started from a cache entry hands off a
  _cached_ step (resumed or restarted) and then passes, the runner does **not** replace
  the entry. It records `cacheWrite: 'unconfirmed'` and a readable `repair` diff on the
  attempt; the existing entry stays and keeps being replayed. A reviewer accepts the
  repair with an existing, explicit action: `pickle run --refresh-cache` for the
  Scenario, or a locator edit in Studio's **Plan** view (lease-guarded publication,
  `savePlan`). A run that hands off and then fails records `cacheWrite: 'kept'` and writes
  nothing. Today a healed run publishes over the entry without review (mobile restart
  path; web "not applicable" path), and a failed healed run can publish a shorter prefix.
  _Alternative:_ keep auto-publication and only label it (`saved`) with the diff. That
  fails the P4 bar "requires review before it becomes the cached path".
- **D2. Web resumes the failing cached interaction step on the current page.**
  **Recommended (built):** under the default `prefer-cache` policy a cached
  context/action step whose target is missing or ambiguous, whose action fails, or whose
  end-state wait fails, is handed to Adaptive. It resumes **the same step on the current
  page** when no non-idempotent operation (`click`, `type`) already ran in that step and
  the failing operation did not run; otherwise it **restarts** the Scenario in a fresh
  Adaptive session (the existing mobile path). Outcome (assertion) steps never hand off:
  a failing cached assertion stays a failure. `--cache-only` never hands off and fails with
  the named reason. This changes today's documented web behavior ("If Replay of a step
  already executed instructions and then failed, the attempt fails",
  `guides/replay.mdx`), so a Scenario that failed on a stale locator can now pass in
  Adaptive mode (and is reported as Adaptive, with the reason).
- **D3. Accept a recorded repair in one click (not built).** Storing the repair
  candidate so Studio can publish it without re-running needs a new stored record (cache
  database table or plan-store revision with `origin: capture`). That is a storage format
  change. Recommended: follow-up after C1, reusing the plan-revision `capture` origin and
  the validation review (`packages/cli/src/studio/execution-plan-validation`).
- **D4. Emit `viewport-changed` from the web adapter (not built).** The web cache key
  (`webTargetConfigurationFingerprint`) and payload do not record a viewport, and the web
  options have no viewport setting, so the adapter cannot detect a change. Recording it
  needs an adapter cache schema version bump (one-time invalidation). Recommended: bundle
  it with C1's schema bump. The reason stays in the closed set; the runner records it when
  an adapter reports it.

No run, event, or result schema version is bumped. All new data is optional (see
"Compatibility").

## Why this matters

When a cached web step stops matching, Pickle Spec either fails the Scenario (stale
locator) or silently rebuilds the cache, and the `replay-diverged` event says neither
_why_ nor _what was written_. Users cannot tell an application regression from a changed
locator, and a healed cache can replace a reviewed path with no one looking. C2 makes the
hand-off precise (resume the failing step on the current page when that is safe), names
the reason, records the cache write outcome per Scenario, shows the expected outcome for
any failed step, and keeps a human in the loop before a repair becomes the cached path.

## Acceptance evidence (from plan 004 C2 and plan 003 P4; all required)

1. Runner unit tests per reason: `target-not-found`, `ambiguous-target`, `action-failed`,
   `end-state-mismatch`, `viewport-changed`, `missing-entry`, `invalid-entry`, `gap`,
   `retry`, each recorded on the attempt (and on `replay-diverged` where one is emitted).
2. Integration (CLI, scripted fake web automation, no model): a 5-step Scenario is cached;
   step 3's locator then changes. Steps 1–2 replay (`Click the cached locator`), step 3 is
   handed to the agent (`resolved`), steps 4–5 continue in Adaptive, `inferenceCount > 0`,
   `replayStop.reason === 'target-not-found'`, `replayStop.stepIndex === 2`,
   `handoff === 'resumed'`, `cacheOutcome === 'partial-hit'`, `cacheWrite === 'unconfirmed'`,
   the cache entry is unchanged, and JUnit carries `replay-stop-reason` and `cache-write`.
   The agent's observe prompt for step 3 lists the two replayed steps and nothing else.
3. P4 bars: only cached interaction steps hand off (a failing cached assertion fails with
   no hand-off); a passing repair is not written (`unconfirmed`); a failing repair writes
   nothing (`kept`); the repair diff is recorded; `--cache-only` never hands off.
4. Studio shows the reason, the hand-off mode, the cache write, and the repair diff
   (unit tests; the E2E suite needs Google Chrome, which is not installed: do not change
   the Playwright channel).
5. "Why it failed" shows the expected outcome for a failed action step from
   `remainingOutcomeSteps`.
6. No secret value in any new field: hand-off prompt, `remainingOutcomeSteps`, `repair`.

## Current state (verified at `55641c1`)

### Where divergence is detected and emitted

- Adapters flag divergence per step with `StepExecution.replayDiverged?: boolean`
  (`packages/runner/src/execution/contracts/execution-target-types.ts:31`) or per
  Scenario with `ScenarioExecution.replayDiverged` (scenario sessions, mobile).
- Step sessions: `advanceGapStep` in
  `packages/runner/src/execution/scenario/scenario-step-session.ts` re-runs the same step
  with `evaluation: 'adaptive'` on the **same session** when Replay returns
  `replayDiverged` and the policy is not `cache-only` (`reseatGap`), so later steps are
  Adaptive (`evaluationAt`). This is already "resume on the current page"; the adapter
  just rarely asks for it (below).
- `recordStepExecution` in `scenario-target-session.ts:~78` sets
  `progress.replayDiverged`, fails the attempt, and stops on a diverged execution that was
  not re-run (cache-only, scenario sessions).
- `packages/runner/src/execution-cache/scenario/replay-scenario-cache.ts`:
  `resolveOpenedReplay` decides the outcome: clean complete Replay → hit (007 Step 1 rule
  for `cache-only`); `cache-only` divergence → `finishDivergedReplayHit` (`hit`,
  `failureKind: 'cache-miss'`, `replay-diverged`); mixed-Replay scenario-session
  divergence → same; `!mixedReplay` divergence → `startReplayFallback` (restart in a new
  Adaptive attempt: `replay-diverged` then `adaptive-fallback-started` on the next
  attempt); a step-session hand-off → `recordPartialReplayDivergence` (both events on the
  same attempt) then `finalizeAdaptiveRun(startedFrom: 'entry')`.
- `adaptive-scenario-cache.ts:finishPublishedDivergence` emits `replay-diverged` for a
  published entry that diverges after a lease wait.
- Missing or unusable entries never emit `replay-diverged`: `run-scenario-cache.ts:
runCachedScenario` (no entry, or unparsable entry → `store.delete`, `cache-miss`),
  `replay-scenario-cache.ts:denyUnusablePrefix` (invalid prefix → `store.delete`;
  incomplete prefix under `cache-only` or `!mixedReplay` → miss).
- Event contract: `packages/runner/src/execution/contracts/run-event-types.ts:101`
  (`replay-diverged { cacheKey, scope }`); schema
  `packages/runner/src/results/schema/run-event-schema.ts` builds cache events with
  non-strict `z.object` (unknown keys are stripped by older readers, not rejected); the
  public projection `public-run-events.ts:publicCacheEvent` copies only `type`,
  `cacheKey`, `scope`. `scope.stepIndex` already exists (optional) and is not set today.

### What the web adapter flags today

- `packages/web/src/execution-cache/web-cache-session.ts:executeReplayStep` sets
  `replayDiverged: true` only when the cached step is **not applicable**
  (`validInstructionsForStep` / `instructionCoversStepSecrets` fail; nothing ran).
- A cached operation that fails (`DirectWebInstructionExecutor.executeDirect` in
  `web-cache-instructions.ts`) returns a plain failure: locator not attached →
  `{ success: false, actualState: 'not found' }` from `direct-browser.ts:
executeLocatorInstruction`; a thrown Playwright/Stagehand error → `failure(...)`.
  So a stale locator **fails the Scenario** in Replay with `cacheOutcome: 'hit'`.
  `packages/web/tests/unit/execution-cache/lifecycle/replay.test.ts` ("flags Replay
  divergence so the runner controls fallback and cache-only") pins that.
- The executor is shared by Replay and Adaptive in one session and tracks `navigated`,
  so an Adaptive step after Replay continues on the current page without re-navigating.
- `locatorFor` uses `.first()` when `nth` is unset, so Playwright strict-mode
  ambiguity cannot happen through the direct path; ambiguity can only surface as an
  error message from an action.
- Adaptive prompts: `observeInstruction(step)` (`web-step.ts`); secret handles reach the
  model only as `%NAME%` through `secretPrompt` (006).
- Restart (fresh session from step 1) exists only for `!mixedReplay` adapters (mobile,
  `packages/mobile/src/execution-cache/mobile-execution-cache.ts:16`). Mobile reports
  divergence without a reason (`agent-device-gateway.ts:divergentScenarioExecution`).

### Cache writes today

- `adaptive-cache-finalization.ts:finalizeAdaptiveRun` → `publishThenFinishAdaptive`
  publishes the sealed prefix whenever it is publishable and the result is `passed` **or
  `failed`** (`canPublish`), with or without a lease, then emits `cache-written`. There is
  no distinction between a first write, an extension of a gap, and a repair that replaces
  cached steps. Nothing records "kept", "unconfirmed", "evicted", or "unchanged".
- Lease publication (`local-execution-cache-coordination.ts`, test
  `lease-publication.test.ts`) and Studio's `savePlan`
  (`packages/cli/src/studio/studio-execution-plans.ts:721`) are the existing guarded
  publication paths. Studio's **Plan** view is the existing human review surface for the
  cached path (`guides/execution-plans.mdx`). The plan-revision model with validation
  receipts and activation exists in the runner but is not wired into runs (no
  `purpose: 'active'` producer), so it is not a review path a repair can use today.

### Results, exports, MCP, Studio

- `ScenarioAttempt` (`contracts/test-result-types.ts`) has `cacheOutcome`,
  `prefixStepCount`, `failureKind`; schema `test-result-schema.ts:scenarioAttemptSchema`
  is a non-strict `z.object` (older readers strip unknown keys). Projections that copy
  fields explicitly: `results/public/public-result-data.ts:projectAttempt` (must add new
  fields or they are dropped from exports and history).
- JUnit: `exports/outputs.ts:caseProperties` (`cache-outcome`, `failure-kind`, …).
- MCP: `packages/cli/src/mcp/mcp-runs.ts:testResultOverview` copies fields explicitly.
- Studio: `features/runs/result/replay-divergence.ts` pairs `replay-diverged` with
  `adaptive-fallback-started` and renders `replay-divergence-explainer.tsx` (no reason);
  `failure-summary.ts` shows "Expected outcome" only when the failed step is itself an
  outcome step (its doc comment states later outcome steps are not recorded);
  `result-evidence-panels.tsx` shows Cache outcome; `glossary/display-glossary.ts` holds
  all wording.

## Design (target contracts; all optional, additive)

```ts
// packages/runner/src/execution-cache/execution-cache.ts
export const replayStopReasons = [
  'target-not-found', 'ambiguous-target', 'action-failed', 'end-state-mismatch',
  'viewport-changed', 'missing-entry', 'invalid-entry', 'gap', 'retry',
] as const
export const cacheWriteOutcomes = [
  'saved', 'kept', 'unconfirmed', 'evicted', 'unchanged', 'not-written',
] as const

// StepExecution (adapter → runner), set together with replayDiverged
replayStopReason?: ReplayStopReason
replayHandoff?: 'resume' | 'restart'          // default 'resume' for step sessions
// StepExecutionContext (runner → adapter) on the handed-off step only
handoff?: { reason: ReplayStopReason; replayedSteps: readonly string[] }
// ScenarioAttempt
replayStop?: { reason: ReplayStopReason; stepIndex?: number; handoff?: 'resumed' | 'restarted' | 'none' }
cacheWrite?: CacheWriteOutcome                 // final attempt of a cached Scenario
remainingOutcomeSteps?: Array<{ index: number; keyword: string; text: string }>
repair?: { steps: Array<{ index: number; cached: string[]; repaired: string[] }> }
// replay-diverged event
reason?: ReplayStopReason                     // and scope.stepIndex
// ExecutionCacheAdapter (optional hook for the readable diff)
describeSteps?(payload, steps: readonly ScenarioStep[]): readonly ExecutionPlanStepDisplay[]
```

**Reason mapping (closed set).**

| Reason               | Runner condition / adapter mapping                                                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `target-not-found`   | Web: cached locator never attached (`actualState: 'not found'`)                                                                                        |
| `ambiguous-target`   | Web: action error matches strict-mode / "resolved to N elements"                                                                                       |
| `action-failed`      | Web: cached operation failed after the target was found; default when an adapter flags divergence without a reason (mobile)                            |
| `end-state-mismatch` | Web: a cached `wait-for` in an interaction step did not reach its state                                                                                |
| `viewport-changed`   | Adapter-reported only (D4); no current adapter emits it                                                                                                |
| `missing-entry`      | No entry for the key (Adaptive miss or `cache-only` miss)                                                                                              |
| `invalid-entry`      | Entry unparsable or its prefix invalid (runner deletes it; no `stepIndex`), or a cached web step not applicable to its Gherkin step (with `stepIndex`) |
| `gap`                | Mixed Replay reached the end of a shorter prefix (planned hand-off), or an incomplete prefix was refused (`cache-only`, `!mixedReplay`)                |
| `retry`              | An Adaptive attempt that re-ran the Scenario after an earlier attempt's Replay stopped (restart path and its retries)                                  |

**Hand-off (`replayStop.handoff`).** `resumed`: Adaptive continued from `stepIndex` in the
same attempt and session. `restarted`: the attempt ended and the next attempt re-ran the
Scenario in a fresh Adaptive session. `none`: no Adaptive (cache-only, or the policy
failed the attempt).

**Cache write (`cacheWrite`, final attempt).** `saved`: this run emitted `cache-written`.
`unconfirmed`: a passing repair was not written and awaits review (D1). `kept`: Replay
stopped and the entry it used stays as-is (failed repair, cache-only divergence, or a
gap whose extension was not written). `evicted`: the runner deleted an invalid entry and
nothing replaced it. `unchanged`: complete Replay hit (whatever the Scenario state).
`not-written`: no entry was used and nothing was written (miss that failed, uncacheable,
refresh that did not publish, lease lost). Derived in one place,
`finishRun` → `withCacheWrite`, from this Scenario's events and final attempt, unless
finalization set it explicitly (`unconfirmed`, `kept` for repairs).

**Repair rule (D1).** A repair is an Adaptive finalization for a run that started from an
entry and stopped _inside_ the cached prefix (`replayedStepCount < prefix.stepCount`), or
any restart after divergence. Finalization never publishes a repair: passed + publishable
→ `unconfirmed` with `repair` diff (no lease `complete`, so concurrent waiters re-evaluate
instead of reusing a terminal outcome); otherwise the existing unpublished paths
(`finishUnpublishedAdaptive`) with `cacheWrite: 'kept'`. The gap extension (stop reason
`gap` at `prefix.stepCount`) is not a repair and publishes as today.

**Compatibility.** Every new field is optional. Event and attempt schemas are non-strict
`z.object`s, so older Pickle versions strip the fields and still read new runs and
archives; no new event type is added; no schema version changes; the Execution cache
payload format is unchanged (no adapter cache schema bump). Archive validation compares
materialized results with the manifest from the same version, so it stays consistent as
long as fields are set before each `scenario-finished` event is appended (the attempt is
annotated at creation, or the final attempt before `finishRun`).

## Commands you will need

| Purpose         | Command                                                                                       | Expected    |
| --------------- | --------------------------------------------------------------------------------------------- | ----------- |
| Runner tests    | `bun run --cwd packages/runner test`                                                          | pass        |
| One runner file | `bun run --cwd packages/runner test tests/unit/execution-cache/lifecycle/replay-stop.test.ts` | pass        |
| Web tests       | `bun run --cwd packages/web test`                                                             | pass        |
| CLI unit        | `bun run --cwd packages/cli test:unit`                                                        | pass        |
| CLI integration | `bun run --cwd packages/cli test:integration`                                                 | pass        |
| Studio tests    | `bun run --cwd packages/studio test`                                                          | pass        |
| Docs content    | `bun run --cwd apps/docs verify:content`                                                      | exit 0      |
| Root gates      | `bun run lint`, `bun run typecheck`, `bun run test`                                           | exit 0      |
| Format fixes    | `bun run format`                                                                              | files fixed |

(The Studio and CLI E2E suites launch Playwright's `chrome` channel; Google Chrome is not
installed on the build machine. Do not run or re-point them.)

## Implementation rules relevant to this plan

- Bun only; no new dependencies. Domain terms: Replay, Adaptive mode, Adaptive fallback,
  Execution cache, Cache outcome, Scenario attempt (`CONTEXT.md`).
- Lint rules: no module mocking, no `unknown` parameters, no SCREAMING_SNAKE_CASE, no
  non-null assertions, `complexity` limits (split helpers), one class per file.
- Never report Replay after inference: any attempt with a hand-off is `executionMode:
'adaptive'` (existing `progress.adaptiveEvaluated`).
- Names only: hand-off text passes through `secretPrompt`; `remainingOutcomeSteps` use
  template steps (`templateStepAt`), like recorded step results; the repair diff uses the
  web plan projector (input literals redacted, secrets shown as `<secret:NAME>`) and is
  dropped when `serializedContainsRuntimeValue` finds a bound value in it.

## Scope

**In scope**: runner contracts, step/scenario session stop recording, orchestrator
reasons, repair gate, cache write derivation, remaining outcome steps, JUnit properties,
public projections; web classification, resume/restart request, hand-off prompt, step
description hook; mobile default reason via the runner; MCP overview fields; Studio
reason/hand-off/cache write/diff/expected outcome; docs (`guides/replay.mdx`,
`guides/results.mdx`, `guides/execution-plans.mdx` note).

**Out of scope**: D3 (stored repair candidates, one-click accept), D4 (viewport in the
cache key), C1 cache portability and CI read-only mode, markdown summary changes (007
owns it; JUnit/JSON carry the new data), `pickle run` exit codes, the terminal reporter's
layout, plan-revision activation.

## Steps

### Step 1: Runner contracts and schemas

Add `replayStopReasons`, `cacheWriteOutcomes`, their types and zod enums
(`run-schema-primitives.ts`), the `StepExecution`/`ScenarioExecution`/`StepExecutionContext`
fields, the `ScenarioAttempt` fields, `replay-diverged.reason`, and the optional
`describeSteps` hook. Extend `scenarioAttemptSchema`, the `replay-diverged` event schema
(split it out of `cacheEventSchemas`), `projectAttempt`, and `publicCacheEvent`. Export
the new names from `packages/runner/index.ts`.
**Evidence**: schema round-trip test (new fields survive; an event without them parses;
an older-reader simulation with the previous schema strips them).

### Step 2: Record where and why Replay stopped

- `AttemptProgress.replayStop`. `advanceGapStep`: on a diverged Replay step record
  `{reason: execution.replayStopReason ?? 'action-failed', stepIndex}` with
  `handoff: 'resumed'` (reseat and re-run with `context.handoff` = reason plus runtime
  `keyword text` of steps `0..stepIndex-1`), `'none'` under `cache-only`, or leave the
  attempt to stop when the adapter asks `replayHandoff: 'restart'` (record
  `handoff: 'restarted'`). Record `gap` when Adaptive starts at a nonzero
  `prefix.stepCount` with no earlier stop. `recordStepExecution`: `replayStop ??=` for
  diverged executions that were not re-run (scenario sessions: `handoff: 'none'`).
- `finishAttempt`: copy `replayStop`; compute `remainingOutcomeSteps` (template outcome
  steps after the last recorded step) for `failed`, `infrastructure-error`, `cancelled`.
- `replay-scenario-cache.ts`: pass `reason` and `scope.stepIndex` on every
  `replay-diverged`; route a step-session restart request to `startReplayFallback`;
  patch the diverged attempt to `handoff: 'restarted'` before its `scenario-finished`;
  annotate entry-level stops (`missing-entry`, `invalid-entry`, `gap`) on misses and
  cache-only misses; annotate restart attempts with `retry` (thread an optional
  `attemptReplayStop` through `runCoordinatedAdaptive` → `runCachedAttempts`).
  Same for `adaptive-scenario-cache.ts:finishPublishedDivergence`.
  **Evidence**: `tests/unit/execution-cache/lifecycle/replay-stop.test.ts`, one test per
  reason, plus remaining outcome steps.

### Step 3: Repair gate and cache write outcome

- `FinalizeAdaptiveRunInput.repairOf?: { adapterPayload, requiredVariables }`. Set it in
  `runReplayCacheHit` when `replay.replayedStepCount < prefix.stepCount`, and in
  `startReplayFallback` (through `runCoordinatedAdaptive`). In `finalizeAdaptiveRun`,
  repairs follow the rule above; compute `repair` with `describeSteps` on both payloads
  for steps whose operations differ.
- `finishRun`: `withCacheWrite(input, events, result)` when the Scenario used an
  Execution cache and the final attempt has no `cacheWrite`.
- Update tests that pinned auto-publication of a healed run
  (`replay-fallback.test.ts` mixed-session event list; `prefix-and-scenario-sessions`
  where applicable) to the new `unconfirmed` / `kept` behavior; no other outcome
  (state, attempts, sessions) may change.
  **Evidence**: unit tests for `saved`, `kept`, `unconfirmed` (with diff), `evicted`,
  `unchanged`, `not-written`; the entry bytes stay identical after a passing repair.

### Step 4: Exports and MCP

JUnit `caseProperties`: `cache-write`, `replay-stop-reason` (final attempt). MCP
`testResultOverview`: `cacheWrite`, `replayStopReason`, `handoff`.
**Evidence**: JUnit unit test; `mcp-runs` unit test (or the existing MCP test file).

### Step 5: Web adapter

- `web-cache-instructions.ts`: for `cached` origin, classify a failed locator operation
  or `wait-for` (`target-not-found`, `ambiguous-target`, `action-failed`,
  `end-state-mismatch`) and decide `replayHandoff` (`resume` unless a `click`/`type`
  already ran in the step, or the failing `click`/`type` may have run). Navigation
  failures stay plain failures.
- `web-cache-session.ts:executeReplayStep`: interaction steps with a classified failure
  return `replayDiverged: true`; outcome steps return the plain failure (strip the
  fields). "Not applicable" → `invalid-entry`.
- `web-cache-adaptive-session.ts`: when `context.handoff` is set, append a short
  "Replay already completed these steps on the current page; do not repeat them" list to
  the observe instruction, through `secretPrompt`.
- `web-execution-cache.ts` / `web-adapter.ts`: `describeSteps` via
  `projectWebExecutionPlan`.
- Update `lifecycle/replay.test.ts` to the D2 behavior; add `lifecycle/handoff.test.ts`
  (resume, restart after a click ran, assertion never hands off, cache-only, prompt
  contents with a secret handle).
  **Evidence**: `bun run --cwd packages/web test`.

### Step 6: CLI integration (acceptance evidence 2)

`packages/cli/tests/integration/run/step-handoff.test.ts` with a `pickle.extensions.ts`
fake web automation (pattern: `tests/integration/sessions/session-fixture.ts`): run 1
records five `click`/`visible` steps; run 2 with step 3's old selector missing.
Assert the evidence list above from `--reporter ndjson`, a `--output junit=…` file, the
fake's observe log, and the cache entry bytes (`pickle cache inspect` digest or
`openLocalExecutionCache().inspect()` `payloadDigest` unchanged).

### Step 7: Studio

- `display-glossary.ts`: `replayStopReasonLabel`, `cacheWriteLabel`, glossary term
  `cache-write`.
- `replay-divergence.ts`: carry `reason` (event, else attempt), `handoff`, `cacheWrite`,
  and `repair` into the explanation; explainer renders a "Why Replay stopped" line, the
  cache write, and the diff (cached vs repaired operations per step) with "Review before
  it becomes the cached path: run with Cache refresh or edit the Plan".
- `result-evidence-panels.tsx`: "Cache write" and "Replay stopped" metadata rows.
- `failure-summary.ts` / `why-it-failed.tsx`: expected outcome from
  `remainingOutcomeSteps` when the failed step is not an outcome step; show the stop
  reason when the attempt has one but no fallback explanation.
  **Evidence**: unit tests in `packages/studio/tests/unit/runs/result/` and
  `tests/unit/glossary/`.

### Step 8: Docs

`guides/replay.mdx` (divergence section rewritten: reasons, resume vs restart, review of
repairs, cache write outcomes), `guides/results.mdx` (new fields and JUnit properties),
`guides/execution-plans.mdx` (accepting a repair). Run `verify:content`.

### Step 9: Final verification

Root gates and the focused suites in "Commands". Review the full diff once.

## Test plan (summary)

| Area        | File                                                                         | Cases                                                                         |
| ----------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Reasons     | `packages/runner/tests/unit/execution-cache/lifecycle/replay-stop.test.ts`   | nine reasons, `stepIndex`, `handoff`, event `reason`, remaining outcome steps |
| Cache write | `packages/runner/tests/unit/execution-cache/lifecycle/cache-write.test.ts`   | six outcomes, repair diff, entry unchanged, no publish on failed repair       |
| Schemas     | `packages/runner/tests/unit/results/…`                                       | round-trip and strip by old schema                                            |
| JUnit       | `packages/runner/tests/unit/exports/…`                                       | `cache-write`, `replay-stop-reason`                                           |
| Web         | `packages/web/tests/unit/execution-cache/lifecycle/{replay,handoff}.test.ts` | resume, restart, assertion, cache-only, prompt                                |
| CLI         | `packages/cli/tests/integration/run/step-handoff.test.ts`                    | 3-of-5 acceptance                                                             |
| Studio      | `packages/studio/tests/unit/runs/result/*`, `glossary/*`                     | reason, write, diff, expected outcome                                         |

## Done criteria

- [ ] All acceptance evidence above passes.
- [ ] `--cache-only` behavior unchanged except the added reason, `stepIndex`, and
      `cacheWrite` (007 Step 1 test unchanged).
- [ ] No schema version bump; no new event type; no new dependency; cache payload format
      unchanged.
- [ ] `bun run lint`, `bun run typecheck`, `bun run test`, and the focused suites pass.

## STOP conditions

- A new field would be rejected by a strict schema in a reader that ships today (event,
  attempt, archive, Studio contract), or a schema version bump becomes necessary.
- Resuming on the current page cannot be made safe for an adapter (repeated
  non-idempotent effects): use restart for that adapter and report it. For web this plan
  already restricts resume to steps with no completed `click`/`type`.
- The repair gate changes an existing test's state, attempt count, or session count for a
  run that is **not** a repair (only cache-write expectations may change).
- Any secret value appears in a hand-off prompt, `remainingOutcomeSteps`, `repair`, an
  event, JUnit, or MCP output.
- A requirement needs D3 or D4 (stored repair candidates, viewport in the cache key).

## Maintenance notes

- C1 (portable cache) must keep repairs out of committed entries: CI read-only mode
  should report a passing repair as `unconfirmed` too, never write it.
- When D3 lands, `repair` on the attempt is the display; the stored candidate is the
  source of truth. Do not grow `repair` into a payload copy.
- `viewport-changed` becomes reachable only with D4; keep the runner test.
- Reviewers should scrutinize: the resume safety rule in `web-cache-instructions.ts`, the
  repair rule in `adaptive-cache-finalization.ts`, and the secret-handle handling of the
  hand-off prompt.
