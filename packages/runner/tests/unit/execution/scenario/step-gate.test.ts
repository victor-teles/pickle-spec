import { describe, expect, test } from 'vitest'
import {
  createPauseGate,
  type PauseGateState,
  runScenario,
  type StepExecution,
} from '../../../../index'
import { requiredValue } from '../../../../src/required-value'
import { scenario, specification } from './fixtures'

const passed: StepExecution = { state: 'passed', resolvedActions: [] }

/** A step adapter that records which steps started and when. */
function recordingAdapter(executeStep?: () => Promise<StepExecution>) {
  const started: string[] = []
  return {
    started,
    adapter: {
      async openSession() {
        return {
          async executeStep(step: { text: string }) {
            started.push(step.text)
            return executeStep ? executeStep() : passed
          },
          async close() {},
        }
      },
    },
  }
}

/** Resolves once the gate reports a waiting step. */
function waitingStep(
  states: PauseGateState[],
  count = 1,
): Promise<PauseGateState> {
  return new Promise((resolve) => {
    const poll = () => {
      const waiting = states.filter((state) => state.waiting.length > 0)
      if (waiting.length >= count) resolve(requiredValue(waiting[count - 1]))
      else setTimeout(poll, 1)
    }
    poll()
  })
}

describe('step gate', () => {
  test('an open gate lets every step run', async () => {
    const { adapter, started } = recordingAdapter()
    const run = await runScenario({
      specification,
      scenario,
      executionTargetProfile: { id: 'web' },
      adapter,
      stepGate: createPauseGate(),
    })
    expect(run.result.state).toBe('passed')
    expect(started).toEqual([
      'a product is in the basket',
      'the purchase succeeds',
    ])
  })

  test('pause holds the next step until resume, with step context', async () => {
    const states: PauseGateState[] = []
    const gate = createPauseGate({
      paused: true,
      onChange: (state) => states.push(state),
    })
    const { adapter, started } = recordingAdapter()
    const running = runScenario({
      specification,
      scenario,
      executionTargetProfile: { id: 'web' },
      adapter,
      stepGate: gate,
    })
    const first = await waitingStep(states)
    expect(started).toEqual([])
    expect(first.waiting).toEqual([
      {
        specificationUri: 'features/checkout.feature',
        scenarioName: 'Complete a purchase',
        executionTargetProfileId: 'web',
        attempt: 1,
        stepIndex: 0,
        stepCount: 2,
        stepText: 'Given a product is in the basket',
      },
    ])
    gate.resume()
    const run = await running
    expect(run.result.state).toBe('passed')
    expect(started).toHaveLength(2)
    expect(gate.state()).toEqual({ paused: false, waiting: [] })
  })

  test('step lets one step through and holds the next', async () => {
    const states: PauseGateState[] = []
    const gate = createPauseGate({
      paused: true,
      onChange: (state) => states.push(state),
    })
    const { adapter, started } = recordingAdapter()
    const running = runScenario({
      specification,
      scenario,
      executionTargetProfile: { id: 'web' },
      adapter,
      stepGate: gate,
    })
    await waitingStep(states, 1)
    gate.step()
    const second = await waitingStep(states, 2)
    expect(started).toEqual(['a product is in the basket'])
    expect(second.waiting[0]?.stepIndex).toBe(1)
    gate.step()
    expect((await running).result.state).toBe('passed')
  })

  test('aborting while paused cancels the Scenario before the next step', async () => {
    const states: PauseGateState[] = []
    const gate = createPauseGate({
      paused: true,
      onChange: (state) => states.push(state),
    })
    const controller = new AbortController()
    const { adapter, started } = recordingAdapter()
    const running = runScenario({
      specification,
      scenario,
      executionTargetProfile: { id: 'web' },
      adapter,
      stepGate: gate,
      signal: controller.signal,
    })
    await waitingStep(states)
    controller.abort()
    const run = await running
    expect(run.result.state).toBe('cancelled')
    expect(started).toEqual([])
    expect(gate.state().waiting).toEqual([])
  })

  test('paused time does not count against the Scenario or step deadline', async () => {
    // Each step waits 200ms at the gate: longer than both deadlines.
    const gate = createPauseGate({
      paused: true,
      onChange: (state) => {
        if (state.waiting.length > 0) setTimeout(() => gate.step(), 200)
      },
    })
    const { adapter, started } = recordingAdapter(async () => {
      await Bun.sleep(10)
      return passed
    })
    const run = await runScenario({
      specification,
      scenario,
      executionTargetProfile: { id: 'web' },
      adapter,
      stepGate: gate,
      timeout: { scenarioMs: 150, stepMs: 100 },
    })
    expect(run.result.attempts.at(-1)?.message).toBeUndefined()
    expect(run.result.state).toBe('passed')
    expect(started).toHaveLength(2)
  })

  test('a paused run keeps the result state of an unpaused run', async () => {
    const failingSecondStep = () => {
      let calls = 0
      return recordingAdapter(async () =>
        ++calls === 2
          ? { state: 'failed', resolvedActions: [], message: 'No purchase' }
          : passed,
      )
    }
    const unpaused = await runScenario({
      specification,
      scenario,
      executionTargetProfile: { id: 'web' },
      adapter: failingSecondStep().adapter,
    })
    const gate = createPauseGate({ paused: true, onChange: () => gate.step() })
    const paused = await runScenario({
      specification,
      scenario,
      executionTargetProfile: { id: 'web' },
      adapter: failingSecondStep().adapter,
      stepGate: gate,
    })
    expect(paused.result.state).toBe(unpaused.result.state)
    expect(paused.result.state).toBe('failed')
    expect(paused.result.attempts.at(-1)?.message).toBe('No purchase')
  })
})
