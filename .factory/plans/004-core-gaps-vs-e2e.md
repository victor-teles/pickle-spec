# Plan 004: Close the core product gaps where e2e is stronger

> **Executor instructions**: This is a direction plan. It names each core gap, the target
> behavior, and acceptance evidence. Build each capability (C1–C15) as its own slice:
> run `/factory plan .factory/plans/004-core-gaps-vs-e2e.md C<n>` to get an executable
> plan, then `/factory build`. A capability marked "small" can be built directly from
> this file. Preserve the protected contracts. Update `.factory/plans/README.md` as
> capabilities complete.
>
> **Drift check**: `git diff --stat ad625b9 -- packages/runner/src packages/cli/src packages/web/src packages/spec/src`
> and `git status --short`. At planning time the tree held the **uncommitted plan 003
> P0 change set** (UX3–UX5: `pickle mcp`, watch, `init --ci`, built-in authoring,
> Studio failure view and settings). Commit or otherwise land that work before starting
> here, and treat it as the baseline.

## Status

- **Priority**: P1
- **Effort**: L overall (each capability S–L)
- **Risk**: MED–HIGH: C1 and C2 change the Execution cache contract
- **Depends on**: `.factory/plans/003-professional-product.md` P0 (done, uncommitted)
- **Category**: direction
- **Planned at**: commit `ad625b9` plus the uncommitted 003 P0 change set, 2026-12-05
- **Supersedes**: plan 003 product milestones P1, P2, P4–P7 (see "Mapping to plan 003")

## Why this matters

e2e, the closest competitor, matches Pickle Spec's core idea: agent steps cached and replayed
with no model calls. Its open-source runner is ahead in the places that decide whether a
team keeps using it: a cache that works in CI, sign-in reuse, change-aware runs, explore
and bug bash, live agent sessions over MCP, PR reporting, and model and budget controls.
Pickle Spec is ahead on a local GUI (Studio), readable Gherkin, run history and comparison,
portable archives, and no telemetry. This plan closes the gaps that undercut the core
promise, in order of impact. It does not copy features that conflict with that position.

## Evidence base

- **e2e**: docs read 2026-12-05 (25 pages plus `https://e2e.com/llms.txt`), including `cache.md`,
  `self-healing.md`, `explore.md`, `authentication.md`, `filters.md`, `ci.md`, `github.md`,
  `reference/{cli,config,mcp,reporters,security,environment}.md`, `models.md`, `visual-testing.md`,
  `api-testing.md`, `fixtures.md`, `services.md`, `debugging.md`, `mobile.md`. The CLI and
  config reference pages were partly summarized. Re-check exact flags before citing them in public copy.
- **Pickle Spec**: source at the baseline above, plus the 003 P0 results recorded in
  `ROADMAP.md` (UX3–UX5 "Gap" notes) and `.factory/plans/README.md`.

## Where Pickle Spec is already ahead (keep and promote)

- Studio: a live run view, the "Why it failed" block, run history, run comparison, execution
  plan editing, and configuration without editing files. **e2e documents no GUI dashboard**;
  its debugging is trace markdown, video, `--step`, and the terminal.
- Gherkin Specifications that people can review in a PR, with no TypeScript.
- Exports: HTML, JUnit, Allure, NDJSON, and a portable run archive that `pickle import` reopens
  on another machine. `pickle compare` for two runs.
- No telemetry at all. e2e sends telemetry to PostHog by default.
- MCP run-level tools (`start_run`, `get_run_events`, `get_test_results`) over persisted runs.

## Gap matrix

Each Pickle state was verified in source at the baseline unless marked _(to verify)_.

| ID  | Capability                                   | e2e (documented)                                                                                                                                                                                                                                                         | Pickle Spec today                                                                                                                                                                                                                                  | Pri |
| --- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| C1  | Portable, shareable replay cache             | JSON entries under `.e2e/cache/`, can be committed or shared with `E2E_CACHE_DIR`. CI defaults to `read-only`; `--strict-cache` fails stale or missing entries; `cache ls/stats/clear`. Model or engine upgrades do not invalidate.                                      | SQLite at `~/.pickle/execution-cache.sqlite`, keyed by the checkout's `.git` path and application revision. A developer's cache never reaches CI. The default `applicationRevision: git:HEAD` misses on every commit. `cache inspect/clear` exist. | P0  |
| C2  | Granular replay with explained hand-off      | Replay stops at the failing action (`target-not-found`, …); the live agent **continues from the current screen**, told what replay already did. Twelve named stop reasons and six cache write states appear in results.                                                  | Sealed step prefix, then Adaptive fallback, which sometimes restarts the Scenario. `replay-diverged` events carry **no reason** (UX3 gap).                                                                                                         | P0  |
| C3  | Sign in once, reuse sessions, secret handles | `test.setup` plus `session.save`; sessions stored encrypted (AES-256-GCM, 24 h). `credentials.user()` and `secrets.get()` give handles, and the model sees only the name.                                                                                                | `secrets` config (keychain). No setup Scenario or session reuse (roadmap F1). Redaction of evidence exists (S4).                                                                                                                                   | P0  |
| C4  | Agent-native loop                            | `e2e mcp` opens **live sessions** (`observe`, `tap`, `type`, `locate`, `screenshot`, `run_code`, recording). `init --skills --mcp` installs the skill and MCP config. `e2e guide <topic>`. A per-failure `trace.md` that agents can read.                                | `pickle mcp` is read-and-run only (from 003 P0); no live browser tools. No skill install, no guide command, no markdown failure trace.                                                                                                             | P0  |
| C5  | Change-aware selection and flake controls    | `--changed-since <ref>`, `--last-failed`, `--since-last-run`, a model-based decision filter, `--max-failures`, `--repeat-each`, timing-balanced sharding.                                                                                                                | `--rerun <id> --failures`, `--shard`, tags, suites. None of the others.                                                                                                                                                                            | P1  |
| C6  | CI reporting                                 | GitHub PR comment reporter (one comment per job, updated on rerun), markdown summary, CTRF, `merge-reports` for shards, `report` command, CI generators for GitHub and GitLab.                                                                                           | `init --ci github` (003 P0); JUnit, HTML, Allure, archive. No PR comment, no job summary, no shard merge, no GitLab.                                                                                                                               | P1  |
| C7  | Explore and bug bash                         | `e2e explore [goal]` with severity-rated findings, `--changed-since`, sessions. A bug bash runs parallel explores and confirms each finding only if a repro test fails.                                                                                                  | Built-in "Propose Specification" from a text request (003 P0). No exploration of the running app, no findings.                                                                                                                                     | P1  |
| C8  | Model breadth, budgets, and key validation   | AI Gateway, OpenRouter, any AI SDK provider, OpenAI-compatible local models (Ollama), subscription logins, a coding agent as the model (ACP), a separate judge model. Per-agent budgets (`maxSteps`, `maxModelCalls`, tokens). `doctor --check-model` makes a real call. | Providers that Stagehand supports, via an API key. No budgets. Studio "Test key" and `doctor` check only that a key is **present**.                                                                                                                | P1  |
| C9  | Visual comparison                            | `toHaveScreenshot` (whole screen or element), `threshold`, `maxDiffPixels`, `mask`, baselines beside the test, `-u` to update, `--ignore-snapshots`.                                                                                                                     | None (roadmap F5).                                                                                                                                                                                                                                 | P1  |
| C10 | API checks in the same run                   | A `request` fixture: HTTP steps with no model calls, `toBeOK`, `toMatchSchema`, browser-free targets.                                                                                                                                                                    | None.                                                                                                                                                                                                                                              | P2  |
| C11 | Services and test data                       | `defineService` (for example a mail catcher) started before the app; fixtures with setup and teardown.                                                                                                                                                                   | `server` command management only; custom adapters as extension point.                                                                                                                                                                              | P2  |
| C12 | Step-through debugging                       | `run --step` (pause before each step), `screen.pause()`, trace modes (`retain-on-failure`, …), video modes.                                                                                                                                                              | `--headed`, evidence policy, live Studio view. Pause-after-step is in the roadmap's "Later" list.                                                                                                                                                  | P2  |
| C13 | Pluggable cloud browsers and devices         | Packages for about nine browser providers and six device providers, plus a custom provider contract. Physical phones.                                                                                                                                                    | Local Chrome, attached CDP, Browserbase; Android Emulator and iOS Simulator.                                                                                                                                                                       | P2  |
| C14 | Operations                                   | `upgrade`, an update check, `feedback`, exit codes (0 pass, 1 test failure, 2 usage or config, **3 infrastructure**, 4 internal, 130 interrupt).                                                                                                                         | Exit codes 0/1/130 only; `infrastructure-error` maps to 1 (`packages/cli/src/run/test-run-exit-status.ts`). No upgrade or update check.                                                                                                            | P2  |
| C15 | Migration paths                              | Guides for Playwright, Cypress, Selenium, Appium, Detox, Maestro.                                                                                                                                                                                                        | None. Cucumber.js users are the natural audience.                                                                                                                                                                                                  | P2  |

### Deliberately not pursued

- **Telemetry on by default**: stay off, and say so as a selling point.
- **Firefox and WebKit**: Stagehand drives Chromium over CDP. Supporting them would mean a new web
  engine. Record this as a known limitation and revisit only if pilots ask.
- **macOS desktop and Electron targets**: experimental in e2e; outside the web and mobile focus.
- **Unconfined `run_code` in MCP**: e2e enables it by default. Pickle's MCP must not execute
  arbitrary code (C4 keeps it out).
- **Subscription logins** (ChatGPT or Copilot OAuth): revisit after C8. They complicate CI and key storage.

## Protected contracts (do not weaken)

1. Feature files and Git are the system of record. Studio never pushes.
2. Never report Replay after inference. Hand-offs, misses, and fallbacks stay distinguishable
   in run events and results (C2 extends this; it must not blur it).
3. A saved interaction is not a validated Scenario. Healing must not weaken assertions or
   pass an application regression.
4. Local-first: no hosted service. Secrets never reach the model, run events, exports, MCP
   output, or committed cache files. **C1's committable cache must contain no secret values
   or typed secret text.** Mirror e2e, which stores actions and end-state checks, not
   prompts or screenshots.
5. Studio: WCAG 2.2 AA and full keyboard access (`DESIGN.md`; plan 005 changes the
   primitives, not these rules).
6. New dependencies need owner approval (root `CLAUDE.md`).

## Capabilities

### C1 (P0, L, own plan): Portable, shareable Execution cache

Outcome: a Scenario that replays on a developer's machine also replays in CI with no
model call, without hand-tuning revisions.

- **Cache key.** Key on stable project identity (a project id in config, or the repository
  remote plus the config path), not the checkout's `.git` path. Keep profile, Scenario
  revision, adapter, and schema version. Make application revision an **opt-in
  invalidation policy**, not a default key part. `init` should stop writing
  `applicationRevision: git:HEAD`, or document a stable alternative. Decide the migration
  for existing entries.
- **Storage.** Add a file-based store (for example `.pickle/cache/` with one JSON file per
  entry) that can be committed or shared (the cache root already honors
  `PICKLE_CACHE_ROOT`). Keep SQLite as the local index if useful.
- **Modes.** `read-write` locally; `read-only` by default when `CI` is set; strict mode that
  fails on a miss or stale entry (today `--cache-only`; align the names and document the
  mapping). Healed entries in CI are reported as "would update", not written.
- **Inspection.** `pickle cache ls` and `pickle cache stats` alongside `inspect` and `clear`. Studio
  Settings shows the same information.
- **CI recipe.** Update `init --ci github` and `guides/ci.mdx` to use the committed or shared
  cache, removing the `PICKLE_ADAPTIVE` workaround where possible.
- **Evidence.** An integration test records a cache entry in workspace A and replays it with
  zero inference in a separate checkout B with a different path. Committed entry files
  contain no secret canary. CI mode refuses to write. Strict mode fails with a named
  reason.
- **STOP** if the key change would silently replay a cache entry across different
  applications. That needs an explicit project id decision from the owner.

### C2 (P0, M–L, own plan): Step-level hand-off with named reasons

Outcome: when replay cannot continue, the agent picks up **from the current screen at
the failing step**, and every result says exactly why replay stopped and what was written.

- Emit a `reason` on `replay-diverged`. Start with a closed set mapped from runner
  conditions: target not found, ambiguous target, action failed, end-state mismatch,
  viewport changed, missing entry, invalid entry, gap (value read at run time), retry. This
  also closes the UX3 "divergence reason" gap; Studio's glossary already shows reasons when
  they are present.
- Hand-off continues from the failed step with the replayed steps listed, instead of
  restarting the Scenario, when the adapter can resume. Keep restart as a recorded fallback.
- Record a cache write outcome per Scenario (saved, kept, unconfirmed, evicted, unchanged,
  not written) in results, JUnit properties, MCP, and Studio.
- Also record the remaining expected-outcome steps on the attempt (the other UX3 gap), so
  the "Why it failed" block can show the expected outcome for any failed step.
- **Evidence:** runner unit tests per reason. An integration test where step 3 of 5 changes:
  steps 1–2 replay, step 3 is handed to the agent, steps 4–5 continue, inference count > 0,
  and the reason is `target-not-found`. Studio E2E shows the reason.

### C3 (P0, M, own plan): Setup Scenarios, session reuse, secret handles

Outcome: sign in once per run (or less), reuse the session across Scenarios, and never
send credentials to the model.

- Gherkin surface (decide in the plan): for example a `@pickle:setup:<session>` tagged
  Feature, with Scenarios that declare `@pickle:session:<name>`. Selecting a dependent
  Scenario runs its setup. A setup failure skips dependents with a clear state.
- Web session state (cookies, localStorage, IndexedDB) is stored encrypted, scoped to a run
  or a short time-to-live, and outside the repository. Mobile: document that it is not supported.
- Credentials and secret handles: steps reference a secret by name (for example
  `<secret:ADMIN_PASSWORD>`). The adapter fills the value, and the model and all evidence
  see only the name. Extend the S4 redaction canary tests to model input.
- **Evidence:** a setup runs once for three dependent Scenarios. An expired session triggers
  setup again. A canary password appears in no model request, event, export, MCP output,
  or cache file.

### C4 (P0, M, own plan): Agent-native loop

Outcome: a coding agent can drive the app, write a Specification, run it, and read the
failure without a human.

- Live MCP session tools on top of the existing read-and-run server: `open_session`
  (profile), `observe` (accessibility snapshot, redacted), `act` (natural-language action
  through the adapter), `locate`, `screenshot`, `close_session`. Add idle and total time
  limits. **No `run_code`.**
- `pickle init --agent claude|cursor|codex` (or `--skills --mcp`) writes the agent skill and
  MCP config for that client (plan 003 P3).
- `pickle guide <topic>` prints offline guidance for agents (setup, writing Specifications,
  running, debugging, MCP).
- A markdown failure trace per failed result (`.pickle/runs/<id>/results/<scenario>/trace.md`)
  with step states, the cache reason (C2), the error, a screenshot path, and the
  application log tail. Also available through MCP.
- **Evidence:** a scripted MCP client opens a session against the controlled fixture,
  observes, acts, and closes. `init --agent claude` writes the expected files without
  overwriting existing ones. `trace.md` exists for failed results and contains no secret
  canary.

### C5 (P1, S–M, small): Change-aware selection and flake controls

- `pickle run --changed-since <ref>` selects Specifications changed since the ref. If the
  config changed, it runs everything. Print why each file was selected. Mapping application
  code changes to Scenarios is out of scope; keep the full-suite fallback.
- `--last-failed` reruns failures from the latest persisted run, a shortcut for
  `--rerun <latest> --failures`.
- `--max-failures <n>` stops scheduling after n failures; the rest are recorded as skipped
  with a reason.
- `--repeat-each <n>` runs each selected Scenario n times and marks it flaky if the outcomes differ.
- **Evidence:** CLI integration tests for each flag against controlled fixtures.

### C6 (P1, M, own plan; replaces 003 P2): CI reporting

- A GitHub reporter: `--reporter github` or an output format that writes the job summary
  markdown, and optionally creates or updates one PR comment per job (needs a token through
  `GITHUB_TOKEN`; skip quietly on fork PRs). The exit code is unchanged.
- A markdown summary output format (`--output markdown=summary.md`).
- `pickle merge <archive...> --output <dir>` merges shard archives into one run and report.
- `init --ci gitlab`.
- Exit code 3 for infrastructure-only failures (C14) lands here if not earlier.
- **Evidence:** unit tests for comment rendering and upsert (mocked GitHub API). Merging
  three shard archives equals the unsharded totals. The generated GitLab YAML parses.

### C7 (P1, L, own plan; replaces 003 P7): `pickle explore`

- `pickle explore [goal] --profile <p> [--session <name>] [--changed-since <ref>] [--max-steps n] [--timeout ms]`
  runs the agent against the app with no Specification and records findings (severity,
  steps to reproduce, screenshots) as a normal persisted run with a findings artifact.
- Each finding can become a **proposed Specification** through the existing review-before-write
  flow. A finding is "confirmed" only if its proposed Scenario fails on the current app.
- Studio: a Findings view in the run, with an action to propose a Specification for each finding.
- **Evidence:** the controlled fixture with a planted bug produces a finding, its proposed
  Scenario fails, and nothing is written without acceptance.

### C8 (P1, M, own plan): Model breadth, budgets, real key checks

- Check what Stagehand supports today (provider list, an OpenAI-compatible `baseURL`, AI SDK
  clients). Add OpenAI-compatible endpoints (Ollama, OpenRouter, a gateway) through config
  if Stagehand allows it. **Any new dependency needs approval.**
- Budgets per profile and per Scenario: maximum model calls, maximum agent steps, and
  maximum tokens where available. Exceeding a budget fails the attempt as
  `budget-exceeded`, never as passed.
- `pickle doctor --check-model` and the Studio "Test key" button make one cheap real call
  and report success or an auth error, with the cost disclosed.
- **Evidence:** a budget test with a fake model client. `--check-model` is tested against a
  stub server.

### C9 (P1, M, own plan; replaces 003 P5): Visual comparison

- A Gherkin step such as `Then the page matches the "checkout" screenshot`, or an
  element-scoped variant. Baselines live in the repository beside the Feature
  (`<feature>-snapshots/<name>-<profile>.png`). Options: threshold, masked regions, and
  maximum differing pixels.
- `pickle run --update-snapshots` and `--ignore-snapshots`. Studio shows a diff view with
  "accept new baseline", which writes files only after review.
- **Evidence:** pixel-identical passes, a changed region fails with a diff artifact, masked
  regions are ignored, and update writes the baseline.

### C10–C15 (P2): Ordered by pilot evidence

- **C10 API steps**: Gherkin HTTP steps with status and schema assertions and no model call;
  they run without a browser.
- **C11 Services and data**: declare services in config (a command plus readiness) started
  before the app server, with values passed through the environment; setup and teardown
  hooks per Scenario or Feature.
- **C12 Step-through**: `pickle run --step`, plus Studio "pause after step", which is distinct
  from Follow mode. Retained trace and video policies.
- **C13 Providers**: a provider contract for remote browsers and devices; Browserbase becomes
  one implementation.
- **C14 Operations**: exit code 3 for infrastructure-only failures (a **breaking CLI contract
  change, so it needs owner approval**), `pickle upgrade`, and an opt-in update notice.
- **C15 Migration guides**: Cucumber.js with Playwright first, then Playwright and Cypress.
  Map concepts and state what does not translate.

## Mapping to plan 003

| 003 milestone                   | Now                                                                                            |
| ------------------------------- | ---------------------------------------------------------------------------------------------- |
| P1 Authenticated setup          | → C3                                                                                           |
| P2 GitHub Action and PR comment | → C6                                                                                           |
| P3 Agent surface                | `init --yes`, skill, and `llms.txt` stay in 003 P3; skill installation and live MCP move to C4 |
| P4 Guarded repair               | → C2 (hand-off and write states); human review of healed entries remains                       |
| P5 Visual comparison            | → C9                                                                                           |
| P6 Suite health                 | unchanged in 003 (Studio)                                                                      |
| P7 Exploration                  | → C7                                                                                           |

## Commands you will need

| Purpose                | Command                                                           | Expected                             |
| ---------------------- | ----------------------------------------------------------------- | ------------------------------------ |
| Lint                   | `bun run lint`                                                    | exit 0                               |
| Typecheck              | `bun run typecheck`                                               | exit 0                               |
| Unit and package tests | `bun run test`                                                    | exit 0                               |
| CLI integration        | `bun run --cwd packages/cli test:integration`                     | pass                                 |
| CLI and Studio E2E     | `bun run --cwd packages/cli test:e2e`                             | pass (needs Google Chrome; see note) |
| Runner tests           | `bun run --cwd packages/runner test`                              | pass                                 |
| Docs                   | `bun run --cwd apps/docs verify:content` and `bun run docs:build` | exit 0                               |

Note: the E2E fixtures launch Playwright's `chrome` channel. On a machine without Google
Chrome, 003 P0 ran them by temporarily pointing `executablePath` at a cached Chrome for
Testing build, then restoring the files. Prefer a machine with Chrome for acceptance.

## Done criteria (per capability)

- [ ] The capability's own plan exists (unless marked small) and its acceptance evidence passes.
- [ ] `bun run lint`, `bun run typecheck`, and `bun run test` exit 0; the relevant integration
      and E2E suites pass.
- [ ] Docs updated: the CLI reference, a guide page, and the `ROADMAP.md` entry.
- [ ] Public copy (plan 003 site) claims the capability only after it ships.

## STOP conditions

- C1: the key change could replay across different applications, or migrating existing
  entries needs a decision the owner has not made.
- C2: resuming from the current screen cannot be done safely for an adapter. Keep restart
  for that adapter and report it.
- C3 or C4: any path where a secret value can reach the model, events, exports, MCP, or a
  committed file.
- C8: needs a new SDK or provider dependency.
- C14: the exit code change (owner approval required).

## Maintenance notes

- e2e moves fast (0.23 to 0.27 within weeks). Re-read its `llms.txt` before each capability's
  own plan and update this matrix. Facts here are dated 2026-12-05.
- C1 and C2 change the cache contract. Bump the adapter cache schema version and note the
  one-time invalidation in release notes.
