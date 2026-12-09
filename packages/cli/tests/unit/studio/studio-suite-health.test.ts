import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunEventPayload, TestResultState } from '@pickle-spec/runner'
import { openTestRunStore } from '@pickle-spec/runner'
import { afterEach, expect, test } from 'vitest'
import { createStudioHistoryGateway } from '../../../src/studio/studio-history'

const directories: string[] = []
const originalPickleHome = process.env.PICKLE_HOME

afterEach(async () => {
  if (originalPickleHome === undefined) delete process.env.PICKLE_HOME
  else process.env.PICKLE_HOME = originalPickleHome
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

function scenarioFinished(
  scenarioId: string,
  state: TestResultState,
): RunEventPayload {
  return {
    type: 'scenario-finished',
    specification: { name: 'Home', uri: 'features/home.feature' },
    scenario: { id: scenarioId, name: `Scenario ${scenarioId}` },
    executionTargetProfile: { id: 'chrome', adapter: 'web' },
    scope: { scenarioId, executionTargetProfileId: 'chrome', attempt: 1 },
    attempt: {
      attempt: 1,
      startedAt: '2026-11-20T12:00:00.000Z',
      finishedAt: '2026-11-20T12:00:01.000Z',
      durationMs: 1_000,
      state,
      steps: [],
      evidenceAvailability: [
        { kind: 'screenshot', state: 'not-requested' },
        { kind: 'trace', state: 'not-requested' },
        { kind: 'recording', state: 'not-supported' },
        { kind: 'device-log', state: 'not-supported' },
        { kind: 'diagnostics', state: 'not-requested' },
      ],
    },
  }
}

test('the Studio history gateway measures suite health from local history', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pickle-suite-health-root-'))
  const pickleHome = await mkdtemp(join(tmpdir(), 'pickle-suite-health-home-'))
  directories.push(root, pickleHome)
  process.env.PICKLE_HOME = pickleHome
  let clock = Date.parse('2026-11-20T12:00:00.000Z')
  const runs = [
    { id: 'run-a', suite: 'smoke', state: 'failed' as const },
    { id: 'run-b', suite: 'smoke', state: 'passed' as const },
    { id: 'run-c', suite: undefined, state: 'passed' as const },
  ]
  for (const run of runs) {
    const store = openTestRunStore({
      root,
      createId: () => run.id,
      now: () => new Date((clock += 60_000)),
    })
    const created = await store.create({ suite: run.suite })
    await created.append(scenarioFinished('home', run.state))
    await created.materialize()
  }
  const gateway = createStudioHistoryGateway(root, async () => ({}))

  const all = await gateway.health?.({})
  const smoke = await gateway.health?.({ suite: 'smoke', runs: 10 })

  expect(all?.window).toMatchObject({ size: 20, countedRuns: 3 })
  expect(all?.results).toMatchObject({ executed: 3, passed: 2 })
  expect(smoke?.runs.map((run) => run.id)).toEqual(['run-b', 'run-a'])
  expect(smoke?.runsPassed).toEqual({ count: 1, total: 2 })
  // The store records every attempt's inference count, so a run without
  // model use reads 0 rather than missing.
  expect(smoke?.inference).toMatchObject({ total: 0, recordedRuns: 2 })
})
