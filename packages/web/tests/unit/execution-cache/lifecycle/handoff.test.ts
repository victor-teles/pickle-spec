import { finalScenarioAttempt, runScenario } from '@pickle-spec/runner'
import { parseSpecification } from '@pickle-spec/spec'
import { describe, expect, test, vi } from 'vitest'
import {
  createWebAdapter,
  type WebAutomation,
  type WebDirectExecutionResult,
  type WebInstruction,
} from '../../../../index'
import { requiredValue } from '../../../../src/required-value'
import { factoryFor, memoryStore } from './fixtures'

const checkout = `
Feature: Checkout
  Scenario: Pay
    When I click the menu
    And I click the pay button
    Then the receipt is visible
`

const menuAndPay = `
Feature: Checkout
  Scenario: Pay from the menu
    When I click the menu and then pay
`

function selectorOf(instruction: WebInstruction): string | undefined {
  if (!('locator' in instruction)) return undefined
  return instruction.locator.selector.segments
    .map((segment) => ('literal' in segment ? segment.literal : ''))
    .join('')
}

/** Scripted page: selectors per prompt, and per-selector failures. */
function scriptedPage() {
  const selectors = { pay: '#pay' }
  const failures = new Map<string, WebDirectExecutionResult>()
  const executed: string[] = []
  const observe = vi.fn(async (prompt: string) => {
    if (prompt.includes('the menu and then pay')) {
      return [
        {
          description: 'Menu',
          handle: { selector: '#menu', method: 'click' },
        },
        {
          description: 'Pay',
          handle: { selector: selectors.pay, method: 'click' },
        },
      ]
    }
    let selector = '#receipt'
    if (prompt.includes('the menu')) selector = '#menu'
    if (prompt.includes('pay button')) selector = selectors.pay
    return [{ description: selector, handle: { selector, method: 'click' } }]
  })
  const automation: WebAutomation = {
    async navigate() {},
    observe,
    async act() {
      return { success: true }
    },
    async verify() {
      return { meetsExpectation: true, actualState: 'ready' }
    },
    async executeInstruction(instruction) {
      const selector = selectorOf(instruction)
      if (selector) executed.push(`${instruction.kind} ${selector}`)
      return (selector && failures.get(selector)) || { success: true }
    },
    async screenshot() {
      return new Uint8Array()
    },
    async readIsolationState() {
      return { cookieCount: 0, storageKeyCount: 0 }
    },
    async close() {},
  }
  return { automation, executed, failures, observe, selectors }
}

function runInput(
  automation: WebAutomation,
  source = checkout,
): Parameters<typeof runScenario>[0] & { writes: string[] } {
  const specification = parseSpecification({
    uri: 'features/checkout.feature',
    source,
  })
  const cache = memoryStore()
  return {
    specification,
    scenario: requiredValue(specification.scenarios[0]),
    executionTargetProfile: { id: 'web' },
    adapter: createWebAdapter(
      { baseUrl: 'https://example.test' },
      factoryFor(automation),
    ),
    executionCache: {
      store: cache.store,
      projectKey: 'project-1',
      sourceRunId: 'run-handoff',
    },
    applicationRevision: 'app-1',
    writes: cache.writes,
  }
}

const notFound: WebDirectExecutionResult = {
  success: false,
  actualState: 'not found',
  message: 'No element matches the cached locator',
}

describe('web step hand-off', () => {
  test('resumes a step whose cached target is gone on the current page', async () => {
    const page = scriptedPage()
    const input = runInput(page.automation)
    await runScenario(input)
    page.observe.mockClear()
    page.executed.length = 0
    page.failures.set('#pay', notFound)
    page.selectors.pay = '#pay-v2'

    const run = await runScenario(input)

    const attempt = finalScenarioAttempt(run.result)
    expect(attempt).toMatchObject({
      state: 'passed',
      cacheOutcome: 'partial-hit',
      cacheWrite: 'unconfirmed',
      replayStop: {
        reason: 'target-not-found',
        stepIndex: 1,
        handoff: 'resumed',
      },
    })
    expect(attempt.inferenceCount).toBeGreaterThan(0)
    expect(attempt.repair?.steps).toEqual([
      expect.objectContaining({ index: 1 }),
    ])
    expect(JSON.stringify(attempt.repair)).toContain('#pay-v2')
    const [prompt] = requiredValue(page.observe.mock.calls[0])
    expect(prompt).toContain('I click the pay button')
    expect(prompt).toContain(
      'Replay already completed these steps on the current page; do not ' +
        'repeat them:\n1. When I click the menu',
    )
    // Step 1 ran once, from the cache; the repaired step runs the new target.
    expect(page.executed.filter((entry) => entry === 'click #menu')).toEqual([
      'click #menu',
    ])
    expect(page.executed).toContain('click #pay-v2')
    expect(
      run.events.find((event) => event.type === 'replay-diverged'),
    ).toMatchObject({ reason: 'target-not-found' })
    expect(input.writes).toHaveLength(1)
  })

  test('restarts when a click already ran in the failing step', async () => {
    const page = scriptedPage()
    const input = runInput(page.automation, menuAndPay)
    await runScenario(input)
    page.executed.length = 0
    page.failures.set('#pay', notFound)
    page.selectors.pay = '#pay-v2'

    const run = await runScenario(input)

    expect(run.result.attempts[0]).toMatchObject({
      state: 'failed',
      replayStop: {
        reason: 'target-not-found',
        stepIndex: 0,
        handoff: 'restarted',
      },
    })
    expect(finalScenarioAttempt(run.result)).toMatchObject({
      state: 'passed',
      executionMode: 'adaptive',
      cacheWrite: 'unconfirmed',
      replayStop: { reason: 'retry' },
    })
    expect(run.events.map((event) => event.type)).toContain(
      'adaptive-fallback-started',
    )
    expect(input.writes).toHaveLength(1)
  })

  test('a failing cached assertion never hands off', async () => {
    const page = scriptedPage()
    const input = runInput(page.automation)
    await runScenario(input)
    page.observe.mockClear()
    page.failures.set('#receipt', notFound)

    const run = await runScenario(input)

    const attempt = finalScenarioAttempt(run.result)
    expect(attempt).toMatchObject({
      state: 'failed',
      executionMode: 'replay',
      cacheOutcome: 'hit',
      cacheWrite: 'unchanged',
      inferenceCount: 0,
    })
    expect(attempt.replayStop).toBeUndefined()
    expect(page.observe).not.toHaveBeenCalled()
    expect(run.events.map((event) => event.type)).not.toContain(
      'replay-diverged',
    )
  })

  test('cache-only names the reason and does not hand off', async () => {
    const page = scriptedPage()
    const input = runInput(page.automation)
    await runScenario(input)
    page.observe.mockClear()
    page.failures.set('#pay', notFound)

    const run = await runScenario({ ...input, cachePolicy: 'cache-only' })

    expect(finalScenarioAttempt(run.result)).toMatchObject({
      state: 'failed',
      executionMode: 'replay',
      inferenceCount: 0,
      replayStop: {
        reason: 'target-not-found',
        stepIndex: 1,
        handoff: 'none',
      },
    })
    expect(page.observe).not.toHaveBeenCalled()
  })

  test('names an ambiguous cached target', async () => {
    const page = scriptedPage()
    const input = runInput(page.automation)
    await runScenario(input)
    page.automation.executeInstruction = async (instruction) => {
      if (selectorOf(instruction) === '#pay') {
        throw new Error('strict mode violation: resolved to 2 elements')
      }
      return { success: true }
    }

    const run = await runScenario({ ...input, cachePolicy: 'cache-only' })

    expect(finalScenarioAttempt(run.result).replayStop).toEqual({
      reason: 'ambiguous-target',
      stepIndex: 1,
      handoff: 'none',
    })
  })
})
