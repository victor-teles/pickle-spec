import { isApiStep, type ScenarioStep } from '@pickle-spec/spec'
import type { z } from 'zod'
import type { ResolvedFidelity } from '../adapter/configuration/fidelity'
import {
  browserProviderId,
  cdpEndpointOrigin,
  type WebAdapterOptions,
} from '../adapter/configuration/web-options'
import type { WebAdapterBehavior } from '../adapter/web-adapter'
import { requiredValue } from '../required-value'
import {
  misplacedSecretNames,
  webInstructionVariables,
} from './web-cache-compilation'
import {
  type WebExecutionCachePayload,
  webExecutionCachePayloadSchema,
} from './web-cache-schema'

export type { WebAssertionDraft } from './web-cache-compilation'
export {
  compileObservedWebAction,
  compileWebAssertion,
  compileWebNavigation,
  instructionCoversStepSecrets,
  instructionCoversStepVariables,
  instructionSecretNames,
  misplacedSecretNames,
  parseObservedActionPayload,
  stepVariableNames,
  webAssertionCompileSchema,
  webAssertionDraftSchema,
  webInstructionVariables,
} from './web-cache-compilation'
export { compileObservedOutcomes } from './web-cache-outcome'
export type {
  WebExecutionCachePayload,
  WebInstruction,
  WebLocator,
  WebTemplate,
} from './web-cache-schema'
export type { WebSecretResolver, WebValueProvenance } from './web-template'
export {
  bindWebTemplate,
  parameterizeWebValue,
  templateSecretNames,
} from './web-template'

export const defaultWebActionTimeoutMs = 15_000
export const defaultWebNavigationTimeoutMs = 15_000

export function parseWebExecutionCachePayload(
  payload: z.core.util.JSONType,
  requiredVariables: readonly string[],
): WebExecutionCachePayload | undefined {
  const parsed = webExecutionCachePayloadSchema.safeParse(payload)
  if (!parsed.success) return undefined
  const allowed = new Set(requiredVariables)
  const referencesUnknownVariable = parsed.data.steps.some((step) =>
    step.instructions.some((instruction) =>
      [...webInstructionVariables(instruction)].some(
        (variable) => !allowed.has(variable),
      ),
    ),
  )
  // A secret may only be bound to an input value, never a selector, URL, or assertion.
  const misplacesSecret = parsed.data.steps.some((step) =>
    step.instructions.some(
      (instruction) => misplacedSecretNames(instruction).length > 0,
    ),
  )
  return referencesUnknownVariable || misplacesSecret ? undefined : parsed.data
}

export function webPrefixStepCount(payload: WebExecutionCachePayload): number {
  return payload.steps.length
}

/**
 * Keeps the longest contiguous prefix of compiled steps. API steps never
 * reach the browser session, so their positions hold the `api-step` marker.
 */
export function sealWebCompiledSteps(
  compiledSteps: Array<WebExecutionCachePayload['steps'][number] | undefined>,
  scenarioSteps: readonly ScenarioStep[],
): WebExecutionCachePayload['steps'] {
  const steps: WebExecutionCachePayload['steps'] = []
  const length = Math.max(compiledSteps.length, scenarioSteps.length)
  for (let index = 0; index < length; index++) {
    const scenarioStep = scenarioSteps[index]
    const step =
      compiledSteps[index] ??
      (scenarioStep && isApiStep(scenarioStep)
        ? { instructions: [{ kind: 'api-step' as const }] }
        : undefined)
    if (step === undefined) break
    steps.push(step)
  }
  return steps
}

interface WebFingerprintInput {
  options: WebAdapterOptions
  behavior: WebAdapterBehavior
  fidelity: ResolvedFidelity
}

function cdpEndpointFingerprint(cdpUrl: string): string {
  const origin = cdpEndpointOrigin(cdpUrl)
  if (origin === undefined) {
    throw new Error(
      'web.browser.cdpUrl must be an absolute HTTP(S) or WS(S) URL',
    )
  }
  return new Bun.CryptoHasher('sha256').update(origin).digest('hex')
}

export function webTargetConfigurationFingerprint({
  options,
  behavior,
  fidelity,
}: WebFingerprintInput): string {
  const providerId = browserProviderId(options.browser)
  const browserIdentity =
    providerId === 'cdp'
      ? {
          environment: providerId,
          endpoint: cdpEndpointFingerprint(
            requiredValue(
              options.browser?.cdpUrl,
              'web.browser.provider cdp requires web.browser.cdpUrl',
            ),
          ),
        }
      : {
          environment: providerId,
          headless: options.browser?.headless ?? true,
        }
  const source = JSON.stringify({
    schemaVersion: 1,
    baseUrl: new URL(options.baseUrl).toString(),
    ...browserIdentity,
    fidelity: {
      profile: fidelity.profile,
      tradeOffs: fidelity.tradeOffs,
    },
    navigationPolicy: behavior.navigationPolicy ?? 'delayed',
    navigationTimeoutMs:
      options.browser?.navigationTimeoutMs ?? defaultWebNavigationTimeoutMs,
    actionTimeoutMs: options.browser?.actTimeoutMs ?? defaultWebActionTimeoutMs,
  })
  return new Bun.CryptoHasher('sha256').update(source).digest('hex')
}
