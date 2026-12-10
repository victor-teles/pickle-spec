import { expect, test } from 'vitest'
import {
  type ExecutionTargetAdapter,
  runScenarios,
  type ScenarioHooks,
} from '../../../../index'
import { requiredValue } from '../../../../src/required-value'
import { selections } from './fixtures'

const first = requiredValue(selections[0])
const ignored = requiredValue(selections[1])

function recordingAdapter(
  log: string[],
  stepState: () => 'passed' | 'failed' = () => 'passed',
): ExecutionTargetAdapter {
  return {
    async openSession() {
      log.push('open')
      return {
        async executeStep() {
          log.push('step')
          const state = stepState()
          return state === 'passed'
            ? { state, resolvedActions: [] }
            : { state, resolvedActions: [], message: 'Total is wrong' }
        },
        async close() {
          log.push('close')
        },
      }
    },
  }
}

function recordingHooks(
  log: string[],
  overrides: Partial<ScenarioHooks> = {},
): ScenarioHooks {
  return {
    async beforeScenario(context) {
      log.push(`before ${context.scenario.name} #${context.attempt}`)
    },
    async afterScenario(context) {
      log.push(
        `after ${context.scenario.name} #${context.attempt} ${context.state}`,
      )
    },
    ...overrides,
  }
}

test('runs hooks around the session of each attempt, teardown after a failure', async () => {
  const log: string[] = []
  const [run] = await runScenarios({
    selections: [first],
    targets: [
      {
        executionTargetProfile: { id: 'web' },
        adapter: recordingAdapter(log, () => 'failed'),
      },
    ],
    scenarioHooks: recordingHooks(log),
  })

  expect(log).toEqual([
    'before First #1',
    'open',
    'step',
    'close',
    'after First #1 failed',
  ])
  expect(run?.result.state).toBe('failed')
})

test('a failing before hook is an infrastructure error with no session, and teardown still runs', async () => {
  const log: string[] = []
  const [run] = await runScenarios({
    selections: [first],
    targets: [
      { executionTargetProfile: { id: 'web' }, adapter: recordingAdapter(log) },
    ],
    scenarioHooks: recordingHooks(log, {
      async beforeScenario() {
        log.push('before')
        throw new Error('beforeScenario hook "seed" failed with exit code 3')
      },
    }),
  })

  expect(log).toEqual(['before', 'after First #1 infrastructure-error'])
  const attempt = run?.result.attempts.at(-1)
  expect(run?.result.state).toBe('infrastructure-error')
  expect(attempt?.message).toBe(
    'beforeScenario hook "seed" failed with exit code 3',
  )
  expect(attempt?.diagnostics?.[0]).toMatchObject({
    origin: 'runner',
    level: 'error',
    message: 'beforeScenario hook "seed" failed with exit code 3',
  })
})

test('a failing after hook adds a diagnostic and keeps the passed state', async () => {
  const [run] = await runScenarios({
    selections: [first],
    targets: [
      { executionTargetProfile: { id: 'web' }, adapter: recordingAdapter([]) },
    ],
    scenarioHooks: {
      async afterScenario() {
        throw new Error('afterScenario hook "reset" failed with exit code 1')
      },
    },
  })

  const attempt = run?.result.attempts.at(-1)
  expect(run?.result.state).toBe('passed')
  expect(attempt?.state).toBe('passed')
  expect(attempt?.message).toBeUndefined()
  expect(attempt?.diagnostics).toEqual([
    expect.objectContaining({
      origin: 'runner',
      level: 'error',
      message: 'afterScenario hook "reset" failed with exit code 1',
    }),
  ])
})

test('hooks run again for a retry attempt and never for an ignored Scenario', async () => {
  const log: string[] = []
  let attempts = 0
  const runs = await runScenarios({
    selections: [first, ignored],
    targets: [
      {
        executionTargetProfile: { id: 'web' },
        adapter: recordingAdapter(log),
      },
    ],
    retry: { infrastructureErrors: 1 },
    scenarioHooks: recordingHooks(log, {
      async beforeScenario(context) {
        attempts++
        log.push(`before ${context.scenario.name} #${context.attempt}`)
        if (attempts === 1) throw new Error('Database is not reachable')
      },
    }),
  })

  expect(log).toEqual([
    'before First #1',
    'after First #1 infrastructure-error',
    'before First #2',
    'open',
    'step',
    'close',
    'after First #2 passed',
  ])
  expect(runs.map(({ result }) => result.state)).toEqual(['passed', 'skipped'])
})
