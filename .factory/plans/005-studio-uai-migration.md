# Plan 005: Move Studio's UI onto the Uai registry (Radix primitives, Pickle tokens)

> **Executor instructions**: Deliver the outcome within scope. Adapt routine details to
> current code, preserve the listed contracts, and run the acceptance checks. Fix
> task-caused failures and recheck. Escalate only the STOP conditions. Update
> `.factory/plans/README.md` when done.
>
> **Drift check**: `git diff --stat ad625b9 -- packages/studio packages/cli/tests/e2e PRODUCT.md DESIGN.md`
> and `git status --short`. At planning time the tree held the **uncommitted plan 003 P0
> change set**, which touched many Studio files (runs, result, glossary, settings,
> onboarding, documents). Land that first. This plan assumes it as the baseline. In
> particular, `components/ui/popover.tsx` and the glossary components came from 003 P0.

## Status

- **Priority**: P1
- **Effort**: L
- **Risk**: MED: every Studio screen changes; behavior must not
- **Depends on**: 003 P0 change set landed
- **Category**: migration
- **Planned at**: commit `ad625b9` plus the uncommitted 003 P0 change set, 2026-12-05

## Owner decisions (2026-12-05)

1. **Primitives: move Studio to Radix.** Studio's shadcn style changes from `base-mira`
   (Base UI) to `new-york` (Radix), and icons change from Hugeicons to lucide, so Uai items
   install unchanged with `shadcn add`. This approves adding `radix-ui` and `lucide-react`
   and removing `@base-ui/react`, `@hugeicons/react`, and `@hugeicons/core-free-icons` from
   `packages/studio`.
2. **Theme: Uai components, Pickle tokens.** Do **not** adopt Uai's blue theme or its 0.875rem
   radius. Keep Pickle green, the dark-first canvas, and the compact density from `DESIGN.md`.
   Add Uai's extension tokens and map them onto Pickle values.
3. **Scope: Studio only.** The docs and marketing site (`apps/docs`) are untouched. Plan 003
   M1 decides its own UI later.

## Why this matters

Studio's controls come from shadcn Mira on Base UI. The owner's own registry, **Uai**
(`https://uaiblocks.dev`, repo `victor-teles/uai`, MIT), provides finished, accessible
compound components for exactly the surfaces Studio hand-builds today: the app shell,
command menu, empty states, status banners, filter bars, settings pages, and AI-run evidence
(tool calls, run summaries, approval cards). Uai is built and tested on shadcn's Radix
`new-york` style, so Studio must share that base to consume it without forking. Behavior,
routes, accessibility, and data stay the same. The UI gains a maintained component layer.

## Uai facts (verified 2026-12-05)

- Install by URL: `bunx shadcn@latest add https://uaiblocks.dev/r/<name>.json`. No namespace or
  auth. Every item depends on `https://uaiblocks.dev/r/uai-theme.json` and a `uai-utils` lib file.
- Items install to `components/ui/uai/<name>.tsx` (components) and `components/uai/<name>.tsx`
  (blocks) through the `ui` and `components` aliases.
- On `origin/main` of `~/Documents/Projects/uai` (local checkout is **53 commits behind**;
  read `origin/main`, do not reset the owner's checkout):
  - `components.json`: `"style": "new-york"`, `"iconLibrary": "lucide"`.
  - 120 registry `.tsx` files import shadcn primitives: button (82), label (26), input (19),
    toggle (17), badge (16), collapsible, checkbox (8 each), textarea, table, select,
    radio-group, dropdown-menu, progress, popover, avatar, skeleton, separator, tabs, sheet,
    dialog, breadcrumb, alert-dialog.
  - `asChild` is used 43 times and `render={` 0 times. Items are Radix-shaped.
  - Icons: `lucide-react` only. Motion: `tw-animate-css` keyframes with reduced-motion guards.
- Theme tokens beyond stock shadcn: `--subtle-foreground`, `--border-strong`, `--success`,
  `--warning`, `--success-ink`, `--warning-ink`, `--destructive-ink`, `--primary-ink`. Dark
  mode is class-based (`.dark`, `@custom-variant dark (&:is(.dark *))`), Tailwind v4.
- Catalog: 71 components and 41 blocks (AI, Feedback, Forms, Data Display, Navigation,
  Application, Operations, and others). There are no standalone toast, tooltip, or code/log viewer items.

## Current state (Studio, verified)

- `packages/studio/components.json`: `"style": "base-mira"`, `"iconLibrary": "hugeicons"`,
  aliases `@/components`, `@/components/ui`, `@/lib/utils`, `@/lib`. CSS at `src/styles.css`
  (Tailwind v4 `@theme inline`; tokens include `--passed`, `--passed-foreground`, plus the
  `DESIGN.md` palette).
- `src/components/ui/` (28 files): accordion, badge, button-group, button, card, checkbox,
  collapsible, command (cmdk), dialog, dropdown-menu, input-group, input, kbd, label,
  popover, resizable (react-resizable-panels), **result-mark** (domain primitive), scroll-area,
  select, separator, skeleton, spinner, switch, table, tabs, textarea, **toast** (on Base UI
  Toast), tooltip.
- Base UI coupling: only `components/ui/*` imports `@base-ui/react` (button uses
  `@base-ui/react/button`; others use `use-render` and `merge-props`). In feature code there
  are **12 `render={…}` props in 10 files** and no direct Base UI imports.
- Icons: **53 `HugeiconsIcon` uses in 19 files**.
- Usage frequency: button (43 imports), badge (20), result-mark (11), card (11), label (9),
  input (9), table (7), dialog (6), tabs (5), spinner (5), dropdown-menu (5), and the rest 1–4.
- Docs that bind the old base, all in scope to update: `PRODUCT.md:42` ("Studio uses
  shadcn-owned Mira components (`base-mira`) backed by `@base-ui/react` primitives"),
  `packages/studio/AGENTS.md:31-33` (Mira/Base UI rules), and `DESIGN.md` (Components section).
- Shell components: `features/studio/{studio-app,studio-topbar,command-palette,shortcuts-dialog,studio-not-found}.tsx`,
  `features/onboarding/first-run-onboarding.tsx`, `components/loading-skeletons.tsx`.

## Commands you will need

| Purpose            | Command                                                                             | Expected                                                    |
| ------------------ | ----------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Install            | `bun install` (lockfile changes are expected: dependency swap)                      | exit 0                                                      |
| Add primitives     | `bunx shadcn@latest add <names> --overwrite` from `packages/studio`                 | files written under `src/components/ui`                     |
| Add a Uai item     | `bunx shadcn@latest add https://uaiblocks.dev/r/<name>.json` from `packages/studio` | files under `src/components/ui/uai` or `src/components/uai` |
| Lint               | `bun run lint` (root)                                                               | exit 0                                                      |
| Typecheck          | `bun run typecheck` (root)                                                          | exit 0                                                      |
| Studio tests       | `bun run --cwd packages/studio test` (builds first)                                 | pass                                                        |
| CLI and Studio E2E | `bun run --cwd packages/cli test:e2e`                                               | pass (needs Google Chrome; see note)                        |
| Run Studio         | `bun run studio` (root, example project)                                            | Studio URL printed                                          |

E2E note: fixtures use Playwright's `chrome` channel. Without Google Chrome, temporarily set
`executablePath` to a cached Chrome for Testing build in
`packages/cli/tests/e2e/support/studio-browser-fixture.ts` and the two acceptance tests, run,
then **restore those files** (003 P0 did this). Final acceptance should run with real Chrome.

## Implementation rules

- The shadcn CLI writes files. Review every generated diff. Never let `uai-theme` overwrite
  Pickle token values. Install it (it is a registry dependency of every item), then restore
  Pickle's values and keep only the extension tokens, mapped (see Step 3).
- The shadcn CLI may try to add unrelated packages (003 P0 saw it add a package named `cn`).
  Revert any dependency not listed in Owner decision 1. **Any other new package is a STOP.**
- Keep domain variants: `result-mark`, result-state badges (passed, failed, flaky, skipped,
  infrastructure error, cancelled), and button sizes Studio relies on. Re-apply them on
  top of the new-york files instead of forking a second primitive.
- Uai items are the default for any surface they cover (see the mapping). Hand-build only
  what Uai and stock shadcn lack, composed from primitives. Do not hand-roll styled
  `<button>`/`<a>` (this rule from `packages/studio/AGENTS.md` stays).
- Behavior is frozen: routes, deep links, keyboard shortcuts, focus management during live
  updates, `aria-*` labelling, test ids, and the E2E selectors' intent. If a selector must
  change, change the test to match the same user-visible behavior.
- Accessibility: WCAG 2.2 AA, visible focus, 320px reflow, 200% zoom, reduced motion. The
  existing U7 suite must keep passing.
- Repository rules: camelCase, named `type` for casts, `bun run lint` before finishing.

## Scope

**In scope**

- `packages/studio/**`: `components.json`, `package.json`, `src/components/**`, `src/styles.css`,
  `src/lib/**`, and feature files that import primitives or icons.
- `packages/studio/tests/**` and `packages/cli/tests/e2e/**` (selector updates only).
- `bun.lock` (dependency swap).
- `PRODUCT.md` (line about Mira/Base UI), `packages/studio/AGENTS.md` (Studio UI section),
  and `DESIGN.md` (Components section and the new tokens).
- `.factory/plans/README.md`.

**Out of scope**

- `apps/docs` (owner decision 3), CLI behavior, runner and adapters, and any change to what a
  screen shows (copy, data, flows). Plan 003/004 own those.
- Editing the Uai repository. If a Uai item has a bug, record it and work around it
  locally with a comment, or STOP if a workaround needs a fork.

## Uai adoption map (Studio surface → Uai item)

Adopt when the item covers the surface's behavior. Otherwise keep the Studio component on
new-york primitives and record why.

| Studio surface (current file)                                  | Uai item(s)                                               | Notes                                                                                                                                                |
| -------------------------------------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Left rail and area navigation (`studio-app.tsx`)               | `app-sidebar`                                             | Keep Specifications/Runs/Settings areas, the rail below 1024px, and keyboard order                                                                   |
| Top bar (`studio-topbar.tsx`)                                  | `app-header`, `breadcrumb-trail`                          | Project name, running indicator, command button                                                                                                      |
| Command palette (`command-palette.tsx`, cmdk)                  | `command-menu`                                            | Adopt only if it supports Studio's groups, shortcut hints, and model in `command-palette-model.ts`; otherwise keep shadcn `command` (new-york, cmdk) |
| Empty states (catalog, runs, results)                          | `empty-state`                                             |                                                                                                                                                      |
| Onboarding card and readiness (`first-run-onboarding.tsx`)     | `step-indicator`, `status-banner`                         | Keep deep links to Settings fields                                                                                                                   |
| Errors, blocked runs, notices                                  | `status-banner`, `inline-feedback`                        |                                                                                                                                                      |
| Settings sections (`features/settings/*`)                      | `settings-page` block, `form-field`, `form-error-summary` | Keep the section order from UX4 and the revision-conflict handling                                                                                   |
| Destructive actions (cache clear)                              | `confirmation-dialog`                                     |                                                                                                                                                      |
| Editor unsaved-changes guard                                   | `unsaved-changes-bar`                                     |                                                                                                                                                      |
| Runs table toolbar and filters (`runs/components/*`)           | `data-table-toolbar`, `filter-bar`, `search-field`        | Table body stays on `table`, with virtual scrolling preserved                                                                                        |
| Run totals                                                     | `metric-card`, `progress-summary`                         |                                                                                                                                                      |
| Run comparison (`run-comparison.tsx`)                          | `comparison-table`                                        |                                                                                                                                                      |
| Result technical details                                       | `description-list`                                        |                                                                                                                                                      |
| Adaptive execution evidence (tool activity in result timeline) | `tool-call`, `run-summary`, `response-status`             | Must not imply chain-of-thought. Do **not** use `thinking`. Show tool activity and outcomes only (roadmap principle 2)                               |
| AI proposal review (documents feature)                         | `approval-card`, `prompt-composer`                        | Keep review-before-write                                                                                                                             |
| Loading states (`loading-skeletons.tsx`)                       | `skeleton-group`                                          |                                                                                                                                                      |
| Result tabs                                                    | `page-tabs`                                               | Only if it keeps current tab semantics and URLs                                                                                                      |
| Workbench split (`resizable`)                                  | `split-pane`                                              | Only if it matches resize, keyboard, and persisted sizes; otherwise keep `resizable`                                                                 |
| Timeline waterfall, live viewport, plan canvas                 | none                                                      | Keep as Studio components on new primitives                                                                                                          |
| Toasts (`components/ui/toast.tsx`)                             | none                                                      | Port to the Radix Toast primitive from `radix-ui`; adding `sonner` needs approval                                                                    |

## Steps

### Step 1: Capture the baseline

Run Studio against `apps/example` (or the E2E fixtures) and save screenshots of the key
screens at 1440×900 and 390×844, dark theme. Screens: Specifications overview, editor, a live
run, the failed result with the "Why it failed" block, the Runs list, run comparison, the
Plan tab, Settings (each section), onboarding, the command palette, and not-found. Store
them in the scratch or temp directory, not the repo. They are for side-by-side review.

### Step 2: Switch the base and reinstall primitives

1. `components.json`: set `"style": "new-york"` and `"iconLibrary": "lucide"`, and keep the aliases.
   Add `"hooks": "@/hooks"` if Uai items need it.
2. Add `radix-ui` and `lucide-react`. Reinstall every primitive in `src/components/ui` with
   `shadcn add … --overwrite`: accordion, badge, button-group, button, card, checkbox,
   collapsible, command, dialog, dropdown-menu, input-group, input, kbd, label, popover,
   resizable, scroll-area, select, separator, skeleton, spinner, switch, table, tabs,
   textarea, tooltip. Also add the primitives Uai needs that Studio lacks: toggle,
   radio-group, progress, avatar, sheet, breadcrumb, alert-dialog.
3. Re-apply Studio's domain variants (diff old against new for each file). Port
   `result-mark.tsx` and `toast.tsx` off Base UI.
4. Fix feature code until typecheck passes:
   - `render={<X/>}` becomes `asChild` with a child (12 uses).
   - Base UI and Radix API differences in Select (value and items), Tabs, Dialog
     open-change callbacks, DropdownMenu item `onSelect`, Tooltip provider placement,
     Accordion `type`/`collapsible`, Switch and Checkbox `onCheckedChange`, Popover
     anchoring, and ScrollArea viewport refs.

**Evidence**: `bun run typecheck` exits 0. `grep -rn "@base-ui/react" packages/studio/src` returns nothing.

### Step 3: Tokens

1. Install `uai-theme` (it comes in with the first Uai item). Restore Pickle's values for
   every stock token (`DESIGN.md` palette: canvas `oklch(0.1709 0.002 286.18)`, surfaces,
   borders, semantic success and error, Pickle green primary, Studio radius).
2. Define the Uai extension tokens in terms of Pickle tokens. For example:
   - `--success` → the existing passed color, and `--success-ink` → its foreground.
   - `--warning` → the existing warning or flaky color.
   - `--border-strong` → `DESIGN.md` `border-strong` (`oklch(1 0 0 / 0.14)`).
   - `--subtle-foreground` → `muted-soft` (`oklch(0.52 0 0)`).
   - `--primary-ink` and `--destructive-ink` → readable text colors on those fills.

   Check contrast for every pair (WCAG AA: 4.5:1 for text, 3:1 for UI).

3. Keep fonts (Inter, JetBrains Mono, EB Garamond where used) and the compact type scale.
4. Record the token map in `DESIGN.md`.

**Evidence**: a contrast check script or Axe run with no color-contrast violations. Studio
screenshots are visually Pickle (green, dark, compact), not Uai blue.

### Step 4: Icons

Replace Hugeicons with lucide equivalents across the 19 files: same meaning, `aria-hidden`
on decorative icons, and labels unchanged. Remove the Hugeicons packages.

**Evidence**: `grep -rn "@hugeicons" packages/studio` returns nothing. Icon-only buttons still have accessible names.

### Step 5: Adopt Uai items surface by surface

Follow the adoption map, one surface per commit-sized change, and run the focused unit tests
after each. For each adopted item, install it by URL, compose it inside the existing feature
component (keep the data wiring and controller hooks), delete the bespoke markup it
replaces, and keep test ids. Record each surface's decision (adopted, partial, or kept) in
the plan README note.

**Evidence**: Studio unit tests pass after each surface. Each adopted surface matches its
baseline screenshot in content and order (layout differences are expected).

### Step 6: Docs and cleanup

- `PRODUCT.md:42` → "Studio uses shadcn `new-york` (Radix) primitives and components from the
  Uai registry (`https://uaiblocks.dev`), themed with Pickle tokens."
- `packages/studio/AGENTS.md` Studio UI section: Radix new-york, Uai first (install by URL,
  never edit generated files except for domain variants), lucide icons, and the token rules
  from Step 3. Keep the rule against hand-rolled controls.
- `DESIGN.md`: Components section names Uai items per surface; add the extension tokens.
- Remove `@base-ui/react` and Hugeicons from `packages/studio/package.json`. Check
  whether `cmdk` and `react-resizable-panels` are still used; remove them only if unused.

### Step 7: Verify

- `bun run lint`, `bun run typecheck`, `bun run --cwd packages/studio test`, and
  `bun run --cwd packages/cli test:e2e` (all Studio suites, including U7 accessibility).
- Side-by-side review of the Step 1 screenshots against new ones at both sizes. List any
  intentional visual differences in the final report.
- Keyboard-only pass of: open palette → New Specification → save → run → open failed
  result → open Settings field from onboarding.

## Test plan

- Existing Studio unit tests and E2E are the regression net. Update selectors only where
  markup changed, keeping the asserted behavior.
- Add unit tests for any domain variant re-applied on new primitives (`result-mark`, state
  badges) and for the toast port (announce, dismiss, focus not stolen).
- Accessibility: the U7 suite (320/390px reflow, 200% zoom, reduced motion, Axe) must pass unchanged.

## Done criteria

- [ ] `packages/studio/components.json` is `new-york` and `lucide`; no `@base-ui/react` or
      `@hugeicons` imports or dependencies remain in `packages/studio`.
- [ ] Every surface in the adoption map is adopted, or kept with a recorded reason.
- [ ] Pickle green, dark, compact look preserved; Uai extension tokens mapped; no contrast violations.
- [ ] `bun run lint`, `bun run typecheck`, `bun run --cwd packages/studio test`, and
      `bun run --cwd packages/cli test:e2e` pass (with real Chrome for final acceptance).
- [ ] `PRODUCT.md`, `packages/studio/AGENTS.md`, and `DESIGN.md` describe the new base.
- [ ] `.factory/plans/README.md` row updated.

## STOP conditions

- The shadcn CLI or a Uai item requires a package beyond `radix-ui`, `lucide-react`, and
  what Studio already has (for example `sonner`, `motion`, `vaul`).
- A Uai item cannot meet WCAG 2.2 AA or Studio's keyboard model without editing it beyond
  domain variants. Keep the Studio component, record it, and report it as a Uai issue.
- A behavior change is unavoidable (route, shortcut, focus, live-update semantics).
- The 003 P0 change set has not landed and drift makes the Studio file list unreliable.

## Maintenance notes

- Uai has no versions or releases yet. Pin by recording the Uai `origin/main` commit used in
  the final report. Reinstalling an item later may change it; review those diffs.
- Plan 004 capabilities that add Studio UI (C2 reasons, C7 findings, C9 visual diff) should use
  Uai items (`activity-timeline`, `audit-log`, `comparison-table`, `approval-card`) after this lands.
- If the owner later wants the docs and marketing site on Uai, Uai's marketing blocks (hero,
  feature showcase, FAQ, waitlist, CTA, changelog page) are the natural base for plan 003 M1.
