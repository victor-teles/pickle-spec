import { join } from 'node:path'
import {
  failureTraces,
  finalScenarioAttempt,
  openTestRunStore,
  publicRunEvent,
  publicTestResult,
  resolveLocalProjectStorage,
  type RunEvent,
  type TestResult,
  type TestResultState,
  type TestRunManifest,
  testRunManifestSchema,
} from '@pickle-spec/runner'

/**
 * Read-only views of persisted test runs. Readers never materialize a run:
 * the owning process writes the manifest after each Scenario and on
 * finalization, replacing it atomically (write then rename), so a reader sees
 * either the previous or the next complete manifest.
 */

export interface RunSnapshot {
  id: string
  finished: boolean
  manifest: TestRunManifest | undefined
  events: RunEvent[]
}

export async function readRunSnapshot(
  root: string,
  runId: string,
): Promise<RunSnapshot> {
  const store = openTestRunStore({ root })
  const events = await (await store.open(runId)).events()
  if (events.length === 0) throw new Error(`Unknown test run "${runId}"`)
  const manifestPath = join(
    resolveLocalProjectStorage(root).runsDirectory,
    runId,
    'manifest.json',
  )
  const file = Bun.file(manifestPath)
  const manifest = (await file.exists())
    ? testRunManifestSchema.parse(await file.json())
    : undefined
  return {
    id: runId,
    finished: Boolean(manifest?.finishedAt),
    manifest,
    events,
  }
}

function runStarted(events: readonly RunEvent[]) {
  const started = events.find((event) => event.type === 'run-started')
  return started?.type === 'run-started' ? started.run : undefined
}

function failureMessage(result: TestResult): string | undefined {
  const attempt = finalScenarioAttempt(result)
  if (attempt.message) return attempt.message
  return attempt.steps.find((step) => step.state !== 'passed' && step.message)
    ?.message
}

/**
 * One line per Test result with the recorded outcome of its final attempt.
 * Execution mode, Cache outcome, and inference count are reported exactly as
 * the runner recorded them; nothing is inferred or collapsed.
 */
export function testResultOverview(result: TestResult) {
  const attempt = finalScenarioAttempt(result)
  return {
    specificationUri: result.specification.uri,
    scenarioId: result.scenario.id,
    scenarioName: result.scenario.name,
    examplesRowId: result.scenario.examplesRowId,
    executionTargetProfileId: result.executionTargetProfile.id,
    state: result.state,
    flaky: result.flaky ?? false,
    attempts: result.attempts.length,
    durationMs: result.durationMs,
    executionMode: attempt.executionMode,
    cacheOutcome: attempt.cacheOutcome,
    inferenceCount: attempt.inferenceCount,
    cacheWrite: attempt.cacheWrite,
    replayStopReason: attempt.replayStop?.reason,
    replayStopStep: attempt.replayStop?.stepIndex,
    handoff: attempt.replayStop?.handoff,
    failureKind: attempt.failureKind,
    message: failureMessage(result),
  }
}

export function runOverview(snapshot: RunSnapshot) {
  const started = runStarted(snapshot.events)
  const results = (snapshot.manifest?.results ?? []).map(publicTestResult)
  const totals: Partial<Record<TestResultState | 'flaky', number>> = {}
  for (const result of results) {
    totals[result.state] = (totals[result.state] ?? 0) + 1
    if (result.flaky) totals.flaky = (totals.flaky ?? 0) + 1
  }
  return {
    id: snapshot.id,
    status: snapshot.finished ? 'finished' : 'running',
    // While running, the state aggregates only finished Test results.
    state: snapshot.manifest?.state,
    startedAt: started?.startedAt ?? snapshot.manifest?.startedAt,
    finishedAt: snapshot.manifest?.finishedAt,
    sourceRunId: started?.sourceRunId,
    suite: started?.suite,
    applicationRevision: started?.applicationRevision,
    totals,
    results: results.map(testResultOverview),
    lastEventSequence: snapshot.events.at(-1)?.sequence ?? 0,
  }
}

export function publicTestResults(
  snapshot: RunSnapshot,
  states: readonly TestResultState[] | undefined,
): TestResult[] {
  return (snapshot.manifest?.results ?? [])
    .filter((result) => !states?.length || states.includes(result.state))
    .map(publicTestResult)
}

export interface RunEventPage {
  events: RunEvent[]
  nextSequence: number
  hasMore: boolean
  finished: boolean
}

export function runEventPage(
  snapshot: RunSnapshot,
  afterSequence: number,
  limit: number,
): RunEventPage {
  const newer = snapshot.events.filter(
    (event) => event.sequence > afterSequence,
  )
  const page = newer.slice(0, limit)
  return {
    events: page.map(publicRunEvent),
    nextSequence: page.at(-1)?.sequence ?? afterSequence,
    hasMore: newer.length > page.length,
    finished: snapshot.finished,
  }
}

/**
 * Waits until the run has events after `afterSequence`, finishes, the wait
 * elapses, or the request is cancelled. Polling keeps the reader passive.
 */
export async function waitForRunEvents(
  read: () => Promise<RunSnapshot>,
  afterSequence: number,
  waitMs: number,
  signal: AbortSignal,
): Promise<RunSnapshot> {
  const deadline = Date.now() + waitMs
  let snapshot = await read()
  while (
    !snapshot.finished &&
    !snapshot.events.some((event) => event.sequence > afterSequence) &&
    Date.now() < deadline &&
    !signal.aborted
  ) {
    await Bun.sleep(Math.min(250, Math.max(0, deadline - Date.now())))
    snapshot = await read()
  }
  return snapshot
}

export interface FailureTraceFilter {
  scenarioId?: string
  profileId?: string
}

/**
 * The Markdown failure traces of a run's failed and infrastructure-error
 * results. The text is rendered from the persisted results, the same way the
 * run store writes `trace.md` when the run finishes; `path` names that file
 * once it exists.
 */
export async function readFailureTraces(
  root: string,
  snapshot: RunSnapshot,
  filter: FailureTraceFilter,
) {
  const runDirectory = join(
    resolveLocalProjectStorage(root).runsDirectory,
    snapshot.id,
  )
  const traces = failureTraces({
    id: snapshot.id,
    results: snapshot.manifest?.results ?? [],
  }).filter(
    ({ result }) =>
      (filter.scenarioId === undefined ||
        result.scenario.id === filter.scenarioId) &&
      (filter.profileId === undefined ||
        result.executionTargetProfile.id === filter.profileId),
  )
  return {
    runId: snapshot.id,
    status: snapshot.finished ? 'finished' : 'running',
    traces: await Promise.all(
      traces.map(async (trace) => {
        const path = join(runDirectory, trace.relativePath)
        return {
          specificationUri: trace.result.specification.uri,
          scenarioId: trace.result.scenario.id,
          scenarioName: trace.result.scenario.name,
          examplesRowId: trace.result.scenario.examplesRowId,
          executionTargetProfileId: trace.result.executionTargetProfile.id,
          state: trace.result.state,
          path: (await Bun.file(path).exists()) ? path : undefined,
          markdown: trace.markdown,
        }
      }),
    ),
  }
}
