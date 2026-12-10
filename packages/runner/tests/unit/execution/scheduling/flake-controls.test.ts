import {
  parseSpecification,
  type ScenarioSelection,
  selectScenarios,
} from '@pickle-spec/spec'
import { describe, expect, test } from 'vitest'
import {
  createFailureLimit,
  createSessionRegistry,
  type ExecutionTargetAdapter,
  type RunEvent,
  runScenarios,
} from '../../../../index'
import { testResultSchema } from '../../../../schemas'
import { materializeTestResults } from '../../../../src/results/store/test-run-materialization'

const source = `Feature: Flake controls
  Scenario: First
    Then first completes
  Scenario: Second
    Then second completes
  Scenario: Third
    Then third completes
`

function selections(): ScenarioSelection[] {
  return selectScenarios([
    parseSpecification({ uri: 'features/flake.feature', source }),
  ])
}

/** Each Scenario passes or fails according to its next scripted outcome. */
function scriptedAdapter(script: Record<string, Array<'passed' | 'failed'>>) {
  const executed: string[] = []
  const adapter: ExecutionTargetAdapter = {
    async openSession(input) {
      return {
        async executeStep() {
          const name = input.scenario.name
          executed.push(name)
          const state = script[name]?.shift() ?? 'passed'
          return state === 'passed'
            ? { state, resolvedActions: [] }
            : { state, resolvedActions: [], message: `${name} broke` }
        },
        async close() {},
      }
    },
  }
  return { adapter, executed }
}

const target = (adapter: ExecutionTargetAdapter, id = 'web') => ({
  executionTargetProfile: { id },
  adapter,
})

describe('failure limit', () => {
  test('records the Scenarios after the limit as skipped with the reason', async () => {
    const { adapter, executed } = scriptedAdapter({ First: ['failed'] })
    const events: RunEvent[] = []

    const runs = await runScenarios({
      selections: selections(),
      targets: [target(adapter)],
      failureLimit: createFailureLimit(1),
      onEvent: (event) => {
        events.push(event)
      },
    })

    expect(executed).toEqual(['First'])
    expect(runs.map(({ result }) => result.state)).toEqual([
      'failed',
      'skipped',
      'skipped',
    ])
    expect(runs[1]?.result.attempts[0]?.message).toBe(
      'Not run: the Test run reached its failure limit (1).',
    )
    expect(materializeTestResults(events).map(({ state }) => state)).toEqual([
      'failed',
      'skipped',
      'skipped',
    ])
  })

  test('counts failures across calls that share the limit', async () => {
    const limit = createFailureLimit(2)
    const first = scriptedAdapter({ Second: ['failed'] })
    const second = scriptedAdapter({ First: ['failed'] })

    const chrome = await runScenarios({
      selections: selections(),
      targets: [target(first.adapter, 'chrome')],
      failureLimit: limit,
    })
    const mobile = await runScenarios({
      selections: selections(),
      targets: [target(second.adapter, 'mobile')],
      failureLimit: limit,
    })

    expect(chrome.map(({ result }) => result.state)).toEqual([
      'passed',
      'failed',
      'passed',
    ])
    expect(mobile.map(({ result }) => result.state)).toEqual([
      'failed',
      'skipped',
      'skipped',
    ])
  })

  test('does not count skipped results and rejects a limit below one', () => {
    const limit = createFailureLimit(1)
    limit.record('skipped')
    limit.record('passed')
    limit.record('cancelled')
    expect(limit.skipReason()).toBeUndefined()
    limit.record('infrastructure-error')
    expect(limit.skipReason()).toContain('failure limit (1)')
    expect(() => createFailureLimit(0)).toThrow('maxFailures')
  })
})

describe('repeat each', () => {
  test('records every passing repetition as a numbered attempt', async () => {
    const { adapter, executed } = scriptedAdapter({})
    const events: RunEvent[] = []

    const [run] = await runScenarios({
      selections: selections().slice(0, 1),
      targets: [target(adapter)],
      repeatEach: 3,
      onEvent: (event) => {
        events.push(event)
      },
    })

    expect(executed).toEqual(['First', 'First', 'First'])
    expect(run?.result.state).toBe('passed')
    expect(run?.result.flaky).toBeUndefined()
    expect(
      run?.result.attempts.map(({ attempt, repetition }) => ({
        attempt,
        repetition,
      })),
    ).toEqual([
      { attempt: 1, repetition: 1 },
      { attempt: 2, repetition: 2 },
      { attempt: 3, repetition: 3 },
    ])
    const [materialized] = materializeTestResults(events)
    expect(materialized?.attempts.map(({ repetition }) => repetition)).toEqual([
      1, 2, 3,
    ])
    expect(testResultSchema.parse(run?.result).attempts[2]?.repetition).toBe(3)
  })

  test('stops at the first failing repetition and marks differing outcomes flaky', async () => {
    const { adapter, executed } = scriptedAdapter({
      First: ['passed', 'failed', 'passed'],
    })
    const events: RunEvent[] = []

    const [run] = await runScenarios({
      selections: selections().slice(0, 1),
      targets: [target(adapter)],
      repeatEach: 3,
      onEvent: (event) => {
        events.push(event)
      },
    })

    expect(executed).toEqual(['First', 'First'])
    expect(run?.result.state).toBe('failed')
    expect(run?.result.flaky).toBe(true)
    const [materialized] = materializeTestResults(events)
    expect(materialized?.state).toBe('failed')
    expect(materialized?.flaky).toBe(true)
  })

  test('is not flaky when the first repetition fails', async () => {
    const { adapter } = scriptedAdapter({ First: ['failed'] })

    const [run] = await runScenarios({
      selections: selections().slice(0, 1),
      targets: [target(adapter)],
      repeatEach: 3,
    })

    expect(run?.result.state).toBe('failed')
    expect(run?.result.attempts).toHaveLength(1)
    expect(run?.result.flaky).toBeUndefined()
  })

  test('keeps retries inside each repetition', async () => {
    const { adapter } = scriptedAdapter({ First: ['failed', 'passed'] })

    const [run] = await runScenarios({
      selections: selections().slice(0, 1),
      targets: [target(adapter)],
      repeatEach: 2,
      retry: { infrastructureErrors: 0, functionalFailures: 1 },
    })

    expect(
      run?.result.attempts.map(({ attempt, repetition, state }) => ({
        attempt,
        repetition,
        state,
      })),
    ).toEqual([
      { attempt: 1, repetition: 1, state: 'failed' },
      { attempt: 2, repetition: 1, state: 'passed' },
      { attempt: 3, repetition: 2, state: 'passed' },
    ])
    expect(run?.result.state).toBe('passed')
    expect(run?.result.flaky).toBe(true)
  })

  test('runs a setup Scenario once and repeats its dependents', async () => {
    let setupRuns = 0
    let dependentRuns = 0
    const adapter: ExecutionTargetAdapter = {
      supportsSessionState: true,
      async openSession(input) {
        const isSetup = input.sessionState?.capture === true
        return {
          async executeStep() {
            if (isSetup) setupRuns++
            else dependentRuns++
            return { state: 'passed', resolvedActions: [] }
          },
          async captureSessionState() {
            return { token: 'signed-in' }
          },
          async close() {},
        }
      },
    }
    const project = selectScenarios([
      parseSpecification({
        uri: 'features/a-setup.feature',
        source: `Feature: Sign in
  @pickle:setup:admin
  Scenario: Sign in
    When I sign in
`,
      }),
      parseSpecification({
        uri: 'features/b-admin.feature',
        source: `@pickle:session:admin
Feature: Admin
  Scenario: Orders
    Then orders are visible
`,
      }),
    ])

    const runs = await runScenarios({
      selections: project,
      targets: [target(adapter)],
      sessions: createSessionRegistry(),
      repeatEach: 2,
    })

    expect(setupRuns).toBe(1)
    expect(dependentRuns).toBe(2)
    expect(runs.map(({ result }) => result.attempts.length)).toEqual([1, 2])
    expect(runs[0]?.result.attempts[0]?.repetition).toBeUndefined()
  })

  test('rejects a repetition count below one', async () => {
    const { adapter } = scriptedAdapter({})
    await expect(
      runScenarios({
        selections: selections(),
        targets: [target(adapter)],
        repeatEach: 0,
      }),
    ).rejects.toThrow('repeatEach must be an integer')
  })
})
