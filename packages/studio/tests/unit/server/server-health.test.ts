import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  loadSuiteHealth,
  openTestRunStore,
  type RunEventPayload,
  type ScenarioAttempt,
  type TestRunStore,
} from '@pickle-spec/runner'
import { suiteHealthSchema } from '@pickle-spec/runner/schemas'
import { afterEach, expect, test } from 'vitest'
import type { StudioHistoryGateway } from '../../../src/server/contracts'
import { startStudio } from '../../../src/server/server'

const directories: string[] = []
const servers: Array<{ stop(): void }> = []

afterEach(async () => {
  for (const server of servers.splice(0)) server.stop()
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

const base = Date.parse('2026-11-10T09:00:00.000Z')
const firstRevision = '9d3b7e21c0a4f5866b1e2d3c4a5b6c7d8e9f0a1b'

type SeededAttempt = Pick<
  ScenarioAttempt,
  'state' | 'cacheOutcome' | 'cacheUncacheableReason' | 'inferenceCount'
>

function finished(
  scenarioId: string,
  profileId: string,
  attempts: SeededAttempt[],
): RunEventPayload[] {
  return attempts.map((attempt, index) => ({
    type: 'scenario-finished',
    specification: { name: 'Checkout', uri: 'features/checkout.feature' },
    scenario: { id: scenarioId, name: `Scenario ${scenarioId}` },
    executionTargetProfile: { id: profileId, adapter: 'web' },
    scope: {
      scenarioId,
      executionTargetProfileId: profileId,
      attempt: index + 1,
    },
    attempt: {
      attempt: index + 1,
      startedAt: new Date(base).toISOString(),
      finishedAt: new Date(base + 2_000).toISOString(),
      durationMs: 2_000,
      steps: [],
      evidenceAvailability: [
        { kind: 'screenshot', state: 'not-requested' },
        { kind: 'trace', state: 'not-requested' },
        { kind: 'recording', state: 'not-supported' },
        { kind: 'device-log', state: 'not-supported' },
        { kind: 'diagnostics', state: 'not-requested' },
      ],
      ...attempt,
    },
  }))
}

async function seededHistory(): Promise<TestRunStore> {
  const root = await mkdtemp(join(tmpdir(), 'pickle-studio-health-root-'))
  const pickleHome = await mkdtemp(join(tmpdir(), 'pickle-studio-health-'))
  directories.push(root, pickleHome)
  const runs: Array<{
    id: string
    suite?: string
    applicationRevision?: string
    events: RunEventPayload[]
  }> = [
    {
      id: 'run-1',
      suite: 'smoke',
      applicationRevision: firstRevision,
      events: [
        ...finished('pay', 'chrome', [
          { state: 'failed', cacheOutcome: 'fallback', inferenceCount: 3 },
          { state: 'passed', cacheOutcome: 'miss', inferenceCount: 4 },
        ]),
        ...finished('browse', 'chrome', [
          { state: 'passed', cacheOutcome: 'hit', inferenceCount: 0 },
        ]),
        ...finished('pay', 'android', [{ state: 'failed', inferenceCount: 6 }]),
      ],
    },
    {
      id: 'run-2',
      suite: 'smoke',
      events: [
        ...finished('pay', 'chrome', [
          { state: 'passed', cacheOutcome: 'hit', inferenceCount: 0 },
        ]),
        ...finished('browse', 'chrome', [
          {
            state: 'skipped',
            cacheOutcome: 'uncacheable',
            cacheUncacheableReason: 'application-revision-missing',
          },
        ]),
      ],
    },
  ]
  let clock = base
  for (const run of runs) {
    const store = openTestRunStore({
      root,
      pickleHome,
      createId: () => run.id,
      now: () => new Date((clock += 60_000)),
    })
    const created = await store.create({
      suite: run.suite,
      applicationRevision: run.applicationRevision,
    })
    for (const event of run.events) await created.append(event)
    await created.materialize()
  }
  return openTestRunStore({ root, pickleHome })
}

function historyGateway(
  health?: StudioHistoryGateway['health'],
): StudioHistoryGateway {
  return {
    health,
    async latestResults() {
      return { results: [], scannedRuns: 0, truncated: false }
    },
    async list() {
      return {
        runs: [],
        retention: {},
        storage: {
          totalBytes: 0,
          warningThresholdBytes: 1,
          warning: false,
          pinnedRunIds: [],
        },
      }
    },
    async compare() {
      throw new Error('not used')
    },
    async importArchive() {
      throw new Error('not used')
    },
    async exportReport() {
      throw new Error('not used')
    },
    async deleteEligible() {
      return { removed: [], beforeBytes: 0, afterBytes: 0 }
    },
    async pin() {},
    async unpin() {},
  }
}

async function studioWith(history: StudioHistoryGateway) {
  const root = await mkdtemp(join(tmpdir(), 'pickle-studio-health-project-'))
  directories.push(root)
  const server = await startStudio({
    project: {
      name: 'Health test',
      root,
      profiles: ['chrome', 'android'],
      suites: ['smoke'],
      specifications: [],
    },
    gateway: {
      async start() {
        throw new Error('not used')
      },
      async snapshot(id) {
        return { id, events: [] }
      },
      async cancel() {},
    },
    history,
    token: 'health-token',
  })
  servers.push(server)
  const origin = new URL(server.url).origin
  return (path: string) =>
    fetch(`${origin}${path}`, {
      headers: { Authorization: 'Bearer health-token' },
    })
}

test('serves suite health measured from persisted Test runs', async () => {
  const store = await seededHistory()
  const request = await studioWith(
    historyGateway((query) => loadSuiteHealth(store, query)),
  )

  const response = await request('/api/history/health?runs=10')
  expect(response.status).toBe(200)
  const health = suiteHealthSchema.parse(await response.json())

  expect(health.window).toMatchObject({ size: 10, countedRuns: 2 })
  expect(health.runs.map((run) => run.id)).toEqual(['run-2', 'run-1'])
  expect(health.results).toMatchObject({
    total: 5,
    executed: 4,
    passed: 3,
    failed: 1,
    skipped: 1,
    flaky: 1,
  })
  expect(health.runsPassed).toEqual({ count: 1, total: 2 })
  expect(health.cache).toMatchObject({
    lookups: 4,
    hits: 2,
    misses: 1,
    fallbacks: 1,
    uncacheableReasons: [{ reason: 'application-revision-missing', count: 1 }],
  })
  expect(health.inference).toMatchObject({ total: 13, recordedRuns: 2 })
  expect(health.cost).toEqual({ state: 'not-recorded' })

  const chrome = suiteHealthSchema.parse(
    await (
      await request('/api/history/health?profile=chrome&suite=smoke')
    ).json(),
  )
  expect(chrome.window).toMatchObject({
    size: 20,
    suite: 'smoke',
    profile: 'chrome',
  })
  expect(chrome.results).toMatchObject({ total: 4, executed: 3, passed: 3 })
  expect(chrome.runsPassed).toEqual({ count: 2, total: 2 })
  expect(chrome.inference.total).toBe(7)

  const otherSuite = suiteHealthSchema.parse(
    await (await request('/api/history/health?suite=nightly')).json(),
  )
  expect(otherSuite.window.countedRuns).toBe(0)
  expect(otherSuite.duration.run).toEqual({ count: 0 })
})

test('rejects an unsupported window and reports a gateway without suite health', async () => {
  const store = await seededHistory()
  const request = await studioWith(
    historyGateway((query) => loadSuiteHealth(store, query)),
  )
  const invalid = await request('/api/history/health?runs=7')
  expect(invalid.status).toBe(400)
  expect(await invalid.text()).toContain('10, 20, or 50')

  const unavailable = await (
    await studioWith(historyGateway())
  )('/api/history/health')
  expect(unavailable.status).toBe(501)
  expect(await unavailable.text()).toContain('Suite health is unavailable')
})

test('filters suite health by application revision', async () => {
  const store = await seededHistory()
  const request = await studioWith(
    historyGateway((query) => loadSuiteHealth(store, query)),
  )

  const unfiltered = suiteHealthSchema.parse(
    await (await request('/api/history/health')).json(),
  )
  expect(unfiltered.window).not.toHaveProperty('revision')
  expect(unfiltered.window).toMatchObject({
    countedRuns: 2,
    revisions: [{ revision: firstRevision, runs: 1 }],
    runsWithoutRevision: 1,
  })

  const response = await request(
    `/api/history/health?runs=10&revision=${firstRevision}`,
  )
  expect(response.status).toBe(200)
  const filtered = suiteHealthSchema.parse(await response.json())
  // run-2 recorded no revision, so the filter excludes it.
  expect(filtered.runs.map((run) => run.id)).toEqual(['run-1'])
  expect(filtered.runs[0]?.applicationRevision).toBe(firstRevision)
  expect(filtered.window).toMatchObject({
    size: 10,
    revision: firstRevision,
    countedRuns: 1,
    revisions: [{ revision: firstRevision, runs: 1 }],
  })
  expect(filtered.results).toMatchObject({ total: 3, executed: 3 })

  const unknown = suiteHealthSchema.parse(
    await (await request('/api/history/health?revision=unknown')).json(),
  )
  expect(unknown.window.countedRuns).toBe(0)

  // An empty value means no filter, like suite and profile.
  const empty = suiteHealthSchema.parse(
    await (await request('/api/history/health?revision=')).json(),
  )
  expect(empty).toEqual(unfiltered)
})
