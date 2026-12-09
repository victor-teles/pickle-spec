import type {
  ExecutionCacheKey,
  RunEvent,
  ScenarioAttempt,
  TestResult,
  TestStepResult,
} from '@pickle-spec/runner'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { failureSummary } from '../../../../src/features/runs/result/failure-summary'
import { projectReplayDivergenceExplanation } from '../../../../src/features/runs/result/replay-divergence'
import { ReplayDivergenceExplainer } from '../../../../src/features/runs/result/replay-divergence-explainer'
import { ResultOverview } from '../../../../src/features/runs/result/result-evidence-panels'
import { WhyItFailed } from '../../../../src/features/runs/result/why-it-failed'

const cacheKey: ExecutionCacheKey = {
  projectKey: 'project-1',
  scenarioId: 'pay',
  scenarioRevision: 'revision-1',
  executionTargetProfileId: 'chrome',
  targetConfigurationFingerprint: 'target-1',
  applicationRevision: 'application-1',
  adapterKind: 'web',
  adapterCacheSchemaVersion: '1',
}

function step(
  index: number,
  keyword: string,
  text: string,
  state: TestStepResult['state'] = 'passed',
): TestStepResult {
  return {
    index,
    startedAt: '2026-08-30T12:00:00.000Z',
    finishedAt: '2026-08-30T12:00:00.500Z',
    durationMs: 500,
    step: {
      keyword,
      text,
      type: keyword.trim() === 'Then' ? 'outcome' : 'action',
    },
    state,
    resolvedActions: [],
  }
}

const shop = step(0, 'Given ', 'I am on the shop')
const cart = step(1, 'When ', 'I click the cart button')
const steps = [
  shop,
  cart,
  step(2, 'And ', 'I click the checkout button'),
  step(3, 'And ', 'I click the pay button'),
  step(4, 'Then ', 'the receipt is visible'),
]

function attempt(extra: Partial<ScenarioAttempt>): ScenarioAttempt {
  return {
    attempt: 1,
    startedAt: '2026-08-30T12:00:00.000Z',
    finishedAt: '2026-08-30T12:00:01.000Z',
    durationMs: 1_000,
    state: 'passed',
    steps,
    evidenceAvailability: [],
    ...extra,
  }
}

function result(attempts: ScenarioAttempt[]): TestResult {
  const last = attempts.at(-1)
  if (!last) throw new Error('A result needs an attempt')
  return {
    schemaVersion: 2,
    specification: { name: 'Checkout', uri: 'features/checkout.feature' },
    scenario: { id: 'pay', name: 'Pay for the order' },
    executionTargetProfile: { id: 'chrome' },
    state: last.state,
    startedAt: last.startedAt,
    finishedAt: last.finishedAt,
    durationMs: last.durationMs,
    attempts,
  }
}

function event(
  sequence: number,
  type: 'replay-diverged' | 'adaptive-fallback-started',
): RunEvent {
  const base = {
    schemaVersion: 2 as const,
    sequence,
    occurredAt: '2026-08-30T12:00:00.000Z',
    cacheKey,
    scope: {
      scenarioId: 'pay',
      executionTargetProfileId: 'chrome',
      attempt: 1,
    },
  }
  return type === 'replay-diverged'
    ? { ...base, type, reason: 'target-not-found' }
    : { ...base, type }
}

const repaired = attempt({
  executionMode: 'adaptive',
  cacheOutcome: 'partial-hit',
  prefixStepCount: 2,
  inferenceCount: 3,
  cacheWrite: 'unconfirmed',
  replayStop: { reason: 'target-not-found', stepIndex: 2, handoff: 'resumed' },
  repair: {
    steps: [
      {
        index: 2,
        cached: ['Click #checkout'],
        repaired: ['Click #checkout-v2'],
      },
    ],
  },
})

test('projects the stop reason, cache write, and repair for review', () => {
  const explanation = projectReplayDivergenceExplanation({
    events: [
      event(1, 'replay-diverged'),
      event(2, 'adaptive-fallback-started'),
    ],
    result: result([repaired]),
    selectedAttemptNumber: 1,
  })

  expect(explanation).toMatchObject({
    divergence: { stepIndex: 2, stepText: 'And I click the checkout button' },
    sealedPrefix: { stepCount: 2 },
    fallback: { kind: 'continued-same-attempt', attempt: 1 },
    reason: 'target-not-found',
    cacheWrite: 'unconfirmed',
    repair: repaired.repair,
  })
})

test('shows the reason and the repair diff with review guidance', () => {
  const explanation = projectReplayDivergenceExplanation({
    events: [
      event(1, 'replay-diverged'),
      event(2, 'adaptive-fallback-started'),
    ],
    result: result([repaired]),
    selectedAttemptNumber: 1,
  })
  if (!explanation) throw new Error('Expected an explanation')

  const markup = renderToStaticMarkup(
    <ReplayDivergenceExplainer explanation={explanation} />,
  )

  expect(markup).toContain('Reason: Cached target not found')
  expect(markup).toContain('(target-not-found)')
  expect(markup).toContain('Repair needs review')
  expect(markup).toContain('The cached path was not replaced.')
  expect(markup).toContain('pickle run --refresh-cache')
  expect(markup).toContain('Step 3')
  expect(markup).toContain('− Click #checkout')
  expect(markup).toContain('+ Click #checkout-v2')
  expect(markup).toContain('About Cache write')
})

test('says a failing repair kept the cached path', () => {
  const markup = renderToStaticMarkup(
    <ReplayDivergenceExplainer
      explanation={{
        divergence: { attempt: 1, stepIndex: 2, stepText: 'And I pay' },
        sealedPrefix: { stepCount: 2 },
        fallback: { kind: 'continued-same-attempt', attempt: 1 },
        reason: 'action-failed',
        cacheWrite: 'kept',
      }}
    />,
  )

  expect(markup).toContain('Reason: Cached action failed')
  expect(markup).toContain('Kept as it was')
  expect(markup).toContain('the cached path was not changed')
  expect(markup).not.toContain('Repair needs review')
})

test('shows where Replay stopped in the attempt overview', () => {
  const markup = renderToStaticMarkup(
    <ResultOverview result={result([repaired])} attempt={repaired} />,
  )

  expect(markup).toContain('Replay stopped')
  expect(markup).toContain(
    'Cached target not found at step 3 → AI resumed from that step (target-not-found)',
  )
})

test('does not show a first run without a cached path as a Replay stop', () => {
  const plain = attempt({
    executionMode: 'adaptive',
    cacheOutcome: 'miss',
    replayStop: { reason: 'missing-entry' },
  })
  const markup = renderToStaticMarkup(
    <ResultOverview result={result([plain])} attempt={plain} />,
  )

  expect(markup).not.toContain('Replay stopped')
})

test('explains a failure with its stop reason and the outcomes not reached', () => {
  const failed = attempt({
    state: 'failed',
    steps: [
      shop,
      cart,
      step(2, 'And ', 'I click the checkout button', 'failed'),
    ],
    cacheWrite: 'kept',
    replayStop: {
      reason: 'target-not-found',
      stepIndex: 2,
      handoff: 'resumed',
    },
    remainingOutcomeSteps: [
      { index: 4, keyword: 'Then ', text: 'the receipt is visible' },
    ],
  })
  const summary = failureSummary(result([failed]), failed)
  if (!summary) throw new Error('Expected a failure summary')

  expect(summary.expectedOutcome).toBe('Then the receipt is visible')
  expect(summary.replayStop).toBe(
    'Cached target not found at step 3 → AI resumed from that step (target-not-found)',
  )
  const markup = renderToStaticMarkup(
    <WhyItFailed summary={summary} scenarioName="Pay for the order" />,
  )
  expect(markup).toContain('Replay stopped')
  expect(markup).toContain('Then the receipt is visible')
  expect(markup).not.toContain('Not recorded for this step')
})

test('does not show a missing cache entry as a Replay stop', () => {
  const failed = attempt({
    state: 'failed',
    steps: [step(0, 'Given ', 'I am on the shop', 'failed')],
    replayStop: { reason: 'missing-entry' },
  })

  expect(failureSummary(result([failed]), failed)?.replayStop).toBeUndefined()
})
