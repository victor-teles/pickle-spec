import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import {
  durationDistribution,
  loadSuiteHealth,
  openTestRunStore,
  suiteHealthFrom,
  suiteHealthSchema,
} from '../../../index'
import type {
  RunEventPayload,
  ScenarioAttempt,
  TestResult,
  TestResultState,
} from '../../../src/execution/run-scenario'
import type { TestRunManifest } from '../../../src/results/test-run-store'

const evidenceAvailability: ScenarioAttempt['evidenceAvailability'] = [
  { kind: 'screenshot', state: 'not-requested' },
  { kind: 'trace', state: 'not-requested' },
  { kind: 'recording', state: 'not-supported' },
  { kind: 'device-log', state: 'not-supported' },
  { kind: 'diagnostics', state: 'not-requested' },
]

const base = Date.parse('2026-11-01T12:00:00.000Z')

function at(offsetMs: number): string {
  return new Date(base + offsetMs).toISOString()
}

type AttemptFixture = Partial<ScenarioAttempt> & { state: TestResultState }

function attempt(
  number: number,
  fixture: AttemptFixture,
  durationMs = 1_000,
): ScenarioAttempt {
  return {
    attempt: number,
    startedAt: at(0),
    finishedAt: at(durationMs),
    durationMs,
    steps: [],
    evidenceAvailability,
    ...fixture,
  }
}

interface ResultFixture {
  scenario?: string
  profile?: string
  durationMs?: number
  attempts?: AttemptFixture[]
  examplesRowId?: string
}

function result(
  state: TestResultState,
  fixture: ResultFixture = {},
): TestResult {
  const durationMs = fixture.durationMs ?? 1_000
  const attempts = (fixture.attempts ?? [{ state }]).map((entry, index) =>
    attempt(index + 1, entry, durationMs),
  )
  const scenario = fixture.scenario ?? 'Pay'
  const identity: TestResult['scenario'] = {
    name: scenario,
    id: `scn-${scenario.toLowerCase().replaceAll(' ', '-')}`,
  }
  if (fixture.examplesRowId) identity.examplesRowId = fixture.examplesRowId
  return {
    schemaVersion: 2,
    specification: { name: 'Checkout', uri: 'features/checkout.feature' },
    scenario: identity,
    executionTargetProfile: { id: fixture.profile ?? 'chrome' },
    state,
    startedAt: at(0),
    finishedAt: at(durationMs),
    durationMs,
    attempts,
  }
}

interface RunFixture {
  finishedAfterMs?: number
  startedAfterMs?: number
  durationMs?: number
  state?: TestResultState
  suite?: string
  shard?: TestRunManifest['shard']
  mergedFrom?: string[]
  applicationRevision?: string
  finished?: boolean
}

function run(
  id: string,
  results: TestResult[],
  fixture: RunFixture = {},
): TestRunManifest {
  const startedAfterMs = fixture.startedAfterMs ?? 0
  const finishedAfterMs =
    fixture.finishedAfterMs ?? startedAfterMs + (fixture.durationMs ?? 10_000)
  const manifest: TestRunManifest = {
    schemaVersion: 2,
    id,
    startedAt: at(startedAfterMs),
    state: fixture.state ?? 'passed',
    results,
  }
  if (fixture.finished !== false) manifest.finishedAt = at(finishedAfterMs)
  if (fixture.suite) manifest.suite = fixture.suite
  if (fixture.shard) manifest.shard = fixture.shard
  if (fixture.mergedFrom) manifest.mergedFrom = fixture.mergedFrom
  if (fixture.applicationRevision) {
    manifest.applicationRevision = fixture.applicationRevision
  }
  return manifest
}

describe('pass and flake rates', () => {
  test('count executed Test results and exclude skipped and cancelled ones', () => {
    const health = suiteHealthFrom([
      run('run-1', [
        result('passed', { scenario: 'One' }),
        result('failed', { scenario: 'Two' }),
        result('infrastructure-error', { scenario: 'Three' }),
        result('skipped', { scenario: 'Four' }),
        result('cancelled', { scenario: 'Five' }),
        result('passed', {
          scenario: 'Six',
          attempts: [{ state: 'failed' }, { state: 'passed' }],
        }),
      ]),
    ])

    expect(health.results).toEqual({
      total: 6,
      executed: 4,
      passed: 2,
      failed: 1,
      infrastructureErrors: 1,
      skipped: 1,
      cancelled: 1,
      flaky: 1,
    })
  })

  test('uses the shared flaky rule, so a session refresh is not a retry', () => {
    const health = suiteHealthFrom([
      run('run-1', [
        result('passed', {
          attempts: [
            {
              state: 'failed',
              session: {
                name: 'admin',
                role: 'setup',
                outcome: 'captured',
                trigger: 'expired',
              },
            },
            { state: 'passed' },
          ],
        }),
        result('failed', {
          scenario: 'Retried and failed',
          attempts: [{ state: 'failed' }, { state: 'failed' }],
        }),
      ]),
    ])

    expect(health.results.flaky).toBe(0)
    expect(health.results.executed).toBe(2)
  })

  test('counts runs that passed against runs with a decided state', () => {
    const health = suiteHealthFrom([
      run('run-1', [result('passed')], { finishedAfterMs: 1 }),
      run('run-2', [result('failed')], { state: 'failed', finishedAfterMs: 2 }),
      run('run-3', [result('cancelled')], {
        state: 'cancelled',
        finishedAfterMs: 3,
      }),
      run('run-4', [result('skipped')], {
        state: 'skipped',
        finishedAfterMs: 4,
      }),
    ])

    expect(health.runsPassed).toEqual({ count: 1, total: 2 })
  })
})

describe('durations', () => {
  test('use the median and nearest-rank p95', () => {
    expect(durationDistribution([])).toEqual({ count: 0 })
    expect(durationDistribution([400])).toEqual({
      count: 1,
      medianMs: 400,
      p95Ms: 400,
    })
    expect(durationDistribution([300, 100, 200])).toEqual({
      count: 3,
      medianMs: 200,
      p95Ms: 300,
    })
    expect(durationDistribution([100, 200, 301, 400])).toEqual({
      count: 4,
      medianMs: 251,
      p95Ms: 400,
    })
    const twenty = Array.from({ length: 20 }, (_, index) => (index + 1) * 10)
    expect(durationDistribution(twenty)).toMatchObject({ p95Ms: 190 })
  })

  test('measure runs by wall clock and Scenarios by executed results', () => {
    const health = suiteHealthFrom([
      run(
        'run-1',
        [
          result('passed', { scenario: 'Fast', durationMs: 1_000 }),
          result('skipped', { scenario: 'Skipped', durationMs: 0 }),
        ],
        { durationMs: 5_000 },
      ),
      run(
        'run-2',
        [result('failed', { scenario: 'Slow', durationMs: 3_000 })],
        { startedAfterMs: 10_000, durationMs: 7_000 },
      ),
    ])

    expect(health.duration.run).toEqual({
      count: 2,
      medianMs: 6_000,
      p95Ms: 7_000,
    })
    expect(health.duration.scenario).toEqual({
      count: 2,
      medianMs: 2_000,
      p95Ms: 3_000,
    })
  })
})

describe('cache hit rate', () => {
  test('counts lookups only and reports every exclusion', () => {
    const health = suiteHealthFrom([
      run('run-1', [
        result('passed', {
          scenario: 'A',
          attempts: [{ state: 'passed', cacheOutcome: 'hit' }],
        }),
        result('passed', {
          scenario: 'B',
          attempts: [{ state: 'passed', cacheOutcome: 'partial-hit' }],
        }),
        result('passed', {
          scenario: 'C',
          attempts: [{ state: 'passed', cacheOutcome: 'miss' }],
        }),
        result('passed', {
          scenario: 'D',
          attempts: [
            { state: 'failed', cacheOutcome: 'fallback' },
            { state: 'passed', cacheOutcome: 'miss' },
          ],
        }),
        result('passed', {
          scenario: 'E',
          attempts: [{ state: 'passed', cacheOutcome: 'refresh' }],
        }),
        result('passed', {
          scenario: 'F',
          attempts: [
            {
              state: 'passed',
              cacheOutcome: 'uncacheable',
              cacheUncacheableReason: 'application-revision-missing',
            },
          ],
        }),
        result('passed', {
          scenario: 'G',
          attempts: [
            {
              state: 'passed',
              cacheOutcome: 'uncacheable',
              cacheUncacheableReason: 'application-revision-missing',
            },
          ],
        }),
        result('passed', {
          scenario: 'H',
          attempts: [
            {
              state: 'passed',
              cacheOutcome: 'uncacheable',
              cacheUncacheableReason: 'non-deterministic-action',
            },
          ],
        }),
        result('passed', { scenario: 'I' }),
      ]),
    ])

    expect(health.cache).toEqual({
      attempts: 10,
      lookups: 5,
      hits: 1,
      partialHits: 1,
      misses: 2,
      fallbacks: 1,
      refreshes: 1,
      uncacheable: 3,
      uncacheableReasons: [
        { reason: 'application-revision-missing', count: 2 },
        { reason: 'non-deterministic-action', count: 1 },
      ],
      notRecorded: 1,
    })
  })

  test('has no lookups when every run was Adaptive without an application revision', () => {
    const health = suiteHealthFrom([
      run('run-1', [
        result('passed', {
          attempts: [
            {
              state: 'passed',
              cacheOutcome: 'uncacheable',
              cacheUncacheableReason: 'application-revision-missing',
            },
          ],
        }),
      ]),
    ])

    expect(health.cache.lookups).toBe(0)
    expect(health.cache.hits).toBe(0)
    expect(health.cache.uncacheable).toBe(1)
  })
})

describe('inference count', () => {
  test('sums every attempt that records a count and keeps a recorded 0', () => {
    const health = suiteHealthFrom([
      run(
        'run-1',
        [
          result('passed', {
            scenario: 'Retried',
            attempts: [
              { state: 'failed', inferenceCount: 4 },
              { state: 'passed', inferenceCount: 3 },
            ],
          }),
          result('passed', {
            scenario: 'Replayed',
            attempts: [{ state: 'passed', inferenceCount: 0 }],
          }),
        ],
        { finishedAfterMs: 2 },
      ),
      run(
        'run-2',
        [
          result('passed', {
            scenario: 'Replayed',
            attempts: [{ state: 'passed', inferenceCount: 0 }],
          }),
        ],
        { finishedAfterMs: 3 },
      ),
      run('run-old', [result('passed', { scenario: 'Old' })], {
        finishedAfterMs: 1,
      }),
    ])

    expect(health.inference).toEqual({
      total: 7,
      recordedAttempts: 4,
      unrecordedAttempts: 1,
      recordedRuns: 2,
      unrecordedRuns: 1,
      perRunMean: 3.5,
    })
    expect(
      health.runs.map((entry) => [entry.id, entry.inferenceCount]),
    ).toEqual([
      ['run-2', 0],
      ['run-1', 7],
      ['run-old', undefined],
    ])
  })

  test('is absent, not 0, when no attempt records a count', () => {
    const health = suiteHealthFrom([run('run-old', [result('passed')])])

    expect(health.inference.total).toBeUndefined()
    expect(health.inference.perRunMean).toBeUndefined()
    expect(health.inference.recordedRuns).toBe(0)
    expect(health.cost).toEqual({ state: 'not-recorded' })
  })
})

describe('missing data', () => {
  test('reports every metric as missing when no run finished', () => {
    const health = suiteHealthFrom([
      run('run-live', [result('passed')], { finished: false }),
    ])

    expect(health.window.countedRuns).toBe(0)
    expect(health.results.executed).toBe(0)
    expect(health.runsPassed).toEqual({ count: 0, total: 0 })
    expect(health.duration.run).toEqual({ count: 0 })
    expect(health.duration.scenario).toEqual({ count: 0 })
    expect(health.cache.lookups).toBe(0)
    expect(health.inference.total).toBeUndefined()
    expect(health.runs).toEqual([])
    expect(health.scenarios).toEqual({
      slowest: [],
      flakiest: [],
      mostInferences: [],
    })
  })

  test('counts a run without results toward run duration only', () => {
    const health = suiteHealthFrom([
      run('run-empty', [], { state: 'cancelled', durationMs: 2_000 }),
    ])

    expect(health.window.countedRuns).toBe(1)
    expect(health.duration.run.count).toBe(1)
    expect(health.duration.scenario.count).toBe(0)
    expect(health.runsPassed.total).toBe(0)
  })
})

describe('window, filters, merged and imported runs', () => {
  test('folds shard runs into their merged run so results count once', () => {
    const shardOne = run('shard-1', [result('passed', { scenario: 'One' })], {
      shard: { index: 1, total: 2 },
      startedAfterMs: 0,
      finishedAfterMs: 4_000,
    })
    const shardTwo = run('shard-2', [result('failed', { scenario: 'Two' })], {
      shard: { index: 2, total: 2 },
      state: 'failed',
      startedAfterMs: 1_000,
      finishedAfterMs: 6_000,
    })
    const merged = run(
      'merged',
      [
        result('passed', { scenario: 'One' }),
        result('failed', { scenario: 'Two' }),
      ],
      {
        mergedFrom: ['shard-1', 'shard-2'],
        state: 'failed',
        startedAfterMs: 0,
        finishedAfterMs: 6_000,
      },
    )
    const unmergedShard = run(
      'lonely-shard',
      [result('passed', { scenario: 'Three' })],
      { shard: { index: 1, total: 3 }, finishedAfterMs: 1_000 },
    )

    const health = suiteHealthFrom([shardTwo, merged, shardOne, unmergedShard])

    expect(health.runs.map((entry) => entry.id)).toEqual([
      'merged',
      'lonely-shard',
    ])
    expect(health.results.total).toBe(3)
    expect(health.window).toMatchObject({
      countedRuns: 2,
      foldedShardRuns: 2,
      partialShardRuns: 1,
    })
    expect(health.runs[0]).toMatchObject({ mergedFromCount: 2 })
    expect(health.runs[1]).toMatchObject({ shard: { index: 1, total: 3 } })
  })

  test('keeps the newest finished runs and reports truncation', () => {
    const manifests = Array.from({ length: 12 }, (_, index) =>
      run(`run-${String(index).padStart(2, '0')}`, [result('passed')], {
        startedAfterMs: index * 1_000,
        durationMs: 500,
      }),
    )

    const health = suiteHealthFrom(manifests, { runs: 10 })

    expect(health.window).toMatchObject({
      size: 10,
      countedRuns: 10,
      truncated: true,
    })
    expect(health.runs[0]?.id).toBe('run-11')
    expect(health.runs.at(-1)?.id).toBe('run-02')
    expect(suiteHealthFrom(manifests, { runs: 20 }).window.truncated).toBe(
      false,
    )
  })

  test('excludes exploration and finding confirmation runs', () => {
    const suiteRun = run('run-suite', [result('passed')])
    const exploration = run('run-explore', [result('failed')], {
      startedAfterMs: 20_000,
    })
    exploration.exploration = { role: 'explore' }
    const confirmation = run('run-confirm', [result('failed')], {
      startedAfterMs: 40_000,
    })
    confirmation.exploration = {
      role: 'confirm',
      runId: 'run-explore',
      findingId: 'finding-1',
    }

    const health = suiteHealthFrom([suiteRun, exploration, confirmation])

    expect(health.runs.map((counted) => counted.id)).toEqual(['run-suite'])
    expect(health.window.countedRuns).toBe(1)
  })

  test('filters by suite and re-aggregates the run state for one target', () => {
    const manifests = [
      run(
        'run-smoke',
        [
          result('passed', { profile: 'chrome' }),
          result('failed', { profile: 'android' }),
        ],
        { suite: 'smoke', state: 'failed', finishedAfterMs: 2 },
      ),
      run('run-all', [result('failed', { profile: 'chrome' })], {
        state: 'failed',
        finishedAfterMs: 3,
      }),
      run('run-android', [result('passed', { profile: 'android' })], {
        suite: 'smoke',
        finishedAfterMs: 1,
      }),
    ]

    const smokeOnChrome = suiteHealthFrom(manifests, {
      suite: 'smoke',
      profile: 'chrome',
    })

    expect(smokeOnChrome.runs.map((entry) => entry.id)).toEqual(['run-smoke'])
    expect(smokeOnChrome.runs[0]?.state).toBe('passed')
    expect(smokeOnChrome.runsPassed).toEqual({ count: 1, total: 1 })
    expect(smokeOnChrome.results.total).toBe(1)
    expect(smokeOnChrome.window).toMatchObject({
      suite: 'smoke',
      profile: 'chrome',
    })
    expect(suiteHealthFrom(manifests, { suite: 'smoke' }).runsPassed).toEqual({
      count: 1,
      total: 2,
    })
  })
})

describe('revision filter', () => {
  const revisionA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
  const revisionB = 'b1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
  const manifests = [
    run('run-a-old', [result('failed')], {
      applicationRevision: revisionA,
      state: 'failed',
      finishedAfterMs: 1_000,
    }),
    run('run-b', [result('passed')], {
      applicationRevision: revisionB,
      finishedAfterMs: 2_000,
    }),
    run('run-none', [result('passed')], { finishedAfterMs: 3_000 }),
    run('run-a-new', [result('passed')], {
      applicationRevision: revisionA,
      finishedAfterMs: 4_000,
    }),
  ]

  test('counts only runs that recorded the revision', () => {
    const health = suiteHealthFrom(manifests, { revision: revisionA })

    expect(health.runs.map((entry) => entry.id)).toEqual([
      'run-a-new',
      'run-a-old',
    ])
    expect(health.runs[0]?.applicationRevision).toBe(revisionA)
    expect(health.results).toMatchObject({ executed: 2, passed: 1 })
    expect(health.runsPassed).toEqual({ count: 1, total: 2 })
    expect(health.window).toMatchObject({
      revision: revisionA,
      countedRuns: 2,
      truncated: false,
    })
  })

  test('excludes runs without a recorded revision while the filter is set', () => {
    const health = suiteHealthFrom(manifests, { revision: 'unknown' })

    expect(health.window.countedRuns).toBe(0)
    expect(health.results.executed).toBe(0)
    expect(health.runs).toEqual([])
    // The revision list still describes the window without the filter.
    expect(health.window.revisions.map((entry) => entry.revision)).toEqual([
      revisionA,
      revisionB,
    ])
  })

  test('lists revisions of the unfiltered window, newest first, with run counts', () => {
    const unfiltered = suiteHealthFrom(manifests)
    const filtered = suiteHealthFrom(manifests, { revision: revisionB })

    const expected = {
      revisions: [
        { revision: revisionA, runs: 2 },
        { revision: revisionB, runs: 1 },
      ],
      runsWithoutRevision: 1,
    }
    expect(unfiltered.window).toMatchObject(expected)
    expect(filtered.window).toMatchObject(expected)
    expect(filtered.runs.map((entry) => entry.id)).toEqual(['run-b'])
  })

  test('lists no revisions when no run records one', () => {
    const health = suiteHealthFrom([run('run-1', [result('passed')])])

    expect(health.window.revisions).toEqual([])
    expect(health.window.runsWithoutRevision).toBe(1)
  })

  test('uses the own revision of a merged run and still folds its shards', () => {
    const shardOne = run('shard-1', [result('passed', { scenario: 'One' })], {
      applicationRevision: revisionA,
      shard: { index: 1, total: 2 },
      finishedAfterMs: 4_000,
    })
    const shardTwo = run('shard-2', [result('passed', { scenario: 'Two' })], {
      applicationRevision: revisionA,
      shard: { index: 2, total: 2 },
      finishedAfterMs: 6_000,
    })
    const merged = run(
      'merged',
      [
        result('passed', { scenario: 'One' }),
        result('passed', { scenario: 'Two' }),
      ],
      {
        applicationRevision: revisionA,
        mergedFrom: ['shard-1', 'shard-2'],
        finishedAfterMs: 6_000,
      },
    )
    const other = run('other', [result('passed')], {
      applicationRevision: revisionB,
      finishedAfterMs: 7_000,
    })

    const health = suiteHealthFrom([shardOne, shardTwo, merged, other], {
      revision: revisionA,
    })

    expect(health.runs.map((entry) => entry.id)).toEqual(['merged'])
    expect(health.results.total).toBe(2)
    expect(health.window).toMatchObject({
      foldedShardRuns: 2,
      partialShardRuns: 0,
      revisions: [
        { revision: revisionB, runs: 1 },
        { revision: revisionA, runs: 1 },
      ],
    })
  })

  test('leaves every figure unchanged without the filter', () => {
    const health = suiteHealthFrom(manifests)
    const { revisions, runsWithoutRevision, ...window } = health.window

    expect(window).not.toHaveProperty('revision')
    expect(health.runs.map((entry) => entry.id)).toEqual([
      'run-a-new',
      'run-none',
      'run-b',
      'run-a-old',
    ])
    expect(health.results).toMatchObject({ executed: 4, passed: 3 })
    expect(revisions).toHaveLength(2)
    expect(runsWithoutRevision).toBe(1)
    expect(suiteHealthFrom(manifests, {})).toEqual(health)
  })
})

describe('per-Scenario rankings', () => {
  test('rank slowest, flakiest, and most inferences per Scenario and target', () => {
    const health = suiteHealthFrom([
      run(
        'run-1',
        [
          result('passed', { scenario: 'Slow', durationMs: 9_000 }),
          result('passed', {
            scenario: 'Flaky',
            durationMs: 1_000,
            attempts: [
              { state: 'failed', inferenceCount: 5 },
              { state: 'passed', inferenceCount: 5 },
            ],
          }),
          result('passed', {
            scenario: 'Slow',
            profile: 'android',
            durationMs: 4_000,
          }),
        ],
        { finishedAfterMs: 2 },
      ),
      run(
        'run-2',
        [
          result('passed', { scenario: 'Slow', durationMs: 7_000 }),
          result('passed', {
            scenario: 'Flaky',
            durationMs: 1_000,
            attempts: [{ state: 'passed', inferenceCount: 0 }],
          }),
          result('skipped', { scenario: 'Ignored', durationMs: 0 }),
        ],
        { finishedAfterMs: 3 },
      ),
    ])

    expect(
      health.scenarios.slowest.map((entry) => [
        entry.scenarioName,
        entry.profileId,
        entry.medianDurationMs,
      ]),
    ).toEqual([
      ['Slow', 'chrome', 8_000],
      ['Slow', 'android', 4_000],
      ['Flaky', 'chrome', 1_000],
    ])
    expect(health.scenarios.flakiest).toEqual([
      expect.objectContaining({
        scenarioName: 'Flaky',
        results: 2,
        executed: 2,
        flaky: 1,
      }),
    ])
    expect(health.scenarios.mostInferences).toEqual([
      expect.objectContaining({ scenarioName: 'Flaky', inferenceCount: 10 }),
    ])
  })
})

test('serializes through the published suite health schema', () => {
  const health = suiteHealthFrom([
    run('run-1', [
      result('passed', {
        attempts: [
          { state: 'failed', cacheOutcome: 'fallback', inferenceCount: 2 },
          { state: 'passed', cacheOutcome: 'hit', inferenceCount: 0 },
        ],
      }),
    ]),
  ])

  expect(suiteHealthSchema.parse(JSON.parse(JSON.stringify(health)))).toEqual(
    health,
  )
})

describe('loading from the Test run store', () => {
  const directories: string[] = []

  afterEach(async () => {
    await Promise.all(
      directories
        .splice(0)
        .map((directory) => rm(directory, { recursive: true, force: true })),
    )
  })

  function finishedScenario(
    scenarioId: string,
    state: TestResultState,
    inferenceCount?: number,
  ): RunEventPayload {
    const finished: ScenarioAttempt = attempt(1, { state })
    if (inferenceCount !== undefined) finished.inferenceCount = inferenceCount
    return {
      type: 'scenario-finished',
      specification: { name: 'Checkout', uri: 'features/checkout.feature' },
      scenario: { id: scenarioId, name: `Scenario ${scenarioId}` },
      executionTargetProfile: { id: 'chrome', adapter: 'web' },
      scope: {
        scenarioId,
        executionTargetProfileId: 'chrome',
        attempt: 1,
      },
      attempt: finished,
    }
  }

  async function seedRun(
    location: { root: string; pickleHome: string },
    entry: {
      id: string
      startedAt: number
      finishedAt: number
      results: RunEventPayload[]
      options?: {
        shard?: { index: number; total: number }
        mergedFrom?: string[]
        applicationRevision?: string
      }
      finished?: boolean
    },
  ) {
    let clock = entry.startedAt
    const store = openTestRunStore({
      ...location,
      createId: () => entry.id,
      now: () => new Date(base + clock),
    })
    const created = await store.create(entry.options)
    for (const payload of entry.results) await created.append(payload)
    clock = entry.finishedAt
    if (entry.finished !== false) await created.materialize()
  }

  test('reads finished runs newest first and folds a merged run that ties its last shard', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pickle-suite-health-root-'))
    const pickleHome = await mkdtemp(join(tmpdir(), 'pickle-suite-health-'))
    directories.push(root, pickleHome)
    const location = { root, pickleHome }
    await seedRun(location, {
      id: 'run-old',
      startedAt: 0,
      finishedAt: 1_000,
      results: [finishedScenario('one', 'failed')],
    })
    await seedRun(location, {
      id: 'shard-1',
      startedAt: 2_000,
      finishedAt: 3_000,
      results: [finishedScenario('one', 'passed', 2)],
      options: { shard: { index: 1, total: 2 } },
    })
    await seedRun(location, {
      id: 'shard-2',
      startedAt: 2_000,
      finishedAt: 4_000,
      results: [finishedScenario('two', 'passed', 0)],
      options: { shard: { index: 2, total: 2 } },
    })
    await seedRun(location, {
      id: 'run-merged',
      startedAt: 2_000,
      finishedAt: 4_000,
      results: [
        finishedScenario('one', 'passed', 2),
        finishedScenario('two', 'passed', 0),
      ],
      options: { mergedFrom: ['shard-1', 'shard-2'] },
    })
    await seedRun(location, {
      id: 'run-live',
      startedAt: 5_000,
      finishedAt: 5_000,
      results: [finishedScenario('one', 'failed')],
      finished: false,
    })
    const store = openTestRunStore(location)

    const health = await loadSuiteHealth(store, { runs: 10 })

    expect(health.runs.map((entry) => entry.id)).toEqual([
      'run-merged',
      'run-old',
    ])
    expect(health.window).toMatchObject({
      countedRuns: 2,
      foldedShardRuns: 2,
      partialShardRuns: 0,
      truncated: false,
    })
    expect(health.results).toMatchObject({ executed: 3, passed: 2 })
    // The store records a missing attempt count as 0 and a missing Cache
    // outcome as uncacheable, so current runs always record both.
    expect(health.inference).toMatchObject({
      total: 2,
      recordedRuns: 2,
      unrecordedRuns: 0,
    })
    expect(health.cache).toMatchObject({ uncacheable: 3, notRecorded: 0 })

    // Nine newer runs fill the window up to the tie between shard-2 and its
    // merged run; the loader must read the merged run too.
    for (let index = 0; index < 9; index++) {
      await seedRun(location, {
        id: `run-new-${index}`,
        startedAt: 10_000 + index * 1_000,
        finishedAt: 10_500 + index * 1_000,
        results: [finishedScenario('one', 'passed', 1)],
      })
    }

    const boundary = await loadSuiteHealth(store, { runs: 10 })

    expect(boundary.runs.map((entry) => entry.id).at(-1)).toBe('run-merged')
    expect(boundary.window).toMatchObject({
      countedRuns: 10,
      partialShardRuns: 0,
      truncated: true,
    })
  })

  test('reads the revision window and the unfiltered window for the revision list', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pickle-suite-health-root-'))
    const pickleHome = await mkdtemp(join(tmpdir(), 'pickle-suite-health-'))
    directories.push(root, pickleHome)
    const location = { root, pickleHome }
    for (let index = 0; index < 3; index++) {
      await seedRun(location, {
        id: `run-old-${index}`,
        startedAt: index * 1_000,
        finishedAt: index * 1_000 + 500,
        results: [finishedScenario('one', 'failed')],
        options: { applicationRevision: 'rev-old' },
      })
    }
    for (let index = 0; index < 10; index++) {
      await seedRun(location, {
        id: `run-new-${String(index).padStart(2, '0')}`,
        startedAt: 10_000 + index * 1_000,
        finishedAt: 10_500 + index * 1_000,
        results: [finishedScenario('one', 'passed')],
        options: index % 2 === 0 ? { applicationRevision: 'rev-new' } : {},
      })
    }
    const store = openTestRunStore(location)

    const unfiltered = await loadSuiteHealth(store, { runs: 10 })
    const oldRevision = await loadSuiteHealth(store, {
      runs: 10,
      revision: 'rev-old',
    })

    expect(unfiltered.window).toMatchObject({
      countedRuns: 10,
      truncated: true,
      revisions: [{ revision: 'rev-new', runs: 5 }],
      runsWithoutRevision: 5,
    })
    expect(unfiltered.window).not.toHaveProperty('revision')
    expect(oldRevision.runs.map((entry) => entry.id)).toEqual([
      'run-old-2',
      'run-old-1',
      'run-old-0',
    ])
    expect(oldRevision.results).toMatchObject({ executed: 3, passed: 0 })
    expect(oldRevision.window).toMatchObject({
      revision: 'rev-old',
      countedRuns: 3,
      truncated: false,
      revisions: [{ revision: 'rev-new', runs: 5 }],
      runsWithoutRevision: 5,
    })
    expect(
      suiteHealthSchema.parse(JSON.parse(JSON.stringify(oldRevision))),
    ).toEqual(oldRevision)
  })
})
