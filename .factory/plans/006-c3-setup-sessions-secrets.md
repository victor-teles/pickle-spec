# Plan 006: Sign in once per run with setup Scenarios, reusable web sessions, and secret handles (C3)

> **Executor instructions**: Deliver the outcome within scope. Adapt routine details to
> current code, preserve the listed contracts, and run the acceptance checks. Fix
> task-caused failures and recheck. Escalate only the STOP conditions. Build the steps in
> order; each step is sized for one implementing agent and ends green on its package tests.
> Do not start Step 1 until the owner has answered (or explicitly accepted the
> recommended defaults for) D1–D4 below.
>
> **Drift check**: `git diff --stat 9f4d54c -- packages/spec/src packages/runner/src packages/web/src packages/cli/src packages/studio/src packages/mobile/src apps/docs/content ROADMAP.md docs/capability-status.md`
> and `git status --short`. At planning time the tree held **unrelated uncommitted release
> tooling changes** (`.github/workflows/*`, `.release-please-manifest.json`,
> `release-please-config.json`, `CHANGELOG.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`,
> `docs/releasing.md`, `.factory/plans/README.md`). None touch in-scope source. A parallel
> CI-reporting build (plan 004 C6) is expected to touch `packages/cli/src/command-program.ts`,
> `packages/runner/src/exports/outputs.ts`, and `packages/cli/src/configuration/ci-workflow.ts`;
> this plan is designed to leave those three files untouched.

## Status

- **Priority**: P0 (plan 004 C3; replaces plan 003 milestone P1)
- **Effort**: L (about 10–12 agent-days; Step 12 is cuttable, see "Estimate")
- **Risk**: HIGH: confidentiality (secrets must never reach the model or evidence) and the
  browser-isolation guarantee
- **Depends on**: none hard. Interacts with 004 C1 (committable cache must hold no secret
  values; this plan makes that possible) and C2 (hand-off to the agent must never carry a
  secret-bearing action; see Maintenance notes). Plan 005 rewrites Studio primitives; Step 11
  touches two Studio result components (coordinate order).
- **Category**: direction / security
- **Planned at**: commit `9f4d54c`, 2026-12-06 (dirty tree: unrelated release tooling only)

## Owner decisions (pending; recommended defaults first)

Only decisions that change a public contract (Gherkin syntax, config schema, stored format)
are listed. Everything else is an implementation choice inside this plan.

- **D1. Gherkin surface for setup and reuse.**
  **Recommended:** tags. Exactly one Scenario carries `@pickle:setup:<session>`; dependents
  carry `@pickle:session:<session>` at Feature, Rule, Scenario, or Examples level (Gherkin
  tag inheritance applies). `<session>` matches `^[A-Za-z0-9_-]+$` (same as `@pickle:id:`).
  Fits the existing `@pickle:id:` / `@pickle:state:` / `@pickle:requires:` family, is visible
  in PR review, and works with `--tag`.
  _Alternatives:_ (a) config-declared setup (`sessions.<name>.setup: "<scenario id>"`), which
  hides the dependency from the Feature file; (b) a step convention ("Given I am signed in as
  admin") resolved by name, which is magic text and hard to validate.
- **D2. Secret handle syntax.**
  **Recommended:** `<secret:NAME>` in step text, data-table cells, and doc strings of
  context/action steps. `NAME` matches `^[A-Za-z_][A-Za-z0-9_]*$` and must be a key of the
  existing `secrets` config map. The value resolves exactly like today's `secrets` entries:
  environment variable `NAME` first, then the credential store entry `secrets.NAME.keychain`.
  No config schema change. Evidence shows the handle verbatim (`<secret:NAME>`).
  _Alternatives:_ `${NAME}` / `{{secret.NAME}}` (reads like shell or template interpolation
  and suggests arbitrary environment access); `%NAME%` (Stagehand's internal placeholder,
  collides with ordinary text such as "50%").
- **D3. Session lifetime, storage, and key handling.**
  **Recommended:** run-scoped by default: captured state is encrypted with AES-256-GCM
  (WebCrypto) under a per-run, non-extractable key held only in memory, and is never written
  to disk. Add an optional `sessions` config block:
  `"sessions": { "<name>": { "maxAgeMinutes": 30, "reuseAcrossRuns": false } }`
  (`maxAgeMinutes` default 30, applies within a run too). With `reuseAcrossRuns: true` the
  ciphertext is stored outside the repository at
  `~/.pickle/projects/<project-slug>/sessions/<name>.<profileId>.json` (directory `0700`, file
  `0600`), and the 256-bit key lives in the macOS keychain (service `pickle-spec`, account
  `session-key-<projectKey first 16 hex>`) or, on other platforms, in
  `~/.pickle/session-keys/<projectKey first 16 hex>` written `0600`.
  _Alternatives:_ (a) run-scoped only: drop `reuseAcrossRuns` and cut Step 12 (smaller and
  safer; every run signs in once, which Replay makes cheap); (b) a key supplied only through an
  environment variable (CI-friendly but CI runs are fresh machines anyway).
- **D4. How setup and skipped states appear in results.**
  **Recommended:** no new `TestResultState` and no new run event types. A setup Scenario is a
  normal Test result. Dependents of a setup that did not pass are recorded as `skipped` with
  `attempt.message` = `Setup Scenario "<name>" for session "<session>" did not pass (<state>).`
  Add one additive, optional field to the persisted Scenario attempt:
  `session?: { name: string; role: 'setup' | 'dependent'; outcome: 'captured' | 'restored' | 'setup-failed' | 'not-captured'; trigger?: 'expired' }`.
  `pickle run --rerun <id> --failures` also reselects dependents skipped with
  `outcome: 'setup-failed'` (today `--failures` selects only `failed` and
  `infrastructure-error`).
  _Alternative:_ a new `blocked` state; it breaks every `TestResultState` consumer (JUnit,
  Allure, HTML, exit status, Studio filters, MCP clients) for little gain.

## Why this matters

Every web Scenario that needs a signed-in user repeats the sign-in steps today, and the
password is a literal in the Feature file. That literal is sent to the model in the step
prompt, is cached as a `fill` literal in the Execution cache, and ends up in the committed
Specification. e2e (the closest competitor) offers `test.setup` + `session.save` and secret
handles whose values the model never sees. After this plan, a setup Scenario signs in once per
run (or less), dependents reuse its stored browser state, an expired session re-runs setup, a
failed setup skips dependents with a clear reason, and steps reference credentials by name so
that the model and every piece of evidence see only `<secret:NAME>`.

## Acceptance evidence (from plan 004 C3 and plan 003 P1; all required)

1. A setup Scenario runs **once** for **three** dependent Scenarios (concurrency 1 and 3).
2. An **expired** session re-runs setup (in-run `maxAgeMinutes` with an injected clock; and,
   if D3 cross-run is approved, an expired stored session at run start).
3. A **failed** setup skips its dependents with the D4 message; the run fails.
4. A **canary password** referenced as `<secret:NAME>` appears in **no** model request
   (WebAutomation boundary and real Stagehand `ClientLLM` boundary), run event, persisted run
   file, export (JSON, NDJSON, JUnit, HTML, Allure, archive), MCP output, Execution cache file
   (SQLite rows, leases, lease outcomes), session store file, process stdout/stderr, or
   Studio API response.
5. Web session state (cookies and localStorage) is stored encrypted, run-scoped or with a
   short TTL, outside the repository. IndexedDB is documented as not captured (see Current
   state, Stagehand API). Mobile rejects sessions and secret handles with a clear error.

## Current state (verified at `9f4d54c`)

### Secrets today

- `packages/cli/src/configuration/config.ts:76-98,447-458` — `secrets?: Record<string, { keychain: string }>`;
  keys are any nonempty string; `keychain` is required and nonempty.
- `packages/cli/src/configuration/secrets.ts` — secrets are used **only for model API keys**:
  `resolveConfigSecrets` copies a stored value into `web.browser.modelApiKey`; values resolve as
  `process.env[name]?.trim() || await credentials.get(ref.keychain)`.
  `loadConfigWithStoredSecrets` lazily imports `createCredentialStore` from `@pickle-spec/studio`.
- `packages/studio/src/server/credentials.ts` — `CredentialStore { get, set, has }`; macOS uses
  `security find-generic-password -s pickle-spec -a <account>`; other platforms (and
  `PICKLE_KEYCHAIN_DIR`, used by tests) use a directory store that writes plain files with
  `Bun.write` (default file mode, not `0600`).
- Studio Settings → Credentials (`packages/cli/src/studio/studio-project.ts:418-441,615-626`)
  stores a value and writes `secrets.<name> = { keychain: <name> }`. That UI already works for
  secret handles once handles exist.
- Run entry points that load secrets: CLI `run-command.ts:212` (`loadConfigWithStoredSecrets`),
  Studio `studio/studio-command.ts:188-191` (`resolveConfigSecrets`), MCP
  `mcp/mcp-project.ts:109,218`. All three converge on `startProjectRun`
  (`packages/cli/src/run/execute-run.ts:163`).

### Redaction today (S4)

- Runner-side, per Scenario, keyed on **Scenario Outline bindings only**:
  `packages/runner/src/execution/scenario/scenario-runtime.ts:90-101`
  ```ts
  export function redactString(value, bindings) {
    return [...bindings]
      .toSorted((l, r) => r.value.length - l.value.length)
      .reduce(
        (redacted, binding) =>
          redacted.replaceAll(binding.value, `<${binding.name}>`),
        value,
      );
  }
  ```
  `publicStepExecution` (line 259) redacts action descriptions, evidence, replay payloads,
  messages, artifacts, diagnostics, trace; it sets `runtimeValueExposed` when a bound value
  was present. Call sites build bindings with
  `nonemptyBindings(input.scenario.runtimeBindings)`:
  `run-scenario-attempt.ts:233,299`, `execution-cache/scenario/adaptive-cache-policy.ts:42`
  (exposure ⇒ uncacheable `'bound-parameter-value'`), `execution-cache/scenario/scenario-cache-run.ts:269-276`
  (`serializedContainsRuntimeValue` refuses to write a cache envelope containing a bound value).
- MCP output guard: `packages/cli/src/mcp/mcp-redaction.ts` `projectSecretValues` collects
  provider keys, Browserbase key, **environment** values of names in `config.secrets`, and
  configured model keys; values from the credential store for non-model secrets are not
  collected. `createSecretRedactor` replaces them with `<redacted>` (`mcp-command.ts:102`).
- Canary tests: `packages/cli/tests/integration/execution-cache/execution-cache-confidentiality.test.ts`
  (runs a custom adapter through `pickle run`, exports json/ndjson/junit/html/archive,
  `pickle import`, scans every file under the run store and cache root, and the SQLite
  `entries`, `leases`, `lease_outcomes` tables for the sentinel);
  `packages/cli/tests/integration/mcp/mcp-server.test.ts`;
  `packages/cli/tests/unit/authoring/built-in-author.test.ts`. **No test inspects model
  input** (`WebAutomation.observe/act/verify/compileAssertion` arguments or Stagehand requests).
- Evidence script (`packages/web/src/evidence/web-evidence-script.ts:19-25`) redacts header
  names and URL parameters matching `token|secret|password|…`; it does not see bound values.

### Placeholder syntax today, and the parsing consequences of `<secret:NAME>`

- Gherkin (`@cucumber/gherkin` 29.0.0, `dist/src/pickles/compile.js:164-176`) substitutes only
  `<header>` for each **Examples header cell**, regex-escaped, exact match. `<secret:NAME>`
  is plain text in a plain Scenario, and in an Outline it is substituted only if an Examples
  header is literally `secret:NAME`. **Consequence:** reject Examples headers starting with
  `secret:` and reject `<secret:…>` inside Examples cells (otherwise the Outline binding value
  would be the handle, and `<column>` redaction plus template parameterization would nest).
- `packages/spec/src/parsing/specification.ts:228-247` `templateVariableNames` collects every
  `<…>` but keeps only header names, so handles are ignored there (good).
  `outlineVariables` (line 249) produces `runtimeBindings` `{ name, value }`.
- `packages/web/src/execution-cache/web-template.ts:16-40` `parameterizeWebValue` matches
  `<([A-Za-z_][A-Za-z0-9_.-]*)>` — the colon in `secret:NAME` does **not** match, so a handle
  echoed by the model would be cached as a **literal** and typed literally.
- `packages/web/src/execution-cache/web-cache-compilation.ts:160-186` `stepVariableNames` collects
  **every** `<…>` (including `secret:NAME`) and `instructionCoversStepVariables` requires each to
  appear as a `{ variable }` segment. **Consequence today:** a step containing a handle is never
  "covered", so `web-cache-adaptive-session.ts:294-302` marks it `'non-deterministic-action'`
  and falls back to `executeObservedActions` → `automation.act` → `stagehand.act` (with
  `selfHeal` defaulting to `true`, `stagehand-factory.ts:68`). That fallback must never run for
  a secret-bearing step.
- Cache variable names: `web-cache-schema.ts:3` `^[A-Za-z_][A-Za-z0-9_.-]*$`; template segments
  are `{ literal }` or `{ variable }` (`web-cache-schema.ts:5-8`). Outline values are cached as
  `{ variable: name }`, never values (`apps/docs/.../recipes/test-data-isolation.mdx` relies on this).
- Today a literal password in a step (see the acceptance fixture in
  `packages/cli/tests/e2e/acceptance/checkout-browser.ts:37-46`, `fill` with a literal argument)
  is cached as a `fill` `{ literal }`. The Plan projector hides input literals on display
  (`web-plan-projector.ts:85-100`, policy `'input'` → `{ kind: 'redacted' }`) but the SQLite
  row holds the literal.

### Web adapter, isolation, and the installed Stagehand API

- Installed: `@browserbasehq/stagehand` **4.0.1** (engine runs in a browser extension service
  worker over JSON-RPC; `dist/index.mjs:4703-4747`), Playwright 1.62.1 (CLI tests only),
  Playwright bundled Chromium is installed at `~/Library/Caches/ms-playwright/chromium-1234/`;
  **Google Chrome is not installed** on this machine.
- Stagehand 4 `BrowserContext` (`dist/index.d.mts:4806-4823`): `pages()`, `newPage()`,
  `activePage()`, `addInitScript()`, `cookies()`, `addCookies()`, `clearCookies()`,
  `setExtraHTTPHeaders()`. **No `storageState()`, no route interception, no IndexedDB API.**
  `Page` (`4747-4778`): `goto`, `evaluate`, `addInitScript`, `screenshot`, `snapshot`, `url`.
  ⇒ Capture cookies with `context.cookies()`, localStorage with `page.evaluate`, restore
  cookies with `context.addCookies()`, localStorage with `context.addInitScript()`.
  IndexedDB would need a hand-written evaluate-based exporter for structured-clone data; it is
  **out of scope** for C3 (documented limitation). sessionStorage is not captured (per-tab, as
  in Playwright).
- Stagehand 4 `observe` options accept `variables` — "Variables whose names are exposed to the
  model so observe() returns %variableName% placeholders in suggested action arguments instead
  of literal values" (`dist/index.mjs:1595-1600`); `act`/`observe`/`extract` accept
  `ignoreLocators` — "elements and subtrees that should be excluded" (`1538`, `1575`, `1610`).
  `Action` = `{ selector, description, method?, arguments? }` (`index.d.mts:2085-2090`).
  `model` may be a `ClientLLM` `{ generate(...) }` — "An LLM callback implemented locally by
  the SDK consumer. It never crosses the wire" (`index.d.mts:2836`, `index.mjs:4709`): this is
  the hook for a real model-input recorder in tests. `localBrowser.launch` accepts
  `executablePath` (`index.d.mts:2775-2777`), so a test can use Playwright's bundled Chromium.
- `packages/web/src/adapter/automation/stagehand-factory.ts` — one Stagehand browser per pooled
  process; `openContext` reuses `browser.context` (no new BrowserContext per Scenario) and
  installs the evidence init script once per process.
- `packages/web/src/adapter/session/web-pool.ts:51-131` — `openLogicalSession` checks out a
  process, opens a context, reads `readIsolationState()` (cookie count + active page
  `localStorage.length`) and **closes the process and throws** if dirty; on `release()` it
  re-reads isolation and **closes the process if dirty** instead of returning it to the pool.
- `packages/web/src/adapter/session/web-session.ts` `openWebSession` — opens the logical
  session, creates the step finalizer, then the runtime (`createWebCacheSession` whenever the
  automation has `executeInstruction`, i.e. always for Stagehand; `createWebLiveSession` only for
  custom factories without it, which calls `automation.act`).
- `packages/web/src/adapter/automation/stagehand-automation.ts:170-208` — `observe(prompt)`
  calls `stagehand.observe(prompt, { timeout })`; `act(action)` calls `stagehand.act(action)`;
  `verify`/`compileAssertion` call `stagehand.extract(prompt, schema)`;
  `executeInstruction` → `createDirectBrowser(...).execute(instruction, bindings)`, which fills
  with `locator.fill(boundValue(instruction.value, bindings))` (`direct-browser.ts:31-41`) —
  **deterministic, no model**.
- Adapter cache identity: `web-adapter.ts:69-78` (`adapterKind: 'web'`,
  `adapterCacheSchemaVersion: '1'`).

### Runner scheduling

- `packages/runner/src/execution/run-scenarios.ts` — schedule = `selections × targets`
  (selection order preserved); `concurrency` workers pull the next index
  (`work()`, line 173); `runScenario` per item; `onEvent` adds `scheduleIndex` on
  `scenario-finished`; `onResult` once per item. `validateTargetSelection` (line 122) rejects
  missing `@pickle:requires:` capabilities.
- Retries: `runScenario` loops attempts (`run-scenario.ts:43-74`, cache paths in
  `execution-cache/run-scenario-cache.ts`); each attempt opens a new adapter session
  (`run-scenario-attempt.ts:144-163` `openAttemptSession`) and emits its own
  `scenario-started`/`scenario-finished`. `flaky` = more than one attempt and final passed
  (`scenario-results.ts:85`, `results/store/test-run-materialization.ts:137`).
- Skips: `initialAttemptOutcome` (`run-scenario-attempt.ts:40-53`) produces `skipped` with a
  message for `@ignore`; `createSyntheticTestResult` (`scenario-results.ts:90`) builds results
  without a session (used for cache-only misses, `scenario-cache-run.ts:205-216`).
- Capture point: `executeTargetSession` (`scenario-target-session.ts:146-163`) runs steps,
  `complete()`, then `close()` in `finally` — capture must happen after steps pass and before
  `close()`.
- Selection (CLI): `packages/cli/src/run/project-run/selection.ts` `prepareRunSelection`
  discovers specs, narrows them by `specificationUris` (watch), applies suite/config/CLI
  selection and shard (`selectScenarios` in `packages/spec/src/selection/selection.ts`;
  sharding excludes `@ignore` from distribution, `sharding.ts:selectShard`), filters
  `--scenario-id`s, and for `--rerun` filters by the source run's results and runs each
  profile separately (`project-run/execution.ts:33-56` `runSelectedResultPairs`) with
  `selectedTargetFilter`. `publishRunSchedule` (`execute-run.ts:53-66`) publishes the schedule
  from the same selections; reporters claim `scheduleIndex` per `onResult`
  (`run-schedule.ts:claimScheduleIndex`). Execution plan validation requires exactly one
  selection and one target (`execute-run.ts:124-131`) and applies `authoredReplay` to all
  selections.
- `--rerun --failures`: `packages/runner/src/results/rerun.ts:9-12` selects
  `failed | infrastructure-error` only.

### Tags and `pickle check`

- `packages/spec/src/identity/identity-core.ts` — `@pickle:id:`, `@pickle:state:`, `idPattern`
  `^[A-Za-z0-9_-]+$`; `packages/spec/src/parsing/specification.ts:93` `@pickle:requires:`.
- `packages/spec/src/identity/identity-management.ts:315-332` `validateSpecificationMetadata`
  validates per-file identity/state; it parses identity nodes, not cross-file relations.
  Called by `pickle check` (`packages/cli/src/configuration/project.ts:177`), run inputs
  (`run/project-run/inputs.ts:48`), and built-in authoring.
- Unknown `@pickle:*` tags are ignored today (no validation). `pickle migrate` only adds
  ids/state tags; it needs no change.

### Results, events, exports, Studio, MCP

- `TestResultState` = `passed | failed | skipped | cancelled | infrastructure-error`
  (`execution/contracts/run-evidence-types.ts:8-13`). Persisted schemas are non-strict
  `z.object` (`results/schema/test-result-schema.ts:177-205`), so an added optional attempt
  field is stripped by older readers (backward compatible) but **must be added to
  `scenarioAttemptSchema`** or this version strips it too. Run events are a closed
  `discriminatedUnion` (`results/schema/run-event-schema.ts:66`): a new event type would make
  older Pickle versions reject imported runs — hence D4 adds no event types.
- Public projections whitelist attempt fields: `results/public/public-result-data.ts:~220-262`.
- Exports already render `attempt.message` for skipped results: JUnit
  `<skipped message="…"/>` (`exports/outputs.ts:216-219`), HTML (`outputs.ts:109`), Allure
  `statusDetails` (`exports/allure/allure-results-projection.ts:64-70,179`). **No export file
  needs to change.**
- Studio result UI: `packages/studio/src/features/runs/run-results.tsx`,
  `features/runs/result/result-inspector.tsx`, `features/runs/result/live-result-projection.ts`,
  `features/runs/result/failure-summary.ts` (uses `attempt.message`),
  `features/glossary/display-glossary.ts`. Studio receives events through
  `createPersistedEventHandler` (`execute-run.ts:68-81`) → `onEvent(persisted)`.
- MCP tools (`packages/cli/src/mcp/mcp-tools.ts`): `start_run`, `get_run`, `get_run_events`,
  `get_test_results`, `get_artifact`, … over persisted runs, through `public*` projections and
  `createSecretRedactor`.

### Docs that state the current limitation

- `apps/docs/content/docs/recipes/test-data-isolation.mdx` "Signed-in sessions": "Reusing a
  signed-in session across Scenarios is planned and not available."
- `ROADMAP.md:219-220` **F1** unchecked. `docs/capability-status.md` (guarded by
  `tests/unit/scripts/capability-status.test.ts`).

## Design (target contracts)

### Gherkin surface (D1) and validation rules

```gherkin
@pickle:state:active
Feature: Sign in

  @pickle:setup:admin
  Scenario: Sign in as the administrator
    Given I am on "/login"
    When I enter "admin@example.test" into the email field
    And I enter <secret:ADMIN_PASSWORD> into the password field
    And I press "Sign in"
    Then the dashboard heading is visible

@pickle:state:active @pickle:session:admin
Feature: Orders
  Scenario: Administrator sees the orders list
    Given I am on "/orders"
    Then the orders table is visible
```

Rules, enforced by one spec-level validator used by `pickle check`, `pickle run`, Studio
readiness, and MCP `start_run` (errors use the existing "… and run pickle check again." style):

1. Session name matches `^[A-Za-z0-9_-]+$`; malformed → error.
2. Exactly one Scenario per session name carries `@pickle:setup:<name>` across all discovered
   Specifications (Feature-level setup tag is allowed only when the Feature has one Scenario).
   Zero setups for a referenced session, or more than one → error naming the files.
3. A setup Scenario must not be a Scenario Outline, must not carry `@pickle:session:` (no
   chains in C3), and must not carry `@ignore` while it has non-ignored dependents (warning →
   dependents are skipped with the D4 message).
4. A Scenario resolves to at most one session (two different `@pickle:session:` names → error).
5. `@pickle:setup:` / `@pickle:session:` tags are ordinary tags for `--tag` expressions.

### Secret handles (D2)

- Grammar: `<secret:NAME>`, `NAME` `^[A-Za-z_][A-Za-z0-9_]*$`. A `<secret:` token that does not
  match the grammar → `pickle check` error.
- Allowed in context/action step text, data-table cells, doc strings. Rejected (check error)
  in: outcome steps, navigation steps (anything `navigationTarget()` in
  `packages/web/src/execution-cache/web-step.ts` matches), Feature/Scenario/Rule/Examples
  names, Examples headers and cells. Each referenced `NAME` must be a key of `config.secrets`.
- Resolution: once per Test run, only for names referenced by the scheduled Scenarios
  (dependents plus setups), via env `NAME` then `credentials.get(secrets.NAME.keychain)`. A
  missing value fails the run before any Scenario starts: `Secret "NAME" is referenced by
<file>:<line> but has no value. Set NAME in the environment or store it in pickle studio →
Settings → Credentials.` (The message names the handle, never a value.)
- Flow in the web adapter (adaptive):
  1. The step prompt keeps the handle text; before `observe`, rewrite `<secret:NAME>` →
     `%NAME%` and pass Stagehand `variables: { NAME: { value: '%NAME%', description: 'Secret supplied by Pickle Spec at run time' } }`.
     **Never pass the real value to any Stagehand call.**
  2. Compile observed `fill`/`type`/`selectOption` arguments: tokens `%NAME%` or `<secret:NAME>`
     become a new template segment `{ secret: 'NAME' }`.
  3. Execute only through `executeInstruction` (direct browser `locator.fill`), resolving the
     segment from the run's secret resolver at the last moment.
  4. If the compiled instructions do not cover every handle in the step (the model returned a
     literal, dropped the placeholder, or chose an unsupported method), **fail the step** with
     `Could not bind <secret:NAME> to a deterministic input action. Pickle Spec never sends
secret values to the agent.` Never call `automation.act`/`stagehand.act` for that step;
     never use `createWebLiveSession` for a Scenario that references a secret.
  5. After a secret is filled into an element whose `type` is not `password`, add its selector
     to `ignoreLocators` for every later `observe`/`extract` call in the same logical session.
- Replay: the cached `fill` holds `{ secret: 'NAME' }`; the value is resolved from the
  resolver; missing → step fails with the handle name.
- Execution cache: segment schema gains `z.strictObject({ secret: secretName })`.
  `webInstructionVariables` ignores secret segments (they are not Outline variables), so
  `requiredVariables` is unchanged. A new helper reports secret names per instruction. Keep
  `adapterCacheSchemaVersion: '1'`: old readers fail to parse entries with a secret segment
  and treat them as invalid (re-record); new readers parse old entries unchanged. (If C1 or C2
  bumps the version first, ride along.)
- Redaction: the runner adds secret bindings `{ name: 'secret:NAME', value }` to its redaction
  set, so any leaked value becomes `<secret:NAME>` and the attempt is marked
  `'bound-parameter-value'` uncacheable (defense in depth). `serializedContainsRuntimeValue`
  also checks secret values, so a cache envelope containing a value is never written.

### Sessions: scheduling, gating, expiry, failure

- Spec parse adds to `Scenario`: `session?: { role: 'setup' | 'dependent'; name: string }`
  and `secretNames?: string[]` (additive).
- CLI selection (`prepareRunSelection`) appends the setup selection for every non-`@ignore`
  dependent in the final selection, looked up in the **unfiltered** discovered Specifications
  (ignores `paths`, `--tag`, `--scenario`, `--scenario-id`, `--state`, suite, shard, and the
  watch `specificationUris` narrowing). Setups are placed **before** all other selections, in
  path order, so `runScenarios` and `publishRunSchedule` see the same order.
- Shards: setup Scenarios are excluded from shard distribution. A shard runs a setup only if
  it has a dependent of that session; a setup selected without any selected dependents runs
  only in shard 1. (C6 shard merge must expect the same setup result in several shard
  archives; see Maintenance notes.)
- `--rerun <id>`: setups needed by reselected dependents are added for the dependents'
  profiles (update `selectedTargetFilter` and `runSelectedResultPairs`).
- Execution plan validation of a **dependent** Scenario is refused in C3:
  `Validating an execution plan for a Scenario that reuses session "<name>" is not supported yet.`
  Validating a setup Scenario works (captured state is discarded).
- Runner: `runScenarios` receives `sessions?: SessionRegistry` and `secrets?: SecretValues`. Per
  `(sessionName, executionTargetProfileId)`:
  - The setup schedule item runs normally with `session: { role: 'setup', capture }`. After the
    final passing attempt's steps (before `close()`), the runner calls the adapter's
    `captureSessionState()`; the registry encrypts and stores it. Capture failure → the setup
    attempt becomes `failed` with `Setup Scenario passed but its session state could not be captured: <redacted message>`
    and `session.outcome: 'not-captured'`.
  - A dependent item awaits the registry (single-flight). Setup passed and captured → each
    attempt (including retries and Adaptive fallback restarts) opens its adapter session with a
    freshly decrypted `sessionState`; `session.outcome: 'restored'`. Setup not passed →
    synthetic `skipped` result, `session.outcome: 'setup-failed'`, D4 message, emitted as
    `scenario-started` + `scenario-finished` like `cacheMissResult`. Aborted → `cancelled`.
  - Expiry: state is expired when `now() >= capturedAt + maxAgeMinutes`, or when it holds no
    unexpired cookie and no localStorage item. On expiry the acquiring dependent triggers one
    single-flight setup **refresh**: new setup attempt(s) numbered after the last setup attempt,
    with `session.trigger: 'expired'`, emitted with the setup's original `scheduleIndex`; the
    runner does **not** call `onResult` again for the setup. `flaky` ignores refresh attempts.
  - Setups precede dependents in the schedule, so workers never deadlock: a dependent only
    waits on a setup that has already been dequeued.
  - `runScenarios` throws up front if a dependent's setup is not in `selections` (direct API use).
- Adapter support flags (additive on `ExecutionTargetAdapter`): `supportsSessionState?: boolean`,
  `supportsSecretHandles?: boolean`. `validateTargetSelection` rejects a dependent/setup or a
  secret-referencing Scenario on a target without support: `Execution target profile "<id>" (adapter "<kind>") does not support session reuse, required by Scenario "<name>" (@pickle:session:<name>). Session reuse is available for web profiles only.`
  Mobile and custom adapters get this error unless they opt in.

### Web session state capture and restore (isolation preserved)

- State shape (adapter-private JSON, versioned): `{ version: 1, cookies: Cookie[], origins: { origin: string, localStorage: { name: string, value: string }[] }[] }`.
- Capture (`StagehandAutomation.exportSessionState`): `browser.context.cookies()`; for each page
  in `context.pages()` whose URL is `http(s)`, `page.evaluate` → `{ origin, entries of localStorage }`.
- Restore (`importSessionState`): `context.addCookies(cookies)`; `context.addInitScript` with a
  script that, when `location.origin` matches a stored origin and a one-time marker is absent,
  writes the stored items. Run it **after** `openLogicalSession` has verified a clean context,
  and **before** the runtime is created (so eager navigation sees the state).
- Isolation guarantee: a logical session that received restored state is **never** returned to
  the pool — add a `seeded` flag to `WebProcessPool.openLogicalSession`'s returned handle so
  `release()` closes the process regardless of `readIsolationState()`. Setup sessions end dirty
  and are already discarded by `isDirty`. Do not relax `isDirty` or reuse a seeded process.
  Cost: one browser launch per dependent attempt; accepted.
- `OpenSessionInput` (runner contract, additive): `sessionState?: { name: string; restore?: JsonValue; capture?: boolean }`,
  `secrets?: { names: readonly string[]; value(name: string): string | undefined }`.
  `TargetSessionLifecycle` gains `captureSessionState?(): Promise<JsonValue>`.
  `WebAutomation` gains optional `exportSessionState?()`, `importSessionState?(state)`, and an
  optional third `observe` argument `{ secretNames?: readonly string[] }`;
  `executeInstruction` gains an optional secret resolver argument. Missing methods on a custom
  factory → infrastructure error naming the method.

### Encryption and storage (D3)

- Built-ins only: `crypto.subtle` AES-GCM 256, 12-byte random IV per encryption, AAD =
  `pickle-session:v1:<projectKey>:<sessionName>:<profileId>:<setupScenarioRevision>:<targetConfigurationFingerprint>`.
  Envelope: `{ version: 1, sessionName, profileId, adapterKind, capturedAt, expiresAt, iv, ciphertext }`
  (base64; metadata in clear, state encrypted). Run-scoped key: `generateKey(..., false, ['encrypt','decrypt'])`
  per registry; ciphertext kept in memory only. Decrypt only inside the dependent's
  `openAttemptSession`; never log, emit, or persist the plaintext.
- Cross-run (only if D3 approves `reuseAcrossRuns`): store as described in D3, atomic write
  (temp file + rename, mode `0600`), never under the project root or the run store. A changed
  setup Scenario revision or target fingerprint (AAD mismatch), a decrypt error, or an expired
  envelope ⇒ treat as missing and run setup. Session files are excluded from archives, exports,
  MCP, and `pickle cache`.

## Commands you will need

| Purpose                         | Command                                                            | Expected                     |
| ------------------------------- | ------------------------------------------------------------------ | ---------------------------- |
| Install                         | `bun install --frozen-lockfile`                                    | exit 0                       |
| Lint + format check             | `bun run lint`                                                     | exit 0                       |
| Apply lint/format fixes         | `bun run format`                                                   | files rewritten              |
| Typecheck                       | `bun run typecheck`                                                | exit 0                       |
| All unit/package tests          | `bun run test`                                                     | exit 0                       |
| Spec tests                      | `bun run --cwd packages/spec test`                                 | pass                         |
| Runner tests                    | `bun run --cwd packages/runner test` (append a file path to focus) | pass                         |
| Web unit tests                  | `bun run --cwd packages/web test`                                  | pass                         |
| Web integration (real Chromium) | `bun run --cwd packages/web test:integration`                      | pass                         |
| CLI unit (focused)              | `bun run --cwd packages/cli test:unit <file>`                      | pass                         |
| CLI integration                 | `bun run --cwd packages/cli test:integration`                      | pass (confidentiality, main) |
| Studio tests                    | `bun run --cwd packages/studio test` (builds first)                | pass                         |
| CLI + Studio browser E2E        | `bun run --cwd packages/cli test:e2e`                              | pass (see note)              |
| Docs content + build            | `bun run --cwd apps/docs verify:content` and `bun run docs:build`  | exit 0                       |

None of these ran during planning. **E2E note:** the E2E fixtures launch Playwright channel
`chrome` (`cli/tests/e2e/acceptance/checkout-acceptance.test.ts:114`,
`execution-plan-validation.test.ts`, `support/studio-browser-fixture.ts`). Google Chrome is not
installed here; Playwright's bundled Chromium is. Prefer a machine with Chrome. Otherwise follow
the 003 P0 precedent: temporarily point those launches at the bundled Chromium
(`executablePath`), run, and **restore the files before finishing** (never commit the override).
New C3 browser tests should launch bundled Chromium directly (no `channel`).

## Implementation rules relevant to this plan

- Bun for everything (`bun`, `bunx`); never npm/yarn/pnpm/node. Tests use Vitest via each
  package's script. Test files import source relatively (e.g.
  `packages/web/tests/unit/adapter/automation/stagehand-factory.test.ts` imports
  `../../../../src/adapter/automation/stagehand-factory`), mock Stagehand with
  `vitest-mock-extended`, and inject fake web automation through `pickle.extensions.ts`
  `webAutomationFactory` in CLI integration tests (pattern:
  `packages/cli/tests/integration/workspace/workspace.test.ts:300-330`).
- **No new dependencies** (crypto is `crypto.subtle`; Chromium path comes from the existing
  Playwright cache, located by env `PICKLE_TEST_CHROMIUM` or a glob of
  `~/Library/Caches/ms-playwright/chromium-*/chrome-mac*/**/Chromium` /
  `~/.cache/ms-playwright/chromium-*/chrome-linux/chrome`; do not add `playwright` to
  `packages/web`).
- Domain vocabulary: Specification, Scenario, Setup Scenario, Session, Secret handle, Replay,
  Adaptive fallback, Execution cache, Execution target profile, Test run, Test result. Copy is
  short and precise; errors name the next step.
- Redaction format is `<name>`; for secrets it is `<secret:NAME>`. MCP's output guard keeps
  `<redacted>`.
- Studio: WCAG 2.2 AA, keyboard access, visible focus (`DESIGN.md`); badges carry text, not color
  alone; links to the setup result are real links.
- Additive contracts only: optional fields, optional methods. No new `TestResultState`, no new
  run event type, no change to `TestRunSchemaVersion`.
- Never print, log, emit, persist, or put in an error message a secret value or decrypted
  session state. Test sentinels are generated per test (`crypto.randomUUID()`), never fixed.
- Do not touch `packages/cli/src/command-program.ts`, `packages/runner/src/exports/outputs.ts`,
  or `packages/cli/src/configuration/ci-workflow.ts` (parallel C6 build). If one becomes
  unavoidable, STOP and report the exact hunk needed.

## Scope

**In scope**: the files under "Files likely to change", the new tests, and the docs listed in
Step 14.

**Out of scope**: IndexedDB and sessionStorage capture; mobile sessions and mobile secret
handles (explicit error only); setup chains (a setup that depends on another session); per-
Scenario teardown hooks (C11); secret handles in outcome steps, navigation URLs, Examples
tables; GitHub Actions `env:` generation for handle secrets (C6 follow-up); new CLI flags or
commands; `pickle cache` changes; changes to the three C6 files; `.factory/plans/README.md`
(the coordinator updates the index).

## Files likely to change

New files are marked (new). "(D3x)" = only if D3 approves cross-run reuse.

- `packages/spec/src/parsing/specification.ts` — `Scenario.session`, `Scenario.secretNames`
- `packages/spec/src/sessions/session-tags.ts` (new) — tag parsing, `validateSessionsAndSecrets`, `withRequiredSetups`
- `packages/spec/src/sessions/secret-handles.ts` (new) — grammar, extraction, placement rules
- `packages/spec/src/selection/selection.ts`, `packages/spec/src/selection/sharding.ts` — setups not sharded
- `packages/spec/index.ts` — exports
- `packages/spec/tests/unit/sessions/*.test.ts` (new)
- `packages/runner/src/execution/contracts/execution-target-types.ts` — `OpenSessionInput.sessionState/secrets`, `captureSessionState`, adapter flags
- `packages/runner/src/execution/contracts/test-result-types.ts` — `ScenarioAttempt.session`
- `packages/runner/src/execution/run-scenario-types.ts` — `RunScenarioInput.session/secrets`
- `packages/runner/src/execution/run-scenarios.ts` — gating, skip, refresh, validation
- `packages/runner/src/execution/run-scenario.ts`, `packages/runner/src/execution-cache/run-scenario-cache.ts` — attempt numbering for refresh, pass-through
- `packages/runner/src/execution/scenario/run-scenario-attempt.ts` — restore input, redaction bindings
- `packages/runner/src/execution/scenario/scenario-target-session.ts` — capture hook
- `packages/runner/src/execution/scenario/scenario-runtime.ts` — `redactionBindings()` helper
- `packages/runner/src/execution/scenario/scenario-results.ts`, `packages/runner/src/results/store/test-run-materialization.ts` — `flaky` ignores refresh attempts
- `packages/runner/src/execution-cache/scenario/adaptive-cache-policy.ts`, `.../scenario-cache-run.ts` — secret values in exposure/serialization guards
- `packages/runner/src/execution/sessions/session-crypto.ts` (new), `session-registry.ts` (new), `session-store.ts` (new, D3x)
- `packages/runner/src/results/schema/test-result-schema.ts`, `packages/runner/src/results/public/public-result-data.ts` — `session` field
- `packages/runner/src/results/rerun.ts` — `--failures` includes setup-skipped dependents (D4)
- `packages/runner/index.ts` — exports
- `packages/runner/tests/unit/execution/sessions/*.test.ts` (new), `.../scheduling/*` (extend)
- `packages/web/src/execution-cache/web-cache-schema.ts`, `web-template.ts`, `web-cache-compilation.ts`, `web-cache-adaptive-session.ts`, `web-cache-instructions.ts`, `web-cache-session.ts`, `web-step.ts`
- `packages/web/src/execution-cache/web-plan-projector.ts`, `web-plan-editor.ts`, `web-plan-validator.ts` — secret segments
- `packages/web/src/adapter/automation/web-automation.ts`, `stagehand-automation.ts`, `direct-browser.ts`, `direct-browser-locator.ts`, `direct-browser-assertion.ts`, `stagehand-factory.ts` (test seam only)
- `packages/web/src/adapter/session/web-session.ts`, `web-pool.ts`, `web-live-session.ts`
- `packages/web/src/adapter/web-adapter.ts` — support flags
- `packages/web/index.ts` — type exports
- `packages/web/tests/unit/**` (extend), `packages/web/tests/integration/secrets/stagehand-model-input.test.ts` (new)
- `packages/mobile/src/adapter/mobile-adapter.ts` — no flags (unsupported); only if a type change forces it
- `packages/cli/src/configuration/config.ts` — `sessions` block (D3)
- `packages/cli/src/configuration/secrets.ts` — `resolveSecretHandleValues`, `declaredSecretValues`
- `packages/cli/src/configuration/project.ts` — `pickle check` session/secret validation
- `packages/cli/src/run/project-run/inputs.ts`, `selection.ts`, `execution.ts`, `types.ts`
- `packages/cli/src/run/project-run/secret-handles.ts` (new) — run-scoped resolver
- `packages/cli/src/run/execute-run.ts` — registry, secrets, persisted-event guard, plan-validation refusal
- `packages/cli/src/doctor/setup-checks.ts` — unresolved handle report
- `packages/cli/src/mcp/mcp-redaction.ts`, `packages/cli/src/mcp/mcp-project.ts` — resolved handle values in the guard
- `packages/cli/tests/integration/sessions/session-reuse.test.ts` (new)
- `packages/cli/tests/integration/execution-cache/secret-handle-confidentiality.test.ts` (new)
- `packages/cli/tests/integration/mcp/mcp-server.test.ts` (extend)
- `packages/cli/tests/e2e/studio/studio-sessions.test.ts` (new)
- `packages/studio/src/features/runs/run-results.tsx`, `features/runs/result/result-inspector.tsx`, `features/runs/result/live-result-projection.ts`, `features/glossary/display-glossary.ts`, `features/settings/credential-settings.tsx` (copy only)
- `packages/studio/tests/unit/**` (extend)
- Docs: `apps/docs/content/docs/guides/sessions-and-secrets.mdx` (new), `guides/meta.json`, `concepts/syntax.mdx`, `concepts/terminology.mdx`, `concepts/results-and-retries.mdx`, `web/configuration.mdx`, `recipes/test-data-isolation.mdx`, `guides/ci.mdx`, `guides/coding-agents.mdx`, `extending/custom-adapters.mdx`, `reference/cli.mdx`, `reference/support-matrix.mdx`, `native/index.mdx`, `ROADMAP.md`, `docs/capability-status.md`

**Overlap with the parallel C6 build:** none of `command-program.ts`, `exports/outputs.ts`,
`ci-workflow.ts`. Possible soft overlap: `packages/runner/src/results/rerun.ts` (C5
`--last-failed`), `packages/cli/src/run/project-run/execution.ts` and `selection.ts` (if C6
adds shard merge input handling), `apps/docs/content/docs/guides/ci.mdx` and
`reference/cli.mdx` (docs; merge by section).

## Steps

### Step 1: Parse and validate session tags and secret handles (packages/spec)

- Add `packages/spec/src/sessions/session-tags.ts`: `setupTagPrefix = '@pickle:setup:'`,
  `sessionTagPrefix = '@pickle:session:'`, `sessionOf(tags)` →
  `{ role, name } | undefined | { error }`.
- Add `packages/spec/src/sessions/secret-handles.ts`: `secretHandlePattern`
  (`/<secret:([^>]*)>/g` for detection, name grammar checked separately),
  `scenarioSecretNames(scenario)` (step text, table cells, doc strings of the **compiled**
  steps), placement checks (outcome step, navigation step via a copy of the
  `navigationTarget` pattern or a shared helper, names, Examples header/cells — use the
  Gherkin AST already parsed in `parseSpecification`).
- In `parseSpecification`, set `scenario.session` and `scenario.secretNames` (omit when empty).
- Export `validateSessionsAndSecrets(specifications, { declaredSecrets?: readonly string[] })`
  returning `string[]` errors (rules in Design §Gherkin and §Secret handles) and
  `withRequiredSetups(selections, allSpecifications, { shard? })` returning setups-first
  selections (setups sorted by URI; shard rule as designed).
- In `selectScenarios`/`selectShard`, exclude setup Scenarios from `shardable` (like `@ignore`);
  keep an explicitly selected setup only when `shard.index === 1`.
- Tests (`packages/spec/tests/unit/sessions/`): tag parsing (Feature/Rule/Scenario/Examples
  inheritance), every validation error, Outline interplay (`<secret:X>` in a plain step stays
  literal; Examples header `secret:X` rejected; handle in an Examples cell rejected; an Outline
  with `<password>` column still substitutes), `withRequiredSetups` for: dependent selected
  alone; setup + dependents; ignored dependent (no setup added); shard 2 of 3 with and without
  dependents.

**Evidence:** `bun run --cwd packages/spec test` → pass.

### Step 2: Additive runner contracts and schemas

- `execution-target-types.ts`: `OpenSessionInput.sessionState?`, `OpenSessionInput.secrets?`,
  `TargetSessionLifecycle.captureSessionState?`, `ExecutionTargetAdapter.supportsSessionState?`,
  `supportsSecretHandles?` (shapes in Design).
- `test-result-types.ts`: `ScenarioAttempt.session?` (D4 shape). Add it to
  `scenarioAttemptSchema` and to the public projection in `public-result-data.ts`.
- `flaky` in `scenario-results.ts` and `test-run-materialization.ts`: count only attempts without
  `session.trigger === 'expired'`.
- `validateTargetSelection` in `run-scenarios.ts`: support-flag errors (Design §Sessions), and
  "setup missing from selections" error.
- `rerun.ts`: with `failures`, also select results whose final attempt has
  `session.outcome === 'setup-failed'` (D4).
- Tests: schema round-trip keeps `session`; an old manifest without it still parses; flaky
  rule; rerun selection; validation messages (mobile-like adapter without flags).

**Evidence:** `bun run --cwd packages/runner test` → pass; `bun run typecheck` → exit 0.

### Step 3: Session crypto and registry (packages/runner)

- `src/execution/sessions/session-crypto.ts`: `createSessionCipher({ key? })` with
  `seal(plaintextJson, aad)` / `open(envelope, aad)` on `crypto.subtle` AES-GCM 256, random
  12-byte IV, non-extractable generated key by default, importable raw key for D3x.
- `src/execution/sessions/session-registry.ts`: `createSessionRegistry({ now, maxAgeMinutes(name), store? })`
  with `runSetup(key, run)` (single-flight), `acquire(key, refresh)` →
  `{ kind: 'restore', open(): Promise<JsonValue> } | { kind: 'unavailable', setupState, setupName }`,
  expiry rule (Design), cancellation via `AbortSignal`. Plaintext exists only inside `open()`.
- Tests: tampered ciphertext / wrong AAD fails; IV differs per seal; single-flight under 10
  concurrent `acquire`; expiry by injected clock; expiry by "no unexpired cookie and no storage"
  (registry calls an adapter-provided `isEmpty(state)` predicate or inspects the web shape
  through a small adapter-neutral hook — keep the registry adapter-agnostic).

**Evidence:** `bun run --cwd packages/runner test tests/unit/execution/sessions` → pass.

### Step 4: Schedule setups before dependents and gate dependents (packages/runner)

- `runScenarios`: accept `sessions?` (create a run-scoped registry when absent) and `secrets?`.
  For each schedule item use `scenario.session`: setup → `registry.runSetup` wrapping
  `runScenario({ ..., session: { role: 'setup', name, capture } })`; dependent →
  `registry.acquire` then `runScenario({ ..., session: { role: 'dependent', name, restore } })`
  or a synthetic `skipped` result (emit `scenario-started`/`scenario-finished` with
  `scheduleIndex`, `session.outcome: 'setup-failed'`, D4 message; call `onResult` once).
- `run-scenario-attempt.ts` `openAttemptSession`: pass `sessionState` (restore → `await open()`
  per attempt; setup → `{ capture: true }`). Record `session` on each attempt.
- `scenario-target-session.ts` `executeTargetSession`: if `input.session?.role === 'setup'` and
  the progress state is `passed`, call `session.captureSessionState?.()` before `close()`; hand
  the result to `input.session.capture`; on error or missing method apply the `not-captured`
  failure (message redacted through bindings).
- Refresh on expiry: re-run the setup selection with attempt numbers continuing after the last
  setup attempt (add an optional `firstAttempt` to `RunScenarioInput` honoured by
  `run-scenario.ts` and `execution-cache/run-scenario-cache.ts` loops) and
  `session.trigger: 'expired'`; emit with the setup's `scheduleIndex`; no second `onResult`.
- Tests in `packages/runner/tests/unit/execution/scheduling/` with a fake adapter that counts
  setup sessions and records `sessionState` per open:
  - **setup once for three dependents** at concurrency 1 and 3; each dependent attempt receives
    the restored state; setup result `session.outcome: 'captured'`.
  - setup fails → three dependents `skipped` with the D4 message; aggregate run state `failed`.
  - setup `@ignore` → dependents skipped with the D4 message naming `skipped`.
  - **expired session**: `now` advances past `maxAgeMinutes` between dependents → exactly one
    refresh; setup result has attempt 2 with `trigger: 'expired'`; `flaky` is not set.
  - dependent retry (functional retry) restores state again; capture failure → setup failed.
  - abort while dependents wait → `cancelled`, no hang.

**Evidence:** `bun run --cwd packages/runner test` → pass.

### Step 5: Secret values in runner redaction and cache guards

- Add `redactionBindings(input)` in `scenario-runtime.ts` = outline bindings +
  `{ name: 'secret:NAME', value }` for `input.secrets` names referenced by the Scenario. Replace
  the `nonemptyBindings(input.scenario.runtimeBindings)` call sites used for **redaction and
  exposure** (`run-scenario-attempt.ts:233,299`, `adaptive-cache-policy.ts:42`,
  `scenario-cache-run.ts:269-276`). Do **not** add secrets to `OpenSessionInput.runtimeBindings`
  or `StepExecutionContext.runtimeBindings` (those feed Outline template binding).
- Pass `OpenSessionInput.secrets = { names, value }` only to adapters with
  `supportsSecretHandles`.
- Tests: a fake adapter that echoes the value into message, diagnostics, trace, action
  description, artifact name, replay payload → every persisted field shows `<secret:NAME>`,
  attempt is `'bound-parameter-value'` uncacheable, and no cache entry is written.

**Evidence:** `bun run --cwd packages/runner test` → pass.

### Step 6: Secret handles in the web adapter (adaptive and Replay)

- Schema/template: add `{ secret }` segment (`web-cache-schema.ts`); `bindWebTemplate` /
  `boundValue` take an optional resolver; missing value → error naming `<secret:NAME>`.
- Compilation: in `compileActionWithArguments` (`fill`, `type`, `selectOption`) map `%NAME%`
  and `<secret:NAME>` tokens to secret segments **before** `parameterizeWebValue`; reject
  secret segments in selectors, URLs, and assertions. `stepVariableNames` ignores `secret:`
  names; add `instructionCoversStepSecrets(instructions, step)`.
- `web-step.ts`: `secretPrompt(prompt)` rewrites handles to `%NAME%`.
- `web-cache-adaptive-session.ts` `adaptiveAction`: when the step has secret names, call
  `observe(secretPrompt, signal, { secretNames })`; require both coverage checks; otherwise
  fail the step with the Design message and set `uncacheable.reason = 'non-deterministic-action'`;
  **never** reach `executeObservedActions`. `adaptiveNavigation`/`adaptiveOutcome` fail fast if
  a handle is present (check already rejects; this is defense in depth).
- `web-session.ts`: if the Scenario has secret names and the automation lacks
  `executeInstruction`, fail the session open (never `createWebLiveSession`).
- `stagehand-automation.ts`: `observe` passes `variables` with placeholder values only (Design);
  track selectors of non-password elements that received a secret and pass
  `ignoreLocators: [page.locator(sel)…]` to later `observe`/`extract`; `executeInstruction`
  passes the resolver to the direct browser.
- `direct-browser*.ts`: resolve secret segments at fill/type/select time only.
- Plan surfaces: `web-plan-projector.ts` displays a secret segment as `<secret:NAME>` (reuse
  `{ kind: 'variable', name: 'secret:NAME' }` if the display schema accepts it, else add a
  `secret` display kind in `packages/runner/src/execution-plans/execution-plan-display.ts` and
  `packages/studio/src/features/execution-plans/plan-steps.tsx`); `web-plan-editor.ts` and
  `web-plan-validator.ts` refuse edits that replace or remove a secret segment or put one in a
  selector/URL/assertion.
- `web-adapter.ts`: `supportsSecretHandles: true`.
- Tests (`packages/web/tests/unit/execution-cache/lifecycle/adaptive.test.ts`, `replay.test.ts`,
  `web-execution-cache.test.ts`, `web-plan-projector.test.ts`, `adapter/automation/direct-browser.test.ts`,
  `adapter/automation/stagehand-factory.test.ts`):
  - recording fake `WebAutomation`: no `observe`/`verify`/`compileAssertion` argument and no
    `act` call carries the canary; `act` is never called for a secret step; the compiled payload
    contains `{ secret: 'NAME' }` and no canary; Replay fills the value through
    `executeInstruction`.
  - model returns the literal handle text or a wrong placeholder → step fails with the message;
    no `act`.
  - mocked `Stagehand`: `observe` receives `variables` whose values are placeholders; no
    Stagehand call receives the canary; `ignoreLocators` passed after a text-field fill.

**Evidence:** `bun run --cwd packages/web test` → pass.

### Step 7: Web session capture and restore without breaking isolation

- `web-automation.ts`: optional `exportSessionState()` / `importSessionState(state)`;
  `StagehandAutomation` implements them (Design §Web session state).
- `web-pool.ts`: `openLogicalSession(…, { seeded })` (or a `markSeeded()` on the returned
  handle) so `release()` always closes a seeded process; keep the pre-open dirty check.
- `web-session.ts` `openWebSession`: after `openLogicalSession`, if `input.sessionState?.restore`
  → `importSessionState` (missing method → infrastructure error) and mark seeded, before
  `createRuntime`; expose `captureSessionState()` on the returned `StepTargetSession` that calls
  `exportSessionState()` when `input.sessionState?.capture`.
- `web-adapter.ts`: `supportsSessionState: true`. Mobile adapter: unchanged (no flags ⇒ Step 2
  error).
- Tests (`packages/web/tests/unit/adapter/session/web-pool.test.ts`,
  `adapter/web-adapter/lifecycle.test.ts`): seeded session is never returned to the pool even
  when isolation reads clean; a dirty process at open still throws `IsolationVerificationError`;
  restore happens before eager navigation; capture returns cookies + localStorage; restore
  applies them (fake automation backed by in-memory maps).

**Evidence:** `bun run --cwd packages/web test` → pass.

### Step 8: Real Stagehand model-input canary (bundled Chromium)

- Add `packages/web/tests/integration/secrets/stagehand-model-input.test.ts`. Launch
  `localBrowser.launch({ executablePath: <bundled Chromium>, headless: true })`, create
  `Stagehand` with `model: { generate }` (ClientLLM) that **records every request** and returns a
  minimal valid response (or throws after recording; the test only needs the request), build
  `createStagehandAutomation` directly, load a `data:`/local HTML page with a password input and
  a text input. Use `executeInstruction` with a `{ secret }` segment to fill each (no model),
  then call `observe(...)` and `verify(...)`. Assert no recorded request (serialized) contains
  the canary, for both the password field and the text field (the latter must be excluded by
  `ignoreLocators`). Skip with an explicit "Chromium not found" reason when the binary is absent
  (an environmental skip is not a pass; record it).
- If Stagehand 4 cannot launch on bundled Chromium, or the text-field value still appears in
  the request despite `ignoreLocators`, apply the fallback: restrict secret fills to elements
  with `type=password` (fail the step otherwise with a clear message), document it, and report.

**Evidence:** `bun run --cwd packages/web test:integration` → the new test passes (not skipped).

### Step 9: Config, secret resolution, `pickle check`, `doctor` (packages/cli)

- `config.ts`: optional `sessions` record (D3): `maxAgeMinutes` positive integer ≤ 1440,
  `reuseAcrossRuns` boolean (omit if D3 alternative (a)); strict object; names match the session
  grammar. Update `PickleConfig`.
- `secrets.ts`: `resolveSecretHandleValues(config, names, credentials)` (env, then credential
  store; error message from Design) and `declaredSecretValues(config, credentials)` for the MCP
  guard.
- `project.ts` (`pickle check`) and `run/project-run/inputs.ts`: parse Specifications and run
  `validateSessionsAndSecrets(specs, { declaredSecrets: Object.keys(config.secrets ?? {}) })`;
  join errors like `validateSpecificationMetadata`. A `sessions` config entry with no setup
  Scenario → error.
- `doctor/setup-checks.ts`: report each referenced handle without a value (name and file only).
- Tests: CLI unit tests for config validation, resolution order, check errors, doctor output.

**Evidence:** `bun run --cwd packages/cli test:unit` → pass.

### Step 10: Run wiring (packages/cli)

- `run/project-run/selection.ts`: keep the unfiltered discovered Specifications; apply
  `withRequiredSetups` after every selection path (normal, `--scenario-id`, rerun, watch); extend
  `selectedTargetFilter` to include setups for the dependents' profiles; update
  `runSelectedResultPairs` in `execution.ts` likewise. Studio single-Scenario runs go through
  the same path.
- `run/project-run/secret-handles.ts` (new): collect secret names from scheduled Scenarios,
  resolve once per run (lazy `createCredentialStore` import as in `loadConfigWithStoredSecrets`),
  return `{ values: ReadonlyMap, guard(text) }`.
- `execute-run.ts`: create one registry per Test run (shared across the per-profile rerun calls)
  and pass `sessions` + `secrets` to `runScenarios`; refuse plan validation for dependents
  (Design message); in `createPersistedEventHandler`, apply a JSON-walk redactor for resolved
  secret values (→ `<secret:NAME>`) to the projected event **before** `testRun.append` (covers
  application-output diagnostics, Studio stream, MCP, exports).
- Tests: CLI unit tests for selection (dependent alone adds setup; shard rule; rerun includes
  setup; watch narrowing still finds the setup) and the event guard.

**Evidence:** `bun run --cwd packages/cli test:unit` → pass.

### Step 11: MCP and Studio surfaces

- MCP: `mcp-project.ts` feeds `declaredSecretValues` into `projectSecretValues` (extend its
  signature with an extra values list); `get_test_results`/`get_run_events` carry
  `attempt.session` through the public projection.
- Studio:
  - `run-results.tsx`: a text badge "Setup · <session>" on setup results; skipped dependents show
    the reason text from `attempt.message`.
  - `result-inspector.tsx`: dependent → "Reused session <session> from <link to setup result>";
    setup-failed dependent → "Not run: setup Scenario <link> did not pass"; setup → "Setup for
    session <session>" and refresh attempts labelled "Session expired; setup ran again".
  - `live-result-projection.ts`: refresh attempts with an existing `scheduleIndex` update the
    setup row instead of creating a new one.
  - `display-glossary.ts`: Setup Scenario, Session, Secret handle.
  - `credential-settings.tsx`: one line of copy: stored credentials can be referenced in steps
    as `<secret:NAME>`.
- Tests: Studio unit tests for the projections/labels; MCP integration test extension (Step 13).

**Evidence:** `bun run --cwd packages/studio test` → pass.

### Step 12 (D3x, cuttable): Encrypted cross-run session store

- `packages/runner/src/execution/sessions/session-store.ts`: file store at
  `<projectDirectory>/sessions/` from `resolveLocalProjectStorage(root).projectDirectory`
  (honours `PICKLE_HOME`), dir `0700`, atomic `0600` writes, envelope from Design.
- Key: macOS keychain via the credential store (account `session-key-<projectKey[0..16]>`);
  other platforms `~/.pickle/session-keys/<projectKey[0..16]>` written `0600` by a dedicated
  helper (do **not** use the directory credential store, which writes default-mode files).
- Registry uses the store when `sessions.<name>.reuseAcrossRuns` is true: load at first acquire,
  validate AAD/expiry, else run setup and save.
- Tests: second run reuses without running setup; expired stored envelope ⇒ setup runs
  (**expired-session evidence, cross-run variant**); changed setup revision ⇒ setup runs;
  corrupt file ⇒ setup runs; file and directory modes; nothing under the project root.

**Evidence:** `bun run --cwd packages/runner test` and `bun run --cwd packages/cli test:integration` → pass.

### Step 13: End-to-end evidence suites (CLI integration)

- `packages/cli/tests/integration/sessions/session-reuse.test.ts` (new): a temp project with
  `pickle.config.jsonc` (`secrets.ADMIN_PASSWORD = { keychain: 'ADMIN_PASSWORD' }`,
  `PICKLE_KEYCHAIN_DIR` pointing at a temp directory holding the per-test sentinel), a
  `pickle.extensions.ts` exporting a fake `webAutomationFactory` with in-memory cookies/
  localStorage that implements `exportSessionState`/`importSessionState` and counts setup
  sign-ins, one setup Feature and three dependent Scenarios. Cases: setup once for three
  dependents (`--concurrency 1` and `3`); `--scenario "<dependent name>"` alone runs setup +
  dependent; setup failure ⇒ three `skipped` with the D4 message and exit 1; expired session
  (in-run, via a tiny `maxAgeMinutes` and a fake that advances a clock, or Step 12 envelope) ⇒
  setup re-runs; `--rerun <id> --failures` after a setup failure reselects setup + dependents;
  mobile profile referencing a session ⇒ the Design error.
- `packages/cli/tests/integration/execution-cache/secret-handle-confidentiality.test.ts` (new,
  modelled on `execution-cache-confidentiality.test.ts`): run with `--output` json, ndjson,
  junit, html, allure, archive; `pickle import`; a second cache-only run; the fake factory
  records every `observe`/`act`/`verify`/`compileAssertion` argument to a file **outside** the
  scanned roots and asserts the sentinel is absent; scan process stdout/stderr, every file under
  `PICKLE_HOME`, the run store, exports, the cache SQLite (`entries`, `leases`,
  `lease_outcomes`), the session store (Step 12), and the generated MCP output (start the MCP
  server as in `mcp-server.test.ts` and call `get_run_events`, `get_test_results`). Assert the
  cache entry contains `"secret":"ADMIN_PASSWORD"` and the evidence shows `<secret:ADMIN_PASSWORD>`.
- Extend `packages/cli/tests/integration/mcp/mcp-server.test.ts` with a keychain-only secret
  (no env var) to prove the MCP guard covers credential-store values.

**Evidence:** `bun run --cwd packages/cli test:integration` → pass (both confidentiality and main).

### Step 14: Studio E2E and documentation

- `packages/cli/tests/e2e/studio/studio-sessions.test.ts` (new, bundled Chromium; reuse
  `support/studio-browser-fixture.ts`): open a run with a setup and dependents; the setup badge,
  the dependent's "Reused session" link (keyboard reachable), the skipped reason after a setup
  failure, and no sentinel in the page text or Studio API responses. Run with the E2E note.
- Docs (claims must match shipped behavior; no IndexedDB or mobile claims):
  - new `apps/docs/content/docs/guides/sessions-and-secrets.mdx` (+ `guides/meta.json`):
    setup tags, handles, what is stored, where, encryption, lifetime, expiry, failure behavior,
    selection/shard/rerun rules, limitations (IndexedDB, sessionStorage, mobile, outcome steps,
    navigation URLs, Examples tables, screenshots may show non-password fields).
  - `concepts/syntax.mdx` tag table + handle; `concepts/terminology.mdx`;
    `concepts/results-and-retries.mdx` (setup-skipped, refresh attempts);
    `web/configuration.mdx` (`secrets` for handles, `sessions`);
    `recipes/test-data-isolation.mdx` (replace "planned and not available" with the feature and
    the isolation statement: seeded browser processes are never reused);
    `guides/ci.mdx` (provide handle secrets as environment variables; generated workflow does
    not add them yet); `guides/coding-agents.mdx` (handles in MCP output);
    `extending/custom-adapters.mdx` (support flags, `captureSessionState`, secret resolver);
    `reference/cli.mdx` (no new flags; `--failures`, `--scenario`, `--shard`, `--rerun`
    behavior with sessions); `reference/support-matrix.mdx` and `native/index.mdx` (mobile:
    not supported).
  - `ROADMAP.md` F1: check the session/secret part; keep "repeatable test data" open unless
    covered. `docs/capability-status.md`: add a row (source evidence and verification boundary).

**Evidence:** `bun run --cwd apps/docs verify:content`, `bun run docs:build`, and
`bun run test` (includes the capability-status script test) → exit 0.

## Test plan (evidence → test)

| Evidence                                    | Where                                                                                                 |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Setup once for three dependents             | runner `scheduling/` (Step 4); CLI `sessions/session-reuse.test.ts` (Step 13)                         |
| Expired session re-runs setup               | runner registry + scheduling (Steps 3–4); cross-run Step 12; CLI Step 13                              |
| Setup failure skips dependents              | runner Step 4; CLI Step 13; Studio E2E Step 14                                                        |
| Canary absent from model input              | web unit (WebAutomation + mocked Stagehand, Step 6); real Stagehand `ClientLLM` (Step 8); CLI Step 13 |
| Canary absent from events/exports/MCP/cache | runner Step 5; CLI `secret-handle-confidentiality.test.ts` + MCP (Step 13)                            |
| Isolation preserved                         | web pool/lifecycle (Step 7)                                                                           |
| Mobile unsupported                          | runner validation (Step 2); CLI Step 13                                                               |

## Done criteria

- [ ] D1–D4 answered (or defaults accepted) and implemented as answered.
- [ ] `bun run lint`, `bun run typecheck`, `bun run test` exit 0.
- [ ] `bun run --cwd packages/cli test:integration` and `bun run --cwd packages/web test:integration` pass; the Step 8 test ran (not skipped) somewhere and its environment is recorded.
- [ ] `bun run --cwd packages/cli test:e2e` passes (Chrome, or the documented temporary Chromium override, reverted).
- [ ] All seven evidence rows above pass.
- [ ] `grep -rn "act(" packages/web/src/execution-cache/web-cache-adaptive-session.ts` shows no path reachable for a Scenario with `secretNames` (reviewed, with a test).
- [ ] No new dependency in any `package.json`; `bun.lock` unchanged.
- [ ] `packages/cli/src/command-program.ts`, `packages/runner/src/exports/outputs.ts`, `packages/cli/src/configuration/ci-workflow.ts` unchanged (`git diff --stat 9f4d54c -- <those files>` empty).
- [ ] Docs updated (Step 14); `verify:content` and `docs:build` exit 0.

## STOP conditions

Pause dependent work and report when:

1. **Any path where a secret value can reach the model**: a recorded `observe`/`act`/`verify`/
   `compileAssertion` argument, a Stagehand call option, or a `ClientLLM` request contains the
   canary; any code path would call `stagehand.act` (including `selfHeal`) for an action that
   carries a secret; or the DOM/accessibility snapshot carries a filled secret and neither
   `ignoreLocators` nor the password-only fallback (Step 8) closes it.
2. **Any path where a secret value or decrypted session state can reach** run events, persisted
   run files, exports (JSON, NDJSON, JUnit, HTML, Allure, archive), MCP output, Studio API
   responses, Execution cache rows/files, session files in plaintext, process output, or any
   file under the project root.
3. Restoring state would require returning a seeded browser process to the pool, relaxing
   `isDirty`, or skipping the pre-open isolation check.
4. The design needs a new `TestResultState`, a new run event type, a `TestRunSchemaVersion`
   bump, a new CLI flag/command, or a config/syntax shape different from the owner's D1–D4
   answer.
5. A new dependency is needed (crypto library, `playwright` in `packages/web`, a Stagehand
   upgrade).
6. One of the three C6 files must change.
7. The cross-run key can only be stored readable by other users on a platform (Step 12): ship
   run-scoped only for that platform with a clear error for `reuseAcrossRuns`, and report.

Continue independent in-scope work while waiting.

## Estimate

| Step | Work                                      | Agent-days                    |
| ---- | ----------------------------------------- | ----------------------------- |
| 1    | Spec tags, handles, validation, selection | 0.75                          |
| 2    | Runner contracts, schemas, rerun          | 0.5                           |
| 3    | Crypto + registry                         | 0.5                           |
| 4    | Scheduling, gating, refresh               | 1.5                           |
| 5    | Runner redaction + cache guards           | 0.5                           |
| 6    | Web secret handles                        | 1.5                           |
| 7    | Web capture/restore + pool                | 1                             |
| 8    | Real Stagehand canary                     | 0.5                           |
| 9    | Config, check, doctor                     | 0.5                           |
| 10   | CLI run wiring + event guard              | 1                             |
| 11   | MCP + Studio                              | 1                             |
| 12   | Cross-run store (cuttable)                | 1                             |
| 13   | Integration evidence suites               | 1                             |
| 14   | Studio E2E + docs                         | 1                             |
|      | **Total**                                 | **≈12 (≈11 without Step 12)** |

## Maintenance notes

- **C1 (portable cache)**: secret segments make committed cache entries safe; keep the
  serialized-envelope guard (Step 5) when the store becomes file-based. If C1 bumps
  `adapterCacheSchemaVersion`, include the secret segment in the new version's schema.
- **C2 (hand-off from the current screen)**: hand-off must never pass a secret-bearing action to
  the agent; reuse `instructionCoversStepSecrets` and the "fail, never `act`" rule. A hand-off
  that resumes a dependent must not re-import session state mid-Scenario.
- **C6 (CI reporting)**: `init --ci github` should add `env:` entries for secret-handle names
  (`ci-workflow.ts` `secretEnvironment`); shard merge must deduplicate the setup result that
  appears in several shards (keep the worst state, union attempts by shard).
- **C4 (live MCP sessions)**: `act` over MCP must reject `<secret:…>` or route through the same
  deterministic fill.
- **C11 (services and data)**: teardown hooks and setup chains build on the registry.
- Reviewers: scrutinize every new Stagehand call site, every place `OpenSessionInput.secrets` is
  read, the pool `seeded` flag, and error messages for interpolated values.
- Deferred: IndexedDB capture, sessionStorage, mobile sessions/handles, handles in outcome steps
  and navigation URLs, Studio editing of `sessions` config, a `pickle sessions clear` command
  (until then, document deleting `~/.pickle/projects/<slug>/sessions/`).
