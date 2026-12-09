import { finalScenarioAttempt, runScenario } from '@pickle-spec/runner'
import { parseSpecification } from '@pickle-spec/spec'
import { describe, expect, test, vi } from 'vitest'
import {
  createWebAdapter,
  type WebAdapterOptions,
  type WebAutomation,
  type WebObservedAction,
} from '../../../../index'
import { requiredValue } from '../../../../src/required-value'
import {
  factoryFor,
  memoryStore,
} from '../../execution-cache/lifecycle/fixtures'

const clickSteps = `
Feature: Checkout
  SCENARIO_TAGS
  Scenario: Pay
    When I click the first button
    When I click the second button
    Then the receipt is shown
`

function scenarioWith(tags = '') {
  const specification = parseSpecification({
    uri: 'features/checkout.feature',
    source: clickSteps.replace('SCENARIO_TAGS', tags),
  })
  return {
    specification,
    scenario: requiredValue(specification.scenarios[0]),
  }
}

/**
 * A fake model client: every observe proposes `actionsPerObserve` clicks
 * and reports `tokensPerCall` tokens for each model call.
 */
function fakeModel(
  options: { actionsPerObserve?: number; tokensPerCall?: number } = {},
) {
  let tokens = 0
  const report = () => {
    tokens += options.tokensPerCall ?? 0
  }
  const observe = vi.fn(
    async (prompt: string): Promise<WebObservedAction[]> => {
      report()
      return Array.from(
        { length: options.actionsPerObserve ?? 1 },
        (_, index) => ({
          description: `${prompt} #${index + 1}`,
          handle: { selector: `#button-${index}`, method: 'click' },
        }),
      )
    },
  )
  const act = vi.fn(async () => {
    report()
    return { success: true }
  })
  const verify = vi.fn(async () => {
    report()
    return { meetsExpectation: true, actualState: 'Receipt' }
  })
  const automation: WebAutomation = {
    async navigate() {},
    observe,
    act,
    verify,
    modelUsage: () => ({ totalTokens: tokens }),
    async screenshot() {
      return new Uint8Array()
    },
    async readIsolationState() {
      return { cookieCount: 0, storageKeyCount: 0 }
    },
    async close() {},
  }
  return { automation, observe, act, verify }
}

async function run(
  budget: WebAdapterOptions['budget'],
  model: ReturnType<typeof fakeModel>,
  tags = '',
) {
  const adapter = createWebAdapter(
    { baseUrl: 'https://example.test', budget },
    factoryFor(model.automation),
  )
  try {
    const { result } = await runScenario({
      ...scenarioWith(tags),
      executionTargetProfile: { id: 'web' },
      adapter,
    })
    return { result, attempt: finalScenarioAttempt(result) }
  } finally {
    await adapter.dispose?.()
  }
}

describe('web model budgets', () => {
  test('runs within the budget and records no failure kind', async () => {
    const model = fakeModel()

    const { result, attempt } = await run({ maxModelCalls: 5 }, model)

    expect(result.state).toBe('passed')
    expect(attempt.failureKind).toBeUndefined()
    expect(model.act).toHaveBeenCalledTimes(2)
  })

  test('stops before the call that would exceed maxModelCalls', async () => {
    const model = fakeModel()

    const { result, attempt } = await run({ maxModelCalls: 3 }, model)

    // Step 1: observe + act (2 calls); step 2: observe (3rd), act refused.
    expect(result.state).toBe('failed')
    expect(attempt).toMatchObject({
      state: 'failed',
      failureKind: 'budget-exceeded',
      message:
        'Model budget exceeded: 3 of 3 model calls used (web.budget.maxModelCalls).',
    })
    expect(model.observe).toHaveBeenCalledTimes(2)
    expect(model.act).toHaveBeenCalledTimes(1)
    expect(model.verify).not.toHaveBeenCalled()
    expect(attempt.steps.map((step) => step.state)).toEqual([
      'passed',
      'failed',
    ])
    expect(attempt.remainingOutcomeSteps?.map(({ text }) => text)).toEqual([
      'the receipt is shown',
    ])
  })

  test('limits the browser actions the agent chooses with maxAgentSteps', async () => {
    const model = fakeModel({ actionsPerObserve: 2 })

    const { attempt } = await run({ maxAgentSteps: 1 }, model)

    expect(attempt).toMatchObject({
      state: 'failed',
      failureKind: 'budget-exceeded',
      message:
        'Model budget exceeded: 1 of 1 agent steps used (web.budget.maxAgentSteps).',
    })
    expect(model.act).toHaveBeenCalledTimes(1)
  })

  test('fails once the tokens the model reported exceed maxTokens', async () => {
    const model = fakeModel({ tokensPerCall: 400 })

    const { attempt } = await run({ maxTokens: 1000 }, model)

    // observe (400), act (800), observe (1200) exceeds the limit.
    expect(attempt).toMatchObject({
      state: 'failed',
      failureKind: 'budget-exceeded',
      message:
        'Model budget exceeded: 1200 of 1000 tokens used (web.budget.maxTokens).',
    })
    expect(model.observe).toHaveBeenCalledTimes(2)
    expect(model.act).toHaveBeenCalledTimes(1)
  })

  test('a Scenario tag replaces the profile limit', async () => {
    const raised = await run(
      { maxModelCalls: 1 },
      fakeModel(),
      '@pickle:max-model-calls:10',
    )
    expect(raised.result.state).toBe('passed')

    const lowered = await run({}, fakeModel(), '@pickle:max-model-calls:1')
    expect(lowered.attempt).toMatchObject({
      failureKind: 'budget-exceeded',
      message:
        'Model budget exceeded: 1 of 1 model calls used (@pickle:max-model-calls:1).',
    })
  })

  test('a Replay attempt consumes no budget', async () => {
    const executeInstruction = vi.fn(async () => ({ success: true }))
    const observe = vi.fn(async (prompt: string) => [
      { description: prompt, handle: { selector: '#ready', method: 'click' } },
    ])
    const automation: WebAutomation = {
      async navigate() {},
      observe,
      async act() {
        throw new Error('compiled actions run without act')
      },
      async verify() {
        throw new Error('not used')
      },
      executeInstruction,
      async screenshot() {
        return new Uint8Array()
      },
      async readIsolationState() {
        return { cookieCount: 0, storageKeyCount: 0 }
      },
      async close() {},
    }
    const specification = parseSpecification({
      uri: 'features/ready.feature',
      source: `
Feature: Ready
  Scenario: Start
    When I click the ready button
    When I click the start button
`,
    })
    const cache = memoryStore()
    const input = (budget?: WebAdapterOptions['budget']) => ({
      specification,
      scenario: requiredValue(specification.scenarios[0]),
      executionTargetProfile: { id: 'web' },
      adapter: createWebAdapter(
        { baseUrl: 'https://example.test', budget },
        factoryFor(automation),
      ),
      executionCache: {
        store: cache.store,
        projectKey: 'project-1',
        sourceRunId: 'run-1',
      },
      applicationRevision: 'app-1',
    })

    const adaptive = await runScenario(input())
    expect(finalScenarioAttempt(adaptive.result)).toMatchObject({
      state: 'passed',
      inferenceCount: 2,
    })

    const replay = await runScenario({
      ...input({ maxModelCalls: 1 }),
      cachePolicy: 'cache-only',
    })

    expect(finalScenarioAttempt(replay.result)).toMatchObject({
      state: 'passed',
      executionMode: 'replay',
      inferenceCount: 0,
    })
    expect(finalScenarioAttempt(replay.result).failureKind).toBeUndefined()
    expect(observe).toHaveBeenCalledTimes(2)
  })
})
