# Plan 017: Step through a Test run from the terminal and pause it from Studio (C12)

> **Executor instructions**: Deliver the outcome within scope. Adapt routine details to
> current code, preserve the protected contracts, and run the acceptance checks. Escalate
> only the STOP conditions. Do not edit `.factory/plans/README.md` or `ROADMAP.md`; the
> coordinator owns both.
>
> **Drift check**: `git diff --stat e387e4a -- packages/runner/src/execution packages/cli/src/run packages/cli/src/studio packages/studio/src/features/runs packages/studio/src/features/specifications apps/docs/content/docs`
> and `git status --short`.

## Status

- **Priority**: P2 (plan 004, C12)
- **Effort**: M (about 1–2 agent-days)
- **Risk**: LOW–MED. One optional runner input (`stepGate`), one new `run` flag
  (`--step`), two new Studio routes and one Studio-only stream event. No persisted record,
  run event, exit code, or existing flag changes meaning.
- **Depends on**: nothing beyond the baseline `e387e4a`.
- **Planned at**: commit `e387e4a`, 2026-12-08 (clean tree)

## Why this matters

e2e offers `run --step`, trace and video modes. Pickle Spec has `--headed`, an evidence
policy, and a live Studio view, but no way to stop a run between steps and look at the
application. A developer who debugs a failing Scenario today must add sleeps or rerun
blindly. This plan adds one runner-level pause gate, used by `pickle run --step` in the
terminal and by a "Pause after step" control in Studio.

## Owner decisions

From the shared brief: no new dependencies, additive changes only, no exit code changes.
Defaults chosen in this plan (recommended first):

- **D1. One gate, checked before each step starts.** `StepGate.beforeStep(context, signal)`
  resolves when the step may start. "Pause after step" in Studio and "pause before each
  step" in the terminal are the same point: between two steps. A running step always
  finishes; the gate never interrupts it.
- **D2. Paused time is excluded from timeouts.** The step deadline starts after the gate
  opens. The Scenario deadline start is shifted forward by the time spent at the gate.
  Pausing never changes a result state. Attempt and Scenario durations stay wall-clock
  (they include the pause); step durations exclude it.
- **D3. Abort uses the existing cancellation.** Abort in the terminal aborts the run's
  `AbortController`, the same path as Ctrl-C: the waiting step resolves, the Scenario is
  recorded `cancelled`, and the command exits 130. Studio already has Cancel.
- **D4. `--step` scope and refusals (exit 2).** `--step` needs an interactive terminal:
  it refuses when stdin is not a TTY or `CI` is set (same `isContinuousIntegration` rule as
  the cache). It conflicts with `--watch` (commander conflict) and with
  `--concurrency` > 1. It implies `--headed` and concurrency 1. It uses the line reporter
  (not the live redrawing region) so prompts are not overwritten. Prompts go to stderr.
  Answers: Enter or `c` continue, `s` run the rest without pausing, `a` or `q` abort;
  end of input aborts.
- **D5. Adapters that run a whole Scenario at once (`executeScenario`, the mobile worker)
  are not paused.** The gate needs a step boundary. Documented as a limitation.
- **D6. Trace and video retention needs no new mode.** Verified in source: `--evidence
on-failure` (`results/store/test-run-evidence.ts:shouldPersistEvidence`) keeps
  screenshots, traces, and recordings only for failed and infrastructure-error steps and
  attempts, and marks the others `not-retained`. Recording runs whenever screenshots are
  on (`web/src/evidence/web-artifact.ts:resolveWebArtifactCapture`), so `--screenshot off`
  turns video off. This is e2e's `retain-on-failure`. Document the mapping; add no flag.
- **D7. Studio pause is a run control, not a view control.** It sits beside "Cancel test
  run" in the run header and the Specification header, as a labelled button with a status
  line. Follow stays a view switch in the evidence dock. Pause state reaches the browser
  as a Studio-only stream event (`run-pause-changed`), buffered by the event hub and
  returned with the run snapshot; it is never persisted.

## Current state (verified at `e387e4a`)

- Step loop: `executeStepSession` in
  `packages/runner/src/execution/scenario/scenario-step-session.ts`; `advanceGapStep`
  checks `signal.aborted`, emits `step-started`, then runs the step under
  `executeWithDeadline(stepDeadline(timeout, scenarioStartedAt))`.
- Deadlines: `scenario-deadlines.ts:stepDeadline` uses the numeric `scenarioStartedAt`;
  whole-Scenario sessions use `input.timeout.scenarioMs` directly
  (`scenario-target-session.ts:executeScenarioSession`).
- Scenario inputs: `RunScenarioInput` (`execution/run-scenario-types.ts`); `runScenarios`
  (`execution/run-scenarios.ts`) builds the per-Scenario input in `work()`.
- CLI: flags in `packages/cli/src/run-command-definition.ts`, input type in
  `command-inputs.ts`, run cycle in `run/run-command.ts`, project run in
  `run/execute-run.ts` and `run/project-run/execution.ts`; `headed` in
  `run/project-run/targets.ts:51`; reporter choice via `terminalReporterCapabilities`.
  Uncaught command errors exit 2 (`src/cli.ts`).
- Studio: gateway in `packages/cli/src/studio/studio-command.ts:studioRunGateway`
  (`activeRuns` map, `cancel`); routes in `packages/studio/src/features/runs/run.routes.ts`;
  stream event types `run.contracts.ts`, schemas `run.schemas.ts`, buffering
  `run-event-hub.ts`; live state `result/live-result-inspection.ts`; hook
  `use-live-run.ts`; Cancel buttons in `run-detail.tsx` and
  `specifications/specification-header.tsx`; Follow switch in
  `specifications/specifications-workbench-focus.tsx`.

## Scope

In: the runner gate, `--step`, Studio pause/resume (routes, gateway, hook, control),
tests, CLI reference, `guides/running-tests.mdx`, `guides/studio.mdx`.
Out: `screen.pause()` from step code, pausing whole-Scenario adapters, a Studio
"next step" button, MCP controls, new evidence policies.

## Steps

1. **Runner gate** (`execution/step-gate.ts`): `StepGate`, `StepGateContext`, and
   `createPauseGate({ paused?, onChange? })` with `pause()`, `resume()`, `step()` (let the
   waiting steps go and stay paused), `state()`. `RunScenarioInput.stepGate` and
   `RunScenariosInput.stepGate`, passed through. `executeStepSession` waits at the gate
   before each step and shifts the Scenario deadline start by the waited time. Export from
   the runner index.
2. **Project run**: `StartProjectRunInput.stepGate` passed to `runScenarios`.
3. **`--step`** (`run/step-mode.ts`): validation, terminal prompt over a readable/writable
   pair, gate wiring in `runCycle`; flag definition with `--watch` conflict.
4. **Studio**: gateway `pause`/`resume`, routes `POST /api/runs/:id/pause|resume`,
   `run-pause-changed` event + schema + snapshot field, live state, hook actions,
   `RunPauseControl` in both run headers.
5. **Docs**: CLI reference (`--step`), running-tests guide (step-through, retention
   mapping), Studio guide (Pause after step vs Follow).

## Test plan

- Runner unit (`tests/unit/execution/step-gate.test.ts`): gate opens immediately when not
  paused; pause holds the next step until resume; `step()` lets one step through and
  holds the next; abort while waiting records `cancelled`; a Scenario timeout shorter than
  the pause still passes (paused time excluded); a step timeout does not fire while
  waiting; the result state with a pause equals the result without one.
- CLI unit: answer parsing; refusal rules (no TTY, CI, concurrency > 1).
- CLI integration (`tests/integration/run/run-step.test.ts`): a PTY (`Bun.spawn` with
  `terminal`) drives `pickle run --step`: prompts show each step, `c` continues, `s` runs
  the rest without prompts, `a` aborts with exit 130; piped stdin exits 2; `CI=1` exits 2;
  `--step --watch` and `--step -j 2` exit 2.
- Studio unit: routes pause/resume call the gateway (404 for unknown run, 501 without a
  gateway); live inspection reduces `run-pause-changed`; `RunPauseControl` renders the
  three states with an accessible label and status text; `RunDetail` shows the control
  only while running.
- E2E Studio: only if Google Chrome is available; otherwise NOT RUN.

## Done criteria

- [ ] `bun run lint`, `bun run typecheck`, `bun run test`,
      `bun run --cwd packages/cli test:integration` exit 0.
- [ ] `bun run --cwd apps/docs verify:content` exits 0.
- [ ] Existing timeout and cancellation tests pass unchanged.

## STOP conditions

- Excluding paused time from deadlines would need a change to the adapter contract.
- `--step` would need a new dependency for terminal input.
- The pause event would have to be persisted with the run to work.

## Maintenance notes

- Attempt durations include paused time; historical duration balancing could skew after
  long `--step` sessions. Revisit if shard timing reads `--step` runs.
- A future "next step" Studio button maps to `PauseGate.step()`.
