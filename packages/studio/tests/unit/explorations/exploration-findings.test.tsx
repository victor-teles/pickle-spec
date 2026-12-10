import type { TestRunManifest, TestStepResult } from '@pickle-spec/runner'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import type { StudioExploration } from '../../../src/features/explorations/exploration.contracts'
import { ExplorationFindings } from '../../../src/features/explorations/exploration-findings'
import {
  findingScreenshotPath,
  findingStatusView,
  proposalDraft,
  saveProposalDraft,
} from '../../../src/features/explorations/exploration-model'
import { RunDetail } from '../../../src/features/runs/run-detail'
import type { StudioRunSnapshot } from '../../../src/server/contracts'

const finding = {
  id: 'f1',
  title: 'Cart count is wrong after adding twice',
  severity: 'high' as const,
  expected: 'The cart shows 2 items',
  actual: 'The cart shows 1 item',
  url: 'http://127.0.0.1:4000/cart',
  stepsToReproduce: ['Open the shop', 'Add the notebook twice'],
  stepIndex: 1,
}

const exploration: StudioExploration = {
  runId: 'run-explore',
  profileId: 'web',
  record: {
    version: 1,
    goal: 'Buy a notebook',
    baseUrl: 'http://127.0.0.1:4000',
    stopReason: 'max-steps',
    maxSteps: 4,
    timeoutMs: 300_000,
    findings: [finding],
  },
  confirmations: [],
}

const startedAt = '2026-12-01T12:00:00.000Z'
const finishedAt = '2026-12-01T12:00:05.000Z'

function step(index: number, text: string, screenshot?: string) {
  const result: TestStepResult = {
    index,
    step: { keyword: 'When ', text, type: 'action' as const },
    state: 'passed' as const,
    resolvedActions: [{ description: text }],
    startedAt,
    finishedAt,
    durationMs: 5_000,
  }
  if (screenshot) {
    result.artifacts = [
      {
        kind: 'screenshot',
        path: screenshot,
        mediaType: 'image/png',
        name: `step-${index}.png`,
        capturedAt: finishedAt,
      },
    ]
  }
  return result
}

const manifest: TestRunManifest = {
  schemaVersion: 2,
  id: 'run-explore',
  startedAt,
  finishedAt,
  state: 'passed',
  exploration: { role: 'explore' },
  results: [
    {
      schemaVersion: 2,
      specification: { name: 'Exploration', uri: 'pickle:explore' },
      scenario: { id: 'explore-abc', name: 'Buy a notebook' },
      executionTargetProfile: { id: 'web' },
      state: 'passed',
      startedAt,
      finishedAt,
      durationMs: 5_000,
      attempts: [
        {
          attempt: 1,
          startedAt,
          finishedAt,
          durationMs: 5_000,
          state: 'passed',
          steps: [
            step(0, 'Open /'),
            step(1, 'Click Add to cart', '.pickle/runs/run-explore/step-1.png'),
          ],
          evidenceAvailability: [],
          exploration: exploration.record,
        },
      ],
    },
  ],
}

function renderFindings(value: StudioExploration, proposalsAvailable = true) {
  return renderToStaticMarkup(
    <ExplorationFindings
      api={async (_path, schema) => schema.parse(value)}
      manifest={manifest}
      exploration={value}
      existingUris={['features/checkout.feature']}
      proposalsAvailable={proposalsAvailable}
      runsBlocked={false}
      onConfirm={async () => {}}
      onOpenRun={() => {}}
    />,
  )
}

test('shows each finding with evidence, status, and a propose action', () => {
  const markup = renderFindings(exploration)
  expect(markup).toContain('Findings')
  expect(markup).toContain('Cart count is wrong after adding twice')
  expect(markup).toContain('high')
  expect(markup).toContain('Unconfirmed')
  expect(markup).toContain('The cart shows 2 items')
  expect(markup).toContain('The cart shows 1 item')
  expect(markup).toContain('Add the notebook twice')
  expect(markup).toContain('Reached the step limit')
  expect(markup).toContain('Screenshot at step 2')
  expect(markup).toContain(
    encodeURIComponent('.pickle/runs/run-explore/step-1.png'),
  )
  expect(markup).toContain('Propose Specification')
  expect(markup).toContain('Nothing is')
})

test('reports confirmation status and disables proposals without AI setup', () => {
  const confirmed = renderFindings({
    ...exploration,
    confirmations: [
      { findingId: 'f1', runId: 'run-confirm', status: 'confirmed' },
    ],
  })
  expect(confirmed).toContain('Confirmed')
  expect(confirmed).toContain('Open confirmation run run-confirm')

  const noAi = renderFindings(exploration, false)
  expect(noAi).toMatch(/<button[^>]*disabled=""[^>]*>Propose Specification/)
  expect(noAi).toContain('AI assistance is not configured')

  const empty = renderFindings({
    ...exploration,
    record: { ...exploration.record, findings: [] },
  })
  expect(empty).toContain('The explorer reported no findings.')
})

test('derives status labels, screenshots, and in-memory drafts', () => {
  expect(findingStatusView().label).toBe('Unconfirmed')
  expect(
    findingStatusView({ findingId: 'f1', runId: 'r', status: 'not-reproduced' })
      .label,
  ).toBe('Not reproduced')
  expect(
    findingStatusView({ findingId: 'f1', runId: 'r', status: 'inconclusive' })
      .label,
  ).toBe('Inconclusive')
  expect(findingScreenshotPath(manifest, finding)).toBe(
    '.pickle/runs/run-explore/step-1.png',
  )
  expect(findingScreenshotPath(manifest, { stepIndex: 0 })).toBeUndefined()

  expect(proposalDraft('run-explore', 'f1')).toBeUndefined()
  saveProposalDraft('run-explore', 'f1', {
    uri: 'features/cart.feature',
    diff: '+Feature: Cart',
    source: 'Feature: Cart\n',
  })
  expect(proposalDraft('run-explore', 'f1')?.uri).toBe('features/cart.feature')
  saveProposalDraft('run-explore', 'f1')
  expect(proposalDraft('run-explore', 'f1')).toBeUndefined()
})

function renderRunDetail(snapshot: StudioRunSnapshot) {
  return renderToStaticMarkup(
    <RunDetail
      api={async (_path, schema) => schema.parse(snapshot)}
      runId={snapshot.id}
      live={{
        specificationUri: 'pickle:explore',
        runId: snapshot.id,
        phase: 'finished',
        events: [],
        schedule: [],
        liveDiagnostics: [],
        liveViewports: new Map(),
        snapshot,
        connection: { kind: 'connected' },
        following: false,
        pinned: false,
      }}
      runsBlocked={false}
      onBack={() => {}}
      onCancel={() => {}}
      onOpenArtifact={() => {}}
      onRerun={async () => {}}
      onSelectLocation={() => {}}
      explorations={{
        existingUris: [],
        proposalsAvailable: true,
        onOpenRun: () => {},
      }}
    />,
  )
}

test('marks exploration and confirmation runs on the run page', () => {
  const explore = renderRunDetail({
    id: 'run-explore',
    events: [],
    manifest,
  })
  expect(explore).toContain('Exploration')
  expect(explore).toContain('exploration-findings-title')
  expect(explore).toMatch(/<button[^>]*disabled=""[^>]*>Rerun failures/)

  const confirm = renderRunDetail({
    id: 'run-confirm',
    events: [],
    manifest: {
      ...manifest,
      id: 'run-confirm',
      state: 'failed',
      exploration: {
        role: 'confirm',
        runId: 'run-explore',
        findingId: 'f1',
      },
      results: [],
    },
  })
  expect(confirm).toContain('Finding confirmation')
  expect(confirm).toContain('unsaved proposal for finding f1')
  expect(confirm).toContain('Open exploration run run-explore')
  expect(confirm).not.toContain('exploration-findings-title')
})
