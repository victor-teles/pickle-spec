# Plan 001: Re-sequence the roadmap around ease of use and platform interaction

> **Executor instructions**: This is a direction plan. Its first deliverable is a
> rewritten `ROADMAP.md` (Step 1). Each milestone below is then executed as its own
> slice (via `/factory build` on this plan with a milestone ID, or a follow-up plan
> per milestone). Adapt routine implementation details to current code, preserve the
> protected contracts, and run the listed checks. Escalate only the STOP conditions.
> Update `.factory/plans/README.md` as milestones complete.
>
> **Drift check**: `git diff --stat 90212e4 -- ROADMAP.md PRODUCT.md packages/cli/src packages/studio/src packages/web/src/adapter apps/docs/content/docs apps/example`
> and `git status --short`. Reconcile routine drift; re-verify any evidence line
> below that drift touches before acting on it.

## Status

- **Priority**: P1
- **Effort**: L (roadmap rewrite S; milestones M–L each)
- **Risk**: MED — touches config shape, CLI flags, and Studio IA; no external users yet
- **Depends on**: none
- **Category**: direction
- **Planned at**: commit `90212e4`, 2026-09-24, clean worktree

## Resolved decisions (owner, 2026-09-24)

1. Pilot and technical preview come **after** UX1–UX3.
2. UX4's config-write contract (Studio patch schema covering web profile `baseUrl`,
   `browser.modelName`, `server`) and UX5's read-only `pickle mcp` surface are **approved**.
3. No credential-free bundled demo. `init` generates a runnable Feature against the
   user's own app.
4. **Merge the two web config shapes.** The profile shape (`executionTargetProfiles.<id>.web`)
   is canonical. A one-time Execution cache invalidation caused by the fingerprint change is
   accepted. Note it in the changelog/docs rather than engineering around it.

## Why this matters

Milestone 0 (release candidate quality) is done, and most of Milestone 1 has controlled
evidence. But the product is still hard to use before those strengths show. `pickle init`
generates a stub that _blocks_ the built-in web adapter, and the quick start has users
delete and replace it. Keys saved in Studio are ignored by `pickle run`. Studio has no
way to create a first Specification, hides the failure message on a separate tab, and
exposes run mode, target, and suite only through the command palette or not at all.

The current roadmap would send five external pilot users (L4) into these blockers. It
would then measure friction we can already see in the code. This plan moves UX
work ahead of the pilot. The pilot then measures the product we intend to ship.

## Current state (verified evidence, commit `90212e4`)

### CLI and first run

- `packages/cli/src/configuration/project.ts:22-64`: `pickle init` writes only a
  2-key `pickle.config.jsonc` and a `pickle.extensions.ts` whose adapter throws
  `'Configure an execution target in pickle.extensions.ts before running scenarios'`.
  It creates no Feature file, `.env.example`, or `.gitignore` entry. `check` and `doctor`
  fail immediately with "matches no files".
- `packages/cli/src/run/project-run/targets.ts:75`: `configuredAdapter` returns
  `context.extensions.adapter` before considering `web`, so the init stub shadows a
  top-level `web` block.
- `apps/docs/content/docs/web/quick-start.mdx`: 5 steps. It deletes `pickle.extensions.ts`,
  replaces the config, hand-writes a Feature with `@pickle:state:active`, and creates `.env`.
  About 10 concepts appear before the first green run, and Studio is absent.
- `packages/cli/src/studio/studio-project.ts:500-505`: `resolveConfigSecrets` (keychain
  keys saved in Studio) is only called from `studio-command.ts:200,273`, never from
  `pickle run`. It returns early when `!config.web`, so profile-based configs
  (`executionTargetProfiles`, the documented shape) never receive the key, even in Studio.
- `studio-project.ts:225-233`: readiness accepts any provider's env var (e.g.
  `OPENAI_API_KEY` for an Anthropic model).
- There are two web config shapes (top-level `web` vs `executionTargetProfiles.<id>.web`) that
  behave differently in adapter selection, secrets, and Studio authoring model
  (`studio-command.ts:258` reads only top-level `web`).
- `packages/web/src/adapter/session/web-browser-options.ts:60-63`: unmapped providers
  produce `Set , or web.browser.modelApiKey.`. Browserbase missing keys yield the
  generic `Required value is missing` (`stagehand-factory.ts:96,99`).
- `packages/spec/src/identity/identity-management.ts:266`: a Feature without
  `@pickle:state:*` fails with "Run pickle migrate to add missing metadata."
- `pickle run` has 27 options (`run-command-definition.ts:127-192`) without defaults in
  help. "profile" means three things (`--profile`, `--fast`→`web.profile`, config
  `executionTargetProfiles`). `--retries` sets only infrastructure retries. There are three
  evidence settings (`--screenshot`, `--evidence`, `artifacts.capture`).
- The run summary (`packages/cli/src/run/run-report.ts:541-557`) never prints the run ID,
  storage location, report path, or next step (`pickle studio`, `--rerun <id> --failures`).
- `doctor` (`packages/cli/src/doctor/doctor.ts:57-82`) aborts on the first `check` error,
  and it does not probe the model key, `baseUrl` reachability, `server.command`, or stub shadowing.
- There is no watch mode, codegen/recording, or MCP. AI authoring requires a user-written
  `authorSpecification` in `pickle.extensions.ts`.
- `apps/example/pickle.config.jsonc` uses top-level `web` but its `smoke` script passes
  `--profile web` (likely `Unknown execution target profile "web"`, `config.ts:125`).

### Studio (`packages/studio/src/`)

- Navigation: Specifications / Runs / Settings. Settings has no URL. `showArea` pushes `/`
  (`features/studio/use-studio-navigation.ts:42-51`), so reload or back leaves Settings.
- The "Scenario table" and "Needs attention" list promised by `PRODUCT.md` are not rendered.
  `features/specifications/specification-results.tsx` is imported nowhere.
- Scenario steps are not readable outside edit mode. Browse shows an empty "Browser
  preview" (`specifications-workbench-empty.tsx:83-93`).
- There is no "New Specification" action or template. Creation is only possible through the AI panel
  while editing an existing Specification (`specification-editor.tsx:220-221,467-475`).
  An empty project cannot start in Studio.
- The editor has no inline markers, no ⌘S, and step completion matches only full `Given …` text
  (`documents/gherkin-language.ts:100`).
- Run Specification / Run Scenario / Edit live in a right panel hidden by default
  (`specifications-workbench.tsx:67-71`). Target choice and Cache refresh exist only in the
  command palette (`command-palette.tsx:159-187,330-335`). `StudioRunRequest`
  (`features/runs/run.contracts.ts:10-20`) has no cache-only/Replay-only mode. `suite`
  exists in the contract but no UI sends it.
- The failure message is only in Diagnostics. The workbench timeline filters to
  `['Step','Resolved action']` (`specifications-workbench-focus.tsx:369`). From Runs to the
  error takes about 4–6 clicks (attempt dropdown, `run-attempts.tsx:101-165`, with no results table).
- Rerun from run detail lands on the Runs list, not the new run (`runs/runs.tsx:108-111`).
- The Plan tab defaults to Canvas and exposes fingerprint/schema/revision internals
  (`execution-plan-panel.tsx:196-238`).
- Settings leads with "Clear Execution cache" (`execution-cache-settings.tsx:283-292`).
  Adapter and capabilities are free text. Credentials are free-text name+secret with no provider
  guidance (`credential-settings.tsx:62-79`). Base URL, model, and browser options are file-only
  (`project/project.schemas.ts:69-73` accepts only suites and profiles).
- The Runs table has 10 columns led by Compare/Pin, with run IDs as the primary label (`run-table.tsx:59-68`).
- Below 1024px all side panels are hidden, leaving only the empty preview.

### Strengths to preserve

Honest state language, the live browser preview with Follow, the queue with totals, the three-step
Replay divergence explainer, deep-linkable run/result/artifact URLs, disk-conflict
detection and review-before-write for AI proposals, inline locator editing, empty-state
copy, skeletons, and accessibility labelling.

### Protected product contracts (from `PRODUCT.md` and `ROADMAP.md`; do not weaken)

1. Feature files and Git are the system of record. Studio is a local operator, and it never pushes.
2. Local-first: no hosted API/auth/storage. Studio binds loopback with a session token
   and origin checks.
3. Never report Replay after inference. Adaptive fallback, cache miss, and divergence stay
   distinguishable. Results use exact states, never a collapsed "broken test".
4. A saved interaction is not a validated Scenario. Repairs never weaken assertions.
5. WCAG 2.2 AA, full keyboard access, reduced motion, focus preserved in live updates.
6. Studio uses shadcn Mira (`base-mira`) per `DESIGN.md` and `packages/studio/AGENTS.md`.
7. `PRODUCT.md` states that public shapes may change without a compatibility layer (no
   external users). Config/CLI renames below rely on this. Still record them in
   docs and `pickle migrate` where cheap.

## Commands you will need

| Purpose                  | Command                                       | Expected            |
| ------------------------ | --------------------------------------------- | ------------------- |
| Lint + format check      | `bun run lint`                                | exit 0              |
| Typecheck                | `bun run typecheck`                           | exit 0              |
| All unit/package tests   | `bun run test`                                | exit 0              |
| CLI unit tests           | `bun run --cwd packages/cli test:unit`        | pass                |
| CLI integration          | `bun run --cwd packages/cli test:integration` | pass                |
| CLI/Studio E2E (browser) | `bun run --cwd packages/cli test:e2e`         | pass                |
| Studio package tests     | `bun run --cwd packages/studio test`          | pass (builds first) |
| Studio against example   | `bun run studio`                              | Studio URL printed  |
| Docs site                | `bun run docs:build`                          | exit 0              |

## Implementation rules relevant to this plan

- Studio work follows `packages/studio/AGENTS.md` and `DESIGN.md`. Reuse Mira
  primitives already in the registry before adding new ones. The CLI owns process
  lifecycle and injects project gateways into Studio.
- Use the domain terms from `PRODUCT.md` in code and docs. Add a plain-language
  _display_ layer (labels, tooltips, glossary) instead of renaming domain concepts.
- Every UI change keeps keyboard access and visible focus. Extend the existing Studio E2E
  accessibility coverage (U7 fixtures: 320/390px reflow, 200% scale, reduced motion,
  Axe) rather than creating new test infrastructure.
- Error messages name the failing thing, the valid alternatives, and the next command.
- camelCase names, no SCREAMING_SNAKE constants, and named `type`s for casts (root `CLAUDE.md`).
- Bun APIs over Node equivalents. Adding a dependency needs approval (see STOP).

## Scope

**In scope**

- `ROADMAP.md` rewrite (Step 1), and `PRODUCT.md` sentences that the new direction
  contradicts (the Scenario table / Needs attention promise, Studio-first onboarding).
- Milestones UX1–UX5 below: `packages/cli/src/**`, `packages/studio/src/**`,
  `packages/web/src/adapter/**` (error messages, secrets), `packages/spec` (Feature state default only),
  `apps/example/**`, `apps/docs/content/docs/**`, and the related tests.
- `.factory/plans/README.md` status.

**Out of scope**

- Hosted sync, accounts, multi-user review (they stay in "Later").
- Durable plan revisions (old F4). Keep that deferred until pilot evidence asks for it.
- Visual comparison (F5), reusable flows (F7), and mobile/remote target certification. Those stay
  in the backlog; mobile UX is not advanced by this plan.
- Publishing, registry releases, and pilot outreach. These are owner actions.

## Steps

### Step 1: Rewrite `ROADMAP.md` around the new milestone order

Keep the Product direction's four principles, the completed Milestone 0 (S1–S6), and the
evidence-recording rules in "Measurement and completion". Replace Milestones 1–3 with:

- **Milestone 0: Reproducible release candidate**: unchanged, done.
- **UX1 First green in five minutes (P0)**
- **UX2 Studio as the QA home (P1)**
- **UX3 Failure to fix on one screen (P1)**
- **UX4 Configure without editing files (P1)**
- **UX5 Platform interaction: watch, CI, agents (P2)**
- **Pilot and technical preview**: the old U1/U2 open items, L1–L5, and the old F1 (auth/test
  data) and F2 (assertion health) as pilot-driven. It is gated on UX1–UX3.
- **Later**: old F4–F7, execution controls, planned authoring, guarded maintenance,
  scale, hosted collaboration.

Carry the completed U3–U7 evidence links forward under their new homes (U3→UX3,
U4/U5→UX3, U6→UX5 portable handoff, U7→"accessibility baseline, must not regress").
Update the time-to-first-green metric: measure `init` → first green, with a 5-minute target
for a local app with a key present.

**Evidence**: `ROADMAP.md` links resolve (`rg -o '\]\(([^)]+)\)' ROADMAP.md` targets exist);
no milestone claims verification it lacks.

### Step 2: UX1 — First green in five minutes

Outcome: a new user runs `pickle init`, answers ≤ 3 prompts, and `pickle run` goes green
against their app. `pickle studio` then shows that run.

1. **Interactive `init`** (`configuration/project.ts`). Prompt for app URL (default:
   detect from `package.json` dev script port, else `http://localhost:3000`), model
   provider, and whether to start the dev server. Honor `--yes` with defaults. Write:
   - `pickle.config.jsonc` with one `executionTargetProfiles.web` profile (the
     documented shape; see `apps/docs/examples/web-quick-start/pickle.config.jsonc`),
   - `features/example.feature` with `@pickle:state:active` and one real assertion
     against the given URL (title or visible heading),
   - `.env.example` naming the provider variable, and `.gitignore` entries for `.env` and
     `.pickle/`.
   - Do **not** generate `pickle.extensions.ts` by default. Add `pickle init --adapter custom`
     to produce it.
   - Never overwrite existing files (keep the current skip behavior).
2. **One web config shape (approved merge).** `executionTargetProfiles.<id>.web` is
   canonical. Normalize a legacy top-level `web` into an implicit `executionTargetProfiles.web`
   at config load, and have `pickle migrate` rewrite the file to the profile shape, so adapter
   selection, secrets, and Studio authoring read one form. Update docs and `apps/example` to use only
   the profile shape. The one-time Execution cache invalidation is accepted. Let an extensions adapter win only when a profile names a custom
   adapter, never silently over a configured web profile.
3. **Secrets everywhere.** Call `resolveConfigSecrets` from `pickle run` and `doctor`. Apply
   the key to every web profile, not only top-level `web`. Readiness must require the
   variable for the _configured_ provider.
4. **Feature state default.** A Feature without `@pickle:state:*` is treated as `active`
   with a `check` warning, not an error. Confirm with `packages/spec` tests that selection
   semantics for explicit states are unchanged.
5. **Doctor as the setup coach.** Report `check` failures as ✖ items instead of
   aborting. Add probes: model key present for the provider, `baseUrl` reachable (HEAD/GET with
   short timeout), `server.command` starts when configured, and an extensions adapter
   shadowing a web profile. Every ✖ carries a fix command.
6. **Actionable errors.** Unknown profile or suite lists the valid IDs. Unmapped providers
   say "set web.browser.modelApiKey". Browserbase/CDP errors name the missing variable or the
   underlying connection error. Commander usage errors append `Run pickle <cmd> --help`.
7. **Run summary next steps** (`run-report.ts`): print the run ID and then, on failure,
   `pickle studio` (deep link to the run if Studio is running) and
   `pickle run --rerun <id> --failures`.
8. **Docs and example.** Rewrite `web/quick-start.mdx` as: install → `pickle init` →
   `pickle run` → `pickle studio`. Fix `apps/example` (profile shape matches its scripts;
   remove the hard-coded run ID in `export`). Align README install commands with the docs.

**Evidence**: a CLI E2E test in `packages/cli` runs `init --yes` against the
existing local browser fixture app, then `check`, `doctor`, and `run` with a stubbed provider
(reuse existing fixture/automation factories), and asserts green plus a summary with run ID.
Unit tests cover the normalization, secrets in `run`, the state default, and each new error
string. A manual timed run against a real app is recorded in the QA record (not a gate for
merging).

### Step 3: UX2 — Studio as the QA home

Outcome: a QA user can create, read, run, and track Specifications without leaving Studio.

1. **Routes for every area.** Add `/settings` (and sub-anchors per section). Unknown URLs show
   a not-found state with a link home instead of silently falling back.
2. **Specifications overview.** The browse state shows the selected Specification as a
   read-only Gherkin view with per-Scenario last result and one-click Run. Revive or
   replace `specification-results.tsx` (Scenario table + Needs attention) instead of writing
   parallel components. The rail shows last-result marks per Scenario.
3. **Visible run controls.** Put a split Run button in the always-visible action bar:
   Run (current target), Run failed only, Refresh cache, Replay only (cache-only), and Run
   suite ▸. Show the chosen execution target next to it. Add `cacheOnly` to
   `StudioRunRequest` and wire it through the CLI gateway. Wire `suite` from UI.
   Blocked runs show a disabled button with the reason, not a hidden one.
4. **New Specification.** A dialog (path + template: blank, login check, page smoke) from
   the rail, the palette, and the empty-project onboarding card. The AI proposal remains an
   optional mode of the same dialog when authoring is configured.
5. **Editor basics.** Inline Monaco markers from debounced parse/preview, ⌘S to save, step
   completion that matches text after the keyword, and nav stays visible in edit mode with an
   unsaved-changes guard.
6. **Command palette parity.** Add Go to Specifications/Runs/Settings, New Specification,
   Edit current, and Run with target. Publish the shortcut list (`?`).
7. **Narrow screens.** Keep the rail available below 1024px (drawer), so the preview is never
   the only visible region.

**Evidence**: Studio E2E covers the empty project → New Specification → Run → green result,
reload on `/settings`, cache-only run from the split button (asserts zero inference
and Replay outcome using existing controlled Replay fixtures), and the U7
accessibility suite at 320/390px.

### Step 4: UX3 — Failure to fix on one screen

Outcome: from any failed result, the user sees _why_, _where_, and _what to do next_
without switching tabs.

1. **"Why it failed" block** at the top of result Overview and the workbench focus:
   failed step text, `step.message`, expected outcome, screenshot, source location
   (file:line, open-in-editor), and retry count. Show `step.message` on the failed timeline
   entry, and include Diagnostics entries in the workbench timeline filter.
2. **Run detail results table** replacing the attempt dropdown: failures first, state,
   Scenario, target, duration, cache outcome. Rerun navigates to the new run.
3. **Plain-language layer.** Add a display glossary (tooltips and one Studio "What does this mean?"
   popover) for Adaptive fallback, Cache outcome, divergence, sealed prefix, and infrastructure
   error. Rewrite labels such as "Replay didn't match at step 4 → AI took over". Move fingerprint,
   schema, sequence, and timing-precision fields behind "Technical details". Keep the
   domain terms in data and docs.
4. **Plan tab defaults to List**, with Canvas one toggle away. Explain divergence _reason_
   where runner events carry it. If they do not, record the gap instead of inventing text.
5. **Runs table reordered**: state, Specification, when, duration, and target. Compare/Pin/Import
   move into row and header menus.

**Evidence**: Studio E2E on the existing deliberate-failure fixture asserts the Why block
contents without tab changes, the results table ordering, and Rerun landing. This also closes
the controlled half of old U2. Real-application verification stays in the Pilot milestone.

### Step 5: UX4 — Configure without editing files

Outcome: base URL, model/provider, credentials, and dev-server settings can be set in
Studio Settings, written back to `pickle.config.jsonc` preserving comments.

1. Extend the config patch schema (`project/project.schemas.ts`) to cover the web
   profile's `baseUrl`, `browser.modelName`, and `server`. This Studio↔CLI contract change
   is approved (Resolved decision 2).
2. Credentials: provider picker → key field → stored in keychain under the variable name
   the provider needs. Includes a "Test key" action that runs the doctor probe.
3. Reorder Settings: Target & app, Credentials, Suites, Repository, then Execution cache
   (destructive actions last, with confirmation). Use selects for adapter/state fields and
   helper text on every field.
4. Onboarding "blocked" states deep-link to the exact Settings field. The dismissed
   onboarding card can be reopened from the palette.

**Evidence**: Studio E2E edits base URL and key in UI, then runs green. A unit test
proves comment-preserving config writes.

### Step 6: UX5 — Platform interaction: watch, CI, agents

Outcome: Pickle Spec fits into the loops developers already use.

1. `pickle run --watch`: rerun affected Scenarios on Feature file save (Bun file watcher).
   Studio reflects the runs live.
2. CI recipe (old F3): `pickle init --ci github` writes a workflow using `--cache-only`,
   JUnit output, and correct exit codes. The failure archive opens with `pickle import` or in Studio.
3. Default authoring: ship a built-in `authorSpecification` using the configured web
   model, so "Propose Specification" works without custom extensions (respects protected
   contract 4; proposals remain review-before-write).
4. Read-and-run local MCP server (`pickle mcp`): list Specifications, check readiness, start
   a run, stream events, and fetch results/artifacts. No authoring writes in this slice.
   The new surface is approved (Resolved decision 2). Adding an MCP SDK dependency still
   needs approval.

**Evidence**: CLI integration tests per item. The MCP server is tested with a scripted client
against the controlled fixture.

## Test plan

Covered per milestone above. All new behavior extends existing suites:

- CLI unit/integration/E2E in `packages/cli` (model after existing
  `tests/integration` and E2E fixtures).
- Studio E2E through `bun run --cwd packages/cli test:e2e`, extending the U4–U7
  controlled acceptance tests referenced in `docs/roadmap-qa-ux-review.md`.
- Root `bun run lint`, `bun run typecheck`, and `bun run test` must pass at the end of each milestone.

## Done criteria

- [ ] `ROADMAP.md` reflects UX1–UX5 → Pilot → Later, with carried-forward evidence links
- [ ] UX1: `init --yes` → `run` green in the CLI E2E; `pickle.extensions.ts` no longer
      generated by default; keychain keys work in `pickle run` for profile configs
- [ ] UX2: Studio can create, read, and run a Specification in an empty project; `/settings`
      survives reload; cache-only run available from UI
- [ ] UX3: failure reason, step, screenshot, and source visible on Overview without tab changes
- [ ] UX4: base URL and credentials editable in Settings with comment-preserving writes
- [ ] UX5: watch mode, CI recipe, built-in authoring, and read-only MCP shipped
- [ ] U7 accessibility suite still passes after each Studio milestone
- [ ] Root `bun run lint`, `bun run typecheck`, and `bun run test` exit 0 per milestone

## STOP conditions

- Contract changes beyond those approved in Resolved decision 2 (e.g., write access in
  MCP, config patch fields other than web `baseUrl`/`browser.modelName`/`server`).
- Any new dependency (e.g., an interactive prompt library for `init`, an MCP SDK) needs
  approval. Prefer Bun built-ins and `commander` already in use.
- If merging the config shapes would change behavior beyond a one-time cache
  invalidation (e.g., a different adapter or base URL gets selected for an existing config),
  stop and report.
- If runner events lack the data for the "Why it failed" block (expected outcome, source
  location), report the gap. Do not synthesize text in Studio (protected contract 3).
- If defaulting missing Feature state to `active` conflicts with suite selection semantics
  in `packages/spec`, keep the error and have `init`/`check --fix` insert the tag instead.

## Maintenance notes

- The display glossary (UX3) becomes the single place for user-facing term wording. Docs
  and Studio should import from it, not duplicate it.
- UX2's split Run button is the future home for pause/cancel-per-Scenario (Later: execution controls).
- Revisit old F4 (durable plans) only if pilot users hit cache eviction losing locator edits.
- Reviewers should scrutinize: config normalization vs cache fingerprint, secrets never
  appearing in evidence/logs (re-run the S4 canary tests), and focus handling in the new
  split button and dialog.
