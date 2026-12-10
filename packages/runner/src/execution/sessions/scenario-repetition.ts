import { requiredValue } from '../../required-value'
import type { ScenarioRun } from '../run-scenario-types'
import {
  type AttemptAnnotation,
  annotateEvent,
  annotateRun,
  mergedResult,
  type RunSessionScheduledScenarioInput,
  runSessionScheduledScenario,
  shiftEventScope,
} from './session-scheduling'

/**
 * Runs one scheduled Scenario up to `repeatEach` times and records every
 * repetition as attempts of one Test result, numbered after the earlier
 * repetitions and tagged with `repetition`. It stops at the first repetition
 * that does not pass, so the final attempt still decides the result's state;
 * a pass followed by a failure makes the result flaky. Setup Scenarios run
 * once, because they capture the session their dependents reuse.
 */
export async function runRepeatedScheduledScenario(
  input: RunSessionScheduledScenarioInput,
  repeatEach: number,
): Promise<ScenarioRun> {
  const { scheduled } = input
  if (
    repeatEach === 1 ||
    scheduled.selection.scenario.session?.role === 'setup'
  ) {
    return runSessionScheduledScenario(input)
  }
  const onEvent = input.onEvent
  let combined: ScenarioRun | undefined
  for (let repetition = 1; repetition <= repeatEach; repetition += 1) {
    const offset = combined?.result.attempts.at(-1)?.attempt ?? 0
    const annotate: AttemptAnnotation = (attempt) => ({
      ...attempt,
      attempt: attempt.attempt + offset,
      repetition,
    })
    const run = annotateRun(
      await runSessionScheduledScenario({
        ...input,
        onEvent: onEvent
          ? (event, eventScheduled) =>
              onEvent(
                annotateEvent(shiftEventScope(event, offset), annotate),
                eventScheduled,
              )
          : undefined,
      }),
      annotate,
    )
    combined = combined
      ? {
          events: [...combined.events, ...run.events],
          result: mergedResult(combined.result, run.result.attempts),
        }
      : run
    if (run.result.state !== 'passed' || scheduled.input.signal?.aborted) break
  }
  return requiredValue(combined)
}
