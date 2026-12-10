import { expect, test } from 'vitest'
import {
  barWidthPercent,
  missingValue,
  percentLabel,
  shortRevision,
  suiteHealthEmptyMessage,
  suiteHealthRevisionOptions,
  suiteHealthTiles,
  suiteHealthWindowSummary,
} from '../../../src/features/health/suite-health-model'
import { suiteHealthPath } from '../../../src/features/health/use-suite-health'
import { measuredHealth, unmeasuredHealth } from './suite-health-fixtures'

function tile(id: string, tiles: ReturnType<typeof suiteHealthTiles>) {
  const found = tiles.find((candidate) => candidate.id === id)
  if (!found) throw new Error(`Missing tile ${id}`)
  return found
}

test('every measured figure names its numerator and denominator', () => {
  const tiles = suiteHealthTiles(measuredHealth())

  expect(tiles.map((entry) => entry.id)).toEqual([
    'pass-rate',
    'flake-rate',
    'run-duration',
    'scenario-duration',
    'cache-hit-rate',
    'inferences',
    'cost',
  ])
  expect(tile('pass-rate', tiles)).toMatchObject({
    value: '75.0%',
    detail: '9 of 12 executed Test results passed',
    note: 'Runs passed: 2 of 3 runs · Not counted: 1 skipped, 1 cancelled',
    missing: false,
  })
  expect(tile('flake-rate', tiles)).toMatchObject({
    value: '8.3%',
    detail: '1 of 12 executed Test results passed only after a retry',
  })
  expect(tile('run-duration', tiles)).toMatchObject({
    value: '12.0 s median',
    detail: 'p95 18.5 s · 4 runs',
  })
  expect(tile('scenario-duration', tiles)).toMatchObject({
    value: '1.2 s median',
    detail: 'p95 4.1 s · 12 executed Test results',
  })
  expect(tile('cache-hit-rate', tiles)).toMatchObject({
    value: '62.5%',
    detail: '5 of 8 cache lookups replayed completely · 1 partial',
    note: 'Not counted: 1 cache refresh, 5 not cacheable (3 no application revision, 2 without a recorded reason), 1 attempt without a Cache outcome',
  })
  expect(tile('inferences', tiles)).toMatchObject({
    value: '30',
    detail: '7.5 per run · 4 runs, all attempts',
    note: undefined,
  })
  expect(tile('cost', tiles)).toMatchObject({
    value: missingValue,
    missing: true,
  })
})

test('shows missing data as missing with a reason, never as 0', () => {
  const tiles = suiteHealthTiles(unmeasuredHealth())

  for (const entry of tiles) {
    expect(entry.value).toBe(missingValue)
    expect(entry.missing).toBe(true)
    expect(entry.value).not.toMatch(/^0/)
  }
  expect(tile('pass-rate', tiles).detail).toBe(
    'No executed Test results in this window.',
  )
  expect(tile('pass-rate', tiles).note).toBe('Not counted: 1 cancelled')
  expect(tile('run-duration', tiles).detail).toBe(
    'No finished Test runs in this window.',
  )
  expect(tile('cache-hit-rate', tiles)).toMatchObject({
    detail: 'No attempt looked up the Execution cache in this window.',
    note: 'Not counted: 1 attempt without a Cache outcome',
  })
  expect(tile('inferences', tiles).detail).toBe(
    'No attempt in this window recorded an inference count.',
  )
  expect(tile('cost', tiles).detail).toContain('Not recorded')
})

test('a recorded zero is a real value', () => {
  const health = measuredHealth()
  health.inference = {
    total: 0,
    recordedAttempts: 3,
    unrecordedAttempts: 0,
    recordedRuns: 2,
    unrecordedRuns: 1,
    perRunMean: 0,
  }
  health.cache = { ...health.cache, lookups: 4, hits: 0 }

  const tiles = suiteHealthTiles(health)

  expect(tile('inferences', tiles)).toMatchObject({
    value: '0',
    missing: false,
    note: 'Not counted: 1 run without a recorded count',
  })
  expect(tile('cache-hit-rate', tiles)).toMatchObject({
    value: '0.0%',
    missing: false,
  })
})

test('percentages need a denominator', () => {
  expect(percentLabel({ count: 0, total: 0 })).toBe(missingValue)
  expect(percentLabel({ count: 1, total: 3 })).toBe('33.3%')
  expect(percentLabel({ count: 3, total: 3 })).toBe('100.0%')
})

test('describes the window, its filters, and folded shard runs', () => {
  const health = measuredHealth()
  expect(suiteHealthWindowSummary(health)).toBe(
    '4 finished Test runs, all in history · 2 shard runs counted through their merged run.',
  )
  health.window = {
    ...health.window,
    suite: 'smoke',
    profile: 'chrome',
    truncated: true,
    foldedShardRuns: 0,
    partialShardRuns: 1,
  }
  expect(suiteHealthWindowSummary(health)).toBe(
    'Newest 4 finished Test runs (suite smoke · target chrome); older runs are not counted · 1 run is a single shard without a merged run.',
  )
})

test('explains an empty window with and without filters', () => {
  expect(suiteHealthEmptyMessage({})).toContain(
    'appears after the first Test run finishes',
  )
  expect(suiteHealthEmptyMessage({ suite: 'smoke' })).toContain(
    'No finished Test runs match this suite and target',
  )
})

test('builds the API path and bar widths', () => {
  expect(suiteHealthPath({})).toBe('/api/history/health?runs=20')
  expect(
    suiteHealthPath({ runs: 50, suite: 'smoke tests', profile: 'chrome' }),
  ).toBe('/api/history/health?runs=50&suite=smoke+tests&profile=chrome')
  expect(barWidthPercent(50, 100)).toBe(50)
  expect(barWidthPercent(0, 100)).toBe(2)
  expect(barWidthPercent(0, 0)).toBe(0)
})

test('shortens commit hashes and lists revisions of the window', () => {
  const commit = '3f9c2a17b8e4d6051c2a9e7f4b3d8a6c5e1f0b92'
  expect(shortRevision(commit)).toBe('3f9c2a1')
  expect(shortRevision('release-2026.11')).toBe('release-2026.11')
  expect(shortRevision('abc123')).toBe('abc123')

  expect(suiteHealthRevisionOptions(measuredHealth())).toEqual([
    { value: commit, label: '3f9c2a1' },
    { value: 'release-2026.11', label: 'release-2026.11' },
  ])
  // A selected revision that left the window stays nameable.
  expect(
    suiteHealthRevisionOptions(unmeasuredHealth(), 'release-2026.10'),
  ).toEqual([{ value: 'release-2026.10', label: 'release-2026.10' }])
  expect(suiteHealthRevisionOptions(unmeasuredHealth())).toEqual([])
  expect(suiteHealthRevisionOptions()).toEqual([])
})

test('names the revision filter in the window summary, empty state, and API path', () => {
  const commit = '3f9c2a17b8e4d6051c2a9e7f4b3d8a6c5e1f0b92'
  const health = measuredHealth()
  health.window = { ...health.window, revision: commit, foldedShardRuns: 0 }

  expect(suiteHealthWindowSummary(health)).toBe(
    '4 finished Test runs (revision 3f9c2a1), all in history.',
  )
  expect(suiteHealthEmptyMessage({ revision: commit })).toBe(
    'No finished Test run recorded revision 3f9c2a1 with this suite and target. Choose another revision or filter.',
  )
  expect(suiteHealthPath({ runs: 10, revision: commit })).toBe(
    `/api/history/health?runs=10&revision=${commit}`,
  )
})
