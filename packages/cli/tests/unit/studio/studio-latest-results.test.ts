import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunEventPayload, TestResultState } from '@pickle-spec/runner'
import { openTestRunStore } from '@pickle-spec/runner'
import { afterEach, expect, test } from 'vitest'
import { loadLatestResults } from '../../../src/studio/studio-latest-results'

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

type FinishedScenario = {
  scenarioId: string
  profileId: string
  state: TestResultState
}

function scenarioFinished(input: FinishedScenario): RunEventPayload {
  return {
    type: 'scenario-finished',
    specification: { name: 'Home', uri: 'features/home.feature' },
    scenario: { id: input.scenarioId, name: `Scenario ${input.scenarioId}` },
    executionTargetProfile: { id: input.profileId, adapter: 'web' },
    scope: {
      scenarioId: input.scenarioId,
      executionTargetProfileId: input.profileId,
      attempt: 1,
    },
    attempt: {
      attempt: 1,
      startedAt: '2026-09-24T12:00:00.000Z',
      finishedAt: '2026-09-24T12:00:01.000Z',
      durationMs: 1_000,
      state: input.state,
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

async function projectWithRuns(
  runs: { id: string; finished: boolean; results: FinishedScenario[] }[],
) {
  const root = await mkdtemp(join(tmpdir(), 'pickle-latest-results-root-'))
  const pickleHome = await mkdtemp(join(tmpdir(), 'pickle-latest-results-'))
  directories.push(root, pickleHome)
  process.env.PICKLE_HOME = pickleHome
  let clock = Date.parse('2026-09-24T12:00:00.000Z')
  for (const run of runs) {
    const store = openTestRunStore({
      root,
      createId: () => run.id,
      now: () => new Date((clock += 60_000)),
    })
    const created = await store.create()
    for (const result of run.results) {
      await created.append(scenarioFinished(result))
    }
    if (run.finished) await created.materialize()
  }
  return root
}

test('keeps the newest finished result per Scenario and profile', async () => {
  const root = await projectWithRuns([
    {
      id: 'run-a',
      finished: true,
      results: [
        { scenarioId: 'one', profileId: 'chrome', state: 'passed' },
        { scenarioId: 'two', profileId: 'chrome', state: 'passed' },
      ],
    },
    {
      id: 'run-b',
      finished: true,
      results: [{ scenarioId: 'one', profileId: 'chrome', state: 'failed' }],
    },
    {
      id: 'run-c',
      finished: false,
      results: [{ scenarioId: 'two', profileId: 'chrome', state: 'failed' }],
    },
  ])

  const latest = await loadLatestResults(root)

  expect(
    latest.results
      .map((result) => [result.scenarioId, result.state, result.runId])
      .toSorted((left, right) => left.join().localeCompare(right.join())),
  ).toEqual([
    ['one', 'failed', 'run-b'],
    ['two', 'passed', 'run-a'],
  ])
  expect(latest).toMatchObject({ scannedRuns: 2, truncated: false })
})

test('reports truncation when finished runs exceed the scan bound', async () => {
  const root = await projectWithRuns([
    {
      id: 'run-a',
      finished: true,
      results: [{ scenarioId: 'old', profileId: 'chrome', state: 'passed' }],
    },
    {
      id: 'run-b',
      finished: true,
      results: [{ scenarioId: 'new', profileId: 'chrome', state: 'passed' }],
    },
  ])

  const latest = await loadLatestResults(root, { runLimit: 1 })

  expect(latest.results.map((result) => result.scenarioId)).toEqual(['new'])
  expect(latest).toMatchObject({ scannedRuns: 1, truncated: true })
})
