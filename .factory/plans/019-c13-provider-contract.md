# Plan 019: A browser provider contract, with Browserbase as one implementation (C13)

> **Executor instructions**: Deliver the outcome within scope. Adapt routine details to
> current code, preserve the protected contracts, and run the acceptance checks. Escalate
> only the STOP conditions. Do not edit `.factory/plans/README.md` or `ROADMAP.md`; the
> coordinator owns both.
>
> **Drift check**: `git diff --stat 969db12 -- packages/web/src/adapter packages/web/src/authoring packages/web/src/exploration packages/web/src/execution-cache/web-execution-cache.ts packages/cli/src/extensions packages/cli/src/doctor packages/cli/src/run/project-run/targets.ts`
> and `git status --short`.

## Status

- **Priority**: P2 (plan 004, C13)
- **Effort**: M (about 1–2 agent-days)
- **Risk**: LOW–MED. The three built-in browser targets move behind one internal seam with
  no change to their configuration keys, errors, cache fingerprints, or doctor checks.
  Two optional config keys (`web.browser.provider`, `web.browser.providerOptions`) and
  one optional extension key (`browserProviders`) are added.
- **Depends on**: the baseline `969db12`. C8 (model budgets) edits `web-options.ts` and
  `stagehand-factory.ts` in parallel; edits there stay small and additive.
- **Planned at**: commit `969db12`, 2026-12-09 (clean tree)

## Why this matters

e2e ships packages for about nine cloud browser vendors plus a custom provider contract.
Pickle Spec hard-codes three web targets (local Chrome, an attached CDP endpoint, and
Browserbase) as `if` branches spread over launch, doctor, cache identity, and the model
key rule. A team on another vendor (Steel, Browserless, Hyperbrowser, an in-house grid)
has no supported path except `cdpUrl`, which puts a token-bearing URL in config and cannot
create or release a remote session per run. This plan adds one small seam and a
documented way to plug a vendor in from `pickle.extensions.ts`, without a new dependency.

## Owner decisions

From the shared brief: no new dependencies, additive changes only, the same errors and
behavior for existing configuration. Defaults chosen in this plan (recommended first):

- **D1. A custom provider returns a CDP endpoint.** Every remote browser vendor exposes
  a CDP WebSocket URL, and Stagehand 4 only accepts browsers created by its own factories
  (`StagehandBrowser` is branded). So the public contract is
  `connect(context) → { cdpUrl, extensionId?, close?() }`; Pickle attaches with
  `localBrowser.connect`, exactly as the `cdp` target does. The built-in targets keep
  launching through Stagehand (`localBrowser.launch`, `browserbase.launch`) so their
  behavior is unchanged.
- **D2. One internal seam for all targets.** `local`, `cdp`, and `browserbase` become
  built-in providers implementing the same internal binding as adapted custom providers:
  `launch` (Stagehand browser plus release) and `diagnose` (doctor readiness). Launch
  and doctor dispatch through it. The cache fingerprint, doctor probe key, and model
  key rule need no registry, so they derive from `browserProviderId(options)` with
  unchanged values for the built-ins.
- **D3. Config selects a provider by id.** New optional `web.browser.provider` (any id) and
  `web.browser.providerOptions` (a JSON object, custom providers only). Without
  `provider`, today's derivation stands: `cdpUrl` → `cdp`, else `environment` (default
  `local`). `provider` and `environment` cannot be combined; `cdpUrl` belongs to the
  `cdp` provider; `provider: "cdp"` requires `cdpUrl`. An id that is neither built in nor
  registered fails when the adapter is created (exit 2 from `pickle run`) and as a
  blocked doctor check, with the message naming the available providers.
- **D4. Registration in `pickle.extensions.ts`, keyed by id** (the `adapters` style):
  `browserProviders: { "my-cloud": defineBrowserProvider({ ... }) }`. Keys must be
  lowercase ids and must not reuse a built-in id. `defineBrowserProvider` is an identity
  function for typing, exported from `@pickle-spec/web` and re-exported from
  `@pickle-spec/cli`. A `webAutomationFactory` extension still replaces the whole
  browser stack; providers apply only to the built-in Stagehand factory.
- **D5. Credentials are named, never configured.** A provider declares
  `credentials: ["MY_CLOUD_API_KEY"]`. Pickle resolves each name from the environment
  variable first, then from the Studio credential store when the name is declared under
  `secrets`, and passes the values in `context.credentials`. A missing value fails
  with a message naming the variable, never a value. `providerOptions` is for
  non-secret settings (region, browser version).
- **D6. Redaction.** Pickle never records the returned `cdpUrl`. A failed attach reports
  only the endpoint origin (same rule as `cdpUrl` today). Errors thrown by a provider
  have every URL reduced to its origin and every credential value replaced before they
  reach run events, results, exports, or MCP output.
- **D7. Doctor.** Built-in checks keep their ids, titles, and messages. A custom
  provider gets a `web.browser-provider` check titled "Browser provider" whose message
  names the provider id; it verifies credentials are present and runs the optional
  `check(context)` readiness hook. Doctor loads `pickle.extensions.ts` for this; a load
  failure is reported as a project files error.
- **D8. Mobile devices are deferred, not blocked.** Verified in source: Pickle selects
  Android Emulator or iOS Simulator only by platform and serial/UDID and hands device
  control to the `agent-device` SDK in a Node worker
  (`packages/mobile/src/agent-device/agent-device-client.ts`). `agent-device` 0.20
  already has its own remote and cloud lease backends (`remote-config`, `limrun`). The
  right device seam is mapping a Pickle `mobile.provider` to an `agent-device` remote
  profile, which needs worker protocol changes and a real remote to verify. A
  Pickle-owned interface now would have one implementation and no second user.
  Documented in the support matrix; mobile code is unchanged.
- **D9. No session info in evidence yet.** The contract carries no provider session id
  or live view URL. Browserbase's live view keeps its existing path; a custom provider
  gets the CDP screencast in Studio like `cdpUrl` does. Add session info when a provider
  needs it in results.

## Current state (verified at `969db12`)

- Config: `browserOptionsSchema` in `packages/web/src/adapter/configuration/web-options.ts`
  (`environment: local|browserbase`, `cdpUrl`, `cdpExtensionId`, Browserbase keys);
  `resolveBrowserConnection` maps options to `local | browserbase | cdp`.
- Launch: `launchStagehandBrowser` in `automation/stagehand-factory.ts` (three branches,
  CDP error reduced to its origin); also used by `authoring/web-authoring-model.ts`.
  `stagehandFactory` is the default `WebAutomationFactory` in `web-adapter.ts` and
  `exploration/web-exploration-session.ts`.
- Doctor: `diagnoseWebEnvironment` and `webEnvironmentProbeKey` in
  `configuration/web-environment.ts`; called by `packages/cli/src/doctor/project-environment.ts`.
- Cache identity: `webTargetConfigurationFingerprint` in
  `execution-cache/web-execution-cache.ts` (cdp: hashed origin; others: kind + headless).
- Model key rule: Browserbase skips the key in `session/web-browser-options.ts`,
  `packages/cli/src/configuration/secrets.ts`, and `packages/cli/src/authoring/built-in-author.ts`.
- Extensions: `packages/cli/src/extensions/extensions.ts` (`adapters`,
  `webAutomationFactory`, `authorSpecification`; zod runtime check) and the static
  TypeScript check in `extension-validation.ts` (exact `Extensions` type).
- Callers that build web browsers: `run/project-run/targets.ts`, `mcp/mcp-live-sessions.ts`,
  `explore/exploration-run.ts`, `authoring/studio-authoring.ts`.

## Scope

In: the provider contract and registry in `packages/web`, built-ins moved behind it,
config keys, `browserProviders` extension key, CLI wiring (run, MCP live sessions,
explore, Studio authoring, doctor), tests, docs (`extending/browser-providers.mdx`,
`web/configuration.mdx`, support matrix).
Out: vendor packages, physical phones, a device provider seam (D8), provider session
info in results (D9), Studio settings UI for providers.

## Steps

1. **Contract** (`packages/web/src/adapter/providers/browser-provider.ts`): public types
   `BrowserProvider`, `BrowserProviderContext`, `BrowserProviderCheckContext`,
   `BrowserProviderSession`, `BrowserProviderOptions` (a JSON object; no generic options
   type, so Pickle never handles an opaque value), `BrowserProviderRegistry`,
   `defineBrowserProvider`.
2. **Built-ins and resolution** (`providers/browser-providers.ts`): `local`, `cdp`,
   `browserbase` bindings (launch code moved from `stagehand-factory.ts`, diagnostics
   from `web-environment.ts`), the custom provider adapter (credentials, attach,
   release, redaction), `resolveBrowserProvider(options, registry)` with the
   unknown-id error, `launchStagehandBrowser(options, registry, signal)` returning the
   browser and a release function.
3. **Config**: `provider`, `providerOptions`, the combination rules, and
   `browserProviderId(options)` replacing `resolveBrowserConnection`.
4. **Consumers**: `stagehand-factory.ts` (`createStagehandFactory(registry)`, release on
   close), `web-adapter.ts` (`behavior.browserProviders`, resolved eagerly),
   `web-environment.ts` (dispatch), `web-execution-cache.ts` (identity),
   `web-browser-options.ts` (model key rule), exploration session, authoring model.
5. **CLI**: `Extensions.browserProviders` (zod + static type check), a registry builder
   with env-then-keychain credentials, wiring in run targets, MCP, explore, Studio
   authoring; doctor loads providers and adds the custom check; `secrets.ts` and
   `built-in-author.ts` use `browserProviderId`; `defineBrowserProvider` re-exported.
6. **Docs**: `extending/browser-providers.mdx` (+ meta.json), `web/configuration.mdx`
   keys, support matrix row and mobile deferral.

## Test plan

- Existing web unit and integration tests pass unchanged (no behavior change for
  `local`, `cdp`, `browserbase`: launch calls, errors, fingerprints, probe keys, doctor).
- Web unit (`tests/unit/adapter/providers/browser-providers.test.ts`): id derivation;
  built-in ids; unknown id error lists built-ins and registered ids; registration rejects
  built-in ids and malformed keys; `parseOptions` errors name `web.browser.providerOptions`;
  missing credential names the variable; connect attaches with `localBrowser.connect` and
  release closes browser then session; connect after abort releases; redaction canary in
  the attach failure, a provider error, and a credential value; a custom provider's
  fingerprint and probe key; config rules in `options.test.ts`-style tests.
- Web integration (`tests/integration/providers/custom-provider-browser.test.ts`, skipped
  without bundled Chromium): a provider that spawns Chromium with remote debugging
  returns its CDP URL; the Stagehand factory opens a Replay context, navigates to a
  local server, reads the title, and closing releases the provider session.
- CLI unit: extension schema accepts `browserProviders`; registry credentials resolve env
  then keychain; doctor plan and output for a custom provider, unknown provider, and
  failed readiness.
- CLI integration (`tests/integration/run/run-browser-provider.test.ts`): `pickle run`
  with an unknown provider exits 2 naming available providers; `pickle doctor --verbose`
  lists a provider registered in `pickle.extensions.ts` and runs its check; with
  Chromium present, `pickle run` executes a navigation Scenario through a provider from
  `pickle.extensions.ts` and no run file contains the token canary (else NOT RUN).

## Done criteria

- [ ] `bun run lint`, `bun run typecheck`, `bun run test`,
      `bun run --cwd packages/cli test:integration` exit 0.
- [ ] `bun run --cwd packages/web test:integration` passes (browser tests skip cleanly without Chromium).
- [ ] `bun run --cwd apps/docs verify:content` exits 0.
- [ ] Existing web tests unchanged and green.

## STOP conditions

- A built-in target cannot move behind the seam without changing its launch call,
  error text, cache fingerprint, or doctor output.
- Attaching a custom provider needs a Stagehand API that is not public, or a new dependency.
- A provider-returned URL or credential would have to be persisted to work.

## Maintenance notes

- The cache fingerprint of a custom provider is its id plus headless, like Browserbase.
  `providerOptions` changes do not invalidate entries.
- Revisit D8 when a pilot needs remote devices: start from `agent-device`'s remote
  config profiles rather than a Pickle-owned device interface.
