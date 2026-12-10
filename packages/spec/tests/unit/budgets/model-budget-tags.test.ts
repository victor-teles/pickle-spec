import { describe, expect, test } from 'vitest'
import {
  applySpecificationMetadata,
  modelBudgetOf,
  modelBudgetTagErrors,
  parseSpecification,
} from '../../../index'

describe('model budget tags', () => {
  test('reads each limit from its tag', () => {
    expect(
      modelBudgetOf([
        '@smoke',
        '@pickle:max-model-calls:20',
        '@pickle:max-agent-steps:8',
        '@pickle:max-tokens:50000',
      ]),
    ).toEqual({
      budget: { maxModelCalls: 20, maxAgentSteps: 8, maxTokens: 50000 },
    })
    expect(modelBudgetOf(['@smoke'])).toEqual({ budget: {} })
  })

  test.each([
    [
      ['@pickle:max-model-calls:0'],
      'invalid budget tag @pickle:max-model-calls:0',
    ],
    [['@pickle:max-tokens:1e5'], 'invalid budget tag @pickle:max-tokens:1e5'],
    [
      ['@pickle:max-agent-steps:'],
      'invalid budget tag @pickle:max-agent-steps:',
    ],
    [
      ['@pickle:max-model-calls:5', '@pickle:max-model-calls:9'],
      'sets @pickle:max-model-calls: more than once (5, 9)',
    ],
  ])('rejects %o', (tags, message) => {
    const parsed = modelBudgetOf(tags)
    expect('error' in parsed && parsed.error).toContain(message)
  })

  test('reports malformed tags per Scenario, with Feature tags inherited', () => {
    const specification = parseSpecification({
      uri: 'features/checkout.feature',
      source: `@pickle:max-tokens:many
Feature: Checkout
  Scenario: Pay
    When I pay
`,
    })

    expect(modelBudgetTagErrors([specification])).toEqual([
      'Invalid Specification features/checkout.feature: Scenario "Pay" has an invalid budget tag @pickle:max-tokens:many. Use a positive whole number, and run pickle check again.',
    ])
  })

  test('Feature metadata edits keep budget tags', () => {
    const source = `@pickle:state:draft @pickle:max-model-calls:30
Feature: Checkout
  Scenario: Pay
    When I pay
`
    const next = applySpecificationMetadata(source, {
      state: 'active',
      tags: ['@smoke'],
    })

    expect(next.split('\n')[0]).toBe(
      '@pickle:state:active @smoke @pickle:max-model-calls:30',
    )
  })
})
