# Plan 003: Make Pickle Spec a professional product with a credible public face

> **Executor instructions**: This is a direction plan with four tracks. Track
> milestones are executed as separate slices (`/factory build .factory/plans/003-professional-product.md <milestone ID>`),
> or through a follow-up plan when a milestone is marked "own plan". Adapt routine
> implementation details to current code, preserve the protected contracts, run the
> listed checks, and update `.factory/plans/README.md` when a milestone completes.
>
> **Drift check**: `git diff --stat ad625b9 -- PRODUCT.md ROADMAP.md DESIGN.md apps/docs packages/cli/src packages/studio/src packages/web/src docs .github`
> and `git status --short`. Reconcile routine drift. Pause a milestone when drift
> changes a decision in "Owner decisions" or a protected contract.

## Status

- **Priority**: P1
- **Effort**: L (each milestone S–L; see the table in "Milestones")
- **Risk**: MED — public claims and positioning; new site routes; several product features
- **Depends on**: `.factory/plans/001-ux-first-roadmap.md` (UX3–UX5 are reused here, not re-planned)
- **Category**: direction
- **Planned at**: commit `ad625b9`, 2026-12-05, clean worktree on branch `t3/plan-product-maturity`

## Why this matters

Pickle Spec works. It has a CLI, a local Studio, Replay without inference, web and mobile
adapters, exports, and a published npm package (`@pickle-spec/cli` 1.5.3). It does not yet
_look_ or _read_ like a product: the site root redirects to docs, there is no landing page,
no changelog, no comparison, no security/data page, and no demo. A direct competitor (e2e,
see "Benchmark") launched in October 2026 with a nearly identical core idea and a strong
public face. Without a clear position and visible proof, Pickle Spec reads as a side project,
whatever its quality. This plan closes the presentation gap first, then the feature gaps that
evaluators check, without inventing claims the product cannot back.

## Benchmark: e2e (e2e.com), read 2026-12-05

Read from `https://e2e.com/` (served as markdown), `/llms.txt`, `/docs/subscriptions.md`,
`/blog/seed.md`, `/blog/e2e-0-23.md`. Visual design was **not** observable; do not imitate
its look, copy, or brand. Use it only as a feature and structure benchmark.

- **What it is**: open-source (Apache-2.0) TypeScript E2E runner, formerly TesterArmy. Tagline:
  "The software verification layer for the agentic coding era". Tests mix locators/`expect`
  with `agent.act/assert`; verified agent steps replay from a committed cache without a model
  call. Mobile through agent-device (same family as our mobile adapter).
- **Audience**: developers using coding agents; QA migrating from Playwright, Cypress, Selenium,
  Detox, Maestro.
- **Home page order**: hero tagline + one-paragraph pitch → code sample → get started
  (`npx e2e init`, a "For coding agents" block with `init --yes` and an agent skill) → "Why e2e"
  (~12 bullets) → "Make it yours" (extensibility) → "How e2e differs" (vs Playwright/Cypress,
  vs Maestro/Detox, vs agent-only tools, **"When to keep your current tool"**) → docs links
  (llms.txt; every page available as `.md`) → GitHub/Discord/X.
- **Capabilities it advertises**: self-healing cached steps; `e2e explore` (goal-driven
  exploration with findings and repro tests); `e2e mcp` + agent skill + JSON report; JUnit,
  traces, video, HTML reporter, **GitHub PR comment reporter**; sharding, `--changed-since`,
  CI mode with read-only cache; recipes for GitHub Actions, GitLab, Vercel previews, Expo;
  cloud browser/device providers as packages; **sign-in once and reuse session**; secrets
  redacted from model input; `toHaveScreenshot` visual comparison; API `request` fixture;
  `e2e doctor`; `e2e upgrade`; ~90 docs pages, ~35 example repos, seven migration guides,
  telemetry opt-out page, security rules page, versioned release posts with "Upgrading" notes.
- **Not seen**: pricing page (framework is free; hosted cloud announced for 2027), testimonials,
  logos, Slack/Jira, team features, and **no local Studio-like UI**.

### What this means for positioning

The owner chose to lead with **developers who use coding agents** (D2), the same audience e2e
targets. Pickle Spec cannot win that audience by being "e2e in Gherkin"; it wins on what an
agent-written test suite lacks: **tests a human can review, and evidence a human can trust**.
Lead every page with this frame:

1. **Agents write it, people can review it** — the agent writes Gherkin Specifications in Git.
   Anyone reviewing the PR can tell what is being verified without reading TypeScript.
2. **Replay without a model** — after one successful Adaptive run, CI replays the stored
   path with zero inference; misses, divergence, and Adaptive fallback are reported as such.
3. **See what the agent's tests actually did** — local Studio shows the live run, why a
   Scenario failed, and the evidence. e2e has no equivalent.
4. **Built for agents to drive** — `pickle init --yes`, `pickle mcp`, an agent skill, and
   docs as markdown (`llms.txt`). These must ship before the site advertises them (P3).
5. **Local-first, open source** — Specifications, runs, caches, and evidence stay on the
   machine or CI runner. MIT. A hosted tier is planned, not available (D1).

The comparison must stay factual and include "when to keep your current tool".

## Current state (verified at `ad625b9`)

### Public surface

- `apps/docs/src/app/page.tsx` — the entire home page:
  ```tsx
  export default function HomePage() {
    redirect("/docs");
  }
  ```
- `apps/docs` is Next.js 16.3.3 + Fumadocs (`fumadocs-core` 16.15.4, `fumadocs-ui` aliased to
  `@fumadocs/base-ui@16.15.4`), Tailwind 4. Layout options in `apps/docs/src/lib/layout.shared.tsx`
  (nav title with `assets/brand/pickle-spec-icon.png`, GitHub link to
  `https://github.com/victor-teles/pickle-spec`). `fumadocs-ui/dist/layouts/home` exists in the
  installed package. Brand colors in `apps/docs/src/app/global.css`
  (`--color-fd-primary: oklch(0.43 0.14 145)` light, `oklch(0.75 0.18 145)` dark).
- `apps/docs/AGENTS.md`: read `node_modules/next/dist/docs/` before changing Next.js APIs,
  routing, or configuration; this Next version has breaking changes.
- Docs content: 26 MDX pages under `apps/docs/content/docs/` (installation, web, native,
  concepts, guides, reference/cli, extending, contributing). No recipes, migration guides,
  security/data page, or llms.txt.
- Brand assets: `assets/brand/` (icon, banners, light/dark mascot banners). No logo wordmark SVG,
  OG image, or product screenshots.
- No `CHANGELOG.md`, no `.changeset/`, no `.github/ISSUE_TEMPLATE`, no `SECURITY.md`,
  `CONTRIBUTING.md`, or `CODE_OF_CONDUCT.md`. Releases exist on GitHub (`v1.1.0` … `v1.5.3`,
  latest 2026-09-15). License is MIT (`LICENSE`).
- Deployment target for the docs site is not recorded in the repo (no `vercel.json`). Deploying
  is an owner action.

### Product surface

- CLI (`packages/cli/src/command-program.ts`): `init`, `check`, `doctor`, `migrate`, `studio`,
  `run`, `apps`, `cache inspect|clear`, `compare`, `import`, `export`. `run` supports suites,
  profiles, tags, shards, reruns of failures, retries, timeouts, `--refresh-cache`,
  `--cache-only`, evidence policy. Exports in `packages/runner/src/exports/outputs.ts`: JSON,
  NDJSON, HTML, JUnit (with execution-mode/cache properties), Allure, archive.
- Studio (`packages/studio/src/features/`): specifications, runs, history, settings, git,
  onboarding, execution-plans, execution-cache, documents, command palette, shortcuts.
- Plan 001 status: UX1, UX2 done; **UX3 (failure to fix on one screen), UX4 (configure without
  editing files), UX5 (watch, CI handoff, Spec proposals, read-only `pickle mcp`) are TODO**.
- `ROADMAP.md` "Later capabilities": F4 durable plans, F5 visual comparison, F6 suite health,
  F7 reusable flows, guarded maintenance (repair), planned authoring, scale (PR annotations,
  change-impact selection), hosted collaboration.
- `docs/capability-status.md` marks every target (local web, CDP, Browserbase, Android, iOS)
  as **unverified** for release. `docs/launch-and-growth.md` defines activation, launch gates,
  and claim rules.

### Protected contracts (from `PRODUCT.md`, `ROADMAP.md`, plan 001; do not weaken)

1. Feature files and Git are the system of record; Studio never pushes.
2. Local-first: no hosted API, auth, or storage is built in this plan. A future hosted tier
   (D1, milestone H1) must be opt-in; the CLI and Studio keep full function without it.
3. Never report Replay after inference; exact result states, never "broken test".
4. A saved interaction is not a validated Scenario; repairs never weaken assertions or heal
   an application regression.
5. Studio: WCAG 2.2 AA, full keyboard access, reduced motion, shadcn Mira per `DESIGN.md`
   and `packages/studio/AGENTS.md`.
6. **No invented proof**: `PRODUCT.md` — "There are no external customers, testimonials,
   benchmarks for marketing use, or press assets. Future work must not invent them."
   `docs/launch-and-growth.md` — avoid "zero flakiness, universal browser support, complete
   Cucumber compatibility, perfect healing, or unique AI testing"; planned features must not
   appear as available.

## Owner decisions

Owner answers recorded 2026-12-05. The planner's recommendations (free/local-first only;
QA-led audience) were declined; the plan follows the owner's choices.

- **D1 — Business model: open source now, hosted tier later (owner, 2026-12-05).** The product
  stays MIT and local-first, with users bringing their own model key. The site gets a clearly labelled
  "Pickle Cloud — planned" section with a waitlist. Nothing hosted is built in this plan.
  Defining the hosted tier is milestone H1, which gets its own plan. Sub-decision (default
  applied): the waitlist links to a GitHub Discussions thread. Using a form or email service is a
  new external service and needs owner approval. Do not show prices, tiers, or dates.
- **D2 — Primary audience: developers and coding agents (owner, 2026-12-05).** The hero, the
  get-started block, and the feature order lead with agent workflows. Gherkin readability,
  Replay, and Studio are framed as what makes agent-written tests trustworthy (see
  "What this means for positioning"). QA readers are served lower on the page and in docs.
  Consequence: the agent surface (P3, plan 001 UX5 MCP) becomes P0 and gates M1, because
  the home page cannot advertise agent features before they ship.
- **D3 — Where the site lives (decided by default).** Keep one Next app: `apps/docs` serves the
  marketing pages at `/` and docs at `/docs`. No new framework or app.
- **D4 — Marketing visual identity (decided by default).** Extend the existing brand: green
  primary from `global.css`, Inter, the mascot, dark-first like Studio. Record the marketing
  tokens as a new "Marketing site" section in `DESIGN.md` (M0). Real Studio screenshots are the
  hero visual; no stock or mock UI.

## Milestones

| ID  | Track   | Title                                                                        | Pri | Effort | Depends on          |
| --- | ------- | ---------------------------------------------------------------------------- | --- | ------ | ------------------- |
| M0  | Site    | Positioning, message house, marketing design section                         | P0  | S      | — (D1, D2 decided)  |
| M1  | Site    | Landing page at `/`                                                          | P0  | M      | M0, A1, P3          |
| M2  | Site    | Supporting pages: compare, security & data, changelog, OG/SEO                | P1  | M      | M1                  |
| A1  | Assets  | Reproducible product screenshots and a short demo recording                  | P0  | M      | 001·UX3 preferred   |
| T1  | Trust   | Repository hygiene: SECURITY, CONTRIBUTING, templates, CHANGELOG             | P1  | S      | —                   |
| T2  | Trust   | Docs depth: recipes, migration guides, examples, support matrix              | P1  | L      | 001·UX5 (CI recipe) |
| P0  | Product | Finish plan 001 UX3, UX4, UX5 (as already planned)                           | P0  | L      | —                   |
| P1  | Product | Authenticated setup and session reuse (roadmap F1) — own plan                | P1  | M      | P0·UX4              |
| P2  | Product | GitHub Action + PR comment summary — own plan                                | P1  | M      | P0·UX5 CI handoff   |
| P3  | Product | Agent surface: `pickle mcp`, `init --yes`, agent skill, `llms.txt`/`.md`     | P0  | M      | 001·UX5 MCP slice   |
| P4  | Product | Guarded repair of failed cached steps — own plan                             | P2  | L      | P0·UX3              |
| P5  | Product | Visual comparison (roadmap F5) — own plan                                    | P2  | M      | —                   |
| P6  | Product | Suite health in Studio (roadmap F6) — own plan                               | P2  | M      | P0·UX3              |
| P7  | Product | Exploration that proposes Specifications — own plan                          | P2  | L      | P0·UX5 proposals    |
| R1  | Release | Release cadence: versioned notes with "Upgrading", `pickle upgrade` check    | P2  | S      | T1                  |
| H1  | Hosted  | Define the hosted tier (Pickle Cloud): scope, data model, pricing — own plan | P3  | M      | pilot evidence      |

> **Superseded 2026-12-05:** product milestones P1, P2, P4, P5, and P7 are now planned in
> `.factory/plans/004-core-gaps-vs-e2e.md` (C3, C6, C2, C9, C7). Use 004 for those.

Order of work: start with plan 001 UX5's **MCP slice** and UX3, in parallel with T1 and M0.
Next comes P3 (agent surface), then A1 (screenshots after UX3 so they show the new failure view),
then M1. After that: M2, T2, P1, P2, and the rest of UX4/UX5. P4–P7, R1, and H1 are ordered by
pilot evidence. Publishing the site, posting, and npm releases remain owner actions.

## Commands you will need

| Purpose                | Command                                  | Expected           |
| ---------------------- | ---------------------------------------- | ------------------ |
| Install                | `bun install --frozen-lockfile`          | exit 0             |
| Lint + format check    | `bun run lint`                           | exit 0             |
| Typecheck              | `bun run typecheck`                      | exit 0             |
| All package tests      | `bun run test`                           | exit 0             |
| Docs dev server        | `bun run docs` → http://localhost:3000   | site serves        |
| Docs production build  | `bun run docs:build`                     | exit 0             |
| Docs content check     | `bun run --cwd apps/docs verify:content` | exit 0             |
| Docs typecheck         | `bun run --cwd apps/docs typecheck`      | exit 0             |
| CLI/Studio browser E2E | `bun run --cwd packages/cli test:e2e`    | pass               |
| Studio against example | `bun run studio`                         | Studio URL printed |
| Release package check  | `bun run release:check`                  | exit 0             |

(Commands come from `package.json` and `apps/docs/package.json`; none ran while planning.)

## Implementation rules relevant to this plan

- **Claims gate.** Every capability statement on a public page must match
  `docs/capability-status.md` and the current release. Mark mobile, CDP, and Browserbase
  "beta" or "unverified" until L3 evidence exists. Never show planned features (repair,
  exploration, visual comparison, MCP before it ships) as available; a "Roadmap" section
  may list them as planned. No customer logos, testimonials, star/download counts, or
  performance numbers unless measured and linked.
- **Copy voice** (`PRODUCT.md` Brand): precise and technical, domain terms (Specification,
  Scenario, Replay, Adaptive fallback, Studio), no hype words. Short sentences.
- **Do not copy e2e** copy, structure verbatim, or brand. Structure ideas (comparison with
  "when to keep your current tool", agent-oriented get-started, docs as markdown) are fine.
- **Next.js/Fumadocs**: follow `apps/docs/AGENTS.md`. Use a route group, e.g.
  `apps/docs/src/app/(home)/layout.tsx` with Fumadocs `HomeLayout` and `baseOptions()`, and move
  docs under `apps/docs/src/app/docs/` unchanged. Keep marketing content in typed modules
  (e.g. `apps/docs/src/app/(home)/content.ts`) so the claims audit reviews one place.
- **Accessibility and performance** for the site: WCAG 2.2 AA, keyboard-reachable nav and
  copy buttons, `prefers-reduced-motion` respected, images via `next/image` with width/height,
  no layout shift in the hero, and the page usable at 320px with no horizontal scroll.
- **Dependencies**: adding any package (e.g. changesets, an OG image library, analytics)
  needs owner approval. Prefer Next built-ins (`opengraph-image.tsx`, `sitemap.ts`, `robots.ts`).
  No third-party analytics or tracking without approval (local-first brand promise).
- **Product work** follows plan 001's rules: Studio per `packages/studio/AGENTS.md` and
  `DESIGN.md`; camelCase; named `type` for casts; Bun APIs; error messages name the failing
  thing, the valid choices, and the next command.

## Scope

**In scope**

- `apps/docs/**` (site routes, components, content, metadata, OG, sitemap, llms.txt).
- `assets/brand/**` and a new `assets/product/` for generated screenshots/recording.
- `PRODUCT.md` Users and Positioning sections, and a new "Marketing site" section in `DESIGN.md`
  (M0 only).
- P3 agent surface: `packages/cli/src/**` (`init --yes` behavior and the MCP command from plan
  001 UX5), a new agent skill file (location decided in P3, e.g. `skills/pickle-spec/SKILL.md`),
  and docs.
- Repository hygiene files at root and `.github/` (T1).
- `docs/capability-status.md` (support matrix rows only, with evidence).
- Product milestones P1–P7 in `packages/**` **only through their own plans**, which this plan
  sequences but does not specify in detail.
- `.factory/plans/README.md` status rows.

**Out of scope**

- Building any hosted service, accounts, billing, pricing tiers, or team/RBAC features. Under D1
  the site may only show a labelled "planned" section and a waitlist link. H1 defines the tier in
  its own plan.
- Changing domain terms, the Gherkin source-of-truth model, or Replay semantics.
- Firefox/WebKit, desktop, cloud device providers: record as backlog only after checking what the
  Stagehand and Agent Device adapters support.
- Deploying the site, buying a domain, posting announcements, publishing npm versions.

## Steps

### Step 1 (M0): Positioning and message house

Update `PRODUCT.md`:

- **Users**: today it says "The primary Studio user is a QA professional". Make developers who
  work with coding agents the primary _product_ audience (D2). Keep QA reviewers as the
  audience Studio and Gherkin readability serve. Studio's UI priorities do not change.
- **Positioning**: replace the section, keeping its existing claims, with:
  - a one-line description;
  - the five points from "What this means for positioning";
  - the hosted-later stance from D1;
  - a factual comparison table outline: Pickle Spec vs code-first runners (Playwright,
    Cypress), vs hybrid agent runners (e2e), vs agent-only/MCP browsing tools. Include
    "when to keep your current tool".

Add a "Marketing site" section to `DESIGN.md` covering:

- the type scale for hero and section headings;
- max content width and section spacing;
- the green primary, and dark and light themes;
- mascot usage rules;
- code and Gherkin block style;
- screenshot framing;
- how to show a terminal or agent transcript.

Candidate hero (developer/agent-led; keep the headline under 12 words; final copy needs owner
approval):

> **End-to-end tests your agent writes and you can actually read.**
> Your coding agent writes Gherkin Specifications. Pickle Spec runs them against your app,
> then replays them in CI without a model. See every failure in a local Studio.

**Evidence**: owner reads the Users and Positioning sections and the hero copy and approves
them before M1.

### Step 2 (A1): Product screenshots and demo, reproducible

Add a script (e.g. `apps/docs/scripts/capture-product-shots.ts` or reuse the Studio E2E fixtures in
`packages/cli/tests/e2e/support/`) that starts Studio against `apps/example` with a recorded run
fixture and captures, at 2× and in dark and light themes: the Specification view with Needs
attention, a live run, the failure view (after UX3), the Plan tab, and the CLI summary of
`pickle run`. Write PNG/WebP to `assets/product/`. Record one 30–60 s walkthrough
(Gherkin → run → failure → fix → Replay) from the same fixture. If the fixture cannot show real
Adaptive execution, the recording must say it is replayed evidence.

**Evidence**: running the script twice produces the same file set; images show no secrets,
tokens, local usernames, or absolute home paths.

### Step 3 (M1): Landing page at `/`

Replace the redirect with a home route group. Sections, in order:

1. **Nav**: logo, Docs, Changelog, GitHub (a stars widget is not required), Get started button.
2. **Hero**: headline and subhead from M0. Two tabs:
   - **"Ask your agent"** (default): a one-line prompt to paste into Claude Code, Cursor, or
     Codex that installs the skill and runs `pickle init --yes`.
   - **"Install it yourself"**: `bun add --dev @pickle-spec/cli` then `bunx pickle init`, with
     npm/pnpm/bun variants.

   Every block has a copy button. Primary CTA: "Get started" → quick start. Secondary: "View on
   GitHub". Hero visual: the A1 Studio screenshot showing a run of an agent-written Specification.

3. **Agent loop**: a short transcript-style visual: the agent writes a `.feature` file, the
   human reviews the readable diff, and `pickle run` goes green. Use real output from A1 or P3
   evidence.
4. **How it works** (3 steps): write a Specification (by agent or by hand) → run it with Adaptive
   execution → replay it in CI without inference. One sentence each, plus a link to the concept
   doc.
5. **Built for agents** (only what P3 shipped): `pickle mcp` tools, the agent skill,
   `init --yes`, docs as markdown (`llms.txt`), and the machine-readable JSON/NDJSON run
   output.
6. **Features grid** (only shipped features, each verified or labelled):
   - Studio live diagnosis
   - Replay and cache-only CI
   - exports (HTML, JUnit, Allure, archive) and run comparison
   - sharding and failed-only reruns
   - `pickle doctor`
   - web via Stagehand, and mobile on Android/iOS (beta)
   - local-first evidence
   - custom adapters
7. **How Pickle Spec differs**: the M0 comparison table plus "When to keep your current tool".
8. **Open source + Pickle Cloud (planned)**: MIT, bring your own model key, and what data goes
   to the model provider (link to the M2 security page). A visually secondary card reads
   "Pickle Cloud — planned" with a one-sentence intent and a "Join the waitlist" link (D1). Do
   not show prices, tiers, dates, or features of the hosted tier.
9. **FAQ**: model costs and inference counts, data boundaries, supported targets, Cucumber
   compatibility limits, CI usage, how Replay handles UI changes, and whether an agent needs
   Studio.
10. **Final CTA + footer**: docs sections, GitHub, releases, license, security, roadmap, and the
    `llms.txt` link.

Update `layout.tsx` metadata (title/description for the product, not "docs").

**Evidence**: `bun run docs:build` exits 0; `/` renders all sections; `/docs/*` routes and search
still work; Lighthouse (Chrome DevTools) on the production build: Accessibility ≥ 95,
Performance ≥ 90 on desktop; keyboard-only pass through nav, tabs, copy buttons; 320px and
1440px screenshots attached to the PR; every feature claim checked against `capability-status.md`.

### Step 4 (M2): Supporting pages and discoverability

- `/compare` (one page, or `/compare/playwright`, `/compare/cucumber`, `/compare/e2e`) from M0.
- `/security` (or a docs page linked from the footer): what stays local, what goes to the model
  and remote-browser providers, redaction behavior, no telemetry, Studio loopback/session token.
  Source facts from `PRODUCT.md` and `docs/capability-status.md` S4 evidence.
- `/changelog`: render GitHub release notes (fetched at build with revalidation, or from a
  `CHANGELOG.md` produced in T1). No new dependency without approval.
- SEO: `opengraph-image.tsx` per route group, `sitemap.ts`, `robots.ts`, canonical URLs,
  product `metadataBase` (owner supplies the domain; use an env var).
- (`llms.txt` and `.md` docs moved to P3 because the agent-led home page depends on them.)

**Evidence**: `docs:build` exits 0; `/sitemap.xml` includes home, compare, security, changelog,
and docs.

### Step 5 (T1): Repository hygiene

Add `SECURITY.md` (private reporting channel, supported versions), `CONTRIBUTING.md` (adapted
from `apps/docs/content/docs/contributing/*`), `CODE_OF_CONDUCT.md` (Contributor Covenant,
needs owner OK), `.github/ISSUE_TEMPLATE/` (bug with version/target/OS and a "no secrets"
note per `docs/launch-and-growth.md`; feature request; setup help), a PR template, and a
`CHANGELOG.md` seeded from GitHub releases `v1.1.0`–`v1.5.3`. Choosing changesets or
release-please is a dependency decision: propose, do not add.

**Evidence**: `bun run lint` exits 0; GitHub renders the templates (owner checks after push).

### Step 6 (T2): Docs depth

Add, under `apps/docs/content/docs/`: recipes (authenticated journey once P1 ships, test data
isolation, GitHub Actions with `--cache-only` and JUnit, GitLab CI, running against preview
deployments), migration guides (from Cucumber.js + Playwright, from Playwright tests, from
Cypress) that map concepts and say what does not translate, an examples index linking to
`apps/example` and future example repos, and a public support matrix page generated from or
linked to `docs/capability-status.md`. Each recipe must be executed once and record the
revision it was checked on.

**Evidence**: `bun run --cwd apps/docs verify:content` and `docs:build` exit 0; each recipe has
a "Checked on <version>" line backed by a run.

### Step 7 (P0–P7, R1): Product milestones

- **P0**: execute plan 001 Steps 4–6 (UX3, UX4, UX5) as written there. Because of D2, take
  UX5's read-only `pickle mcp` slice first, alongside UX3.
- **P1–P2, P4–P7**: write each as its own `/factory plan` before building. Required bars:
  - P1 auth: a setup Scenario signs in once; dependent Scenarios reuse stored state; expired
    state re-runs setup; credentials never appear in model input, run events, or exports
    (extend S4 canary tests).
  - P2 GitHub: `pickle init --ci github` workflow (from UX5) plus an optional PR comment with
    counts, failures, cache outcome, and a link to the HTML report artifact; no token stored
    in repo files.
  - P4 repair: only cached interaction steps are re-resolved; the Scenario's assertions are
    unchanged and must pass; the repair is shown as Adaptive fallback with a diff and requires
    review before it becomes the cached path. Never heals an application regression.
  - P5 visual comparison: baselines live in the repository, incompatible baselines are
    explained, intentional changes are reviewed in Studio.
  - P6 suite health: pass/flake rate, duration, cache hit rate, inference count with stated
    denominators and missing data shown as missing.
  - P7 exploration: proposes Specifications for review before writing (review-before-write
    already exists for AI proposals); never writes feature files silently.
- **P3 agent surface (P0 under D2)**. Deliverables:
  1. `pickle mcp` (read-and-run, per plan 001 UX5) is shipped and documented, with a
     per-client setup snippet for Claude Code, Cursor, and Codex.
  2. `pickle init --yes` is non-interactive end to end. It infers the URL from `package.json`
     or `--url`, and prints the next command and any missing key by name, never by value.
     Verify the current `--yes` behavior before changing it.
  3. An agent skill file tells an agent how to write a Specification, run it, read the JSON
     result and Needs attention, and when to use `--cache-only`. It is checked by having an
     agent session follow it on `apps/example`.
  4. `/llms.txt` and `/llms-full.txt`, plus a `.md` variant of each docs page. Use the
     installed Fumadocs LLM helpers if present (check the `fumadocs-core` v16 docs), or a
     route that serves the processed MDX.
  5. A docs page "Use Pickle Spec with coding agents".

  **Evidence**:
  - An MCP client lists the tools and starts a run on `apps/example`.
  - `pickle init --yes --url <url>` in an empty temp project exits 0 without prompting.
  - `/llms.txt` lists every docs page, and a page's `.md` URL returns markdown.
  - A recorded agent session following the skill produces a passing Specification.

- **R1**: each release gets notes with Added/Changed/Fixed and an "Upgrading" section; add a
  non-blocking version check to `pickle doctor` (no network call without opt-in; owner decides).
- **H1 hosted tier (own plan, after pilot evidence)**: define what Pickle Cloud would do
  (candidates: hosted runs, shared run history and evidence, team review, scheduled runs),
  its data model and boundaries, how it stays opt-in, and pricing. Until H1 is planned and
  built, the site shows only the labelled waitlist card.

## Test plan

- Site: build, content verification, docs typecheck; a Playwright-free smoke is acceptable via
  `next build` + fetching `/`, `/docs`, `/llms.txt`, `/sitemap.xml` from `next start`. If a
  browser test is wanted for the site, reuse the existing Studio E2E tooling pattern in
  `packages/cli/tests/e2e/` rather than new infrastructure (adding infrastructure needs approval).
- Assets: the capture script is deterministic; review images for secrets and paths.
- Product milestones: each own plan defines tests; keep `bun run test`, `bun run typecheck`,
  `bun run lint`, and `packages/cli` E2E green; extend S4 redaction canaries for P1.

## Done criteria

- [ ] `/` is a landing page with the ten sections in Step 3; `/docs` unchanged in function.
- [ ] Agent surface (P3) shipped: `pickle mcp`, `init --yes`, agent skill, `llms.txt`, `.md` docs.
- [ ] Pickle Cloud appears only as a labelled planned card with a waitlist link; no prices.
- [ ] Every public capability claim maps to `docs/capability-status.md` or is labelled beta /
      unverified / planned; no invented logos, testimonials, or metrics (grep the home content
      module for numbers and names and justify each).
- [ ] Compare, security & data, changelog, sitemap, robots, OG images, and `llms.txt` exist.
- [ ] Product screenshots and the demo come from a reproducible script and contain no secrets.
- [ ] SECURITY, CONTRIBUTING, issue/PR templates, and CHANGELOG exist.
- [ ] Plan 001 UX3–UX5 are DONE; P1 and P2 have their own plans and are DONE.
- [ ] `bun run lint`, `bun run typecheck`, `bun run test`, and `bun run docs:build` exit 0.
- [ ] `.factory/plans/README.md` rows updated.

## STOP conditions

- The owner has not approved the M0 Positioning/hero copy when M1 is about to start.
- The home page needs an agent feature (MCP tool, skill behavior) that has not shipped. Hold
  the section; do not describe it as available.
- The waitlist needs a form, email capture, or any service beyond a GitHub link (new service).
- A claim needed for the page cannot be backed by current evidence, and removing it guts the
  section: report the gap instead of softening wording into an implied claim.
- The Next/Fumadocs version cannot host a marketing route group without a framework change.
- Any milestone requires a new dependency, analytics, tracking, a hosted service, or a change
  to a protected contract.
- Screenshots or recordings would require real customer data or a real secret.

## Maintenance notes

- The home content module is the claim surface: any capability change must update it and
  `docs/capability-status.md` together. Run the L1 claim audit (`ROADMAP.md`) before each release.
- Competitor facts are dated 2026-12-05 and will age quickly; re-check before publishing the
  comparison page and date it on the page.
- The hosted tier is announced as planned only. H1 must define it before the site says
  more. Waitlist interest is a demand signal, not activation (see `docs/launch-and-growth.md`).
- Agent-led positioning (D2) competes directly with e2e. Re-check after the pilot whether
  agent users actually review the Gherkin. If they don't, the "readable" wedge is weaker than
  assumed and D2 should be revisited.
- Reviewers should scrutinize: copy against claims, accessibility of the home page, and that
  docs routes and search survived the route-group move.
