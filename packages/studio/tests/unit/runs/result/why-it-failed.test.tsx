import type {
  ScenarioAttempt,
  TestResult,
  TestStepResult,
} from '@pickle-spec/runner'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import {
  failureSummary,
  retryLabel,
} from '../../../../src/features/runs/result/failure-summary'
import { WhyItFailed } from '../../../../src/features/runs/result/why-it-failed'

function step(
  index: number,
  keyword: string,
  text: string,
  type: 'context' | 'action' | 'outcome',
  state: TestStepResult['state'],
  extra: Partial<TestStepResult> = {},
): TestStepResult {
  return {
    index,
    startedAt: '2026-08-30T12:00:00.000Z',
    finishedAt: '2026-08-30T12:00:00.500Z',
    durationMs: 500,
    step: {
      keyword,
      text,
      type,
      source: { line: 6 + index, column: 5, excerpt: `${keyword}${text}` },
    },
    state,
    resolvedActions: [],
    ...extra,
  }
}

function attempt(
  number: number,
  state: ScenarioAttempt['state'],
  steps: TestStepResult[],
  extra: Partial<ScenarioAttempt> = {},
): ScenarioAttempt {
  return {
    attempt: number,
    startedAt: '2026-08-30T12:00:00.000Z',
    finishedAt: '2026-08-30T12:00:01.000Z',
    durationMs: 1_000,
    state,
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

const failedOutcome = step(
  1,
  'Then ',
  'payment is captured',
  'outcome',
  'failed',
  {
    message: 'Payment was declined',
    artifacts: [
      {
        kind: 'screenshot',
        path: '/tmp/failure.png',
        mediaType: 'image/png',
      },
    ],
  },
)

test('projects the failed step, message, outcome, screenshot, source, and retries', () => {
  const first = attempt(1, 'failed', [
    step(0, 'When ', 'the customer pays', 'action', 'passed'),
    failedOutcome,
  ])
  const second = attempt(2, 'failed', [
    step(0, 'When ', 'the customer pays', 'action', 'passed'),
    failedOutcome,
  ])
  const testResult = result([first, second])
  const summary = failureSummary(testResult, second)

  expect(summary).toMatchObject({
    state: 'failed',
    failedStep: {
      index: 1,
      text: 'Then payment is captured',
      source: { uri: 'features/checkout.feature', line: 7, column: 5 },
    },
    message: { text: 'Payment was declined', origin: 'step' },
    expectedOutcome: 'Then payment is captured',
    attempt: 2,
    attemptCount: 2,
    retryCount: 1,
  })
  expect(summary?.screenshot?.artifact.path).toBe('/tmp/failure.png')
  expect(summary && retryLabel(summary)).toBe('Attempt 2 of 2 · 1 retry')
})

test('does not invent an expected outcome for a failed action step', () => {
  const failedAction = step(0, 'When ', 'the customer pays', 'action', 'failed')
  const summary = failureSummary(
    result([
      attempt(1, 'infrastructure-error', [failedAction], {
        message: 'Browser disconnected',
      }),
    ]),
    attempt(1, 'infrastructure-error', [failedAction], {
      message: 'Browser disconnected',
    }),
  )

  expect(summary?.expectedOutcome).toBeUndefined()
  expect(summary?.message).toEqual({
    text: 'Browser disconnected',
    origin: 'attempt',
  })
  expect(summary?.screenshot).toBeUndefined()
})

test('returns no failure summary for passed or skipped attempts', () => {
  const passed = attempt(1, 'passed', [
    step(0, 'Then ', 'it works', 'outcome', 'passed'),
  ])
  expect(failureSummary(result([passed]), passed)).toBeUndefined()
  const skipped = attempt(1, 'skipped', [])
  expect(failureSummary(result([skipped]), skipped)).toBeUndefined()
})

test('renders the Why block with an open-in-editor link and glossary help', () => {
  const failed = attempt(1, 'failed', [failedOutcome])
  const summary = failureSummary(result([failed]), failed)
  if (!summary) throw new Error('Expected a failure summary')
  const markup = renderToStaticMarkup(
    <WhyItFailed
      summary={summary}
      scenarioName="Pay for the order"
      editor={{ href: '/specifications/checkout/edit' }}
      showGlossary
    />,
  )

  expect(markup).toContain('Why it failed')
  expect(markup).toContain('Step 2 · Then payment is captured')
  expect(markup).toContain('Step message')
  expect(markup).toContain('Payment was declined')
  expect(markup).toContain('Expected outcome')
  expect(markup).toContain('features/checkout.feature:7:5')
  expect(markup).toContain('href="/specifications/checkout/edit"')
  expect(markup).toContain('Open in editor')
  expect(markup).toContain('Attempt 1 of 1 · no retries')
  expect(markup).toContain(
    'alt="screenshot from failed result for Pay for the order: Then payment is captured"',
  )
  expect(markup).toContain('What does this mean?')
})

test('labels infrastructure errors with their exact state', () => {
  const failedAction = step(0, 'When ', 'the customer pays', 'action', 'failed')
  const errored = attempt(1, 'infrastructure-error', [failedAction])
  const summary = failureSummary(result([errored]), errored)
  if (!summary) throw new Error('Expected a failure summary')
  const markup = renderToStaticMarkup(
    <WhyItFailed summary={summary} scenarioName="Pay for the order" />,
  )

  expect(markup).toContain('Why it couldn&#x27;t run')
  expect(markup).toContain('About Infrastructure error')
  expect(markup).toContain('Not recorded for this step')
  expect(markup).toContain('No screenshot was retained for this attempt.')
  expect(markup).not.toContain('Open in editor')
})
