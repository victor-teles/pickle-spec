import {
  parseSpecification,
  type ScenarioSelection,
  selectScenarios,
} from '@pickle-spec/spec'
import { describe, expect, test } from 'vitest'
import {
  createSessionRegistry,
  type ExecutionTargetAdapter,
  type OpenSessionInput,
  type RunEvent,
  runScenarios,
  type ScenarioCompletion,
} from '../../../../index'
import { aggregateTestResultState } from '../../../../src/results/store/test-run-materialization'

const setupSource = (tags = '@pickle:setup:admin') => `Feature: Sign in
  ${tags}
  Scenario: Sign in as the administrator
    When I sign in
`

const dependentSource = `@pickle:session:admin
Feature: Admin pages
  Scenario: Orders
    Then orders are visible
  Scenario: Invoices
    Then invoices are visible
  Scenario: Reports
    Then reports are visible
`

function project(setupTags?: string): ScenarioSelection[] {
  return selectScenarios([
    parseSpecification({
      uri: 'features/a-setup.feature',
      source: setupSource(setupTags),
    }),
    parseSpecification({
      uri: 'features/b-admin.feature',
      source: dependentSource,
    }),
  ])
}

interface FakeAdapterOptions {
  setupFails?: boolean
  captureFails?: boolean
  failFirstAttemptOf?: string
  onStep?: (scenarioName: string, signal?: AbortSignal) => Promise<void>
}

function fakeAdapter(options: FakeAdapterOptions = {}) {
  const opens: OpenSessionInput[] = []
  const failedOnce = new Set<string>()
  let setupSessions = 0
  const adapter: ExecutionTargetAdapter = {
    supportsSessionState: true,
    describeSessionState: () => ({ empty: false }),
    async openSession(input) {
      opens.push(input)
      const isSetup = input.sessionState?.capture === true
      if (isSetup) setupSessions++
      const token = `token-${setupSessions}`
      return {
        async executeStep(_step, signal) {
          await options.onStep?.(input.scenario.name, signal)
          if (isSetup && options.setupFails) {
            return { state: 'failed', resolvedActions: [], message: 'denied' }
          }
          const name = input.scenario.name
          if (name === options.failFirstAttemptOf && !failedOnce.has(name)) {
            failedOnce.add(name)
            return { state: 'failed', resolvedActions: [], message: 'flaky' }
          }
          return { state: 'passed', resolvedActions: [] }
        },
        async captureSessionState() {
          if (options.captureFails) throw new Error('storage unavailable')
          return { token }
        },
        async close() {},
      }
    },
  }
  return {
    adapter,
    opens,
    setupCount: () => setupSessions,
  }
}

function dependentOpens(opens: readonly OpenSessionInput[]) {
  return opens.filter((input) => input.sessionState?.restore !== undefined)
}

describe('runScenarios with a setup Scenario', () => {
  test.each([1, 3])(
    'runs the setup once for three dependents at concurrency %i',
    async (concurrency) => {
      const fake = fakeAdapter()
      const runs = await runScenarios({
        selections: project(),
        executionTargetProfile: { id: 'web', adapter: 'web' },
        adapter: fake.adapter,
        concurrency,
      })

      expect(fake.setupCount()).toBe(1)
      expect(runs.map((run) => run.result.state)).toEqual([
        'passed',
        'passed',
        'passed',
        'passed',
      ])
      expect(runs[0]?.result.attempts[0]?.session).toEqual({
        name: 'admin',
        role: 'setup',
        outcome: 'captured',
      })
      const restored = dependentOpens(fake.opens)
      expect(restored).toHaveLength(3)
      for (const input of restored) {
        expect(input.sessionState).toEqual({
          name: 'admin',
          restore: { token: 'token-1' },
        })
      }
      for (const run of runs.slice(1)) {
        expect(run.result.attempts[0]?.session).toEqual({
          name: 'admin',
          role: 'dependent',
          outcome: 'restored',
        })
      }
    },
  )

  test('skips every dependent with the setup reason when the setup fails', async () => {
    const fake = fakeAdapter({ setupFails: true })
    const results: ScenarioCompletion[] = []
    const events: RunEvent[] = []
    const runs = await runScenarios({
      selections: project(),
      executionTargetProfile: { id: 'web', adapter: 'web' },
      adapter: fake.adapter,
      concurrency: 3,
      onEvent: (event) => {
        events.push(event)
      },
      onResult: (completion) => {
        results.push(completion)
      },
    })

    expect(runs.map((run) => run.result.state)).toEqual([
      'failed',
      'skipped',
      'skipped',
      'skipped',
    ])
    for (const run of runs.slice(1)) {
      const attempt = run.result.attempts[0]
      expect(attempt?.message).toBe(
        'Setup Scenario "Sign in as the administrator" for session "admin" did not pass (failed).',
      )
      expect(attempt?.session).toEqual({
        name: 'admin',
        role: 'dependent',
        outcome: 'setup-failed',
      })
    }
    expect(runs[0]?.result.attempts[0]?.session?.outcome).toBe('not-captured')
    expect(aggregateTestResultState(runs.map((run) => run.result))).toBe(
      'failed',
    )
    expect(dependentOpens(fake.opens)).toHaveLength(0)
    expect(
      results
        .map((result) => result.scheduleIndex)
        .toSorted((left, right) => left - right),
    ).toEqual([0, 1, 2, 3])
    const finished = events.filter(
      (event) => event.type === 'scenario-finished',
    )
    expect(finished).toHaveLength(4)
    expect(
      events.filter((event) => event.type === 'scenario-started'),
    ).toHaveLength(4)
  })

  test('skips dependents naming the skipped state when the setup is ignored', async () => {
    const fake = fakeAdapter()
    const runs = await runScenarios({
      selections: project('@ignore @pickle:setup:admin'),
      executionTargetProfile: { id: 'web', adapter: 'web' },
      adapter: fake.adapter,
    })
    expect(runs[0]?.result.state).toBe('skipped')
    expect(runs[1]?.result.attempts[0]?.message).toBe(
      'Setup Scenario "Sign in as the administrator" for session "admin" did not pass (skipped).',
    )
  })

  test('re-runs the setup once when the session expires between dependents', async () => {
    let current = Date.parse('2026-01-01T00:00:00.000Z')
    const now = () => new Date(current)
    const fake = fakeAdapter({
      onStep: async (name) => {
        if (name === 'Invoices') current += 2 * 60_000
      },
    })
    const events: RunEvent[] = []
    const results: ScenarioCompletion[] = []
    const runs = await runScenarios({
      selections: project(),
      executionTargetProfile: { id: 'web', adapter: 'web' },
      adapter: fake.adapter,
      sessions: createSessionRegistry({ now, maxAgeMinutes: () => 1 }),
      now,
      onEvent: (event) => {
        events.push(event)
      },
      onResult: (completion) => {
        results.push(completion)
      },
    })

    expect(fake.setupCount()).toBe(2)
    const setup = runs[0]?.result
    expect(setup?.attempts.map((attempt) => attempt.attempt)).toEqual([1, 2])
    expect(setup?.attempts[1]?.session).toEqual({
      name: 'admin',
      role: 'setup',
      outcome: 'captured',
      trigger: 'expired',
    })
    expect(setup?.flaky).toBeUndefined()
    const restored = dependentOpens(fake.opens)
    expect(restored.map((input) => input.sessionState?.restore)).toEqual([
      { token: 'token-1' },
      { token: 'token-1' },
      { token: 'token-2' },
    ])
    const refreshFinished = events.filter(
      (event) =>
        event.type === 'scenario-finished' && event.attempt.attempt === 2,
    )
    expect(refreshFinished).toEqual([
      expect.objectContaining({ scheduleIndex: 0 }),
    ])
    expect(
      results.filter((completion) => completion.scheduleIndex === 0),
    ).toHaveLength(1)
  })

  test('restores the session again for a functional retry of a dependent', async () => {
    const fake = fakeAdapter({ failFirstAttemptOf: 'Orders' })
    const runs = await runScenarios({
      selections: project(),
      executionTargetProfile: { id: 'web', adapter: 'web' },
      adapter: fake.adapter,
      retry: { infrastructureErrors: 0, functionalFailures: 1 },
    })
    const orders = fake.opens.filter(
      (input) => input.scenario.name === 'Orders',
    )
    expect(orders).toHaveLength(2)
    for (const input of orders) {
      expect(input.sessionState?.restore).toEqual({ token: 'token-1' })
    }
    expect(runs[1]?.result.state).toBe('passed')
    expect(runs[1]?.result.flaky).toBe(true)
  })

  test('fails the setup when its state cannot be captured', async () => {
    const fake = fakeAdapter({ captureFails: true })
    const runs = await runScenarios({
      selections: project(),
      executionTargetProfile: { id: 'web', adapter: 'web' },
      adapter: fake.adapter,
    })
    expect(runs[0]?.result.state).toBe('failed')
    expect(runs[0]?.result.attempts[0]?.message).toBe(
      'Setup Scenario passed but its session state could not be captured: storage unavailable',
    )
    expect(runs[0]?.result.attempts[0]?.session?.outcome).toBe('not-captured')
    expect(runs.slice(1).map((run) => run.result.state)).toEqual([
      'skipped',
      'skipped',
      'skipped',
    ])
  })

  test('cancels waiting dependents when the run is aborted', async () => {
    const controller = new AbortController()
    const fake = fakeAdapter({
      onStep: (name, signal) =>
        name === 'Sign in as the administrator'
          ? new Promise((_resolve, reject) => {
              signal?.addEventListener('abort', () =>
                reject(new DOMException('Aborted', 'AbortError')),
              )
              setTimeout(() => controller.abort(), 10)
            })
          : Promise.resolve(),
    })
    const runs = await runScenarios({
      selections: project(),
      executionTargetProfile: { id: 'web', adapter: 'web' },
      adapter: fake.adapter,
      concurrency: 4,
      signal: controller.signal,
    })
    expect(runs[0]?.result.state).toBe('cancelled')
    expect(runs.slice(1).map((run) => run.result.state)).toEqual([
      'cancelled',
      'cancelled',
      'cancelled',
    ])
  })
})

describe('session and secret validation', () => {
  test('rejects session reuse on an adapter without session support', async () => {
    await expect(
      runScenarios({
        selections: project(),
        executionTargetProfile: { id: 'phone', adapter: 'mobile' },
        adapter: {
          openSession: async () => ({
            close: async () => {},
            executeStep: async () => ({ state: 'passed', resolvedActions: [] }),
          }),
        },
      }),
    ).rejects.toThrow(
      'Execution target profile "phone" (adapter "mobile") does not support session reuse, required by Scenario "Sign in as the administrator" (@pickle:setup:admin). Session reuse is available for web profiles only.',
    )
  })

  test('rejects secret handles on an adapter without secret support', async () => {
    const [selection] = selectScenarios([
      parseSpecification({
        uri: 'features/secret.feature',
        source: `Feature: Secret
  Scenario: Use a token
    When I enter <secret:API_TOKEN> into the token field
`,
      }),
    ])
    await expect(
      runScenarios({
        selections: selection ? [selection] : [],
        executionTargetProfile: { id: 'phone', adapter: 'mobile' },
        adapter: {
          openSession: async () => ({
            close: async () => {},
            executeStep: async () => ({ state: 'passed', resolvedActions: [] }),
          }),
        },
      }),
    ).rejects.toThrow(
      'does not support secret handles, required by Scenario "Use a token" (<secret:API_TOKEN>)',
    )
  })

  test('rejects a dependent whose setup is not selected', async () => {
    const fake = fakeAdapter()
    await expect(
      runScenarios({
        selections: project().slice(1),
        executionTargetProfile: { id: 'web', adapter: 'web' },
        adapter: fake.adapter,
      }),
    ).rejects.toThrow(
      'Scenario "Orders" reuses session "admin" but its setup Scenario is not selected.',
    )
  })
})
