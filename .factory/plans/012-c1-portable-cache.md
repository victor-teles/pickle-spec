# Plan 012: Portable, shareable Execution cache (C1)

> **Executor instructions**: Deliver the outcome within scope. Adapt routine details to
> current code, preserve the protected contracts, and run the acceptance checks. Fix
> task-caused failures and recheck. Escalate only the STOP conditions. Do not edit
> `.factory/plans/README.md` or `ROADMAP.md`; the coordinator owns both.
>
> **Drift check**: `git diff --stat ce232bc -- packages/runner/src/execution-cache packages/runner/src/storage packages/cli/src/execution-cache packages/cli/src/configuration packages/cli/src/run packages/cli/src/studio packages/studio/src/features/settings packages/studio/src/features/execution-cache apps/docs/content/docs`
> and `git status --short`.

## Status

- **Priority**: P0 (plan 004 C1)
- **Effort**: L
- **Risk**: MED–HIGH. Changes the Execution cache key, adds a committable store, and
  changes the CI default for projects that opt in to sharing.
- **Depends on**: 004 baseline at `ce232bc` (C2, C3, C6, C7, C9, P6 built).
- **Planned at**: commit `ce232bc`, 2026-12-08 (clean tree)

## Owner decisions (given)

- **Project identity**: an explicit `projectId` in `pickle.config.jsonc`. `pickle init`
  writes a generated one. Without `projectId` the key stays per checkout (today's
  `localProjectKey`), so different applications can never share entries; `pickle doctor`
  suggests adding one.
- **Application revision** becomes an opt-in invalidation policy. `init` stops writing
  `applicationRevision: "git:HEAD"`. Configs (and `--application-revision`) that set it
  keep the same meaning: entries replay only at that revision.
- **Schema bump**: the Execution cache envelope moves to `schemaVersion: 2`. Every existing
  entry is invalidated once (reported as `invalid-entry` / `evicted` on first use).
- **Secrets**: committed entry files contain no secret value or typed secret text.

## Decisions made in this plan

- **D1. Unversioned key value.** The key keeps `applicationRevision: string` so the
  persisted run-event key, plan documents (`.pickle/plans`), the SQLite columns, and
  Studio stay unchanged. Without a configured revision the key uses the fixed value
  `any` ("replays on any application revision"). The runner owns this default
  (`resolveExecutionCacheKey`); the run manifest's `applicationRevision` is unchanged
  (still absent when not configured). `application-revision-missing` stays in the
  persisted enum but is no longer produced.
- **D2. Project key.** `executionCacheProjectKey({ projectRoot, projectId })`:
  `sha256("pickle-project-id:" + projectId)` with a `projectId`, else
  `localProjectKey(projectRoot)`. Used by every cache opener, authored replay, and plan
  validation. `projectId` must match `^[A-Za-z0-9][A-Za-z0-9._-]{2,127}$`.
- **D3. Store shape.** The local SQLite cache stays the working copy and the lease
  coordinator (Studio plan edits need its revisions). With a `projectId`, a **shared
  directory** (default `<root>/.pickle/cache`, override `PICKLE_CACHE_DIR`) mirrors it:
  one pretty-printed JSON file per Scenario × profile slot
  (`<sha256(projectKey, scenarioId, profileId)>.json`), holding the envelope and
  write metadata (source run, model name, inference count, created at). No hit counts or
  last-used times, so reads never churn Git. The shared directory is the source of truth:
  reading a key imports a different shared entry into SQLite first; a stored write or a
  published lease exports to the shared file; deleting an invalid entry removes the
  slot only if it holds that key. A slot holding another key (older Scenario revision)
  reads as a miss and is replaced on the next write.
- **D4. Modes.** `pickle run --cache-mode <read-write|read-only|strict>` (new, additive).
  Default: `read-only` when the `CI` environment variable is set **and** the project has a
  shared directory; otherwise `read-write` (projects without `projectId` behave exactly
  as today). `strict` = `--cache-only` + `read-only`. `--cache-only` keeps its meaning
  (cache-only policy, default write mode) and cannot be combined with `--cache-mode`;
  `--refresh-cache` cannot be combined with `strict`. A read-only run gets a store view
  with `readOnly: true` and no coordination; the runner never writes, publishes, or
  deletes through it.
- **D5. "Would update".** New closed-set Cache write outcome `would-update`: a read-only
  run produced a cacheable entry it did not write. Invalid entries in read-only runs are
  not deleted (`not-written`). Repairs stay `unconfirmed` (never written in any mode).
- **D6. Inspection.** `pickle cache ls` (one line per entry) and `pickle cache stats`
  (project identity, shared directory, local index, default mode, counts and bytes per
  profile). `inspect` and `clear` act on the mirrored store (`clear` removes this project's
  shared files and local rows). Studio Settings shows the identity and shared directory
  above the existing table. "Last used" and "Hits" stay; they describe this checkout's
  working copy.
- **D7. CI recipes.** `init --ci github|gitlab` stop restoring/saving `~/.pickle` SQLite
  and read the committed `.pickle/cache` directly. Default CI runs are read-only with
  `--cache-only` (strict); the manual "adaptive" path runs `--cache-mode read-write` and
  uploads `.pickle/cache` as an artifact to commit. `PICKLE_ADAPTIVE` stays only as the
  switch for that manual path.

## Current state (verified at `ce232bc`)

- Key: `ExecutionCacheKey` in `packages/runner/src/execution-cache/execution-cache.ts`;
  `resolveExecutionCacheKey` returns `undefined` without an application revision, which
  makes the Scenario `uncacheable` (`application-revision-missing`).
- `projectKey`: `localProjectKey` (`storage/local-project-storage.ts`), used by
  `openLocalExecutionCache`, `cli/src/run/project-run/execution.ts` (authored replay), and
  `cli/src/studio/execution-plan-validation/context.ts`.
- Store: SQLite (`local/local-execution-cache-*.ts`) at `$PICKLE_CACHE_ROOT` or
  `~/.pickle/execution-cache.sqlite`, with leases and LRU eviction. Opened in
  `cli/src/execution-cache/cache.ts`, `cli/src/studio/studio-cache.ts`,
  `cli/src/studio/studio-execution-plans.ts` (uses `coordination` for plan edits), and
  `cli/src/run/project-run/execution.ts`.
- `pickle cache <inspect|clear>` (`command-inputs.ts` `cacheOperations`,
  `command-program.ts` `addCacheCommand`). `pickle run --cache-only` / `--refresh-cache`.
- `init` writes `"applicationRevision": "git:HEAD"` (`configuration/project-init.ts`);
  `ci-workflow.ts` caches `~/.pickle/execution-cache.sqlite*` and gates Adaptive on
  `PICKLE_ADAPTIVE`.
- Web key fingerprint includes `baseUrl`, headless/CDP identity, fidelity, timeouts: a
  developer and CI share entries only with the same values (documented, not changed).

## Steps

1. **Runner key and project identity.** `executionCacheProjectKey`; envelope
   `schemaVersion: 2`; `resolveExecutionCacheKey` defaults the revision to `any` and always
   returns a key; authored-replay preflight compares with the same default; remove the now
   dead `application-revision-missing` branches.
2. **Shared directory store** (`execution-cache/shared/shared-execution-cache-directory.ts`)
   and **project cache** (`execution-cache/project-execution-cache.ts`):
   `openProjectExecutionCache({ projectRoot, projectId, sharedDirectory, cacheRoot, maxBytes })`
   returns the mirrored read-write cache (with `coordination`) plus `readOnlyView()`.
   `ExecutionCacheStore.readOnly?: boolean`.
3. **Runner read-only behavior**: no delete of invalid entries, `would-update` instead of a
   write, `cacheWriteOutcomes` gains `would-update`; Studio glossary label.
4. **CLI**: `projectId` config key; `openProjectCache` helper used by run, cache command,
   Studio cache gateway, Studio plans, plan validation; `--cache-mode` flag and mode
   resolution; `pickle cache ls|stats`; doctor suggestion; `init` writes `projectId` and no
   `applicationRevision`; CI generators.
5. **Studio Settings**: identity + shared directory line; hide usage columns for shared
   entries.
6. **Docs**: `guides/ci.mdx`, `guides/replay.mdx`, `reference/cli.mdx`, configuration page;
   one-time invalidation note. Root `.gitignore` exception for `.pickle/cache/`.

## Test plan

- Runner unit: project key (with/without `projectId`), key default `any`, shared directory
  read/write/slot replacement/corrupt file, mirror import/export, read-only view refuses
  writes, `would-update` and read-only invalid entry outcomes.
- CLI unit: config `projectId` validation, `--cache-mode` parsing/conflicts and default
  resolution, `cache ls/stats` output, doctor suggestion, init output (no
  `applicationRevision`, has `projectId`), CI YAML.
- CLI integration (`tests/integration/execution-cache/portable-cache.test.ts`), using the
  confidentiality fixture's controlled adapter: record in checkout A, copy only the
  committed files (features, config, `.pickle/cache`) to checkout B at another path with
  a fresh `PICKLE_HOME`/`PICKLE_CACHE_ROOT`, replay with **zero inference**; CI read-only
  leaves `.pickle/cache` byte-identical and reports `would-update`; strict fails with
  `cache-miss` and a `missing-entry` reason; a secret canary (runtime value) appears in no
  file under `.pickle/cache`.
- Studio component test for the identity line.

## Done criteria

- [ ] Evidence above passes; `bun run lint`, `bun run typecheck`, `bun run test`,
      `bun run --cwd packages/cli test:integration` exit 0.
- [ ] Docs updated and `bun run --cwd apps/docs verify:content` passes.

## STOP conditions

- The key could replay an entry across different applications without an explicit,
  identical `projectId` (D2 keeps per-checkout keys without one; copying a config with
  its `projectId` into another app is the residual, documented risk).
- Migrating existing entries needs anything beyond the one-time invalidation.
