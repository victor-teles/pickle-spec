# Plan 009: Compare web screenshots with reviewed baselines in the repository

> **Executor instructions**: Deliver the outcome within scope. Adapt routine details to
> current code, preserve the protected contracts, and run the acceptance checks. Fix
> task-caused failures and recheck. Escalate only the STOP conditions. Build the steps
> in order: Steps 1–4 are the deterministic core that every later step depends on.
> Do not edit `.factory/plans/README.md`; the coordinator owns that index.
>
> **Drift check**: `git diff --stat 9f4d54c -- packages/spec/src packages/web/src packages/runner/src/execution packages/runner/src/results/schema packages/cli/src/run packages/cli/src/run-command-definition.ts packages/cli/src/studio packages/cli/src/mcp packages/studio/src/features/runs packages/studio/src/server apps/docs/content/docs ROADMAP.md`
> and `git status --short`. At planning time the tree held the uncommitted baseline of plans
> 006 (sessions and secret handles, heavy `packages/web` changes) and 007 (CI reporting),
> committed locally as one baseline commit on top of `9f4d54c`. A parallel **C2 (step
> hand-off with named reasons)** build may touch Studio's result inspector, runner results,
> and the web adapter's Replay code (`web-cache-session.ts`, `web-cache-instructions.ts`).
> Keep edits there small and additive; rebase rather than overwrite.

## Status

- **Priority**: P1
- **Effort**: M (about 4–5 focused agent days)
- **Risk**: MED. One new Execution cache instruction kind, one additive optional field on
  persisted step results, two new `pickle run` flags, and the first Studio action that
  writes a binary file into the repository.
- **Depends on**: none to start. Owner decisions D1–D4 below (recommended defaults are
  used for the build unless the owner says otherwise).
- **Category**: direction → executable slice of plan 004 C9 (replaces plan 003 P5,
  roadmap F5)
- **Planned at**: commit `9f4d54c` plus the 006/007 baseline commit, 2026-12-06

## Owner decisions (recommended defaults first)

**D1. Gherkin surface.** Recommended: three English phrasings, recognized without a model,
on outcome steps (`Then`, or `And`/`But` after `Then`):

```gherkin
Then the page matches the "checkout" screenshot
Then the full page matches the "checkout-full" screenshot
Then the "[data-testid=cart]" element matches the "cart" screenshot
```

Options go in an optional two-column data table under the step: `mask` (a CSS selector,
repeatable), `threshold` (0–1, per-pixel color tolerance, default `0.2`), and
`max diff pixels` (integer, default `0`). The element form takes a CSS selector, never a
description, because a visual step never calls the model. Names and selectors are literal:
Outline variables and secret handles are refused with a clear message. Project-wide
defaults in `pickle.config.jsonc` are **not** added in this slice (no config schema change).
Alternatives: a tag such as `@visual:checkout` (no element or mask surface), or options in
config only (masks are page-specific, so they belong next to the step).

**D2. Incompatible baselines.** Recommended: a baseline is _incompatible_, and is not
pixel-compared, when its pixel size, device scale factor, or browser platform differs from
the new screenshot. A different browser major version is only a note on a failure message
(Chromium ships every four weeks, so making it incompatible would force monthly
re-recording). Incompatible means the step fails with an explanation and a hint to record
the baseline where it runs (`pickle run --update-snapshots` there, or Studio "Accept").

**D3. Missing baseline.** Recommended: the step **fails** with outcome `missing-baseline`,
keeps the actual screenshot as an artifact, and writes nothing. A baseline is written only by
`--update-snapshots` or by Studio "Accept new baseline". (Playwright writes missing
baselines automatically; that would let a CI run write repository files silently.)

**D4. Additive storage and cache formats.** Recommended: (a) an optional `visual` record on
persisted step results (`TestStepResult.visual`); the run schemas are non-strict
`z.object`, so older Pickle versions drop the field when they read a newer run; no schema
version bump. (b) A new Execution cache instruction kind `match-screenshot` under the
existing `adapterCacheSchemaVersion: '1'`; newer versions read older entries unchanged, and
an older version that meets an entry with the new kind treats it as unusable and re-runs
Adaptive (the entry is local and regenerable).

## Why this matters

Plan 004 lists visual comparison (C9) as a P1 gap: e2e offers `toHaveScreenshot` with
thresholds, masks, baselines beside the test, `-u`, and `--ignore-snapshots`; Pickle Spec
has nothing. Plan 003 Step 7 sets the bar: baselines live in the repository, incompatible
baselines are explained, and intentional changes are reviewed in Studio. Roadmap F5:
"compare compatible screenshots or regions, explain unavailable or incompatible baselines,
and review intentional baseline changes."

## Acceptance evidence (all required)

1. A pixel-identical page passes.
2. A changed region fails with a diff artifact (expected, actual, diff images).
3. Masked regions are ignored.
4. `--update-snapshots` writes the baseline.
5. `--ignore-snapshots` skips the comparison.
6. An incompatible baseline fails with a clear message.
7. Studio "Accept new baseline" writes the file only after an explicit request, only inside
   the project, and only from the run's own actual screenshot (unit + API-level tests).

Browser evidence (1–6) uses real browsers: Playwright's bundled Chromium, launched without a
channel, against a local static page (data URL or `Bun.serve`). Google Chrome is not
installed on the build machine; the existing E2E suite's `chrome` channel stays unchanged.

## Current state (verified at the baseline)

### Step classification (`packages/spec`)

- `packages/spec/src/parsing/navigation-step.ts` holds the only deterministic step
  classifier: `navigationTarget(prompt)` matches `I am on "/login"` and friends (EN/PT/ES/FR)
  with one regular expression. It is re-exported from `packages/spec/index.ts` and from
  `packages/web/src/execution-cache/web-step.ts`.
- `ScenarioStep` (`packages/spec/src/parsing/specification.ts:43`) has `keyword`, `text`,
  `type: 'context' | 'action' | 'outcome'`, `source`, and `argument?: { dataTable?: string[][];
docString?: string }`. `scenarioRevision` (`identity/revision.ts`) digests keyword, text,
  type, data table, and doc string, so changing a visual option changes the cache key.
- Specification `source.uri` is project-relative (`packages/cli/src/run/project-run/inputs.ts:44`).

### Web adapter execution paths (`packages/web`)

- `openWebSession` (`adapter/session/web-session.ts`) chooses `createWebCacheSession` when
  replaying, when the Scenario has secret handles, or in Adaptive mode when the automation
  implements `executeInstruction` (Stagehand always does). Otherwise it uses
  `createWebLiveSession` (custom factories without `executeInstruction`).
- `WebCacheTargetSession.runStep` (`execution-cache/web-cache-session.ts`) sends Replay steps
  to `executeReplayStep` (cached instructions via `DirectWebInstructionExecutor.executeSequence`)
  and Adaptive steps to `AdaptiveWebRuntime.executeStep` (`web-cache-adaptive-session.ts`).
- In Adaptive mode, navigation is deterministic: `navigationTarget(prompt)` →
  `compileWebNavigation` → a `navigate` instruction executed and recorded in
  `compiledSteps[index]`. Outcome steps call `implicitNavigation` first, then the model
  (`observe`/`extract`). `sealWebCompiledSteps` keeps the longest contiguous prefix, so a step
  that compiles to nothing ends the cacheable prefix.
- `validInstructionsForStep` (`web-cache-instructions.ts`) requires outcome steps to hold
  only assertions after an optional leading `navigate`.
- `webExecutionCachePayloadSchema` (`web-cache-schema.ts`) is a strict discriminated union
  of instruction kinds, `schemaVersion: 1`.
- Replay divergence is "healed" by the runner: `advanceGapStep`
  (`packages/runner/src/execution/scenario/scenario-step-session.ts`) re-runs a step in
  Adaptive mode only when the step returns `replayDiverged: true`. A plain `failed` step is
  an application result and is not re-run.
- Stagehand is `@browserbasehq/stagehand@4.0.1` (CDP; **no Playwright dependency**).
  `Page.screenshot` accepts `animations: 'disabled'`, `caret: 'hide'`, `clip` (viewport
  coordinates), `fullPage`, `mask: Locator[]` (painted magenta), `scale`, and `style`;
  `fullPage` and `clip` cannot be combined (verified with a probe run during planning).
  `Locator` has no screenshot or bounding box API; use `page.evaluate`. Screenshots are
  8-bit RGB PNG (color type 2) from Chromium.
- `StagehandAutomation` (`adapter/automation/stagehand-automation.ts`) tracks
  `secretSelectors`, the selectors of fields that received a secret value.
- Step evidence: `createWebStepFinalizer` (`evidence/web-step-finalizer.ts`) writes files
  under `<.pickle project dir>/artifacts/<spec-hash>/<scenario-hash>[/<row-hash>]` (or
  `web.screenshots.outputDir`) named `step-NN-<state>.png`, and concatenates
  `execution.artifacts`.

### Pixel comparison options (no new dependency)

- **Playwright's comparator**: `playwright` is only a `devDependency` of `packages/cli`
  (tests); Stagehand 4 does not depend on Playwright; the comparator is internal to
  `playwright-core`. Not usable at run time without adding a dependency. Rejected.
- **Decode and diff in a browser canvas** (as `packages/cli/scripts/product-media/media-images.ts`
  does for WebP): would run inside the page under test (CSP `img-src` can block it) or need
  an extra tab in the user's context, and Studio "Accept" has no browser. Rejected.
- **A small PNG codec on Bun's built-in `node:zlib`** (`inflateSync`, `deflateSync`, `crc32`
  all present in the installed Bun): deterministic, testable, works in the runner, Studio,
  and tests. **Chosen.** It must support 8-bit gray/RGB/RGBA/gray-alpha and palette
  (1/2/4/8-bit), all five filter types, and reject 16-bit and interlaced images with a clear
  "unsupported baseline format" reason.

### Runner results, Studio, MCP

- `StepExecution` and `TestStepResult` (`packages/runner/src/execution/contracts/`) carry
  `artifacts`, `message`, `diagnostics`, `trace`. `recordStepExecution`
  (`execution/scenario/scenario-target-session.ts`) copies fields explicitly from the
  redacted `publicStepExecution` (`scenario-runtime.ts`). `testStepResultSchema`
  (`results/schema/test-result-schema.ts`) is a non-strict `z.object`.
- `TestArtifact.kind` is `screenshot | trace | recording | device-log`. Visual images use
  `screenshot`; attempt evidence availability then reports screenshots as `available`.
- Artifacts are copied into `<runs>/<runId>/artifacts` with their `name` kept
  (`results/store/test-run-artifacts.ts`); with `--evidence on-failure`, passed attempts lose
  step artifacts but keep other step fields.
- Studio API routes live in `packages/studio/src/features/*/*.routes.ts`, wired in
  `server/runtime.ts`; gateways are implemented in `packages/cli/src/studio/*` and passed in
  `studio-command.ts`. Specification writes validate containment in
  `features/documents/documents.ts` (`resolveSpecificationUri`). Artifact reads are
  restricted to the `.pickle` project directory (`server/studio-artifact-path.ts`).
  Plan validation uses an explicit `resetConfirmed: true` request field.
- The result inspector (`features/runs/result/result-inspector.tsx`) shows `WhyItFailed`
  and `ReplayDivergenceExplainer` above the tabs; images use `artifactUrl(path)`.
- MCP `get_test_results` returns full redacted `TestResult` objects
  (`packages/cli/src/mcp/mcp-runs.ts`), and `get_artifact` serves run artifacts as images.
- `validateTargetSelection` (`packages/runner/src/execution/run-scenarios.ts`) already
  refuses secret handles and sessions on adapters without `supportsSecretHandles` /
  `supportsSessionState`. Studio readiness uses `stubAdapter` (`studio-project.ts`).

## Design (target contracts)

### Visual step parsing (`packages/spec/src/visual/visual-step.ts`, new)

```ts
export interface VisualStep {
  name: string; // validated: 1–80 chars, [A-Za-z0-9][A-Za-z0-9 _.-]*
  scope: "viewport" | "full-page" | "element";
  element?: string; // CSS selector when scope is 'element'
  mask: string[];
  threshold: number; // default 0.2
  maxDiffPixels: number; // default 0
}
export function visualStepOf(
  step: ScenarioStep,
):
  | { kind: "visual"; visual: VisualStep }
  | { kind: "invalid"; message: string }
  | undefined; // not a visual step
export function isVisualStep(step: ScenarioStep): boolean;
export function visualBaselinePath(
  specificationUri: string,
  name: string,
  profileId: string,
): string;
```

- Recognition is a regular expression on `step.text` (case-insensitive, optional trailing
  period). Non-outcome steps that match return `invalid` ("Visual comparison steps must be
  outcome (Then) steps").
- Names or selectors containing `<...>` or `<secret:...>` return `invalid`.
- Baseline path: `<dir of spec>/<spec file name>-snapshots/<slug(name)>-<slug(profile)>.png`,
  POSIX separators, e.g. `features/checkout.feature-snapshots/checkout-desktop.png`. `slug`
  lowercases and maps anything outside `[a-z0-9._-]` to `-`.

### Cache instruction (`packages/web/src/execution-cache/web-cache-schema.ts`)

```ts
{ kind: 'match-screenshot', name: string, scope: 'viewport' | 'full-page' | 'element',
  element?: string, mask: string[], threshold: number, maxDiffPixels: number }
```

All fields are literals (no `WebTemplate`), so the generic variable/secret helpers ignore
it. `validInstructionsForStep` accepts it as the sole substantive instruction of a visual
outcome step, and Replay additionally requires it to equal the step's current parse;
otherwise the step is "not applicable" (`replayDiverged`, the existing contract).

### Execution (same code in Adaptive and Replay)

1. Adaptive: `AdaptiveWebRuntime.executeStep` checks `visualStepOf(context.templateStep)`
   **before** navigation detection and model calls. `invalid` → failed step, uncacheable
   `non-deterministic-assertion`. `visual` → `implicitNavigation`, then the compiled
   `match-screenshot` instruction through `executeCompiledStep` (cached on pass and on
   failure is irrelevant: a failed step ends the Scenario).
2. Replay: the cached instruction runs through `executeSequence`.
3. `DirectWebInstructionExecutor.executeSequence` routes `match-screenshot` to a
   `WebVisualComparator` (no `captureWebAction` wrap, no model, no inference count).
4. A pixel mismatch returns `state: 'failed'` **without** `replayDiverged`, so the runner never
   re-runs it in Adaptive mode (never healed).
5. `createWebLiveSession` (no `executeInstruction`) fails visual steps: "Visual comparison
   requires deterministic browser execution".

### Capture (`WebAutomation.captureVisual?`, implemented by Stagehand)

- Wait for `document.fonts.ready` (bounded by the action timeout), hide the caret, disable
  animations, mask the step's selectors **plus every field that received a secret value**
  (`secretSelectors`), and repeat the capture (up to 5 tries, 100 ms apart) until two
  consecutive PNGs are byte-identical. Report `stable: false` when they never are.
- Element scope: `scrollIntoView`, measure with `getBoundingClientRect`, and clip in viewport
  coordinates; an element larger than the viewport uses a full-page capture cropped by the
  codec. A missing element → failed step "No element matches the CSS selector ...".
- Environment read in the page: `devicePixelRatio`, browser (`HeadlessChrome/151` →
  `Chromium 151`), platform (`navigator.userAgentData?.platform ?? navigator.platform`).

### Comparison and files (`packages/web/src/visual/`, new)

- `png.ts`: decode/encode, read/write a `tEXt` chunk keyed `pickle-spec:visual` holding
  `{"version":1,"deviceScaleFactor":…,"platform":…,"browser":…,"profile":…}`.
- `pixel-diff.ts`: per-pixel YIQ distance (pixelmatch's metric, alpha blended on white),
  `threshold` scales the allowed distance (`35215 × threshold²`); no anti-aliasing detection.
  Diff image: faded grayscale of the actual image, differing pixels red.
- `visual-comparison.ts`: modes `compare | update | ignore` from `WebAdapterBehavior.visual`.

| Situation                       | compare                                       | update                           | ignore                       |
| ------------------------------- | --------------------------------------------- | -------------------------------- | ---------------------------- |
| no baseline                     | failed `missing-baseline`, actual kept        | write, passed `created`          | passed `ignored`, no capture |
| incompatible (D2) or unreadable | failed `incompatible`, expected + actual kept | write, passed `updated`          | passed `ignored`             |
| differs beyond `maxDiffPixels`  | failed `different`, expected + actual + diff  | write, passed `updated`          | passed `ignored`             |
| within tolerance                | passed `matched`, no files                    | passed `matched`, file untouched | passed `ignored`             |

- Artifacts: `step-NN-visual-expected.png`, `-actual.png`, `-diff.png` in the step evidence
  directory, kind `screenshot`. Screenshots over 40 megapixels are refused as incompatible
  (bounded memory and artifact size).
- Baseline writes: resolve inside the project root, refuse symlinked parents that escape
  it, write a temporary file in the same directory, then `rename` (atomic; last writer wins
  when two Scenarios share a name).
- Messages (examples):
  - `Screenshot "checkout" differs from its baseline: 1,204 of 841,600 pixels (0.14%) differ; 0 allowed. Baseline: features/checkout.feature-snapshots/checkout-desktop.png`
  - `Screenshot "checkout" cannot be compared with its baseline: the baseline was recorded at device scale factor 2 and this screenshot is at 1. Record the baseline where this profile runs (pickle run --update-snapshots) or accept the new screenshot in Studio.`
  - `No baseline for screenshot "checkout" at features/... . Run pickle run --update-snapshots to record it, or accept it in Studio.`

### Result record (runner, D4)

```ts
export const visualComparisonOutcomes = [
  "matched",
  "different",
  "missing-baseline",
  "incompatible",
  "created",
  "updated",
  "ignored",
] as const;
export interface VisualComparison {
  name: string;
  baseline: string; // project-relative path
  outcome: VisualComparisonOutcome;
  differentPixels?: number;
  totalPixels?: number;
  maxDiffPixels?: number;
  threshold?: number;
  reason?: string; // incompatibility or unstable-page note
  artifacts?: { expected?: string; actual?: string; diff?: string }; // artifact names on this step
}
```

`StepExecution.visual` → redacted in `publicStepExecution` → `TestStepResult.visual` →
`testStepResultSchema` (optional). Artifacts are referenced by `name` because paths change
when artifacts are copied into the run.

### Runner validation

`ExecutionTargetAdapter.supportsVisualComparison?: boolean`; the web adapter and Studio's
web `stubAdapter` set it. `validateSessionSupport` refuses a Scenario with a visual step on
any other adapter: `… does not support visual comparison, required by Scenario "…" (step
"…"). Visual comparison is available for web profiles only.` This makes mobile explicitly
unsupported without touching `packages/mobile`.

### CLI

`pickle run --update-snapshots` and `--ignore-snapshots` (mutually exclusive, Commander
`.conflicts`). They map to `ProjectRunOptions.snapshots: 'update' | 'ignore'` and to
`createWebAdapter(…, { visual: { snapshots, projectRoot: root } })`. Watch mode passes the
same options. Edits to `run-command-definition.ts` are additive (new options, new input
field) because C2 may touch it.

### Studio "Accept new baseline"

- Route `POST /api/visual-baselines/accept` (new `features/visual-baselines/` folder:
  `*.contracts.ts`, `*.schemas.ts`, `*.routes.ts`), body
  `{ runId, specificationUri, scenarioId, examplesRowId?, profileId, attempt, stepIndex, confirmed: true }`.
  The client never sends a path.
- Gateway `StudioVisualBaselineGateway.accept` implemented in
  `packages/cli/src/studio/studio-visual-baselines.ts`: load the persisted run, find the
  result and step, require a `visual` record with outcome `different | missing-baseline |
incompatible` and an available `actual` artifact; recompute the baseline path from the
  result's Specification URI, `visual.name`, and profile (must equal `visual.baseline`);
  check the source artifact lies inside `<runs>/<runId>/artifacts` (realpath, `O_NOFOLLOW`,
  same checks as `mcp-artifacts.ts`) and decodes as PNG; write the baseline atomically inside
  the project root. Returns `{ baseline, bytes }`.
- UI: a "Visual comparison" card in the result inspector for each visual step that needs
  review: expected / actual / diff images side by side, the numbers, the baseline path, and
  "Accept new baseline" (outline button) opening a confirmation dialog that names the file it
  will write. Dark-only, existing `Card`, `Button`, `Dialog`, `Badge` primitives.

### MCP

No new tool. `get_test_results` already returns step results, so the `visual` record and
artifact names reach agents; update its description to mention visual comparisons, and the
`get_artifact` description stays valid for the PNGs.

### Mobile

Unsupported: refused at run validation (above). Documented in the guide.

## Commands you will need

| Purpose           | Command                                             | Expected                                                                                       |
| ----------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Install           | `bun install`                                       | exit 0                                                                                         |
| Spec tests        | `bun run --cwd packages/spec test`                  | pass                                                                                           |
| Web unit          | `bun run --cwd packages/web test`                   | pass                                                                                           |
| Web browser tests | `bun run --cwd packages/web test:integration`       | pass (needs Playwright Chromium in `~/Library/Caches/ms-playwright` or `PICKLE_TEST_CHROMIUM`) |
| Runner tests      | `bun run --cwd packages/runner test`                | pass                                                                                           |
| CLI unit          | `bun run --cwd packages/cli test:unit`              | pass                                                                                           |
| CLI integration   | `bun run --cwd packages/cli test:integration`       | pass                                                                                           |
| Studio tests      | `bun run --cwd packages/studio test`                | pass                                                                                           |
| Docs              | `bun run --cwd apps/docs verify:content`            | exit 0                                                                                         |
| Root gates        | `bun run lint`, `bun run typecheck`, `bun run test` | exit 0                                                                                         |
| Format fixes      | `bun run format`                                    | files fixed                                                                                    |

## Implementation rules relevant to this plan

- Bun only. **No new dependencies** (no pixelmatch, pngjs, sharp). `node:zlib` is built in.
- Domain terms: Specification, Scenario, Test run, Test result, Replay, Adaptive mode,
  Execution cache, execution target profile, baseline.
- Lint conventions: no module mocking, no `unknown` parameters or runtime `typeof` checks
  (decode with zod), no SCREAMING_SNAKE_CASE, no non-null assertions, one class per file,
  keep functions under the complexity limit.
- A visual step never calls the model, never increments the inference count, and never
  returns `replayDiverged` for a pixel result.
- Never write outside the project root; never write a baseline during `compare` mode.

## Scope

**In scope**: `packages/spec/src/visual/visual-step.ts` (+ export); `packages/web/src/visual/*`
(new), `web-cache-schema.ts`, `web-cache-instructions.ts`, `web-cache-session.ts`,
`web-cache-adaptive-session.ts`, `web-plan-projector.ts`/`web-plan-validator.ts`/`web-plan-editor.ts`
(display only, as the compiler requires), `adapter/automation/{web-automation,stagehand-automation}.ts`

- new `visual-capture.ts`, `adapter/session/{web-session,web-live-session}.ts`,
  `adapter/web-adapter.ts`, `evidence/web-step-finalizer.ts` (share the evidence directory);
  runner contracts, `scenario-runtime.ts`, `scenario-target-session.ts`, `test-result-schema.ts`,
  `run-scenarios.ts`, `index.ts`; CLI `run-command-definition.ts`, `command-inputs.ts`,
  `run/execute-run.ts`, `run/project-run/{targets,types}.ts`, `run/run-watch.ts` if it builds
  options, `studio/studio-visual-baselines.ts`, `studio/studio-command.ts`,
  `studio/studio-project.ts` (stub flag), `mcp/mcp-tools.ts` (description); Studio
  `features/visual-baselines/*`, `features/runs/result/visual-comparison*.tsx|ts`,
  `result-inspector.tsx` (one insertion), `server/contracts.ts`, `server/runtime.ts`,
  `index.ts`; docs `guides/visual-comparison.mdx`, `guides/meta.json`, `reference/cli.mdx`,
  `ROADMAP.md` F5.

**Out of scope**: config-level visual defaults; non-English phrasings; Outline variables in
visual names; anti-aliasing detection; mobile capture; Studio-started update runs; HTML
report diff viewer beyond the existing screenshot listing; changing the E2E `chrome` channel.

## Steps

### Step 1: Visual step parsing and baseline paths (`packages/spec`)

Add `visual-step.ts` with the contract above and export it from `packages/spec/index.ts`.
Unit tests: the three phrasings, case and trailing period, option table (repeat `mask`,
bad key, bad numbers, out-of-range threshold), non-outcome step, Outline variable,
secret handle, invalid name, baseline path slugging.

### Step 2: PNG codec and pixel diff (`packages/web/src/visual/`)

`png.ts` (decode, encode, text chunks, crop) and `pixel-diff.ts`. Unit tests: round trip,
each filter type, palette and gray inputs, 16-bit/interlaced rejection, CRC mismatch,
identical images (0 different), one changed pixel, threshold boundary, ignored alpha
differences on white.

### Step 3: Comparison service and result record

Runner: `VisualComparison` types and constants, `StepExecution.visual`,
`TestStepResult.visual`, schema, redaction in `publicStepExecution`, copy in
`recordStepExecution`, `supportsVisualComparison` + validation. Web: `visual-comparison.ts`
implementing the table above against an injected capture function and file system root.
Unit tests cover every row of the table with fixture PNGs and a temporary directory.

### Step 4: Instruction, Adaptive/Replay routing, capture

Schema kind, `validInstructionsForStep`, executor routing, Adaptive pre-check, live-session
refusal, plan display, `captureVisual` in Stagehand automation (`visual-capture.ts`),
`WebAdapterBehavior.visual`, adapter flag. Unit tests with a fake automation: Adaptive
compiles and caches `match-screenshot` with zero inference; Replay executes it; a mismatch
in Replay is `failed` without `replayDiverged`; a changed step text is "not applicable".

### Step 5: Browser evidence (`packages/web/tests/integration/visual/`)

Launch Playwright's bundled Chromium through Stagehand (`localBrowser.launch({ executablePath })`,
helper shared with `secrets/stagehand-model-input.test.ts`), static pages via data URL.
Cases: identical → `matched`; changed region → `different` with three PNG artifacts and the
diff pixel count; masked region change → `matched`; update mode writes the baseline;
ignore mode captures nothing; incompatible (baseline recorded at another size, and one with
a different device scale factor in its metadata) → clear message; element scope. Skip with an
explicit failing-guard test when Chromium is missing (pattern from the secrets test).

### Step 6: CLI flags

Add the options, input field, conflict, `ProjectRunOptions.snapshots`, adapter behavior.
Unit tests in `tests/unit/command-program.test.ts`. CLI integration test with a custom
`webAutomationFactory` whose `captureVisual` returns fixture PNGs (no browser): compare
fails without a baseline, `--update-snapshots` writes it and passes, a following run passes,
`--ignore-snapshots` passes without capture, conflicting flags exit 2.

### Step 7: Studio accept

Contracts, schema, route, runtime wiring, CLI gateway, inspector card and dialog. Tests:
route unit tests (unavailable gateway → 501, missing `confirmed` → 400, success → JSON), and
CLI gateway tests over a real persisted run in a temporary project: writes the baseline,
refuses a passed/matched step, refuses a spec URI or name that resolves outside the project,
refuses an artifact outside the run's artifact directory, refuses a non-PNG artifact.

### Step 8: MCP, docs, roadmap

MCP description; `guides/visual-comparison.mdx` (steps, options, files, incompatibility,
update/ignore, Studio review, CI advice, mobile limitation, verification paragraph);
`reference/cli.mdx` flags; `ROADMAP.md` F5 row.

### Step 9: Final verification

Run every command in "Commands you will need". Review the full diff once.

## Done criteria

- [x] Acceptance evidence 1–7 pass in tests that run real Chromium (1–6) and the Studio
      API (7).
- [x] No model call, inference increment, or Adaptive re-run happens for a visual step
      (asserted with a fake automation).
- [x] `bun run lint`, `bun run typecheck`, `bun run test` exit 0; web, CLI integration, and
      Studio suites pass; docs verify.
- [x] No new dependency; no config schema change; E2E `chrome` channel unchanged.

## Build notes

- No STOP condition was hit. Stagehand's `screenshot` disables animations, hides the caret,
  and masks locators on bundled Chromium; the optional `visual` field needed no schema bump.
- `withoutPrivateStepResultData` (`runner/src/results/public/public-result-data.ts`) copies
  step fields explicitly, so it also copies `visual`; without it, persisted runs, `ndjson`,
  and Studio lost the record. Found by the CLI integration test.
- `reviewableVisualComparisonOutcomes` is also exported from `@pickle-spec/runner/schemas`
  so the Studio client bundle reads it without the runner's Node entry point.
- The accept route answers `409` with the reason when the gateway refuses
  (`StudioVisualBaselineRefusedError`), `400` for an invalid or unconfirmed body, and `501`
  without a gateway. The CLI gateway takes an optional results loader for tests.
- The CLI acceptance executor (`tests/e2e/acceptance/checkout-browser.ts`) throws for
  `match-screenshot`, like other kinds it does not support.

## STOP conditions

- Stagehand's screenshot cannot hide the caret, disable animations, or mask locators on the
  bundled Chromium → stop and report (the no-dependency stabilization depends on it).
- Persisting `visual` requires a run schema version bump or breaks reading older runs.
- The C2 build has rewritten `executeReplayStep`/`executeSequence` so that a visual failure
  would be routed through hand-off/healing → stop and coordinate.
- Any need for a new dependency (PNG, image diff, or test library).

## Maintenance notes

- Baselines are platform-specific by design (D2). Teams that record on macOS and run CI on
  Linux must record baselines in CI (`--update-snapshots` in a job, commit the files).
- Adding a phrasing means changing the regular expression in `visual-step.ts` and its tests;
  the cache key already includes step text and data table.
