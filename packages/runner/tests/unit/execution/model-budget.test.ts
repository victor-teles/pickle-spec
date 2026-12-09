import { parseSpecification, selectScenarios } from '@pickle-spec/spec'
import { describe, expect, test } from 'vitest'
import {
  createModelBudgetMeter,
  type ExecutionTargetAdapter,
  findModelBudgetExceeded,
  ModelBudgetExceededError,
  resolveModelBudget,
  runScenarios,
} from '../../../index'
import { testResultSchema } from '../../../schemas'

describe('resolveModelBudget', () => {
  test('lets a tag replace only its own profile limit', () => {
    expect(
      resolveModelBudget(
        { maxModelCalls: 10, maxTokens: 5000 },
        ['@smoke', '@pickle:max-model-calls:2'],
        'web.budget',
      ),
    ).toEqual({
      maxModelCalls: { max: 2, source: '@pickle:max-model-calls:2' },
      maxTokens: { max: 5000, source: 'web.budget.maxTokens' },
    })
  })

  test('rejects an invalid budget tag', () => {
    expect(() =>
      resolveModelBudget(undefined, ['@pickle:max-tokens:lots'], 'web.budget'),
    ).toThrow('invalid budget tag @pickle:max-tokens:lots')
  })
})

describe('createModelBudgetMeter', () => {
  test('allows calls and steps up to the limit and throws on the next', () => {
    const meter = createModelBudgetMeter(
      {
        maxModelCalls: { max: 2, source: 'web.budget.maxModelCalls' },
        maxAgentSteps: { max: 1, source: '@pickle:max-agent-steps:1' },
      },
      () => {},
    )
    meter.beforeModelCall()
    meter.beforeModelCall()
    expect(() => meter.beforeModelCall()).toThrow(
      'Model budget exceeded: 2 of 2 model calls used (web.budget.maxModelCalls).',
    )
    meter.beforeAgentStep()
    expect(() => meter.beforeAgentStep()).toThrow(ModelBudgetExceededError)
  })

  test('throws once reported tokens pass the token limit', () => {
    let tokens = 400
    const meter = createModelBudgetMeter(
      { maxTokens: { max: 500, source: 'web.budget.maxTokens' } },
      () => tokens,
    )
    meter.beforeModelCall()
    meter.afterModelCall()
    tokens = 650
    expect(() => meter.afterModelCall()).toThrow(
      'Model budget exceeded: 650 of 500 tokens used (web.budget.maxTokens).',
    )
    expect(() => meter.beforeModelCall()).toThrow(ModelBudgetExceededError)
  })

  test('finds a budget error wrapped in a cause chain', () => {
    const budget = new ModelBudgetExceededError('maxTokens', 1, 2, 'tag')
    const wrapped = new Error('step failed', {
      cause: new Error('action failed', { cause: budget }),
    })
    expect(findModelBudgetExceeded(wrapped)).toBe(budget)
    expect(findModelBudgetExceeded(new Error('other'))).toBeUndefined()
  })
})

describe('budget-exceeded attempts', () => {
  test('records the attempt as failed with failureKind budget-exceeded', async () => {
    const adapter: ExecutionTargetAdapter = {
      async openSession() {
        return {
          async executeStep() {
            throw new Error('Could not run the step', {
              cause: new ModelBudgetExceededError(
                'maxModelCalls',
                1,
                1,
                'web.budget.maxModelCalls',
              ),
            })
          },
          async close() {},
        }
      },
    }
    const selections = selectScenarios([
      parseSpecification({
        uri: 'features/budget.feature',
        source: 'Feature: Budget\n  Scenario: Expensive\n    Then it costs\n',
      }),
    ])

    const [run] = await runScenarios({
      selections,
      targets: [{ executionTargetProfile: { id: 'web' }, adapter }],
    })

    expect(run?.result.state).toBe('failed')
    const attempt = testResultSchema.parse(run?.result).attempts[0]
    expect(attempt?.state).toBe('failed')
    expect(attempt?.failureKind).toBe('budget-exceeded')
  })
})
