import { finalScenarioAttempt } from '@pickle-spec/runner'
import { expect, test } from 'vitest'
import { testResultOverview } from '../../../src/mcp/mcp-runs'
import { passedRun } from '../run/run-reporter.test-support.ts'

function checkoutRun() {
  return passedRun({
    specificationUri: 'features/checkout.feature',
    specificationName: 'Checkout',
    scenarioId: 'scenario-pay',
    scenarioName: 'Pay',
    profileId: 'web',
    durationMs: 10,
  })
}

test('reports where Replay stopped and what happened to the cache entry', () => {
  const run = checkoutRun()
  Object.assign(finalScenarioAttempt(run.result), {
    executionMode: 'adaptive',
    cacheOutcome: 'partial-hit',
    inferenceCount: 2,
    cacheWrite: 'unconfirmed',
    replayStop: {
      reason: 'target-not-found',
      stepIndex: 2,
      handoff: 'resumed',
    },
  })

  expect(testResultOverview(run.result)).toMatchObject({
    cacheOutcome: 'partial-hit',
    cacheWrite: 'unconfirmed',
    replayStopReason: 'target-not-found',
    replayStopStep: 2,
    handoff: 'resumed',
  })
})

test('omits hand-off fields when Replay never stopped', () => {
  const overview = testResultOverview(checkoutRun().result)

  expect(overview.cacheWrite).toBeUndefined()
  expect(overview.replayStopReason).toBeUndefined()
  expect(overview.handoff).toBeUndefined()
})
