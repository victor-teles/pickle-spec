import type {
  ScenarioAttempt,
  TestStepResult,
  VisualComparison,
} from '@pickle-spec/runner'
import { reviewableVisualComparisonOutcomes } from '@pickle-spec/runner/schemas'

export type VisualReviewImages = {
  expected?: string
  actual?: string
  diff?: string
}

/** One visual comparison step whose new screenshot can be reviewed. */
export type VisualReview = {
  stepIndex: number
  stepText: string
  visual: VisualComparison
  /** Artifact paths, resolved from the artifact names on the step. */
  images: VisualReviewImages
}

const outcomeLabels: Record<VisualComparison['outcome'], string> = {
  matched: 'Matched',
  different: 'Changed',
  'missing-baseline': 'No baseline',
  incompatible: 'Incompatible',
  created: 'Recorded',
  updated: 'Recorded',
  ignored: 'Skipped',
}

export function visualOutcomeLabel(
  outcome: VisualComparison['outcome'],
): string {
  return outcomeLabels[outcome]
}

function isReviewable(visual: VisualComparison): boolean {
  return reviewableVisualComparisonOutcomes.some(
    (outcome) => outcome === visual.outcome,
  )
}

function artifactPath(step: TestStepResult, name: string | undefined) {
  return name
    ? step.artifacts?.find((artifact) => artifact.name === name)?.path
    : undefined
}

export function visualReviewsFor(attempt: ScenarioAttempt): VisualReview[] {
  return attempt.steps.flatMap((step) => {
    const visual = step.visual
    if (!visual || !isReviewable(visual)) return []
    return [
      {
        stepIndex: step.index,
        stepText: `${step.step.keyword.trim()} ${step.step.text}`,
        visual,
        images: {
          expected: artifactPath(step, visual.artifacts?.expected),
          actual: artifactPath(step, visual.artifacts?.actual),
          diff: artifactPath(step, visual.artifacts?.diff),
        },
      },
    ]
  })
}

function count(value: number): string {
  return value.toLocaleString('en-US')
}

/** The measured difference, or why the screenshots were not compared. */
export function visualReviewSummary(visual: VisualComparison): string {
  if (visual.outcome === 'missing-baseline') {
    return 'No baseline is recorded for this screenshot yet.'
  }
  if (visual.outcome === 'incompatible') {
    return `Not compared: ${visual.reason ?? 'the baseline is incompatible'}.`
  }
  const different = visual.differentPixels ?? 0
  const total = visual.totalPixels ?? 0
  const percent = total > 0 ? ((different / total) * 100).toFixed(2) : '0.00'
  return `${count(different)} of ${count(total)} pixels differ (${percent}%); ${count(visual.maxDiffPixels ?? 0)} allowed.`
}
