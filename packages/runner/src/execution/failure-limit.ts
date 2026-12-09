import type { TestResultState } from './contracts/run-evidence-types'

/**
 * Stops scheduling once a Test run has `maxFailures` failed or
 * infrastructure-error results. Scenarios already running finish; Scenarios
 * not started yet are recorded as skipped with {@link FailureLimit.skipReason}.
 * Share one limit across every `runScenarios` call of a Test run.
 */
export interface FailureLimit {
  readonly maxFailures: number
  /** Counts one finished Test result. */
  record(state: TestResultState): void
  /** The skip message once the limit is reached; undefined before. */
  skipReason(): string | undefined
}

export function createFailureLimit(maxFailures: number): FailureLimit {
  if (!Number.isInteger(maxFailures) || maxFailures < 1) {
    throw new Error('maxFailures must be an integer greater than or equal to 1')
  }
  let failures = 0
  return {
    maxFailures,
    record(state) {
      if (state === 'failed' || state === 'infrastructure-error') failures += 1
    },
    skipReason() {
      return failures >= maxFailures
        ? `Not run: the Test run reached its failure limit (${maxFailures}).`
        : undefined
    },
  }
}
