import type { SecretValues } from '@pickle-spec/runner'
import { parseSpecification, type Scenario } from '@pickle-spec/spec'
import { describe, expect, test, vi } from 'vitest'
import {
  createWebAdapter,
  type WebAutomation,
  type WebInstruction,
} from '../../../../index'
import { webExecutionCachePayloadSchema } from '../../../../src/execution-cache/web-cache-schema'
import { requiredValue } from '../../../../src/required-value'
import { factoryFor } from './fixtures'

const source = `
Feature: Sign in
  Scenario: Admin signs in
    When the user types <secret:ADMIN_PASSWORD> into the password field
`

function canaryValue(): string {
  return `canary-secret-${crypto.randomUUID()}`
}

function secretsFor(canary: string): SecretValues {
  return {
    names: ['ADMIN_PASSWORD'],
    value: (name) => (name === 'ADMIN_PASSWORD' ? canary : undefined),
  }
}

interface RecordingAutomation {
  automation: WebAutomation
  modelInputs: unknown[]
  act: ReturnType<typeof vi.fn>
  executeInstruction: ReturnType<typeof vi.fn>
}

function recordingAutomation(observedSelector: {
  selector: string
  argument: string
}): RecordingAutomation {
  const modelInputs: unknown[] = []
  const act = vi.fn(async (...args: unknown[]) => {
    modelInputs.push(args)
    return { success: true }
  })
  const executeInstruction = vi.fn(
    async (_instruction: WebInstruction, ..._rest: unknown[]) => ({
      success: true,
    }),
  )
  const automation: WebAutomation = {
    async navigate() {},
    async observe(...args: unknown[]) {
      modelInputs.push(args)
      return [
        {
          description: 'Password field',
          handle: {
            selector: observedSelector.selector,
            method: 'fill',
            arguments: [observedSelector.argument],
          },
        },
      ]
    },
    act,
    async verify(...args: unknown[]) {
      modelInputs.push(args)
      return { meetsExpectation: true, actualState: 'Ready' }
    },
    async compileAssertion(...args: unknown[]) {
      modelInputs.push(args)
      throw new Error('secret Scenario must not compile assertions')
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
  return { automation, modelInputs, act, executeInstruction }
}

async function runSecretStep(
  automation: WebAutomation,
  canary: string,
  scenarioSource = source,
) {
  const specification = parseSpecification({
    uri: 'features/sign-in.feature',
    source: scenarioSource,
  })
  const scenario: Scenario = requiredValue(specification.scenarios[0])
  const adapter = createWebAdapter(
    { baseUrl: 'https://example.test' },
    factoryFor(automation),
  )
  const session = await adapter.openSession({
    executionTargetProfile: { id: 'web' },
    specification,
    scenario,
    mode: 'adaptive',
    scenarioTemplate: scenario.template,
    runtimeBindings: scenario.runtimeBindings,
    secrets: secretsFor(canary),
  })
  const step = requiredValue(scenario.steps[0])
  const execution = await session.executeStep(step, undefined, {
    stepIndex: 0,
    templateStep: step,
    runtimeBindings: [],
  })
  const completion = await session.complete?.()
  await session.close()
  await adapter.dispose?.()
  return { execution, completion }
}

describe('web secret handles', () => {
  test('binds a secret placeholder to a deterministic fill without sending the value to the model', async () => {
    const canary = canaryValue()
    const recording = recordingAutomation({
      selector: '#password',
      argument: '%ADMIN_PASSWORD%',
    })

    const { execution, completion } = await runSecretStep(
      recording.automation,
      canary,
    )

    expect(execution.state).toBe('passed')
    expect(recording.act).not.toHaveBeenCalled()
    expect(JSON.stringify(recording.modelInputs)).not.toContain(canary)
    expect(JSON.stringify(recording.modelInputs)).toContain('%ADMIN_PASSWORD%')
    expect(JSON.stringify(recording.modelInputs)).toContain('ADMIN_PASSWORD')
    const fill = recording.executeInstruction.mock.calls.find(
      ([instruction]) => instruction.kind === 'fill',
    )
    expect(fill?.[0]).toMatchObject({
      kind: 'fill',
      value: { segments: [{ secret: 'ADMIN_PASSWORD' }] },
    })
    // executeInstruction(instruction, bindings, signal, secrets)
    const resolver = fill?.[3]
    expect(resolver?.('ADMIN_PASSWORD')).toBe(canary)
    expect(completion?.replayRepresentation?.cacheable).toBe(true)
    const payload = webExecutionCachePayloadSchema.parse(
      completion?.replayRepresentation?.cacheable
        ? completion.replayRepresentation.adapterPayload
        : undefined,
    )
    expect(JSON.stringify(payload)).not.toContain(canary)
    expect(JSON.stringify(payload)).toContain('"secret":"ADMIN_PASSWORD"')
  })

  test('fails the step when the model returns a literal instead of the placeholder', async () => {
    const canary = canaryValue()
    const recording = recordingAutomation({
      selector: '#password',
      argument: 'guessed-password',
    })

    const { execution, completion } = await runSecretStep(
      recording.automation,
      canary,
    )

    expect(execution.state).toBe('failed')
    expect(execution.message).toContain(
      'Could not bind <secret:ADMIN_PASSWORD> to a deterministic input action',
    )
    expect(recording.act).not.toHaveBeenCalled()
    expect(
      recording.executeInstruction.mock.calls.some(
        ([instruction]) => instruction.kind === 'fill',
      ),
    ).toBe(false)
    expect(JSON.stringify(recording.modelInputs)).not.toContain(canary)
    expect(completion?.replayRepresentation?.cacheable).toBe(false)
  })

  test('fails when the model puts the placeholder in the selector', async () => {
    const canary = canaryValue()
    const recording = recordingAutomation({
      selector: '#%ADMIN_PASSWORD%',
      argument: '%ADMIN_PASSWORD%',
    })

    const { execution } = await runSecretStep(recording.automation, canary)

    expect(execution.state).toBe('failed')
    expect(recording.act).not.toHaveBeenCalled()
  })

  test('replays a cached secret fill with the run-time value', async () => {
    const canary = canaryValue()
    const recording = recordingAutomation({
      selector: '#password',
      argument: '%ADMIN_PASSWORD%',
    })
    const { completion } = await runSecretStep(recording.automation, canary)
    const payload = completion?.replayRepresentation?.cacheable
      ? completion.replayRepresentation.adapterPayload
      : undefined
    expect(payload).toBeDefined()

    const replayCanary = canaryValue()
    const replay = recordingAutomation({ selector: '#x', argument: '' })
    const specification = parseSpecification({
      uri: 'features/sign-in.feature',
      source,
    })
    const scenario = requiredValue(specification.scenarios[0])
    const adapter = createWebAdapter(
      { baseUrl: 'https://example.test' },
      factoryFor(replay.automation),
    )
    const session = await adapter.openSession({
      executionTargetProfile: { id: 'web' },
      specification,
      scenario,
      mode: 'replay',
      scenarioTemplate: scenario.template,
      runtimeBindings: scenario.runtimeBindings,
      secrets: secretsFor(replayCanary),
      executionCache: {
        adapterPayload: requiredValue(payload),
        requiredVariables: [],
      },
    })
    const step = requiredValue(scenario.steps[0])
    const execution = await session.executeStep(step, undefined, {
      stepIndex: 0,
      templateStep: step,
      runtimeBindings: [],
    })
    await session.close()
    await adapter.dispose?.()

    expect(execution.state).toBe('passed')
    expect(replay.modelInputs).toEqual([])
    const fill = replay.executeInstruction.mock.calls.find(
      ([instruction]) => instruction.kind === 'fill',
    )
    // executeInstruction(instruction, bindings, signal, secrets)
    const resolver = fill?.[3]
    expect(resolver?.('ADMIN_PASSWORD')).toBe(replayCanary)
  })

  test('fails a secret handle in an outcome step without calling the model', async () => {
    const canary = canaryValue()
    const recording = recordingAutomation({
      selector: '#password',
      argument: '%ADMIN_PASSWORD%',
    })

    const { execution } = await runSecretStep(
      recording.automation,
      canary,
      `
Feature: Sign in
  Scenario: Admin signs in
    Then the page shows <secret:ADMIN_PASSWORD>
`,
    )

    expect(execution.state).toBe('failed')
    expect(recording.modelInputs).toEqual([])
    expect(recording.act).not.toHaveBeenCalled()
  })
})
