# Pickle Spec roadmap

Reviewed on 2026-09-13 against `bc5a824317665739cf2d2a4c0ec2aeeec2c7ee8c`.
Required-gate validation was updated on 2026-09-13 against
`966dc8f52fb9c709d975780102af913898fb49ec` plus the test-only patch identified
in the QA record.
Re-sequenced on 2026-09-24 against `90212e4`: ease of use and platform
interaction now come before the external pilot. The implementation plan is
`.factory/plans/001-ux-first-roadmap.md`.
This roadmap prioritizes stability, everyday QA usability, and a credible launch.
The [review and QA record](docs/roadmap-qa-ux-review.md) contains findings,
source references, checks attempted, and executable acceptance scenarios.
The [capability inventory](docs/capability-status.md) separates implementation
from verification. No milestone is certified complete by this review.

## Product direction

Make this loop dependable: configure an application, write a meaningful Gherkin
Scenario, run it, understand a failure, correct an interaction, rerun, and share
the evidence. Start with a web technical preview; qualify mobile and remote
browser environments individually before advertising them as verified.

Keep four principles:

1. Repository files own test intent and expected behavior.
2. Autonomous actions expose tool activity, outcomes, model identity, and evidence;
   they never require private chain-of-thought.
3. Applicable Replay reuses a recorded path without model inference. Cache misses,
   divergence, fallback, and application failures must remain distinguishable.
4. A saved interaction is not a validated Scenario. Repairs must not weaken an
   assertion to hide an application regression.

Studio follows [DESIGN.md](DESIGN.md) and its shadcn Mira primitives. Prioritize
clear next actions, keyboard access, recoverable errors, and readable evidence
before adding more panels or controls.

## Current baseline

The repository contains specification parsing/selection, runner scheduling and
stored evidence, web and mobile adapters, CLI commands and exports, and Studio
catalog/editor/runs/history/settings/git surfaces. Studio has routing, onboarding,
command-palette, evidence-inspection, and execution-plan code with controlled tests.
Their presence is implementation evidence, not a current release acceptance result.

The Plan tab provides canvas/list inspection and direct web locator saves with
revision/digest conflict checks and a writer lease. Separate draft and validation
infrastructure exists. The current Save action does not establish full-Scenario
validation, activation, rollback, or preservation of that edit after cache eviction.
See the inventory before using “editable plans” or “validated repairs” in copy.

- [x] Follow mode: implemented causal following and pinned investigation; live-target acceptance remains pending.
- [ ] Concurrent target filmstrip: multiple live targets in one UI.
- [ ] Picture-in-picture: a target view outside the inspector pane.

These three checkboxes describe implementation scope only.

The former week-based phases are replaced by evidence-based milestones. Existing
features must pass the gates below; they do not need to be rebuilt. Advanced
features remain in the backlog and do not block a focused technical preview.

The reliability work is done, but the product is still hard to use before its
strengths show. The UX milestones remove the setup, authoring, and diagnosis
friction found in the 2026-09-24 code audit before external testers see it.
The pilot then measures the product we intend to ship.

## Current release blockers

The required quality, integration, browser, package, and controlled Replay gates
pass on the recorded candidate. The earlier browser failures were resolved as a
fixture timeout-budget defect and a transient-state failure that cleared repeated
retests; the full retest also made Git fixtures independent of inherited signing policy.
Provisioned target evidence and external pilot acceptance remain open. This
candidate is not launch-ready on current evidence; see the QA record for details.

## Milestone 0: Reproducible release candidate

**Priority P0.** Establish an exact artifact and a trustworthy quality baseline.

- [x] **S1 — Reproducible toolchain.** Bun `1.4.2` is the supported release
      runtime in `package.json`, CI, and publish workflows. Release acceptance
      verifies frozen installation, and a regression test enforces alignment.
- [x] **S2 — Required quality gates.** Pass lint, typecheck, unit, integration,
      browser E2E, release-package acceptance, and Replay performance checks from
      [Release validation](docs/releasing.md). Record failures and skipped tests.
- [x] **S3 — Run lifecycle and recovery.** Verify cancellation, interrupted runs,
      provider timeout, browser disconnect, restart, and reconnect. No run may remain
      falsely active or be reported as passed because evidence delivery stopped.
- [x] **S4 — Evidence integrity.** Verify redaction across stored files, live events,
      logs, exports, and imports using synthetic canaries. Check artifact access,
      local-session security, corrupt input handling, and cross-project isolation.
- [x] **S5 — Replay correctness.** Exercise hit, miss, divergence, fallback,
      changed application/profile, retry, and cache-only failure. Assert meaningful
      application outcomes as well as execution mode and inference counts.
- [x] **S6 — Packaging and recovery.** Install the seven packed packages in a clean
      project; run the CLI and built Studio; test archive handoff. Verify license and
      package metadata, and document previous-version recovery before distribution.

Exit: all required checks pass on the named candidate; no open blocker causing
false passes, lost user edits, leaked secrets, broken installation, or unusable
primary web execution. Environmental skips are not passes. Exact registry-install
verification remains a separate post-publication step owned by the release owner.

## Accessibility baseline (must not regress)

Controlled Chrome acceptance for U3–U7 remains the floor for every Studio change:
[Replay divergence explanation](docs/roadmap-qa-ux-review.md#replay-divergence-explanation-verification),
[interaction maintenance](docs/roadmap-qa-ux-review.md#interaction-maintenance-workflow-verification),
[focused rerun](docs/roadmap-qa-ux-review.md#focused-rerun-workflow-verification),
[portable diagnosis](docs/roadmap-qa-ux-review.md#portable-diagnosis-workflow-verification), and
[accessible investigation](docs/roadmap-qa-ux-review.md#accessible-investigation-workflow-verification).
Keyboard-only paths, visible focus, 200% scaling, 320px reflow, reduced motion,
and WCAG 2.2 AA checks must keep passing.

## UX1: First green in five minutes

**Priority P0.** A new user runs `pickle init`, answers at most three prompts,
adds a key, and `pickle run` goes green against their application.

- [x] **Runnable `init`.** Prompts for the URL (detected from `package.json`),
      model provider, and dev server. Writes one web execution target profile, a
      Feature asserting the page's heading, `.env.example`, and a `.gitignore`
      entry. It never overwrites files; `--adapter custom` keeps the extension path.
- [x] **One web configuration shape.** A top-level `web` block loads as the `web`
      profile; `pickle migrate` rewrites it. The init placeholder adapter can no
      longer take over a configured web profile.
- [x] **Stored keys everywhere.** Keys stored in Studio apply to `pickle run`,
      `pickle doctor`, and every web profile. Readiness requires the configured
      provider's key.
- [x] **Feature state defaults to active.** A missing `@pickle:state:*` tag no
      longer blocks `check` or `run`.
- [x] **Doctor as the setup coach.** Invalid project files, local Chrome, application
      reachability, and model keys are reported together, each with a fix.
- [x] **Actionable errors.** Unknown profiles and suites list valid choices; empty
      selections, credential, CDP, Browserbase, and usage errors name the next step.
- [x] **Run next steps.** The summary prints the Test run ID, `pickle studio`, and
      the failed-only rerun command.
- [x] **Docs and example.** The quick start is install → `init` → key → `doctor` →
      `run` → `studio`; the example project uses the profile shape.
- [ ] **Timed real-target session.** Record `init` → first green against a real
      application with valid and invalid keys (continues old U1).

## UX2: Studio as the QA home

**Priority P1.** Create, read, run, and track Specifications without leaving Studio.

- [x] Routes for every area, including `/settings`; unknown URLs show a not-found state.
- [x] A read-only Specification view with per-Scenario last results and Needs attention.
- [x] An always-visible Run control: target, failed-only, Refresh cache, Replay only
      (cache-only), and suites. Blocked runs explain why instead of hiding the action.
- [x] A New Specification dialog with templates from the rail, palette, and empty project.
- [x] Editor basics: inline Gherkin markers, ⌘S, step completion after the keyword,
      and navigation that stays visible with an unsaved-changes guard.
- [x] Command palette parity and a published shortcut list; a usable rail below 1024px.
- [ ] **Follow-up.** Check whether Replay only needs a model key; today it still
      passes through the model-credential readiness check.

## UX3: Failure to fix on one screen

**Priority P1.** From any failed result, see why, where, and what to do next
without switching tabs. This continues old U2 and extends U3–U5.

- [x] A "Why it failed" block: failed step, message, expected outcome, screenshot,
      source location, and retry count. Diagnostics appear in the workbench timeline.
      **Gap:** expected outcome shows only when the failed step is itself a `Then`
      step; the runner does not yet record the remaining outcome steps on the attempt.
- [x] A run results table (failures first) instead of the attempt dropdown; Rerun
      opens the new run.
- [x] Plain-language explanations for Adaptive fallback, Cache outcome, divergence,
      and infrastructure errors; technical fields move behind "Technical details".
      Wording lives in `packages/studio/src/features/glossary/display-glossary.ts`.
- [x] The Plan tab opens in List view. Divergence reasons appear only where run
      events carry them. **Gap:** `replay-diverged` events carry no reason yet.
- [x] A Runs table led by state, Specification, time, duration, and target.

## UX4: Configure without editing files

**Priority P1.** Approved contract change: Studio writes the web profile's
`baseUrl`, `browser.modelName`, and `server` back to `pickle.config.jsonc`.

- [x] Comment-preserving configuration writes for those fields, with revision
      conflict detection (HTTP 409) and a refusal for legacy top-level `web` blocks.
- [x] Credentials by provider, with a Test key action that uses the doctor check
      (presence only; it does not call the provider).
- [x] Settings ordered Target and app, Credentials, Suites, Repository, then
      Execution cache; selects and helper text replace free-text fields.
- [x] Blocked onboarding links to the exact field; the dismissed card can be reopened.

## UX5: Platform interaction

**Priority P2.** Fit into the loops developers already use.

- [x] `pickle run --watch` reruns affected Scenarios on save. **Gap:** Studio lists
      watch runs after a reload, not live; its live stream covers only runs it started.
- [x] CI handoff (old F3): `pickle init --ci github` writes a workflow with
      `--cache-only`, JUnit output, and correct exit codes; failures open locally
      (builds on [portable diagnosis](docs/roadmap-qa-ux-review.md#portable-diagnosis-workflow-verification)).
      The old `applicationRevision: git:HEAD` cache-miss gap is resolved by plan 004 C1.
      **Gap:** not yet run on GitHub Actions.
- [x] CI reporting (plan 004 C6, plan 007): `pickle report github` appends a
      Markdown summary to the job summary and, with `--comment`, keeps one pull request
      comment per job key (fork PRs, non-PR events, and a missing token are skipped);
      `--output markdown=<path>` on `run`, `export`, and `merge`; `pickle merge` combines
      shard archives into one imported Test run whose totals equal an unsharded run
      (`@ignore` Scenarios now go to shard 1); `pickle init --ci gitlab`; a complete
      cache-only Replay whose assertion fails is no longer labeled a cache miss.
      **Gap:** hosted GitHub Actions and GitLab runs and the real GitHub API were not
      exercised (a local stub API was); GitLab merge request comments are not
      supported; exit code 3 for infrastructure-only failures is deferred to C14.
- [x] Built-in Specification proposals using the configured model; review before write.
      **Gap:** not yet exercised against a real model; each proposal launches a
      headless browser because Stagehand is the only model client.
- [x] Approved: a read-and-run local MCP server (`pickle mcp`) for readiness, runs,
      events, results, and artifacts, plus `cancel_run` for runs it started. There are
      no authoring writes. **Gap:** not yet exercised with real Claude Code, Cursor, or
      Codex clients; the setup snippets in the coding-agents guide follow each client's
      documented format but were not run in those clients; implements the `initialize`
      handshake (protocol up to 2025-11-25).

Controlled evidence for UX3–UX5 (2026-12-05): root lint, typecheck, and tests; CLI
integration (41 files); CLI/Studio browser E2E (44 files, 238 tests, run against cached
Chrome for Testing because Google Chrome was not installed). Real-target acceptance
remains with the pilot.

## Core gaps vs e2e (plan 004)

Built 2026-12-09 from plans 012–019. Controlled fixtures and fake or stub models
only; no hosted CI run, real provider, or Google Chrome E2E was exercised.

- [x] **C1 Portable Execution cache** (plan 012). With a `projectId` in config
      (written by `init`), entries are also stored in `.pickle/cache/` for commit, so
      teammates and CI replay without model calls. `--cache-mode read-write|read-only|strict`
      (read-only by default in CI), `pickle cache ls` and `pickle cache stats`.
      `applicationRevision` is opt-in, which resolves the UX5 `git:HEAD` cache-miss gap.
      The cache schema change invalidates existing entries once. **Gap:** `.pickle/cache`
      has no size limit; MCP `start_run` has no cache-mode option.
- [x] **C4 Agent-native loop** (plan 013). `pickle mcp` live browser sessions
      (`open_session`, `observe`, `act`, `locate`, `screenshot`, `close_session`) with
      time limits, secret refusal, and no code execution; `trace.md` per failed result
      and `get_failure_trace`; `pickle init --agent claude|cursor|codex`; `pickle guide`.
      The skill now ships in the CLI package. **Gap:** web only; no sign-in reuse or
      recording in live sessions.
- [x] **C5 Change-aware selection** (plan 014). `pickle run --changed-since <ref>`,
      `--last-failed`, `--max-failures <n>`, and `--repeat-each <n>` (a pass followed
      by a failure is flaky).
- [x] **C8 Models and budgets** (plan 015). OpenAI-compatible endpoints through
      `web.browser.model`; `web.budget` and `@pickle:max-*` tags fail attempts as
      `budget-exceeded` (Replay is free); `pickle doctor --check-model` and Studio
      "Test key" send one disclosed, billed request. **Gap:** budgets are web only.
- [x] **C10 API checks** (plan 016). HTTP request, header, status, JSON-path, and
      JSON Schema steps run without a model; API-only Scenarios open no browser.
- [x] **C11 Services and hooks** (plan 018). `services` in config start before the
      application server with readiness and `exports`; tag-filtered `hooks` run around
      Scenarios and Features. Secrets pass only through `env`.
- [x] **C12 Step-through** (plan 017). `pickle run --step` and Studio "Pause after
      step", separate from Follow; paused time is excluded from timeouts.
      **Gap:** the mobile worker does not pause.
- [x] **C13 Browser providers** (plan 019). Local, CDP, and Browserbase run behind
      one provider contract; custom providers come from `pickle.extensions.ts` and
      are selected with `web.browser.provider`. **Gap:** device providers are deferred.
- [x] **C14 Operations** (plan 014). `pickle upgrade [--run]`. Exit code 3 for
      infrastructure-only failures stays deferred by owner decision.
- [x] **C15 Migration guides.** Cucumber.js with Playwright, Playwright Test, and Cypress.

## Pilot and technical preview

**Gated on UX1–UX3.** Use the [launch and growth plan](docs/launch-and-growth.md)
for assets, ownership, and rollout. Keep the date unset until the primary journey passes.

- [ ] **Real-target evidence.** Deliberate real-application failure showing expected
      outcome, target state, source location, and retry history together (old U2).
- [ ] **F1 — Authenticated setup and repeatable test data.** A documented login/setup
      path runs twice with isolated data, handles expired auth, and keeps secrets out of evidence.
  - [x] Setup Scenarios (`@pickle:setup:`), session reuse (`@pickle:session:`) with in-run
        expiry, and `<secret:NAME>` handles kept out of model input and evidence (web only).
  - [ ] Repeatable, isolated test data between runs.
- [ ] **F2 — Better assertions and Specification health.** QA sees ambiguous actions
      or missing outcomes and can add a meaningful assertion; a broken application still fails.
- [ ] **L1 — Claim audit.** Quick start, website, package README, demo, roadmap,
      and support matrix describe the same candidate and limitations.
- [ ] **L2 — Demonstration package.** One synthetic example shows a meaningful pass,
      deliberate failure, diagnosis, and applicable Replay, with a portable report.
- [ ] **L3 — Support matrix.** Record OS, runtime, browser/device/provider, test app,
      revision, and evidence for each advertised environment. Local Chrome evidence
      does not certify attached CDP, Browserbase, Android, or iOS.
- [ ] **L4 — Pilot.** Observe five external projects. Log version, task, assistance,
      blocker, time, diagnosis accuracy, and return on another day within seven days.
      Target: four of five finish setup → assertion → deliberate failure → diagnosis
      → focused rerun → evidence handoff without maintainer intervention.
- [ ] **L5 — Release operation.** Assign release and support owners; review known
      issues and recovery instructions. After authorized publication, verify the exact
      registry version/dist-tag in a clean project before broad promotion.

Technical preview requires Milestone 0 and UX1–UX3 for its advertised scope and
explicit limitations for everything else. Broader launch requires repeated external
use, resolved repeated blockers, and support capacity. Publication and outreach are
owner actions, not side effects of editing this roadmap.

## Later capabilities

Retain these without committing dates. Pilot evidence decides their order.

- F4 plan maintenance beyond the cache: decide from observed needs whether durable
  authored revisions are required; if built, verify review, full-Scenario validation,
  activation, rollback, eviction survival, and historical provenance end to end.
- F5 visual comparison: compare compatible screenshots or regions, explain
  unavailable or incompatible baselines, and review intentional baseline changes.
  Implemented for web profiles (plan 009): `Then the page matches the "<name>"
screenshot` steps, repository baselines, `--update-snapshots` /
  `--ignore-snapshots`, and Studio "Accept new baseline". Mobile is unsupported.
- F6 simple suite health: pass/flake rate, duration, cache usage, inference count,
  and measured cost where available, with defined denominators and missing data.
  Implemented in Studio (plan 010): a Suite health section on the Runs page over the
  last 10/20/50 finished runs, filtered by suite and target, with per-Scenario and
  per-run details. Measured cost shows "Not recorded": runs record no token usage.
  Follow-ups built: an application revision filter in Studio and the API, and the
  read-only MCP tool `suite_health`. No CLI command and no time-range window.
- F7 reusable flows and project knowledge: reuse authentication, data, and journeys
  with parameters and repository-owned terms; show dependency impact.
- Execution controls: individual Scenario cancellation, manual evidence capture,
  safe pause-after-step, concurrent target filmstrip, and picture-in-picture.
  Follow-mode pause must remain distinct from suspending execution.
- Agent authoring: MCP authoring and maintenance operations over shared contracts.
- C7 exploration: implemented for web profiles (plan 011). `pickle explore [goal]`
  records findings as a persisted Test run marked `exploration.role: "explore"`;
  Studio proposes a Specification per finding through review-before-write, and a
  finding is confirmed only when a confirmation run of the unsaved proposal fails.
  `--changed-since <ref>` passes the names of up to 50 changed files to the
  explorer as a focus hint (a small resolver for C5 to absorb). Studio
  (Runs → Explore…) and MCP (`start_exploration`) start the same exploration
  behind an explicit model-call confirmation, local base URLs only, one at a
  time per project. Not built: a bug-bash mode (parallel explores, Confirm all).
- Planned authoring: coverage exploration, approved plan-to-draft generation,
  selected-step preview, semantic review, grounded autocomplete, and observed
  journey/variant coverage. Preserve source and exploration provenance.
- Guarded maintenance: evidence-based failure classification with override,
  bounded repair proposals, full validation, suite circuit breaker, quarantine
  with owner/expiry, and explicit delivery policy. Never heal application regressions.
- Scale: deeper trends and suite-health ranking, explained change-impact selection
  with full-suite fallback, PR annotations, remote-target parity,
  and physical devices when the adapter supports them.
- Hosted collaboration: decide only after local workflows demonstrate repeat use;
  synchronization, access control, audit logs, and multi-user review remain future scope.

## Measurement and completion

Record exact candidate, environment, command/session, outcome, skipped cases,
artifact location, defect, retest, and responsible owner for every gate.
Use `passed`, `failed`, `blocked`, or `not run`; keep implementation status separate.

Track first-green timing, correct failure diagnosis without rerun, failed-step
evidence completeness, successful maintenance and rerun, Replay eligibility/hits,
inference count, and seven-day repeat use. Initial aspirations are five minutes
from `pickle init` to first green with a key present and 80% diagnosis without
rerun; neither has been measured here. Measure plan-to-passing time only when built-in authoring
exists, and repair/selection safety only when those features are available.
