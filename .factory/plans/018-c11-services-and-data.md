# Plan 018: Services and test data hooks (C11)

> **Executor instructions**: Deliver the outcome within scope. Adapt routine details to
> current code, preserve the protected contracts of plan 004, and run the acceptance
> checks. Escalate only the STOP conditions. Do not edit `.factory/plans/README.md` or
> `ROADMAP.md`; the coordinator owns both.
>
> **Drift check**: `git diff --stat 3d3d5ea -- packages/cli/src/server packages/cli/src/run packages/cli/src/configuration packages/runner/src/execution apps/docs/content/docs`
> and `git status --short`.

## Status

- **Priority**: P2 (plan 004 C11)
- **Effort**: M (about 2 agent-days)
- **Risk**: LOW–MED. Two new optional config keys (`services`, `hooks`), one optional
  runner input (`scenarioHooks`), and an additive `env` spawn option. No existing flag,
  exit code, config key, persisted record field, or wire format changes meaning.
- **Depends on**: 006 (secret handles and redaction), C10 (API steps; unchanged here).
- **Planned at**: commit `3d3d5ea`, 2026-12-08 (clean tree). C8 and C12 are built in
  parallel; edits to `execute-run.ts`, `execution.ts`, and `config.ts` stay small.

## Owner decisions (recommended defaults; built as described)

- **D1. Services are config, not code.** `services` is a record keyed by name. JSON key
  order is the start order. Each entry: `command` (shell, like `server.command`),
  optional `cwd` (project-relative), `env`, readiness (`url` plus optional
  `readinessPath`, polled over HTTP exactly like `server`; or only `port`, probed with
  a TCP connect, for databases and mail catchers), `startupTimeoutMs`,
  `pollIntervalMs`, `reuseExisting`, and `exports`. _Alternative:_ a `defineService`
  function in `pickle.extensions.ts`; rejected because extensions are adapters, and a
  shell command keeps services language-agnostic like `server.command`.
- **D2. Exports are environment variables.** `exports` maps a variable name to a
  string. `{url}` and `{port}` expand to the service's readiness values. Exports reach
  every later service, the application server, and every hook. Pickle never mutates its
  own `process.env` (Studio is long-lived). There is no `${env:…}` config interpolation
  in Pickle today, so none is added.
- **D3. Hooks are shell commands in config, optionally tag-filtered.**
  `hooks: { beforeFeature, beforeScenario, afterScenario, afterFeature }`, each an array
  of `{ command, tags?, cwd?, env?, timeoutMs? }`, run in declaration order. `tags` is a
  tag expression (the `--tag` grammar), matched against the Scenario's tags, or the
  Feature's tags for Feature hooks, so the Feature file shows which Scenarios get which
  data. _Alternatives:_ named hooks selected by a new `@pickle:hook:` tag (a second
  mechanism next to tag expressions), or code hooks in extensions (not
  language-agnostic). Tagged shell hooks are the simplest seam that covers both.
- **D4. Scope.** Scenario hooks run around **each attempt** (retries and Adaptive
  fallback attempts start from fresh data). They do not run for `@ignore` Scenarios or
  attempts cancelled before they start. A Feature is one Specification on one execution
  target profile within one Test run: `beforeFeature` runs before the first attempt of
  its first Scenario; `afterFeature` runs after its last scheduled Scenario finishes,
  or at the end of the run for any Feature still open (cancellation, failure limit,
  errors). Hooks run for `pickle run`, watch cycles, Studio runs, execution plan
  validation, and MCP `start_run` (all share `startProjectRun`). Exploration starts
  services but runs no hooks (it has no Scenarios).
- **D5. Failure semantics.**
  - A service that is not ready in time fails the run the way a server startup failure
    does today (command error, exit 2), with `Service "<name>" failed to start within
<ms>ms` and its command and readiness target. Services already started are stopped.
  - `beforeFeature` failure: every attempt of that Feature's Scenarios on that profile
    is an `infrastructure-error` naming the hook; it does not re-run per attempt.
  - `beforeScenario` failure (non-zero exit, timeout, spawn error): the attempt is an
    `infrastructure-error` naming the hook, later before hooks are skipped, and no
    adapter session opens. Retries follow `retry.infrastructureErrors`.
  - After hooks run even when the Scenario or a before hook failed. An `afterScenario`
    failure keeps the attempt's state and adds an error diagnostic (origin `runner`) to
    the attempt. Every after-hook failure (Scenario and Feature) is also printed as a
    `WARN` line after the run summary. Exit codes do not change.
  - After hooks are not cancelled by Ctrl-C (bounded by `timeoutMs`, default 60 s);
    before hooks are.
- **D6. Secrets only through the environment.** `<secret:NAME>` handles are allowed in
  `env` values of services and hooks, resolved like step handles (environment variable
  `NAME`, then `secrets.NAME.keychain`). A handle in `command`, `cwd`, `url`,
  `readinessPath`, or `exports` is a configuration error. Resolved values join the
  run's redaction: runner redaction bindings and the CLI event redactor, so captured
  service output and hook failure output show `<secret:NAME>`.
- **D7. Output.** Service stdout/stderr is captured with the same switches as the
  application server (`server.output`, profile `applicationOutput`,
  `--application-output`) and recorded as application diagnostics prefixed
  `[<name>] `. Hook output is kept only as the last 20 lines of a failure message.
- **D8. `--reuse-server` also reuses services** that already pass their readiness
  check (additive: services did not exist). `reuseExisting` per service does the same.

## Why this matters

e2e starts services such as a mail catcher before the app and offers fixtures with
setup and teardown. Pickle Spec can only start one application server; the
test-data-isolation recipe tells users to reset data inside `server.command`, which
runs once per run and not at all under `--reuse-server`. Teams need per-Scenario
reset and seed commands and supporting services, still declared in reviewable files.

## Current state (verified at `3d3d5ea`)

- `packages/cli/src/server/server.ts`: `startServer(config, options)` spawns
  `/bin/sh -c command` detached (own process group) with `cwd: process.cwd()` and the
  inherited environment, polls `url` (+ `readinessPath`) until `startupTimeoutMs`,
  supports `reuseExisting`, captures stdout/stderr lines through `onOutput`, and stops
  with `SIGTERM` to the process group. `ServerRuntime` is injectable for unit tests.
- `run/project-run/diagnostics.ts`: `startApplicationDiagnostics` resolves output
  capture (`resolveApplicationOutput`), starts the server (`--reuse-server` sets
  `reuseExisting`), and feeds lines into the application diagnostic buffer. Callers:
  `execute-run.ts` (`runProjectWork`; `stopProjectResources` in `finally`, so Ctrl-C
  aborts then stops) and `explore/exploration-run.ts`.
- `startProjectRun` is shared by `pickle run`, watch, Studio runs, execution plan
  validation, and MCP `start_run`. A server startup error rejects `done`; `pickle run`
  reports `ERROR Server failed to start …` with exit 2 (workspace integration test).
- Runner: `runScenarioAttempt` (`execution/scenario/run-scenario-attempt.ts`) records
  an `infrastructure-error` with a runner diagnostic when `openAttemptSession` throws
  (`recordExecutionError`). `DiagnosticEntry` (origin `runner`, level `error`) can carry
  an after-hook failure without a schema change. `runScenarios` calls `onResult` once
  per scheduled index.
- Secrets: `resolveRunSecretHandles` resolves Scenario handles; `secrets.names` feed
  runner redaction bindings; `createSecretEventRedactor` redacts every persisted event.
- Config: `pickleConfigSchema` is strict; no `${env:…}` interpolation exists.
  `createTagPredicate`/`validateTagExpression` exist in `packages/spec` but are not
  exported.
- Recipe `recipes/test-data-isolation.mdx` says "Pickle Spec has no Before or After hooks".

## Design

### Process management (`packages/cli/src/server/server.ts`)

Generalize, do not duplicate: `startManagedProcess(spec, options)` holds today's
spawn/poll/reuse/output/stop logic; `startServer` maps `ServerConfig` onto it and keeps
its messages and behavior. Additions: `cwd` and `env` on the spec (the child gets
`process.env` merged with `env`), TCP readiness (`probePort`, injectable via
`ServerRuntime`, default `Bun.connect` to `localhost`), and a process label for errors.
Export `commandForShell` and the process-group stop for hooks.

### Services (`packages/cli/src/server/services.ts`, new)

`startServices(services, { root, secrets, output, reuse, signal, onOutput })` starts in
order, returns `{ environment, stop() }`; stops started services in reverse order on a
later failure or on `stop()`.

### Hooks

- Runner: `ScenarioHooks { beforeScenario?(context), afterScenario?(context) }` on
  `RunScenariosInput`/`RunScenarioInput` (`scenarioHooks`). `runScenarioAttempt` calls
  `beforeScenario` before opening the session and `afterScenario` (with the state)
  before `scenario-finished`. Context: specification, scenario, profile, attempt, signal.
- CLI `run/project-run/hooks.ts` (new): builds `ScenarioHooks` from config, owns the
  Feature state machine (count of scheduled slots per Specification × profile from the
  published schedule; `onResult` decrements; `finish()` closes open Features), runs each
  command with `/bin/sh -c`, environment = `process.env` + exports + hook `env` +
  metadata (`PICKLE_RUN_ID`, `PICKLE_HOOK`, `PICKLE_PROFILE`, `PICKLE_FEATURE_URI`,
  `PICKLE_FEATURE_NAME`; Scenario hooks add `PICKLE_SCENARIO_ID`,
  `PICKLE_SCENARIO_NAME`, `PICKLE_SCENARIO_TAGS`, `PICKLE_ATTEMPT`; after hooks add
  `PICKLE_SCENARIO_STATE`), cwd = project root or `cwd`, and kills the process group on
  timeout. Collects after-hook failures for the `WARN` lines (`ProjectRunResult.warnings`).

### Config (`configuration/config.ts`)

Strict schemas for `services` and `hooks` with the D1/D3/D6 rules: variable names
`[A-Za-z_][A-Za-z0-9_]*`, valid URL, port ≤ 65 535, `url` or `port` required, valid tag
expression, handles only in `env` values with valid secret names.

## Steps

1. Sub-plan (this file).
2. Server generalization + services module; unit tests with the fake runtime.
3. Config schema; unit tests.
4. Runner `scenarioHooks`; runner unit tests.
5. CLI hooks module, secrets, wiring in `diagnostics.ts`, `execute-run.ts`,
   `execution.ts`, explore, `run-command.ts` warnings.
6. CLI integration tests (below).
7. Docs: `guides/services-and-hooks.mdx` (+ `meta.json`), `application-server.mdx`
   pointer, `reference/cli.mdx` (`--reuse-server` text), test-data-isolation recipe.

## Test plan (no model, no browser: a fake adapter through `pickle.extensions.ts`)

- Unit (`server`): TCP readiness, env merge, service label in timeout message,
  reverse-order stop, stop of started services when a later one fails, `{url}`/`{port}`
  export expansion, reuse.
- Unit (config): valid services/hooks; each refusal (handle in command, bad env name,
  missing readiness, bad tag expression).
- Runner unit: hook order (before → session → after), before failure → infrastructure
  error with no session opened and after still runs, after failure keeps a passed state
  and adds a diagnostic, hooks per attempt on retry, no hooks for `@ignore`.
- CLI integration (`tests/integration/run/run-services.test.ts`): a Bun fixture
  service becomes ready on a port, exports `MAIL_URL`; the app server command and a
  hook read it (written to a log file); hook log shows `beforeFeature`,
  `beforeScenario`, `afterScenario` (also after a failing Scenario), `afterFeature` in
  order with tag filtering; the service process is gone after the run (pass and fail);
  a never-ready service exits 2 with `Service "…" failed to start`; a failing
  `beforeScenario` yields `infrastructure-error` naming the hook; a secret canary in a
  service/hook `env` that the service prints and the hook echoes appears in no
  persisted run file, NDJSON, JUnit, stdout, or stderr.

## Done criteria

- [x] Evidence above passes; `bun run lint`, `bun run typecheck`, `bun run test`,
      `bun run --cwd packages/cli test:integration` exit 0.
- [x] `bun run --cwd apps/docs verify:content` exits 0.
- [x] No new dependency; config changes are two optional keys; no persisted record change.

## STOP conditions

- A resolved secret value could reach a command line, events, exports, MCP, or
  `trace.md`.
- Hooks would require changing an existing exit code or persisted record shape.
- Services would need a new dependency (for example a container runtime client).

## Build notes (2026-12-09)

Built as designed; evidence in `cli/tests/unit/server/services.test.ts`,
`cli/tests/unit/configuration/config-services-hooks.test.ts`,
`runner/tests/unit/execution/scheduling/scenario-hooks.test.ts`, and
`cli/tests/integration/run/run-services.test.ts`. No STOP condition was hit.

- The schemas live in `configuration/services-config.ts`; `config.ts` only adds
  two keys, to keep the shared file's diff small.
- `startServer` is now a thin mapping onto `startManagedProcess`; its messages and
  behavior are unchanged (the server still starts in `process.cwd()`).
- `ProjectRunResult.warnings` carries after-hook failures; only `pickle run`
  prints them. Studio and MCP show `afterScenario` failures as attempt diagnostics
  only; `afterFeature` failures are not visible there (follow-up).
- The ndjson reporter prints runner results, so service output (an application
  diagnostic) is asserted in the persisted run files.
- The canary test proves delivery by SHA-256 digests written by the service and
  the hook, so an unresolved literal handle cannot pass as "redacted".
- Follow-ups: exports readable from steps, hook output capture on success, early
  failure when a service process exits before it is ready, and Ctrl-C coverage
  in an integration test (covered by the shared `finally` path today).
