import type {
  ScenarioAttempt,
  TestResult,
  TestStepResult,
} from '@pickle-spec/runner'
import { replayStopSummary } from '../../glossary/display-glossary'
import { type ArtifactEvidence, artifactsFor } from './result-evidence'

export type FailureState = 'failed' | 'infrastructure-error'

export type FailureSourceLocation = {
  uri: string
  line: number
  column: number
}

export type FailureSummary = {
  state: FailureState
  failedStep?: {
    index: number
    text: string
    source?: FailureSourceLocation
  }
  /** Recorded message from the failed step, or the attempt when no step carries one. */
  message?: { text: string; origin: 'step' | 'attempt' }
  /**
   * The outcome the failed step asserted when it is itself a Gherkin outcome
   * step; otherwise the outcome steps the attempt did not reach, one per
   * line, as the runner recorded them.
   */
  expectedOutcome?: string
  /** Where and why Replay stopped in this attempt, when it did. */
  replayStop?: string
  screenshot?: ArtifactEvidence
  attempt: number
  attemptCount: number
  retryCount: number
}

export function isFailureState(state: string): state is FailureState {
  return state === 'failed' || state === 'infrastructure-error'
}

export function failedStepOf(
  attempt: ScenarioAttempt,
): TestStepResult | undefined {
  return attempt.steps.find((step) => isFailureState(step.state))
}

function stepLabel(step: TestStepResult): string {
  return `${step.step.keyword.trim()} ${step.step.text}`
}

function failureScreenshot(
  attempt: ScenarioAttempt,
  failedStep: TestStepResult | undefined,
): ArtifactEvidence | undefined {
  const screenshots = artifactsFor(attempt).filter(
    (evidence) =>
      evidence.artifact.kind === 'screenshot' ||
      evidence.artifact.mediaType?.startsWith('image/'),
  )
  if (failedStep) {
    const own = screenshots.findLast(
      (evidence) => evidence.stepIndex === failedStep.index,
    )
    if (own) return own
  }
  return screenshots.at(-1)
}

function expectedOutcome(
  attempt: ScenarioAttempt,
  failedStep: TestStepResult | undefined,
): string | undefined {
  if (failedStep?.step.type === 'outcome') return stepLabel(failedStep)
  const remaining = attempt.remainingOutcomeSteps ?? []
  if (remaining.length === 0) return undefined
  return remaining
    .map((step) => `${step.keyword.trim()} ${step.text}`)
    .join('\n')
}

function failureMessage(
  attempt: ScenarioAttempt,
  failedStep: TestStepResult | undefined,
): FailureSummary['message'] {
  if (failedStep?.message) return { text: failedStep.message, origin: 'step' }
  if (attempt.message) return { text: attempt.message, origin: 'attempt' }
  return undefined
}

/**
 * Projects only recorded run data into the "Why it failed" block.
 * Returns undefined for attempts that did not end in a failure state.
 */
export function failureSummary(
  result: TestResult,
  attempt: ScenarioAttempt,
): FailureSummary | undefined {
  if (!isFailureState(attempt.state)) return undefined
  const failedStep = failedStepOf(attempt)
  const source = failedStep?.step.source
  return {
    state: attempt.state,
    failedStep: failedStep
      ? {
          index: failedStep.index,
          text: stepLabel(failedStep),
          source: source
            ? {
                uri: result.specification.uri,
                line: source.line,
                column: source.column,
              }
            : undefined,
        }
      : undefined,
    message: failureMessage(attempt, failedStep),
    expectedOutcome: expectedOutcome(attempt, failedStep),
    replayStop:
      attempt.replayStop && attempt.replayStop.reason !== 'missing-entry'
        ? replayStopSummary(attempt.replayStop)
        : undefined,
    screenshot: failureScreenshot(attempt, failedStep),
    attempt: attempt.attempt,
    attemptCount: result.attempts.length,
    retryCount: Math.max(0, result.attempts.length - 1),
  }
}

export function sourceLocationLabel(source: FailureSourceLocation): string {
  return `${source.uri}:${source.line}:${source.column}`
}

export function retryLabel(summary: FailureSummary): string {
  const retries =
    summary.retryCount === 0
      ? 'no retries'
      : `${summary.retryCount} ${summary.retryCount === 1 ? 'retry' : 'retries'}`
  return `Attempt ${summary.attempt} of ${summary.attemptCount} · ${retries}`
}
