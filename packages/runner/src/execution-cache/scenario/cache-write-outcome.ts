import type {
  RunEvent,
  RunScenarioInput,
  ScenarioAttempt,
  TestResult,
} from '../../execution/run-scenario-types'
import { withFinalAttempt } from '../../execution/scenario/scenario-results'
import type { CacheWriteOutcome } from '../execution-cache'

/**
 * Derives what one Scenario's run did to its Execution cache entry from the
 * events it emitted. Finalization sets `unconfirmed` and `kept` for repairs
 * explicitly; everything else follows from these rules.
 */
export function derivedCacheWrite(
  events: readonly RunEvent[],
  attempt: ScenarioAttempt,
  readOnly = false,
): CacheWriteOutcome {
  if (events.some((event) => event.type === 'cache-written')) return 'saved'
  const stop = attempt.replayStop
  // An entry-level `invalid-entry` (no step) means the runner deleted it,
  // unless the store is read-only.
  if (
    !readOnly &&
    stop?.reason === 'invalid-entry' &&
    stop.stepIndex === undefined
  ) {
    return 'evicted'
  }
  if (!events.some((event) => event.type === 'cache-hit')) return 'not-written'
  const diverged = events.some((event) => event.type === 'replay-diverged')
  return attempt.cacheOutcome === 'hit' && !diverged ? 'unchanged' : 'kept'
}

/** Records the cache write outcome on the final attempt of a cached run. */
export function withCacheWrite(
  input: RunScenarioInput,
  events: readonly RunEvent[],
  result: TestResult,
): TestResult {
  const attempt = result.attempts.at(-1)
  if (
    !attempt ||
    attempt.cacheWrite ||
    !input.adapter.executionCache ||
    !input.executionCache
  ) {
    return result
  }
  return withFinalAttempt(result, {
    cacheWrite: derivedCacheWrite(
      events,
      attempt,
      input.executionCache.store.readOnly,
    ),
  })
}
