import type { SuiteHealth, SuiteHealthScenario } from '@pickle-spec/runner'

export function scenarioFigure(
  overrides: Partial<SuiteHealthScenario> = {},
): SuiteHealthScenario {
  return {
    specificationUri: 'features/checkout.feature',
    specificationName: 'Checkout',
    scenarioId: 'pay',
    scenarioName: 'Pay for the order',
    profileId: 'chrome',
    results: 4,
    executed: 4,
    passed: 3,
    flaky: 1,
    medianDurationMs: 2_400,
    inferenceCount: 12,
    ...overrides,
  }
}

/** Suite health with every figure measured. */
export function measuredHealth(): SuiteHealth {
  return {
    schemaVersion: 1,
    window: {
      size: 20,
      revisions: [
        { revision: '3f9c2a17b8e4d6051c2a9e7f4b3d8a6c5e1f0b92', runs: 2 },
        { revision: 'release-2026.11', runs: 1 },
      ],
      runsWithoutRevision: 1,
      countedRuns: 4,
      truncated: false,
      foldedShardRuns: 2,
      partialShardRuns: 0,
      oldestStartedAt: '2026-11-01T12:00:00.000Z',
      newestFinishedAt: '2026-11-04T12:00:00.000Z',
    },
    results: {
      total: 14,
      executed: 12,
      passed: 9,
      failed: 2,
      infrastructureErrors: 1,
      skipped: 1,
      cancelled: 1,
      flaky: 1,
    },
    runsPassed: { count: 2, total: 3 },
    duration: {
      run: { count: 4, medianMs: 12_000, p95Ms: 18_500 },
      scenario: { count: 12, medianMs: 1_200, p95Ms: 4_100 },
    },
    cache: {
      attempts: 15,
      lookups: 8,
      hits: 5,
      partialHits: 1,
      misses: 1,
      fallbacks: 1,
      refreshes: 1,
      uncacheable: 5,
      uncacheableReasons: [
        { reason: 'application-revision-missing', count: 3 },
      ],
      notRecorded: 1,
    },
    inference: {
      total: 30,
      recordedAttempts: 14,
      unrecordedAttempts: 1,
      recordedRuns: 4,
      unrecordedRuns: 0,
      perRunMean: 7.5,
    },
    cost: { state: 'not-recorded' },
    scenarios: {
      slowest: [scenarioFigure()],
      flakiest: [scenarioFigure()],
      mostInferences: [scenarioFigure()],
    },
    runs: [
      {
        id: 'run-merged',
        startedAt: '2026-11-04T11:59:00.000Z',
        finishedAt: '2026-11-04T12:00:00.000Z',
        state: 'failed',
        mergedFromCount: 2,
        durationMs: 60_000,
        executed: 3,
        passed: 2,
        flaky: 1,
        cacheLookups: 2,
        cacheHits: 1,
        inferenceCount: 9,
      },
      {
        id: 'run-adaptive',
        startedAt: '2026-11-03T11:59:30.000Z',
        finishedAt: '2026-11-03T12:00:00.000Z',
        state: 'passed',
        durationMs: 30_000,
        executed: 0,
        passed: 0,
        flaky: 0,
        cacheLookups: 0,
        cacheHits: 0,
      },
    ],
  }
}

/** Suite health over runs that executed nothing and recorded nothing. */
export function unmeasuredHealth(): SuiteHealth {
  return {
    schemaVersion: 1,
    window: {
      size: 20,
      revisions: [],
      runsWithoutRevision: 1,
      countedRuns: 1,
      truncated: false,
      foldedShardRuns: 0,
      partialShardRuns: 0,
    },
    results: {
      total: 1,
      executed: 0,
      passed: 0,
      failed: 0,
      infrastructureErrors: 0,
      skipped: 0,
      cancelled: 1,
      flaky: 0,
    },
    runsPassed: { count: 0, total: 0 },
    duration: { run: { count: 0 }, scenario: { count: 0 } },
    cache: {
      attempts: 1,
      lookups: 0,
      hits: 0,
      partialHits: 0,
      misses: 0,
      fallbacks: 0,
      refreshes: 0,
      uncacheable: 0,
      uncacheableReasons: [],
      notRecorded: 1,
    },
    inference: {
      recordedAttempts: 0,
      unrecordedAttempts: 1,
      recordedRuns: 0,
      unrecordedRuns: 1,
    },
    cost: { state: 'not-recorded' },
    scenarios: { slowest: [], flakiest: [], mostInferences: [] },
    runs: [],
  }
}

export function emptyHealth(): SuiteHealth {
  return {
    ...unmeasuredHealth(),
    window: {
      size: 20,
      revisions: [],
      runsWithoutRevision: 0,
      countedRuns: 0,
      truncated: false,
      foldedShardRuns: 0,
      partialShardRuns: 0,
    },
    results: {
      total: 0,
      executed: 0,
      passed: 0,
      failed: 0,
      infrastructureErrors: 0,
      skipped: 0,
      cancelled: 0,
      flaky: 0,
    },
    cache: { ...unmeasuredHealth().cache, attempts: 0, notRecorded: 0 },
    inference: {
      recordedAttempts: 0,
      unrecordedAttempts: 0,
      recordedRuns: 0,
      unrecordedRuns: 0,
    },
  }
}
