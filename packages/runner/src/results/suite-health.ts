import type {
  CacheOutcome,
  ExecutionCacheUncacheableReason,
} from '../execution-cache/execution-cache'
import type {
  ScenarioAttempt,
  TestResult,
  TestResultState,
  TestRunShard,
} from '../execution/run-scenario-types'
import { isFlakyResult } from '../execution/run-scenario-types'
import { aggregateTestResultState } from './store/test-run-materialization'
import {
  defaultSuiteHealthWindowSize,
  type SuiteHealthWindowSize,
} from './suite-health-schema'
import type {
  TestRunManifest,
  TestRunStore,
  TestRunSummary,
} from './store/test-run-store-types'

const rankedScenarioLimit = 5

export interface SuiteHealthQuery {
  /** Newest finished Test runs to count. Defaults to 20. */
  runs?: SuiteHealthWindowSize
  /** Keep only runs started with this suite. */
  suite?: string
  /** Keep only Test results of this execution target profile. */
  profile?: string
  /**
   * Keep only runs that recorded this application revision. Runs without a
   * recorded revision are excluded while the filter is set.
   */
  revision?: string
}

/** A count and the denominator it was measured against. */
export interface SuiteHealthRatio {
  count: number
  total: number
}

/** Duration percentiles. `count` is the denominator; percentiles are absent when it is 0. */
export interface SuiteHealthDistribution {
  count: number
  medianMs?: number
  p95Ms?: number
}

/** An application revision recorded by runs in the window. */
export interface SuiteHealthRevision {
  revision: string
  /** Runs in the window, without the revision filter, that recorded it. */
  runs: number
}

export interface SuiteHealthWindow {
  size: SuiteHealthWindowSize
  suite?: string
  profile?: string
  revision?: string
  /**
   * Revisions recorded by the runs this window counts without the revision
   * filter (same window size, suite, and target), newest first.
   */
  revisions: SuiteHealthRevision[]
  /** Runs counted without the revision filter that recorded no revision. */
  runsWithoutRevision: number
  /** Finished Test runs measured by this window. */
  countedRuns: number
  /** More finished Test runs match the filters than the window holds. */
  truncated: boolean
  /** Shard runs left out because a merged run in history already holds their results. */
  foldedShardRuns: number
  /** Counted runs that are one shard with no merged run in history. */
  partialShardRuns: number
  oldestStartedAt?: string
  newestFinishedAt?: string
}

export interface SuiteHealthResultCounts {
  total: number
  /** Passed, failed, and infrastructure-error results: the denominator of rates. */
  executed: number
  passed: number
  failed: number
  infrastructureErrors: number
  skipped: number
  cancelled: number
  flaky: number
}

export interface SuiteHealthUncacheableReason {
  reason: ExecutionCacheUncacheableReason
  count: number
}

/** Cache outcomes counted per Scenario attempt. */
export interface SuiteHealthCache {
  attempts: number
  /** Attempts that looked up an Execution cache entry: hit, partial-hit, miss, fallback. */
  lookups: number
  hits: number
  partialHits: number
  misses: number
  fallbacks: number
  /** Attempts that bypassed the cache on purpose (`--refresh-cache`). */
  refreshes: number
  /** Attempts that could not use the cache. */
  uncacheable: number
  uncacheableReasons: SuiteHealthUncacheableReason[]
  /** Attempts without a Cache outcome: an adapter without Replay, authored plans, or older runs. */
  notRecorded: number
}

export interface SuiteHealthInference {
  /** Sum over attempts that record a count. Absent when none does. */
  total?: number
  recordedAttempts: number
  unrecordedAttempts: number
  /** Runs with at least one attempt that records a count. */
  recordedRuns: number
  unrecordedRuns: number
  /** `total / recordedRuns`. Absent when no run records a count. */
  perRunMean?: number
}

/** No run records token usage or money, so cost is never measured yet. */
export interface SuiteHealthCost {
  state: 'not-recorded'
}

export interface SuiteHealthScenario {
  specificationUri: string
  specificationName: string
  scenarioId: string
  scenarioName: string
  examplesRowId?: string
  profileId: string
  /** Test results of this Scenario and target in the window. */
  results: number
  executed: number
  passed: number
  flaky: number
  medianDurationMs?: number
  /** Sum over attempts that record a count. Absent when none does. */
  inferenceCount?: number
}

export interface SuiteHealthScenarioRankings {
  slowest: SuiteHealthScenario[]
  flakiest: SuiteHealthScenario[]
  mostInferences: SuiteHealthScenario[]
}

export interface SuiteHealthRun {
  id: string
  startedAt: string
  finishedAt: string
  suite?: string
  applicationRevision?: string
  state: TestResultState
  shard?: TestRunShard
  mergedFromCount?: number
  durationMs: number
  executed: number
  passed: number
  flaky: number
  cacheLookups: number
  cacheHits: number
  inferenceCount?: number
}

export interface SuiteHealth {
  schemaVersion: 1
  window: SuiteHealthWindow
  results: SuiteHealthResultCounts
  /** Runs that passed, of runs that passed, failed, or hit an infrastructure error. */
  runsPassed: SuiteHealthRatio
  duration: {
    run: SuiteHealthDistribution
    scenario: SuiteHealthDistribution
  }
  cache: SuiteHealthCache
  inference: SuiteHealthInference
  cost: SuiteHealthCost
  scenarios: SuiteHealthScenarioRankings
  /** Counted runs, newest first. */
  runs: SuiteHealthRun[]
}

export interface SuiteHealthOptions extends SuiteHealthQuery {
  /** The loader left matching runs unread. */
  truncated?: boolean
}

const executedStates: ReadonlySet<TestResultState> = new Set([
  'passed',
  'failed',
  'infrastructure-error',
])

const cacheLookupOutcomes: ReadonlySet<CacheOutcome> = new Set([
  'hit',
  'partial-hit',
  'miss',
  'fallback',
])

interface CountedRun {
  manifest: TestRunManifest
  finishedAt: string
  results: readonly TestResult[]
  state: TestResultState
}

function isExecuted(result: TestResult): boolean {
  return executedStates.has(result.state)
}

function newestFinishedFirst(
  left: { id: string; finishedAt?: string },
  right: { id: string; finishedAt?: string },
): number {
  return (
    (right.finishedAt ?? '').localeCompare(left.finishedAt ?? '') ||
    right.id.localeCompare(left.id)
  )
}

function runDurationMs(run: CountedRun): number {
  return Math.max(
    0,
    Date.parse(run.finishedAt) - Date.parse(run.manifest.startedAt),
  )
}

/** Median (mean of the two middle values for an even count) and nearest-rank p95. */
export function durationDistribution(
  values: readonly number[],
): SuiteHealthDistribution {
  if (values.length === 0) return { count: 0 }
  const sorted = values.toSorted((left, right) => left - right)
  const middle = Math.floor(sorted.length / 2)
  const median =
    sorted.length % 2 === 1
      ? (sorted[middle] ?? 0)
      : Math.round(((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2)
  const p95 = sorted[Math.ceil(0.95 * sorted.length) - 1] ?? 0
  return { count: sorted.length, medianMs: median, p95Ms: p95 }
}

function manifestMatches(
  manifest: TestRunManifest,
  options: SuiteHealthQuery,
): manifest is TestRunManifest & { finishedAt: string } {
  if (!manifest.finishedAt) return false
  // Exploration and finding confirmation runs are not suite runs.
  if (manifest.exploration) return false
  if (options.suite !== undefined && manifest.suite !== options.suite) {
    return false
  }
  if (
    options.revision !== undefined &&
    manifest.applicationRevision !== options.revision
  ) {
    return false
  }
  return (
    options.profile === undefined ||
    manifest.results.some(
      (result) => result.executionTargetProfile.id === options.profile,
    )
  )
}

function countedRun(
  manifest: TestRunManifest & { finishedAt: string },
  profile: string | undefined,
): CountedRun {
  if (profile === undefined) {
    return {
      manifest,
      finishedAt: manifest.finishedAt,
      results: manifest.results,
      state: manifest.state,
    }
  }
  const results = manifest.results.filter(
    (result) => result.executionTargetProfile.id === profile,
  )
  return {
    manifest,
    finishedAt: manifest.finishedAt,
    results,
    state: aggregateTestResultState(results),
  }
}

function selectWindow(
  manifests: readonly TestRunManifest[],
  options: SuiteHealthOptions,
  size: SuiteHealthWindowSize,
) {
  const matching = manifests.filter((manifest) =>
    manifestMatches(manifest, options),
  )
  const mergedAway = new Set(
    matching.flatMap((manifest) => manifest.mergedFrom ?? []),
  )
  const kept = matching
    .filter((manifest) => !mergedAway.has(manifest.id))
    .toSorted(newestFinishedFirst)
  const runs = kept
    .slice(0, size)
    .map((manifest) => countedRun(manifest, options.profile))
  const foldedShardRuns = matching.filter((manifest) =>
    mergedAway.has(manifest.id),
  ).length
  return {
    runs,
    foldedShardRuns,
    truncated: Boolean(options.truncated) || kept.length > size,
  }
}

function attemptsOf(runs: readonly CountedRun[]): ScenarioAttempt[] {
  return runs.flatMap((run) => run.results.flatMap((result) => result.attempts))
}

function resultCounts(runs: readonly CountedRun[]): SuiteHealthResultCounts {
  const counts: SuiteHealthResultCounts = {
    total: 0,
    executed: 0,
    passed: 0,
    failed: 0,
    infrastructureErrors: 0,
    skipped: 0,
    cancelled: 0,
    flaky: 0,
  }
  for (const result of runs.flatMap((run) => run.results)) {
    counts.total += 1
    if (isExecuted(result)) counts.executed += 1
    if (result.state === 'passed') counts.passed += 1
    if (result.state === 'failed') counts.failed += 1
    if (result.state === 'infrastructure-error')
      counts.infrastructureErrors += 1
    if (result.state === 'skipped') counts.skipped += 1
    if (result.state === 'cancelled') counts.cancelled += 1
    if (isFlakyResult(result.attempts, result.state)) counts.flaky += 1
  }
  return counts
}

function runsPassed(runs: readonly CountedRun[]): SuiteHealthRatio {
  const decided = runs.filter((run) => executedStates.has(run.state))
  return {
    count: decided.filter((run) => run.state === 'passed').length,
    total: decided.length,
  }
}

function cacheCounts(attempts: readonly ScenarioAttempt[]): SuiteHealthCache {
  const outcomes = new Map<CacheOutcome | undefined, number>()
  const reasons = new Map<ExecutionCacheUncacheableReason, number>()
  for (const attempt of attempts) {
    outcomes.set(
      attempt.cacheOutcome,
      (outcomes.get(attempt.cacheOutcome) ?? 0) + 1,
    )
    if (
      attempt.cacheOutcome === 'uncacheable' &&
      attempt.cacheUncacheableReason
    ) {
      reasons.set(
        attempt.cacheUncacheableReason,
        (reasons.get(attempt.cacheUncacheableReason) ?? 0) + 1,
      )
    }
  }
  const count = (outcome: CacheOutcome | undefined) =>
    outcomes.get(outcome) ?? 0
  return {
    attempts: attempts.length,
    lookups: [...cacheLookupOutcomes].reduce(
      (total, outcome) => total + count(outcome),
      0,
    ),
    hits: count('hit'),
    partialHits: count('partial-hit'),
    misses: count('miss'),
    fallbacks: count('fallback'),
    refreshes: count('refresh'),
    uncacheable: count('uncacheable'),
    uncacheableReasons: [...reasons]
      .map(([reason, reasonCount]) => ({ reason, count: reasonCount }))
      .toSorted(
        (left, right) =>
          right.count - left.count || left.reason.localeCompare(right.reason),
      ),
    notRecorded: attempts.filter((attempt) => !attempt.cacheOutcome).length,
  }
}

/** Sum of recorded inference counts; undefined when no attempt records one. */
function recordedInferences(
  attempts: readonly ScenarioAttempt[],
): number | undefined {
  const counts = attempts.flatMap((attempt) =>
    attempt.inferenceCount === undefined ? [] : [attempt.inferenceCount],
  )
  return counts.length === 0
    ? undefined
    : counts.reduce((total, value) => total + value, 0)
}

function inferenceCounts(runs: readonly CountedRun[]): SuiteHealthInference {
  const attempts = attemptsOf(runs)
  const recordedAttempts = attempts.filter(
    (attempt) => attempt.inferenceCount !== undefined,
  ).length
  const perRun = runs.map((run) => recordedInferences(attemptsOf([run])))
  const recorded = perRun.filter((value) => value !== undefined)
  const inference: SuiteHealthInference = {
    recordedAttempts,
    unrecordedAttempts: attempts.length - recordedAttempts,
    recordedRuns: recorded.length,
    unrecordedRuns: runs.length - recorded.length,
  }
  if (recorded.length > 0) {
    const total = recorded.reduce((sum, value) => sum + value, 0)
    inference.total = total
    inference.perRunMean = total / recorded.length
  }
  return inference
}

function scenarioKey(result: TestResult): string {
  return [
    result.specification.uri,
    result.scenario.id ?? result.scenario.name,
    result.scenario.examplesRowId ?? '',
    result.executionTargetProfile.id,
  ].join('\u0000')
}

function scenarioFigures(results: readonly TestResult[]): SuiteHealthScenario {
  const first = results[0]
  if (!first) throw new Error('A Scenario figure requires a Test result')
  const executed = results.filter(isExecuted)
  const figure: SuiteHealthScenario = {
    specificationUri: first.specification.uri,
    specificationName: first.specification.name,
    scenarioId: first.scenario.id ?? first.scenario.name,
    scenarioName: first.scenario.name,
    profileId: first.executionTargetProfile.id,
    results: results.length,
    executed: executed.length,
    passed: results.filter((result) => result.state === 'passed').length,
    flaky: results.filter((result) =>
      isFlakyResult(result.attempts, result.state),
    ).length,
  }
  if (first.scenario.examplesRowId) {
    figure.examplesRowId = first.scenario.examplesRowId
  }
  const median = durationDistribution(
    executed.map((result) => result.durationMs),
  ).medianMs
  if (median !== undefined) figure.medianDurationMs = median
  const inferences = recordedInferences(
    results.flatMap((result) => result.attempts),
  )
  if (inferences !== undefined) figure.inferenceCount = inferences
  return figure
}

function byScenarioName(
  left: SuiteHealthScenario,
  right: SuiteHealthScenario,
): number {
  return (
    left.scenarioName.localeCompare(right.scenarioName) ||
    left.profileId.localeCompare(right.profileId)
  )
}

function scenarioRankings(
  runs: readonly CountedRun[],
): SuiteHealthScenarioRankings {
  const groups = new Map<string, TestResult[]>()
  for (const result of runs.flatMap((run) => run.results)) {
    const key = scenarioKey(result)
    groups.set(key, [...(groups.get(key) ?? []), result])
  }
  const figures = [...groups.values()].map(scenarioFigures)
  return {
    slowest: figures
      .filter((figure) => figure.medianDurationMs !== undefined)
      .toSorted(
        (left, right) =>
          (right.medianDurationMs ?? 0) - (left.medianDurationMs ?? 0) ||
          byScenarioName(left, right),
      )
      .slice(0, rankedScenarioLimit),
    flakiest: figures
      .filter((figure) => figure.flaky > 0)
      .toSorted(
        (left, right) =>
          right.flaky / right.executed - left.flaky / left.executed ||
          right.flaky - left.flaky ||
          byScenarioName(left, right),
      )
      .slice(0, rankedScenarioLimit),
    mostInferences: figures
      .filter((figure) => (figure.inferenceCount ?? 0) > 0)
      .toSorted(
        (left, right) =>
          (right.inferenceCount ?? 0) - (left.inferenceCount ?? 0) ||
          byScenarioName(left, right),
      )
      .slice(0, rankedScenarioLimit),
  }
}

function runFigures(run: CountedRun): SuiteHealthRun {
  const attempts = attemptsOf([run])
  const cache = cacheCounts(attempts)
  const figure: SuiteHealthRun = {
    id: run.manifest.id,
    startedAt: run.manifest.startedAt,
    finishedAt: run.finishedAt,
    state: run.state,
    durationMs: runDurationMs(run),
    executed: run.results.filter(isExecuted).length,
    passed: run.results.filter((result) => result.state === 'passed').length,
    flaky: run.results.filter((result) =>
      isFlakyResult(result.attempts, result.state),
    ).length,
    cacheLookups: cache.lookups,
    cacheHits: cache.hits,
  }
  if (run.manifest.suite) figure.suite = run.manifest.suite
  if (run.manifest.applicationRevision) {
    figure.applicationRevision = run.manifest.applicationRevision
  }
  if (run.manifest.shard) figure.shard = run.manifest.shard
  if (run.manifest.mergedFrom) {
    figure.mergedFromCount = run.manifest.mergedFrom.length
  }
  const inferences = recordedInferences(attempts)
  if (inferences !== undefined) figure.inferenceCount = inferences
  return figure
}

/** Revisions recorded by the runs, in order of their newest run. */
function recordedRevisions(runs: readonly CountedRun[]) {
  const revisions = new Map<string, number>()
  for (const run of runs) {
    const revision = run.manifest.applicationRevision
    if (revision) revisions.set(revision, (revisions.get(revision) ?? 0) + 1)
  }
  return {
    revisions: [...revisions].map(([revision, count]) => ({
      revision,
      runs: count,
    })),
    runsWithoutRevision: runs.filter((run) => !run.manifest.applicationRevision)
      .length,
  }
}

function healthWindow(
  runs: readonly CountedRun[],
  options: SuiteHealthOptions,
  size: SuiteHealthWindowSize,
  selection: { foldedShardRuns: number; truncated: boolean },
  unfilteredRuns: readonly CountedRun[],
): SuiteHealthWindow {
  const window: SuiteHealthWindow = {
    size,
    ...recordedRevisions(unfilteredRuns),
    countedRuns: runs.length,
    truncated: selection.truncated,
    foldedShardRuns: selection.foldedShardRuns,
    partialShardRuns: runs.filter((run) => run.manifest.shard).length,
  }
  if (options.suite !== undefined) window.suite = options.suite
  if (options.profile !== undefined) window.profile = options.profile
  if (options.revision !== undefined) window.revision = options.revision
  const started = runs.map((run) => run.manifest.startedAt).toSorted()
  const finished = runs.map((run) => run.finishedAt).toSorted()
  if (started[0]) window.oldestStartedAt = started[0]
  const newest = finished.at(-1)
  if (newest) window.newestFinishedAt = newest
  return window
}

/**
 * Suite health over the newest finished Test runs. Every rate carries its
 * denominator, and data a run did not record stays absent instead of 0.
 */
export function suiteHealthFrom(
  manifests: readonly TestRunManifest[],
  options: SuiteHealthOptions = {},
): SuiteHealth {
  const size = options.runs ?? defaultSuiteHealthWindowSize
  const selection = selectWindow(manifests, options, size)
  const { runs } = selection
  // The revision list describes the same window without the revision filter,
  // so a client can offer every revision it could switch to.
  const unfilteredRuns =
    options.revision === undefined
      ? runs
      : selectWindow(manifests, { ...options, revision: undefined }, size).runs
  const executedResults = runs.flatMap((run) => run.results.filter(isExecuted))
  return {
    schemaVersion: 1,
    window: healthWindow(runs, options, size, selection, unfilteredRuns),
    results: resultCounts(runs),
    runsPassed: runsPassed(runs),
    duration: {
      run: durationDistribution(runs.map(runDurationMs)),
      scenario: durationDistribution(
        executedResults.map((result) => result.durationMs),
      ),
    },
    cache: cacheCounts(attemptsOf(runs)),
    inference: inferenceCounts(runs),
    cost: { state: 'not-recorded' },
    scenarios: scenarioRankings(runs),
    runs: runs.map(runFigures),
  }
}

function summaryMatches(
  summary: TestRunSummary,
  query: SuiteHealthQuery,
): boolean {
  if (!summary.finishedAt) return false
  if (summary.exploration) return false
  if (query.suite !== undefined && summary.suite !== query.suite) return false
  return (
    query.profile === undefined ||
    summary.executionTargetProfileIds.includes(query.profile)
  )
}

/**
 * Reads candidate manifests newest first until the window holds enough runs
 * that no loaded merged run replaces; runs that finished at the same instant
 * as the last one are also read, because a merged run finishes when its last
 * shard does. Returns how many candidates were read.
 */
async function readWindowManifests(
  store: TestRunStore,
  candidates: readonly TestRunSummary[],
  size: SuiteHealthWindowSize,
  read: Map<string, TestRunManifest>,
): Promise<number> {
  const manifests: TestRunManifest[] = []
  const mergedAway = new Set<string>()
  let lastFinishedAt: string | undefined
  for (const summary of candidates) {
    const held = manifests.filter(
      (manifest) => !mergedAway.has(manifest.id),
    ).length
    if (held >= size && summary.finishedAt !== lastFinishedAt) break
    const manifest =
      read.get(summary.id) ??
      (await (await store.open(summary.id)).materialize({ finished: false }))
    read.set(summary.id, manifest)
    manifests.push(manifest)
    for (const id of manifest.mergedFrom ?? []) mergedAway.add(id)
    lastFinishedAt = summary.finishedAt
  }
  return manifests.length
}

/**
 * Reads the newest finished Test runs that match the query and measures them.
 * With a revision filter it also reads the window without that filter, so the
 * result lists every revision the unfiltered window holds.
 */
export async function loadSuiteHealth(
  store: TestRunStore,
  query: SuiteHealthQuery = {},
): Promise<SuiteHealth> {
  const size = query.runs ?? defaultSuiteHealthWindowSize
  const matching = (await store.list())
    .filter((summary) => summaryMatches(summary, query))
    .toSorted(newestFinishedFirst)
  const candidates =
    query.revision === undefined
      ? matching
      : matching.filter(
          (summary) => summary.applicationRevision === query.revision,
        )
  const read = new Map<string, TestRunManifest>()
  const readCandidates = await readWindowManifests(
    store,
    candidates,
    size,
    read,
  )
  if (query.revision !== undefined) {
    await readWindowManifests(store, matching, size, read)
  }
  return suiteHealthFrom([...read.values()], {
    ...query,
    runs: size,
    truncated: candidates.length > readCandidates,
  })
}
