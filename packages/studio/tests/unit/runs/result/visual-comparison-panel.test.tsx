import type { ScenarioAttempt, TestStepResult } from '@pickle-spec/runner'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test } from 'vitest'
import { VisualComparisonPanel } from '../../../../src/features/runs/result/visual-comparison-panel'
import {
  visualReviewsFor,
  visualReviewSummary,
} from '../../../../src/features/runs/result/visual-comparison-review'

const baseline = 'features/checkout.feature-snapshots/checkout-web.png'

function step(index: number, visual: TestStepResult['visual']): TestStepResult {
  return {
    index,
    startedAt: '2026-12-01T12:00:00.000Z',
    finishedAt: '2026-12-01T12:00:01.000Z',
    durationMs: 1_000,
    step: {
      keyword: 'Then ',
      text: `the page matches the "${visual?.name}" screenshot`,
      type: 'outcome',
    },
    state: visual?.outcome === 'matched' ? 'passed' : 'failed',
    resolvedActions: [],
    visual,
    artifacts: ['expected', 'actual', 'diff'].map((role) => ({
      kind: 'screenshot',
      path: `/runs/run-1/artifacts/step-0${index + 1}-visual-${role}.png`,
      name: `step-0${index + 1}-visual-${role}.png`,
    })),
  }
}

const attempt: ScenarioAttempt = {
  attempt: 1,
  startedAt: '2026-12-01T12:00:00.000Z',
  finishedAt: '2026-12-01T12:00:02.000Z',
  durationMs: 2_000,
  state: 'failed',
  evidenceAvailability: [{ kind: 'screenshot', state: 'available' }],
  steps: [
    step(0, {
      name: 'header',
      baseline,
      outcome: 'matched',
      differentPixels: 0,
    }),
    step(1, {
      name: 'checkout',
      baseline,
      outcome: 'different',
      differentPixels: 1_204,
      totalPixels: 841_600,
      maxDiffPixels: 0,
      artifacts: {
        expected: 'step-02-visual-expected.png',
        actual: 'step-02-visual-actual.png',
        diff: 'step-02-visual-diff.png',
      },
    }),
  ],
}

describe('visual comparison review', () => {
  test('lists only steps with a new screenshot to review, with their images', () => {
    expect(visualReviewsFor(attempt)).toEqual([
      {
        stepIndex: 1,
        stepText: 'Then the page matches the "checkout" screenshot',
        visual: expect.objectContaining({ name: 'checkout' }),
        images: {
          expected: '/runs/run-1/artifacts/step-02-visual-expected.png',
          actual: '/runs/run-1/artifacts/step-02-visual-actual.png',
          diff: '/runs/run-1/artifacts/step-02-visual-diff.png',
        },
      },
    ])
  })

  test('summarizes the measured difference or the reason it was not compared', () => {
    expect(
      visualReviewSummary({
        name: 'checkout',
        baseline,
        outcome: 'different',
        differentPixels: 1_204,
        totalPixels: 841_600,
        maxDiffPixels: 0,
      }),
    ).toBe('1,204 of 841,600 pixels differ (0.14%); 0 allowed.')
    expect(
      visualReviewSummary({
        name: 'checkout',
        baseline,
        outcome: 'incompatible',
        reason: 'the baseline is 10×12 px and this screenshot is 10×10 px',
      }),
    ).toBe(
      'Not compared: the baseline is 10×12 px and this screenshot is 10×10 px.',
    )
  })

  test('renders the three images and the review action without writing anything', () => {
    const markup = renderToStaticMarkup(
      <VisualComparisonPanel
        api={async () => {
          throw new Error('rendering must not call the API')
        }}
        location={{
          runId: 'run-1',
          specificationUri: 'features/checkout.feature',
          scenarioId: 'scenario-checkout',
          profileId: 'web',
          attempt: 1,
        }}
        reviews={visualReviewsFor(attempt)}
      />,
    )
    expect(markup).toContain('“checkout” screenshot')
    expect(markup).toContain('Changed')
    expect(markup).toContain('Baseline')
    expect(markup).toContain('Actual')
    expect(markup).toContain('Difference')
    expect(markup).toContain(
      `/api/artifact?path=${encodeURIComponent('/runs/run-1/artifacts/step-02-visual-diff.png')}`,
    )
    expect(markup).toContain('Accept new baseline')
    expect(markup).toContain(`Step 2 · ${baseline}`)
    expect(markup).not.toContain('“header” screenshot')
  })

  test('renders nothing when no visual step needs review', () => {
    const markup = renderToStaticMarkup(
      <VisualComparisonPanel
        api={async () => {
          throw new Error('unused')
        }}
        location={{
          runId: 'run-1',
          specificationUri: 'features/checkout.feature',
          scenarioId: 'scenario-checkout',
          profileId: 'web',
          attempt: 1,
        }}
        reviews={[]}
      />,
    )
    expect(markup).toBe('')
  })
})
