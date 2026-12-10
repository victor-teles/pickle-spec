---
name: pickle-spec
description: Write, run, and debug Pickle Spec end-to-end tests. Use when a repository has pickle.config.ts (or .mts, .js, .mjs) or .feature files run by Pickle Spec, or when asked to add, run, fix, or explain a Pickle Spec Specification, a failed Pickle Spec run, --cache-only, or Pickle Spec in CI.
---

# Pickle Spec

Pickle Spec runs Gherkin Specifications (`.feature` files) against web and
mobile applications. There are no step definitions: the step text is the test.
For web, Adaptive mode uses a model to turn each step into browser actions.
When `applicationRevision` is set and a Scenario passes, Pickle Spec stores
those actions in the Execution cache, and later runs of the same Scenario
Replay them without the model.

Run every command from the project root, the folder that contains
`pickle.config.ts` (or `.mts`, `.js`, `.mjs`). The examples use `npx`. Use
the project's package runner instead if it has one (`bunx pickle`,
`pnpm exec pickle`, `yarn pickle`). `npx pickle guide <topic>` prints the
parts of this guide offline.

## 1. Set up the project (only if `pickle.config.ts` is missing)

```bash
npx pickle init --yes --url http://localhost:3000
```

`--yes` never prompts. Without `--url`, the URL comes from the `dev` or `start`
script in `package.json`, or defaults to `http://localhost:3000`. `init` never
overwrites files. It prints a numbered `Next:` list. Do those steps in order.
A step such as `Add ANTHROPIC_API_KEY=<your key> to .env` names a key that is
missing. Ask the user to add the value. Never write, print, or guess a key
value.

To connect a coding agent, add `--agent claude`, `--agent cursor`, or
`--agent codex`. It installs this skill in the agent's project skills folder
and writes the `pickle mcp` server config (`.mcp.json`, `.cursor/mcp.json`,
or `.codex/config.toml`). On a project that already has
`pickle.config.ts`, only those files are written. An existing file is
never changed: it is listed as skipped, with the entry to add by hand.

## 2. Write a Specification

Put one Feature in each file under the configured `specifications` glob (by
default `features/**/*.feature`).

```gherkin
@pickle:state:active
Feature: Checkout

  @smoke
  Scenario: Customer buys one product
    Given I am on the home page
    When I add "Backpack" to the cart
    And I click "Checkout"
    Then "Order confirmed" should be visible
```

Rules:

- Tag the Feature with exactly one state: `@pickle:state:active`,
  `@pickle:state:draft`, or `@pickle:state:deprecated`. Runs select `active`
  by default.
- `Given` sets context, `When` acts, `Then` checks an outcome. `And` and `But`
  take the type of the previous step. The keyword changes how a step runs.
- Write one visible action or outcome per step. Use labels and text a person
  sees on the page, in quotes. Do not write CSS selectors or test ids.
- `Given I am on "/path"` and `Given I am on the login page` navigate from
  the configured base URL.
- Use a `Scenario Outline` with `Examples` for data variations.
- Do not add `@pickle:id:` tags. Pickle Spec derives ids from the file and
  the names.
- `@ignore` records a Scenario as skipped. Other tags, such as `@smoke`, are
  for `--tag` and suites.

### Sign in once: `@pickle:setup:` and `@pickle:session:`

When many Scenarios start signed in, tag one Scenario
`@pickle:setup:<session>`. Tag the Scenarios that need it
`@pickle:session:<session>` (on the Feature, Rule, Scenario, or Examples).
The setup runs once per run before them. Its sign-in state is reused.

- Exactly one setup Scenario per session. It cannot be a Scenario Outline and
  cannot reuse another session.
- A Scenario names at most one session. Names use letters, digits, `_`, `-`.
- If the setup does not pass, the Scenarios that reuse it are `skipped` with
  `session.outcome: "setup-failed"`. Fix the setup first.
- Web profiles only.

### Credentials: `<secret:NAME>` handles

Never write a password or token in a Feature file. Declare a handle in
`pickle.config.ts`:

```ts
secrets: {
  ADMIN_PASSWORD: { keychain: "ADMIN_PASSWORD" },
},
```

Then use it in a step:

```gherkin
  @pickle:setup:admin
  Scenario: Sign in as the administrator
    Given I am on "/login"
    When I enter "admin@example.test" into the email field
    And I enter <secret:ADMIN_PASSWORD> into the password field
    And I press "Sign in"
    Then the dashboard heading is visible
```

- Handles are allowed only in `Given` and `When` steps (text, data table, doc
  string). They are not allowed in `Then` steps, navigation steps, names, or
  Examples tables.
- The value comes from the environment variable of the same name, or from the
  credential stored in Studio. Ask the user to provide it. Do not set it
  yourself.
- Results, events, and MCP output show `<secret:ADMIN_PASSWORD>`, never the
  value.

### API checks: HTTP steps without a model or a browser

Use these exact English phrasings to call an HTTP API and check the response:

```gherkin
  Scenario: The catalog API lists items
    Given the request header "Authorization" is "Bearer <secret:API_TOKEN>"
    When I send a GET request to "/api/items"
    Then the response status is 200
    And the response body matches the "item-list" schema
    And the response JSON at "items[0].name" is "Pickle"
    And the response body contains "Pickle"
```

- Requests and headers are `Given`/`When` steps; checks are `Then` steps.
  A `POST`, `PUT`, or `PATCH` body is a doc string under the request step.
- Relative URLs use the profile's `web.baseUrl`, or `server.url`.
- A schema name reads `schemas/<name>.schema.json` next to the Feature file.
- Secret handles work in header values and bodies, never in URLs or checks.
- A Scenario of API steps only opens no browser and makes no model call.
  Web Scenarios can mix API steps with browser steps.

## 3. Validate before running

```bash
npx pickle check
npx pickle doctor
```

`check` validates the configuration, extensions, and Feature files without
opening a browser. It prints `Project is valid (...)` and exits `0`, or
prints an error and exits `2`. `doctor` also checks the browser, the
application URL, the model key, and secret handles. It names a missing key or
handle without a value. Fix every failed check before you run.

## 4. Run

```bash
npx pickle run features/checkout.feature --output json=pickle-result.json
```

Narrow the selection when you iterate:

- `--scenario "Customer buys"` matches Scenario names.
- `--tag "@smoke and not @slow"` takes a tag expression.
- `--suite smoke` uses a suite from `pickle.config.ts`.
- `--profile web` picks an execution target profile.

Exit codes: `0` when every result passed or was skipped, `1` when a result
failed or had an infrastructure error, `2` for a usage or configuration
error, and `130` when the run was cancelled.

The terminal report ends with the Test run id and the next commands:

```text
 Test run        <run-id>
 Inspect         pickle studio
 Rerun failures  pickle run --rerun <run-id> --failures
```

Do not parse the terminal report; it can change. Read the JSON output, or use
`--reporter ndjson` for one JSON record per line (`run-event` and
`test-result`).

## 5. Read the JSON result

`--output json=<path>` writes one object:

- `id`: the Test run id. `state`: the run state.
- `results[]`: one Test result per Scenario and execution target profile:
  - `specification.uri`, `scenario.name`, `scenario.id`,
    `executionTargetProfile.id`
  - `state`: `passed`, `failed`, `skipped`, `cancelled`, or
    `infrastructure-error`
  - `flaky: true` when the final state is `passed` after more than one
    attempt
  - `attempts[]`, each with:
    - `state`, `message`
    - `executionMode`: `adaptive` (model) or `replay` (cached actions)
    - `cacheOutcome`: `hit`, `partial-hit`, `miss`, `refresh`, `fallback`,
      or `uncacheable`
    - `inferenceCount`: the number of model calls
    - `failureKind: "cache-miss"` when a cache-only run had nothing to replay
    - `session`, for the sessions described above
    - `steps[]` with `step.text`, `step.source.line`, `state`, `message`, and
      `artifacts[]` (`kind`, `path`, `mediaType`)

### Needs attention

The results that need attention are those with `state` `failed` or
`infrastructure-error`. Studio lists the same results under **Needs
attention**. For each one:

1. Read the failure trace first. Each failed or `infrastructure-error`
   result has a Markdown `trace.md` with the step states, why Replay
   stopped and how Adaptive mode took over, the Cache write, the error,
   screenshot paths, and the last application log lines. The terminal report
   prints its folder after `Failure traces`; the MCP tool is
   `get_failure_trace`.
2. Find the first step with `state: "failed"`. Read its `message` and open
   its `artifacts` (screenshots, logs). The `path` is a local file.
3. Decide whether the application is wrong or the Specification is wrong.
   Fix the application for a real regression. Change the step text only when
   it describes the page incorrectly. Do not weaken a `Then` step to make it
   pass.
4. `infrastructure-error` means the browser, application, or adapter failed,
   not an assertion. Run `npx pickle doctor` and check that the application
   is running.
5. Rerun only what failed:

   ```bash
   npx pickle run --rerun <run-id> --failures --output json=pickle-result.json
   ```

Report each state exactly as recorded. A `skipped` or `cancelled` result is
not a pass. Report a `passed` result with `flaky: true` as flaky.

## 6. When to use `--cache-only`

`--cache-only` never calls a model. A Scenario without a usable cache entry
fails with `failureKind: "cache-miss"` instead of falling back to Adaptive
mode.

Use it:

- in CI, or whenever a run must make zero model calls (no key, no cost);
- to prove that a passing Scenario replays: every result should show
  `executionMode: "replay"` and `inferenceCount: 0`.

Do not use it:

- on a new or edited Scenario. It has no cache entry yet, so run it without
  the flag first. A passing Adaptive run stores the entry.
- when `applicationRevision` is not set in `pickle.config.ts` (or passed
  with `--application-revision`). Without it, nothing is read from or written
  to the cache.
- together with `--refresh-cache`. The two cannot be combined.
  `--refresh-cache` runs Adaptive and replaces the stored entry.

A `cache-miss` failure under `--cache-only` is not an application bug. Run the
Scenario once without the flag and keep the result if it passes.

## 7. Use the MCP server instead of the CLI (optional)

If the `pickle-spec` MCP server is connected (`npx pickle mcp`), use its tools
instead of shell commands:

1. `check_readiness`
2. `list_specifications`, to get Scenario ids
3. `start_run`, with for example `{ "scenarioIds": ["..."] }`,
   `{ "suite": "smoke" }`, or `{ "cacheOnly": true }`
4. `get_run_events` with `waitMs`, passing `nextSequence` as
   `afterSequence`, until `finished` is true
5. `get_run`, then `get_test_results` with
   `{ "states": ["failed", "infrastructure-error"] }`
6. `get_failure_trace` for each failed result, then `get_artifact` with an
   artifact `path`
7. `start_run` with `{ "rerun": "<run-id>", "failures": true }` after a fix

The server reads and runs. Write Feature files yourself; the server never
edits them.

### Look at the running application first

Before you write a Specification, drive the application in a live browser
session to learn its labels and flows:

1. `open_session` with an optional `profile` and `path` (same origin as the
   base URL). The application must already be running. Web profiles only.
2. `observe`: the page as an accessibility tree (roles and names), its URL,
   and title. No model call.
3. `act` with an `instruction` written like a `When` step, such as
   `"click the Add to cart button for the notebook"`. One model call.
4. `locate` with a `description` to find elements without acting. One model
   call.
5. `screenshot` for a PNG of the page.
6. `close_session` when done. Sessions also close after `idleTimeoutMs`
   without a call (default 5 minutes) and at `maxDurationMs` (default 30
   minutes). At most 3 are open at once.

Use the labels you saw in your steps. Live sessions never fill secrets: an
instruction with `<secret:NAME>` or a secret value is refused. Sign in
through a setup Scenario instead. Nothing from a live session is persisted,
and there is no tool that runs code.

`get_exploration_findings` reads the findings of a `pickle explore` run
(runs whose `exploration.role` is `"explore"` in `list_runs`). Findings are
unconfirmed until a proposed Scenario fails; do not report them as bugs
before that.
`start_exploration` starts one; it calls the model, so pass `confirm: true`
only when the user asked to explore.

`suite_health` reads pass rate, flake rate, durations, Cache hit rate, and
inferences over recent finished runs (`runs`: 10, 20, or 50; optional
`suite`, `profile`, `revision`). Report each rate with its denominator; an
absent field means not recorded, not 0.

## 8. CI

- `npx pickle init --ci github` (or `--ci gitlab`) writes a workflow that
  runs `pickle run --cache-only`. It never overwrites an existing file.
- `npx pickle report github [run-id]` writes the summary of the latest
  finished run (or `run-id`) to the GitHub job summary. Add `--comment` to keep
  one pull request comment; that needs `GITHUB_TOKEN` and
  `pull-requests: write`. It exits `0` whatever the test results are.
- `npx pickle merge shard-1.json shard-2.json --output html=report.html`
  merges run archives from `pickle run --shard <i>/<n> --output
archive=<file>` into one Test run. It prints one JSON line with the merged
  `id` and `state`, and exits `2` when the archives do not form one run.
  Run the shards as parallel jobs that start from the same history. Shards
  run one after another on one machine can select the same Scenario, and the
  merge then fails with `duplicate-result`.

## Do not

- Write, print, or commit key or secret values, or read `.env` files.
- Edit or delete the Execution cache. Use `--refresh-cache` or
  `npx pickle cache clear` only when the user asks.
- Claim a run passed without reading the result states.
