# Plan 016: API checks in the same run (C10)

> **Executor instructions**: Deliver the outcome within scope. Adapt routine details to
> current code, preserve the protected contracts of plan 004, and run the acceptance
> checks. Escalate only the STOP conditions. Do not edit `.factory/plans/README.md` or
> `ROADMAP.md`; the coordinator owns both.
>
> **Drift check**: `git diff --stat 33b28ed -- packages/spec/src packages/runner/src/execution packages/web/src/execution-cache packages/cli/src/run/project-run apps/docs/content/docs`
> and `git status --short`.

## Status

- **Priority**: P2 (plan 004 C10)
- **Effort**: M (about 2–3 agent-days)
- **Risk**: LOW–MED. New deterministic step phrasings, one runner-owned step path,
  one optional adapter flag, one optional run input, and one new web Execution cache
  instruction kind (a marker). No existing flag, exit code, config key, persisted
  record field, or wire format changes meaning.
- **Depends on**: 006 (secret handles and redaction), 009 (deterministic step precedent).
- **Planned at**: commit `33b28ed`, 2026-12-08 (clean tree)

## Owner decisions (recommended defaults; built as described)

- **D1. Where API steps run.** In the runner, not in an adapter. A step session
  decorator sends API steps to a runner HTTP executor and every other step to the
  adapter session. A Scenario made only of API steps opens **no adapter session**
  (no browser, no device). _Alternative:_ an `api` adapter or a web cache instruction
  executed by the browser session; both tie API checks to one adapter and launch a
  browser for API-only Scenarios.
- **D2. Mixed Scenarios.** API steps may be mixed with UI steps only on adapters that
  run step sessions and set the new optional `supportsApiSteps` flag (web). Mobile
  runs whole Scenarios in a worker, so a mixed mobile Scenario is refused at run
  validation with a clear message; an API-only Scenario runs on any profile.
- **D3. Execution cache for mixed web Scenarios.** API steps are never cached as
  HTTP; they always run live and deterministically. So the web cached prefix stays
  contiguous, the web session fills API step positions with a field-less marker
  instruction `{ kind: 'api-step' }` when it seals the entry, and accepts the marker
  only for an API step. Additive kind under `adapterCacheSchemaVersion: '1'` (an older
  Pickle treats the entry as unusable and re-runs Adaptive, like `match-screenshot`).
- **D4. API-only Scenarios bypass the Execution cache.** They need no model, so they
  run under every cache policy, including `--cache-only`, and record no
  `executionMode`, no `cacheOutcome`, and `inferenceCount: 0`.
- **D5. Schema validation.** JSON Schema files validated with **zod 4's built-in
  `z.fromJSONSchema`** (zod is already a dependency; no new package). Supported:
  draft-2020-12, draft-7, draft-4 keywords that zod maps (types, `properties`,
  `required`, `additionalProperties`, `items`, `enum`, `const`, `oneOf`/`anyOf`/`allOf`,
  `minimum`/`maximum`, `minLength`/`pattern`/`format`, local `$ref` to `$defs`).
  Unsupported keywords (`if/then/else`, `not`, `dependentSchemas`,
  `unevaluated*`, external `$ref`) fail the step with zod's message. Documented.
- **D6. Redirects are not followed** (`redirect: 'manual'`): a 3xx is the response.
  This keeps auth headers from reaching another origin and keeps results
  deterministic.

## Why this matters

e2e offers a `request` fixture with HTTP steps, `toBeOK`, and `toMatchSchema`, with
browser-free targets. Pickle Spec has nothing: API setup or checks need a custom
adapter. Teams want to seed data over HTTP and check endpoints in the same readable
Feature and the same run, without paying for a model call or a browser.

## Current state (verified at `33b28ed`)

- Deterministic steps are recognized by regular expressions in `packages/spec`:
  `parsing/navigation-step.ts`, `visual/visual-step.ts` (`visualStepOf` returns
  `visual | invalid | undefined`; `isVisualStep`). Exported from `packages/spec/index.ts`.
- Runner: `runScenarioAttempt` (`execution/scenario/run-scenario-attempt.ts`) opens
  the adapter session in `openAttemptSession`, then `executeTargetSession` drives
  `executeStepSession` (`scenario-step-session.ts`) for step sessions or
  `executeScenarioSession` for whole-Scenario sessions (mobile worker).
  `executeEvaluatedStep` applies the step deadline and passes `recordAction`.
  `recordStepExecution` redacts through `publicStepExecution` with
  `redactionBindings` (Outline bindings plus every resolved secret value).
- `runScenario` (`execution/run-scenario.ts`) chooses authored Replay, cache-only
  miss, the cached path, or `runWithoutExecutionCache`.
- `validateSessionSupport` (`run-scenarios.ts`) refuses secret handles on adapters
  without `supportsSecretHandles` using `scenario.secretNames`.
- Secrets: the CLI resolves every `scenario.secretNames` value once per run
  (`cli/src/run/project-run/secret-handles.ts`) and redacts events by value
  (`createSecretEventRedactor`). `validateSessionsAndSecrets` (spec) refuses handles
  in outcome steps and navigation URLs.
- Web cache: `WebCacheTargetSession` (`web/src/execution-cache/web-cache-session.ts`)
  records `compiledSteps[index]` per step; `sealWebCompiledSteps` keeps the longest
  contiguous prefix; `validInstructionsForStep` checks a cached step on Replay.
- Base URLs: web profiles have `web.baseUrl`; `server.url` is the app server URL.
  The runner's `ExecutionTargetProfile` (`{ id, adapter, capabilities }`) is persisted
  in results, so it must not grow a base URL.
- Studio's result timeline already lists `resolvedActions` and action evidence
  (`studio/src/features/runs/result/result-evidence.ts`).
- JSON Schema: `ajv` is only a transitive dev dependency (eslint). zod 4.6.6 exports
  `fromJSONSchema` (probed: nested `$ref`, `required`, `enum`, `minimum`, readable
  issue paths; throws on `if/then/else` and external `$ref`).

## Design

### Gherkin surface (`packages/spec/src/api/api-step.ts`, new)

Request steps (context or action steps):

```gherkin
Given the request header "Authorization" is "Bearer <secret:API_TOKEN>"
When I send a GET request to "/api/items"
When I send a POST request to "/api/items"
  """
  { "name": "Pickle" }
  """
```

Assertions (outcome steps), on the latest response:

```gherkin
Then the response status is 200
Then the response status is 2xx
And the response body matches the "item-list" schema
And the response JSON at "items[0].name" is "Pickle"
And the response JSON at "count" is 3
And the response body contains "Pickle"
```

- Methods: GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS. The optional doc string is
  the body; a body that parses as JSON is sent with `content-type: application/json`
  unless a header step set one.
- A header step applies to every following request of the Scenario (later steps
  with the same name replace it). Data tables are refused (one form only).
- Secret handles are allowed in header values and request bodies only; a handle in a
  request URL or an assertion is refused (`pickle check` reports URL handles like
  navigation steps; outcome steps are already refused).
- JSON paths: `name`, `a.b`, `items[0].name`, `[0]`; anything else is invalid.
  Expected values: a quoted string compares to a JSON string; an unquoted value must
  be a JSON literal (number, `true`, `false`, `null`).
- Schema files: `<Specification directory>/schemas/<name>.schema.json`; names match
  `[A-Za-z0-9][A-Za-z0-9_.-]{0,79}` (no path separators), resolved inside the project.
- Wrong step type (a request in `Then`, an assertion in `When`) is `invalid`.
- `apiStepOf(step)` → `{ kind: 'api', api } | { kind: 'invalid', message } | undefined`;
  `isApiStep(step)`; `isApiOnlyScenario(scenario)`; `apiSchemaPath(uri, name)`.

### Runner (`packages/runner/src/execution/api/`, new)

- `api-step-session.ts`: `withApiSteps(session | undefined, context)` returns a
  `StepTargetSession`. API steps run here; others go to the wrapped session. With no
  wrapped session (API-only), `complete()` returns `{ inferenceCount: 0 }` and
  `close()` does nothing.
- `api-request.ts`: `fetch` with the step's abort signal plus a 30 s request limit,
  `redirect: 'manual'`, response bodies read up to 5 MB (larger fails the step).
  Relative URLs resolve against the profile base URL; without one the step fails
  with a message naming `web.baseUrl` and `server.url`.
- `api-assertions.ts`: status, JSON path, schema, body contains. Messages show the
  expected and actual values and a bounded (1 000 character) response excerpt.
- Evidence per API step: one resolved action `GET /api/items → 200 OK (12 ms)`, with
  action evidence through `recordAction` (target before = request summary with
  header **names** only, after = status and content type; screenshots
  `not-supported`). All text passes the existing redaction, so a secret value echoed
  by the server becomes `<secret:NAME>`.
- `run-scenario-attempt.ts`: API-only Scenario → no `adapter.openSession`; any
  Scenario with API steps → session wrapped. A whole-Scenario session with API steps
  fails the attempt (validation normally refuses it first).
- `run-scenario.ts`: API-only Scenarios use `runWithoutExecutionCache` under every
  policy; `finishAttempt` leaves `executionMode` unset for them.
- `run-scenarios.ts`: `supportsApiSteps` validation for mixed Scenarios; the secret
  handle check ignores handles used only in API steps (the runner resolves those).
- Inputs: `RunScenariosInput.api?: { projectRoot: string; baseUrls?: Record<profileId, string> }`
  → `RunScenarioInput.api?: { projectRoot: string; baseUrl?: string }`.
  `ExecutionTargetAdapter.supportsApiSteps?: boolean`.

### Web (`packages/web/src/execution-cache/`)

- `web-cache-schema.ts`: `{ kind: 'api-step' }`.
- `web-execution-cache.ts`: `sealWebCompiledSteps(compiledSteps, scenarioSteps)` fills
  empty positions of API steps with the marker before cutting the prefix.
- `web-cache-instructions.ts`: the marker is valid only as the sole instruction of an
  API step; the executor fails it ("runs in the runner") if ever reached; description.
- `web-plan-projector.ts`: display "HTTP step (runs without the browser)".
- `web-adapter.ts`: `supportsApiSteps: true`. Studio `stubAdapter` (web) the same.

### CLI (`packages/cli/src/run/project-run/`)

- Build `api` for `runScenarios`: `projectRoot` = project root; per profile
  `web.baseUrl`, else `server.url`. No new flag or config key.

## Steps

1. Spec: `api-step.ts`, exports, `pickle check` URL-handle error; unit tests.
2. Runner: `execution/api/*`, attempt/session wiring, cache bypass, validation,
   inputs, exports; unit tests with a local `Bun.serve` stub and a fake adapter.
3. Web: marker kind, sealing, validation, executor, projector, adapter flag; unit tests.
4. CLI: `api` input; Studio stub flag; integration tests.
5. Docs: `guides/api-checks.mdx` (+ `meta.json`), Gherkin syntax concept page,
   skill section on API steps.

## Test plan (no real model, network only to loopback stubs)

- Spec unit: every phrasing, case and trailing period, methods, doc string body,
  wrong step types, data table refusal, bad JSON paths and literals, schema name
  rules, URL secret handle refusal, `isApiOnlyScenario`, schema path.
- Runner unit (`Bun.serve` stub): status pass/fail (exact and `2xx`), JSON path
  pass/fail, schema pass/fail/unsupported/missing file, body contains, header step
  applied to later requests, secret header reaches the server but a canary echoed in
  the body is `<secret:NAME>` in messages, actions, and events; relative URL without a
  base URL; assertion before any request; API-only Scenario never calls
  `openSession` and records `inferenceCount: 0` with no `executionMode` even with
  `cache-only`; mixed Scenario on a step adapter: UI steps reach the adapter, API
  steps do not; mixed Scenario refused on an adapter without `supportsApiSteps`.
- Web unit: sealing fills API step positions; `validInstructionsForStep` accepts the
  marker only for API steps; a mixed Scenario recorded in Adaptive mode replays its
  UI step from the cache with zero inference and the API step still runs.
- CLI integration: `pickle run` on an API-only Feature against a local stub with a
  web profile whose `webAutomationFactory` throws if used (proves no browser):
  passes; a failing status exits 1 with the message; the secret canary appears in no
  persisted run file, NDJSON, JUnit, or `trace.md`.

## Done criteria

- [x] Evidence above passes; `bun run lint`, `bun run typecheck`, `bun run test`,
      `bun run --cwd packages/cli test:integration` exit 0.
- [x] `bun run --cwd apps/docs verify:content` exits 0.
- [x] No new dependency; no config schema change; no persisted record change beyond
      the additive cache marker kind.

## STOP conditions

- A secret value could reach events, results, exports, MCP, `trace.md`, or a cache file.
- JSON Schema validation would need a new dependency (fall back to a documented
  subset and report).
- API steps would have to count as inference or be reported as Replay.
- A needed change to an existing flag, exit code, config key, or stored format.

## Build notes (2026-12-08)

Built as designed; all evidence passes (`spec/tests/unit/api/api-step.test.ts`,
`runner/tests/unit/execution/api/api-steps.test.ts`,
`web/tests/unit/execution-cache/web-api-steps.test.ts`,
`cli/tests/integration/run/run-api.test.ts`). No STOP condition was hit.

- zod's `fromJSONSchema` ignores `required` names missing from `properties` and
  object keywords without `type`. `api-json-schema.ts` normalizes the schema first
  (lists every required name, marks schemas with `properties` or `required` as
  objects). Documented in the guide.
- `GET` and `HEAD` requests with a doc string body are refused at parse time
  (fetch cannot send them).
- An API-only setup Scenario (`@pickle:setup:`) is refused at run validation:
  session reuse saves browser state.
- `RunScenariosInput.api.baseUrls` is a `ReadonlyMap` (the lint rules refuse open
  dictionary records).
- `sealWebCompiledSteps` now takes the Scenario steps (one call site).
- The CLI acceptance executor (`tests/e2e/acceptance/checkout-browser.ts`) throws
  for `api-step`, like `match-screenshot`.
- Follow-ups: response header checks, cookies between requests, non-English
  phrasings, JSON values that are objects or arrays.
