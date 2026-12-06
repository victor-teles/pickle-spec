import { join } from 'node:path'
import type {
  OpenSessionInput,
  StepExecution,
  StepTargetSession,
} from '@pickle-spec/runner'
import type { ScenarioStep } from '@pickle-spec/spec'
import { z } from 'zod'
import type { Extensions } from '../../src/extensions/extensions'

/**
 * Scripted execution target for the product media fixture.
 *
 * It calls no model and drives no browser. Every result still flows through the
 * real runner, Execution cache, run store, and Studio, so Adaptive, Replay, cache
 * outcomes, and failure evidence are produced by product code. Inference counts
 * are simulated: one per step in Adaptive mode, zero in Replay.
 */
export type ProductMediaFixtureOptions = {
  /** Directory holding the fixture's switches (see `fixtureSwitches`). */
  stateDirectory: string
  /** Screenshot attached to the failed step. */
  evidencePath: string
  /** Delay per step, so a live run is visible. */
  stepDelayMs: number
}

export const fixtureSwitches = {
  /** Present: the checkout application accepts payment. */
  paymentFixed: 'payment-fixed',
  /** Present: the next run pauses at `pauseStepIndex` of `pauseScenario`. */
  hold: 'hold',
  /** Written by the adapter when it reaches the pause point. */
  reached: 'reached',
} as const

export const failingScenario = 'Standard customer completes a backpack order'
export const failingStep = '"Checkout: Complete!" should be visible'
export const failureMessage =
  'Expected "Checkout: Complete!" to be visible. The page still shows "Checkout: Overview" with the message "Payment could not be processed. Please try again."'
const pauseScenario = failingScenario
const pauseStepIndex = 7

const cachePayloadSchema = z.object({
  schemaVersion: z.literal(1),
  steps: z.array(z.string()),
})

export function createProductMediaExtensions(
  options: ProductMediaFixtureOptions,
): Extensions {
  return {
    adapter: {
      capabilities: ['web'],
      executionCache: {
        adapterKind: 'product-media-fixture',
        adapterCacheSchemaVersion: '1',
        targetConfigurationFingerprint: 'product-media-fixture-1',
        parse: (payload) =>
          cachePayloadSchema.safeParse(payload).success ? payload : undefined,
        prefixStepCount: (payload) =>
          cachePayloadSchema.parse(payload).steps.length,
      },
      openSession: async (input) => openFixtureSession(options, input),
    },
  }
}

async function openFixtureSession(
  options: ProductMediaFixtureOptions,
  input: OpenSessionInput,
): Promise<StepTargetSession> {
  const mode = input.mode ?? 'adaptive'
  const scenarioName = input.scenario.name
  let stepCount = 0
  let failed = false

  return {
    async executeStep(step, signal, context) {
      const index = context?.stepIndex ?? stepCount
      stepCount += 1
      await pauseWhenHeld(options, scenarioName, index, signal)
      await delay(options.stepDelayMs, signal)
      const result = await executeFixtureStep(options, scenarioName, step)
      if (result.state === 'failed') failed = true
      return result
    },
    async complete() {
      return {
        inferenceCount: mode === 'adaptive' ? stepCount : 0,
        evaluationModel: 'scripted fixture (no model)',
        replayRepresentation: failed
          ? { cacheable: false, reason: 'non-deterministic-assertion' }
          : {
              cacheable: true,
              adapterPayload: {
                schemaVersion: 1,
                steps: input.scenario.steps.map((step) => step.text),
              },
              requiredVariables: [],
            },
      }
    },
    async close() {},
  }
}

async function executeFixtureStep(
  options: ProductMediaFixtureOptions,
  scenarioName: string,
  step: ScenarioStep,
): Promise<StepExecution> {
  const resolvedActions = [{ description: resolvedActionOf(step) }]
  const paymentFixed = await Bun.file(
    join(options.stateDirectory, fixtureSwitches.paymentFixed),
  ).exists()
  if (scenarioName === failingScenario && step.text === failingStep) {
    if (!paymentFixed) {
      return {
        state: 'failed',
        message: failureMessage,
        resolvedActions,
        artifacts: [
          {
            kind: 'screenshot',
            path: options.evidencePath,
            mediaType: 'image/png',
            name: 'checkout-overview.png',
          },
        ],
      }
    }
  }
  return { state: 'passed', resolvedActions }
}

function resolvedActionOf(step: ScenarioStep): string {
  if (step.type === 'outcome') return `Assert ${step.text}`
  if (step.type === 'context') return `Open ${step.text}`
  return step.text.charAt(0).toUpperCase() + step.text.slice(1)
}

async function pauseWhenHeld(
  options: ProductMediaFixtureOptions,
  scenarioName: string,
  index: number,
  signal: AbortSignal | undefined,
): Promise<void> {
  if (scenarioName !== pauseScenario || index !== pauseStepIndex) return
  const hold = join(options.stateDirectory, fixtureSwitches.hold)
  if (!(await Bun.file(hold).exists())) return
  await Bun.write(
    join(options.stateDirectory, fixtureSwitches.reached),
    'reached',
  )
  while (await Bun.file(hold).exists()) {
    await delay(25, signal)
  }
}

async function delay(
  milliseconds: number,
  signal: AbortSignal | undefined,
): Promise<void> {
  if (signal?.aborted) {
    throw new DOMException('Scenario cancelled', 'AbortError')
  }
  await Bun.sleep(milliseconds)
}
