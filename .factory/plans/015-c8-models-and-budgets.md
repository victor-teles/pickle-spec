# Plan 015: OpenAI-compatible models, model budgets, and real key checks (C8)

> **Executor instructions**: Deliver the outcome within scope. Adapt routine details to
> current code, preserve the protected contracts, and run the acceptance checks. Escalate
> only the STOP conditions. Do not edit `.factory/plans/README.md` or `ROADMAP.md`; the
> coordinator owns both.
>
> **Drift check**: `git diff --stat cabbcd9 -- packages/web/src packages/runner/src/execution packages/runner/src/results packages/cli/src/doctor packages/cli/src/configuration packages/studio/src/features/settings apps/docs/content/docs`
> and `git status --short`.

## Status

- **State**: Done on branch `t3/model-budgets-key-checks`. OpenAI-compatible endpoints
  shipped without a new dependency (Stagehand 4 `ClientLLM` plus `fetch`). Budgets are
  web-only; mobile and `pickle explore` are not budgeted. Chrome E2E not run here.
- **Priority**: P1 (plan 004 C8)
- **Effort**: M (about 3 agent-days)
- **Risk**: MED. One additive config block (`web.browser.model`), one additive config
  block (`web.budget`), three new Scenario tags, one widened persisted value
  (`ScenarioAttempt.failureKind` gains `budget-exceeded`), one new `doctor` flag, and a
  real network call from Studio "Test key". No existing flag, exit code, config key, or
  stored value changes meaning.
- **Depends on**: nothing beyond the baseline `cabbcd9` (`ce232bc` + C5/C14).
- **Planned at**: commit `cabbcd9`, 2026-12-08 (clean tree)

## Owner decisions

Applied from the shared brief: no new dependencies, additive changes only, no exit code
changes. Defaults chosen in this plan (recommended first):

- **D1. OpenAI-compatible endpoints through Stagehand's client model hook.** Stagehand
  4.0.1 accepts `model` as either `{ modelName, apiKey, headers }` (five providers:
  openai, anthropic, google, groq, cerebras; **no `baseURL`**) or a `ClientLLM`
  `{ generate(params) }` that the SDK calls over its `llm.generate` RPC. Pickle Spec
  implements `generate` with `fetch` against `<baseURL>/chat/completions`, so Ollama,
  OpenRouter, LiteLLM, and gateways work with **no new package**. Config:
  `web.browser.model: { name, baseURL, apiKeyEnv? }`, mutually exclusive with
  `web.browser.modelName`. The key is read from the variable `apiKeyEnv` names, or from
  the Studio credential stored under that name; it is never a config value. No
  `apiKeyEnv` means no key (local Ollama).
- **D2. Budget meaning.** Per Scenario attempt (each retry gets a fresh budget):
  `maxModelCalls` caps Pickle Spec's existing inference count (each observe, act on an
  observed action, verify, and assertion compile); `maxAgentSteps` caps browser actions
  the agent chose (acts on observed actions); `maxTokens` caps input plus output tokens
  that the model reports (Stagehand result usage, or the endpoint's `usage` for D1).
  Call and step limits are checked **before** the call, so they are never exceeded;
  the token limit is checked after each call and before the next one.
- **D3. Where budgets come from.** Per profile: `web.budget` in the profile's web
  options. Per Scenario: tags `@pickle:max-model-calls:<n>`, `@pickle:max-agent-steps:<n>`,
  `@pickle:max-tokens:<n>` (Feature tags apply to every Scenario). A tag overrides the
  profile value for that limit only. Malformed tags are Specification errors reported by
  `pickle check`/`run`.
- **D4. Outcome.** Exceeding a budget ends the attempt with state `failed`,
  `failureKind: 'budget-exceeded'`, and a message naming the limit
  (`Model budget exceeded: 3 of 3 model calls used (web.budget.maxModelCalls)`). Never
  `passed`. Retries follow the existing `failed` policy. Replay steps make no model call
  and so consume nothing.
- **D5. Real key check.** `pickle doctor --check-model` and Studio "Test key" send one
  minimal generation request per distinct model (prompt "Reply with OK.", ≈15 input
  tokens; Anthropic `max_tokens: 8`, others unbounded but a one-word reply). Both
  disclose this before or with the result; the CLI prints the disclosure line before
  any request. Results: accepted, rejected key (HTTP 401/403), unknown model (404), or
  other error with HTTP status. Key values never appear in output; a provider message
  is bounded and has the key redacted. Without the flag, doctor (and MCP
  `check_readiness`) make no model request, as today.
- **D6. Mobile: web only.** Mobile counts Agent Device `find`/`wait` routes and has no
  model configuration, so budgets there would need a new config surface and worker
  protocol changes. The runner side (error type, `failureKind`) is adapter-agnostic so
  mobile can adopt it later. `pickle explore` keeps its own turn limits.

## Current state (verified at `cabbcd9`)

- Stagehand model config: `stagehandModelConfig` and `stagehandCreateOptions` in
  `packages/web/src/adapter/automation/stagehand-factory.ts` (model omitted in replay).
  Model validation: `web.browser.modelName` in
  `packages/web/src/adapter/configuration/web-options.ts`. Key resolution:
  `resolveBrowserOptions`/`modelApiKeyEnvNames` in
  `packages/web/src/adapter/session/web-browser-options.ts`.
- Stagehand 4.0.1 types: `ClientLLMSchema`, `LLMGenerateParams`/`LLMGenerateResult`
  (text, image, tool_use, tool_result blocks; tools; `json_schema` response format;
  `usage`), and per-call `metadata.usage` on act/observe/extract results.
- Model calls: `StagehandAutomation` (`observe`, `act`, `extract` for verify, explore
  turn, and assertion compile). Sessions: `web-live-session.ts` and
  `execution-cache/web-cache-session.ts` catch step errors and turn them into
  `infrastructure-error` step results; `captureWebAction` wraps errors in
  `CapturedWebActionError` (cause kept). `compileAssertionDrafts` swallows errors.
- Session open: `openWebSession` in `adapter/session/web-session.ts`; one automation
  context per logical session.
- Runner: `recordExecutionError` (`execution/scenario/scenario-diagnostics.ts`) maps
  thrown step errors to `infrastructure-error`; `finishAttempt`
  (`scenario/run-scenario-attempt.ts`) builds the attempt. `failureKind` is
  `'cache-miss'` only, in `test-result-types.ts`, `results/schema/test-result-schema.ts`,
  and the cache terminal outcome (`execution-cache/execution-cache.ts`). Readers:
  `exports/markdown-summary.ts`, `exports/outputs.ts`, public projection, MCP.
- Doctor: `packages/cli/src/doctor/` (presence-only `diagnoseModelCredentials`);
  `collectDoctorReport` is also used by MCP `check_readiness`.
- Studio "Test key": `credential-settings.tsx` → `POST /api/credentials/test` →
  `testStudioCredentials` (`packages/cli/src/studio/studio-project.ts`) → presence check.
- Config sees resolved stored keys through `resolveConfigSecrets`
  (`packages/cli/src/configuration/secrets.ts`).

## Scope

In: D1–D6, tests, CLI reference, `web/configuration.mdx`, a new `guides/models.mdx`.
Out: AI Gateway/OpenRouter-specific features beyond the OpenAI-compatible API,
subscription logins, ACP agents, a separate judge model, budgets for mobile and explore,
Studio budget editing.

## Steps

1. **Spec: budget tags** (`packages/spec/src/budgets/model-budget-tags.ts`):
   `ModelBudget`, `modelBudgetOf(tags)`, `modelBudgetTagErrors(specifications)`;
   called from CLI `projectSessionErrors`.
2. **Runner: budget contract** (`execution/model-budget.ts`): `ModelBudgetExceededError`,
   `findModelBudgetExceeded(error)` (follows `cause`), `resolveModelBudget(profile, tags)`,
   `createModelBudgetMeter(budget, readTokens)`. `recordExecutionError` maps it to
   `failed` + `failureKind`; widen `failureKind` in types, schemas, cache terminal
   outcome, markdown summary label.
3. **Web: budgets.** `web.budget` schema; `WebAutomation.modelUsage?()`; Stagehand
   automation sums `metadata.usage`; `budgetedAutomation` wrapper applied in
   `openWebSession`; sessions and `compileAssertionDrafts` rethrow budget errors.
4. **Web: OpenAI-compatible client** (`adapter/models/openai-compatible.ts`):
   `generate` over `fetch`; `web.browser.model` schema; factory picks it; key
   resolution through `apiKeyEnv`; `evaluationModel` reports `openai-compatible/<name>`.
5. **Web: model check** (`adapter/models/model-check.ts`): one minimal request per
   provider family, classified result, redaction.
6. **CLI.** `doctor --check-model`; credentials and stored-key resolution for
   `apiKeyEnv`; Studio `testStudioCredentials` runs the real check; Studio copy states
   the cost.
7. **Docs.** CLI reference, `web/configuration.mdx`, `guides/models.mdx` + `meta.json`.

## Test plan

- Spec unit: tag parsing (valid, duplicate, non-integer, zero).
- Runner unit: meter limits; budget error → `failed` + `budget-exceeded`; schema
  round-trip of the new value.
- Web unit (fake automation through `runScenario`): call budget fails with
  `budget-exceeded` and the act never runs; agent-step budget; token budget from
  `modelUsage`; a Scenario tag overrides the profile; a cached Replay attempt with a
  budget of 1 passes with zero inference.
- Web unit: OpenAI-compatible `generate` against a `Bun.serve` stub (request mapping,
  tool calls, JSON schema, usage, auth header, error status); factory builds a client
  model for `web.browser.model`; config validation (exclusive with `modelName`).
- Web unit: model check per provider against a stub (`fetch` injected / `baseURL`).
- CLI integration: `pickle doctor --check-model` against a stub endpoint (accepted,
  rejected key exit 2, disclosure printed before; no request without the flag).
- Studio component test: Test key shows the accepted/rejected result and cost note.

## Done criteria

- [ ] `bun run lint`, `bun run typecheck`, `bun run test`,
      `bun run --cwd packages/cli test:integration` exit 0.
- [ ] `bun run --cwd apps/docs verify:content` exits 0.
- [ ] No test contacts a real provider.

## STOP conditions

- An OpenAI-compatible endpoint would need a new SDK or provider package (report
  BLOCKED with the package).
- A key value would reach config, events, results, output, or the model input.
