# Plan 013: Agent-native loop: live MCP sessions, agent setup, offline guide, failure traces (C4)

> **Executor instructions**: Deliver the outcome within scope. Adapt routine details to
> current code, preserve the protected contracts of plan 004, and run the acceptance
> checks. Escalate only the STOP conditions. Do not edit `.factory/plans/README.md` or
> `ROADMAP.md`; the coordinator owns both.
>
> **Drift check**: `git diff --stat ce232bc -- packages/cli/src/mcp packages/cli/src/configuration/project-init.ts packages/cli/src/command-program.ts packages/runner/src/results packages/web/src/adapter/automation skills apps/docs/content/docs`
> and `git status --short`.

## Status

- **Priority**: P0 (plan 004 C4)
- **Effort**: M (about 3–4 agent-days)
- **Risk**: MED. New MCP tools that drive a real browser, one optional
  `WebAutomation` method, one new `init` flag, one new top-level command, and new
  derived files in run storage. No existing flag, exit code, config key, persisted
  record, or wire format changes meaning.
- **Depends on**: 011 (web session opener, extension `webAutomationFactory`), 008
  (`replayStop`, `cacheWrite` on attempts), 006 (secret handles, run redaction).
  All in the baseline.
- **Planned at**: commit `ce232bc`, 2026-12-08 (clean tree)

## Owner decisions (recommended defaults; built as described)

- **D1. Skill ownership.** The CLI must ship the skill to install it and to print
  `pickle guide`, but `@pickle-spec/cli` publishes only files inside `packages/cli`,
  and `bun pm pack` drops symlinked files (verified in a scratch package). The real
  file moves to `packages/cli/skills/pickle-spec/SKILL.md` (added to `files`), and
  the root `skills/pickle-spec/SKILL.md` becomes a symlink to it, so links and skill
  installers that read the repository root keep working. _Alternative:_ keep the root
  file and copy it into the package in a `prepack` script; the release check packs
  with `--ignore-scripts`, so that copy would not be validated.
- **D2. Guide source.** `pickle guide <topic>` prints sections of that same
  `SKILL.md` (by its numbered `##` headings). No second copy of the prose.
- **D3. Live session target.** Live sessions open any configured web profile, like
  `start_run` (which has no host check), not only loopback like
  `start_exploration`: every action is the agent's explicit instruction, as with a
  `When` step, not an autonomous model loop. Mobile profiles are refused with a
  clear "not supported" error.
- **D4. Secrets in live sessions.** Live sessions do not fill secrets. An `act` or
  `locate` instruction that contains `<secret:NAME>` or the value of any known
  credential (model keys, provider credentials, declared `secrets` values) is refused
  before anything reaches the model. Sign-in reuse (`session` from a setup Scenario)
  is a follow-up. Every text output passes the existing MCP redaction guard.
- **D5. Failure trace location.** Runs are stored outside the project at
  `<PICKLE_HOME>/projects/<project>/runs/<id>/` (not `.pickle/runs`). Traces go to
  `<run dir>/results/<result key>/trace.md`, written by the run store when a run is
  finalized, so CLI, Studio, and MCP runs all get them. They are derived from the
  persisted (already redacted) manifest through the public projection. Archives do
  not carry them; `get_failure_trace` renders the same Markdown from any run.
- **D6. Agent config files.** `init --agent` never overwrites or merges: an existing
  file is skipped and reported, with the entry to add by hand. Codex needs an
  absolute `cwd`, so `.codex/config.toml` contains this machine's path; `init` says so.

## Why this matters

A coding agent should be able to drive the app, write a Specification, run it, and read
the failure without a human. Today `pickle mcp` only reads and runs persisted runs,
the skill must be copied by hand, there is no offline guidance command, and a failure
has to be pieced together from JSON. e2e ships all four.

## Current state (verified at `ce232bc`)

- MCP: `packages/cli/src/mcp/`. Tools are defined with `defineTool` (zod input,
  structured output) in `mcp-tools.ts`; `mcp-exploration-tools.ts` shows a separate
  tool group registered in `createPickleToolRegistry`. Every result passes
  `redactor.json` (`mcp-redaction.ts`), and errors pass `redactor.text`.
  `runMcpCommand` calls `project.close()` after stdin closes or on SIGINT/SIGTERM.
- Web: `openWebExplorationSession` (`packages/web/src/exploration/web-exploration-session.ts`)
  opens one Adaptive context with the profile's browser options, fidelity, and the
  extension `webAutomationFactory`. `WebAutomation` has `navigate`, `observe` (one
  model call), `act`, `screenshot`, `summarizeTarget?`; no accessibility snapshot.
  Stagehand 4.0.1 `Page.snapshot()` returns `{ formattedTree, xpathMap, urlMap }`
  without a model call.
- Profiles: `selectedWebProfile` in `packages/cli/src/explore/exploration-target.ts`
  resolves a web profile with explore-specific messages.
- Init: `initializeProject` (`configuration/project-init.ts`) writes files with
  `writeNewFile` (skips and reports existing files). With `--ci` on an initialized
  project only the workflow is written.
- Skill: `skills/pickle-spec/SKILL.md`, sections `## 1.`–`## 8.` plus `## Do not`.
  `coding-agents.mdx` documents manual install paths (`.claude/skills/`,
  `.cursor/skills/`, `.agents/skills/`) and per-client MCP config.
- Results: attempts carry `replayStop { reason, stepIndex, handoff }`, `cacheWrite`,
  `cacheOutcome`, `remainingOutcomeSteps`, diagnostics with `origin: 'application'`
  (application log lines), and step artifacts (screenshots). Events are redacted
  (`createSecretEventRedactor`) before they are persisted; the manifest is
  materialized from those events (`persisted-test-run.ts:materializePersistedRun`).

## Scope

In:

1. MCP live session tools: `open_session`, `observe`, `act`, `locate`, `screenshot`,
   `close_session`, with idle and total time limits, at most 3 open sessions, and
   cleanup on server exit. Web only. No code execution tool of any kind.
2. `pickle init --agent <claude|cursor|codex>` (works with `--yes`).
3. `pickle guide [topic]`.
4. `trace.md` per failed or infrastructure-error result, and MCP `get_failure_trace`;
   a `Failure traces` line in the terminal summary when a run fails.
5. Docs: `guides/coding-agents.mdx`, `reference/cli.mdx`, skill updates.

Out: mobile live sessions, sign-in reuse in live sessions, recording, `run_code`.

## Design

### Live sessions (`packages/cli/src/mcp/mcp-live-sessions.ts`, `mcp-live-session-tools.ts`)

- `open_session { profile?, path?, idleTimeoutMs = 300 000 (10 s–30 min), maxDurationMs = 1 800 000 (10 s–2 h) }`
  → resolves the web profile (shared resolver, D3), loads extensions, opens the
  context with `openWebExplorationSession`, navigates to `baseUrl` + `path` (same
  origin only), returns `{ sessionId, profile, url, title?, expiresAt, idleTimeoutMs }`.
- `observe { sessionId, maxChars = 20 000 }` → `{ url, title, snapshot, truncated }`
  from the new optional `WebAutomation.accessibilitySnapshot?()` (Stagehand
  `page.snapshot().formattedTree`). No model call. Truncation uses the redactor's
  `truncatedText` so a cut secret is not left behind.
- `act { sessionId, instruction }` → `observe(instruction)` (one model call) then
  `act` on the first candidate → `{ success, action, message?, url, modelCalls: 1 }`.
- `locate { sessionId, description }` → `observe(description)` (one model call) →
  `{ candidates: [{ description, selector?, method? }], modelCalls: 1 }`; nothing is acted on.
- `screenshot { sessionId, fullPage = false }` → PNG image content.
- `close_session { sessionId }` → `{ closed: true }`.
- Operations on one session run one at a time. The idle timer restarts after each
  operation; the total timer aborts an in-flight operation and closes the session.
  A closed session id answers with why it closed (closed, idle timeout, time limit,
  server exit). `project.close()` closes every session.

### `pickle init --agent`

`packages/cli/src/agents/agent-setup.ts`: per client, the skill path and MCP config.

| Client | Skill                                 | MCP config                                          |
| ------ | ------------------------------------- | --------------------------------------------------- |
| claude | `.claude/skills/pickle-spec/SKILL.md` | `.mcp.json` (`npx pickle mcp`)                      |
| cursor | `.cursor/skills/pickle-spec/SKILL.md` | `.cursor/mcp.json` (the documented `sh -c` wrapper) |
| codex  | `.agents/skills/pickle-spec/SKILL.md` | `.codex/config.toml` (absolute `cwd`)               |

On an initialized project only the agent files are written (like `--ci`).

### `pickle guide [topic]`

`packages/cli/src/agents/guide.ts`. Topics map to skill sections: `setup` (1),
`writing` (2), `running` (3, 4, 6), `debugging` (5), `mcp` (7), `ci` (8). No topic
lists topics; an unknown topic is a usage error (exit 2) that lists them.

### Failure traces (`packages/runner/src/results/failure-trace.ts`)

`failureTraces(manifest)` → `{ key, relativePath, result, markdown }` for each
`failed` or `infrastructure-error` result, rendered from `publicTestResult`:
header (Specification, Scenario, profile, state, attempt count, run id), execution
(mode, Cache outcome, inference count, replay stop reason, step, hand-off, cache
write, failure kind), the error, each step with its state and message, remaining
outcome steps, screenshot paths, and the last 20 application log lines. The store
writes them before the final manifest. MCP `get_failure_trace { runId, scenarioId?, profile? }`
returns the same Markdown plus the file path when it exists.

## Steps

1. Runner: `failure-trace.ts`, written in `materializePersistedRun` when finishing;
   export; unit tests.
2. Web: `accessibilitySnapshot?` on `WebAutomation`, Stagehand implementation, export.
3. CLI: shared web profile resolver; live session manager and tools; register them;
   `get_failure_trace`; close sessions on exit; terminal `Failure traces` line.
4. CLI: move the skill into the package (D1), `agents/` (skill reader, setup, guide),
   `init --agent`, `pickle guide`.
5. Tests: MCP stdio live session test against the shop fixture; failure trace test
   with the secret canary (CLI and MCP); `init --agent` unit tests; guide tests.
6. Docs and skill.

## Test plan (no real model, no network beyond loopback)

- `tests/integration/mcp/mcp-live-session.test.ts`: scripted stdio client against the
  shop fixture: open, observe, act twice, observe shows the cart, locate, screenshot,
  close; a closed id is refused; idle timeout closes a session; a mobile profile is
  refused; an instruction with a canary secret or a `<secret:...>` handle is refused
  and never reaches the fake model; the canary on the page is `<redacted>` in observe.
- `tests/integration/sessions/failure-trace.test.ts`: a failed setup Scenario whose
  failure message echoes the typed secret: `trace.md` exists for the failed result,
  shows `<secret:ADMIN_PASSWORD>`, and contains no canary; `get_failure_trace` over
  MCP returns it; passed and skipped results have no trace.
- Unit: trace rendering (reason, hand-off, cache write, screenshot, log tail, keys);
  `init --agent` writes and skips; guide sections and topic errors.

## Done criteria

- [ ] Evidence above passes; `bun run lint`, `bun run typecheck`, `bun run test`,
      `bun run --cwd packages/cli test:integration` exit 0.
- [ ] `bun run --cwd apps/docs verify:content` exits 0.
- [ ] `bun pm pack` of the CLI contains `skills/pickle-spec/SKILL.md`.

## STOP conditions

- Any path where a secret value reaches the model, run events, exports, MCP output,
  or a committed file.
- A live session tool that executes caller-supplied code.
- A needed change to an existing flag, exit code, config key, or stored format.
- A new dependency.

## Build notes (2026-12-08)

Built as designed; all evidence passes (`mcp-live-session.test.ts`,
`sessions/failure-trace.test.ts`, `unit/agents/*`, runner `failure-traces.test.ts`).
Deviations and follow-ups:

- `idleTimeoutMs` and `maxDurationMs` accept from 1 s (not 10 s) so the idle
  timeout is testable without a slow test.
- The terminal report prints `Failure traces  <run dir>/results` after
  `Rerun failures` when the exit code is 1.
- `writeNewFile` moved to `configuration/new-file.ts` (now creates parent
  folders) and is shared by `init` and `init --agent`.
- Merge note: the root `skills/pickle-spec/SKILL.md` is now a symlink. A branch
  that edited the root file must apply its edit to
  `packages/cli/skills/pickle-spec/SKILL.md` instead.
- Follow-ups: sign-in reuse in live sessions (`open_session { session }` from a
  setup Scenario), mobile live sessions, a `recording` option.

