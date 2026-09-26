# Plan 002: Make Studio the QA home (UX2)

> **Executor instructions**: Deliver the outcome below within scope. This plan
> expands `ROADMAP.md` milestone UX2 and Step 3 of
> `.factory/plans/001-ux-first-roadmap.md`, and it supersedes that step. Adapt routine
> implementation details to current code. Keep the protected contracts and run the
> listed checks. Fix failures your change causes. Escalate only the STOP conditions.
> When a slice lands, update the UX2 row in `.factory/plans/README.md` and the UX2
> checkboxes in `ROADMAP.md`.
>
> **Drift check**: `git diff --stat 90212e4 -- packages/studio/src packages/cli/src/studio packages/cli/tests/e2e/studio apps/docs/content/docs/guides/studio.mdx DESIGN.md PRODUCT.md`
> and `git status --short`. At planning time the worktree had UX1 uncommitted
> (CLI config, secrets, doctor, and init changes). Those changes do not touch
> `packages/studio/src`. Reconcile routine drift. Re-verify any excerpt below that
> the drift touches before you act on it.

## Status

- **Priority**: P1
- **Effort**: L (six slices, each S–M)
- **Risk**: MED. It changes Studio navigation, the run control surface, the editor, and one internal Studio↔CLI request field.
- **Depends on**: `.factory/plans/001-ux-first-roadmap.md` UX1. UX1 is done in the working tree. It provides the single web profile shape and secrets in `pickle run`/Studio.
- **Category**: direction (Studio UX)
- **Planned at**: commit `90212e4`, 2026-09-24. UX1 work is uncommitted in the worktree. `packages/studio/src` is clean against `90212e4`.

## Why this matters

Studio can inspect a run in detail, but a QA user cannot do daily work there.
Settings has no URL and is lost on reload. Browsing a Specification shows an empty
"Browser preview" instead of its Scenarios. Run, target, cache refresh, and suites
are spread across a hidden right panel and the command palette. An empty project
cannot create its first Specification in Studio. Edit mode hides navigation and has
no ⌘S. UX2 lets a user create, read, run, and track Specifications without leaving
Studio. The external pilot is gated on this milestone (`ROADMAP.md`, "Pilot and
technical preview": gated on UX1–UX3).

## Outcome and acceptance behavior

A user can do all of the following in Studio without editing files by hand or
using the command palette:

1. Reload or share any area URL, including `/settings`, and land on the same view.
   An unknown URL shows a not-found state with a link home.
2. Select a Specification and read its Scenarios and steps. Each Scenario shows its
   last known result per execution target profile, and failures are listed under
   **Needs attention**.
3. Start a run from an always-visible control, choosing the target, failed-only,
   Refresh cache, Replay only (cache-only), or a suite. When a run is blocked, the
   control stays visible, is disabled, and states the reason.
4. Create a Specification from a template: from the rail, from the palette, and
   from the empty-project onboarding card.
5. Edit with inline Gherkin error markers and ⌘S/Ctrl+S save. Step completion
   works after the keyword. Top navigation stays visible in edit mode, and an
   unsaved-changes guard protects edits.
6. Reach every action above from the command palette, and open a shortcut list
   with `?`. Below 1024px, the rail is still usable.

## Current state (verified at `90212e4`)

Paths are relative to `packages/studio/src` unless noted.

### Routing and navigation

- Studio uses a hand-written router over `history.pushState`, not TanStack route
  matching. `routes/_studio.$.tsx` and `routes/_studio.index.tsx` render `null`.
  `routes/_studio.lazy.tsx` renders `StudioPage` for every path. Keep this design;
  do not migrate to TanStack file routes in this plan.
- `features/studio/studio-route.ts` defines `StudioRoute`. The kinds are
  `specifications | specification | scenario | runs | run | result | artifact | not-found`.
  `parseStudioRoute` maps `/` to `specifications` and returns `not-found` for
  unknown paths. `studioRouteHref` excludes `not-found`.
- `features/studio/use-studio-navigation.ts`:
  - `studioAreas = ['Specifications', 'Runs', 'Settings']`.
  - `areaForRoute` returns `'Runs'` for run kinds and `'Specifications'` for all
    other kinds, including `not-found`. An unknown URL silently shows Specifications.
  - `showArea('Settings')` pushes `/` and sets `area` in local state (lines 42–51).
    Reloading or going back leaves Settings.
- Edit mode is component state, not a route. `useStudioController` holds
  `const [authoring, setAuthoring] = useState(false)`.
  `features/studio/studio-topbar.tsx` hides the `<nav aria-label="Studio">` and the
  Commands button when `authoring` is true.
- `features/settings/settings.tsx` renders the sections in this order:
  `ExecutionCacheSettings`, `SuiteSettings`, `ProfileSettings`,
  `CredentialSettings`, `RepositorySettingsContainer`. The sections have no anchor ids.
  UX4 reorders the sections. Do not reorder them here.
- The unit tests are `tests/unit/studio/studio-route.test.ts`. The E2E tests are
  `packages/cli/tests/e2e/studio/studio-routing.test.ts` (refresh restoration,
  brand-click home).

### Specifications area

- `features/studio/studio-app.tsx` renders `SpecificationsScreen`. When not
  authoring, it shows `SpecificationsWorkbench`. When authoring, it shows
  `SpecificationDetail` → `SpecificationHeader` with the Monaco editor.
- `features/specifications/specifications-workbench.tsx` lays out:
  - `WorkbenchActionBar`: batch-only report, **Rerun failed**, **Back to
    Specifications**, a summary, and panel toggles. In browse mode it has no Run control.
  - `WorkbenchPanels` → `WorkbenchLayout`, with a left rail, a center
    `WorkbenchPreview`, a bottom `EvidenceDock`, and a right `WorkbenchDetails`.
  - Default visibility is `{ bottom: true, left: true, right: false }` when
    horizontal. Below 64rem (`useWorkbenchOrientation`, `(min-width: 64rem)`),
    the default is `{ bottom: false, left: false, right: false }`. That leaves
    only the empty preview visible.
- The right panel `BrowseDetails` in `specifications-workbench-focus.tsx` (≈506–585)
  holds **Run Scenario**, **Run Specification**, and **Edit Specification**. It is
  hidden by default.
- `specifications-workbench-rail.tsx` has Queue and Specifications tabs. It has one
  **Run all Specifications** button and a per-Scenario **Run** button. Neither
  control offers a target, cache, or suite choice.
- In browse mode, the center pane shows
  `specifications-workbench-empty.tsx` `PreviewEmptyState`, which reads
  "Scenario ready to run" or "Select a Scenario". Steps are not visible anywhere
  outside edit mode.
- These components are **orphaned**. Grep finds no importer outside their own files:
  - `specification-results.tsx` composes `ScenarioTable`, `AttentionList`, and
    `ResultInspector`.
  - `scenario-table.tsx`: a Scenario × profile table with `ResultMark` cells, a
    per-row `RunControlButton`, and row focus management.
  - `attention-list.tsx`: "Needs attention" from `attentionCells` in
    `features/runs/result/run-view.ts`.
    They consume `MatrixCell` from `run-view.ts`:
    `{ scenarioId, scenarioName, profileId, state: TestResultState | 'running', result?: TestResult }`.
    `useLiveRun` already derives `cells` for the selected Specification from the live
    run (`features/runs/use-live-run.ts`, `useSelectedLiveRun`).
- `PRODUCT.md:36` promises: "Studio lists and authors Specifications, starts
  scoped test runs, and diagnoses live results in the Scenario table, Needs
  attention list, and step timeline."

### Last results: no data source exists

- `TestRunSummary` (`packages/runner/src/results/store/test-run-store-types.ts:46-61`)
  has run-level fields only: `specificationUris`, `executionTargetProfileIds`,
  `state`, `resultCount`, and so on. It has **no per-Scenario results**.
- The per-Scenario results are in each run's `TestRunManifest.results`. The CLI
  gateway loads them with `loadPersistedRun(root, id)`, as in
  `packages/cli/src/studio/studio-command.ts` `snapshot(id)`.
- History is injected through `StudioHistoryGateway`
  (`features/history/history.contracts.ts`) and implemented in
  `packages/cli/src/studio/studio-history.ts` (`createStudioHistoryGateway`).

### Run request and controls

- `features/runs/run.contracts.ts`:
  ```ts
  export interface StudioRunRequest {
    planValidation?: StudioPlanValidationRequest;
    suite?: string;
    profiles?: readonly string[];
    paths?: readonly string[];
    scenarioName?: string;
    scenarioId?: string;
    rerunId?: string;
    failures?: boolean;
    refreshCache?: boolean;
  }
  ```
  It has no `cacheOnly`. `features/runs/run.schemas.ts` `studioRunRequestSchema`
  mirrors these fields with Zod.
- The CLI already supports cache-only runs.
  `packages/cli/src/run/project-run/types.ts` `ProjectRunOptions.cacheOnly`.
  `startProjectRun` (`packages/cli/src/run/execute-run.ts:~165`) throws
  `'--refresh-cache cannot be combined with --cache-only'`. The Studio gateway
  (`packages/cli/src/studio/studio-command.ts`, `studioRunGateway.start`) passes
  `refreshCache` and `suite` but not `cacheOnly`.
- The target choice (`selectedProfileId`) is set only from the palette's
  "Run target" group (`features/studio/command-palette.tsx` ~169–183).
  `useLiveRun.startNewRun` applies it through `targetNewRun`
  (`command-palette-model.ts`). No UI sends `suite`. Cache refresh exists only as
  the palette's "Refresh" action (`studioActions.refreshSpecification`).
- Readiness: the server provides `project.readiness`, `specification.canRun/runReasons`,
  and `scenario.readiness`. `studioRunReadiness`
  (`packages/cli/src/studio/studio-project.ts`) accepts a `StudioRunRequest`.
  `sameStudioRunRequest` in `features/onboarding/first-run-onboarding-model.ts`
  compares request fields and must include any new field.
- `features/runs/run-control-button.tsx` is a `Button` with `blocked` and `busy` props.

### Creating Specifications

- `PUT /api/documents` (`features/documents/document.routes.ts`) accepts
  `{ uri, source, expectedRevision?, create? }`. `validateWriteTarget`
  (`features/documents/documents.ts:144-166`) rejects paths outside the project
  or outside the configured Specification globs. It raises `DocumentConflictError`
  (HTTP 409) when `create` targets an existing file.
- Creation today is only the "New Specification path" field plus
  **Propose Specification** inside the editor of an _existing_ Specification
  (`features/documents/specification-editor.tsx` ~216–245, ~467–482). It requires
  AI authoring. The client cannot tell whether `propose` is available.
  `StudioProject.model` is set even when `authoring.propose` is undefined
  (`features/project/project.ts:23`), and the route returns
  `unavailable('AI assistance is unavailable')`.
- `pickle init` writes this Feature (`packages/cli/src/configuration/project-init.ts:~285-295`):
  ```gherkin
  @pickle:state:active
  Feature: Home page

    Scenario: Visitor opens the home page
      Given I am on the home page
      Then "<heading>" should be visible
  ```
  Templates must use the same shape.
- The onboarding state `empty-project` comes from
  `features/onboarding/first-run-onboarding-model.ts`. It is rendered by
  `first-run-onboarding.tsx`.

### Editor

- `features/documents/gherkin-editor.tsx` wraps Monaco with a Monarch tokenizer and a
  completion provider. It registers no commands, so it has no ⌘S, and it sets no markers.
- `features/documents/gherkin-language.ts` `gherkinCompletions` filters on the
  _last whitespace token_ (`currentToken`). After `Given I am`, the prefix is `am`,
  so it matches only items whose label starts with `am`. Catalog steps are stored
  with their keyword (`"Given I am on the home page"`), so completion after the
  keyword never matches. The tests are in
  `tests/unit/documents/gherkin-language.test.ts`.
- `SpecificationEditorController.save()` posts `/api/documents/preview` and then
  writes. A parse failure reaches the user only as a text error through
  `requestError`. `readSpecificationDocument` (`packages/spec/src/authoring/specification-document.ts:122`)
  uses `@cucumber/gherkin`. Its parser errors carry `location { line, column }`,
  which the route discards today.
- The discard confirmation exists: `requestView()` opens `discardOpen` when `dirty`.

### Palette and shortcuts

- `features/studio/use-command-palette.ts` toggles on ⌘K/Ctrl+K.
- `command-palette.tsx` has these groups: Actions (Run all, Run Specification,
  Run Scenario, Refresh, Cancel), Specifications, Scenarios, Runs, and Run target.
  It has no navigation items, no New Specification, no Edit, and no shortcut list.
- `command-palette-model.ts` `commandActionAvailability` computes enabled actions.
  Its tests are in `tests/unit/studio/command-palette-model.test.ts`.

### Available primitives (`src/components/ui`)

accordion, badge, button, button-group, card, checkbox, collapsible, command,
dialog, dropdown-menu, input, input-group, label, resizable, result-mark,
scroll-area, select, separator, skeleton, spinner, switch, table, tabs,
textarea, toast, tooltip. There is no `kbd`, `sheet`, or `alert-dialog`.

### Design constraints (quoted)

- `DESIGN.md:147`: "Below 1024px the master rail stacks above the detail pane.
  Global navigation stays labeled, and dense data retains horizontal scrolling
  instead of shrinking into unreadable columns."
- `PRODUCT.md:76`: "Studio must meet WCAG 2.2 AA, support complete keyboard
  navigation, honor reduced motion, and preserve focus during live updates."
- `packages/studio/AGENTS.md`: every control is a shadcn Mira (`base-mira`)
  primitive or a composition of them. Add a missing primitive with
  `bunx shadcn@latest add <name>` from `packages/studio`. Do not hand-roll styled
  elements. Keep route files composition-only, and colocate code by feature under
  `src/features/<feature>`.

### Protected contracts (do not weaken)

1. Feature files and Git are the system of record. Studio writes Specifications
   only through the existing document routes, with their revision and conflict
   checks and glob confinement. Studio never pushes.
2. Studio is local-first. The loopback session token and origin checks are unchanged.
3. Never report Replay after inference. The "Replay only" action is
   `cachePolicy: 'cache-only'`. A cache miss fails the Scenario; it must not fall
   back to inference.
4. Results use exact states (`passed`, `failed`, `skipped`, `cancelled`,
   `infrastructure-error`, `running`), never a collapsed "broken" state. "No result
   yet" is its own display state, not `skipped`.
5. WCAG 2.2 AA and full keyboard access. Focus is preserved during live updates.
   The U3–U7 accessibility E2E tests keep passing.

## Resolved decisions

These were made during planning. They are internal Studio choices, not public
contracts. Override them before building if you disagree.

1. **Last-result source: a new read-only Studio history method.** Add
   `latestResults(): Promise<StudioLatestResults>` to `StudioHistoryGateway`, served
   as `GET /api/history/latest-results`. For each
   `(specificationUri, scenarioId, examplesRowId?, profileId)`, it returns the
   newest finished result's state, run ID, finish time, and inspection location.
   The CLI scans finished runs newest-first and loads their manifests. It stops when
   every current Scenario×profile has a result or after a bound (default: 50 runs).
   This bound must be a named, commented value. Do **not** change `TestRunSummary`
   or the run store format.
2. **Read-only view: render the structured Specification, not a read-only Monaco
   editor.** Use `GET /api/documents?uri=` (`specificationBufferSchema.specification`)
   and render semantic HTML. This keeps it accessible and printable.
3. **Edit mode becomes a route:** `/specifications/<id>/edit`. `authoring` is
   derived from the route. This makes edit mode survive reload and back
   navigation, and it makes the unsaved-changes guard enforceable.
4. **Narrow screens follow `DESIGN.md:147`: stack the rail above the detail pane.**
   Do not add a drawer. No new `sheet` primitive is needed.
5. **"Run failed only"** reruns the failures of the newest finished run whose
   `specificationUris` cover the current scope (`{ rerunId, failures: true }`).
   It is disabled with a reason when that run has no failures.
6. **Replay-only readiness is unchanged.** A cache-only request still passes
   through the model-credential check. Whether cache-only runs work without a key
   is not verified. Record this as a follow-up; do not loosen readiness here.

## Commands you will need

| Purpose                    | Command                                                                       | Expected                    |
| -------------------------- | ----------------------------------------------------------------------------- | --------------------------- |
| Lint + format check        | `bun run lint`                                                                | exit 0                      |
| Apply formatting           | `bun run format`                                                              | files rewritten             |
| Typecheck                  | `bun run typecheck`                                                           | exit 0                      |
| Studio unit tests          | `bun run --cwd packages/studio test`                                          | pass (builds first)         |
| CLI unit tests             | `bun run --cwd packages/cli test:unit`                                        | pass                        |
| CLI/Studio E2E (browser)   | `bun run --cwd packages/cli test:e2e`                                         | pass                        |
| One E2E file               | `bun run --cwd packages/cli test:e2e tests/e2e/studio/studio-routing.test.ts` | pass                        |
| All tests                  | `bun run test`                                                                | exit 0                      |
| Studio against the example | `bun run studio`                                                              | Studio URL printed          |
| Docs site                  | `bun run docs:build`                                                          | exit 0                      |
| Add a shadcn primitive     | `bunx shadcn@latest add <name>` (from `packages/studio`)                      | file in `src/components/ui` |

The CLI E2E tests build Studio. Run them with a local Chrome available, as in the
existing Studio E2E setup.

## Implementation rules relevant to this plan

- Follow `packages/studio/AGENTS.md`. Use Mira primitives only. Colocate code by
  feature: routing in `features/studio`, the Specification view and results in
  `features/specifications`, the run control in `features/runs`, templates and
  creation in `features/documents`, and latest results in `features/history`.
  Route files stay composition-only.
- Use domain terms from `PRODUCT.md` in labels: Specification, Scenario, Test run,
  Execution target profile (the label may be "Target"), Execution cache, Replay,
  and Cache refresh. "Replay only" means cache-only. Its helper text: "Replay
  cached steps without the model. Scenarios without a usable cache fail."
- Disabled controls must expose their reason as visible text linked with
  `aria-describedby`. A tooltip alone is not enough, because disabled buttons do
  not receive focus.
- Keyboard: every new control is reachable by Tab. Menus use `DropdownMenu`, and
  dialogs trap focus and return it on close. Global shortcuts (`?`, ⌘S) must not
  fire while focus is in a text input, textarea, or the Monaco editor, except that
  ⌘S is intended to fire inside the editor.
- Name things in camelCase; do not declare SCREAMING_SNAKE constants. Declare a
  named `type` for any cast shape (root `CLAUDE.md`). Use Bun APIs in CLI code.
- Update both sides of an internal contract together: the TS type in `*.contracts.ts`,
  the Zod schema in `*.schemas.ts`, the route, and the CLI gateway.
- Do not add npm dependencies (see STOP).

## Scope

**In scope**

- `packages/studio/src/features/**`, `packages/studio/src/components/ui/**`
  (registry adds only), and `packages/studio/src/server/contracts.ts` re-exports if needed.
- `packages/cli/src/studio/studio-command.ts`, `studio-history.ts`, and
  `studio-project.ts` (readiness request field only).
- `packages/spec/src/authoring/**`, only to expose parse-error locations without
  changing successful parse output.
- Tests: `packages/studio/tests/unit/**`, `packages/cli/tests/unit/studio/**`, and
  `packages/cli/tests/e2e/studio/**`.
- Docs: `apps/docs/content/docs/guides/studio.mdx` (Studio workflow and shortcut
  list). `ROADMAP.md` UX2 checkboxes. `PRODUCT.md` only if a sentence contradicts
  the delivered behavior.
- `.factory/plans/README.md` status.

**Out of scope**

- The UX3 failure view (Why-it-failed block, results table, glossary, Plan List
  default, Runs table reorder). UX3 owns `features/runs/**` result and detail views.
  Touch them only where this plan's navigation needs it.
- The UX4 Settings reorder, config writes, and the provider credential picker. Add
  only anchor ids to the existing Settings sections.
- Changes to `TestRunSummary`, the run store, or the manifest format.
- Migrating to TanStack route matching.
- AI proposal behavior changes, beyond hosting the existing propose flow in the new dialog.
- Mobile-specific Studio UX.

## Git workflow

- Work on the current branch unless the operator names another. Commit only when
  authorized, in conventional style (`feat(studio): …`). Do not push or open a PR
  unless instructed.

## Steps

Build the slices in order. Each slice should leave Studio working and its tests passing.

### Step 1: Routes for every area and a not-found state

1. In `studio-route.ts`, add the route kinds `{ kind: 'settings'; section?: SettingsSection }`
   and `{ kind: 'specification-edit'; specificationId: string }`.
   - `/settings` is the Settings route, and `/settings#<section>` selects a section.
     Keep `section` in the hash so a future UX4 reorder does not change paths.
     Sections: `execution-cache`, `suites`, `profiles`, `credentials`, `repository`.
   - `/specifications/<id>/edit` is the edit route. Parse and serialize it in
     `parseStudioRoute`/`studioRouteHref`, and add round-trip unit tests.
2. In `use-studio-navigation.ts`, derive `area` only from the route: add a
   `'Settings'` mapping and a new `'NotFound'` display state. `showArea('Settings')`
   navigates to `{ kind: 'settings' }` instead of pushing `/`.
3. Settings: add `id` attributes to the five section roots in `settings.tsx`.
   After render, scroll to and focus the section heading named by the hash.
4. Not-found: render an `Empty`-style block built from existing primitives
   (`Card` + `Button`). It reads "This page doesn't exist in Studio" and offers a
   **Go to Specifications** button. It replaces the silent fallback. The top bar
   and navigation stay visible.
5. Edit mode: `useStudioController.authoring` is derived from the
   `specification-edit` route. `setAuthoring(true)` navigates to
   `/specifications/<id>/edit`, and `setAuthoring(false)` navigates back to
   `/specifications/<id>`. Remove the local `useState`.

**Evidence**: unit tests in `tests/unit/studio/studio-route.test.ts` cover
`/settings`, `/settings#credentials`, `/specifications/x/edit`, and
`/does-not-exist`. An E2E test in `studio-routing.test.ts` reloads on `/settings`
and on `/specifications/<id>/edit`, confirms the same view returns, and checks that
`/nope` shows the not-found state and its link goes home.

### Step 2: Last results per Scenario

1. Contract, in `features/history/history.contracts.ts`:
   ```ts
   export type StudioLatestResult = {
     specificationUri: string;
     scenarioId: string;
     examplesRowId?: string;
     profileId: string;
     state: TestResultState;
     runId: string;
     finishedAt?: string;
     location: ResultInspectionLocation;
   };
   export type StudioLatestResults = {
     results: readonly StudioLatestResult[];
     scannedRuns: number;
     truncated: boolean;
   };
   ```
   Add `latestResults(): Promise<StudioLatestResults>` to `StudioHistoryGateway`,
   a Zod schema in `history.schemas.ts`, and `GET /api/history/latest-results`
   in `history.routes.ts`.
2. CLI: implement it in `packages/cli/src/studio/studio-history.ts`. Walk finished
   runs newest-first (skip active runs), load each manifest with the same loader
   `snapshot` uses, and keep the first (newest) result per identity key. Use the
   last attempt's state for `state` and `location`. Stop at the named bound.
   Unit-test this with a fixture store that holds two runs. The newer run must
   override the older one per Scenario×profile, active runs must be ignored, and
   `truncated` must be set when the bound is reached.
3. Client: load latest results with the runs index. Refresh them when a run
   finishes, using the same trigger as `reloadRunsIndex`. Expose a helper that
   builds `MatrixCell[]` for one Specification. It merges latest results with the
   live `cells` from `useLiveRun`. Live state wins for the active run.
4. `truncated: true` renders "Older results not loaded" as muted text. Scenarios
   with no result show a neutral "No result yet" mark. Do not map them to `skipped`.

**Evidence**: CLI unit tests pass for the gateway method. A Studio unit test covers
the merge helper (latest only, live override, no-result).

### Step 3: Read-only Specification view with results

1. When the workbench is in browse mode and a Specification is selected, the center
   pane shows a new `SpecificationOverview` component in
   `features/specifications/specification-overview.tsx`. It replaces
   `PreviewEmptyState` for that case. The live preview still takes the center pane
   during batch runs, as it does today.
2. `SpecificationOverview` contents, in order:
   - The heading (Specification name), the URI in mono, the state and tags as badges,
     and **Edit** (navigates to the edit route).
   - **Needs attention**: revive `attention-list.tsx` with the cells from Step 2.
     Selecting an item opens that result's `location` in Runs.
   - **Scenarios**: revive `scenario-table.tsx` (Scenario × profile marks, per-row
     Run). Below the table or in an expandable row, render each Scenario's steps
     read-only from the structured Specification: keyword in bold, text, data
     tables as `Table`, and doc strings in `<pre>`. Background steps render once, above.
   - Selecting a Scenario in the rail scrolls to its row and focuses it, reusing
     `ScenarioTable` `focusTargetId` and `focusRequest`.
3. Delete `specification-results.tsx` if nothing uses it after this step. Do not
   keep a parallel composition.
4. Rail: show each Scenario's worst latest state (`ResultMark`) next to its name in
   `ScenarioTarget`. The mark needs an accessible name, such as "Last result: failed".

**Evidence**: E2E. Select a Specification that has a stored failed run. The
Scenarios table shows `failed` for that Scenario and profile, Needs attention lists
it, and the step text is visible without entering edit mode.

### Step 4: Always-visible Run control

1. Contract: add `cacheOnly?: boolean` to `StudioRunRequest` and
   `studioRunRequestSchema`. Reject `cacheOnly` combined with `refreshCache` in the
   schema (`superRefine`) with the message "Replay only cannot be combined with
   Cache refresh". Pass `cacheOnly: request?.cacheOnly` in
   `studioRunGateway.start` (`packages/cli/src/studio/studio-command.ts`). Add
   `cacheOnly` to `sameStudioRunRequest`. Readiness is unchanged (Resolved decision 6).
2. Add a `RunSplitButton` component in `features/runs/run-split-button.tsx`. Build
   it from `ButtonGroup`, `Button`, and `DropdownMenu`, and place it in
   `WorkbenchActionBar` for both browse and batch modes.
   - The primary button runs the current scope: the selected Scenario, else the
     selected Specification, else all. Its label names the scope, such as
     "Run Scenario", "Run Specification", or "Run all".
   - Menu items: **Run failed only** (Resolved decision 5), **Replay only**
     (`cacheOnly: true`), **Refresh cache and run** (`refreshCache: true`), and
     **Run suite ▸** (a submenu of `project.suites` that sends `{ suite }` with
     no `paths`). Each item has a one-line description.
   - Put a **Target** `Select` next to the button, listing `project.profiles`, with
     "All targets" as the default. It is bound to the existing
     `selectedProfileId` / `setSelectedProfileId`, so the palette and this select
     stay in sync.
   - While a run is active, the primary button becomes **Cancel run**. Reuse
     `cancelCurrentRun`.
   - Blocked state: compute readiness for the current scope from
     `scenario.readiness`, `specification.runReasons`, or `project.readiness`,
     following `scenarioReadiness` in `first-run-onboarding-model.ts`. Disable the
     primary button and show the first reason as text below the action bar,
     linked with `aria-describedby`. If the reason concerns credentials or the
     target, add **Open Settings**, which navigates to `/settings#credentials` or
     `/settings#profiles`.
3. Remove the duplicated run buttons from `BrowseDetails` (the hidden right panel).
   Keep **Run all** in the rail only if it remains a distinct scope from the split
   button; otherwise remove it. Keep the rail's per-Scenario **Run**.

**Evidence**:

- Unit: schema tests for `cacheOnly`, including the combination rejection. A
  `command-palette-model`-style unit test for scope and label selection.
- E2E: from the split button, choose **Replay only** on a Scenario with a
  controlled cached plan (reuse the controlled Replay fixtures used by
  `tests/e2e/studio/execution-plan.test.ts`). Assert that the stored attempt shows
  execution mode Replay with `inferenceCount: 0`. A second Scenario with no cache
  must end `failed` with a cache-miss message, not `passed` through inference.
- E2E: with the model credential missing, the primary button is disabled and the
  reason text is visible and linked through `aria-describedby`.

### Step 5: New Specification

1. Add a `NewSpecificationDialog` in `features/documents/new-specification-dialog.tsx`
   built on `Dialog`, `Input`, `Label`, `Select`/`Tabs`, and `Textarea`.
   - Fields: **Name** (Feature title), **Path** (prefilled from the first configured
     Specification glob's directory plus a slug of the name plus `.feature`, and
     editable), and **Template**.
   - Templates, colocated as data in `features/documents/specification-templates.ts`:
     - **Blank**: the `init` shape with one empty Scenario placeholder.
     - **Page check**: "Given I am on the home page / Then "<text>" should be visible".
     - **Sign-in check**: visit sign-in, enter credentials from environment-named
       placeholders, and assert a signed-in outcome. The assertion must be a real
       outcome, never a no-op.
     - All templates start with `@pickle:state:active`, matching `pickle init`.
   - When AI proposals are available, a second mode, **Describe it**, reuses the
     existing propose request and review-before-write flow. The dialog hosts it;
     the editor-embedded path is removed. To know when proposals are available, add
     `proposalsAvailable?: boolean` to `StudioProject`, set from
     `Boolean(options.authoring?.propose)` in `features/project/project.ts`.
2. Submit writes through `PUT /api/documents` with `create: true`. Show server
   errors inline next to the Path field, for example "outside the configured
   Specification glob" or a 409 conflict ("A file already exists at this path").
   On success, reload the project, select the new Specification, and show its
   read-only overview (Step 3).
3. Entry points: a **New Specification** button at the top of the rail's
   Specifications tab, a palette action, and the `empty-project` onboarding card.
   The onboarding card's primary action opens the dialog.

**Evidence**: E2E in an empty project. The onboarding card leads to
**New Specification**, then the Page check template, a path under the glob, and
Create. The file exists on disk with the template text, the overview shows the
Scenario, and Run from the split button reaches a terminal state. Use the existing
stubbed adapter setup from `studio.test.ts` so the run passes without a real model.
Unit tests check each template with `readSpecificationDocument` (each parses and has
at least one outcome step).

### Step 6: Editor basics

1. **Inline markers.** Extend the preview error response to include
   `{ message, location?: { line, column } }` when the Gherkin parser reports a
   location. Take it from the parser error; do not regex the message unless the
   error object lacks a location. Update `requestError` usage in
   `document.routes.ts` for this route only. In the editor, debounce the preview
   (≈400 ms after the last change) and call `monaco.editor.setModelMarkers` with
   `MarkerSeverity.Error`. Clear the markers on success. Keep the existing text
   error for non-located failures.
2. **⌘S / Ctrl+S.** Register `editor.addCommand(KeyMod.CtrlCmd | KeyCode.KeyS, save)`
   in `gherkin-editor.tsx`. When edit mode is open and focus is outside Monaco,
   also handle the keydown on the edit route and call `preventDefault`. Saving a
   clean buffer does nothing.
3. **Step completion after the keyword.** In `gherkin-language.ts`, when the line
   matches `^\s*(Given|When|Then|And|But)\s+(.*)$`, offer the catalog steps
   stripped of their keyword. Filter on the text after the keyword, inserted over
   that range. Deduplicate by text. Keep the keyword and tag completions for the
   other cases. Localized keywords are out of scope; note this in a code comment
   only if the language is not `en`.
4. **Navigation and guard.** `StudioTopbar` always renders the navigation and
   Commands. Any navigation away from a dirty edit route (the top bar, the palette,
   the rail, or back/forward) opens the existing discard confirmation with the
   choices Save, Discard, and Stay. Add a `beforeunload` guard while dirty.

**Evidence**: unit tests in `gherkin-language.test.ts`:
`"Given I am o"` offers `"I am on the home page"`; keyword completion still works
at line start. E2E: type an invalid line and assert a Monaco marker (`.squiggly-error`
or the markers API) appears. ⌘S writes the file, verified on disk. Clicking **Runs**
with unsaved changes shows the guard, and **Stay** keeps the text.

### Step 7: Palette parity, shortcut list, narrow screens

1. Palette actions: **Go to Specifications**, **Go to Runs**, **Go to Settings**,
   **New Specification**, **Edit current Specification**, **Replay only (current
   scope)**, **Run failed only**, and **Keyboard shortcuts**. Extend
   `commandActionAvailability` to cover them and test it.
2. Shortcut list: a `Dialog` opened by `?` (outside text inputs) and from the
   palette. The source of truth is a `studioShortcuts` array in
   `features/studio/studio-shortcuts.ts`, listing ⌘K/Ctrl+K, ⌘S/Ctrl+S, `?`, and
   Esc. Render the keys in `<kbd>`. Add the shadcn `kbd` primitive with
   `bunx shadcn@latest add kbd` if it exists in the registry; otherwise reuse the
   existing `<kbd>` styling from `studio-topbar.tsx`.
3. Narrow screens (<64rem): the vertical default visibility becomes
   `{ left: true, bottom: false, right: false }`. The rail stacks above the center
   pane, as `DESIGN.md:147` requires, and the overview is readable under the rail.
   The Run split button and Target select wrap without horizontal page scroll at
   320px. The Scenarios table keeps horizontal scroll.
4. Docs: update `apps/docs/content/docs/guides/studio.mdx` to cover creating a
   Specification, reading results, the Run menu (including Replay only), and the
   shortcut table. The table must match `studioShortcuts`. Then tick the UX2
   checkboxes in `ROADMAP.md`.

**Evidence**: E2E at 320×640 and 390×844. The rail and overview are visible, the
page has no horizontal scroll (`document.documentElement.scrollWidth <= innerWidth`),
and the Run control is operable by keyboard. Axe finds no serious or critical
violations on `/`, `/settings`, the New Specification dialog, and the shortcut
dialog. Reuse the existing Axe helpers in `tests/e2e/support/studio-hardening-suite.ts`.
`bun run docs:build` exits 0.

## Test plan

- **Studio unit** (`packages/studio/tests/unit/**`): route parse/serialize,
  latest-results merge, run-scope and label selection, `cacheOnly` schema,
  templates parse, step completion, and palette availability. Model them after
  `tests/unit/studio/studio-route.test.ts` and
  `tests/unit/studio/command-palette-model.test.ts`.
- **CLI unit** (`packages/cli/tests/unit/studio/**`): `latestResults` ordering,
  active-run exclusion, the bound, and `cacheOnly` passthrough into
  `startProjectRun` options.
- **E2E** (`packages/cli/tests/e2e/studio/**`): add a `studio-qa-home.test.ts`
  for the empty project → New Specification → Run, the read-only overview with
  stored results, Replay only, blocked reason, editor ⌘S/markers/guard, and narrow
  viewports. Extend `studio-routing.test.ts` for `/settings`, the edit route, and
  not-found. Model them after the existing `studio-routing.test.ts` and
  `StudioBrowserFixture`.
- Existing suites must still pass. That includes the U3–U7 accessibility tests in
  `studio.test.ts` and `studio-hardening-suite.ts`, and the execution-plan E2E tests.

## Done criteria

- [ ] `/settings`, `/settings#<section>`, and `/specifications/<id>/edit` survive reload. An unknown path shows not-found with a home link (E2E).
- [ ] The selected Specification shows read-only steps, per-Scenario×profile last results, and Needs attention without entering edit mode (E2E).
- [ ] The Run split button is visible in browse and batch modes, with target, failed-only, Replay only, Refresh cache, and suite. Blocked runs show a linked reason (E2E).
- [ ] Replay only produces Replay with zero inference on a cached Scenario, and fails a non-cached Scenario (E2E).
- [ ] An empty project → New Specification (template) → Run reaches a terminal state in Studio (E2E). The file is written under the configured glob.
- [ ] The editor shows parse markers, saves on ⌘S/Ctrl+S, completes steps after the keyword, keeps navigation visible, and guards unsaved changes (unit + E2E).
- [ ] The palette has navigation, New, Edit, Replay only, Run failed only, and Shortcuts. `?` opens the shortcut list, and the docs table matches `studioShortcuts`.
- [ ] At 320px and 390px, the rail and overview are usable with no page-level horizontal scroll. Axe reports no serious or critical violations on the new surfaces.
- [ ] `specification-results.tsx` is removed or used. There is no orphaned duplicate of the Scenario table or the attention list.
- [ ] `bun run lint`, `bun run typecheck`, and `bun run test` exit 0. `bun run --cwd packages/cli test:e2e` passes.
- [ ] `ROADMAP.md` UX2 checkboxes and `.factory/plans/README.md` status are updated.

## STOP conditions

- The last-results scan cannot meet the bound without changing `TestRunSummary`,
  the run store, or the manifest format. Report timings and propose a store-level
  index; do not change the storage format.
- The Replay only E2E test shows inference, or it shows `passed` on a cache miss.
  This would breach protected contract 3. Stop and report the run IDs and events.
- Exposing parse-error locations requires changing successful parse output or public
  `@pickle-spec/spec` exports beyond adding an optional location on the error.
- The New Specification flow would need to write outside
  `validateWriteTarget`'s project and glob confinement, or bypass conflict detection.
- A needed primitive is missing from the shadcn registry and would require a new
  npm dependency.
- A change makes an existing U3–U7 accessibility E2E test fail, and you cannot fix
  it without weakening that test.

## Maintenance notes

- UX3 moves failure details into the result views. The Needs attention items should
  deep-link to UX3's "Why it failed" block once it exists.
- UX4 reorders Settings and adds config writes. The `/settings#<section>` anchors
  from Step 1 are the stable deep-link targets for onboarding and blocked-run reasons.
- The Run split button is the future home for per-Scenario cancel and pause-after-step
  (`ROADMAP.md` "Later capabilities" → Execution controls).
- Follow-up (not in this plan): check whether cache-only runs need a model key. If
  they do not, let Replay only bypass the model-credential readiness check.
- Reviewers should check: focus return after the dialogs and the dropdown, that
  `aria-describedby` on disabled controls resolves, that the `latestResults` bound is
  honored, and that no "Replay" label appears on an attempt with inference.
