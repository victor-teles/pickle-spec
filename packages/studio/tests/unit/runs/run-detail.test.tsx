import type { ScenarioAttempt, TestResult } from '@pickle-spec/runner'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, test, vi } from 'vitest'
import { studioRunSnapshotSchema } from '../../../src/features/runs/run.schemas'
import { studioApi } from '../../../src/lib/studio-api'
import type { LiveResultInspection } from '../../../src/features/runs/result/live-result-inspection'
import { RunDetail } from '../../../src/features/runs/run-detail'
import type { StudioRunSnapshot } from '../../../src/server/contracts'

afterEach(() => vi.unstubAllGlobals())

test('validates fetched run snapshots before exposing them to the run page', async () => {
  const fetchSnapshot = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ id: 'run-42', events: [] }))
    .mockResolvedValueOnce(Response.json({ id: 'run-42', events: 'invalid' }))
    .mockResolvedValueOnce(new Response('Run unavailable', { status: 404 }))
  vi.stubGlobal('fetch', fetchSnapshot)
  await expect(
    studioApi('/api/runs/run-42', studioRunSnapshotSchema),
  ).resolves.toEqual({ id: 'run-42', events: [] })
  await expect(
    studioApi('/api/runs/run-42', studioRunSnapshotSchema),
  ).rejects.toThrow('events')
  await expect(
    studioApi('/api/runs/run-42', studioRunSnapshotSchema),
  ).rejects.toThrow('Run unavailable')
})

function attempt(number: number, state: 'passed' | 'failed'): ScenarioAttempt {
  return {
    attempt: number,
    startedAt: '2026-08-30T12:00:00.000Z',
    finishedAt: '2026-08-30T12:00:01.000Z',
    durationMs: 1_000,
    state,
    steps: [],
    evidenceAvailability: [],
  }
}

function result(name: string, state: 'passed' | 'failed'): TestResult {
  const scenarioAttempt = attempt(1, state)
  return {
    schemaVersion: 2,
    specification: {
      name: 'Checkout',
      uri: 'features/checkout.feature',
    },
    scenario: { id: `scenario-${state}`, name },
    executionTargetProfile: { id: 'chrome' },
    state,
    startedAt: scenarioAttempt.startedAt,
    finishedAt: scenarioAttempt.finishedAt,
    durationMs: scenarioAttempt.durationMs,
    attempts: [scenarioAttempt],
  }
}

const snapshot: StudioRunSnapshot = {
  id: 'run-42',
  events: [],
  manifest: {
    schemaVersion: 2,
    id: 'run-42',
    startedAt: '2026-08-30T12:00:00.000Z',
    finishedAt: '2026-08-30T12:00:02.000Z',
    state: 'failed',
    results: [
      result('Complete a purchase', 'passed'),
      result('Pay for the order', 'failed'),
    ],
  },
}

const live: LiveResultInspection = {
  specificationUri: 'features/checkout.feature',
  runId: 'run-42',
  phase: 'finished',
  events: [],
  schedule: [],
  liveDiagnostics: [],
  liveViewports: new Map(),
  snapshot,
  connection: { kind: 'connected' },
  following: false,
  pinned: false,
}

test('lists results failures first and explains the selected failure without changing tabs', () => {
  const markup = renderToStaticMarkup(
    <RunDetail
      api={async (_path, schema) => schema.parse(snapshot)}
      runId="run-42"
      live={live}
      runsBlocked={false}
      onBack={() => {}}
      onCancel={() => {}}
      onOpenArtifact={() => {}}
      onRerun={async () => {}}
      onSelectLocation={() => {}}
    />,
  )

  expect(markup).toContain('Test run run-42')
  expect(markup).toContain('Download report')
  expect(markup).toContain('Rerun failures')
  expect(markup).not.toContain('id="run-attempt-select"')
  expect(markup).toContain('aria-label="Test results"')
  const failedRow = markup.indexOf(
    'Pay for the order · chrome · Attempt 1 · failed',
  )
  const passedRow = markup.indexOf(
    'Complete a purchase · chrome · Attempt 1 · passed',
  )
  expect(failedRow).toBeGreaterThan(-1)
  expect(passedRow).toBeGreaterThan(failedRow)
  expect(markup).toContain('Cache outcome')
  expect(markup).toContain('Pay for the order · chrome')
  expect(markup).toContain('Rerun selected result')
  expect(markup).toContain('Why it failed')
  expect(markup).toContain('What does this mean?')
})

test('offers Pause after step beside Cancel only while the run is running', () => {
  const render = (inspection: LiveResultInspection) =>
    renderToStaticMarkup(
      <RunDetail
        api={async (_path, schema) => schema.parse(snapshot)}
        runId="run-42"
        live={inspection}
        runsBlocked={true}
        onBack={() => {}}
        onCancel={() => {}}
        onPause={() => {}}
        onResume={() => {}}
        onOpenArtifact={() => {}}
        onRerun={async () => {}}
        onSelectLocation={() => {}}
      />,
    )
  const running = render({
    ...live,
    phase: 'running',
    pause: { paused: true, waitingSteps: 1 },
  })
  expect(running).toContain('Resume test run')
  expect(running).toContain('Paused before the next step')
  expect(running).toContain('Cancel Test run')
  expect(running.indexOf('Resume test run')).toBeLessThan(
    running.indexOf('Cancel Test run'),
  )

  const finished = render(live)
  expect(finished).not.toContain('Pause after step')
  expect(finished).not.toContain('Resume test run')
})
