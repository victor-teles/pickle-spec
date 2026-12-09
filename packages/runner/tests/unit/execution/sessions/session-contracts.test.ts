import { parseSpecification } from '@pickle-spec/spec'
import { describe, expect, test } from 'vitest'
import {
  type ExecutionTargetAdapter,
  isFlakyResult,
  isSetupAttempt,
  type OpenSessionInput,
  runScenario,
  selectRerunResults,
  testResultSchema,
} from '../../../../index'
import type {
  ScenarioAttempt,
  TestResult,
} from '../../../../src/execution/run-scenario'
import { finalScenarioAttempt } from '../../../../src/execution/run-scenario'
import { requiredValue } from '../../../../src/required-value'
import type { TestRunManifest } from '../../../../src/results/test-run-store'
import {
  cacheRunInput,
  executionCache,
  memoryStore,
} from '../../execution-cache/lifecycle/fixtures'

const startedAt = '2026-08-15T12:00:00.000Z'
const finishedAt = '2026-08-15T12:00:00.100Z'

function attempt(
  number: number,
  state: ScenarioAttempt['state'],
  session?: ScenarioAttempt['session'],
): ScenarioAttempt {
  const value: ScenarioAttempt = {
    attempt: number,
    startedAt,
    finishedAt,
    durationMs: 100,
    state,
    steps: [],
    evidenceAvailability: [
      { kind: 'screenshot', state: 'not-supported' },
      { kind: 'trace', state: 'not-supported' },
      { kind: 'recording', state: 'not-supported' },
      { kind: 'device-log', state: 'not-supported' },
      { kind: 'diagnostics', state: 'not-supported' },
    ],
  }
  if (session) value.session = session
  return value
}

function result(
  name: string,
  state: TestResult['state'],
  attempts: ScenarioAttempt[],
): TestResult {
  return {
    schemaVersion: 2,
    specification: { name: 'Admin', uri: 'features/admin.feature' },
    scenario: { name, id: `scn-${name.toLowerCase()}` },
    executionTargetProfile: { id: 'web' },
    state,
    startedAt,
    finishedAt,
    durationMs: 100,
    attempts,
  }
}

describe('attempt session contract', () => {
  test('round-trips the session field and still parses results without it', () => {
    const withSession = result('Setup', 'passed', [
      attempt(1, 'passed', {
        name: 'admin',
        role: 'setup',
        outcome: 'captured',
      }),
      attempt(2, 'passed', {
        name: 'admin',
        role: 'setup',
        outcome: 'captured',
        trigger: 'expired',
      }),
    ])
    const parsed = testResultSchema.parse(
      JSON.parse(JSON.stringify(withSession)),
    )
    expect(parsed.attempts.map((entry) => entry.session)).toEqual([
      { name: 'admin', role: 'setup', outcome: 'captured' },
      { name: 'admin', role: 'setup', outcome: 'captured', trigger: 'expired' },
    ])
    expect(isSetupAttempt(requiredValue(parsed.attempts[0]))).toBe(true)
    const legacy = testResultSchema.parse(
      result('Legacy', 'passed', [attempt(1, 'passed')]),
    )
    expect(legacy.attempts[0]?.session).toBeUndefined()
  })

  test('does not count session refresh attempts as flaky', () => {
    const setup = { name: 'admin', role: 'setup', outcome: 'captured' } as const
    expect(
      isFlakyResult(
        [
          attempt(1, 'passed', setup),
          attempt(2, 'passed', { ...setup, trigger: 'expired' }),
        ],
        'passed',
      ),
    ).toBe(false)
    expect(
      isFlakyResult([attempt(1, 'failed'), attempt(2, 'passed')], 'passed'),
    ).toBe(true)
  })

  test('reselects dependents skipped by a failed setup with --failures', () => {
    const manifest: TestRunManifest = {
      schemaVersion: 2,
      id: 'run-source',
      startedAt,
      finishedAt,
      state: 'failed',
      results: [
        result('Setup', 'failed', [
          attempt(1, 'failed', {
            name: 'admin',
            role: 'setup',
            outcome: 'not-captured',
          }),
        ]),
        result('Orders', 'skipped', [
          attempt(1, 'skipped', {
            name: 'admin',
            role: 'dependent',
            outcome: 'setup-failed',
          }),
        ]),
        result('Ignored', 'skipped', [attempt(1, 'skipped')]),
        result('Passed', 'passed', [attempt(1, 'passed')]),
      ],
    }
    expect(
      selectRerunResults(manifest, { failures: true }).map(
        (entry) => entry.scenario.name,
      ),
    ).toEqual(['Setup', 'Orders'])
  })
})

describe('secret values in runner redaction', () => {
  test('redacts an echoed secret everywhere, marks the attempt uncacheable, and writes no cache entry', async () => {
    const canary = `canary-${crypto.randomUUID()}`
    const specification = parseSpecification({
      uri: 'features/secret.feature',
      source: `Feature: Secret
  @pickle:id:scnsecrethandle01
  Scenario: Use a token
    When I enter <secret:API_TOKEN> into the token field
`,
    })
    const scenario = requiredValue(specification.scenarios[0])
    const opened: OpenSessionInput[] = []
    const adapter: ExecutionTargetAdapter = {
      executionCache,
      supportsSecretHandles: true,
      async openSession(input) {
        opened.push(input)
        const value = input.secrets?.value('API_TOKEN') ?? ''
        return {
          async executeStep() {
            return {
              state: 'passed' as const,
              message: `typed ${value}`,
              resolvedActions: [
                {
                  description: `Fill ${value}`,
                  replay: { value },
                },
              ],
              artifacts: [
                {
                  kind: 'screenshot' as const,
                  path: `artifacts/${value}.png`,
                  name: `shot ${value}`,
                  mediaType: 'image/png',
                },
              ],
              diagnostics: [
                {
                  occurredAt: startedAt,
                  level: 'info' as const,
                  origin: 'adapter' as const,
                  message: `console ${value}`,
                },
              ],
              trace: [
                {
                  occurredAt: startedAt,
                  kind: 'resolved-action' as const,
                  description: `trace ${value}`,
                },
              ],
            }
          },
          async complete() {
            return {
              inferenceCount: 1,
              replayRepresentation: {
                cacheable: true as const,
                adapterPayload: { operations: [`fill:${value}`] },
                requiredVariables: [],
              },
            }
          },
          async close() {},
        }
      },
    }
    const { store, writes } = memoryStore()
    const run = await runScenario({
      ...cacheRunInput({
        adapter,
        store,
        selectedScenario: scenario,
        selectedSpecification: specification,
      }),
      secrets: {
        names: ['API_TOKEN'],
        value: (name) => (name === 'API_TOKEN' ? canary : undefined),
      },
    })

    expect(opened[0]?.secrets?.names).toEqual(['API_TOKEN'])
    expect(opened[0]?.runtimeBindings).toBeUndefined()
    const serialized = JSON.stringify(run)
    expect(serialized).not.toContain(canary)
    expect(serialized).toContain('<secret:API_TOKEN>')
    const final = finalScenarioAttempt(run.result)
    expect(final.cacheUncacheableReason).toBe('bound-parameter-value')
    expect(writes).toHaveLength(0)
  })

  test('passes secrets only to adapters that support secret handles', async () => {
    const specification = parseSpecification({
      uri: 'features/secret.feature',
      source: `Feature: Secret
  Scenario: Use a token
    When I enter <secret:API_TOKEN> into the token field
`,
    })
    const opened: OpenSessionInput[] = []
    await runScenario({
      specification,
      scenario: requiredValue(specification.scenarios[0]),
      executionTargetProfile: { id: 'custom' },
      adapter: {
        async openSession(input) {
          opened.push(input)
          return {
            executeStep: async () => ({
              state: 'passed' as const,
              resolvedActions: [],
            }),
            close: async () => {},
          }
        },
      },
      secrets: { names: ['API_TOKEN'], value: () => 'canary' },
    })
    expect(opened[0]?.secrets).toBeUndefined()
  })
})
